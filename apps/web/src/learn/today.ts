import { todayDone, todayItems } from '@zonedee/core';
import type { TodayResponse } from '../api';

const KEY = 'zonedee:plan-seen';

/** จำว่าเปิดดูแผนของสัปดาห์ไหนแล้ว */
export function markPlanSeen(week: string) {
  try {
    localStorage.setItem(KEY, week);
  } catch {
    /* ไม่เป็นไร */
  }
}
function planSeen(week: string): boolean {
  try {
    return localStorage.getItem(KEY) === week;
  } catch {
    return false;
  }
}

export const itemsOf = (t: TodayResponse) => todayItems(t, t.plan !== null && !planSeen(t.plan));
export const allDone = (t: TodayResponse) => todayDone(itemsOf(t));
