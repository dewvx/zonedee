import { FIBO_LEVELS, JUDGE, JUDGE_CHECKS, type JudgePacket } from '@zonedee/core';
import { unknownNumbers } from '../weekly/validate';
import { ANSWER_MAX } from './prompt';

const TARGET = '(?:(?:จุด|ราคา)\\s*เข้า|(?:จุด)?\\s*(?:SL|TP|stop|ตัดขาดทุน|เป้า|lot|ขนาดไม้))';

/** ใส่ลิงก์ หรือเสนอให้แก้ไม้ (AI แก้ราคาเข้า SL TP และขนาดไม้ไม่ได้) */
export const JUDGE_BANNED: RegExp[] = [
  /https?:\/\//i,
  new RegExp(`(?:เลื่อน|ย้าย)\\s*${TARGET}`, 'i'),
  // คำที่ใช้บรรยายราคาได้ด้วย ("แรงซื้อลด เป้าอยู่ไกล") นับเมื่อเขียนติดกัน หรือมีคำสั่งนำหน้า
  new RegExp(`(?:ขยับ|ปรับ|เปลี่ยน|ลด|เพิ่ม)${TARGET.replaceAll('\\s*', '')}`, 'i'),
  new RegExp(`(?:ควร|ให้|ต้อง|แนะนำ)(?:จะ)?\\s*(?:ขยับ|ปรับ|เปลี่ยน|ลด|เพิ่ม)\\s*${TARGET}`, 'i'),
];
/** คำรับประกันผล — ถ้ามี "ไม่" นำหน้าใกล้ๆ คือบอกว่าไม่แน่ใจ ซึ่งเขียนได้ */
const PROMISE = /รับประกัน|การันตี|ชัวร์|แน่นอน/g;
const NEGATION_CHARS = 14;
const promise = (text: string) => [...text.matchAll(PROMISE)].find((m) => !text.slice(Math.max(0, m.index - NEGATION_CHARS), m.index).includes('ไม่'))?.[0];

/** จำนวนแท่งและค่าคงที่ที่อยู่ในคำสั่ง และชื่ออินดิเคเตอร์ของท่า */
const KNOWN = [5, 10, 14, 30, 40, 80, 100, 9, 21, ...FIBO_LEVELS.flatMap((x) => [x, x * 100])];
/** "20 แท่งล่าสุด" เป็นการนับ ไม่ใช่ข้อมูลที่แต่งขึ้น (ไม่เกินจำนวนแท่งที่ส่งให้) */
const BAR_COUNT = /(?<![\d.,])(\d{1,3})(?=\s*แท่ง)/g;

function numbersIn(v: unknown): number[] {
  if (typeof v === 'number') return [Math.abs(v)];
  return v && typeof v === 'object' ? Object.values(v).flatMap(numbersIn) : [];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ตรวจคำตอบของ AI — ว่าง = ใช้ได้ · ไม่ผ่าน = ใช้ไม่ได้ ไม่ถามซ้ำ (ถามซ้ำคือให้ตัดสินสองรอบ) */
export function validateAnswer(draft: unknown, p: JudgePacket): string[] {
  if (!isObj(draft)) return ['ไม่มีคำตอบ'];
  const rule = [...p.strategy.description.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const allowed = { prices: [], others: [...numbersIn(p.facts), ...KNOWN, ...rule] };
  const errors: string[] = [];
  const check = (value: unknown, max: number, where: string) => {
    if (typeof value !== 'string' || !value.trim()) return void errors.push(`${where}: ไม่มีข้อความ`);
    if (value.length > max) errors.push(`${where}: ยาวเกิน ${max} ตัวอักษร`);
    for (const re of JUDGE_BANNED) {
      const hit = re.exec(value);
      if (hit) errors.push(`${where}: ห้ามเขียน "${hit[0]}"`);
    }
    const sure = promise(value);
    if (sure) errors.push(`${where}: ห้ามเขียน "${sure}"`);
    const counted = value.replace(BAR_COUNT, (n) => (Number(n) <= JUDGE.bars.H1 ? '' : n));
    for (const n of unknownNumbers(counted, allowed)) errors.push(`${where}: ตัวเลข ${n} ไม่มีในข้อมูล`);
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
