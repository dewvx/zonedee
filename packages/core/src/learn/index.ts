import { atr } from '../indicators/atr';
import { costQuestion, proofQuestion, rQuestion, sizeQuestion } from './calc-questions';
import {
  candleQuestion,
  fvgQuestion,
  planQuestion,
  stockQuestion,
  structureQuestion,
  sweepQuestion,
  timeframeQuestion,
  trendQuestion,
  zonesQuestion,
} from './chart-questions';
import { LEARN } from './config';
import { atrQuestion, rsiQuestion, smaQuestion } from './indicator-questions';
import type { LearnQuestion, LessonId, QuestionInput } from './types';

export { LEARN } from './config';
export * from './types';
export * from './trend';
export * from './streak';
export * from './progress';

/**
 * ออกโจทย์ 1 ข้อจากกราฟที่ให้มา — คืน null ถ้ากราฟนี้ไม่มีโจทย์แบบที่ขอ หรือกำกวม (ผู้เรียกสุ่มจุดใหม่)
 * เฉลยมาจากตัวหาชุดเดียวกับที่แอปใช้ ด้วยค่าตั้งต้น
 */
export function makeQuestion(lesson: LessonId, variant: string, q: QuestionInput, rng: () => number): LearnQuestion | null {
  const made = build(lesson, variant, q, rng);
  if (!made) return null;
  // ราคาละเอียดไม่พอ = ตัวเลขในเฉลยจะปัดจนเท่ากัน อ่านไม่รู้เรื่อง
  const range = atr(made.chart?.candles ?? q.candles, LEARN.atrPeriod).at(-1) ?? 0;
  return range * 10 ** q.digits >= LEARN.minAtrPoints ? made : null;
}

function build(lesson: LessonId, variant: string, q: QuestionInput, rng: () => number): LearnQuestion | null {
  switch (lesson) {
    case 'candle': return candleQuestion(variant, q, rng);
    case 'timeframe': return timeframeQuestion(variant, q, rng);
    case 'trend': return trendQuestion(variant, q);
    case 'zones': return zonesQuestion(variant, q);
    case 'cost': return costQuestion(variant, q, rng);
    case 'r': return rQuestion(variant, q, rng);
    case 'size': return sizeQuestion(variant, q, rng);
    case 'structure': return structureQuestion(variant, q, rng);
    case 'sweep': return sweepQuestion(variant, q, rng);
    case 'fvg': return fvgQuestion(variant, q, rng);
    case 'sma': return smaQuestion(variant, q, rng);
    case 'rsi': return rsiQuestion(variant, q, rng);
    case 'atr': return atrQuestion(variant, q, rng);
    case 'plan': return planQuestion(variant, q, rng);
    case 'stock': return stockQuestion(q, rng);
    case 'proof': return proofQuestion(variant, q, rng);
    case 'streak': return null; // ใช้ตัวจำลอง ไม่มีถูกผิด
  }
}

/** ตรวจคำตอบ — null = ยังไม่นับว่าตอบ (คลิกนอกช่วง / ไม่ใช่ตัวเลข / ไม่มีตัวเลือกนี้) */
export function checkAnswer(q: LearnQuestion, value: string | number): boolean | null {
  const a = q.answer;
  if (a.kind === 'choice') return a.options.some((o) => o.id === value) ? value === a.correct : null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (a.kind === 'bar') return value < a.from || value > a.to ? null : value === a.correct;
  if (a.kind === 'price') return a.ranges.some((r) => value <= r.top && value >= r.bottom);
  return value >= a.min && value <= a.max;
}
export * from './today';
