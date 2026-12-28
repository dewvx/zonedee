import { practiceMarket, todayStatus, type TodayStatus } from '@zonedee/core';
import type { BackupService, BackupStatus } from './backup';
import type { JournalStore } from './journal';
import type { LearnService } from './learn';
import type { WeeklyService } from './weekly/service';

export interface TodayResponse extends TodayStatus {
  /** สัปดาห์ของแผนที่ควรอ่านตอนนี้ (null = ยังไม่มีแผน) — เปิดดูแล้วหรือยัง หน้าเว็บจำเอง */
  plan: string | null;
  backup: BackupStatus | null;
}

export function createTodayService(deps: {
  learn: Pick<LearnService, 'history'>;
  journal: Pick<JournalStore, 'list'>;
  weekly?: Pick<WeeklyService, 'overview'>;
  backup?: Pick<BackupService, 'status'>;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  return (): TodayResponse => {
    const trades = deps.journal.list().flatMap((e) => (e.practice ? [{ at: e.createdAt, market: practiceMarket(e.practice), traded: e.practice.r !== null }] : []));
    let plan: string | null = null;
    try {
      const o = deps.weekly?.overview();
      plan = o?.weeks.find((w) => w.week === o.target && w.plan && !w.broken)?.week ?? null;
    } catch {
      /* อ่านแผนไม่ได้ — หน้าแผนบอกสาเหตุเอง ส่วนอื่นของวันนี้ยังใช้ได้ */
    }
    return { ...todayStatus(deps.learn.history(), trades, now()), plan, backup: deps.backup?.status() ?? null };
  };
}
export type TodayService = ReturnType<typeof createTodayService>;
