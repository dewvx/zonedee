import { describe, expect, it } from 'vitest';
import { ORB, createRng, fullSessions, nyClock, orbBaseline, orbPasses, orbSignal, orbStats, orbTrades, stockFee, type Candle } from '../src';

const M5 = 300_000;
const OPEN = Date.UTC(2026, 11, 28, 14, 30); // 9:30 นิวยอร์ก (EST)
const bar = (i: number, o: number, h: number, l: number, c: number, open = OPEN): Candle => ({ time: open + i * M5, open: o, high: h, low: l, close: c, volume: 1 });
/** กรอบ 98–102 แล้วนิ่งที่ 100 */
const flat = (open = OPEN) => Array.from({ length: 78 }, (_, i) => (i < 3 ? bar(i, 100, 102, 98, 100, open) : bar(i, 100, 100.5, 99.5, 100, open)));

describe('ORB', () => {
  it('เวลานิวยอร์กตามฤดู', () => {
    expect(nyClock(OPEN).minute).toBe(570);
    expect(nyClock(Date.UTC(2026, 6, 15, 13, 30)).minute).toBe(570);
  });
  it('ใช้เฉพาะวันที่แท่งครบ ตัดก่อนตลาดเปิดและหลังปิด', () => {
    const pre = bar(-1, 1, 1, 1, 1);
    const post = bar(78, 1, 1, 1, 1);
    const half = flat(OPEN + 86_400_000).slice(0, 42);
    const r = fullSessions([pre, ...flat(), post, ...half]);
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0]!.bars).toHaveLength(78);
    expect(r.skipped).toBe(1);
  });
  it('วันครึ่งวันที่มีแท่งหลังตลาดปิด (volume 0) มาเติมจนครบ ไม่นับเป็นเต็มวัน', () => {
    const b = flat().map((c, i) => (i < 42 ? c : { ...c, volume: 0 }));
    expect(fullSessions(b)).toEqual({ sessions: [], skipped: 1 });
  });
  it('ไส้ทะลุหรือปิดเท่ายอดกรอบไม่ใช่สัญญาณ ต้องปิดเหนือ', () => {
    const b = flat();
    b[5] = bar(5, 100, 103, 100, 101);
    b[6] = bar(6, 100, 102, 100, 102);
    expect(orbSignal(b, 2)).toBeNull();
    b[8] = bar(8, 101, 103, 101, 103);
    expect(orbSignal(b, 2)).toMatchObject({ index: 8, entry: 103, sl: 100, tp: 109 });
  });
  it('ไม่เข้าหลัง 15:30', () => {
    const b = flat();
    b[72] = bar(72, 100, 103, 100, 103);
    expect(orbSignal(b, 2)).toBeNull();
    b[71] = bar(71, 100, 103, 100, 103);
    expect(orbSignal(b, 2)?.index).toBe(71);
  });
  it('เข้าราคาเปิดแท่งถัดไป ถึงเป้า แล้วหักค่า Dime', () => {
    const b = flat();
    b[8] = bar(8, 101, 103, 101, 103);
    b[9] = bar(9, 103, 110, 102, 109);
    const [t] = orbTrades('X', [{ day: 1, bars: b }], 2);
    expect(t).toMatchObject({ exitReason: 'tp', grossR: 2 });
    expect(t!.r).toBeCloseTo(2 - stockFee(103, 109) / 3, 10);
  });
  it('ไม่ถึงไหนเลย = ขายที่ราคาปิดแท่ง 15:50 ไม่ใช่ราคาปิดตลาด', () => {
    const b = flat();
    b[8] = bar(8, 101, 103, 101, 103);
    for (let i = 9; i < 78; i++) b[i] = bar(i, 103, 104, 102, 103);
    b[76] = bar(76, 103, 105, 103, 104.5);
    b[77] = bar(77, 104.5, 120, 90, 120);
    const [t] = orbTrades('X', [{ day: 1, bars: b }], 2);
    expect(t).toMatchObject({ exitReason: 'eod', grossR: 0.5 });
  });

  const walk = (seed: number, days: number) => {
    const rng = createRng(seed);
    const out: Candle[] = [];
    for (let d = 0; d < days; d++) {
      let p = 100;
      for (let i = 0; i < 78; i++) {
        const c = p * (1 + (rng() - 0.5) * 0.006);
        out.push(bar(i, p, Math.max(p, c) * 1.0005, Math.min(p, c) * 0.9995, c, OPEN + d * 86_400_000));
        p = c;
      }
    }
    return out;
  };
  it('ไม่แอบดูอนาคต: สัญญาณจากแท่งบางส่วน = จากทั้งวัน', () => {
    let seen = 0;
    for (const s of fullSessions(walk(7, 30)).sessions) {
      const all = orbSignal(s.bars, 2);
      if (all) seen++;
      for (let n = 1; n <= 78; n++) expect(orbSignal(s.bars.slice(0, n), 2)).toEqual(all && all.index < n ? all : null);
    }
    expect(seen).toBeGreaterThan(5);
  });
  it('ราคาสุ่มล้วน: ก่อนหักต้นทุนใกล้ 0 และไม่ผ่านเกณฑ์', () => {
    const data = new Map(Array.from({ length: 12 }, (_, k) => [`S${k}`, fullSessions(walk(100 + k, 60)).sessions] as const));
    const trades = [...data].flatMap(([s, d]) => orbTrades(s, d, ORB.rr));
    const st = orbStats(trades)!;
    expect(st.trades).toBeGreaterThan(300);
    expect(Math.abs(st.grossR)).toBeLessThan(0.15);
    const base = orbBaseline(trades, data, ORB.rr, { ...ORB, randomRuns: 40 })!;
    expect(orbPasses(st, base.percentile)).toBe(false);
  });
  it('ช่วงเชื่อมั่นนับเป็นรายวัน: ก๊อปไม้วันเดิม 10 เท่าไม่ทำให้มั่นใจขึ้น', () => {
    const t = (day: number, r: number) => ({ symbol: 'X', day, grossR: r, r, riskFrac: 0.01, exitReason: 'tp' as const });
    const one = [t(1, 1), t(2, -1), t(3, 2)];
    expect(orbStats(one.flatMap((x) => Array(10).fill(x)))!.ci).toBeCloseTo(orbStats(one)!.ci, 10);
  });
});
