/**
 * AI ตรวจไม้ (docs/rules.md D23 · แบบ: docs/superpowers/specs/2026-12-29-ai-judge-design.md)
 * เปลี่ยนค่าที่มีผลกับข้อมูลหรือเกณฑ์ = ต้องลองและสอบใหม่
 */
export const JUDGE = {
  symbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'] as readonly string[],
  tf: 'H1' as const,
  /** โครงสร้างราคาขึ้นกับจุดเริ่มนับ ทุกขั้นจึงหาสัญญาณจากหน้าต่างยาวเท่านี้ที่จบตรงแท่งสัญญาณ */
  windowBars: 6000,
  /** หาสัญญาณทีละก้อน */
  chunkBars: 500,
  maxBarsInTrade: 400,
  from: Date.UTC(2015, 0, 1),
  /** สเกลสมมติ: ราคาปิดแท่งสัญญาณ = scaleBase และ scaleAtr หน่วย = 1 ATR */
  scaleBase: 1000,
  scaleAtr: 10,
  /** สัญญาณบนสเกลใหม่ต้องตรงกับของจริงไม่เกินนี้ (หน่วยของสเกล) */
  scaleTolerance: 0.02,
  atrPeriod: 14,
  atrMedianBars: 100,
  /** แท่งที่ส่งให้ AI */
  bars: { H1: 80, H4: 40, D1: 30 },
  /** spread ÷ ระยะ SL: ต่ำกว่าตัวแรก = ต่ำ · ไม่เกินตัวที่สอง = กลาง · นอกนั้นสูง */
  costLevels: [0.05, 0.1] as readonly [number, number],
  /** ชั่วโมง UTC ที่ลอนดอนและนิวยอร์กเริ่ม */
  sessionStart: { london: 7, newYork: 13 },
  pilot: { perStrategy: 4, maxRounds: 3, minValid: 29, minEnter: 7, maxEnter: 25, maxYear: 13, maxBoth: 5 },
  /** สำรองท่าละ 25: ถ้าใช้ไม่ได้ราว 7% สำรอง 12 มีโอกาส 57% ที่จะหมดกลางทางแล้วเป็นโมฆะ */
  exam: { perStrategy: 113, reserves: 25, firstLook: 38, maxUnusable: 0.1 },
  resamples: 2000,
  seed: 20261229,
};
export type PilotRules = typeof JUDGE.pilot;
export type ExamRules = typeof JUDGE.exam;

export type JudgeCheckId = 'trend' | 'structure' | 'path' | 'stop' | 'reward' | 'volatility' | 'timing';

export const JUDGE_CHECKS: readonly { id: JudgeCheckId; label: string; hint: string }[] = [
  { id: 'trend', label: 'ทิศใหญ่', hint: 'เทรนด์ D1 และ H4 ไปทางเดียวกับไม้ไหม' },
  { id: 'structure', label: 'โครงสร้าง H1', hint: 'BOS/CHoCH ล่าสุด และแท่งก่อนสัญญาณ' },
  { id: 'path', label: 'ทางไปเป้า', hint: 'มีแนวรับต้านขวางก่อนถึง TP ไหม' },
  { id: 'stop', label: 'จุดผิดทาง', hint: 'SL อยู่หลังจุดที่มีความหมายไหม แคบกว่าการแกว่งปกติไหม' },
  { id: 'reward', label: 'คุ้มไหม', hint: 'ได้ต่อเสียหลังหักต้นทุน' },
  { id: 'volatility', label: 'ความแกว่ง', hint: 'ตอนนี้แกว่งผิดปกติไหม' },
  { id: 'timing', label: 'เวลา', hint: 'ช่วงตลาดไหน ใกล้ปิดสุดสัปดาห์ไหม' },
];
