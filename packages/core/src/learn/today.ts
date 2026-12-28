import { PRACTICE, type PracticeMarket } from '../practice';
import { LEARN } from './config';
import { allLessonStates, type LearnRecord } from './progress';
import { LESSON_IDS, type LessonId } from './types';

/**
 * หน้า "วันนี้" ของมือใหม่ (docs/superpowers/specs/2026-12-28-today-design.md)
 * เป็นคำแนะนำ ไม่ล็อกอะไร และไม่มีขั้นที่บอกว่าพร้อมใช้เงินจริง
 */
export const TODAY = {
  /** ขั้น 1: อ่านกราฟให้ออก และไม่ให้หมดตัว */
  basics: LESSON_IDS.slice(0, 8) as readonly LessonId[],
  questions: 10,
  /** ขั้น 2: ไม้ฝึกในตลาดเดียวกัน */
  trades: PRACTICE.someTrades,
  practice: 3,
  review: LEARN.dailyCount,
  /** บทที่ผิดบ่อย: ทำอย่างน้อยกี่ข้อถึงพูดได้ */
  weakMinCount: 5,
  weekDays: 7,
};

const DAY = 86_400_000;
const THAI = 7 * 3_600_000;
/** ลำดับวันตามเวลาไทย */
const dayIndex = (ms: number) => Math.floor((ms + THAI) / DAY);
/** วันที่ตามเวลาไทย เช่น 2026-12-28 */
export const thaiDay = (ms: number) => new Date(ms + THAI).toISOString().slice(0, 10);

export type TodayStage = 1 | 2 | 3;

export interface TodayTrade {
  at: number;
  market: PracticeMarket;
  /** false = ไม่เทรด หรือไม่ได้เข้า — นับเป็นการฝึกวันนี้ แต่ไม่นับเป็นไม้ */
  traded: boolean;
}

export interface TodayStatus {
  day: string;
  stage: TodayStage;
  /** next = บทพื้นฐานถัดไปที่ยังไม่เคยพร้อม */
  basics: { ready: number; total: number; next: LessonId | null };
  /** ตลาดที่ฝึกมากที่สุด */
  trades: { count: number; goal: number; market: PracticeMarket };
  today: { questions: number; practice: number };
  week: { questions: number; practice: number; weak: LessonId | null };
}

export function todayStatus(answers: readonly LearnRecord[], trades: readonly TodayTrade[], now: number): TodayStatus {
  const today = dayIndex(now);
  const counted = answers.filter((a) => a.correct !== null);
  const recent = counted.filter((a) => today - dayIndex(a.at) < TODAY.weekDays);
  const states = allLessonStates(answers);
  // เคยพร้อมแล้ว (แม้ตอนนี้ควรทบทวน) ไม่ถอยขั้น
  const left = TODAY.basics.filter((l) => !['ready', 'review'].includes(states.find((s) => s.lesson === l)!.state));
  const of = (m: PracticeMarket) => trades.filter((t) => t.traded && t.market === m).length;
  const market: PracticeMarket = of('stock') > of('forex') ? 'stock' : 'forex';

  let weak: { lesson: LessonId; share: number } | null = null;
  for (const lesson of LESSON_IDS) {
    const mine = recent.filter((a) => a.lesson === lesson);
    const share = mine.filter((a) => a.correct).length / mine.length;
    if (lesson !== 'streak' && mine.length >= TODAY.weakMinCount && share < LEARN.readyCorrect / LEARN.readyCount && (!weak || share < weak.share)) weak = { lesson, share };
  }
  return {
    day: thaiDay(now),
    stage: left.length ? 1 : of(market) < TODAY.trades ? 2 : 3,
    basics: { ready: TODAY.basics.length - left.length, total: TODAY.basics.length, next: left[0] ?? null },
    trades: { count: of(market), goal: TODAY.trades, market },
    today: { questions: counted.filter((a) => dayIndex(a.at) === today).length, practice: trades.filter((t) => dayIndex(t.at) === today).length },
    week: { questions: recent.length, practice: trades.filter((t) => today - dayIndex(t.at) < TODAY.weekDays).length, weak: weak?.lesson ?? null },
  };
}

export interface TodayItem {
  id: 'questions' | 'practice' | 'review' | 'plan';
  done: number;
  goal: number;
}

/** รายการของวันนี้ ไม่เกิน 3 ข้อ · newPlan = มีแผนสัปดาห์ที่ยังไม่ได้เปิดดู */
export function todayItems(s: TodayStatus, newPlan: boolean): TodayItem[] {
  const item = (id: TodayItem['id'], done: number, goal: number): TodayItem => ({ id, done: Math.min(done, goal), goal });
  const out: TodayItem[] = [];
  if (s.stage === 1) out.push(item('questions', s.today.questions, TODAY.questions));
  if (s.stage === 2) out.push(item('practice', s.today.practice, TODAY.practice));
  if (s.stage !== 1) out.push(item('review', s.today.questions, TODAY.review));
  if (newPlan) out.push(item('plan', 0, 1));
  return out;
}

export const todayDone = (items: readonly TodayItem[]) => items.every((i) => i.done >= i.goal);
