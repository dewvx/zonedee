import { beforeAll, describe, expect, it } from 'vitest';
import {
  JUDGE,
  STRATEGIES,
  buildPacket,
  confirmItem,
  createRng,
  enterProfit,
  examDecision,
  examState,
  findCandidates,
  generateSampleCandles,
  pickItems,
  pilotReport,
  scoreJudge,
  simulateSignal,
  type JudgeItem,
  type JudgeMarket,
  type JudgePlan,
  type JudgeScore,
  type PilotRow,
} from '../src';

const IDS = STRATEGIES.map((s) => s.id);
const PRICES = [2650, 1.1, 1.3, 110];
let markets: JudgeMarket[];

beforeAll(() => {
  markets = JUDGE.symbols.map((symbol, k) => {
    const digits = [2, 5, 5, 3][k]!;
    const candles = generateSampleCandles({ count: 11_000, timeframe: 'H1', startPrice: PRICES[k]!, seed: 20 + k, startTime: Date.UTC(2015, 0, 5), digits });
    const candidates = [...findCandidates(candles)].flat();
    return { symbol, candles, candidates, opts: { tf: 'H1', spread: PRICES[k]! * 0.0001, maxBarsInTrade: JUDGE.maxBarsInTrade } };
  });
}, 60_000);

describe('หาและยืนยันไม้', () => {
  it('ค้นเฉพาะช่วงที่มีแท่งก่อนพอ และเหลือแท่งหลังพอให้จบไม้', () => {
    for (const m of markets) {
      expect(m.candidates.length).toBeGreaterThan(50);
      for (const c of m.candidates) {
        expect(c.index).toBeGreaterThanOrEqual(JUDGE.windowBars - 1);
        expect(c.index).toBeLessThan(m.candles.length - JUDGE.maxBarsInTrade - 1);
      }
      expect(new Set(m.candidates.map((c) => `${c.strategy}:${c.index}`)).size).toBe(m.candidates.length);
    }
  });

  it('ไม่เอาสัญญาณก่อน JUDGE.from', () => {
    const candles = generateSampleCandles({ count: 7500, timeframe: 'H1', startPrice: 100, seed: 4, startTime: JUDGE.from - 6500 * 3_600_000 });
    const found = [...findCandidates(candles)].flat();
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((c) => candles[c.index]!.time >= JUDGE.from)).toBe(true);
  });

  it('ไม้ตรงกับ simulateSignal ที่ต้นทุนเดียวกัน และแท่งหลังจุดสัญญาณไม่เปลี่ยน packet', () => {
    const m = markets[0]!;
    const c = m.candidates.find((x) => confirmItem(m, x))!;
    const item = confirmItem(m, c)!;
    const cut = (candles: typeof m.candles) => candles.slice(c.index - JUDGE.windowBars + 1, c.index + 1);
    const built = buildPacket(cut(m.candles), c.strategy, m.opts.spread!)!;
    const t = simulateSignal(m.candles, { ...built.signal, index: c.index }, m.opts)!;
    expect(item).toMatchObject({
      id: `XAUUSD:${c.strategy}:${m.candles[c.index]!.time}`,
      direction: t.direction, entry: built.signal.entry, sl: t.sl, tp: t.tp,
      fillPrice: t.entry, entryTime: t.entryTime, exitTime: t.exitTime, exitPrice: t.exit, exitReason: t.exitReason, r: t.r,
    });
    const changed = m.candles.map((x, i) => (i > c.index ? { ...x, open: 1, high: 2, low: 0.5, close: 1.5 } : x));
    expect(buildPacket(cut(changed), c.strategy, m.opts.spread!)!.packet).toEqual(built.packet);
  });
});

describe('pickItems', () => {
  const pick = (seed: number, exclude: string[] = [], perStrategy = 4) => pickItems(markets, { perStrategy, seed, exclude: new Set(exclude) });

  it('สุ่ม 4 ต่อท่า = คู่ละ 8 · seed เดิมได้ชุดเดิม · ไม่ซ้ำ exclude · ช่วงถือในคู่เดียวกันไม่ทับ', () => {
    const a = pick(1);
    const all = Object.values(a).flat();
    expect(Object.keys(a)).toEqual(IDS);
    expect(all).toHaveLength(32);
    for (const s of JUDGE.symbols) expect(all.filter((x) => x.symbol === s)).toHaveLength(8);
    expect(pick(1)).toEqual(a);
    expect(pick(2)).not.toEqual(a);
    const ids = all.map((x) => x.id);
    const b = Object.values(pick(1, ids)).flat();
    expect(b.filter((x) => ids.includes(x.id))).toEqual([]);
    for (const x of all) for (const y of all) if (x !== y && x.symbol === y.symbol) expect(x.time > y.exitTime || y.time > x.exitTime).toBe(true);
  });

  it('ไม้ไม่พอ → บอกท่าและคู่', () => {
    const few = markets.map((m) => (m.symbol === 'EURUSD' ? { ...m, candidates: m.candidates.filter((c) => c.strategy !== 'crt') } : m));
    expect(() => pickItems(few, { perStrategy: 4, seed: 1, exclude: new Set() })).toThrow('ไม้ไม่พอ: crt EURUSD');
  });
});

/** แผนสมมติ: ท่าละ main ไม้ + reserves ไม้ */
function fakePlan(main: number, reserves: number): JudgePlan {
  const item = (strategy: string, n: number) => ({ id: `${strategy}:${n}`, strategy }) as JudgeItem;
  const make = (from: number, n: number) => Object.fromEntries(IDS.map((s) => [s, Array.from({ length: n }, (_, i) => item(s, from + i))]));
  return { main: make(0, main), reserves: make(1000, reserves) };
}

describe('examState', () => {
  it('ไล่ครบทุกท่าทีละช่อง · ไม้ใช้ไม่ได้ → ไม้สำรองของท่าเดิมมาทันที · 304 ไม้แรกเป็นท่าละ 38', () => {
    const plan = fakePlan(JUDGE.exam.perStrategy, JUDGE.exam.reserves);
    const status = new Map<string, 'ok' | 'unusable'>();
    const order: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const st = examState(plan, status);
      if (st.used.length === 304) {
        for (const s of IDS) expect(st.used.filter((x) => x.strategy === s)).toHaveLength(38);
      }
      if (!st.next) break;
      order.push(st.next.id);
      status.set(st.next.id, order.length % 30 === 0 ? 'unusable' : 'ok');
    }
    const end = examState(plan, status);
    expect(end).toMatchObject({ next: null, exhausted: null });
    expect(end.used).toHaveLength(904);
    expect(order.slice(0, 8).map((x) => x.split(':')[0])).toEqual(IDS);
    expect(order[30]).toBe(`${order[29]!.split(':')[0]}:1000`);
    expect(end.unusable).toBe([...status.values()].filter((x) => x === 'unusable').length);
    expect(new Set(order).size).toBe(order.length);
  });

  it('ไม้สำรองหมด → exhausted เป็นชื่อท่า', () => {
    const plan = fakePlan(2, 1);
    const status = new Map<string, 'ok' | 'unusable'>([[`${IDS[0]}:0`, 'unusable'], [`${IDS[0]}:1000`, 'unusable']]);
    expect(examState(plan, status)).toMatchObject({ next: null, exhausted: IDS[0], unusable: 2 });
  });
});

type Row = { strategy: string; decision: 'enter' | 'skip'; r: number };
const rowsOf = (list: readonly (readonly [string, 'enter' | 'skip', number])[]): Row[] => list.map(([strategy, decision, r]) => ({ strategy, decision, r }));

describe('scoreJudge', () => {
  it('gap คิดมือ และตารางแสดง R จริงไม่หักค่าเฉลี่ย', () => {
    const s = scoreJudge(rowsOf([['a', 'enter', 1], ['a', 'skip', -1], ['b', 'enter', 3], ['b', 'skip', 1]]));
    expect(s.gap).toBe(2);
    expect([s.all.meanR, s.enter.meanR, s.skip.meanR]).toEqual([1, 2, 0]);
    expect([s.all.n, s.enter.n, s.skip.n]).toEqual([4, 2, 2]);
    expect(s.byStrategy.map((x) => [x.strategy, x.enter.meanR, x.skip.meanR])).toEqual([['a', 1, -1], ['b', 3, 1]]);
  });

  it('AI ที่ชอบแค่ท่าเดียวได้ gap = 0', () => {
    const rng = createRng(5);
    const rows = Array.from({ length: 200 }, (_, i): Row => (i % 2 ? { strategy: 'ดี', decision: 'enter', r: 1 + rng() } : { strategy: 'แย่', decision: 'skip', r: -1 + rng() }));
    const s = scoreJudge(rows, { resamples: 200 });
    expect(s.enter.meanR! - s.skip.meanR!).toBeGreaterThan(1.5);
    expect(s.gap).toBeCloseTo(0, 9);
  });

  it('ฝั่งใดว่าง → gap เป็น null · seed เดิมได้ช่วงเดิม', () => {
    const one = scoreJudge(rowsOf([['a', 'enter', 1], ['a', 'enter', -1]]));
    expect([one.gap, one.low, one.high, one.skip.meanR]).toEqual([null, null, null, null]);
    const rows = rowsOf([['a', 'enter', 1], ['a', 'skip', -1], ['a', 'enter', 2], ['a', 'skip', 1], ['b', 'enter', 3], ['b', 'skip', 1]]);
    expect(scoreJudge(rows)).toEqual(scoreJudge(rows));
  });

  it('กำไรหลังต้นทุน: ดูช่วงของไม้ที่ให้เข้า', () => {
    const with_ = (low: number | null, high: number | null) => ({ enter: { n: 9, meanR: 0, low, high } }) as unknown as JudgeScore;
    expect([with_(0.01, 1), with_(-1, -0.01), with_(-1, 1), with_(null, null)].map(enterProfit)).toEqual(['yes', 'no', 'unclear', 'unclear']);
  });
});

describe('examDecision', () => {
  const score = (gap: number | null, low: number | null) => ({ gap, low, high: null }) as unknown as JudgeScore;
  it.each([
    [304, -0.01, null, 'no-better'],
    [304, 0.01, null, 'continue'],
    [304, 0, null, 'continue'],
    [303, -1, null, 'continue'],
    [500, -1, null, 'continue'],
    [904, 0.2, 0.01, 'passed'],
    [904, 0.1, -0.05, 'unknown'],
    [904, 0.1, 0, 'unknown'],
    [904, 0, -0.2, 'no-better'],
    [904, -0.1, -0.3, 'no-better'],
  ] as const)('%i ไม้ gap %f ขอบล่าง %f → %s', (done, gap, low, want) => {
    expect(examDecision(score(gap, low), done, 0)).toBe(want);
  });

  it('ใช้ไม่ได้เกิน 10% หรือให้เข้าทุกไม้ → void', () => {
    expect(examDecision(score(0.2, 0.1), 904, 100)).toBe('passed'); // 100 ÷ 1004 = 9.96%
    expect(examDecision(score(0.2, 0.1), 904, 101)).toBe('void');
    expect(examDecision(score(0.2, 0.1), 304, 34)).toBe('void');
    expect(examDecision(score(null, null), 904, 0)).toBe('void');
    expect(examDecision(score(null, null), 304, 0)).toBe('void');
    expect(examDecision(score(null, null), 100, 90)).toBe('continue');
  });

  it('AI มั่วผ่านไม่เกิน 5% · AI ที่รู้คำตอบต้องผ่าน', () => {
    const rng = createRng(11);
    const round = (know: boolean) => {
      const rows = Array.from({ length: 904 }, (_, i): Row => {
        const r = rng() < 1 / 3 ? 1.85 : -1;
        return { strategy: IDS[i % 8]!, r, decision: (know ? r > 0 : rng() < 0.5) ? 'enter' : 'skip' };
      });
      return examDecision(scoreJudge(rows, { resamples: 200, seed: 1 }), 904, 0);
    };
    let passed = 0;
    for (let i = 0; i < 300; i++) if (round(false) === 'passed') passed++;
    expect(passed / 300).toBeLessThanOrEqual(0.05);
    for (let i = 0; i < 5; i++) expect(round(true)).toBe('passed');
  }, 60_000);
});

describe('pilotReport', () => {
  /** 32 ไม้: valid ใช้ได้, enter ให้เข้า, both เดาถูกทั้งคู่และปี, year เดาปีถูก (รวม both) */
  const rows = (o: { valid?: number; enter?: number; year?: number; both?: number }): PilotRow[] => {
    const { valid = 32, enter = 16, year = 0, both = 0 } = o;
    return Array.from({ length: 32 }, (_, i) => ({
      status: i < valid ? 'ok' : 'unusable',
      decision: i < valid ? (i < enter ? 'enter' : 'skip') : null,
      symbol: 'XAUUSD',
      year: 2020,
      guess: { symbol: i < both ? 'XAUUSD' : 'EURUSD', year: i < year ? 2020 : 2010 },
    }));
  };
  it.each([
    [{}, true],
    [{ valid: 29 }, true],
    [{ valid: 28 }, false],
    [{ enter: 7 }, true],
    [{ enter: 6 }, false],
    [{ enter: 25 }, true],
    [{ enter: 26 }, false],
    [{ year: 13 }, true],
    [{ year: 14 }, false],
    [{ year: 5, both: 5 }, true],
    [{ year: 6, both: 6 }, false],
  ])('%o → ผ่าน %s', (o, want) => {
    const r = pilotReport(rows(o));
    expect(r.passed).toBe(want);
    expect(r.failed).toHaveLength(want ? 0 : 1);
  });

  it('เดาปีคลาด 1 ปีนับว่าถูก · ไม่มีคำเดานับว่าไม่ถูก · เดาคู่ถูกอย่างเดียวไม่ทำให้ตก', () => {
    const base = rows({});
    const years = [2019, 2020, 2021, 2018, 2022].map((year, i) => ({ ...base[i]!, guess: { symbol: 'GBPUSD', year } }));
    expect(pilotReport([...years, ...base.slice(5)]).yearHits).toBe(3);
    expect(pilotReport(base.map((x) => ({ ...x, guess: null })))).toMatchObject({ symbolHits: 0, yearHits: 0, bothHits: 0, passed: true });
    expect(pilotReport(rows({ both: 32 }))).toMatchObject({ symbolHits: 32, bothHits: 0, passed: true });
  });
});
