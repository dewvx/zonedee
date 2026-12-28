import { describe, expect, it } from 'vitest';
import { LESSON_IDS, TODAY, thaiDay, todayDone, todayItems, todayStatus, type LearnRecord, type LessonId, type TodayTrade } from '../src';

const DAY = 86_400_000;
/** 28 ธ.ค. 2026 09:00 เวลาไทย */
const NOW = Date.UTC(2026, 11, 28, 2);
const answer = (lesson: LessonId, at: number, correct: boolean | null = true, detail = 'x'): LearnRecord => ({ lesson, at, correct, detail });
/** ทำบทนั้นจนพร้อม เมื่อ ago วันก่อน */
const ready = (lesson: LessonId, ago = 3) => Array.from({ length: 10 }, (_, i) => answer(lesson, NOW - ago * DAY + i, true, `run${i}`));
const basics = (n = 8) => TODAY.basics.slice(0, n).flatMap((l) => ready(l));
const trades = (n: number, extra: Partial<TodayTrade> = {}): TodayTrade[] => Array.from({ length: n }, () => ({ at: NOW - 2 * DAY, market: 'forex', traded: true, ...extra }));

describe('ขั้นของทางเดิน', () => {
  it('เพิ่งเริ่ม: ขั้น 1 เริ่มที่บทแรก โจทย์ 10 ข้อ', () => {
    const s = todayStatus([], [], NOW);
    expect(s).toMatchObject({ day: '2026-12-28', stage: 1, basics: { ready: 0, total: 8, next: 'candle' }, week: { questions: 0, practice: 0, weak: null } });
    expect(todayItems(s, false)).toEqual([{ id: 'questions', done: 0, goal: 10 }]);
  });
  it('ครึ่งทาง: ไปบทแรกที่ยังไม่พร้อม แม้ข้ามไปทำบทหลังแล้ว', () => {
    const s = todayStatus([...ready('candle'), ...ready('trend')], [], NOW);
    expect(s.basics).toEqual({ ready: 2, total: 8, next: 'timeframe' });
    expect(s.stage).toBe(1);
  });
  it('8 บทแรกพร้อม → ฝึกเทรด · บทหลังจากนั้นไม่เกี่ยว', () => {
    expect(TODAY.basics).toEqual(LESSON_IDS.slice(0, 8));
    const s = todayStatus(basics(), [], NOW);
    expect(s).toMatchObject({ stage: 2, basics: { ready: 8, next: null } });
    expect(todayItems(s, false).map((i) => i.id)).toEqual(['practice', 'review']);
  });
  it('บทที่กลายเป็นควรทบทวน ไม่ทำให้ถอยขั้น', () => {
    const wrong = Array.from({ length: 5 }, (_, i) => answer('zones', NOW - DAY + i, false));
    expect(todayStatus([...basics(), ...wrong], [], NOW).stage).toBe(2);
  });
  it('30 ไม้ต้องเป็นตลาดเดียวกัน และไม่นับข้อที่ไม่ได้เทรด', () => {
    const at = (t: TodayTrade[]) => todayStatus(basics(), t, NOW);
    expect(at([...trades(20), ...trades(29, { market: 'stock' })])).toMatchObject({ stage: 2, trades: { count: 29, goal: 30, market: 'stock' } });
    expect(at(trades(40, { traded: false }))).toMatchObject({ stage: 2, trades: { count: 0 } });
    expect(at(trades(30)).stage).toBe(3);
  });
  it('ฝึกครบก่อนเรียน: ยังแนะนำพื้นฐานก่อน', () => {
    expect(todayStatus([], trades(30), NOW).stage).toBe(1);
  });
});

describe('รายการวันนี้', () => {
  it('ไม่เกิน 3 ข้อทุกขั้น และแผนใหม่ต่อท้ายเสมอ', () => {
    for (const s of [todayStatus([], [], NOW), todayStatus(basics(), [], NOW), todayStatus(basics(), trades(30), NOW)]) {
      const items = todayItems(s, true);
      expect(items.length).toBeLessThanOrEqual(3);
      expect(items.at(-1)!.id).toBe('plan');
      expect(todayDone(items)).toBe(false);
    }
  });
  it('นับตามวันไทย: เที่ยงคืนไทย = 17:00 UTC ของวันก่อน', () => {
    const midnight = Date.UTC(2026, 11, 27, 17);
    expect([thaiDay(midnight - 1), thaiDay(midnight)]).toEqual(['2026-12-27', '2026-12-28']);
    const s = todayStatus([answer('candle', midnight - 1), answer('candle', midnight)], trades(1, { at: midnight - 1 }), NOW);
    expect(s.today).toEqual({ questions: 1, practice: 0 });
  });
  it('ข้อที่กดว่าไม่ชัดไม่นับ · "ไม่เทรด" นับเป็นการฝึกวันนี้', () => {
    const s = todayStatus([...basics(), answer('candle', NOW, null)], trades(3, { at: NOW, traded: false }), NOW);
    expect(s.today).toEqual({ questions: 0, practice: 3 });
    expect(todayItems(s, false)[0]).toEqual({ id: 'practice', done: 3, goal: 3 });
  });
  it('ทำเกินเป้าไม่แสดงเกิน และถือว่าครบ', () => {
    const items = todayItems(todayStatus(Array.from({ length: 14 }, () => answer('trend', NOW, false)), [], NOW), false);
    expect(items).toEqual([{ id: 'questions', done: 10, goal: 10 }]);
    expect(todayDone(items)).toBe(true);
  });
});

describe('7 วันที่ผ่านมา', () => {
  it('ไม่นับวันที่ 8 ย้อนหลัง', () => {
    const s = todayStatus([answer('candle', NOW - 6 * DAY), answer('candle', NOW - 7 * DAY)], trades(1, { at: NOW - 7 * DAY }), NOW);
    expect(s.week).toMatchObject({ questions: 1, practice: 0 });
  });
  it('บทที่ผิดบ่อย: ต้องทำอย่างน้อย 5 ข้อ และเลือกบทที่ถูกน้อยสุด', () => {
    const some = (l: LessonId, right: number, wrong: number) => [...Array(right).fill(true), ...Array(wrong).fill(false)].map((c) => answer(l, NOW - DAY, c as boolean));
    const weak = (a: LearnRecord[]) => todayStatus(a, [], NOW).week.weak;
    expect(weak(some('trend', 0, 4))).toBeNull();
    expect(weak(some('trend', 9, 1))).toBeNull();
    expect(weak([...some('candle', 3, 2), ...some('trend', 1, 4), ...some('zones', 0, 4)])).toBe('trend');
  });
});
