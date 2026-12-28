import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRACTICE, createRng, simulateSignal, type Candle } from '@zonedee/core';
import { createApp } from '../src/app';
import { JournalStore, type JournalEntry } from '../src/journal';
import { createPracticeService, type PracticeResult, type PracticeRound } from '../src/practice';
import { CandleStore } from '../src/store';
import { SYMBOLS, findSymbol } from '../src/symbols';
import { listen } from './listen';

const H = 3_600_000;
const END = Date.UTC(2026, 11, 25);
let dir: string;
let store: CandleStore;
let journal: JournalStore;
let server: Server;
let base: string;

function seed(symbol: string, tf: 'H1' | 'H4', n: number, price: number, digits: number) {
  const rng = createRng(price);
  const step = tf === 'H4' ? 4 * H : H;
  let p = price;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const time = END - (n - i) * step;
    const [d, h] = [new Date(time).getUTCDay(), new Date(time).getUTCHours()];
    if (d === 6 || (d === 0 && h < 22) || (d === 5 && h >= 22)) continue;
    const open = p;
    let [high, low] = [p, p];
    for (let k = 0; k < 8; k++) {
      p *= 1 + (rng() - 0.5) * 0.004;
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    const r = (v: number) => Number(v.toFixed(digits));
    out.push({ time, open: r(open), high: r(high), low: r(low), close: r(p), volume: 1 });
  }
  store.upsert(symbol, tf, out);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'zonedee-practice-'));
  store = new CandleStore(':memory:');
  journal = new JournalStore(':memory:', join(dir, 'img'));
  seed('XAUUSD', 'H4', 6 * 400, 3000, 2);
  seed('XAUUSD', 'H1', 24 * 1100, 3000, 2);
  const practice = createPracticeService({ store, journal, findSymbol, listSymbols: () => SYMBOLS, now: () => END + H, random: createRng(5) });
  const app = createApp({ store, runFetch: async () => ({ symbol: '', source: '', total: 0, errors: [], durationMs: 0 }), journal, practice });
  server = await listen(app);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  journal.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const send = (method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const round = async (tf = 'H4') => (await (await fetch(`${base}/practice/round?symbol=XAUUSD&tf=${tf}`)).json()) as PracticeRound;
/** ซื้อ SL ห่าง d เป้า 2 เท่า */
const buy = (q: PracticeRound, d = 40, extra: object = {}) => {
  const c = q.candles.at(-1)!.close;
  return { id: q.id, decision: 'long', reasons: ['trend'], sl: c - d, tp: c + 2 * d, ...extra };
};

describe('ฝึกเทรดเป็นขั้น', () => {
  it.each(['H1', 'H4', 'D1'])('%s: ข้อที่ได้จบที่จุดหยุด ไม่มีราคาหลังจากนั้น แล้วได้ราคาต่อเมื่อยืนยัน', async (tf) => {
    const q = await round(tf);
    expect(q.candles).toHaveLength(PRACTICE.historyBars);
    const stop = q.candles.at(-1)!.time;
    expect(q.id).toContain(`:${stop}:`);
    expect(Object.keys(q).sort()).toEqual(['candles', 'digits', 'id', 'market', 'spec', 'spreadPoints', 'symbol', 'tf']);
    const r = (await (await send('POST', '/practice', buy(q))).json()) as PracticeResult;
    expect(r.future).toHaveLength(PRACTICE.futureBars);
    expect(r.future[0]!.time).toBeGreaterThan(stop);
  });

  it('ผลตรงกับตัวจำลองที่คิด spread และ swap แล้วบันทึกเป็นไม้ฝึก', async () => {
    const q = await round();
    const body = buy(q, 40, { note: 'ก้นยกขึ้น' });
    const { entry, future, summary } = (await (await send('POST', '/practice', body)).json()) as PracticeResult;
    const t = simulateSignal(
      [...q.candles, ...future],
      { index: q.candles.length - 1, direction: 'long', entryType: 'market', entry: 0, sl: Number(body.sl.toFixed(2)), tp: Number(body.tp.toFixed(2)), reason: '' },
      { tf: 'H4', spread: 0.35, swap: { swapLong: q.spec.swapLong!, swapShort: q.spec.swapShort!, swapMode: q.spec.swapMode, swap3Day: q.spec.swap3Day, digits: 2, point: 0.01 } },
    )!;
    expect(entry).toMatchObject({ symbol: 'XAUUSD', tf: 'H4', direction: 'long', status: 'closed', entryTime: t.entryTime, exitTime: t.exitTime, setup: 'ตามเทรนด์\nก้นยกขึ้น', strategy: 'ตามเทรนด์' });
    expect(entry.r).toBeCloseTo(t.r, 10);
    expect(entry.practice).toMatchObject({ roundId: q.id, decision: 'long', reasons: ['trend'], exitReason: t.exitReason });
    expect(entry.practice!.costR).toBeGreaterThan(0);
    expect(entry.practice!.facts!.reward).toBeCloseTo(2, 2);
    expect(entry.lots).toBeGreaterThan(0);
    expect(summary).toMatchObject({ count: 1, stage: 'few' });
  });

  it('ยืนยันซ้ำ → รายการเดิม ผลเดิม', async () => {
    const q = await round();
    const [a, b] = (await Promise.all([send('POST', '/practice', buy(q)), send('POST', '/practice', buy(q, 90))]).then((x) => Promise.all(x.map((r) => r.json())))) as [PracticeResult, PracticeResult];
    expect(b.entry).toEqual(a.entry);
    expect(journal.list()).toHaveLength(1);
  });

  it('ไม่เทรด: เก็บเหตุผล ไม่นับเป็นไม้', async () => {
    const q = await round();
    const r = (await (await send('POST', '/practice', { id: q.id, decision: 'skip', reasons: ['no-trend'] })).json()) as PracticeResult;
    expect(r.entry).toMatchObject({ status: 'cancelled', r: null, practice: { decision: 'skip' } });
    expect(r.summary).toMatchObject({ count: 0, skipped: 1 });
  });

  it('ทุนไม่พอเปิดไม้เล็กสุด → 0 lot แต่ยังคิดผลให้', async () => {
    const r = (await (await send('POST', '/practice', buy(await round(), 40, { balance: 100 }))).json()) as PracticeResult;
    expect(r.entry).toMatchObject({ lots: 0, status: 'closed' });
  });

  it('ข้อมูลผิดหรือไม่ครบ → บอกสาเหตุ และไม่บันทึก', async () => {
    const q = await round();
    const c = q.candles.at(-1)!.close;
    const bad: [object, string][] = [
      [{ ...buy(q), decision: undefined }, 'เลือกซื้อ'],
      [{ ...buy(q), reasons: [] }, 'เหตุผล'],
      [{ ...buy(q), reasons: ['no-trend'] }, 'เหตุผล'],
      [{ ...buy(q), reasons: ['other'] }, 'พิมพ์เหตุผล'],
      [{ ...buy(q), sl: undefined }, 'SL'],
      [{ ...buy(q), sl: c + 5 }, 'ใต้ราคาเข้า'],
      [{ ...buy(q), decision: 'short', sl: c - 5, tp: c - 9 }, 'เหนือราคาเข้า'],
      [{ ...buy(q), tp: c - 5 }, 'เหนือราคาเข้า'],
      [{ ...buy(q), id: 'x' }, 'ไม่รู้จัก'],
      [{ ...buy(q), id: q.id.replace(/:(\d+):/, (_m, t) => `:${Number(t) + 1}:`) }, 'ไม่เจอราคา'],
    ];
    for (const [body, why] of bad) {
      const res = await send('POST', '/practice', body);
      expect(res.status, why).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain(why);
    }
    expect((await fetch(`${base}/practice/round?symbol=NVDA&tf=H4`)).status).toBe(400);
    expect((await fetch(`${base}/practice/round?symbol=XAUUSD&tf=M5`)).status).toBe(400);
    expect((await fetch(`${base}/practice/round?symbol=EURUSD&tf=H4`)).status).toBe(503);
    expect(journal.list()).toEqual([]);
  });

  it('รายการที่บันทึกก่อนมีโหมดฝึก → อ่านเป็นของจริง และแก้ได้ตามปกติ', () => {
    const path = join(dir, 'old.sqlite');
    new JournalStore(path, join(dir, 'img')).close();
    const db = new DatabaseSync(path);
    db.prepare('INSERT INTO journal (created_at, updated_at, data) VALUES (1, 1, ?)').run(JSON.stringify({ symbol: 'XAUUSD', tf: 'H1', direction: 'long', status: 'open', entryPrice: 100, sl: 90, images: [], tags: [] }));
    db.close();
    const old = new JournalStore(path, join(dir, 'img'));
    expect(old.list()[0]!.practice).toBeNull();
    expect(old.update(1, { status: 'closed', exitPrice: 120 })).toMatchObject({ r: 2, practice: null });
    old.close();
  });

  it('Journal: ไม้ฝึกแก้ได้แค่บทเรียน · สร้างไม้ฝึกปลอมผ่าน Journal ไม่ได้', async () => {
    const { entry } = (await (await send('POST', '/practice', buy(await round()))).json()) as PracticeResult;
    const edited = (await (await send('PUT', `/journal/${entry.id}`, { exitPrice: 9999, r: 50, symbol: 'EURUSD', practice: null, lesson: 'รอแท่งปิดก่อน' })).json()) as JournalEntry;
    expect(edited).toEqual({ ...entry, lesson: 'รอแท่งปิดก่อน', updatedAt: edited.updatedAt });
    const real = (await (await send('POST', '/journal', { symbol: 'XAUUSD', practice: entry.practice })).json()) as JournalEntry;
    expect(real.practice).toBeNull();
    expect(((await (await fetch(`${base}/practice`)).json()) as { count: number }).count).toBe(1);
  });
});
