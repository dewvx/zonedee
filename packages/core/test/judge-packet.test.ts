import { describe, expect, it } from 'vitest';
import {
  JUDGE,
  JUDGE_CHECKS,
  STRATEGIES,
  atr,
  buildPacket,
  generateSampleCandles,
  getStrategy,
  packetFrom,
  scaleWindow,
  type Candle,
  type Signal,
} from '../src';

const H = 3_600_000;
const W = JUDGE.windowBars;
const sample = (seed: number) => generateSampleCandles({ count: 7000, timeframe: 'H1', startPrice: 3000, seed, startTime: Date.UTC(2015, 0, 5) });

/** หน้าต่าง 6,000 แท่งที่จบตรงสัญญาณจริงของท่านั้น (หาจากราคาจำลองหลาย seed) */
const cache = new Map<string, Candle[]>();
function windowOf(id: string): Candle[] {
  const hit = cache.get(id);
  if (hit) return hit;
  for (let seed = 1; seed < 30; seed++) {
    const all = sample(seed);
    for (const s of getStrategy(id)!.generate({ candles: all, tf: 'H1' })) {
      if (s.index < W - 1) continue;
      const w = all.slice(s.index - W + 1, s.index + 1);
      if (buildPacket(w, id, 0.35)) {
        cache.set(id, w);
        return w;
      }
    }
  }
  throw new Error(`ไม่มีสัญญาณของ ${id}`);
}
const IDS = STRATEGIES.map((s) => s.id);

describe('scaleWindow', () => {
  it('ปิดแท่งสุดท้าย = 1000 และ 10 หน่วย = 1 ATR โดยไม่แก้ของเดิม', () => {
    const w = sample(1).slice(0, W);
    const copy = w.map((c) => ({ ...c }));
    const s = scaleWindow(w);
    expect(s.at(-1)!.close).toBe(1000);
    expect(atr(s, 14).at(-1)!).toBeCloseTo(10, 6);
    expect(s.map((c) => c.time)).toEqual(w.map((c) => c.time));
    expect(w).toEqual(copy);
  });
});

describe('buildPacket', () => {
  it.each(IDS)('%s: ไม่มีคำใบ้เรื่องคู่ วันที่ ชั่วโมง หรือราคาจริง', (id) => {
    const { packet, signal } = buildPacket(windowOf(id), id, 0.35)!;
    const text = JSON.stringify(packet);
    expect(text).not.toMatch(/XAU|EUR|GBP|JPY|\b(19|20)\d\d-|\d\d:\d\d|"time"|Pct/);
    for (const p of [signal.entry, signal.sl, signal.tp]) expect(text).not.toContain(p.toFixed(2)); // ราคาจริงของ fixture อยู่แถว 3,000
    expect(packet.bars.H1).toHaveLength(JUDGE.bars.H1);
    expect(packet.bars.H4).toHaveLength(JUDGE.bars.H4);
    expect(packet.bars.D1).toHaveLength(JUDGE.bars.D1);
    expect(packet.bars.H1.at(-1)!.c).toBe(1000);
    expect(packet.bars.H1.every((b) => b.session !== null)).toBe(true);
    expect([...packet.bars.H4, ...packet.bars.D1].every((b) => b.session === null)).toBe(true);
  });

  it.each(IDS)('%s: คู่ที่ราคาต่างกันแต่รูปเหมือนกันได้ข้อมูลเดียวกันทุกตัวอักษร', (id) => {
    const w = windowOf(id);
    const m = (x: number) => x * 2 + 50;
    const moved = w.map((c) => ({ ...c, open: m(c.open), high: m(c.high), low: m(c.low), close: m(c.close) }));
    expect(JSON.stringify(buildPacket(moved, id, 0.7)!.packet)).toBe(JSON.stringify(buildPacket(w, id, 0.35)!.packet));
  });

  it('ราคาไม้และระยะอยู่ในสเกลเดียวกับแท่ง', () => {
    const { packet: p, signal: s } = buildPacket(windowOf('crt'), 'crt', 0.35)!;
    const a = atr(windowOf('crt'), 14).at(-1)!;
    expect(p.order.direction).toBe(s.direction);
    expect(p.facts.slAtr).toBeCloseTo(Math.abs(s.entry - s.sl) / a, 1);
    expect(p.facts.tpAtr).toBeCloseTo(Math.abs(s.tp - s.entry) / a, 1);
    expect(p.facts.reward).toBeCloseTo(Math.abs(s.tp - s.entry) / Math.abs(s.entry - s.sl), 1);
    expect(Math.abs(p.order.entry - p.order.sl) / 10).toBeCloseTo(p.facts.slAtr, 1);
    for (const v of [p.order.entry, p.order.sl, p.order.tp, ...p.bars.H1.map((b) => b.h)]) expect(Math.round(v * 10) / 10).toBe(v);
  });

  it('แท่ง H4 และ D1 ที่ยังไม่ปิดไม่ถูกส่ง', () => {
    const w = windowOf('sk-fibo');
    const st = getStrategy('sk-fibo')!;
    // ตัดท้ายให้จบกลางแท่ง H4 (แท่ง H1 ที่สองของช่วง 4 ชม.)
    let end = w.length;
    while (new Date(w[end - 1]!.time).getUTCHours() % 4 !== 1) end--;
    const scaled = scaleWindow(w.slice(0, end));
    const sig: Signal = { index: scaled.length - 1, direction: 'long', entryType: 'market', entry: 1000, sl: 990, tp: 1020, reason: 'x' };
    const p = packetFrom(scaled, st, sig, 'low');
    const last = scaled.at(-1)!;
    const closedH4 = scaled.filter((c) => c.time < Math.floor(last.time / (4 * H)) * 4 * H).slice(-4);
    expect(p.bars.H4.at(-1)!.c).toBe(Math.round(closedH4.at(-1)!.close * 10) / 10);
    const closedD1 = scaled.filter((c) => c.time < Math.floor(last.time / (24 * H)) * 24 * H);
    expect(p.bars.D1.at(-1)!.c).toBe(Math.round(closedD1.at(-1)!.close * 10) / 10);
  });

  it('คืน null เมื่อแท่งสุดท้ายไม่มีสัญญาณ', () => {
    const w = windowOf('crt');
    expect(buildPacket(w.slice(0, -1), 'crt', 0.35)).toBeNull();
  });

  it('ต้นทุนบอกเป็น 3 ระดับ: ต่ำกว่า 5% · 5–10% · เกิน 10% ของระยะ SL', () => {
    const w = windowOf('crt');
    const { signal } = buildPacket(w, 'crt', 0)!;
    const risk = Math.abs(signal.entry - signal.sl);
    const cost = (x: number) => buildPacket(w, 'crt', risk * x)!.packet.facts.cost;
    expect([cost(0), cost(0.049), cost(0.05), cost(0.1), cost(0.101)]).toEqual(['low', 'low', 'mid', 'mid', 'high']);
  });
});

describe('packetFrom', () => {
  const base = scaleWindow(sample(3).slice(0, W));
  const st = getStrategy('ema-cross')!;
  const order = (direction: 'long' | 'short', reach = 40): Signal => {
    const s = direction === 'long' ? 1 : -1;
    return { index: base.length - 1, direction, entryType: 'market', entry: 1000, sl: 1000 - s * 10, tp: 1000 + s * reach, reason: 'x' };
  };

  it('ช่วงตลาดเปลี่ยนที่ 07:00 และ 13:00 UTC', () => {
    const at = (hour: number) => {
      let end = base.length;
      while (new Date(base[end - 1]!.time).getUTCHours() !== hour) end--;
      const cut = base.slice(0, end);
      return packetFrom(cut, st, { ...order('long'), index: cut.length - 1 }, 'low').session;
    };
    expect([0, 6, 7, 12, 13, 23].map(at)).toEqual(['เอเชีย', 'เอเชีย', 'ลอนดอน', 'ลอนดอน', 'นิวยอร์ก', 'นิวยอร์ก']);
  });

  it('แนวที่ขวางก่อนถึงเป้า beforeTarget = true ทั้งไม้ซื้อและไม้ขาย', () => {
    const far = packetFrom(base, st, order('long', 100_000), 'low').facts.levels;
    const above = far.filter((l) => l.towardTargetAtr > 0);
    expect(above.length).toBeGreaterThan(0);
    expect(above.every((l) => l.beforeTarget)).toBe(true);
    const short = packetFrom(base, st, order('short', 100_000), 'low').facts.levels;
    expect(short.map((l) => l.towardTargetAtr)).toEqual(far.map((l) => (l.towardTargetAtr === 0 ? 0 : -l.towardTargetAtr)));
    expect(short.filter((l) => l.towardTargetAtr > 0).every((l) => l.beforeTarget)).toBe(true);
    expect(short.filter((l) => l.towardTargetAtr <= 0).some((l) => l.beforeTarget)).toBe(false);
    // เป้าใกล้กว่าแนวแรก = ไม่มีอะไรขวาง
    const near = Math.min(...above.map((l) => l.towardTargetAtr));
    expect(packetFrom(base, st, order('long', (near * 10) / 2), 'low').facts.levels.some((l) => l.beforeTarget)).toBe(false);
  });

  it('เช็กลิสต์ 7 ข้อตามลำดับในแบบ', () => {
    expect(JUDGE_CHECKS.map((c) => c.id)).toEqual(['trend', 'structure', 'path', 'stop', 'reward', 'volatility', 'timing']);
  });
});
