import type { WeeklyOutcome } from '../api';

/** ป้ายผลของเงื่อนไขในแผนสัปดาห์ (ใช้ทั้งผลตรวจและสถานะบนกราฟ) */
export const OUTCOME: Record<WeeklyOutcome, { label: string; cls: string }> = {
  hit: { label: 'ถึงเป้า', cls: 'bg-ok/12 text-ok' },
  failed: { label: 'ผิดทาง', cls: 'bg-bad/12 text-bad' },
  unfinished: { label: 'ยังไม่จบ', cls: 'bg-warn/12 text-warn' },
  'not-triggered': { label: 'ไม่เกิดเงื่อนไข', cls: 'bg-hover text-muted' },
  void: { label: 'ไม่นับ (วิ่งเลยเป้าไปแล้ว)', cls: 'bg-hover text-muted' },
  incomplete: { label: 'ข้อมูลไม่ครบ', cls: 'bg-hover text-muted' },
};

export const price = (v: number, digits: number) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
