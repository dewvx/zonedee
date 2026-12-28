import { LEARN } from './config';
import { LESSON_IDS, type LessonId } from './types';

export interface LearnRecord {
  lesson: LessonId;
  at: number;
  /** null = กดว่าโจทย์ไม่ชัด (ไม่นับ) */
  correct: boolean | null;
  /** บท 8: ค่าที่ลอง · บทอื่น: รายละเอียดโจทย์ */
  detail: string;
}

export interface LessonState {
  lesson: LessonId;
  /** new = ยังไม่เริ่ม · learning = กำลังฝึก · ready = พร้อม · review = เคยพร้อมแต่ควรทบทวน */
  state: 'new' | 'learning' | 'ready' | 'review';
  count: number;
  /** ถูกกี่ข้อจาก recentCount ข้อล่าสุด */
  recentCorrect: number;
  recentCount: number;
  lastAt: number | null;
}

/** สถานะของบทจากประวัติ (เรียงเก่า → ใหม่) */
export function lessonState(lesson: LessonId, history: readonly LearnRecord[]): LessonState {
  const mine = history.filter((r) => r.lesson === lesson && r.correct !== null);
  const lastAt = mine.at(-1)?.at ?? null;
  if (lesson === 'streak') {
    const tried = new Set(mine.map((r) => r.detail)).size;
    return {
      lesson, count: tried, recentCorrect: Math.min(tried, LEARN.streakRuns), recentCount: LEARN.streakRuns, lastAt,
      state: tried === 0 ? 'new' : tried >= LEARN.streakRuns ? 'ready' : 'learning',
    };
  }
  const correctIn = (end: number) => mine.slice(Math.max(0, end - LEARN.readyCount), end).filter((r) => r.correct).length;
  const passed = (end: number) => end >= LEARN.readyCount && correctIn(end) >= LEARN.readyCorrect;
  const n = mine.length;
  let ever = false;
  for (let e = LEARN.readyCount; e <= n && !ever; e++) ever = passed(e);
  return {
    lesson, count: n, recentCorrect: correctIn(n), recentCount: Math.min(n, LEARN.readyCount), lastAt,
    state: n === 0 ? 'new' : passed(n) ? 'ready' : ever ? 'review' : 'learning',
  };
}

export const allLessonStates = (history: readonly LearnRecord[]) => LESSON_IDS.map((l) => lessonState(l, history));

/** ฝึกวันนี้: คละจากบทที่เคยเริ่ม เน้นบทที่ผิดบ่อยและไม่ได้ฝึกนาน — ยังไม่เริ่มเลย = บทแรก */
export function pickDaily(states: readonly LessonState[], now: number, rng: () => number): LessonId[] {
  const started = states.filter((s) => s.count > 0 && s.lesson !== 'streak');
  if (started.length === 0) return Array.from({ length: LEARN.dailyCount }, () => LESSON_IDS[0]);
  const weights = started.map((s) => {
    const wrong = 1 - s.recentCorrect / Math.max(1, s.recentCount);
    const days = Math.max(0, (now - (s.lastAt ?? now)) / 86_400_000);
    return 0.3 + 2 * wrong + Math.min(days, 14) / 7;
  });
  const out: LessonId[] = [];
  for (let k = 0; k < LEARN.dailyCount; k++) {
    let x = rng() * weights.reduce((a, b) => a + b, 0);
    let i = 0;
    while (i < weights.length - 1 && (x -= weights[i]!) > 0) i++;
    out.push(started[i]!.lesson);
    weights[i]! *= 0.4; // ให้คละหลายบท
  }
  return out;
}
