import { describe, expect, it } from 'vitest';
import { PRACTICE, PRACTICE_REASONS, buildMonthCalendar, isLessonId, practiceFacts, practiceSummary, scorePractice, simulateSignal, trendOf, type Candle } from '../src';

const H4 = 4 * 3_600_000;
const T0 = Date.UTC(2025, 0, 6);
const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: T0 + i * H4, open, high, low, close, volume: 1 });
/** แท่งนิ่งที่ 100 แกว่ง ±1 (ATR = 2) */
const flat = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100, 101, 99, 100));
const long = { direction: 'long' as const, entry: 100, sl: 96, tp: 108 };

describe('คิดผลไม้ฝึก', () => {
  it('ถึงเป้า: หัก spread แล้วได้น้อยกว่า 2R และโยนเหรียญ = เฉลี่ยสองฝั่ง', () => {
    const c = [...flat(20), bar(20, 100, 101, 99, 100), bar(21, 100, 110, 99, 109)];
    const s = scorePractice(c, 19, long, { tf: 'H4', spread: 0.4 });
    // ซื้อที่ 100.4 เสี่ยง 4.4 ได้ 7.6 · ขายที่ 100 โดน SL 104 (ask)
    expect(s.trade).toMatchObject({ entry: 100.4, exit: 108, exitReason: 'tp' });
    expect(s.trade!.r).toBeCloseTo(7.6 / 4.4);
    expect(s.costR).toBeCloseTo(0.4 / 4.4);
    expect(s.coinR).toBeCloseTo((7.6 / 4.4 - 1) / 2);
  });
  it('ผลตรงกับตัวจำลองของ Backtest รวม swap', () => {
    const c = [...flat(20), ...Array.from({ length: 12 }, (_, i) => bar(20 + i, 100, 101, 99, 100)), bar(32, 100, 101, 95, 96)];
    const opts = { tf: 'H4' as const, spread: 0.4, swap: { swapLong: -50, swapShort: 20, swapMode: 'points' as const, digits: 2, point: 0.01 } };
    const s = scorePractice(c, 19, long, opts);
    const same = simulateSignal(c, { index: 19, entryType: 'market', reason: '', ...long }, opts)!;
    expect(s.trade!.r).toBe(same.r);
    expect(s.trade!.r).toBeLessThan(-1); // โดน SL แล้วยังเสีย swap
    expect(s.costR).toBeCloseTo(0.4 / 4.4 - same.swapR!);
  });
  it('เปิดกระโดดข้าม SL → ไม่ได้เข้า ไม่มีคะแนน', () => {
    const c = [...flat(20), bar(20, 95, 96, 94, 95)];
    expect(scorePractice(c, 19, long, { tf: 'H4' })).toEqual({ trade: null, costR: null, coinR: null });
  });
});

describe('ข้อเท็จจริงตอนเข้า', () => {
  /** เส้นซิกแซกผ่านจุดที่กำหนด จุดละ 8 แท่ง */
  const zig = (pts: number[]) => {
    const out: Candle[] = [];
    for (let k = 1; k < pts.length; k++)
      for (let j = 0; j < 8; j++) {
        const [a, b] = [pts[k - 1]! + ((pts[k]! - pts[k - 1]!) * j) / 8, pts[k - 1]! + ((pts[k]! - pts[k - 1]!) * (j + 1)) / 8];
        out.push(bar(out.length, a, Math.max(a, b) + 0.2, Math.min(a, b) - 0.2, b));
      }
    return out;
  };
  it('เทรนด์ตรงกับบท 3 ระยะเป็น ATR และสัดส่วนได้ต่อเสีย', () => {
    const c = zig([100, 110, 104, 116, 109, 120, 116]);
    const close = c.at(-1)!.close;
    const f = practiceFacts(c, { direction: 'long', entry: close, sl: close - 3, tp: close + 6 });
    expect(trendOf(c)!.label).toBe('up');
    expect(f.trend).toBe('up');
    expect(f.reward).toBeCloseTo(2);
    expect(f.slAtr).toBeGreaterThan(1);
  });
  it('ราคาปิดหลุดก้นล่าสุดแล้ว = เทรนด์ไม่ชัด', () => {
    const c = zig([100, 110, 104, 116, 109, 120, 107]);
    expect(trendOf(c)!.label).toBe('up');
    expect(practiceFacts(c, long).trend).toBeNull();
  });
  it('ไม่แอบดูอนาคต: แท่งที่ส่งมาเท่าเดิม ผลเท่าเดิม', () => {
    const c = zig([100, 110, 104, 116, 109, 120, 116]);
    const cut = c.slice(0, 40);
    expect(practiceFacts(cut, long)).toEqual(practiceFacts(c.slice(0, 40), long));
  });
});

describe('สรุปคะแนน', () => {
  const row = (r: number | null, coinR: number | null = 0, decision: 'long' | 'skip' = 'long') => ({ decision, r, costR: r === null ? null : 0.05, coinR });
  it('ไม่นับไม้ที่ข้ามหรือไม่ได้เข้า', () => {
    expect(practiceSummary([row(2, 0.5), row(-1, 0.5), row(null, null, 'skip'), row(null, null)])).toMatchObject({
      count: 2, skipped: 1, wins: 1, avgR: 0.5, coinR: 0.5, stage: 'few',
    });
    expect(practiceSummary([])).toMatchObject({ count: 0, avgR: null, coinR: null, margin: null, stage: 'few' });
  });
  it('เกณฑ์ 30 และ 100 ไม้ · ช่วงความไม่แน่นอนแคบลงเมื่อไม้มากขึ้น', () => {
    const many = (n: number) => practiceSummary(Array.from({ length: n }, (_, i) => row(i % 3 === 0 ? 2 : -1)));
    expect([29, 30, 99, 100].map((n) => many(n).stage)).toEqual(['few', 'some', 'some', 'enough']);
    expect(many(30).margin!).toBeCloseTo(0.51, 1);
    expect(many(100).margin!).toBeCloseTo(0.28, 1);
  });
});

it('เหตุผลทุกข้อชี้ไปบทที่มีจริง และค่าเริ่มต้นอยู่ในรายการที่รองรับ', () => {
  for (const r of [...PRACTICE_REASONS.enter, ...PRACTICE_REASONS.skip]) if (r.lesson) expect(isLessonId(r.lesson)).toBe(true);
  expect(PRACTICE.timeframes).toContain(PRACTICE.defaultTf);
});

it('ปฏิทิน: ไม้ฝึกอยู่วันที่ฝึก ไม่ใช่วันที่ของกราฟ', () => {
  const t = { id: 1, entryTime: Date.UTC(2018, 5, 1), createdAt: Date.UTC(2026, 11, 28, 3), status: 'closed', r: 1, pnl: null };
  const on = (x: typeof t & { calendarTime?: number }) => buildMonthCalendar([x], 2026, 12).summary.totalTrades;
  expect(on(t)).toBe(0);
  expect(on({ ...t, calendarTime: t.createdAt })).toBe(1);
  // ข้อที่ไม่เทรดไม่ใช่ไม้ที่ถืออยู่
  expect(buildMonthCalendar([{ ...t, status: 'cancelled', r: null, calendarTime: t.createdAt }], 2026, 12).summary.openTrades).toBe(0);
});
