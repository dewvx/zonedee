import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LESSON_IDS, VARIANTS, createRng, type Candle, type LessonId } from '@zonedee/core';
import { createApp } from '../src/app';
import { createLearnService, type QuestionResponse } from '../src/learn';
import { CandleStore } from '../src/store';
import { findSymbol } from '../src/symbols';

const H = 3_600_000;
const END = Date.UTC(2026, 11, 25);
const NOW = END + 10 * H;
const symbols = () => ['XAUUSD', 'EURUSD', 'NVDA'].map((s) => findSymbol(s)!);
const LESSONS = LESSON_IDS.filter((l): l is Exclude<LessonId, 'streak'> => l !== 'streak');

let store: CandleStore;
let learn: ReturnType<typeof createLearnService>;

/** ราคาเดินสุ่มที่เคารพเวลาตลาด forex */
function seed(symbol: string, tf: 'H1' | 'H4' | 'D1', n: number, price: number, digits: number) {
  const rng = createRng(price);
  const step = tf === 'D1' ? 24 * H : tf === 'H4' ? 4 * H : H;
  let p = price;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const time = END - (n - i) * step;
    const [d, h] = [new Date(time).getUTCDay(), new Date(time).getUTCHours()];
    if (tf === 'D1' ? d === 0 || d === 6 : d === 6 || (d === 0 && h < 22) || (d === 5 && h >= 22)) continue;
    if (rng() < 0.03) p *= 1 + (rng() - 0.5) * 0.08;
    const open = p;
    let [high, low] = [p, p];
    for (let k = 0; k < 10; k++) {
      p *= 1 + (rng() - 0.5) * (tf === 'D1' ? 0.012 : 0.003);
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    const r = (v: number) => Number(v.toFixed(digits));
    out.push({ time, open: r(open), high: r(high), low: r(low), close: r(p), volume: 1 });
  }
  store.upsert(symbol, tf, out);
}

beforeEach(() => {
  store = new CandleStore(':memory:');
  learn = createLearnService({ store, dbPath: ':memory:', symbols, now: () => NOW });
});
afterEach(() => {
  learn.close();
  store.close();
});
const fill = () => {
  for (const [s, p, d] of [['XAUUSD', 3000, 2], ['EURUSD', 1.1, 5]] as const) {
    seed(s, 'H1', 24 * 700, p, d);
    seed(s, 'H4', 6 * 700, p, d);
  }
  seed('NVDA', 'D1', 1500, 150, 2);
};

describe('ออกโจทย์จากข้อมูลในเครื่อง', () => {
  it('ทุกบททุกแบบออกจากราคาจริงได้ และไม่ใช้แท่งที่ยังไม่ปิด', () => {
    fill();
    for (const lesson of LESSONS)
      for (const v of new Set(VARIANTS[lesson])) {
        const q = learn.question(lesson, v, 7);
        expect(q, `${lesson}/${v}`).toMatchObject({ lesson, variant: v, sample: false });
        if (q.chart) expect(q.chart.candles.at(-1)!.time).toBeLessThan(NOW);
        if (lesson === 'stock') expect(q.symbol).toBe('NVDA');
      }
  });

  it('บทที่ใช้อ่านแผน: D1 forex ไม่มีแท่งเสาร์อาทิตย์ · บท 12 ดูผล 1 สัปดาห์ถัดไปพอดี', () => {
    fill();
    for (let s = 0; s < 12; s++) {
      const t = learn.question('trend', 'up', s);
      for (const c of t.chart!.candles) expect([0, 6]).not.toContain(new Date(c.time).getUTCDay());
      const p = learn.question('plan', undefined, s);
      const from = p.chart!.candles[p.chart!.playFrom!]!.time;
      expect(new Date(from).getUTCDay()).toBe(1);
      expect(p.chart!.candles.at(-1)!.time - from).toBeLessThan(5 * 24 * H);
      expect(p.chart!.candles[p.chart!.playFrom! - 1]!.time).toBeLessThan(from);
    }
  });

  it('seed เดิมได้ข้อเดิม · ไม่ใส่ seed ได้หลายแบบ', () => {
    fill();
    expect(learn.question('zones', 'support', 3)).toEqual(learn.question('zones', 'support', 3));
    const seen = new Set(Array.from({ length: 30 }, () => learn.question('trend').variant));
    expect(seen).toEqual(new Set(['up', 'down', 'side']));
  });

  it('ไม่มีข้อมูลในเครื่อง → ใช้กราฟจำลองและบอกว่าเป็นกราฟจำลอง ครบทุกแบบ', () => {
    for (const lesson of LESSONS)
      for (const v of new Set(VARIANTS[lesson])) expect(learn.question(lesson, v, 1), `${lesson}/${v}`).toMatchObject({ sample: true, variant: v });
  });
});

describe('API', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    fill();
    const app = createApp({ store, runFetch: async () => ({ symbol: '', source: '', total: 0, errors: [], durationMs: 0 }), learn });
    server = await new Promise<Server>((r) => {
      const s = app.listen(0, () => r(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/learn`;
  });
  afterEach(() => new Promise<void>((r) => server.close(() => r())));
  const post = (body: unknown) => fetch(`${base}/answers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('ขอโจทย์ ส่งคำตอบ แล้วความคืบหน้าเปลี่ยน', async () => {
    const q = (await (await fetch(`${base}/question?lesson=candle&variant=body-up&seed=2`)).json()) as QuestionResponse;
    expect(q.answer).toMatchObject({ kind: 'choice', correct: 'up' });
    for (let i = 0; i < 10; i++) expect((await post({ lesson: 'candle', correct: i > 1, detail: 'x' })).status).toBe(201);
    await post({ lesson: 'candle', correct: null });
    const states = (await (await fetch(base)).json()) as { lesson: string; state: string; count: number }[];
    expect(states).toHaveLength(14);
    expect(states[0]).toMatchObject({ lesson: 'candle', state: 'ready', count: 10 });
    expect(await (await fetch(`${base}/daily`)).json()).toEqual(Array(5).fill('candle'));
  });
  it('คำขอผิด → บอกสาเหตุ', async () => {
    expect((await fetch(`${base}/question?lesson=streak`)).status).toBe(404);
    expect((await fetch(`${base}/question?lesson=trend&variant=x`)).status).toBe(400);
    expect((await fetch(`${base}/question?lesson=trend&seed=abc`)).status).toBe(400);
    expect((await post({ lesson: 'nope', correct: true })).status).toBe(400);
    expect((await post({ lesson: 'trend', correct: 'yes' })).status).toBe(400);
  });
});
