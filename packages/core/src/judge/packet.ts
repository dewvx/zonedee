import type { Signal } from '../backtest/types';
import { atr } from '../indicators/atr';
import { htfView, lastClosedHtf } from '../mtf';
import { practiceFacts } from '../practice';
import { keyLevels } from '../scan/key-levels';
import { getStrategy, type StrategyDef } from '../strategies';
import { detectStructure } from '../structure/market-structure';
import type { Candle } from '../types';
import { JUDGE } from './config';

export type JudgeSession = 'เอเชีย' | 'ลอนดอน' | 'นิวยอร์ก';

/** แท่งที่ AI เห็น — ไม่มีวันที่และชั่วโมง (ชั่วโมงบอกใบ้ว่าเป็นทอง เพราะทองมีช่วงพัก) */
export interface JudgeBar {
  day: string;
  /** เฉพาะ H1 */
  session: JudgeSession | null;
  o: number;
  h: number;
  l: number;
  c: number;
}

export interface JudgeBreak {
  type: 'BOS' | 'CHoCH';
  direction: 'up' | 'down';
  barsAgo: number;
}

type Trend = 'up' | 'down' | 'side' | null;

export interface JudgeFacts {
  /** null = ไม่ชัด */
  trendH4: Trend;
  trendD1: Trend;
  structureH1: JudgeBreak | null;
  structureH4: JudgeBreak | null;
  /** แนวรับต้าน H4 · towardTargetAtr บวก = อยู่ทางเดียวกับเป้า */
  levels: { side: 'support' | 'resistance'; towardTargetAtr: number; beforeTarget: boolean; touches: number; strength: 1 | 2 | 3 }[];
  slAtr: number;
  tpAtr: number;
  reward: number;
  cost: 'low' | 'mid' | 'high';
  /** ATR ตอนนี้ ÷ ค่ากลางของ ATR ช่วงล่าสุด */
  atrRatio: number;
}

/** ทุกอย่างที่ AI เห็นเกี่ยวกับสัญญาณหนึ่งครั้ง ราคาเป็นสเกลสมมติทั้งหมด */
export interface JudgePacket {
  strategy: { id: string; name: string; description: string };
  order: {
    direction: 'long' | 'short';
    entryType: 'market' | 'limit';
    entry: number;
    sl: number;
    tp: number;
    expiryBars: number | null;
    reason: string;
  };
  day: string;
  session: JudgeSession;
  facts: JudgeFacts;
  bars: { H1: JudgeBar[]; H4: JudgeBar[]; D1: JudgeBar[] };
}

const DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'];
const dayOf = (time: number) => DAYS[new Date(time).getUTCDay()]!;
function sessionOf(time: number): JudgeSession {
  const hour = new Date(time).getUTCHours();
  return hour < JUDGE.sessionStart.london ? 'เอเชีย' : hour < JUDGE.sessionStart.newYork ? 'ลอนดอน' : 'นิวยอร์ก';
}

/** ปัดทศนิยม (ไม่คืน −0 เพราะทำให้ข้อความไม่ตรงกัน) */
const round = (v: number, digits: number) => Number(v.toFixed(digits)) || 0;

/** ราคาจริง → สเกลสมมติของหน้าต่างนี้ · null = ATR ยังไม่มีหรือเป็น 0 */
function scaler(window: readonly Candle[]): ((price: number) => number) | null {
  const a = atr(window, JUDGE.atrPeriod).at(-1);
  const close = window.at(-1)?.close;
  if (!a || close === undefined) return null;
  return (price) => JUDGE.scaleBase + ((price - close) / a) * JUDGE.scaleAtr;
}

/** แปลงทั้งหน้าต่างเป็นสเกลสมมติ (ติดลบได้ ท่ายังให้สัญญาณเดิม) — ห้ามปัดตรงนี้ เพราะท่าต้องรันบนแท่งชุดนี้ */
export function scaleWindow(window: readonly Candle[]): Candle[] {
  const f = scaler(window);
  if (!f) throw new Error('scaleWindow: แท่งไม่พอคิด ATR');
  return window.map((c) => ({ ...c, open: f(c.open), high: f(c.high), low: f(c.low), close: f(c.close) }));
}

function lastBreak(candles: readonly Candle[]): JudgeBreak | null {
  const e = detectStructure(candles).at(-1);
  return e ? { type: e.type, direction: e.direction === 'bull' ? 'up' : 'down', barsAgo: candles.length - 1 - e.confirmIndex } : null;
}

const toBar = (c: Candle, withSession: boolean): JudgeBar => ({
  day: dayOf(c.time),
  session: withSession ? sessionOf(c.time) : null,
  o: round(c.open, 1),
  h: round(c.high, 1),
  l: round(c.low, 1),
  c: round(c.close, 1),
});

/** สร้างข้อมูลจากแท่งที่แปลงสเกลแล้ว (แท่งสุดท้าย = แท่งสัญญาณ) · signal อยู่ในสเกลเดียวกัน */
export function packetFrom(scaled: readonly Candle[], strategy: StrategyDef, signal: Signal, cost: JudgeFacts['cost']): JudgePacket {
  const last = scaled.at(-1)!;
  const closed = (tf: 'H4' | 'D1') => {
    const v = htfView(scaled, JUDGE.tf, tf);
    return v.candles.slice(0, lastClosedHtf(v, scaled.length - 1) + 1);
  };
  const h4 = closed('H4');
  const d1 = closed('D1');
  const order = { direction: signal.direction, entry: signal.entry, sl: signal.sl, tp: signal.tp };
  const side = signal.direction === 'long' ? 1 : -1;
  const slAtr = Math.abs(signal.entry - signal.sl) / JUDGE.scaleAtr;
  const tpAtr = Math.abs(signal.tp - signal.entry) / JUDGE.scaleAtr;

  const near = keyLevels(h4);
  const levels = [
    ...(near?.supports ?? []).map((l) => ({ ...l, side: 'support' as const })),
    ...(near?.resistances ?? []).map((l) => ({ ...l, side: 'resistance' as const })),
  ].map((l) => {
    const toward = ((l.price - signal.entry) * side) / JUDGE.scaleAtr;
    return { side: l.side, towardTargetAtr: round(toward, 2), beforeTarget: toward > 0 && toward < tpAtr, touches: l.touches, strength: l.strength };
  });

  const ranges = atr(scaled, JUDGE.atrPeriod).slice(-JUDGE.atrMedianBars).filter((x): x is number => x !== null);
  const sorted = [...ranges].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  return {
    strategy: { id: strategy.id, name: strategy.name, description: strategy.description },
    order: {
      direction: signal.direction,
      entryType: signal.entryType,
      entry: round(signal.entry, 1),
      sl: round(signal.sl, 1),
      tp: round(signal.tp, 1),
      expiryBars: signal.entryType === 'limit' ? (signal.expiryBars ?? null) : null,
      reason: signal.reason,
    },
    day: dayOf(last.time),
    session: sessionOf(last.time),
    facts: {
      trendH4: practiceFacts(h4, order).trend,
      trendD1: practiceFacts(d1, order).trend,
      structureH1: lastBreak(scaled),
      structureH4: lastBreak(h4),
      levels,
      slAtr: round(slAtr, 2),
      tpAtr: round(tpAtr, 2),
      reward: round(tpAtr / slAtr, 2),
      cost,
      atrRatio: round(ranges.at(-1)! / median, 2),
    },
    bars: {
      H1: scaled.slice(-JUDGE.bars.H1).map((c) => toBar(c, true)),
      H4: h4.slice(-JUDGE.bars.H4).map((c) => toBar(c, false)),
      D1: d1.slice(-JUDGE.bars.D1).map((c) => toBar(c, false)),
    },
  };
}

/**
 * window จบตรงแท่งสัญญาณ · signal = ราคาจริง · spread = หน่วยราคาจริง
 * null = ท่าไม่ให้สัญญาณที่แท่งสุดท้าย หรือสัญญาณบนสเกลใหม่ไม่ตรงกับของจริง
 * `reason` มาจากการรันท่าซ้ำบนแท่งที่แปลงแล้ว เพราะข้างในมีราคา
 */
export function buildPacket(window: readonly Candle[], strategyId: string, spread: number): { signal: Signal; packet: JudgePacket } | null {
  const strategy = getStrategy(strategyId);
  const f = scaler(window);
  if (!strategy || !f) return null;
  const atLast = (candles: readonly Candle[]) => strategy.generate({ candles, tf: JUDGE.tf }).filter((s) => s.index === window.length - 1);
  const signal = atLast(window)[0];
  if (!signal) return null;
  const scaled = scaleWindow(window);
  const same = atLast(scaled).find(
    (s) =>
      s.direction === signal.direction &&
      Math.abs(s.sl - f(signal.sl)) <= JUDGE.scaleTolerance &&
      Math.abs(s.tp - f(signal.tp)) <= JUDGE.scaleTolerance,
  );
  if (!same) return null;
  const ratio = spread / Math.abs(signal.entry - signal.sl);
  const [low, mid] = JUDGE.costLevels;
  // เผื่อเศษทศนิยมที่ขอบ
  const cost = ratio < low - 1e-9 ? 'low' : ratio <= mid + 1e-9 ? 'mid' : 'high';
  return { signal, packet: packetFrom(scaled, strategy, same, cost) };
}
