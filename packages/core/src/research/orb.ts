import { simulateSignal } from '../backtest/engine';
import type { Signal, Trade } from '../backtest/types';
import { PRACTICE_STOCK, stockFee } from '../practice/stock';
import { createRng } from '../random';
import { isUsDst } from '../resample';
import type { Candle } from '../types';

/**
 * ORB = เบรกกรอบเปิดตลาด (docs/rules.md D29) — มีไว้วัดผลเท่านั้น ไม่ใช่ท่าในแอป
 * แท่ง M5 หุ้น US · ซื้ออย่างเดียว · วันละไม่เกิน 1 ไม้ต่อหุ้น · ปิดก่อนตลาดปิดเสมอ
 */
export const ORB = {
  barMin: 5,
  openMin: 9 * 60 + 30,
  closeMin: 16 * 60,
  /** กรอบ = กี่นาทีแรก */
  rangeMin: 15,
  /** ไม่เข้าหลังเวลานี้ (เวลาปิดของแท่งสัญญาณ) */
  lastEntryMin: 15 * 60 + 30,
  /** ขายทิ้งเวลานี้ถ้ายังถืออยู่ */
  flatMin: 15 * 60 + 55,
  /** TP แบบหลัก และแบบที่รายงานไว้เทียบ */
  rr: 2,
  altRr: 1,
  randomRuns: 200,
  seed: 42,
  minTrades: 100,
  minPercentile: 95,
};
export type OrbConfig = typeof ORB;

const DAY = 86_400_000;

/** วันและนาทีตามเวลานิวยอร์ก */
export function nyClock(time: number): { day: number; minute: number } {
  const local = time - (isUsDst(time) ? 4 : 5) * 3_600_000;
  return { day: Math.floor(local / DAY), minute: Math.floor((local % DAY) / 60_000) };
}

export interface Session {
  day: number;
  /** แท่งเวลาตลาดปกติครบทั้งวัน */
  bars: Candle[];
}

/** แยกเป็นวัน เอาเฉพาะเวลาตลาดปกติ · วันที่แท่งไม่ครบ (ครึ่งวัน หยุดซื้อขาย วันนี้ที่ยังไม่จบ) ไม่ใช้ */
export function fullSessions(candles: readonly Candle[], o: OrbConfig = ORB): { sessions: Session[]; skipped: number } {
  const days = new Map<number, Candle[]>();
  for (const c of candles) {
    const { day, minute } = nyClock(c.time);
    // Yahoo ใส่แท่งนอกเวลาตลาดมาด้วยโดย volume = 0 — วันครึ่งวันจะดูเหมือนครบวันถ้าไม่ตัดออก
    if (minute < o.openMin || minute >= o.closeMin || c.volume <= 0) continue;
    const list = days.get(day);
    if (list) list.push(c);
    else days.set(day, [c]);
  }
  const need = (o.closeMin - o.openMin) / o.barMin;
  const all = [...days].sort((a, b) => a[0] - b[0]);
  const sessions = all.filter(([, bars]) => bars.length === need).map(([day, bars]) => ({ day, bars }));
  return { sessions, skipped: all.length - sessions.length };
}

/** สัญญาณของวัน: แท่งแรกหลังกรอบที่ "ปิด" เหนือยอดกรอบ · bars = แท่งตั้งแต่ตลาดเปิด (ส่งบางส่วนได้) */
export function orbSignal(bars: readonly Candle[], rr: number, o: OrbConfig = ORB): Signal | null {
  const n = o.rangeMin / o.barMin;
  if (bars.length <= n) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const b of bars.slice(0, n)) {
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
  }
  const last = (o.lastEntryMin - o.openMin) / o.barMin - 1;
  for (let i = n; i <= last && i < bars.length; i++) {
    const entry = bars[i]!.close;
    if (entry <= high) continue;
    const sl = (high + low) / 2;
    return { index: i, direction: 'long', entryType: 'market', entry, sl, tp: entry + rr * (entry - sl), reason: 'ORB' };
  }
  return null;
}

export interface OrbTrade {
  symbol: string;
  day: number;
  /** ก่อนหักต้นทุน */
  grossR: number;
  /** หลังหักค่าธรรมเนียม Dime (ยังไม่รวม spread) */
  r: number;
  /** ระยะ SL เป็นสัดส่วนของราคาเข้า */
  riskFrac: number;
  exitReason: Trade['exitReason'];
}

/** เข้าที่ราคาเปิดแท่งถัดไป แล้วขายไม่เกิน flatMin */
function play(symbol: string, s: Session, sig: Signal, o: OrbConfig): OrbTrade | null {
  const window = s.bars.slice(0, (o.flatMin - o.openMin) / o.barMin);
  const t = simulateSignal(window, sig, { tf: 'M5' });
  if (!t) return null;
  const risk = t.entry - t.sl;
  return { symbol, day: s.day, grossR: t.r, r: t.r - stockFee(t.entry, t.exit) / risk, riskFrac: risk / t.entry, exitReason: t.exitReason };
}

export function orbTrades(symbol: string, sessions: readonly Session[], rr: number, o: OrbConfig = ORB): OrbTrade[] {
  return sessions.flatMap((s) => {
    const sig = orbSignal(s.bars, rr, o);
    return (sig && play(symbol, s, sig, o)) ?? [];
  });
}

export interface OrbStats {
  trades: number;
  days: number;
  winRate: number;
  grossR: number;
  r: number;
  /** ครึ่งความกว้างช่วงเชื่อมั่น 95% ของ r คิดจากผลรายวัน เพราะหุ้นหลายตัวขยับพร้อมกันในวันเดียว */
  ci: number;
  /** ค่าธรรมเนียมเฉลี่ยต่อไม้เป็น R */
  feeR: number;
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function orbStats(trades: readonly OrbTrade[]): OrbStats | null {
  if (trades.length === 0) return null;
  const r = mean(trades.map((t) => t.r));
  const grossR = mean(trades.map((t) => t.grossR));
  const byDay = new Map<number, number>();
  for (const t of trades) byDay.set(t.day, (byDay.get(t.day) ?? 0) + (t.r - r));
  const d = byDay.size;
  // cluster-robust SE: รวมส่วนเบี่ยงเบนของทั้งวันเป็นก้อนเดียว
  const ss = [...byDay.values()].reduce((a, x) => a + x * x, 0);
  const se = d > 1 ? (Math.sqrt((ss * d) / (d - 1)) / trades.length) : Infinity;
  return { trades: trades.length, days: d, winRate: trades.filter((t) => t.r > 0).length / trades.length, grossR, r, ci: 1.96 * se, feeR: grossR - r };
}

/**
 * เทียบกับการซื้อสุ่ม: หุ้นตัวเดียวกัน จำนวนไม้เท่ากัน ระยะ SL (% ของราคา) และ TP เท่าเดิม
 * แต่สุ่มวันและเวลาเข้าในช่วงเดียวกับที่ท่าเข้าได้ · percentile = ท่านี้ดีกว่ากี่ % ของรอบ
 */
export function orbBaseline(
  trades: readonly OrbTrade[],
  data: ReadonlyMap<string, readonly Session[]>,
  rr: number,
  o: OrbConfig = ORB,
): { mean: number; percentile: number } | null {
  if (trades.length === 0) return null;
  const rng = createRng(o.seed);
  const own = mean(trades.map((t) => t.r));
  const first = o.rangeMin / o.barMin;
  const last = (o.lastEntryMin - o.openMin) / o.barMin - 1;
  const runs: number[] = [];
  for (let k = 0; k < o.randomRuns; k++) {
    let sum = 0;
    let n = 0;
    for (const t of trades) {
      const list = data.get(t.symbol)!;
      const s = list[Math.floor(rng() * list.length)]!;
      const index = first + Math.floor(rng() * (last - first + 1));
      const entry = s.bars[index]!.close;
      const risk = entry * t.riskFrac;
      const p = play(t.symbol, s, { index, direction: 'long', entryType: 'market', entry, sl: entry - risk, tp: entry + rr * risk, reason: 'random' }, o);
      if (!p) continue;
      sum += p.r;
      n++;
    }
    if (n) runs.push(sum / n);
  }
  return { mean: mean(runs), percentile: (runs.filter((x) => x < own).length / runs.length) * 100 };
}

/** ผ่านเกณฑ์ที่ล็อกไว้ก่อนดูผลไหม */
export function orbPasses(s: OrbStats, percentile: number, o: OrbConfig = ORB): boolean {
  return s.trades >= o.minTrades && s.r - s.ci > 0 && percentile >= o.minPercentile;
}

/** ค่าธรรมเนียมไปกลับเป็น % ของราคา — ไว้บอกว่า SL แคบแค่ไหนถึงโดนค่าธรรมเนียมกินหมด */
export const ROUND_TRIP_FEE = PRACTICE_STOCK.commission * (1 + PRACTICE_STOCK.vat) * 2 + PRACTICE_STOCK.secFee;
