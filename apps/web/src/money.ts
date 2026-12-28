import type { Currency } from './api';

export const usd = (v: number | null) =>
  v === null ? '-' : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const thb = (v: number | null) => (v === null ? '-' : `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 })} บาท`);
export const money = (v: number, c: Currency) => (c === 'THB' ? thb(v) : usd(v));

/** ต้นทุนต่อหุ้นที่บันทึก: ทศนิยม 4 ตำแหน่งพอ และอ่านในช่องกรอกได้ */
export const roundCost = (v: number) => Number(v.toFixed(4));

/** แปลงเป็นดอลลาร์ — null = ยังไม่มีอัตราแลกเงิน */
export const toUsd = (v: number, c: Currency, rate: number | null) => (c === 'USD' ? v : rate === null ? null : v / rate);
/** ยอดเดียวกันในอีกสกุล ไว้แสดงข้างๆ */
export function other(v: number, c: Currency, rate: number | null): string | null {
  if (rate === null) return null;
  return c === 'THB' ? usd(v / rate) : thb(v * rate);
}
