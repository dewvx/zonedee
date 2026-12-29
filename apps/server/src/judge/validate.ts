import { JUDGE_CHECKS, type JudgePacket } from '@zonedee/core';
import { unknownNumbers } from '../weekly/validate';
import { ANSWER_MAX } from './prompt';

/** รับประกันผล ใส่ลิงก์ หรือเสนอให้แก้ไม้ (AI แก้ราคาเข้า SL TP และขนาดไม้ไม่ได้) */
export const JUDGE_BANNED: RegExp[] = [
  /รับประกัน|การันตี|ชัวร์|(?<!ไม่)แน่นอน/,
  /https?:\/\//i,
  // "เข้า" ต้องเป็น จุดเข้า/ราคาเข้า — "ราคาขยับเข้าใกล้แนว" เป็นคำอธิบายปกติ
  /(เลื่อน|ขยับ|ปรับ|เปลี่ยน|ย้าย|ลด|เพิ่ม)\s*((จุด|ราคา)\s*เข้า|(จุด)?\s*(SL|TP|stop|ตัดขาดทุน|เป้า|lot|ขนาดไม้))/i,
];

/** จำนวนแท่งและค่าคงที่ที่อยู่ในคำสั่ง */
const KNOWN = [5, 10, 14, 30, 40, 80, 100];

function numbersIn(v: unknown): number[] {
  if (typeof v === 'number') return [Math.abs(v)];
  return v && typeof v === 'object' ? Object.values(v).flatMap(numbersIn) : [];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ตรวจคำตอบของ AI — ว่าง = ใช้ได้ · ไม่ผ่าน = ใช้ไม่ได้ ไม่ถามซ้ำ (ถามซ้ำคือให้ตัดสินสองรอบ) */
export function validateAnswer(draft: unknown, p: JudgePacket): string[] {
  if (!isObj(draft)) return ['ไม่มีคำตอบ'];
  const allowed = { prices: [], others: [...numbersIn(p.facts), ...KNOWN] };
  const errors: string[] = [];
  const check = (value: unknown, max: number, where: string) => {
    if (typeof value !== 'string' || !value.trim()) return void errors.push(`${where}: ไม่มีข้อความ`);
    if (value.length > max) errors.push(`${where}: ยาวเกิน ${max} ตัวอักษร`);
    for (const re of JUDGE_BANNED) {
      const hit = re.exec(value);
      if (hit) errors.push(`${where}: ห้ามเขียน "${hit[0]}"`);
    }
    for (const n of unknownNumbers(value, allowed)) errors.push(`${where}: ตัวเลข ${n} ไม่มีในข้อมูล`);
  };

  const checks = isObj(draft.checks) ? draft.checks : {};
  for (const c of JUDGE_CHECKS) {
    const x = checks[c.id];
    if (!isObj(x)) {
      errors.push(`${c.label}: ไม่ได้ตอบ`);
      continue;
    }
    if (x.view !== 'for' && x.view !== 'against' && x.view !== 'unclear') errors.push(`${c.label}: ต้องเป็น หนุน ค้าน หรือไม่ชัด`);
    check(x.note, ANSWER_MAX.note, c.label);
  }
  check(draft.mainReason, ANSWER_MAX.reason, 'เหตุผลหลัก');
  check(draft.strongestAgainst, ANSWER_MAX.reason, 'ข้อค้าน');
  if (draft.decision !== 'enter' && draft.decision !== 'skip') errors.push('คำตัดสิน: ต้องเป็น เข้า หรือ ข้าม');
  const n = draft.confidence;
  if (typeof n !== 'number' || !(n >= 0 && n <= 100)) errors.push('ความมั่นใจ: ต้องเป็น 0–100');
  return errors;
}
