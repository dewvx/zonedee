import { describe, expect, it } from 'vitest';
import {
  LEARN, LESSON_IDS, TIMEFRAME_MS, VARIANTS, allLessonStates, atr, bucketStart, checkAnswer, createRng, detectFVGs, detectStructure, detectSweeps,
  expectancyR, keyLevels, lessonState, makeQuestion, pickDaily, scoreScenario, simulateStreak, streakOdds, trendOf,
  type Candle, type ContractSpec, type LearnQuestion, type LearnRecord, type LessonId, type QuestionInput, type Timeframe,
} from '../src';

const T0 = Date.UTC(2025, 0, 6);
/** ราคาเดินสุ่มมีจังหวะกระโดด — ให้มีทุกแบบของโจทย์ */
function walk(n: number, seed: number, tf: Timeframe = 'H1', price = 1000): Candle[] {
  const rng = createRng(seed);
  let p = price;
  return Array.from({ length: n }, (_, i) => {
    if (rng() < 0.03) p += (rng() - 0.5) * price * 0.05;
    const open = p;
    let high = p;
    let low = p;
    const v = price * 0.001 * (rng() < 0.1 ? 3 : 1);
    for (let k = 0; k < 12; k++) {
      p += (rng() - 0.5) * v * 2;
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    return { time: T0 + i * TIMEFRAME_MS[tf], open, high, low, close: p, volume: 1 };
  });
}
const spec: ContractSpec = { symbol: 'XAUUSD', contractSize: 100, tickSize: 0.01, tickValue: 1, volumeMin: 0.01, volumeStep: 0.01, volumeMax: 50, digits: 2, marginMode: 'quote', unit: 'lot' };

const LESSONS = LESSON_IDS.filter((l): l is Exclude<LessonId, 'streak'> => l !== 'streak');
function input(lesson: LessonId, seed: number, n = 700): QuestionInput {
  const all = walk(n + 60, seed);
  const candles = all.slice(0, n);
  const week = lesson === 'plan' ? { candles: all.slice(n - 40), from: 40, tf: 'H1' as const } : undefined;
  return { symbol: 'XAUUSD', tf: 'H1', digits: 2, candles, spec, spreadPoints: 35, week };
}
function find(lesson: LessonId, variant: string, from = 1): { q: LearnQuestion; inp: QuestionInput; seed: number } {
  for (let seed = from; seed < from + 400; seed++) {
    const inp = input(lesson, seed);
    const q = makeQuestion(lesson, variant, inp, createRng(seed));
    if (q) return { q, inp, seed };
  }
  throw new Error(`หาโจทย์ไม่ได้: ${lesson} ${variant}`);
}

describe('ออกโจทย์', () => {
  for (const lesson of LESSONS)
    for (const variant of new Set(VARIANTS[lesson]))
      it(`${lesson} / ${variant}: ออกได้ ข้อมูลครบ และคำตอบที่ถูกตรวจผ่าน`, () => {
        const { q } = find(lesson, variant);
        expect(q).toMatchObject({ lesson, variant });
        expect(q.prompt && q.explain).toBeTruthy();
        const a = q.answer;
        const right = a.kind === 'choice' || a.kind === 'bar' ? a.correct : a.kind === 'number' ? a.shown : (a.ranges[0]!.top + a.ranges[0]!.bottom) / 2;
        expect(checkAnswer(q, right)).toBe(true);
        if (q.chart) {
          const n = q.chart.candles.length;
          expect(n).toBeGreaterThanOrEqual(24);
          for (const d of [...q.chart.draw, ...q.solution]) {
            const at = d.kind === 'mark' ? [d.index] : [d.from, d.to ?? 0];
            for (const i of at) expect(Number.isInteger(i) && i >= 0 && i < n, `${d.label} ${i}`).toBe(true);
          }
        } else expect(q.facts.length).toBeGreaterThan(1);
        expect(JSON.stringify(q)).not.toMatch(/NaN|undefined|Infinity/);
      });

  it('ไม่แอบดูอนาคต: โจทย์จบที่แท่งสุดท้ายที่ให้มา และซ้ำได้ด้วย seed เดิม', () => {
    for (const lesson of LESSONS) {
      const { q, inp, seed } = find(lesson, VARIANTS[lesson][0]!);
      expect(makeQuestion(lesson, q.variant, inp, createRng(seed))).toEqual(q);
      if (q.chart && lesson !== 'plan') expect(q.chart.candles.at(-1)!.time).toBeLessThanOrEqual(inp.candles.at(-1)!.time);
    }
  });

  it('ราคาละเอียดไม่พอ (หุ้นเก่าปรับแตกพาร์) → ข้าม ไม่ออกโจทย์ที่ตัวเลขปัดจนเท่ากัน', () => {
    for (const lesson of ['candle', 'trend', 'zones', 'structure', 'fvg', 'stock', 'r'] as const)
      for (const v of VARIANTS[lesson]) {
        const { inp, seed } = find(lesson, v);
        const tiny = inp.candles.map((c) => ({ ...c, open: c.open / 5000, high: c.high / 5000, low: c.low / 5000, close: c.close / 5000 }));
        expect(makeQuestion(lesson, v, { ...inp, candles: tiny }, createRng(seed)), `${lesson}/${v}`).toBeNull();
      }
  });

  it('ไม่ถามว่าราคาจะไปทางไหนต่อ', () => {
    for (const lesson of LESSONS) for (const v of VARIANTS[lesson]) expect(find(lesson, v).q.prompt).not.toMatch(/จะขึ้น|จะลง|ทายว่า/);
  });
});

/** หลายข้อต่อแบบ เทียบเฉลยกับ detector ตรงๆ จากแท่งในโจทย์ + แท่งก่อนหน้า */
const many = (lesson: LessonId, variant: string, n = 8) => {
  const out: ReturnType<typeof find>[] = [];
  let from = 1;
  while (out.length < n) {
    const f = find(lesson, variant, from);
    out.push(f);
    from = f.seed + 1;
  }
  return out;
};
const upto = (f: ReturnType<typeof find>) => {
  const end = f.q.chart!.candles.at(-1)!.time;
  return f.inp.candles.filter((c) => c.time <= end);
};

describe('เฉลยตรงกับตัวหาของแอป', () => {
  it('BOS / CHoCH', () => {
    for (const v of VARIANTS.structure)
      for (const f of many('structure', v)) {
        const ev = detectStructure(upto(f));
        const last = ev.at(-1)!;
        expect(`${last.type}-${last.direction === 'bull' ? 'up' : 'down'}`).toBe(v);
        expect(f.q.answer).toMatchObject({ correct: last.type });
        expect(last.breakTime).toBe(f.q.chart!.candles.at(-1)!.time);
        // BOS = ทางเดียวกับครั้งก่อน · CHoCH = คนละทาง
        expect(last.direction === ev.at(-2)!.direction).toBe(last.type === 'BOS');
      }
  });
  it('Sweep / ทะลุ', () => {
    for (const f of many('sweep', 'sweep')) expect(detectSweeps(upto(f)).at(-1)!.time).toBe(f.q.chart!.candles.at(-1)!.time);
    for (const f of many('sweep', 'break')) expect(detectStructure(upto(f)).at(-1)!.breakTime).toBe(f.q.chart!.candles.at(-1)!.time);
  });
  it('FVG', () => {
    for (const v of ['yes', 'no'])
      for (const f of many('fvg', v)) {
        const c = upto(f);
        expect(detectFVGs(c, { fvgMinAtr: 0 }).some((g) => g.confirmIndex === c.length - 1)).toBe(v === 'yes');
      }
  });
  it('แนวรับแนวต้าน: รับทุกแนวของ keyLevels ในจอ และแนวคนละฝั่งไม่ถูกนับ', () => {
    for (const v of ['support', 'resistance'])
      for (const f of many('zones', v)) {
        const lv = keyLevels(f.inp.candles)!;
        const [mine, other] = v === 'support' ? [lv.supports, lv.resistances] : [lv.resistances, lv.supports];
        const shown = f.q.chart!.candles;
        const hi = Math.max(...shown.map((c) => c.high));
        const lo = Math.min(...shown.map((c) => c.low));
        for (const l of mine) if (l.top <= hi && l.bottom >= lo) expect(checkAnswer(f.q, l.price)).toBe(true);
        for (const l of other) expect(checkAnswer(f.q, l.price)).toBe(false);
        expect(checkAnswer(f.q, shown.at(-1)!.close)).toBe(false);
      }
  });
  it('แผนสัปดาห์ใช้กฎ D17', () => {
    for (const v of VARIANTS.plan)
      for (const f of many('plan', v, 4)) {
        const line = (s: string) => f.q.chart!.draw.find((d) => d.label.startsWith(s)) as { price: number };
        const [t, g, x] = [line('เริ่มนับ').price, line('เป้า').price, line('ผิดทาง').price];
        expect(scoreScenario(f.inp.week!.candles.slice(f.inp.week!.from), { direction: g > t ? 'up' : 'down', trigger: t, target: g, invalidation: x }).outcome).toBe(v);
      }
  });
  it('แท่ง H4: คลิกนอก 4 แท่งไม่นับว่าตอบ', () => {
    for (const f of many('timeframe', 'high-2', 4)) {
      const a = f.q.answer as Extract<LearnQuestion['answer'], { kind: 'bar' }>;
      const four = f.q.chart!.candles.slice(a.from, a.to + 1);
      expect(new Set(four.map((c) => bucketStart(c.time, 'H4'))).size).toBe(1);
      expect(four[a.correct - a.from]!.high).toBe(Math.max(...four.map((c) => c.high)));
      expect(checkAnswer(f.q, a.from - 1)).toBeNull();
      expect(checkAnswer(f.q, a.to + 1)).toBeNull();
      expect(checkAnswer(f.q, a.correct === a.from ? a.to : a.from)).toBe(false);
    }
  });
});

describe('เทรนด์แบบยอดและก้น (D18)', () => {
  /** ซิกแซกผ่านจุดที่กำหนด จุดละ 8 แท่ง (ATR ≈ 2) */
  const zig = (pts: number[]): Candle[] => {
    const px: number[] = [];
    for (let i = 1; i < pts.length; i++) for (let k = 0; k < 8; k++) px.push(pts[i - 1]! + ((pts[i]! - pts[i - 1]!) * (k + 1)) / 8);
    return px.map((c, i) => ({ time: T0 + i * 86_400_000, open: px[i - 1] ?? pts[0]!, high: Math.max(c, px[i - 1] ?? c) + 0.4, low: Math.min(c, px[i - 1] ?? c) - 0.4, close: c, volume: 1 }));
  };
  it.each([
    ['ขาขึ้น', [100, 90, 104, 96, 112, 103, 108], 'up'],
    ['ขาลง', [100, 110, 96, 104, 88, 97, 92], 'down'],
    ['แกว่งระดับเดิม', [100, 110, 98, 110, 98, 110, 104], 'side'],
    ['สวนกัน (บีบเข้า)', [100, 115, 90, 110, 96, 103], 'side'],
    ['ยอดสูงขึ้นแต่ก้นเท่าเดิม = กำกวม', [100, 90, 104, 90, 112, 102], null],
  ] as const)('%s', (_n, pts, want) => expect(trendOf(zig([...pts]))!.label).toBe(want));
  it('ยอด/ก้นไม่พอ → null', () => expect(trendOf(zig([100, 110, 100]))).toBeNull());
  it('ข้ามข้อที่ราคาปิดหลุดก้น/ยอดล่าสุดไปแล้ว (เทรนด์เสียรูป)', () => {
    for (const v of VARIANTS.trend)
      for (const f of many('trend', v, 25)) {
        const t = trendOf(f.inp.candles)!;
        const after = (i: number) => f.inp.candles.slice(i + 1).map((c) => c.close);
        const [h, l] = [t.highs[1], t.lows[1]];
        if (v !== 'down') expect(Math.min(...after(l.pivotIndex))).toBeGreaterThanOrEqual(v === 'side' ? Math.min(t.lows[0].price, l.price) : l.price);
        if (v !== 'up') expect(Math.max(...after(h.pivotIndex))).toBeLessThanOrEqual(v === 'side' ? Math.max(t.highs[0].price, h.price) : h.price);
      }
  });
  it('ข้ามข้อที่ภาพทั้งจอสวนกับคำตอบ', () => {
    for (const v of ['up', 'down'])
      for (const f of many('trend', v)) {
        const c = f.q.chart!.candles;
        const move = (c.at(-1)!.close - c[0]!.close) / atr(f.inp.candles, 14).at(-1)!;
        expect(v === 'up' ? move : -move).toBeGreaterThanOrEqual(-LEARN.trendAgainst);
      }
  });
});

describe('โจทย์คำนวณ', () => {
  const num = (q: LearnQuestion) => q.answer as Extract<LearnQuestion['answer'], { kind: 'number' }>;
  const fact = (q: LearnQuestion, label: string) => Number(q.facts.find((f) => f.label === label)!.value.replace(/[^\d.-]/g, ''));

  it('ขนาดไม้: ตอบมากกว่าผิดเสมอ น้อยกว่าได้ถึง 10% และความเสี่ยงไม่เกินที่ตั้งใจ', () => {
    for (const { q } of many('size', 'normal', 12)) {
      const lots = num(q).shown;
      expect(checkAnswer(q, lots)).toBe(true);
      expect(checkAnswer(q, Number((lots + 0.01).toFixed(2)))).toBe(false);
      expect(checkAnswer(q, lots * 0.85)).toBe(false);
      const risk = (fact(q, 'ทุน') * fact(q, 'ยอมเสีย')) / 100;
      expect(lots * (fact(q, 'ระยะ SL') + 35)).toBeLessThanOrEqual(risk + 1e-6);
      expect((lots + 0.01) * (fact(q, 'ระยะ SL') + 35)).toBeGreaterThan(risk);
    }
  });
  it('ทุนน้อยไป: คำตอบคือ 0 และ lot ขั้นต่ำผิด', () => {
    for (const { q } of many('size', 'too-small', 5)) {
      expect(checkAnswer(q, 0)).toBe(true);
      expect(checkAnswer(q, 0.01)).toBe(false);
    }
  });
  it('R คิดจากระยะเข้าถึง SL ไม่รวม spread', () => {
    for (const v of VARIANTS.r)
      for (const { q } of many('r', v, 4)) {
        const [e, s, x] = [fact(q, 'ราคาเข้า'), fact(q, 'SL'), fact(q, 'ปิดไม้ที่')];
        expect(num(q).shown).toBeCloseTo((x - e) / (e - s), 1);
        expect(checkAnswer(q, -num(q).shown)).toBe(false);
      }
  });
  it('ต้นทุนเป็นเงิน', () => {
    for (const { q } of many('cost', 'money', 6)) expect(num(q).shown).toBeCloseTo(fact(q, 'Spread') * fact(q, 'ขนาดไม้') * 1, 2);
  });
  it('หุ้นเปิดข้าม SL เสียมากกว่า 1R เสมอ', () => {
    for (const { q } of many('stock', 'gap', 6)) expect(num(q).shown).toBeLessThan(-1.2);
  });
  it('บท 14: ด่านก่อนหน้าผ่านหมด ด่านที่ถามไม่ผ่านจริง', () => {
    VARIANTS.proof.forEach((v, k) => {
      for (const { q } of many('proof', v, 6)) {
        const pass = [fact(q, 'จำนวนไม้') >= 100, fact(q, 'เฉลี่ยหลังหักต้นทุน') > 0, fact(q, 'ช่วงที่กันไว้ (ไม่เคยใช้ปรับกฎ)') > 0, fact(q, 'ดีกว่าการเข้าสุ่ม') >= 95];
        expect(pass.findIndex((x) => !x)).toBe(v === 'pass' ? -1 : k);
      }
    });
  });
  it('คำตอบที่ไม่ใช่ตัวเลขหรือไม่มีในตัวเลือก → ไม่นับ', () => {
    expect(checkAnswer(find('cost', 'money').q, Number.NaN)).toBeNull();
    expect(checkAnswer(find('cost', 'money').q, '5')).toBeNull();
    expect(checkAnswer(find('trend', 'up').q, 'xxx')).toBeNull();
  });
});

describe('แพ้ติดกัน', () => {
  it('ชนะ 40% ได้ 2R ยังบวก · ชนะ 80% ได้ 0.2R ติดลบ', () => {
    expect(expectancyR(40, 2)).toBeCloseTo(0.2);
    expect(expectancyR(80, 0.2)).toBeCloseTo(-0.04);
  });
  it('แพ้หมด/ชนะหมด และเงินไม่ติดลบ', () => {
    const lose = simulateStreak({ winPct: 0, rr: 2, riskPct: 10, trades: 10, seed: 1 });
    expect(lose).toMatchObject({ longestLoss: 10 });
    expect(lose.final).toBeCloseTo(100 * 0.9 ** 10);
    expect(simulateStreak({ winPct: 100, rr: 1, riskPct: 1, seed: 1 }).maxDrawdownPct).toBe(0);
    expect(simulateStreak({ winPct: 0, rr: 1, riskPct: 100, seed: 1 }).final).toBe(0);
  });
  it('เสี่ยงต่อไม้มากขึ้น โอกาสเงินหายครึ่งสูงขึ้น', () => {
    const at = (riskPct: number) => streakOdds({ winPct: 40, rr: 2, riskPct }).halfLostPct;
    expect(at(1)).toBeLessThan(1);
    expect(at(10)).toBeGreaterThan(at(3));
    expect(streakOdds({ winPct: 40, rr: 2, riskPct: 1 }).typicalLongestLoss).toBeGreaterThanOrEqual(6);
  });
});

describe('ความคืบหน้า', () => {
  const rec = (s: string, lesson: LessonId = 'trend', at = 0): LearnRecord[] =>
    [...s].map((c, i) => ({ lesson, at: at + i, correct: c === '?' ? null : c === '1', detail: '' }));
  it.each([
    ['', 'new'],
    ['111111111', 'learning'],
    ['0011111111', 'ready'],
    ['0001111111', 'learning'],
    ['11111111??', 'learning'],
    ['1111111111000', 'review'],
    ['000000011111111', 'ready'],
  ])('%s → %s', (s, want) => expect(lessonState('trend', rec(s)).state).toBe(want));
  it('บท 8 พร้อมเมื่อลองค่าต่างกัน 3 แบบ', () => {
    const r = (d: string): LearnRecord => ({ lesson: 'streak', at: 1, correct: true, detail: d });
    expect(lessonState('streak', [r('a'), r('a'), r('a')]).state).toBe('learning');
    expect(lessonState('streak', [r('a'), r('b'), r('c')]).state).toBe('ready');
  });
  it('ฝึกวันนี้: 5 ข้อจากบทที่เคยเริ่ม เน้นบทที่ผิดบ่อย ไม่มีบท 8', () => {
    const h = [...rec('1111111111', 'candle'), ...rec('0000000000', 'trend'), { lesson: 'streak' as const, at: 1, correct: true, detail: 'a' }];
    const count: Record<string, number> = {};
    for (let s = 0; s < 200; s++) {
      const d = pickDaily(allLessonStates(h), 100, createRng(s));
      expect(d).toHaveLength(5);
      for (const l of d) count[l] = (count[l] ?? 0) + 1;
    }
    expect(Object.keys(count).sort()).toEqual(['candle', 'trend']);
    expect(count.trend!).toBeGreaterThan(count.candle!);
    expect(pickDaily(allLessonStates([]), 0, createRng(1))).toEqual(Array(5).fill('candle'));
  });
});
