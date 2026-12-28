import { describe, expect, it } from 'vitest';
import { PRACTICE_STOCK, createRng, practiceMarket, scoreStockPractice, stockFee, stockSize, stockStarts, type Candle } from '../src';

const DAY = 86_400_000;
const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: i * DAY, open, high, low, close, volume: 1 });
/** แท่งนิ่งที่ 100 แกว่ง ±1 (ATR = 2) */
const flat = (n: number, from = 0, p = 100) => Array.from({ length: n }, (_, i) => bar(from + i, p, p + 1, p - 1, p));
const C = 0.0015 * 1.07;

describe('ค่าธรรมเนียมและขนาดไม้', () => {
  it('ซื้อ 100 ขาย 100: ค่าคอมรวม VAT สองข้าง + SEC ตอนขาย ≈ 0.32%', () => {
    expect(stockFee(100, 100)).toBeCloseTo(0.1605 + 0.1605 + 0.00206, 10);
  });
  it('เสี่ยง 1% รวมค่าธรรมเนียม', () => {
    const s = stockSize(10_000, 100, 95);
    // เสียต่อหุ้น 5 + 0.1605 + 95 × (0.001605 + 0.0000206)
    const loss = 5 + 100 * C + 95 * (C + 0.0000206);
    expect(s.shares).toBeCloseTo(100 / loss, 3);
    expect(s.cash).toBeCloseTo(s.shares * 100);
    expect(s.riskPct).toBeCloseTo(1, 3);
    expect(s.capped).toBe(false);
  });
  it('SL แคบมาก: ซื้อได้ไม่เกินทุนรวมค่าธรรมเนียม และเสี่ยงจริงน้อยกว่า 1%', () => {
    const s = stockSize(1000, 100, 99.9);
    expect(s.capped).toBe(true);
    expect(s.cash + s.shares * 100 * C).toBeLessThanOrEqual(1000);
    expect(s.cash).toBeGreaterThan(998);
    expect(s.riskPct).toBeLessThan(1);
  });
});

describe('จุดที่เริ่มฝึกได้', () => {
  it('ต้องมีแท่งครบทั้งก่อนและหลัง และราคาไม่ต่ำกว่าเกณฑ์', () => {
    const { history, future } = PRACTICE_STOCK.bars.W1;
    const n = history + future + 4;
    expect(stockStarts(flat(n), 'W1')).toEqual([199, 200, 201, 202, 203]);
    expect(stockStarts(flat(n - 5), 'W1')).toEqual([]);
    const cheap = flat(n).map((c, i) => (i < 202 ? { ...c, close: 9.99 } : c));
    expect(stockStarts(cheap, 'W1')).toEqual([202, 203]);
  });
});

describe('คิดผลไม้หุ้น', () => {
  const o = { entry: 100, sl: 96, tp: 108 };
  it('ถึงเป้า: 2R หักค่าธรรมเนียมจากราคาซื้อและราคาขายจริง', () => {
    const c = [...flat(300), bar(300, 100, 101, 99, 100), bar(301, 100, 110, 99, 109), ...flat(150, 302)];
    const s = scoreStockPractice(c, 299, o, 'W1', createRng(1));
    const fee = (100 * C + 108 * (C + 0.0000206)) / 4;
    expect(s.trade).toMatchObject({ entry: 100, exit: 108, exitReason: 'tp', grossR: 2 });
    expect(s.costR).toBeCloseTo(fee, 10);
    expect(s.trade!.r).toBeCloseTo(2 - fee, 10);
  });
  it('เปิดกระโดดข้าม SL ระหว่างถือ: ขายที่ราคาเปิด เสียมากกว่า 1R', () => {
    const c = [...flat(301), bar(301, 92, 93, 91, 92), ...flat(150, 302)];
    const s = scoreStockPractice(c, 299, o, 'W1', createRng(1));
    expect(s.trade).toMatchObject({ exit: 92, exitReason: 'sl', grossR: -2 });
  });
  it('เปิดแท่งถัดไปต่ำกว่า SL: ไม่ได้เข้า', () => {
    const c = [...flat(300), bar(300, 95, 96, 94, 95), ...flat(150, 301)];
    expect(scoreStockPractice(c, 299, o, 'W1', createRng(1))).toEqual({ trade: null, costR: null, coinR: null });
  });
  it('ถือไม่เกินที่กำหนด แท่งหลังจากนั้นไม่มีผล', () => {
    const c = flat(450);
    const later = c.map((x, i) => (i > 299 + PRACTICE_STOCK.bars.W1.future ? { ...x, high: 500 } : x));
    const [a, b] = [c, later].map((x) => scoreStockPractice(x, 299, o, 'W1', () => 0).trade!);
    expect(a).toMatchObject({ exitReason: 'eod', exit: 100, barsHeld: 100 });
    expect(b).toEqual(a);
  });
  it('ซื้อมั่ว: หุ้นที่ขึ้นตลอด ซื้อตรงไหนก็ถึงเป้า ตัวเทียบจึงสูงตาม', () => {
    // ขึ้นวันละ 1% แกว่ง 1% → ATR โตตามราคา ทุกจุดได้ผลเกือบเท่ากัน
    const c = Array.from({ length: 500 }, (_, i) => {
      const p = 100 * 1.01 ** i;
      return bar(i, p, p * 1.012, p * 0.998, p * 1.01);
    });
    const e = c[300]!.close;
    const s = scoreStockPractice(c, 300, { entry: e, sl: e * 0.95, tp: e * 1.1 }, 'W1', createRng(3));
    expect(s.trade!.exitReason).toBe('tp');
    expect(s.coinR!).toBeCloseTo(s.trade!.r, 1);
  });
  it('ซื้อมั่วใช้ระยะเท่ากันเมื่อวัดเป็น ATR และค่าธรรมเนียมเดียวกัน (คิดมือ)', () => {
    // จุดสุ่มถูกบังคับเป็นจุดแรก (index 199) ราคา 50 แกว่ง ±0.5 = ATR ครึ่งหนึ่งของจุดที่ฝึก
    const c = [...flat(260, 0, 50).map((x) => ({ ...x, high: 50.5, low: 49.5 })), ...flat(300, 260)];
    c[201] = { ...c[201]!, high: 60 };
    const s = scoreStockPractice(c, 420, o, 'W1', () => 0);
    // SL 48 เป้า 54 → ได้ 2R หักค่าธรรมเนียมซื้อ 50 ขาย 54
    expect(s.coinR!).toBeCloseTo(2 - (50 * C + 54 * (C + 0.0000206)) / 2, 4);
  });
});

it('ไม้ที่บันทึกก่อนมีหุ้น = ทองและค่าเงิน', () => {
  expect(practiceMarket({})).toBe('forex');
  expect(practiceMarket({ market: 'stock' })).toBe('stock');
});
