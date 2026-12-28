import type { ContractSpec } from '../risk/position';
import type { Candle, Timeframe } from '../types';

export const LESSON_IDS = [
  'candle', 'timeframe', 'trend', 'zones',
  'cost', 'r', 'size', 'streak',
  'structure', 'sweep', 'fvg',
  'sma', 'rsi', 'atr',
  'plan', 'stock', 'proof',
] as const;
export type LessonId = (typeof LESSON_IDS)[number];
export const isLessonId = (v: unknown): v is LessonId => (LESSON_IDS as readonly unknown[]).includes(v);

/** คำตอบแต่ละแบบของบท — สุ่มแบบก่อนแล้วค่อยหากราฟ คำตอบจึงออกพอๆ กัน */
export const VARIANTS: Record<Exclude<LessonId, 'streak'>, readonly string[]> = {
  candle: ['body-up', 'body-down', 'wick-upper', 'wick-lower'],
  timeframe: ['high-0', 'high-1', 'high-2', 'high-3', 'low-0', 'low-1', 'low-2', 'low-3'],
  trend: ['up', 'down', 'side'],
  zones: ['support', 'resistance'],
  cost: ['money', 'r'],
  r: ['sl', 'partial-loss', 'partial-win', 'tp'],
  size: ['normal', 'normal', 'normal', 'too-small'],
  structure: ['BOS-up', 'BOS-down', 'CHoCH-up', 'CHoCH-down'],
  sweep: ['sweep', 'break'],
  fvg: ['yes', 'no'],
  sma: ['above', 'below', 'between', 'which-a', 'which-b', 'calc'],
  rsi: ['high', 'mid', 'low', 'mean-up', 'mean-down'],
  atr: ['narrow', 'normal', 'wide', 'times', 'mean-wider', 'mean-narrower'],
  plan: ['hit', 'failed', 'not-triggered', 'unfinished'],
  stock: ['gap'],
  proof: ['trades', 'net', 'oos', 'random', 'pass'],
};

export type Tone = 'bull' | 'bear' | 'info' | 'warn';
/** สิ่งที่วาดบนกราฟ — index อ้างแท่งใน chart.candles */
export type LearnDraw =
  | { kind: 'zone'; from: number; to: number | null; top: number; bottom: number; label: string; tone: Tone }
  | { kind: 'line'; from: number; to: number | null; price: number; label: string; tone: Tone }
  | { kind: 'mark'; index: number; side: 'above' | 'below'; label: string; tone: Tone }
  /** เส้นโค้งบนกราฟราคา — values ยาวเท่า chart.candles */
  | { kind: 'curve'; values: (number | null)[]; label: string; tone: Tone }
  /** ช่องแยกใต้กราฟราคา (เช่น RSI) พร้อมเส้นระดับ */
  | { kind: 'pane'; values: (number | null)[]; levels: number[]; min: number; max: number; label: string; tone: Tone };

export type LearnAnswer =
  | { kind: 'choice'; options: { id: string; label: string }[]; correct: string }
  /** คลิกแท่ง (เฉพาะช่วง from..to) */
  | { kind: 'bar'; from: number; to: number; correct: number }
  /** คลิกราคา — อยู่ในช่วงไหนก็ถูก */
  | { kind: 'price'; ranges: { top: number; bottom: number }[] }
  | { kind: 'number'; unit: string; min: number; max: number; shown: number };

export interface LearnQuestion {
  lesson: LessonId;
  variant: string;
  symbol: string;
  tf: Timeframe | null;
  prompt: string;
  chart: {
    candles: Candle[];
    digits: number;
    draw: LearnDraw[];
    /** ให้ราคาเดินทีละแท่งตั้งแต่แท่งนี้ */
    playFrom?: number;
  } | null;
  /** ตัวเลขประกอบโจทย์คำนวณ */
  facts: { label: string; value: string }[];
  answer: LearnAnswer;
  explain: string;
  /** วาดเพิ่มตอนเฉลย */
  solution: LearnDraw[];
}

/** ข้อมูลที่ใช้ออกโจทย์ — candles จบที่จุดตัด ห้ามใส่แท่งหลังจากนั้น */
export interface QuestionInput {
  symbol: string;
  tf: Timeframe;
  digits: number;
  candles: readonly Candle[];
  spec?: ContractSpec;
  spreadPoints?: number;
  /** บท 15: แท่ง TF ที่ใช้ให้คะแนน — แท่งก่อน from คือราคาที่เกิดแล้ว ตั้งแต่ from คือสัปดาห์ที่ดูผล */
  week?: { candles: readonly Candle[]; from: number; tf: Timeframe };
}
