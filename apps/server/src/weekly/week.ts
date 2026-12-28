import { bucketStart } from '@zonedee/core';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const WEEK_MS = 7 * DAY;

/** เลขสัปดาห์ ISO ของเวลา t เช่น 2026-W53 (สัปดาห์เริ่มจันทร์ 00:00 UTC) */
export function weekKey(t: number): string {
  const monday = bucketStart(t, 'W1');
  // ปีของสัปดาห์ ISO = ปีของวันพฤหัส
  const year = new Date(monday + 3 * DAY).getUTCFullYear();
  const first = bucketStart(Date.UTC(year, 0, 4), 'W1');
  return `${year}-W${String(Math.round((monday - first) / WEEK_MS) + 1).padStart(2, '0')}`;
}

/** จันทร์ 00:00 UTC ของสัปดาห์ หรือ null ถ้าเลขสัปดาห์ไม่ถูกต้อง */
export function weekStart(key: string): number | null {
  const m = /^(\d{4})-W(\d{2})$/.exec(key);
  if (!m) return null;
  const start = bucketStart(Date.UTC(Number(m[1]), 0, 4), 'W1') + (Number(m[2]) - 1) * WEEK_MS;
  return weekKey(start) === key ? start : null;
}

/** จบช่วงที่นับ: เสาร์ 00:00 UTC */
export const weekEnd = (start: number) => start + 5 * DAY;
/** เติม symbol ที่ขาดได้ถึงพุธ 23:59 เวลาไทย (= พุธ 17:00 UTC) */
export const addDeadline = (start: number) => start + 2 * DAY + 17 * HOUR;
/** ตั้งแต่เสาร์ 08:00 เวลาไทย (01:00 UTC) = ทำแผนของสัปดาห์หน้า */
export function targetWeek(now: number): string {
  const start = bucketStart(now, 'W1');
  return weekKey(now >= weekEnd(start) + HOUR ? start + WEEK_MS : start);
}
