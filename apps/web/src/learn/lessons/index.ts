import type { Lesson } from './types';
import { lesson as candle } from './01-candle';
import { lesson as timeframe } from './02-timeframe';
import { lesson as trend } from './03-trend';
import { lesson as zones } from './04-zones';
import { lesson as cost } from './05-cost';
import { lesson as r } from './06-r';
import { lesson as size } from './07-size';
import { lesson as streak } from './08-streak';
import { lesson as structure } from './09-structure';
import { lesson as sweep } from './10-sweep';
import { lesson as fvg } from './11-fvg';
import { lesson as sma } from './12-sma';
import { lesson as rsi } from './13-rsi';
import { lesson as atr } from './14-atr';
import { lesson as plan } from './15-plan';
import { lesson as stock } from './16-stock';
import { lesson as proof } from './17-proof';

/** เรียงตามลำดับที่ควรเรียน */
export const LESSONS: Lesson[] = [
  candle,
  timeframe,
  trend,
  zones,
  cost,
  r,
  size,
  streak,
  structure,
  sweep,
  fvg,
  sma,
  rsi,
  atr,
  plan,
  stock,
  proof,
];

export const PARTS = { 1: 'อ่านกราฟให้ออก', 2: 'ไม่ให้หมดตัว', 3: 'ภาษา SMC', 4: 'ตัวเลขที่แผนใช้', 5: 'ใช้จริงแบบไม่หลอกตัวเอง' } as const;

export type { Lesson, LessonExample, LessonStep } from './types';
