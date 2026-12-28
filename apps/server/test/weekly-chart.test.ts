import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle, ScenarioOutcome, WeeklyScenario } from '@zonedee/core';
import { CandleStore } from '../src/store';
import { findSymbol } from '../src/symbols';
import { buildPlanChart, priceSource, rewardRatio, scenarioState } from '../src/weekly/chart';
import { WEEKLY } from '../src/weekly/config';
import { buildFacts } from '../src/weekly/facts';
import type { SymbolFacts, SymbolPlan, WeeklyReview } from '../src/weekly/types';

const H = 3_600_000;
const DAY = 24 * H;
const MON = Date.UTC(2026, 11, 28); // 2026-W53
const W = '2026-W53';

const facts: SymbolFacts = {
  symbol: 'XAUUSD', name: 'ทอง', market: 'forex', digits: 2, asOf: '2026-12-24', close: 105,
  previousWeek: { high: 110, low: 100 },
  changePct: { d1: null, w1: null, m1: null, m3: null, y1: null },
  sma50: 120, sma200: 130, rsi14: 50, atr14: 2, high52w: 150, low52w: 80,
  supports: [{ price: 98, touches: 2, strength: 2 }, { price: 95, touches: 1, strength: 1 }],
  resistances: [{ price: 110, touches: 2, strength: 2 }, { price: 115, touches: 1, strength: 1 }],
  structure: { type: 'BOS', direction: 'down', level: 104, date: '2026-12-10' },
  earningsDate: null,
  d1: [['2026-12-22', 101, 103, 99, 102], ['2026-12-23', 102, 103, 97, 101]],
  w1: [['2026-10-12', 140, 145, 135, 141]],
};

describe('ราคานี้มาจากไหน', () => {
  it.each([
    [110, 'จุดสูงสุดของสัปดาห์ก่อน'], // ตรงกับแนวต้านด้วย → สัปดาห์ก่อนมาก่อน
    [100, 'จุดต่ำสุดของสัปดาห์ก่อน'],
    [98, 'แนวรับใกล้สุด'],
    [95, 'แนวรับลำดับที่ 2'],
    [115, 'แนวต้านลำดับที่ 2'],
    [120, 'เส้นเฉลี่ย 50 วัน (SMA50)'],
    [130, 'เส้นเฉลี่ย 200 วัน (SMA200)'],
    [104, 'จุดที่ราคาทะลุลง (BOS)'],
    [150, 'จุดสูงสุดใน 52 สัปดาห์'],
    [80, 'จุดต่ำสุดใน 52 สัปดาห์'],
    [105, 'ราคาปิดตอนเขียนแผน'],
    [103, 'จุดสูงสุดของวันที่ 23 ธ.ค.'], // ซ้ำสองวัน → วันล่าสุด
    [99, 'จุดต่ำสุดของวันที่ 22 ธ.ค.'],
    [102, 'ราคาเปิดของวันที่ 23 ธ.ค.'],
    [145, 'จุดสูงสุดของสัปดาห์ที่เริ่ม 12 ต.ค.'],
  ])('%s → %s', (price, text) => expect(priceSource(price, facts)).toBe(text));
  it('หาไม่เจอ → null ไม่เดา', () => expect(priceSource(123.45, facts)).toBeNull());
});

const up: WeeklyScenario = { direction: 'up', trigger: 110, target: 120, invalidation: 100 };
const down: WeeklyScenario = { direction: 'down', trigger: 100, target: 95, invalidation: 110 };

it('สัดส่วน = ระยะถึงเป้า ÷ ระยะผิดทาง', () => {
  expect(rewardRatio(up)).toBe(1);
  expect(rewardRatio(down)).toBe(0.5);
  expect(rewardRatio({ ...up, target: 130 })).toBe(2);
});

describe('สถานะระหว่างสัปดาห์', () => {
  const bar = (close: number, high = close, low = close): Candle => ({ time: 0, open: close, high, low, close, volume: 1 });
  const live = { ended: false, reviewed: null };
  it.each<[string, Candle[], Parameters<typeof scenarioState>[2], string, boolean]>([
    ['ยังไม่มีราคา', [], live, 'no-data', false],
    ['ไส้ทะลุแต่ปิดไม่ผ่าน', [bar(109, 119)], live, 'waiting', false],
    ['ปิดผ่านแล้วยังไม่จบ', [bar(111), bar(112)], live, 'running', false],
    ['ถึงเป้า', [bar(111), bar(115, 121)], live, 'hit', false],
    ['ผิดทาง', [bar(111), bar(99)], live, 'failed', false],
    ['วิ่งเลยเป้า', [bar(125)], live, 'void', false],
    ['จบสัปดาห์แต่ยังไม่ตรวจ', [bar(111), bar(115, 121)], { ended: true, reviewed: null }, 'pending-review', false],
    ['มีผลตรวจ', [bar(111)], { ended: true, reviewed: 'incomplete' as ScenarioOutcome }, 'incomplete', true],
  ])('%s', (_n, bars, o, state, final) => expect(scenarioState(bars, up, o)).toEqual({ state, final }));
});

describe('กราฟของแผน', () => {
  let store: CandleStore;
  const gold = findSymbol('XAUUSD')!;
  const nvda = findSymbol('NVDA')!;
  const created = MON + 7 * H + H / 2;
  const wave = (i: number) => 100 + Math.sin(i / 4) * 6;
  const candle = (time: number, c: number): Candle => ({ time, open: c, high: c + 1, low: c - 1, close: c + 0.3, volume: 1 });

  beforeEach(() => {
    store = new CandleStore(':memory:');
    // จันทร์–ศุกร์ ทุกชั่วโมง ถึงศุกร์ก่อนสัปดาห์แผน
    const h1: Candle[] = [];
    for (let t = MON - 200 * DAY; t < MON - 2 * DAY; t += H) {
      const d = new Date(t);
      if (d.getUTCDay() === 6 || d.getUTCDay() === 0 || (d.getUTCDay() === 5 && d.getUTCHours() >= 22)) continue;
      h1.push(candle(t, wave(Math.floor(t / DAY))));
    }
    store.upsert('XAUUSD', 'H1', h1);
    store.upsert('NVDA', 'D1', Array.from({ length: 300 }, (_, i) => candle(MON - (303 - i) * DAY, wave(i))));
  });
  afterEach(() => store.close());

  const planOf = (f: SymbolFacts, scenarios: WeeklyScenario[] = []): SymbolPlan => ({
    symbol: f.symbol, reading: '', why: '', risk: '', scenarios: scenarios.map((s) => ({ ...s, text: '' })),
    createdAt: created, added: false, close: f.close, asOf: f.asOf, digits: f.digits,
  });
  const factsOf = (cfg = gold) => buildFacts(store, cfg, created, MON) as SymbolFacts;
  const chart = (f: SymbolFacts | null, plan: SymbolPlan, now: number, cfg: typeof gold | undefined = gold, review: WeeklyReview | null = null) =>
    buildPlanChart({ store, cfg, plan, facts: f, review, week: W, now });
  const live = (from: number, count: number, c: number, wick = 0) =>
    store.upsert('XAUUSD', 'H1', Array.from({ length: count }, (_, i) => ({ time: from + i * H, open: c, high: c + wick, low: c, close: c, volume: 1 })));

  it.each([['ทอง', gold], ['หุ้น', nvda]])('%s: แท่งก่อนเส้นสร้างแผนตรงกับที่ AI เห็น', (_n, cfg) => {
    const f = factsOf(cfg);
    const c = chart(f, planOf(f), created, cfg);
    expect(c.known).toBe(WEEKLY.chartBars);
    expect(c.candles).toHaveLength(c.known);
    const tail = c.candles.slice(-f.d1.length).map((x) => [new Date(x.time).toISOString().slice(0, 10), ...[x.open, x.high, x.low, x.close].map((v) => Number(v.toFixed(f.digits)))]);
    expect(tail).toEqual(f.d1);
  });

  it('ราคาเก่าในเครื่องเปลี่ยนทีหลัง → แท่งที่ AI เห็นยังเหมือนเดิม', () => {
    const f = factsOf();
    const before = chart(f, planOf(f), created).candles.slice(-20);
    store.upsert('XAUUSD', 'H1', [candle(MON - 4 * DAY + 5 * H, 500)]);
    expect(chart(f, planOf(f), created).candles.slice(-20)).toEqual(before);
  });

  it('แท่งวันที่ปิดระหว่าง agy เขียน อยู่หลังเส้นสร้างแผน', () => {
    const f = factsOf();
    live(MON, 60, 101);
    const p = { ...planOf(f), createdAt: MON + DAY };
    const c = chart(f, p, MON + 2 * DAY);
    expect(new Date(c.candles[c.known - 1]!.time).toISOString().slice(0, 10)).toBe(f.asOf);
    expect(c.candles.length).toBeGreaterThan(c.known);
  });

  it('ใช้เฉพาะแท่ง H1 ที่ปิดแล้ว ทั้งสถานะและราคาล่าสุด', () => {
    const f = factsOf();
    const s = { ...up, trigger: 110, target: 130, invalidation: 90 };
    live(MON + 8 * H, 1, 105, 10);
    live(MON + 9 * H, 1, 112);
    const open = chart(f, planOf(f, [s]), MON + 9 * H + H / 2);
    expect(open.scenarios[0]).toMatchObject({ state: 'waiting', final: false });
    expect(open.last).toEqual({ price: 105, time: MON + 9 * H });
    expect(chart(f, planOf(f, [s]), MON + 10 * H).scenarios[0]!.state).toBe('running');
  });

  it('เปิดแผนเก่าหลายสัปดาห์ให้หลัง → กราฟจบวันศุกร์ของสัปดาห์นั้น', () => {
    const f = factsOf();
    live(MON, 4 * 24 + 22, 101);
    live(MON + 7 * DAY, 4 * 24 + 22, 300);
    const c = chart(f, planOf(f), MON + 21 * DAY);
    expect(c.ended).toBe(true);
    expect(c.candles.at(-1)!.time).toBe(MON + 4 * DAY);
    expect(c.candles).toHaveLength(c.known + 5);
    expect(c.last!.price).toBe(101);
  });

  it('มีผลตรวจแล้วใช้ผลนั้น', () => {
    const f = factsOf();
    const s = { ...up, text: '' };
    const review = { week: W, createdAt: 0, lesson: null, results: [{ symbol: 'XAUUSD', scenario: s, outcome: 'hit', guess: 0.4, triggerTime: 1, triggerClose: 1, endTime: 1, barsAfter: 1 }] } as WeeklyReview;
    expect(chart(f, planOf(f, [up]), MON + 8 * DAY, gold, review).scenarios[0]).toMatchObject({ state: 'hit', final: true });
  });

  it('ไม่มี data.json → ยังมีแท่ง แต่ไม่มีที่มาและชั้นเสริม', () => {
    const f = factsOf();
    const c = chart(null, planOf(f, [up]), created);
    expect(c.known).toBe(WEEKLY.chartBars);
    expect(c.layers).toBeNull();
    expect(c.scenarios[0]!.sources).toEqual({ trigger: null, target: null, invalidation: null });
  });

  it('symbol ถูกลบออก หรือไม่มีราคา → แท่งว่าง ไม่ใช้กราฟจำลอง', () => {
    const f = factsOf();
    const args = { store, plan: planOf(f, [up]), facts: f, review: null, week: W, now: created };
    for (const c of [buildPlanChart({ ...args, cfg: undefined }), buildPlanChart({ ...args, store: new CandleStore(':memory:'), cfg: gold })])
      expect(c).toMatchObject({ candles: [], known: 0, last: null, scenarios: [{ state: 'no-data' }] });
  });
});
