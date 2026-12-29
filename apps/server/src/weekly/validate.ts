import { BANNED, WEEKLY } from './config';
import type { SymbolDraft, SymbolFacts } from './types';

export interface Allowed {
  /** ราคาทั้งหมดใน data.json */
  prices: number[];
  /** ตัวเลขอื่น (%, RSI, จำนวนครั้งที่แตะ) */
  others: number[];
}

export function allowedNumbers(facts: readonly SymbolFacts[]): Allowed {
  const prices: number[] = [];
  const others: number[] = [];
  const add = (list: number[], ...v: (number | null | undefined)[]) => {
    for (const x of v) if (x != null) list.push(Math.abs(x));
  };
  for (const f of facts) {
    add(prices, ...scenarioPrices(f), f.atr14);
    add(others, f.rsi14, ...Object.values(f.changePct));
    for (const l of [...f.supports, ...f.resistances]) add(others, l.touches);
  }
  return { prices, others };
}

/** ราคาที่ใช้เป็น trigger / target / invalidation ได้ */
function scenarioPrices(f: SymbolFacts): number[] {
  const list = [f.close, f.previousWeek?.high, f.previousWeek?.low, f.sma50, f.sma200, f.high52w, f.low52w, f.structure?.level];
  for (const l of [...f.supports, ...f.resistances]) list.push(l.price);
  for (const b of [...f.d1, ...f.w1]) list.push(b[1], b[2], b[3], b[4]);
  return list.filter((x): x is number => x != null);
}

const MONTH = '(?:ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)';
/** ตัวเลขที่ไม่ใช่ข้อมูลตลาด: วันที่ ชื่ออินดิเคเตอร์ ชื่อ TF ช่วงเวลา */
const IGNORE: RegExp[] = [
  /\d{4}-W\d{2}/g,
  /\d{4}-\d{2}-\d{2}/g,
  new RegExp(`\\d{1,2}\\s*(?:[-–]\\s*\\d{1,2}\\s*)?${MONTH}(?:\\s*\\d{2,4})?`, 'g'),
  /ปี\s*(?:ค\.ศ\.|พ\.ศ\.)?\s*\d{4}/g,
  /\b(?:SMA|EMA|MA)\s*[-(]?\s*(?:50|200)\)?/gi,
  /\b(?:RSI|ATR)\s*[-(]?\s*14\b\)?/gi,
  /\b(?:S&P|Nasdaq)\s*\d+/gi,
  /(?<![A-Za-z0-9])(?:M|H|D|W)\d{1,2}(?!\d)/g,
  /(?<![\d.,])(?:14|26|40|50|52|200)\s*(?:วัน|สัปดาห์|แท่ง)/g,
];

/** ตัวเลขในข้อความที่ไม่มีในข้อมูล (ปัดทศนิยมได้ ไม่นับวันที่ ชื่อ TF และจำนวนนับไม่เกิน 10) */
export function unknownNumbers(text: string, allowed: Allowed): string[] {
  let rest = text.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
  for (const re of IGNORE) rest = rest.replace(re, ' ');
  return [...rest.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,+$/, '')).filter((raw) => !numberOk(raw, allowed));
}

/** ข้อความต้องไม่มีตัวเลขที่แต่งขึ้น คำชี้นำ หรือยาวเกินไป — คืนรายการข้อผิด */
export function validateText(text: unknown, allowed: Allowed, where: string): string[] {
  if (typeof text !== 'string' || !text.trim()) return [`${where}: ไม่มีข้อความ`];
  const errors: string[] = [];
  if (text.length > WEEKLY.maxText) errors.push(`${where}: ยาวเกิน ${WEEKLY.maxText} ตัวอักษร`);
  for (const re of BANNED) {
    const hit = re.exec(text);
    if (hit) errors.push(`${where}: ห้ามใช้คำสั่งหรือคำชี้นำ "${hit[0]}"`);
  }
  for (const raw of unknownNumbers(text, allowed)) errors.push(`${where}: ตัวเลข ${raw} ไม่มีในข้อมูล`);
  return errors;
}

function numberOk(raw: string, allowed: Allowed): boolean {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) return false;
  const decimals = raw.split('.')[1]?.length ?? 0;
  if (decimals === 0 && n <= 10) return true; // จำนวนนับ
  const half = 0.5 * 10 ** -decimals + 1e-9;
  // ปัดทศนิยมได้ แต่ราคาต้องไม่คลาดเกิน 0.1%
  return (
    allowed.prices.some((p) => Math.abs(p - n) <= Math.min(half, Math.max(p * 0.001, 1e-9))) ||
    allowed.others.some((p) => Math.abs(p - n) <= half)
  );
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** ตรวจแผนของ 1 symbol ที่ agy เขียน — คืนรายการข้อผิด (ว่าง = ผ่าน) */
export function validateSymbolPlan(draft: unknown, f: SymbolFacts): string[] {
  if (!isObj(draft)) return ['ไม่มีแผน'];
  const allowed = allowedNumbers([f]);
  const errors = [
    ...validateText(draft.reading, allowed, 'reading'),
    ...validateText(draft.why, allowed, 'why'),
    ...validateText(draft.risk, allowed, 'risk'),
  ];
  const list = draft.scenarios;
  if (!Array.isArray(list) || list.length > 2) return [...errors, 'scenarios: ต้องมี 0–2 ข้อ'];
  const prices = scenarioPrices(f);
  const tol = 0.5 * 10 ** -f.digits + 1e-9;
  list.forEach((s: unknown, k) => {
    const at = `scenario ${k + 1}`;
    if (!isObj(s) || (s.direction !== 'up' && s.direction !== 'down')) {
      errors.push(`${at}: direction ต้องเป็น up หรือ down`);
      return;
    }
    let ok = true;
    for (const key of ['trigger', 'target', 'invalidation'] as const) {
      const v = s[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(`${at}: ${key} ต้องเป็นตัวเลข`);
        ok = false;
      } else if (!prices.some((p) => Math.abs(p - v) <= tol)) errors.push(`${at}: ${key} ${v} ไม่มีในข้อมูล`);
    }
    if (ok) {
      const [t, g, x] = [s.trigger, s.target, s.invalidation] as [number, number, number];
      if (s.direction === 'up' && !(x < t && t < g && t >= f.close))
        errors.push(`${at}: ขาขึ้นต้องเรียง invalidation < trigger < target และ trigger ไม่ต่ำกว่าราคาปิด`);
      if (s.direction === 'down' && !(x > t && t > g && t <= f.close))
        errors.push(`${at}: ขาลงต้องเรียง invalidation > trigger > target และ trigger ไม่สูงกว่าราคาปิด`);
    }
    errors.push(...validateText(s.text, allowed, at));
  });
  return errors;
}

/** เอาเฉพาะช่องที่รู้จัก (กันช่องแปลกปลอมจาก agy) */
export function cleanDraft(d: SymbolDraft): SymbolDraft {
  return {
    symbol: d.symbol,
    reading: d.reading.trim(),
    why: d.why.trim(),
    risk: d.risk.trim(),
    scenarios: d.scenarios.map((s) => ({
      direction: s.direction,
      trigger: s.trigger,
      target: s.target,
      invalidation: s.invalidation,
      text: s.text.trim(),
    })),
  };
}
