import { describe, expect, it } from 'vitest';
import { DAY_LIMIT, dayLimitStatus, type DayLimitItem } from '../src';

const H = 3_600_000;
// 29 ธ.ค. 2026 (EST) นิวยอร์กปิด 22:00 UTC
const NOW = Date.UTC(2026, 11, 29, 18);
const item = (p: Partial<DayLimitItem>): DayLimitItem => ({ createdAt: NOW, status: 'closed', entryTime: NOW - H, exitTime: NOW, r: -1, practice: null, ...p });

describe('dayLimitStatus', () => {
  it('แพ้ครบ 3R = ชนทั้งสองข้อ', () => {
    expect(dayLimitStatus([item({}), item({}), item({})], DAY_LIMIT, NOW)).toMatchObject({ trades: 3, netR: -3, lossHit: true, tradesHit: true });
  });
  it('เศษทศนิยมของ R ไม่ทำให้พลาดลิมิต', () => {
    const s = dayLimitStatus(Array.from({ length: 30 }, () => item({ r: -0.1 })), { maxLossR: 3, maxTrades: 0 }, NOW);
    expect(s.lossHit).toBe(true);
    expect(s.tradesHit).toBe(false);
  });
  it('ไม้ชนะหักกลบ · ไม้ฝึก แผน และยกเลิกไม่นับ', () => {
    const s = dayLimitStatus([item({}), item({ r: 2 }), item({ practice: {} }), item({ status: 'plan' }), item({ status: 'cancelled' })], DAY_LIMIT, NOW);
    expect(s).toMatchObject({ trades: 2, netR: 1, lossHit: false, tradesHit: false });
  });
  it('เที่ยงคืนไทย (17:00 UTC) ไม่ใช่วันใหม่ แต่นิวยอร์กปิด 22:00 UTC ใช่', () => {
    const before = item({ entryTime: Date.UTC(2026, 11, 29, 16), exitTime: Date.UTC(2026, 11, 29, 16, 30) });
    expect(dayLimitStatus([before], DAY_LIMIT, Date.UTC(2026, 11, 29, 21, 59)).trades).toBe(1);
    expect(dayLimitStatus([before], DAY_LIMIT, Date.UTC(2026, 11, 29, 22)).trades).toBe(0);
  });
  it('หน้าร้อนนิวยอร์กปิด 21:00 UTC', () => {
    const t = Date.UTC(2026, 6, 15, 20);
    const e = item({ entryTime: t, exitTime: t });
    expect(dayLimitStatus([e], DAY_LIMIT, Date.UTC(2026, 6, 15, 20, 59)).trades).toBe(1);
    expect(dayLimitStatus([e], DAY_LIMIT, Date.UTC(2026, 6, 15, 21)).trades).toBe(0);
  });
  it('ไม้ข้ามคืนที่ปิดวันนี้: ขาดทุนนับวันนี้ แต่ไม่นับเป็นไม้ใหม่ · ไม่มี R แยกบอก', () => {
    const s = dayLimitStatus([item({ entryTime: NOW - 48 * H }), item({ r: null }), item({ status: 'open', exitTime: null, r: null })], DAY_LIMIT, NOW);
    expect(s).toMatchObject({ trades: 2, netR: -1, unknownR: 1 });
  });
  it('0 = ปิดลิมิต', () => {
    expect(dayLimitStatus(Array(9).fill(item({})), { maxLossR: 0, maxTrades: 0 }, NOW)).toMatchObject({ lossHit: false, tradesHit: false });
  });
});
