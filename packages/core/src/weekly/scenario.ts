import { atr } from '../indicators/atr';
import { createRng } from '../random';
import type { Candle } from '../types';

/**
 * ให้คะแนนแผนรายสัปดาห์ (docs/rules.md D17)
 * แอปเป็นคนคิดจากราคาจริง ไม่ให้ AI ที่เขียนแผนตัดสินตัวเอง
 */
export const WEEKLY_SCORE = {
  /** สุ่มกี่จุดเพื่อหาโอกาส "ถ้าเดา" */
  guessDraws: 500,
  /** ต้องมีกี่ข้อถึงจะเลิกขึ้นว่า "ข้อมูลยังน้อย" */
  minCounted: 20,
  atrPeriod: 14,
};

/** "ถ้าปิดผ่าน trigger อาจไปถึง target · ผิดทางเมื่อปิดผ่าน invalidation" */
export interface WeeklyScenario {
  direction: 'up' | 'down';
  trigger: number;
  target: number;
  invalidation: number;
}

/**
 * hit = ถึงเป้า · failed = ผิดทาง · unfinished = หมดสัปดาห์ก่อน · not-triggered = ไม่เกิดเงื่อนไข
 * void = แท่ง trigger ปิดเลยเป้าไปแล้ว · incomplete = ราคาไม่ครบ
 */
export type ScenarioOutcome = 'hit' | 'failed' | 'unfinished' | 'not-triggered' | 'void' | 'incomplete';

export interface ScenarioResult {
  outcome: ScenarioOutcome;
  triggerTime: number | null;
  triggerClose: number | null;
  /** แท่งที่ถึงเป้า / ผิดทาง */
  endTime: number | null;
  /** จำนวนแท่งที่เหลือในช่วงหลังแท่ง trigger */
  barsAfter: number;
}

const none = (outcome: ScenarioOutcome): ScenarioResult => ({
  outcome,
  triggerTime: null,
  triggerClose: null,
  endTime: null,
  barsAfter: 0,
});

/** เดินตั้งแต่แท่ง from ไม่เกิน count แท่ง: เป้านับที่ไส้ ผิดทางนับที่ราคาปิด เกิดพร้อมกัน = ผิดทาง */
function resolve(candles: readonly Candle[], from: number, count: number, up: boolean, target: number, invalidation: number) {
  const end = Math.min(candles.length, from + count);
  for (let i = from; i < end; i++) {
    const c = candles[i]!;
    if (up ? c.close < invalidation : c.close > invalidation) return { outcome: 'failed' as const, index: i };
    if (up ? c.high >= target : c.low <= target) return { outcome: 'hit' as const, index: i };
  }
  return { outcome: 'unfinished' as const, index: null };
}

/**
 * ตรวจผล 1 ข้อ — candles = แท่งที่ปิดแล้วในช่วงที่นับเท่านั้น (แท่งแรกเปิดหลังสร้างแผน)
 * causal: เดินทีละแท่ง ผลที่จบแล้วไม่ขึ้นกับแท่งหลังจากนั้น
 */
export function scoreScenario(candles: readonly Candle[], s: WeeklyScenario, complete = true): ScenarioResult {
  if (!complete || candles.length === 0) return none('incomplete');
  const up = s.direction === 'up';
  const k = candles.findIndex((c) => (up ? c.close > s.trigger : c.close < s.trigger));
  if (k < 0) return none('not-triggered');
  const bar = candles[k]!;
  const base = { triggerTime: bar.time, triggerClose: bar.close, barsAfter: candles.length - 1 - k };
  if (up ? bar.close >= s.target : bar.close <= s.target) return { ...base, outcome: 'void', endTime: null };
  const r = resolve(candles, k + 1, base.barsAfter, up, s.target, s.invalidation);
  return { ...base, outcome: r.outcome, endTime: r.index === null ? null : candles[r.index]!.time };
}

export const isCounted = (o: ScenarioOutcome) => o === 'hit' || o === 'failed' || o === 'unfinished';

/**
 * โอกาสถึงเป้า "ถ้าเดา": เริ่มจากจุดสุ่มในอดีตของ symbol เดียวกัน ใช้ทิศ ระยะ (× ATR) จำนวนแท่ง และกฎชุดเดียวกัน
 * history = แท่งก่อนสร้างแผนเท่านั้น · atr = ATR ของ TF เดียวกัน ณ ตอนสร้างแผน · คืน null ถ้าคิดไม่ได้
 */
export function guessHitRate(
  history: readonly Candle[],
  s: WeeklyScenario,
  result: ScenarioResult,
  opts: { atr: number; seed: number; draws?: number },
): number | null {
  if (!isCounted(result.outcome) || result.triggerClose === null || !(opts.atr > 0)) return null;
  const first = WEEKLY_SCORE.atrPeriod - 1;
  const span = history.length - result.barsAfter - first;
  // ประวัติต้องยาวพอให้จุดสุ่มไม่ซ้ำกันแทบทั้งหมด
  if (span < 100) return null;

  const up = s.direction === 'up';
  const sign = up ? 1 : -1;
  const toTarget = Math.abs(s.target - result.triggerClose) / opts.atr;
  const toInvalid = Math.abs(result.triggerClose - s.invalidation) / opts.atr;
  const atrs = atr(history, WEEKLY_SCORE.atrPeriod);
  const rng = createRng(opts.seed);
  const draws = opts.draws ?? WEEKLY_SCORE.guessDraws;
  let hits = 0;
  for (let d = 0; d < draws; d++) {
    const i = first + Math.floor(rng() * span);
    const a = atrs[i]!;
    const c = history[i]!.close;
    const r = resolve(history, i + 1, result.barsAfter, up, c + sign * toTarget * a, c - sign * toInvalid * a);
    if (r.outcome === 'hit') hits++;
  }
  return hits / draws;
}

export interface ScoreSummary {
  /** ข้อที่ผ่าน trigger และตัดสินได้ (รวม "ยังไม่จบ") */
  counted: number;
  hits: number;
  hitRate: number | null;
  guessRate: number | null;
  /** มีข้อมูลพอจะเริ่มเชื่อตัวเลขไหม */
  enough: boolean;
}

/** รวมคะแนน — ใช้เฉพาะข้อที่มีตัวเทียบ เพื่อให้สองตัวเลขมาจากชุดเดียวกัน */
export function summarizeScores(rows: readonly { outcome: ScenarioOutcome; guess: number | null }[]): ScoreSummary {
  const used = rows.filter((r) => isCounted(r.outcome) && r.guess !== null);
  const n = used.length;
  const hits = used.filter((r) => r.outcome === 'hit').length;
  return {
    counted: n,
    hits,
    hitRate: n ? hits / n : null,
    guessRate: n ? used.reduce((a, r) => a + r.guess!, 0) / n : null,
    enough: n >= WEEKLY_SCORE.minCounted,
  };
}
