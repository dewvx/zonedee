import type { Candle } from '../types';

/** ตรวจต้นทุนเฉลี่ยที่กรอก (docs/superpowers/specs/2026-12-28-invest-page-design.md ข้อ 4) */
export const COST_CHECK = {
  /** ช่วงราคาปกติ และช่วงราคาก่อนวันที่กรอกที่ใช้หาค่าที่น่าจะใช่ */
  rangeDays: 5 * 365,
  recentDays: 365,
  /** ราคาก่อนวันที่กรอกน้อยกว่านี้ = ข้อมูลไม่พอจะทัก */
  minBars: 60,
  /** เผื่อค่าธรรมเนียมและการปัดเศษ */
  slack: 0.02,
  /** เลื่อนจุดทศนิยมได้ไม่เกินกี่ตำแหน่ง */
  maxShift: 6,
};

export interface CostSuggestion {
  /** decimal = จุดทศนิยมเลื่อน · total = กรอกเงินที่ลงไปทั้งหมด */
  kind: 'decimal' | 'total';
  /** ต้นทุนต่อหุ้นที่น่าจะใช่ */
  perShare: number;
}
export interface CostIssue {
  /** ช่วงราคาที่ใช้เทียบ */
  low: number;
  high: number;
  years: 1 | 5;
  suggestions: CostSuggestion[];
}

export interface CostInput {
  avgCost: number | null;
  shares: number | null;
  /** ค่าที่ผู้ใช้กดยืนยันว่าถูกแล้ว */
  confirmed?: number | null;
  /** เวลาที่กรอกต้นทุนนี้ */
  enteredAt: number;
}

const DAY = 86_400_000;

function priceRange(candles: readonly Candle[], from: number, to: number) {
  const c = candles.filter((x) => x.time >= from && x.time <= to);
  return c.length ? { low: Math.min(...c.map((x) => x.low)), high: Math.max(...c.map((x) => x.high)), bars: c.length } : null;
}

/**
 * ต้นทุนนี้ดูแปลกไหม — null = ปกติ ยืนยันแล้ว หรือข้อมูลไม่พอ
 * แค่ทักและเสนอค่า ผู้ใช้เป็นคนตัดสิน ห้ามแก้ให้เอง
 */
export function checkCost(i: CostInput, d1: readonly Candle[], now: number): CostIssue | null {
  const { avgCost: cost, shares } = i;
  if (cost === null || cost <= 0 || cost === i.confirmed) return null;
  const all = priceRange(d1, now - COST_CHECK.rangeDays * DAY, now);
  const recent = priceRange(d1, i.enteredAt - COST_CHECK.recentDays * DAY, i.enteredAt);
  if (!all || !recent || recent.bars < COST_CHECK.minBars) return null;
  const within = (v: number, r: { low: number; high: number }) => v >= r.low * (1 - COST_CHECK.slack) && v <= r.high * (1 + COST_CHECK.slack);
  if (within(cost, recent)) return null;

  const total = shares ? cost / shares : null;
  const looksTotal = total !== null && within(total, recent);
  const outside = !within(cost, all);
  // ราคาเก่าที่เคยมีจริง และอ่านเป็นยอดรวมไม่ได้ = ซื้อไว้นานแล้ว ไม่ต้องทัก
  if (!outside && !looksTotal) return null;

  const suggestions: CostSuggestion[] = [];
  if (looksTotal) suggestions.push({ kind: 'total', perShare: total });
  for (let k = -COST_CHECK.maxShift; k <= COST_CHECK.maxShift; k++) {
    // คูณ/หารด้วยจำนวนเต็ม ไม่ให้ทศนิยมเพี้ยน
    const v = k < 0 ? cost / 10 ** -k : cost * 10 ** k;
    if (k !== 0 && within(v, recent)) suggestions.push({ kind: 'decimal', perShare: v });
  }
  return outside ? { low: all.low, high: all.high, years: 5, suggestions } : { low: recent.low, high: recent.high, years: 1, suggestions };
}
