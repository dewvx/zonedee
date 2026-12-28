import type { Lesson } from './types';

export const lesson: Lesson = {
  id: 'sweep',
  part: 3,
  title: 'Sweep',
  summary: 'ไส้เลยไปแล้วกลับ',
  steps: [
    {
      title: 'ทำไมราคาชอบไปแตะยอดเดิม',
      text: 'เหนือยอดและใต้ก้นมักมีคำสั่ง SL กองอยู่ ราคาที่วิ่งไปโดนคำสั่งพวกนั้นแล้วกลับ เรียกว่ากวาดสภาพคล่อง (Liquidity Sweep)',
    },
    {
      title: 'Sweep: ไส้เลย แต่ปิดกลับ',
      text: 'ราคาเลยเส้นไประหว่างแท่ง แต่ตอนปิดกลับเข้ามา',
      example: { lesson: 'sweep', variant: 'sweep', seed: 18 },
    },
    {
      title: 'ทะลุจริง: ปิดเลยเส้น',
      text: 'ถ้าปิดเลยเส้นไป แอปนับเป็นการทะลุ ไม่ใช่ sweep',
      example: { lesson: 'sweep', variant: 'break', seed: 19 },
    },
    {
      title: 'ต้องรอแท่งปิด',
      text: 'ระหว่างแท่งยังวิ่งอยู่ ไม่มีใครแยกสองแบบนี้ออก และหลัง sweep ราคาก็ไม่จำเป็นต้องกลับตัว',
    },
  ],
};
