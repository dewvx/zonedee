import { describe, expect, it } from 'vitest';
import { simulate } from '../src/backtest/engine';
import { computeStats } from '../src/backtest/stats';
import { randomBaseline } from '../src/backtest/baseline';
import { htfView, lastClosedHtf } from '../src/mtf';
import { runBacktest } from '../src/backtest/run';
import { generateSampleCandles } from '../src/sample-data';
import type { Signal, Trade } from '../src/backtest/types';
import type { Candle } from '../src/types';

const M = 60_000;
/** แท่ง M15 จาก [open, high, low, close] */
const bars = (rows: [number, number, number, number][], step = 15 * M): Candle[] =>
  rows.map(([open, high, low, close], i) => ({ time: i * step, open, high, low, close, volume: 1 }));

const long = (index: number, sl: number, tp: number, extra: Partial<Signal> = {}): Signal => ({
  index,
  direction: 'long',
  entryType: 'market',
  entry: 0,
  sl,
  tp,
  reason: 'test',
  ...extra,
});
const short = (index: number, sl: number, tp: number, extra: Partial<Signal> = {}): Signal => ({
  ...long(index, sl, tp, extra),
  direction: 'short',
});

describe('simulate — market orders', () => {
  const up = bars([
    [100, 101, 99, 100], // 0 สัญญาณ
    [100, 102, 99.5, 101.5], // 1 เข้าที่ open 100
    [101.5, 104, 101, 103.8], // 2
    [103.8, 106, 103, 105.5], // 3 แตะ TP 105
  ]);

  it('long ถึง TP → +R ตามระยะจริง', () => {
    const { trades } = simulate(up, [long(0, 98, 105)], { tf: 'M15' });
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ entryIndex: 1, entry: 100, exit: 105, exitReason: 'tp', exitIndex: 3 });
    expect(trades[0]!.r).toBeCloseTo(2.5); // (105-100)/(100-98)
  });

  it('spread: long เข้าที่ ask (open + spread) — R ลดลง', () => {
    const { trades } = simulate(up, [long(0, 98, 105)], { tf: 'M15', spread: 0.5 });
    expect(trades[0]!.entry).toBe(100.5);
    expect(trades[0]!.r).toBeCloseTo((105 - 100.5) / (100.5 - 98));
  });

  it('long โดน SL → −1R', () => {
    const down = bars([
      [100, 101, 99, 100],
      [100, 100.5, 98.5, 99],
      [99, 99.5, 97, 97.5], // low 97 ≤ SL 98
    ]);
    const { trades } = simulate(down, [long(0, 98, 105)], { tf: 'M15' });
    expect(trades[0]).toMatchObject({ exitReason: 'sl', exit: 98 });
    expect(trades[0]!.r).toBeCloseTo(-1);
  });

  it('short: SL/TP เทียบกับราคา ask (high/low + spread)', () => {
    const data = bars([
      [100, 101, 99, 100],
      [100, 100.5, 99, 99.5],
      [99.5, 101.8, 99, 101], // high 101.8 + spread 0.3 = 102.1 ≥ SL 102
    ]);
    const { trades } = simulate(data, [short(0, 102, 95)], { tf: 'M15', spread: 0.3 });
    expect(trades[0]).toMatchObject({ entry: 100, exitReason: 'sl', exit: 102 });
    expect(trades[0]!.r).toBeCloseTo(-1);
  });

  it('แท่งเดียวโดนทั้ง SL และ TP ไม่มีข้อมูล M1 → นับเป็น SL (D10)', () => {
    const data = bars([
      [100, 101, 99, 100],
      [100, 106, 97, 101], // ทั้ง 97 ≤ 98 และ 106 ≥ 105
    ]);
    expect(simulate(data, [long(0, 98, 105)], { tf: 'M15' }).trades[0]!.exitReason).toBe('sl');
  });

  it('แท่งเดียวโดนทั้งคู่ ใช้ M1 แยกได้ว่า TP โดนก่อน', () => {
    const data = bars([
      [100, 101, 99, 100],
      [100, 106, 97, 101],
    ]);
    const fine = bars(
      [
        ...Array.from({ length: 15 }, () => [100, 100.5, 99.5, 100] as [number, number, number, number]),
        [100, 106, 100, 105.5], // นาทีที่ 15 (แท่ง M15 ที่ 1 เริ่ม) — TP ก่อน
        [105.5, 105.6, 97, 98],
      ],
      M,
    );
    const { trades } = simulate(data, [long(0, 98, 105)], { tf: 'M15', fine: { candles: fine, tf: 'M1' } });
    expect(trades[0]!.exitReason).toBe('tp');
  });

  it('M1 แบบขอเป็นช่วง: ขอเฉพาะแท่งที่โดนทั้ง SL และ TP และได้ผลเหมือนส่งทั้งชุด', () => {
    const data = bars([
      [100, 101, 99, 100],
      [100, 102, 99, 101], // ไม่โดนอะไร — ต้องไม่ขอ M1
      [101, 106, 97, 101], // โดนทั้งคู่
    ]);
    const fine = [
      { time: 30 * M, open: 101, high: 106, low: 100, close: 105.5, volume: 1 }, // TP ก่อน
      { time: 31 * M, open: 105.5, high: 105.6, low: 97, close: 98, volume: 1 },
    ];
    const asked: [number, number][] = [];
    const range = (from: number, to: number) => {
      asked.push([from, to]);
      return fine.filter((c) => c.time >= from && c.time < to);
    };
    const { trades } = simulate(data, [long(0, 98, 105)], { tf: 'M15', fine: { range, tf: 'M1' } });
    expect(trades[0]!.exitReason).toBe('tp');
    expect(asked).toEqual([[30 * M, 45 * M]]);
  });

  it('ราคาเปิดกระโดดทะลุ SL → ออกที่ราคาเปิด (แย่กว่า SL)', () => {
    const data = bars([
      [100, 101, 99, 100],
      [100, 100.5, 99, 99.5],
      [96, 97, 95, 96], // gap ลงใต้ SL 98
    ]);
    const t = simulate(data, [long(0, 98, 105)], { tf: 'M15' }).trades[0]!;
    expect(t.exit).toBe(96);
    expect(t.r).toBeCloseTo(-2);
  });

  it('ถือครบ maxBarsInTrade → ปิดที่ราคาปิด', () => {
    const flat = bars(Array.from({ length: 10 }, () => [100, 100.5, 99.5, 100.2] as [number, number, number, number]));
    const t = simulate(flat, [long(0, 98, 105)], { tf: 'M15', maxBarsInTrade: 3 }).trades[0]!;
    expect(t).toMatchObject({ exitReason: 'time', exitIndex: 3, exit: 100.2 });
  });

  it('ข้อมูลหมดระหว่างถือ → ปิดที่แท่งสุดท้าย (eod)', () => {
    const t = simulate(up.slice(0, 3), [long(0, 98, 110)], { tf: 'M15' }).trades[0]!;
    expect(t.exitReason).toBe('eod');
  });

  it('ถือได้ทีละสถานะ — สัญญาณระหว่างถือถูกข้าม', () => {
    const res = simulate(up, [long(0, 98, 105), long(1, 99, 110)], { tf: 'M15' });
    expect(res.trades).toHaveLength(1);
    expect(res.skipped).toBe(1);
  });

  it('ราคาเปิดอยู่เลย TP ไปแล้ว → ข้ามสัญญาณ', () => {
    const data = bars([
      [100, 101, 99, 100],
      [106, 107, 105.5, 106.5],
    ]);
    const res = simulate(data, [long(0, 98, 105)], { tf: 'M15' });
    expect(res.trades).toHaveLength(0);
    expect(res.skipped).toBe(1);
  });
});

describe('simulate — limit orders', () => {
  it('ราคาย่อลงมาถึง limit → เข้าที่ราคา limit', () => {
    const data = bars([
      [100, 101, 99, 100.5], // 0 สัญญาณ: buy limit 99
      [100.5, 101, 99.8, 100], // ยังไม่ถึง
      [100, 100.2, 98.8, 99.5], // low 98.8 ≤ 99 → fill
      [99.5, 103.5, 99.4, 103], // TP 103
    ]);
    const t = simulate(data, [long(0, 98, 103, { entryType: 'limit', entry: 99 })], { tf: 'M15' }).trades[0]!;
    expect(t).toMatchObject({ entryIndex: 2, entry: 99, exitReason: 'tp' });
    expect(t.r).toBeCloseTo(4);
  });

  it('ราคาไปถึง TP ก่อนจะย่อมาเข้า → ยกเลิก', () => {
    const data = bars([
      [100, 101, 99.5, 100.5],
      [100.5, 103.5, 100, 103], // ถึง TP 103 ก่อน
      [103, 103, 98.5, 99], // ค่อยลงมา
    ]);
    const res = simulate(data, [long(0, 98, 103, { entryType: 'limit', entry: 99 })], { tf: 'M15' });
    expect(res.trades).toHaveLength(0);
    expect(res.skipped).toBe(1);
  });

  it('แท่งที่ limit ถูกจับแล้วแตะ TP ด้วย → ยังไม่นับ TP (ไม่รู้ลำดับ)', () => {
    const data = bars([
      [100, 101, 99.5, 100.5],
      [100.5, 103.5, 98.8, 101], // ทั้งย่อถึง 99 และขึ้นถึง 103 ในแท่งเดียว
      [101, 103.2, 100.5, 103], // TP แท่งถัดไป
    ]);
    const t = simulate(data, [long(0, 98, 103, { entryType: 'limit', entry: 99 })], { tf: 'M15' }).trades[0]!;
    expect(t).toMatchObject({ entryIndex: 1, exitIndex: 2, exitReason: 'tp' });
  });

  it('limit ที่ยังรออยู่จองช่องไว้ — สัญญาณระหว่างนั้นถูกข้ามแม้สุดท้าย limit จะไม่ถูกจับ (กันแอบดูอนาคต)', () => {
    const data = bars(Array.from({ length: 8 }, () => [100, 100.5, 99.5, 100] as [number, number, number, number]));
    const res = simulate(
      data,
      [
        long(0, 98, 103, { entryType: 'limit', entry: 99, expiryBars: 3 }), // รอแท่ง 1–3 แล้วหมดอายุ
        long(2, 98, 103), // มาระหว่าง limit ยังรอ → ข้าม
        long(3, 98, 103), // แท่ง 3 = แท่งที่ limit หมดอายุ → รับได้ (เข้าแท่ง 4)
      ],
      { tf: 'M15' },
    );
    expect(res.trades.map((t) => t.signalIndex)).toEqual([3]);
    expect(res.skipped).toBe(2);
  });

  it('หมดอายุก่อนถึงราคา → ยกเลิก', () => {
    const data = bars(Array.from({ length: 8 }, () => [100, 100.5, 99.5, 100] as [number, number, number, number]));
    const res = simulate(data, [long(0, 98, 103, { entryType: 'limit', entry: 99, expiryBars: 3 })], { tf: 'M15' });
    expect(res.trades).toHaveLength(0);
  });
});

describe('computeStats', () => {
  const mk = (r: number, i: number): Trade => ({
    signalIndex: i,
    entryIndex: i,
    exitIndex: i + 1,
    entryTime: i,
    exitTime: i + 1,
    direction: i % 2 ? 'short' : 'long',
    entry: 1,
    sl: 0,
    tp: 2,
    exit: 1,
    exitReason: r > 0 ? 'tp' : 'sl',
    r,
    barsHeld: 2,
    reason: '',
  });

  it('คิด win rate, expectancy, PF, max drawdown, แพ้ติดกัน', () => {
    const s = computeStats([2, -1, -1, -1, 2, 2].map(mk), { riskPct: 1, initialBalance: 1000 });
    expect(s.trades).toBe(6);
    expect(s.winRate).toBeCloseTo(0.5);
    expect(s.expectancyR).toBeCloseTo(0.5);
    expect(s.totalR).toBeCloseTo(3);
    expect(s.profitFactor).toBeCloseTo(2);
    expect(s.maxDrawdownR).toBeCloseTo(3); // จาก +2 ลงไป −1
    expect(s.maxConsecLosses).toBe(3);
    expect(s.finalBalance).toBeCloseTo(1000 * 1.02 * 0.99 ** 3 * 1.02 * 1.02);
  });

  it('ไม่มีเทรด → ค่าเป็นศูนย์ไม่ error', () => {
    expect(computeStats([], { riskPct: 1, initialBalance: 1000 }).trades).toBe(0);
  });
});

describe('htfView', () => {
  it('แท่ง H1 ใช้ได้ตั้งแต่แท่ง M15 ที่ปิดตรงกับเวลาปิดของ H1', () => {
    const ltf = generateSampleCandles({ count: 12, timeframe: 'M15', startPrice: 100, startTime: 0 });
    const v = htfView(ltf, 'M15', 'H1');
    expect(v.candles).toHaveLength(3);
    expect(v.availableAt).toEqual([3, 7, 11]); // แท่ง M15 ที่ 3 ปิดตอน 01:00 = H1 แรกปิด
    expect(lastClosedHtf(v, 2)).toBe(-1);
    expect(lastClosedHtf(v, 3)).toBe(0);
    expect(lastClosedHtf(v, 10)).toBe(1);
  });

  it('แท่ง HTF สุดท้ายที่ยังไม่ครบ → Infinity', () => {
    const ltf = generateSampleCandles({ count: 10, timeframe: 'M15', startPrice: 100, startTime: 0 });
    expect(htfView(ltf, 'M15', 'H1').availableAt.at(-1)).toBe(Infinity);
  });
});

describe('randomBaseline', () => {
  it('seed เดิมได้ผลเดิม และคืนค่าสถิติครบ', () => {
    const data = generateSampleCandles({ count: 3000, timeframe: 'M15', startPrice: 2650, seed: 3 });
    const sigs: Signal[] = [];
    for (let i = 50; i < 2900; i += 60) sigs.push(long(i, data[i]!.close - 5, data[i]!.close + 10));
    const { trades } = simulate(data, sigs, { tf: 'M15' });
    const a = randomBaseline(data, trades, { tf: 'M15' }, { runs: 50, seed: 1 });
    const b = randomBaseline(data, trades, { tf: 'M15' }, { runs: 50, seed: 1 });
    expect(a).toEqual(b);
    expect(a.runs).toBe(50);
    expect(a.p5).toBeLessThanOrEqual(a.p50);
    expect(a.p50).toBeLessThanOrEqual(a.p95);
    expect(a.percentile).toBeGreaterThanOrEqual(0);
    expect(a.percentile).toBeLessThanOrEqual(100);
  });
});

describe('runBacktest', () => {
  it('แบ่ง in-sample / out-of-sample ตามเวลา 70/30', () => {
    const data = generateSampleCandles({ count: 2000, timeframe: 'M15', startPrice: 2650, seed: 7 });
    const sigs: Signal[] = [];
    for (let i = 20; i < 1990; i += 40) sigs.push(long(i, data[i]!.close - 4, data[i]!.close + 8));
    const res = runBacktest(data, sigs, { tf: 'M15', baselineRuns: 20 });
    expect(res.splitTime).toBe(data[1400]!.time);
    expect(res.inSample.trades + res.outOfSample.trades).toBe(res.stats.trades);
    expect(res.trades.every((t, k) => k === 0 || t.entryIndex > res.trades[k - 1]!.exitIndex - 1)).toBe(true);
    expect(res.equity).toHaveLength(res.trades.length + 1);
    expect(res.baseline?.runs).toBe(20);
  });
});

describe('simulate — overnight swap', () => {
  it('ไม้ที่ถือข้ามคืน 21:00 UTC หักลบค่า Swap ออกจาก R', () => {
    // จันทร์ 15:00 UTC (12 Oct 2026)
    const mon15 = Date.UTC(2026, 9, 12, 15, 0, 0);
    const mon18 = Date.UTC(2026, 9, 12, 18, 0, 0);
    // อังคาร 08:00 UTC (13 Oct 2026) — ข้าม 21:00 UTC
    const tue08 = Date.UTC(2026, 9, 13, 8, 0, 0);

    const testCandles: Candle[] = [
      { time: mon15, open: 2650, high: 2652, low: 2648, close: 2650, volume: 10 }, // 0: signal
      { time: mon18, open: 2650, high: 2655, low: 2649, close: 2652, volume: 10 }, // 1: entry 2650
      { time: tue08, open: 2655, high: 2675, low: 2654, close: 2672, volume: 10 }, // 2: hit TP 2670
    ];

    const sig: Signal = {
      index: 0,
      direction: 'long',
      entryType: 'market',
      entry: 2650,
      sl: 2640, // risk = 10
      tp: 2670, // gross = +2R
      reason: 'test swap',
    };

    const { trades } = simulate(testCandles, [sig], {
      tf: 'H4',
      swap: {
        swapLong: -28.5,
        swapShort: 14.2,
        swapMode: 'points',
        point: 0.01,
        digits: 2,
      },
    });

    expect(trades).toHaveLength(1);
    const t = trades[0]!;
    expect(t.holdingNights).toBe(1);
    expect(t.effectiveNights).toBe(1);
    expect(t.grossR).toBeCloseTo(2.0);
    // Swap cost in points = -28.5 pt -> in price = -0.285 -> in R = -0.285 / 10 = -0.0285 R
    expect(t.swapR).toBeCloseTo(-0.0285);
    expect(t.r).toBeCloseTo(2.0 - 0.0285);

    // ตรวจสอบใน computeStats
    const stats = computeStats(trades, { riskPct: 1, initialBalance: 1000 });
    expect(stats.totalSwapR).toBeCloseTo(-0.0285);
  });

  it('ไม้ที่ถือข้ามคืนวันพุธ คิด Triple Swap (3 เท่า)', () => {
    // พุธ 18:00 UTC (14 Oct 2026) -> พฤหัสบดี 08:00 UTC (15 Oct 2026)
    const wed18 = Date.UTC(2026, 9, 14, 18, 0, 0);
    const wed20 = Date.UTC(2026, 9, 14, 20, 0, 0);
    const thu08 = Date.UTC(2026, 9, 15, 8, 0, 0);

    const testCandles: Candle[] = [
      { time: wed18, open: 2650, high: 2652, low: 2648, close: 2650, volume: 10 },
      { time: wed20, open: 2650, high: 2655, low: 2649, close: 2652, volume: 10 },
      { time: thu08, open: 2655, high: 2675, low: 2654, close: 2672, volume: 10 },
    ];

    const sig: Signal = {
      index: 0,
      direction: 'long',
      entryType: 'market',
      entry: 2650,
      sl: 2640,
      tp: 2670,
      reason: 'test wednesday triple swap',
    };

    const { trades } = simulate(testCandles, [sig], {
      tf: 'H4',
      swap: {
        swapLong: -28.5,
        swapShort: 14.2,
        swapMode: 'points',
        point: 0.01,
        digits: 2,
      },
    });

    expect(trades).toHaveLength(1);
    const t = trades[0]!;
    expect(t.holdingNights).toBe(1);
    expect(t.effectiveNights).toBe(3);
    // 3 nights * (-28.5 pt) = -85.5 pt -> in price = -0.855 -> in R = -0.855 / 10 = -0.0855 R
    expect(t.swapR).toBeCloseTo(-0.0855);
    expect(t.r).toBeCloseTo(2.0 - 0.0855);
  });
});

describe('simulate — ตัวกรองต้นทุน (maxCostRatio)', () => {
  const flat = bars(Array.from({ length: 12 }, () => [100, 101, 99.4, 100] as [number, number, number, number]));

  it('market: คิดจากราคาเปิดแท่งถัดไปรวม spread · เท่าเกณฑ์พอดี = เข้า เกินนิดเดียว = ไม่เข้า', () => {
    // long เข้าที่ 100 + 0.3 = 100.3 → SL 97.3 ห่าง 3 = 10% พอดี
    const at = simulate(flat, [long(0, 97.3, 110)], { tf: 'M15', spread: 0.3, maxCostRatio: 0.1 });
    expect([at.trades.length, at.skipped, at.skippedCost]).toEqual([1, 0, 0]);
    const over = simulate(flat, [long(0, 97.4, 110)], { tf: 'M15', spread: 0.3, maxCostRatio: 0.1 });
    expect([over.trades.length, over.skipped, over.skippedCost]).toEqual([0, 1, 1]);
    // short เข้าที่ bid 100 → SL 103 ห่าง 3
    expect(simulate(flat, [short(0, 103, 90)], { tf: 'M15', spread: 0.3, maxCostRatio: 0.1 }).trades).toHaveLength(1);
    expect(simulate(flat, [short(0, 102.9, 90)], { tf: 'M15', spread: 0.3, maxCostRatio: 0.1 }).skippedCost).toBe(1);
  });

  it('limit: คิดจากราคาที่ตั้งรอ · เท่าเกณฑ์พอดี = ตั้ง เกิน = ไม่ตั้ง', () => {
    const limit = (sl: number) => long(0, sl, 110, { entryType: 'limit', entry: 99.8 });
    const opts = { tf: 'M15' as const, spread: 0.3, maxCostRatio: 0.1 };
    expect(simulate(flat, [limit(96.8)], opts).trades).toHaveLength(1);
    const over = simulate(flat, [limit(96.9)], opts);
    expect([over.trades.length, over.skipped, over.skippedCost]).toEqual([0, 1, 1]);
  });

  it('limit ที่ถูกกรองไม่จองช่อง → สัญญาณถัดไปยังเข้าได้', () => {
    const waiting = long(0, 89.5, 110, { entryType: 'limit', entry: 90, expiryBars: 10 }); // ไม่มีวันถูกจับ แต่ SL แคบ
    const next = long(2, 95, 110);
    const free = simulate(flat, [waiting, next], { tf: 'M15', spread: 0.3 });
    expect([free.trades.length, free.skipped, free.skippedCost]).toEqual([0, 2, 0]);
    const filtered = simulate(flat, [waiting, next], { tf: 'M15', spread: 0.3, maxCostRatio: 0.1 });
    expect(filtered.trades.map((t) => t.signalIndex)).toEqual([2]);
    expect([filtered.skipped, filtered.skippedCost]).toEqual([1, 1]);
  });

  it('spread 0 หรือไม่รู้ spread → ไม่ตัดไม้', () => {
    const tight = long(0, 99.3, 110);
    expect(simulate(flat, [tight], { tf: 'M15', spread: 0, maxCostRatio: 0.1 }).skippedCost).toBe(0);
    expect(simulate(flat, [tight], { tf: 'M15', maxCostRatio: 0.1 }).trades).toHaveLength(1);
  });

  it('ไม่ส่งค่า หรือ 0 → ผลเท่าเดิมทุกตัวเลข · ส่งค่า → เหลือเฉพาะไม้ที่ต้นทุนไม่เกิน', () => {
    const data = generateSampleCandles({ count: 4000, timeframe: 'M15', startPrice: 2650, seed: 11 });
    const sigs: Signal[] = [];
    for (let i = 20; i < 3900; i += 30) sigs.push(long(i, data[i]!.close - 1 - (i % 7), data[i]!.close + 12));
    const base = { tf: 'M15' as const, spread: 0.35, baselineRuns: 20 };
    const plain = runBacktest(data, sigs, base);
    expect(runBacktest(data, sigs, { ...base, maxCostRatio: 0 })).toEqual(plain);
    expect(plain.skippedCost).toBe(0);

    const res = runBacktest(data, sigs, { ...base, maxCostRatio: 0.1 });
    expect(res.skippedCost).toBeGreaterThan(0);
    expect(res.stats.trades).toBeGreaterThan(0);
    expect(res.trades.every((t) => 0.35 / Math.abs(t.entry - t.sl) <= 0.1 + 1e-9)).toBe(true);
    // การสุ่มเทียบใช้ระยะ SL ของไม้ที่ผ่านแล้ว และไม่กรองซ้ำ
    expect(res.baseline).toEqual(randomBaseline(data, res.trades, { tf: 'M15', spread: 0.35 }, { runs: 20, seed: 42 }));
  });
});
