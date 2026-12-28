import { describe, expect, it } from 'vitest';
import { checkCost, type Candle, type CostInput } from '../src';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 28);
/** ช่วงราคาเป็น [กี่วันก่อน, ต่ำสุด, สูงสุด] ไล่จากเก่าไปใหม่ */
const prices = (...spans: [from: number, low: number, high: number][]): Candle[] =>
  spans.flatMap(([from, low, high], k) => {
    const to = spans[k + 1]?.[0] ?? 0;
    return Array.from({ length: from - to }, (_, i) => ({ time: NOW - (from - i) * DAY, open: low, high, low, close: high, volume: 1 }));
  });
// ช่วงราคาจริงของสองตัวนี้ตอนกรอก
const META = prices([1800, 88, 500], [365, 520, 780]);
const NVDA = prices([1800, 10.81, 60], [900, 60, 160], [365, 164, 243]);
const check = (i: Partial<CostInput>, c: Candle[]) => checkCost({ avgCost: null, shares: null, enteredAt: NOW, ...i }, c, NOW);

describe('ตรวจต้นทุนเฉลี่ย', () => {
  it('META 6,636,024: ลืมจุดทศนิยม → 663.6024', () => {
    expect(check({ avgCost: 6636024, shares: 0.0254369 }, META)).toEqual({ low: 88, high: 780, years: 5, suggestions: [{ kind: 'decimal', perShare: 663.6024 }] });
  });
  it('NVDA 13.76: เคยเป็นราคาจริง แต่อ่านเป็นยอดรวมแล้วพอดีกว่า → 179.56 ต่อหุ้น', () => {
    const r = check({ avgCost: 13.76, shares: 0.0766318 }, NVDA)!;
    expect(r).toMatchObject({ low: 164, high: 243, years: 1 });
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0]!.kind).toBe('total');
    expect(r.suggestions[0]!.perShare).toBeCloseTo(179.56, 2);
  });
  it('ต้นทุนปกติ และต้นทุนเก่าที่เคยเป็นราคาจริง ไม่ถูกทัก', () => {
    expect(check({ avgCost: 663.6024, shares: 0.0254369 }, META)).toBeNull();
    expect(check({ avgCost: 179.56, shares: 0.0766318 }, NVDA)).toBeNull();
    expect(check({ avgCost: 13.76, shares: 20 }, NVDA)).toBeNull();
    expect(check({ avgCost: 13.76 }, NVDA)).toBeNull();
    expect(check({ avgCost: 781 }, META)).toBeNull(); // เกินนิดเดียวจากค่าธรรมเนียม
  });
  it('กดยืนยันแล้วไม่ถามค่านั้นอีก แต่ค่าใหม่ที่แปลกยังถูกทัก', () => {
    expect(check({ avgCost: 2, confirmed: 2 }, META)).toBeNull();
    expect(check({ avgCost: 3, confirmed: 2 }, META)).not.toBeNull();
  });
  it('แปลกแต่เดาไม่ได้ → ไม่เสนอค่า · เป็นได้สองแบบ → เสนอทั้งคู่', () => {
    expect(check({ avgCost: 3, shares: 5 }, META)!.suggestions).toEqual([]);
    expect(check({ avgCost: 6, shares: 0.01 }, META)!.suggestions).toEqual([{ kind: 'total', perShare: 600 }, { kind: 'decimal', perShare: 600 }]);
  });
  it('ใช้ราคาก่อนวันที่กรอก ไม่ใช่ราคาล่าสุด', () => {
    // กรอกไว้เมื่อ 400 วันก่อน ตอนราคา 88–500
    expect(check({ avgCost: 30000, enteredAt: NOW - 400 * DAY }, META)!.suggestions).toEqual([{ kind: 'decimal', perShare: 300 }]);
  });
  it('ไม่ได้กรอก หรือราคาไม่พอ → ไม่ทัก', () => {
    expect(check({}, META)).toBeNull();
    expect(check({ avgCost: 5 }, [])).toBeNull();
    expect(check({ avgCost: 5 }, META.slice(-30))).toBeNull();
  });
});
