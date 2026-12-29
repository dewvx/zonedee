import { stockFee } from '../practice/stock';
import type { Candle } from '../types';

/**
 * ลองซื้อสะสมย้อนหลัง (DCA look-back — docs/rules.md D22)
 * ค่าธรรมเนียมดึงจาก PRACTICE_STOCK ผ่าน stockFee เพื่อไม่เขียนตัวเลขซ้ำ
 */
export const DCA_CONFIG = {
  /** ระยะถือเริ่มต้น (ปี) */
  years: 3,
  /** ตัวเลือกระยะถือในหน้าเว็บ */
  yearOptions: [1, 3, 5, 10] as readonly number[],
  /** ซื้อเดือนละ 1 ครั้ง */
  monthsPerYear: 12,
  /** เริ่มวัดการติดลบระหว่างทางหลังซื้อครบกี่ครั้ง */
  drawdownAfterBuys: 6,
  /** งดซื้อเดือนที่ราคาต่ำกว่าสัดส่วนนี้ของราคาปิดสูงสุดนับจากวันเริ่ม (0.8 = ร่วงเกิน 20%) */
  stopBuyRatio: 0.8,
  /** มีเดือนเริ่มน้อยกว่านี้ = ข้อมูลน้อย ยังสรุปไม่ได้ */
  minStarts: 24,
  /** อัตราค่าธรรมเนียมต่อ 1 หน่วยเงิน (ซื้อ / ขายรวม SEC) */
  buyFeeRate: stockFee(1, 0),
  sellFeeRate: stockFee(0, 1),
};

export type DcaConfig = Partial<Omit<typeof DCA_CONFIG, 'yearOptions'>>;

/** จุดบนกราฟรายวัน คิดต่อเงินใส่เดือนละ 1 หน่วย */
export interface DcaPoint {
  time: number;
  /** เงินที่ใส่สะสมแล้ว */
  put: number;
  /** มูลค่าพอร์ต (วันสุดท้ายหักค่าธรรมเนียมขายแล้ว) */
  value: number;
}

/** ตัวอย่างหนึ่งรอบการเริ่มซื้อ (กลางๆ / แย่ที่สุด / ล่าสุด) */
export interface DcaExample {
  startTime: number;
  endTime: number;
  buys: number;
  endReturn: number;
  /** มูลค่าหลังขายและหักค่าธรรมเนียม ต่อเงินเดือนละ 1 หน่วย */
  endValue: number;
  worstDrawdown: number;
  worstDrawdownTime: number;
  worstDrawdownBuys: number;
  worstDrawdownValue: number;
  points: DcaPoint[];
}

export interface DcaSummary {
  years: number;
  buys: number;
  /** จำนวนเดือนเริ่มที่มีข้อมูลครบ */
  count: number;
  enough: boolean;
  minStarts: number;
  firstTime: number | null;
  lastTime: number | null;
  medianReturn: number | null;
  worstReturn: number | null;
  lossCount: number;
  lossRate: number | null;
  medianDrawdown: number | null;
  worstDrawdown: number | null;
  worstDrawdownBuys: number | null;
  worstDrawdownValue: number | null;
  /** ร่วงกี่ % ถึงจะหยุดซื้อ (เช่น 20) */
  stopBuyDropPct: number;
  stopBuyBetterCount: number;
  stopBuyBetterRate: number | null;
}

export interface DcaResult extends DcaSummary {
  examples: {
    median: DcaExample;
    worst: DcaExample;
    latest: DcaExample;
  } | null;
}

interface RunRecord {
  startMonthPos: number;
  startTime: number;
  endTime: number;
  endReturn: number;
  endValue: number;
  worstDrawdown: number;
  worstDrawdownTime: number;
  worstDrawdownBuys: number;
  worstDrawdownValue: number;
  stopBetter: boolean;
}

function median(sorted: readonly number[]): number {
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** หาดัชนีแท่งแรกของแต่ละเดือนตามปฏิทิน UTC */
function firstBarOfMonths(candles: readonly Candle[]): number[] {
  const out: number[] = [];
  let lastMonth = -1;
  for (let i = 0; i < candles.length; i++) {
    const d = new Date(candles[i]!.time);
    const m = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (m !== lastMonth) {
      out.push(i);
      lastMonth = m;
    }
  }
  return out;
}

/** จำลองหนึ่งรอบเพื่อสร้างจุดกราฟรายวันสำหรับตัวอย่างที่เลือก */
function buildExample(
  candles: readonly Candle[],
  months: readonly number[],
  startMonthPos: number,
  n: number,
  drawdownAfterBuys: number,
  buyFeeRate: number,
  sellFeeRate: number,
): DcaExample {
  const startIdx = months[startMonthPos]!;
  const endIdx = months[startMonthPos + n]!;
  const points: DcaPoint[] = [];
  let nextBuy = startMonthPos;
  let buys = 0;
  let shares = 0;
  let worstDrawdown = Infinity;
  let worstDrawdownTime = candles[endIdx]!.time;
  let worstDrawdownBuys = drawdownAfterBuys;
  let worstDrawdownValue = 0;

  for (let i = startIdx; i <= endIdx; i++) {
    const bar = candles[i]!;
    if (nextBuy < startMonthPos + n && i === months[nextBuy]) {
      nextBuy++;
      buys++;
      shares += 1 / (1 + buyFeeRate) / bar.close;
    }
    const isEnd = i === endIdx;
    const value = isEnd ? shares * bar.close * (1 - sellFeeRate) : shares * bar.close;
    if (buys >= drawdownAfterBuys) {
      const ret = value / buys - 1;
      if (ret < worstDrawdown) {
        worstDrawdown = ret;
        worstDrawdownTime = bar.time;
        worstDrawdownBuys = buys;
        worstDrawdownValue = value;
      }
    }
    points.push({ time: bar.time, put: buys, value });
  }

  const endValue = points[points.length - 1]!.value;
  return {
    startTime: candles[startIdx]!.time,
    endTime: candles[endIdx]!.time,
    buys: n,
    endReturn: endValue / n - 1,
    endValue,
    worstDrawdown,
    worstDrawdownTime,
    worstDrawdownBuys,
    worstDrawdownValue,
    points,
  };
}

/**
 * คำนวณผลลองซื้อสะสมย้อนหลังจากแท่ง D1 (ฟังก์ชันล้วน ไม่แก้ input และไม่แอบดูแท่งหลังวันจบ)
 * - ซื้อที่ราคาปิดแท่งแรกของแต่ละเดือน จำนวน n = years × monthsPerYear ครั้ง
 * - จบที่แท่งแรกของเดือนที่ n นับจากเดือนเริ่ม แล้วขายหักค่าธรรมเนียม
 */
export function dcaLookback(candles: readonly Candle[], config: DcaConfig = {}): DcaResult {
  const cfg = { ...DCA_CONFIG, ...config };
  const n = Math.max(1, Math.round(cfg.years * cfg.monthsPerYear));
  const stopBuyDropPct = Math.round((1 - cfg.stopBuyRatio) * 100);
  const firstTime = candles.length ? candles[0]!.time : null;
  const lastTime = candles.length ? candles[candles.length - 1]!.time : null;

  const empty: DcaResult = {
    years: cfg.years,
    buys: n,
    count: 0,
    enough: false,
    minStarts: cfg.minStarts,
    firstTime,
    lastTime,
    medianReturn: null,
    worstReturn: null,
    lossCount: 0,
    lossRate: null,
    medianDrawdown: null,
    worstDrawdown: null,
    worstDrawdownBuys: null,
    worstDrawdownValue: null,
    stopBuyDropPct,
    stopBuyBetterCount: 0,
    stopBuyBetterRate: null,
    examples: null,
  };

  if (candles.length === 0) return empty;
  const months = firstBarOfMonths(candles);
  if (months.length <= n) return empty;

  const runs: RunRecord[] = [];
  let worstDdRun: RunRecord | null = null;
  let lossCount = 0;
  let stopBuyBetterCount = 0;

  for (let k = 0; k + n < months.length; k++) {
    const startIdx = months[k]!;
    const endIdx = months[k + n]!;
    let nextBuy = k;
    let buys = 0;
    let shares = 0;
    let stopShares = 0;
    let stopCash = 0;
    let peak = -Infinity;
    let minRet = Infinity;
    let minRetTime = candles[endIdx]!.time;
    let minRetBuys = cfg.drawdownAfterBuys;
    let minRetVal = 0;

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = candles[i]!;
      const c = bar.close;
      if (c > peak) peak = c;
      if (nextBuy < k + n && i === months[nextBuy]) {
        nextBuy++;
        buys++;
        shares += 1 / (1 + cfg.buyFeeRate) / c;
        if (c >= cfg.stopBuyRatio * peak) {
          stopShares += 1 / (1 + cfg.buyFeeRate) / c;
        } else {
          stopCash += 1;
        }
      }
      if (buys >= cfg.drawdownAfterBuys) {
        const val = shares * c;
        const ret = val / buys - 1;
        if (ret < minRet) {
          minRet = ret;
          minRetTime = bar.time;
          minRetBuys = buys;
          minRetVal = val;
        }
      }
    }

    const endClose = candles[endIdx]!.close;
    const endValue = shares * endClose * (1 - cfg.sellFeeRate);
    const endReturn = endValue / n - 1;
    const stopEndValue = stopShares * endClose * (1 - cfg.sellFeeRate) + stopCash;
    const stopEndReturn = stopEndValue / n - 1;
    const stopBetter = stopEndReturn > endReturn;

    const rec: RunRecord = {
      startMonthPos: k,
      startTime: candles[startIdx]!.time,
      endTime: candles[endIdx]!.time,
      endReturn,
      endValue,
      worstDrawdown: minRet,
      worstDrawdownTime: minRetTime,
      worstDrawdownBuys: minRetBuys,
      worstDrawdownValue: minRetVal,
      stopBetter,
    };
    runs.push(rec);
    if (endReturn < 0) lossCount++;
    if (stopBetter) stopBuyBetterCount++;
    if (!worstDdRun || minRet < worstDdRun.worstDrawdown) worstDdRun = rec;
  }

  const byEnd = [...runs].sort((a, b) => a.endReturn - b.endReturn);
  const byDd = runs.map((r) => r.worstDrawdown).sort((a, b) => a - b);
  const count = runs.length;
  const medianPick = byEnd[Math.floor((count - 1) / 2)]!;
  const worstPick = byEnd[0]!;
  const latestPick = runs[count - 1]!;

  const makeEx = (r: RunRecord) =>
    buildExample(candles, months, r.startMonthPos, n, cfg.drawdownAfterBuys, cfg.buyFeeRate, cfg.sellFeeRate);

  return {
    years: cfg.years,
    buys: n,
    count,
    enough: count >= cfg.minStarts,
    minStarts: cfg.minStarts,
    firstTime,
    lastTime,
    medianReturn: median(byEnd.map((r) => r.endReturn)),
    worstReturn: worstPick.endReturn,
    lossCount,
    lossRate: lossCount / count,
    medianDrawdown: median(byDd),
    worstDrawdown: worstDdRun!.worstDrawdown,
    worstDrawdownBuys: worstDdRun!.worstDrawdownBuys,
    worstDrawdownValue: worstDdRun!.worstDrawdownValue,
    stopBuyDropPct,
    stopBuyBetterCount,
    stopBuyBetterRate: stopBuyBetterCount / count,
    examples: {
      median: makeEx(medianPick),
      worst: makeEx(worstPick),
      latest: makeEx(latestPick),
    },
  };
}
