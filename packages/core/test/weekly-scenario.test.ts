import { describe, expect, it } from 'vitest';
import { atr, createRng, guessHitRate, scoreScenario, summarizeScores, type Candle, type WeeklyScenario } from '../src';

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 28);
/** [high, low, close] ต่อแท่ง H1 */
const bars = (rows: [number, number, number][]): Candle[] =>
  rows.map(([high, low, close], i) => ({ time: T0 + i * H, open: close, high, low, close, volume: 1 }));
const mirror = (cs: Candle[]) => cs.map((c) => ({ ...c, open: -c.open, high: -c.low, low: -c.high, close: -c.close }));

const up: WeeklyScenario = { direction: 'up', trigger: 110, target: 120, invalidation: 100 };
const down: WeeklyScenario = { direction: 'down', trigger: -110, target: -120, invalidation: -100 };

const cases: [string, [number, number, number][], string][] = [
  ['ถึงเป้าด้วยไส้', [[109, 105, 108], [112, 108, 111], [120, 110, 115]], 'hit'],
  ['ปิดผ่านจุดผิดทาง', [[112, 108, 111], [111, 98, 99]], 'failed'],
  ['ไส้แตะจุดผิดทางแต่ไม่ปิดผ่าน ยังไม่ผิด', [[112, 108, 111], [112, 98, 105], [121, 104, 119]], 'hit'],
  ['แท่งเดียวเข้าทั้งสองอย่าง นับผิดทาง', [[112, 108, 111], [121, 95, 99]], 'failed'],
  ['ไส้ผ่าน trigger แต่ไม่ปิดผ่าน', [[115, 105, 109], [112, 104, 110]], 'not-triggered'],
  ['หมดช่วงก่อน', [[112, 108, 111], [115, 105, 112]], 'unfinished'],
  ['แท่ง trigger ปิดเลยเป้า', [[125, 108, 121], [126, 119, 125]], 'void'],
  ['ไส้ของแท่ง trigger แตะเป้าแล้ว ไม่นับว่าถึงเป้า', [[121, 108, 111], [115, 105, 112]], 'unfinished'],
];

describe('scoreScenario (D17)', () => {
  for (const [name, rows, want] of cases) {
    it(`ขาขึ้น: ${name}`, () => expect(scoreScenario(bars(rows), up).outcome).toBe(want));
    it(`ขาลง: ${name}`, () => expect(scoreScenario(mirror(bars(rows)), down).outcome).toBe(want));
  }

  it('ราคาไม่ครบ → incomplete แม้จะเห็นว่าถึงเป้าแล้ว', () => {
    expect(scoreScenario(bars(cases[0]![1]), up, false).outcome).toBe('incomplete');
    expect(scoreScenario([], up).outcome).toBe('incomplete');
  });

  it('บอกเวลาและจำนวนแท่งหลัง trigger', () => {
    const r = scoreScenario(bars(cases[0]![1]), up);
    expect(r).toMatchObject({ triggerTime: T0 + H, triggerClose: 111, endTime: T0 + 2 * H, barsAfter: 1 });
  });

  it('ไม่แอบดูอนาคต: ผลที่จบแล้วไม่เปลี่ยนเมื่อมีแท่งเพิ่ม', () => {
    const rng = createRng(5);
    let p = 105;
    const all = bars(
      Array.from({ length: 300 }, () => {
        const o = p;
        p += (rng() - 0.5) * 6;
        return [Math.max(o, p) + rng(), Math.min(o, p) - rng(), p] as [number, number, number];
      }),
    );
    const final = scoreScenario(all, up);
    expect(['hit', 'failed']).toContain(final.outcome);
    for (let n = 1; n <= all.length; n++) {
      const part = scoreScenario(all.slice(0, n), up);
      const ended = all[n - 1]!.time >= final.endTime!;
      if (ended) expect(part).toMatchObject({ outcome: final.outcome, endTime: final.endTime, triggerTime: final.triggerTime });
      else expect(['not-triggered', 'unfinished']).toContain(part.outcome);
    }
  });
});

/** ราคาเดินสุ่ม แต่ละแท่งมี 20 ก้าวย่อย — ก้าวต่อเนื่อง (ถ้าเป็นขั้นคงที่ เป้าที่ตรงขั้นพอดีจะถูกแตะง่ายกว่าจุดสุ่ม) */
function walk(n: number, seed: number): Candle[] {
  const rng = createRng(seed);
  let p = 1000;
  return Array.from({ length: n }, (_, i) => {
    const open = p;
    let high = p;
    let low = p;
    for (let k = 0; k < 20; k++) {
      p += (rng() - 0.5) * Math.sqrt(3);
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    return { time: T0 + i * H, open, high, low, close: p, volume: 1 };
  });
}

describe('guessHitRate', () => {
  const history = walk(6000, 1);

  it('ราคาเดินสุ่ม: คะแนนจริงต้องใกล้กับการเดา ไม่ดูแม่นเกินจริง', () => {
    const live = walk(60_000, 2);
    const atrs = atr(live, 14);
    let hit = 0;
    let counted = 0;
    let guess = 0;
    for (let i = 60; i + 60 < live.length; i += 60) {
      const c = live[i]!.close;
      const s: WeeklyScenario = { direction: i % 120 ? 'up' : 'down', trigger: c, target: c, invalidation: c };
      const sg = s.direction === 'up' ? 1 : -1;
      Object.assign(s, { trigger: c + 2 * sg, target: c + 10 * sg, invalidation: c - 4 * sg });
      const r = scoreScenario(live.slice(i + 1, i + 61), s);
      if (!['hit', 'failed', 'unfinished'].includes(r.outcome)) continue;
      counted++;
      if (r.outcome === 'hit') hit++;
      guess += guessHitRate(history, s, r, { atr: atrs[i]!, seed: i, draws: 200 })!;
    }
    expect(counted).toBeGreaterThan(500);
    const g = guess / counted;
    expect(Math.abs(hit / counted - g)).toBeLessThan(0.05);
  });

  it('seed เดิมได้ผลเดิม · เป้าใกล้กว่าถูกบ่อยกว่า', () => {
    const at = (target: number) => {
      const s: WeeklyScenario = { direction: 'up', trigger: 1001, target, invalidation: 995 };
      return guessHitRate(history, s, { outcome: 'hit', triggerTime: T0, triggerClose: 1001, endTime: T0, barsAfter: 50 }, { atr: 4, seed: 7 })!;
    };
    expect(at(1005)).toBe(at(1005));
    expect(at(1003)).toBeGreaterThan(at(1015));
  });

  it('คิดไม่ได้ → null (ประวัติสั้น, ยังไม่ trigger, ATR ใช้ไม่ได้)', () => {
    const ok = { outcome: 'hit', triggerTime: T0, triggerClose: 111, endTime: T0, barsAfter: 5 } as const;
    expect(guessHitRate(history.slice(0, 10), up, ok, { atr: 3, seed: 1 })).toBeNull();
    expect(guessHitRate(history, up, { ...ok, outcome: 'not-triggered', triggerClose: null }, { atr: 3, seed: 1 })).toBeNull();
    expect(guessHitRate(history, up, ok, { atr: 0, seed: 1 })).toBeNull();
  });
});

describe('summarizeScores', () => {
  it('นับยังไม่จบเป็นตัวหาร แต่ไม่นับ void / incomplete / not-triggered', () => {
    const s = summarizeScores([
      { outcome: 'hit', guess: 0.4 },
      { outcome: 'failed', guess: 0.2 },
      { outcome: 'unfinished', guess: 0.3 },
      { outcome: 'void', guess: null },
      { outcome: 'incomplete', guess: null },
      { outcome: 'not-triggered', guess: null },
    ]);
    expect(s).toMatchObject({ counted: 3, hits: 1, enough: false });
    expect(s.hitRate).toBeCloseTo(1 / 3);
    expect(s.guessRate).toBeCloseTo(0.3);
  });

  it('ครบ 20 ข้อ = พอสรุป · ไม่มีเลย = null', () => {
    expect(summarizeScores(Array.from({ length: 20 }, () => ({ outcome: 'hit' as const, guess: 0.5 }))).enough).toBe(true);
    expect(summarizeScores([])).toMatchObject({ counted: 0, hitRate: null, guessRate: null, enough: false });
  });
});
