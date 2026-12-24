import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSampleCandles, getStrategy, runBacktest, TIMEFRAME_MS } from '@zonedee/core';
import { MAX_BARS, backtestOne } from '../src/backtest';
import { ingest } from '../src/ingest';
import { CandleStore } from '../src/store';
import { findSymbol, type SymbolConfig } from '../src/symbols';

const MON = Date.UTC(2026, 9, 12);
const gold: SymbolConfig = {
  ...findSymbol('XAUUSD')!,
  source: 'mt5',
  sourceSymbol: 'GOLD',
  natives: [{ tf: 'M1', maxDays: 3650, chunkDays: 30 }],
};
const req = { symbol: 'XAUUSD', tf: 'M15', strategy: 'sk-fibo', baselineRuns: 20, spreadPoints: 30, enableSwap: false };

/** M1 จำลอง + ทุก 1,000 นาที ราคาสะบัดขึ้น แล้วลงแรงกว่าระยะ SL/TP ในแท่ง M15 เดียวกัน ให้มีแท่งที่โดนทั้ง SL และ TP */
const m1Data = () =>
  generateSampleCandles({ count: 20_000, timeframe: 'M1', startPrice: 2650, startTime: MON, seed: 9 }).map((c, i) =>
    i % 1000 === 992 ? { ...c, high: c.high + 500 } : i % 1000 === 997 ? { ...c, low: c.low - 500 } : c,
  );

let store: CandleStore;
beforeEach(() => {
  store = new CandleStore(':memory:');
  ingest(store, gold, 'M1', m1Data());
});
afterEach(() => store.close());

describe('CandleStore.range + limit', () => {
  it('คืนเฉพาะ N แท่งล่าสุดของช่วง เรียงเก่า → ใหม่', () => {
    const to = MON + 100 * 60_000;
    const all = store.range('XAUUSD', 'M1', MON, to);
    expect(all).toHaveLength(100);
    expect(store.range('XAUUSD', 'M1', MON, to, 7)).toEqual(all.slice(-7));
    expect(store.range('XAUUSD', 'M1', MON, to, 500)).toEqual(all);
  });
});

describe('backtest โหลดข้อมูลช่วงยาว', () => {
  it('ไม่ดึง M1 ทั้งช่วงขึ้นหน่วยความจำ — ขอทีละไม่เกิน 1 แท่งของ TF ที่รัน', () => {
    const range = vi.spyOn(store, 'range');
    const res = backtestOne(store, gold, req);
    expect(res.meta.fineData).toBe(true);
    const m1Rows = range.mock.calls.flatMap((c, i) => (c[1] === 'M1' ? [range.mock.results[i]!.value.length as number] : []));
    expect(m1Rows.length).toBeGreaterThan(0);
    expect(Math.max(...m1Rows)).toBeLessThanOrEqual(15);
  });

  it('ผลเท่ากับการส่ง M1 ทั้งชุดเข้า engine ตรงๆ', () => {
    const candles = store.range('XAUUSD', 'M15', 0, Number.MAX_SAFE_INTEGER);
    const m1 = store.range('XAUUSD', 'M1', 0, Number.MAX_SAFE_INTEGER);
    const signals = getStrategy('sk-fibo')!.generate({ candles, tf: 'M15' });
    const opts = { tf: 'M15' as const, spread: 0.3, baselineRuns: 20 };
    const full = runBacktest(candles, signals, { ...opts, fine: { tf: 'M1', candles: m1 } });
    // ข้อมูลชุดนี้ต้องมีแท่งที่ M1 เปลี่ยนคำตอบจริง ไม่งั้นเทสต์นี้ไม่ได้พิสูจน์อะไร
    expect(runBacktest(candles, signals, opts)).not.toEqual(full);
    expect(backtestOne(store, gold, req).result).toEqual(full);
  });

  it('จำกัดจำนวนแท่งของ TF ที่รันตั้งแต่ใน query (ไม่ใช่โหลดมาแล้วค่อยตัด)', () => {
    const range = vi.spyOn(store, 'range');
    backtestOne(store, gold, { ...req, tf: 'M1', strategy: 'ema-cross', from: MON, to: MON + 5000 * TIMEFRAME_MS.M1 });
    const main = range.mock.calls.filter((c) => c[1] === 'M1');
    expect(MAX_BARS).toBeGreaterThan(0);
    expect(main).toHaveLength(1);
    expect(main[0]![4]).toBe(MAX_BARS);
  });
});
