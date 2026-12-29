import { describe, expect, it } from 'vitest';
import { DCA_CONFIG, dcaLookback, stockFee, type Candle } from '../src';

/** สร้างแท่ง D1 เดือนละ 2 แท่ง (วันที่ 1 และ 15 UTC) จากราคาปิดของแต่ละเดือน */
function makeMonthly(closes: number[], startYear = 2020, startMonth = 0): Candle[] {
  const out: Candle[] = [];
  for (let m = 0; m < closes.length; m++) {
    const p = closes[m]!;
    out.push({ time: Date.UTC(startYear, startMonth + m, 1), open: p, high: p, low: p, close: p, volume: 1 });
    out.push({ time: Date.UTC(startYear, startMonth + m, 15), open: p, high: p, low: p, close: p, volume: 1 });
  }
  return out;
}

const BUY_FEE = DCA_CONFIG.buyFeeRate;
const SELL_FEE = DCA_CONFIG.sellFeeRate;

describe('ลองซื้อสะสมย้อนหลัง (DCA look-back)', () => {
  it('ดึงค่าธรรมเนียมจาก PRACTICE_STOCK ไม่เขียนเลขซ้ำ', () => {
    expect(DCA_CONFIG.buyFeeRate).toBe(stockFee(1, 0));
    expect(DCA_CONFIG.sellFeeRate).toBe(stockFee(0, 1));
  });

  it('ราคานิ่ง: ขาดทุนเท่าค่าธรรมเนียมเป๊ะ และหยุดซื้อไม่ช่วย', () => {
    const candles = makeMonthly(Array(15).fill(100)); // 15 เดือน → ซื้อ 12 ครั้ง ได้ 3 แบบ
    const r = dcaLookback(candles, { years: 1 });
    const expectedEnd = (1 - SELL_FEE) / (1 + BUY_FEE) - 1;
    const expectedDd = 1 / (1 + BUY_FEE) - 1;

    expect(r.count).toBe(3);
    expect(r.buys).toBe(12);
    expect(r.enough).toBe(false);
    expect(r.lossCount).toBe(3);
    expect(r.lossRate).toBe(1);
    expect(r.stopBuyBetterCount).toBe(0);
    expect(r.medianReturn).toBeCloseTo(expectedEnd, 12);
    expect(r.worstReturn).toBeCloseTo(expectedEnd, 12);
    expect(r.worstDrawdown).toBeCloseTo(expectedDd, 12);
    expect(r.medianDrawdown).toBeCloseTo(expectedDd, 12);
    expect(r.examples!.median.endReturn).toBeCloseTo(expectedEnd, 12);
    expect(r.examples!.latest.points.at(-1)!.value).toBeCloseTo(12 * (1 + expectedEnd), 12);
  });

  it('ขึ้นตลอด: คำนวณมือได้ผลตรงกัน ไม่ขาดทุน และไม่เคยติดลบระหว่างทาง', () => {
    // 13 เดือน ราคา 10, 20, ..., 130 (ซื้อ 12 ครั้งที่ 10..120 ขายที่แท่งแรกเดือนที่ 13 = 130)
    const prices = Array.from({ length: 13 }, (_, i) => (i + 1) * 10);
    const r = dcaLookback(makeMonthly(prices), { years: 1 });
    const buyNet = 1 / (1 + BUY_FEE);
    const shares = prices.slice(0, 12).reduce((s, p) => s + buyNet / p, 0);
    const expectedEnd = (shares * 130 * (1 - SELL_FEE)) / 12 - 1;

    // ต่ำสุดระหว่างทางเริ่มนับตอนซื้อครั้งที่ 6 (ราคา 60)
    let minRet = Infinity;
    for (let k = 6; k <= 12; k++) {
      const sh = prices.slice(0, k).reduce((s, p) => s + buyNet / p, 0);
      minRet = Math.min(minRet, (sh * prices[k - 1]!) / k - 1);
    }

    expect(r.count).toBe(1);
    expect(r.lossCount).toBe(0);
    expect(r.stopBuyBetterCount).toBe(0);
    expect(r.medianReturn).toBeCloseTo(expectedEnd, 12);
    expect(r.worstReturn).toBeCloseTo(expectedEnd, 12);
    expect(r.worstDrawdown).toBeCloseTo(minRet, 12);
    expect(r.worstDrawdown!).toBeGreaterThan(0);
    expect(r.examples!.worst.endReturn).toBeCloseTo(expectedEnd, 12);
  });

  it('ลงตลอดเกิน 20%: ซื้อต่อขาดทุน และหยุดซื้อถือเงินสดชนะซื้อต่อ', () => {
    // 13 เดือน: 100, 90, 80, 70, ... → เดือนที่ 4 (ราคา 70 < 80% ของ 100) งดซื้อเก็บเงินสด
    const prices = [100, 90, 80, 70, 60, 50, 40, 30, 20, 15, 12, 10, 8];
    const r = dcaLookback(makeMonthly(prices), { years: 1 });
    const buyNet = 1 / (1 + BUY_FEE);

    const normalShares = prices.slice(0, 12).reduce((s, p) => s + buyNet / p, 0);
    const normalEnd = (normalShares * 8 * (1 - SELL_FEE)) / 12 - 1;

    // หยุดซื้อ: ซื้อแค่ 3 เดือนแรก (100, 90, 80) ที่เหลือ 9 เดือนเก็บเป็นเงินสด = 9
    const stopShares = [100, 90, 80].reduce((s, p) => s + buyNet / p, 0);
    const stopEnd = (stopShares * 8 * (1 - SELL_FEE) + 9) / 12 - 1;

    expect(stopEnd).toBeGreaterThan(normalEnd);
    expect(r.count).toBe(1);
    expect(r.lossCount).toBe(1);
    expect(r.stopBuyBetterCount).toBe(1);
    expect(r.stopBuyBetterRate).toBe(1);
    expect(r.worstReturn).toBeCloseTo(normalEnd, 12);
    expect(r.worstDrawdown!).toBeLessThan(0);
  });

  it('ข้อมูลไม่พอ: 0 แท่ง, ครบแค่ 12 เดือนสำหรับถือ 1 ปี และเกณฑ์ 24 แบบ', () => {
    expect(dcaLookback([], { years: 1 })).toMatchObject({ count: 0, enough: false, examples: null, firstTime: null, lastTime: null });

    const twelveMonths = makeMonthly(Array(12).fill(100));
    expect(dcaLookback(twelveMonths, { years: 1 })).toMatchObject({ count: 0, enough: false, examples: null });

    // 23 แบบ (12 + 23 = 35 เดือน) → enough = false
    const twentyThree = makeMonthly(Array(35).fill(100));
    expect(dcaLookback(twentyThree, { years: 1 })).toMatchObject({ count: 23, enough: false });

    // 24 แบบ (12 + 24 = 36 เดือน) → enough = true
    const twentyFour = makeMonthly(Array(36).fill(100));
    expect(dcaLookback(twentyFour, { years: 1 })).toMatchObject({ count: 24, enough: true });
  });

  it('ไม่แอบดูอนาคต: เพิ่มแท่งสุดโต่งหลังวันจบแล้วผลเดิมไม่เปลี่ยน', () => {
    const base = makeMonthly([100, 110, 90, 80, 95, 105, 120, 70, 60, 85, 100, 115, 130]);
    const rBefore = dcaLookback(base, { years: 1 });

    // เพิ่มแท่งปลายเดือนสุดท้าย (หลังแท่งแรกของเดือนที่ 13 ซึ่งเป็นวันจบของรอบแรก)
    const withTail = [
      ...base,
      { time: Date.UTC(2021, 0, 20), open: 1, high: 99999, low: 0.01, close: 0.01, volume: 1 },
      { time: Date.UTC(2021, 0, 25), open: 99999, high: 99999, low: 99999, close: 99999, volume: 1 },
    ];
    const rAfter = dcaLookback(withTail, { years: 1 });

    expect(rAfter.count).toBe(rBefore.count);
    expect(rAfter.medianReturn).toBe(rBefore.medianReturn);
    expect(rAfter.worstReturn).toBe(rBefore.worstReturn);
    expect(rAfter.worstDrawdown).toBe(rBefore.worstDrawdown);
    expect(rAfter.stopBuyBetterCount).toBe(rBefore.stopBuyBetterCount);
    expect(rAfter.examples).toEqual(rBefore.examples);
  });

  it('ไม่แก้ array ที่ส่งเข้ามา', () => {
    const input = makeMonthly(Array(15).fill(100));
    const snapshot = input.map((c) => ({ ...c }));
    dcaLookback(input, { years: 1 });
    expect(input).toEqual(snapshot);
  });
});
