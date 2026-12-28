import {
  DEFAULTS,
  atr,
  detectStructure,
  isBucketClosed,
  isUsDst,
  keyLevels,
  watchMetrics,
  type Candle,
  type KeyLevel,
} from '@zonedee/core';
import type { CandleStore } from '../store';
import type { SymbolConfig } from '../symbols';
import { WEEKLY } from './config';
import type { FactBar, SymbolFacts } from './types';
import { WEEK_MS, weekEnd } from './week';

const DAY = 86_400_000;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const round = (v: number, d: number) => Number(v.toFixed(d));

/**
 * เตรียมข้อมูล 1 symbol จากแท่งที่ปิดแล้ว ณ เวลา now
 * คืนข้อความ = ใช้ไม่ได้เพราะอะไร (ไม่มีข้อมูล / ราคาเก่า)
 */
export function buildFacts(
  store: CandleStore,
  cfg: SymbolConfig,
  now: number,
  start: number,
  earnings: number | null = null,
): SymbolFacts | string {
  const closed = (tf: 'D1' | 'W1', n: number) =>
    store.latest(cfg.symbol, tf, n).filter((c) => isBucketClosed(c.time, tf, now, tf === 'D1' ? cfg.d1Cutoff : 'utc'));
  const d1 = closed('D1', 600);
  const last = d1.at(-1);
  if (!last || d1.length < 60) return 'ยังมีราคาไม่พอ';
  if (now - (last.time + DAY) > WEEKLY.staleDays * DAY)
    return `ราคาเก่า (ล่าสุด ${day(last.time)})${cfg.source === 'mt5' ? ' — เปิด MT5 แล้วกดเติมตัวที่ขาด' : ''}`;

  const p = (v: number) => round(v, cfg.digits);
  const pOrNull = (v: number | null | undefined) => (v == null ? null : p(v));
  const pct = (v: number | null) => (v === null ? null : round(v, 1));
  const m = watchMetrics(d1)!;
  const lv = keyLevels(d1);
  const level = (l: KeyLevel) => ({ price: p(l.price), touches: l.touches, strength: l.strength });
  const ev = detectStructure(d1).at(-1);
  const w1 = closed('W1', WEEKLY.w1Bars + 1);
  const prev = w1.at(-1);
  const row = (c: Candle): FactBar => [day(c.time), p(c.open), p(c.high), p(c.low), p(c.close)];
  return {
    symbol: cfg.symbol,
    name: cfg.description,
    market: cfg.market,
    digits: cfg.digits,
    asOf: day(last.time),
    close: p(last.close),
    previousWeek: prev ? { high: p(prev.high), low: p(prev.low) } : null,
    changePct: { d1: pct(m.change1d), w1: pct(m.change1w), m1: pct(m.change1m), m3: pct(m.change3m), y1: pct(m.change1y) },
    sma50: pOrNull(m.sma50),
    sma200: pOrNull(m.sma200),
    rsi14: m.rsi14 === null ? null : round(m.rsi14, 1),
    atr14: pOrNull(atr(d1, DEFAULTS.atrPeriod).at(-1)),
    high52w: p(m.high52),
    low52w: p(m.low52),
    supports: (lv?.supports ?? []).map(level),
    resistances: (lv?.resistances ?? []).map(level),
    structure: ev ? { type: ev.type, direction: ev.direction === 'bull' ? 'up' : 'down', level: p(ev.level), date: day(ev.breakTime) } : null,
    earningsDate: earnings !== null && earnings >= start && earnings < start + WEEK_MS ? day(earnings) : null,
    d1: d1.slice(-WEEKLY.d1Bars).map(row),
    w1: w1.slice(-WEEKLY.w1Bars).map(row),
  };
}

export const scoreTf = (cfg: SymbolConfig) => (cfg.market === 'us-stock' ? 'D1' : 'H1');

/** เวลาที่แท่งเริ่มซื้อขายจริง — แท่ง D1 หุ้นลงเวลา 00:00 UTC แต่ตลาดเปิด 09:30 นิวยอร์ก */
const opensAt = (cfg: SymbolConfig, c: Candle) =>
  cfg.market === 'us-stock' ? c.time + (isUsDst(c.time) ? 13.5 : 14.5) * 3_600_000 : c.time;

/** แท่งที่ใช้ให้คะแนน: เปิดหลังสร้างแผน และปิดก่อนจบสัปดาห์ */
export function scoringBars(store: CandleStore, cfg: SymbolConfig, createdAt: number, start: number): Candle[] {
  const tf = scoreTf(cfg);
  const ms = tf === 'D1' ? DAY : 3_600_000;
  const from = Math.max(createdAt, start - DAY); // forex เปิดคืนวันอาทิตย์
  return store
    .range(cfg.symbol, tf, from - DAY, weekEnd(start))
    .filter((c) => opensAt(cfg, c) >= createdAt && c.time + ms <= weekEnd(start) && c.time >= start - DAY);
}

/** ประวัติก่อนสร้างแผน สำหรับคิดโอกาส "ถ้าเดา" */
export function guessHistory(store: CandleStore, cfg: SymbolConfig, createdAt: number): Candle[] {
  const tf = scoreTf(cfg);
  const ms = tf === 'D1' ? DAY : 3_600_000;
  return store
    .range(cfg.symbol, tf, createdAt - WEEKLY.historyDays * DAY, createdAt)
    .filter((c) => c.time + ms <= createdAt);
}
