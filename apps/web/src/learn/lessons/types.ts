import type { LessonId } from '@zonedee/core';

/** ตัวอย่างบนกราฟ = โจทย์ของบทนั้นที่เฉลยแล้ว (seed คงที่ → ได้กราฟเดิม) */
export interface LessonExample {
  lesson: Exclude<LessonId, 'streak'>;
  variant: string;
  seed: number;
}

export interface LessonStep {
  title: string;
  /** ไม่เกิน 3 ประโยค 1 ความคิด */
  text: string;
  points?: string[];
  example?: LessonExample;
  /** แสดงแผนสัปดาห์ล่าสุดของผู้ใช้ */
  latestPlan?: boolean;
}

export interface Lesson {
  id: LessonId;
  part: 1 | 2 | 3 | 4 | 5;
  title: string;
  summary: string;
  steps: LessonStep[];
}
