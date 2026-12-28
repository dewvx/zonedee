import type { Lesson } from './types';

export const lesson: Lesson = {
  id: 'structure',
  part: 3,
  title: 'BOS และ CHoCH',
  summary: 'ราคาทะลุ แล้วทะลุทางไหน',
  steps: [
    {
      title: 'SMC เป็นภาษา ไม่ใช่สูตรทำเงิน',
      text: 'Smart Money Concepts (SMC) คือชุดคำไว้อธิบายว่าราคาทำอะไรไปแล้ว ท่า SMC ในแอปนี้ผ่านการทดสอบแล้วยังไม่มีท่าไหนกำไรชัดเจนหลังหักต้นทุน เรียนไว้เพื่ออ่านกราฟและแผนให้ออก',
    },
    {
      title: 'ทะลุต้องปิดเลย',
      text: 'แอปนับว่าทะลุเมื่อแท่ง "ปิด" เลยยอดหรือก้นเดิม แค่ไส้เลยไปยังไม่นับ',
    },
    {
      title: 'BOS ไปต่อทางเดิม',
      text: 'ครั้งก่อนทะลุขึ้น ครั้งนี้ก็ทะลุขึ้นอีก เรียกว่า Break of Structure (BOS)',
      example: { lesson: 'structure', variant: 'BOS-up', seed: 16 },
    },
    {
      title: 'CHoCH เปลี่ยนทาง',
      text: 'ครั้งก่อนทะลุขึ้น แต่ครั้งนี้ทะลุลง เรียกว่า Change of Character (CHoCH) เป็นสัญญาณแรกว่าทิศอาจเปลี่ยน แต่หลอกได้บ่อย',
      example: { lesson: 'structure', variant: 'CHoCH-down', seed: 17 },
    },
    {
      title: 'ต่างจากเทรนด์ในบท 3 ตรงไหน',
      text: 'บท 3 ดูยอดและก้นสองคู่ล่าสุด บทนี้ดูแค่การทะลุครั้งก่อน บางครั้งสองแบบจึงตอบไม่ตรงกัน แบบฝึกจะไม่เอาข้อที่ขัดกันมาถาม',
    },
  ],
};
