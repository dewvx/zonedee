import { nyCloseBucketStart } from '../resample';

/** ลิมิตต่อวัน (docs/rules.md D27) — เตือนอย่างเดียว ไม่ล็อกอะไร · 0 = ปิดข้อนั้น */
export interface DayLimit {
  /** หยุดเมื่อผลรวมของวันถึง −กี่ R */
  maxLossR: number;
  /** หยุดเมื่อเข้าครบกี่ไม้ */
  maxTrades: number;
}

export const DAY_LIMIT: DayLimit = { maxLossR: 3, maxTrades: 3 };

export interface DayLimitItem {
  createdAt: number;
  status: string;
  entryTime: number | null;
  exitTime: number | null;
  r: number | null;
  /** ไม่ใช่ null = ไม้ฝึก ไม่นับ */
  practice: unknown;
}

export interface DayLimitStatus {
  /** วันเริ่มเมื่อไร (UTC ms) */
  dayStart: number;
  /** เข้าไปกี่ไม้วันนี้ (ถืออยู่ + ปิดแล้ว) */
  trades: number;
  /** ผลรวม R ของไม้ที่ปิดวันนี้ */
  netR: number;
  /** ปิดวันนี้แต่ไม่มี R (ไม่ได้ใส่ SL หรือราคาออก) จึงไม่อยู่ใน netR */
  unknownR: number;
  lossHit: boolean;
  tradesHit: boolean;
}

/**
 * วันนี้ชนลิมิตหรือยัง — วันใหม่เริ่มเมื่อนิวยอร์กปิด 17:00 เพราะตลาดหุ้น US คร่อมเที่ยงคืนไทย
 * ไม้นับในวันที่เข้า ส่วน R นับในวันที่ปิด (ไม้ข้ามคืนที่เพิ่งโดน SL จึงนับเป็นขาดทุนของวันนี้)
 */
export function dayLimitStatus(items: readonly DayLimitItem[], limit: DayLimit, now: number): DayLimitStatus {
  const dayStart = nyCloseBucketStart(now);
  const today = (t: number) => nyCloseBucketStart(t) === dayStart;
  let trades = 0;
  let netR = 0;
  let unknownR = 0;
  for (const e of items) {
    if (e.practice != null || (e.status !== 'open' && e.status !== 'closed')) continue;
    const entered = e.entryTime ?? e.createdAt;
    if (today(entered)) trades++;
    if (e.status === 'closed' && today(e.exitTime ?? entered)) {
      if (e.r === null) unknownR++;
      else netR += e.r;
    }
  }
  return {
    dayStart,
    trades,
    netR,
    unknownR,
    // เผื่อเศษทศนิยมจากการบวก R
    lossHit: limit.maxLossR > 0 && netR <= -limit.maxLossR + 1e-9,
    tradesHit: limit.maxTrades > 0 && trades >= limit.maxTrades,
  };
}
