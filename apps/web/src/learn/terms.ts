import type { LessonId } from '@zonedee/core';

/** ศัพท์ในแผนสัปดาห์ → บทที่สอนเรื่องนั้น (เรียงจากเจาะจงไปกว้าง) */
const RULES: [RegExp, LessonId][] = [
  [/\bSMA|เส้น(ค่า)?เฉลี่ย|moving average/i, 'sma'],
  [/\bRSI/i, 'rsi'],
  [/\bATR|ระยะแกว่ง/i, 'atr'],
  [/BOS|CHoCH|MSS|โครงสร้าง/i, 'structure'],
  [/FVG|Fair Value|Order Block|\bOB\b/i, 'fvg'],
  [/sweep|กวาด|สภาพคล่อง/i, 'sweep'],
  [/แนวรับ|แนวต้าน|support|resistance/i, 'zones'],
  [/แนวโน้ม|เทรนด์|trend|ขาขึ้น|ขาลง|ไซด์เวย์|sideways/i, 'trend'],
  [/spread|สเปรด|swap/i, 'cost'],
  [/แท่งเทียน|ไส้|ราคาปิด/i, 'candle'],
  [/\b[HMDW]\d{1,2}\b|กรอบเวลา|timeframe/i, 'timeframe'],
  [/ผิดทาง|เป้า/i, 'plan'],
];
export const termLesson = (word: string): LessonId | null => RULES.find(([re]) => re.test(word))?.[1] ?? null;
