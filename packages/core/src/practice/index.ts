import { simulateSignal } from '../backtest/engine';
import type { BacktestOptions, Trade } from '../backtest/types';
import { atr } from '../indicators/atr';
import { trendOf } from '../learn/trend';
import type { LessonId } from '../learn/types';
import type { Candle, Timeframe } from '../types';

/**
 * ฝึกเทรดเป็นขั้น (docs/rules.md D20) — คิดผล ข้อเท็จจริงตอนเข้า และเทียบกับการโยนเหรียญ
 * ไม้เดียวบอกไม่ได้ว่าตัดสินใจดีหรือไม่ จึงไม่มีคำว่าถูกหรือผิดในผลลัพธ์
 */
export const PRACTICE = {
  symbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'] as readonly string[],
  timeframes: ['H1', 'H4', 'D1'] as readonly Timeframe[],
  defaultTf: 'H4' as Timeframe,
  /** แท่งก่อนจุดหยุดที่ส่งให้ และที่เปิดมาเห็น */
  historyBars: 400,
  viewBars: 80,
  /** ถือได้นานสุด — วัดแล้วแทบทุกไม้จบก่อนนี้ */
  futureBars: 200,
  atrPeriod: 14,
  balance: 10_000,
  riskPct: 1,
  /** SL แคบกว่านี้ (× ATR) = บอกว่าแคบกว่าการแกว่งปกติ */
  narrowSlAtr: 0.5,
  /** spread กินเกินสัดส่วนนี้ของระยะ SL = เตือน */
  highCost: 0.1,
  /** ต่ำกว่านี้ = ยังน้อย · ตั้งแต่ enoughTrades = เริ่มเทียบได้ */
  someTrades: 30,
  enoughTrades: 100,
};

/** หุ้นคิดผลคนละแบบกับทองและค่าเงิน จึงแยกคะแนนกัน */
export type PracticeMarket = 'forex' | 'stock';

export type PracticeDecision = 'long' | 'short' | 'skip';

export interface PracticeReason {
  id: string;
  label: string;
  /** บทที่สอนเรื่องนี้ */
  lesson: LessonId | null;
}
export const PRACTICE_REASONS: Record<'enter' | 'skip', readonly PracticeReason[]> = {
  enter: [
    { id: 'trend', label: 'ตามเทรนด์', lesson: 'trend' },
    { id: 'zone', label: 'เด้งจากแนวรับแนวต้าน', lesson: 'zones' },
    { id: 'break', label: 'ทะลุโครงสร้าง', lesson: 'structure' },
    { id: 'sweep', label: 'Sweep แล้วกลับ', lesson: 'sweep' },
    { id: 'other', label: 'อื่นๆ', lesson: null },
  ],
  skip: [
    { id: 'no-trend', label: 'ไม่มีทิศ', lesson: 'trend' },
    { id: 'far-sl', label: 'จุดผิดทางไกลเกิน', lesson: 'atr' },
    { id: 'unclear', label: 'อ่านไม่ออก', lesson: null },
    { id: 'other', label: 'อื่นๆ', lesson: null },
  ],
};

export interface PracticeOrder {
  direction: 'long' | 'short';
  /** ราคาปิดแท่งสุดท้ายที่เห็น — เข้าจริงที่ราคาเปิดแท่งถัดไป */
  entry: number;
  sl: number;
  tp: number;
}

export interface PracticeFacts {
  /** เทรนด์แบบบท 3 (D18) · null = ไม่ชัด */
  trend: 'up' | 'down' | 'side' | null;
  /** ระยะ SL เป็นกี่เท่าของ ATR */
  slAtr: number | null;
  /** ถ้าถึงเป้าได้กี่ส่วนต่อเสีย 1 ส่วน */
  reward: number;
}

/** ข้อมูลของไม้ฝึกที่เก็บคู่กับ Journal */
export interface PracticeRecord {
  roundId: string;
  /** ไม่มี = ทองและค่าเงิน (ไม้ที่บันทึกก่อนมีหุ้น) */
  market?: PracticeMarket;
  decision: PracticeDecision;
  reasons: string[];
  /** ผลหลังหัก spread และ swap (null = ไม่เทรด หรือไม่ได้เข้า) */
  r: number | null;
  /** ต้นทุนเป็น R (บวก = เสีย) */
  costR: number | null;
  /** ตัวเทียบ: ทองและค่าเงิน = โยนเหรียญที่จุดเดียวกัน · หุ้น = ซื้อมั่วในหุ้นตัวเดียวกัน */
  coinR: number | null;
  exitReason: Trade['exitReason'] | null;
  facts: PracticeFacts | null;
}

export const practiceMarket = (p: Pick<PracticeRecord, 'market'>): PracticeMarket => p.market ?? 'forex';

/** ข้อเท็จจริง ณ แท่งสุดท้ายที่ส่งมา — candles ห้ามมีแท่งหลังจุดหยุด */
export function practiceFacts(candles: readonly Candle[], o: PracticeOrder): PracticeFacts {
  const a = atr(candles, PRACTICE.atrPeriod).at(-1) ?? null;
  const t = trendOf(candles);
  const close = candles.at(-1)?.close ?? o.entry;
  // ราคาปิดหลุดก้นล่าสุดของขาขึ้น / เหนือยอดล่าสุดของขาลง = เทรนด์เสียรูปแล้ว
  const broken = t && ((t.label === 'up' && close < t.lows[1].price) || (t.label === 'down' && close > t.highs[1].price));
  const risk = Math.abs(o.entry - o.sl);
  return { trend: broken ? null : (t?.label ?? null), slAtr: a ? risk / a : null, reward: Math.abs(o.tp - o.entry) / risk };
}

/**
 * คิดผลไม้ฝึก — index = แท่งสุดท้ายที่เห็น · ตัวจำลองเดียวกับ Backtest
 * โยนเหรียญ = เฉลี่ยของการซื้อและการขายที่จุดเดียวกัน ระยะ SL/TP เท่ากัน ต้นทุนเหมือนกัน
 */
export function scorePractice(
  candles: readonly Candle[],
  index: number,
  o: PracticeOrder,
  opts: BacktestOptions,
): { trade: Trade | null; costR: number | null; coinR: number | null } {
  const run = (direction: 'long' | 'short') => {
    const s = direction === 'long' ? 1 : -1;
    return simulateSignal(
      candles,
      {
        index, direction, entryType: 'market', entry: o.entry, reason: 'practice',
        // ฝั่งที่เลือกใช้ราคาที่วางไว้ตรงๆ อีกฝั่งสะท้อนระยะ
        sl: direction === o.direction ? o.sl : o.entry - s * Math.abs(o.entry - o.sl),
        tp: direction === o.direction ? o.tp : o.entry + s * Math.abs(o.tp - o.entry),
      },
      opts,
    );
  };
  const trade = run(o.direction);
  if (!trade) return { trade: null, costR: null, coinR: null };
  const other = run(o.direction === 'long' ? 'short' : 'long');
  return {
    trade,
    costR: (opts.spread ?? 0) / Math.abs(trade.entry - trade.sl) - (trade.swapR ?? 0),
    coinR: other ? (trade.r + other.r) / 2 : null,
  };
}

export interface PracticeSummary {
  /** ไม้ที่เทียบได้ */
  count: number;
  skipped: number;
  wins: number;
  avgR: number | null;
  avgCostR: number | null;
  coinR: number | null;
  /** ครึ่งความกว้างของช่วงเชื่อมั่น 95% ของ avgR */
  margin: number | null;
  stage: 'few' | 'some' | 'enough';
}

export function practiceSummary(rows: readonly Pick<PracticeRecord, 'decision' | 'r' | 'costR' | 'coinR'>[]): PracticeSummary {
  const used = rows.filter((x): x is { decision: PracticeDecision; r: number; costR: number; coinR: number } => x.r !== null && x.costR !== null && x.coinR !== null);
  const n = used.length;
  const mean = (f: (x: (typeof used)[number]) => number) => (n ? used.reduce((a, x) => a + f(x), 0) / n : null);
  const avgR = mean((x) => x.r);
  const sd = n > 1 ? Math.sqrt(used.reduce((a, x) => a + (x.r - avgR!) ** 2, 0) / (n - 1)) : null;
  return {
    count: n,
    skipped: rows.filter((x) => x.decision === 'skip').length,
    wins: used.filter((x) => x.r > 0).length,
    avgR,
    avgCostR: mean((x) => x.costR),
    coinR: mean((x) => x.coinR),
    margin: sd === null ? null : (1.96 * sd) / Math.sqrt(n),
    stage: n < PRACTICE.someTrades ? 'few' : n < PRACTICE.enoughTrades ? 'some' : 'enough',
  };
}

export * from './stock';
