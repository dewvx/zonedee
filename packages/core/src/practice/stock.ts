import { simulateSignal } from '../backtest/engine';
import type { Trade } from '../backtest/types';
import { atr } from '../indicators/atr';
import { roundToStep } from '../risk/position';
import type { Candle } from '../types';
import { PRACTICE, type PracticeOrder } from './index';

export type StockTimeframe = 'D1' | 'W1';

/**
 * ฝึกหุ้น (docs/rules.md D21) — ซื้อได้อย่างเดียว ค่าธรรมเนียมเป็น % ของมูลค่า และเทียบกับการซื้อมั่ว
 * ค่าธรรมเนียมจากหน้าเว็บ Dime อ่านเมื่อ 28 ธ.ค. 2026
 */
export const PRACTICE_STOCK = {
  timeframes: ['D1', 'W1'] as readonly StockTimeframe[],
  defaultTf: 'D1' as StockTimeframe,
  /** แท่งก่อนจุดหยุดที่ส่งให้ และถือได้นานสุดกี่แท่ง */
  bars: { D1: { history: 400, future: 200 }, W1: { history: 200, future: 100 } } as Record<StockTimeframe, { history: number; future: number }>,
  /** หุ้นที่มีจุดเริ่มฝึกน้อยกว่านี้ไม่ใช้ */
  minStarts: { D1: 400, W1: 200 } as Record<StockTimeframe, number>,
  /** ราคา ณ จุดหยุดต้องไม่ต่ำกว่านี้ — ราคาย้อนหลังที่ปรับแตกหุ้นแล้วเล็กจนทศนิยม 2 ตำแหน่งหยาบเกิน */
  minPrice: 10,
  balance: 10_000,
  /** ค่าคอมต่อข้าง · VAT คิดบนค่าคอม · ค่าธรรมเนียม SEC เฉพาะตอนขาย */
  commission: 0.0015,
  vat: 0.07,
  secFee: 0.0000206,
  /** ซื้อหุ้นได้ละเอียดแค่ไหน */
  shareStep: 0.0001,
  /** ซื้อมั่วกี่จุดเพื่อเทียบ */
  randomBuys: 200,
};

/** ค่าธรรมเนียมไปกลับต่อ 1 หุ้น */
export function stockFee(buy: number, sell: number): number {
  const c = PRACTICE_STOCK.commission * (1 + PRACTICE_STOCK.vat);
  return buy * c + sell * (c + PRACTICE_STOCK.secFee);
}

export interface StockSize {
  shares: number;
  /** เงินที่ใช้ซื้อ ไม่รวมค่าธรรมเนียม */
  cash: number;
  /** ถ้าขายที่ SL พอดี เสียเท่าไรรวมค่าธรรมเนียม */
  risk: number;
  riskPct: number;
  /** ทุนไม่พอซื้อให้เสี่ยงครบตามที่ตั้ง จึงซื้อเท่าที่มี */
  capped: boolean;
}

/** ซื้อกี่หุ้นให้เสี่ยงตามที่ตั้ง โดยใช้เงินไม่เกินทุน (ไม่มีเงินกู้) */
export function stockSize(balance: number, entry: number, sl: number, riskPct = PRACTICE.riskPct): StockSize {
  const loss = entry - sl + stockFee(entry, sl);
  const want = (balance * riskPct) / 100 / loss;
  const afford = balance / (entry + stockFee(entry, 0));
  const shares = roundToStep(Math.min(want, afford), PRACTICE_STOCK.shareStep);
  const risk = shares * loss;
  return { shares, cash: shares * entry, risk, riskPct: (risk / balance) * 100, capped: want > afford };
}

/** จุดที่เริ่มฝึกได้: มีแท่งครบทั้งก่อนและหลัง และราคาไม่ต่ำเกิน */
export function stockStarts(candles: readonly Candle[], tf: StockTimeframe): number[] {
  const { history, future } = PRACTICE_STOCK.bars[tf];
  const out: number[] = [];
  for (let i = history - 1; i < candles.length - future; i++) if (candles[i]!.close >= PRACTICE_STOCK.minPrice) out.push(i);
  return out;
}

/** ซื้อที่ราคาเปิดแท่งถัดไป ถือได้ไม่เกินที่กำหนด แล้วหักค่าธรรมเนียม · null = เปิดกระโดดข้ามเส้น ไม่ได้เข้า */
function buy(candles: readonly Candle[], index: number, sl: number, tp: number, tf: StockTimeframe): { trade: Trade; costR: number } | null {
  const window = candles.slice(index, index + 1 + PRACTICE_STOCK.bars[tf].future);
  const t = simulateSignal(window, { index: 0, direction: 'long', entryType: 'market', entry: window[0]!.close, sl, tp, reason: 'practice' }, { tf });
  if (!t) return null;
  const costR = stockFee(t.entry, t.exit) / (t.entry - t.sl);
  return { trade: { ...t, r: t.r - costR }, costR };
}

/**
 * คิดผลไม้หุ้น — candles = ทั้งชุดของหุ้นตัวนั้น, index = แท่งที่หยุด (เรียกหลังยืนยันไม้แล้วเท่านั้น)
 * ซื้อมั่ว = เฉลี่ยของการซื้อที่จุดสุ่มของหุ้นตัวเดียวกัน ระยะ SL/TP เท่ากันเมื่อวัดเป็น ATR ค่าธรรมเนียมเหมือนกัน
 */
export function scoreStockPractice(
  candles: readonly Candle[],
  index: number,
  o: Pick<PracticeOrder, 'entry' | 'sl' | 'tp'>,
  tf: StockTimeframe,
  random: () => number,
): { trade: Trade | null; costR: number | null; coinR: number | null } {
  const mine = buy(candles, index, o.sl, o.tp, tf);
  if (!mine) return { trade: null, costR: null, coinR: null };
  const a = atr(candles, PRACTICE.atrPeriod);
  const [here, starts] = [a[index], stockStarts(candles, tf)];
  let [sum, n] = [0, 0];
  if (here && starts.length)
    for (let k = 0; k < PRACTICE_STOCK.randomBuys; k++) {
      const i = starts[Math.floor(random() * starts.length)]!;
      const [c, scale] = [candles[i]!.close, (a[i] ?? 0) / here];
      const t = scale > 0 ? buy(candles, i, c - (o.entry - o.sl) * scale, c + (o.tp - o.entry) * scale, tf) : null;
      if (t) [sum, n] = [sum + t.trade.r, n + 1];
    }
  return { trade: mine.trade, costR: mine.costR, coinR: n ? sum / n : null };
}
