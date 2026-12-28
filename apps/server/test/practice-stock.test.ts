import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRACTICE_STOCK, createRng, stockFee, stockSize, type Candle } from '@zonedee/core';
import { createApp } from '../src/app';
import { JournalStore } from '../src/journal';
import { createPracticeService, type PracticeResult, type StockRound } from '../src/practice';
import { CandleStore } from '../src/store';
import { SYMBOLS, findSymbol } from '../src/symbols';
import { listen } from './listen';

const DAY = 86_400_000;
const END = Date.UTC(2026, 11, 28); // จันทร์
let dir: string;
let store: CandleStore;
let journal: JournalStore;
let server: Server;
let base: string;

function seed(symbol: string, tf: 'D1' | 'W1', n: number, price: number) {
  const rng = createRng(price);
  let p = price;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const open = p;
    let [high, low] = [p, p];
    for (let k = 0; k < 8; k++) {
      p *= 1 + (rng() - 0.495) * 0.015;
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    out.push({ time: END - (n - i) * DAY * (tf === 'W1' ? 7 : 1), open, high, low, close: p, volume: 777 });
  }
  store.upsert(symbol, tf, out);
}
const service = () => createPracticeService({ store, journal, findSymbol, listSymbols: () => SYMBOLS, now: () => END, random: createRng(5) });
const serve = async () => {
  server = await listen(createApp({ store, runFetch: async () => ({ symbol: '', source: '', total: 0, errors: [], durationMs: 0 }), journal, practice: service() }));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'zonedee-practice-stock-'));
  store = new CandleStore(':memory:');
  journal = new JournalStore(':memory:', join(dir, 'img'));
  seed('AAPL', 'D1', 1400, 150);
  seed('NVDA', 'D1', 1400, 90);
  seed('TSLA', 'D1', 700, 200); // จุดเริ่มไม่พอ
  seed('SPY', 'W1', 700, 300);
  await serve();
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  journal.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const send = (body: unknown) => fetch(`${base}/practice`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const getRound = (tf = 'D1') => fetch(`${base}/practice/round?market=stock&tf=${tf}`);
const round = async (tf = 'D1') => (await (await getRound(tf)).json()) as StockRound;
const buy = (q: StockRound, extra: object = {}) => {
  const c = q.candles.at(-1)!.close;
  return { id: q.id, decision: 'long', reasons: ['trend'], sl: c * 0.94, tp: c * 1.12, ...extra };
};
const submit = async (body: unknown) => (await (await send(body)).json()) as PracticeResult;

describe('ฝึกหุ้น', () => {
  it.each(['D1', 'W1'] as const)('%s: ก่อนยืนยันไม่มีชื่อหุ้น วันที่จริง หรือราคาหลังจุดหยุด', async (tf) => {
    const raw = await (await getRound(tf)).text();
    const q = JSON.parse(raw) as StockRound;
    expect(Object.keys(q).sort()).toEqual(['candles', 'digits', 'id', 'market', 'tf']);
    for (const s of SYMBOLS) for (const word of [s.symbol, s.description]) expect(raw).not.toContain(word);
    expect(q.candles).toHaveLength(PRACTICE_STOCK.bars[tf].history);
    for (const c of q.candles) {
      expect(new Date(c.time).getUTCFullYear()).toBeLessThan(2010);
      expect(c.volume).toBe(0);
    }

    const r = await submit(buy(q));
    const real = store.latest(r.reveal!.symbol, tf, 5000);
    const at = real.findIndex((c) => c.time === r.reveal!.candles.at(-1)!.time);
    expect(r.reveal!.candles.map((c) => c.close)).toEqual(q.candles.map((c) => c.close));
    expect(r.future).toEqual(real.slice(at + 1, at + 1 + PRACTICE_STOCK.bars[tf].future));
    expect(r.future).toHaveLength(PRACTICE_STOCK.bars[tf].future);
  });

  it('ผลหักค่าธรรมเนียม บันทึกเป็นไม้ฝึกหุ้น จำนวนหุ้นไม่เกินทุน', async () => {
    const q = await round();
    const { entry, reveal } = await submit(buy(q, { balance: 5000 }));
    const p = entry.practice!;
    expect(entry).toMatchObject({ symbol: reveal!.symbol, tf: 'D1', direction: 'long', status: 'closed', signalTime: reveal!.candles.at(-1)!.time });
    expect(p).toMatchObject({ market: 'stock', roundId: q.id, decision: 'long' });
    expect(p.costR!).toBeCloseTo(stockFee(entry.entryPrice!, entry.exitPrice!) / (entry.entryPrice! - entry.sl!), 3);
    expect(p.r!).toBeCloseTo((entry.exitPrice! - entry.entryPrice!) / (entry.entryPrice! - entry.sl!) - p.costR!, 2);
    expect(p.coinR).not.toBeNull();
    expect(entry.lots).toBe(stockSize(5000, q.candles.at(-1)!.close, entry.sl!).shares);
  });

  it('สุ่มเฉพาะหุ้นที่มีจุดเริ่มพอ', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 25; i++) seen.add((await submit({ id: (await round()).id, decision: 'skip', reasons: ['unclear'] })).reveal!.symbol);
    expect([...seen].sort()).toEqual(['AAPL', 'NVDA']);
  });

  it('คะแนนแยกจากทองและค่าเงิน', async () => {
    const r = await submit(buy(await round()));
    expect(r.summary).toMatchObject({ count: 1 });
    const get = async (m: string) => (await (await fetch(`${base}/practice${m}`)).json()) as { count: number };
    expect((await get('?market=stock')).count).toBe(1);
    expect((await get('')).count).toBe(0);
  });

  it('ยืนยันซ้ำได้ผลเดิม แม้เปิดแอปใหม่ · ข้อที่ยังไม่ยืนยันหายไปเมื่อเปิดใหม่', async () => {
    const [q, lost] = [await round(), await round()];
    const a = await submit(buy(q));
    await new Promise((r) => server.close(r));
    await serve();
    expect(await submit(buy(q, { sl: 1 }))).toEqual(a);
    expect(journal.list()).toHaveLength(1);
    const res = await send(buy(lost));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain('เริ่มข้อใหม่');
  });

  it('ข้อมูลผิด → บอกสาเหตุ ไม่บันทึก ไม่หลุดชื่อหุ้น แล้วแก้ส่งใหม่ได้', async () => {
    const q = await round();
    const c = q.candles.at(-1)!.close;
    for (const [body, why] of [
      [buy(q, { decision: 'short', sl: c * 1.05, tp: c * 0.9 }), 'ซื้อหรือไม่ซื้อ'],
      [buy(q, { reasons: [] }), 'เหตุผล'],
      [buy(q, { sl: c * 1.01 }), 'ใต้ราคาเข้า'],
      [buy(q, { tp: c * 0.9 }), 'เหนือราคาเข้า'],
      [buy(q, { sl: null }), 'SL'],
    ] as const) {
      const res = await send(body);
      const text = await res.text();
      expect(res.status, why).toBe(400);
      expect(text).toContain(why);
      expect(text).not.toMatch(/AAPL|NVDA/);
    }
    expect(journal.list()).toEqual([]);
    expect((await submit(buy(q))).entry.id).toBe(1);
    expect((await getRound('H1')).status).toBe(400);
  });

  it('ไม่มีหุ้นที่ราคาพอ → บอกให้อัปเดตราคา', async () => {
    store.close();
    store = new CandleStore(':memory:');
    await new Promise((r) => server.close(r));
    await serve();
    expect((await getRound()).status).toBe(503);
  });
});
