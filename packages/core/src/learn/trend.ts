import { atr } from '../indicators/atr';
import { detectSwings, type SwingPoint } from '../structure/swings';
import type { Candle } from '../types';
import { LEARN } from './config';

export interface TrendReading {
  /** null = กำกวม */
  label: 'up' | 'down' | 'side' | null;
  highs: [SwingPoint, SwingPoint];
  lows: [SwingPoint, SwingPoint];
}

/**
 * เทรนด์แบบยอดและก้น (D18 — ใช้สอนเท่านั้น) จากยอด 2 จุดและก้น 2 จุดล่าสุดที่ยืนยันแล้ว
 * ขึ้น/ลงทั้งคู่ ≥ trendMin ATR = มีทิศ · สวนกัน ≥ trendMin หรือต่างกัน ≤ trendFlat ทั้งคู่ = ไม่มีทิศ · นอกนั้นกำกวม
 * causal: ใช้แค่แท่งที่ให้มา · null = ยอด/ก้นไม่พอ
 */
export function trendOf(candles: readonly Candle[]): TrendReading | null {
  const a = atr(candles, LEARN.atrPeriod).at(-1);
  if (!a) return null;
  const swings = detectSwings(candles, { swingLength: LEARN.trendSwing });
  const highs = swings.filter((s) => s.kind === 'high').slice(-2);
  const lows = swings.filter((s) => s.kind === 'low').slice(-2);
  if (highs.length < 2 || lows.length < 2) return null;
  const h = (highs[1]!.price - highs[0]!.price) / a;
  const l = (lows[1]!.price - lows[0]!.price) / a;
  const min = LEARN.trendMin;
  const flat = LEARN.trendFlat;
  const label =
    h >= min && l >= min ? 'up'
    : h <= -min && l <= -min ? 'down'
    : (h >= min && l <= -min) || (h <= -min && l >= min) || (Math.abs(h) <= flat && Math.abs(l) <= flat) ? 'side'
    : null;
  return { label, highs: highs as [SwingPoint, SwingPoint], lows: lows as [SwingPoint, SwingPoint] };
}
