import { describe, expect, it } from 'vitest';
import { generateSampleCandles } from '../src/sample-data';
import { getStrategy, STRATEGIES, type ParamValue } from '../src/strategies';
import {
  cartesianProduct,
  formatCombinationLabel,
  getDefaultTuningGrid,
  normalizeGrid,
  pickCombinations,
  runGridSearch,
  splitCombination,
} from '../src/backtest/grid-search';

describe('Grid Search Optimization (จูนพารามิเตอร์อัตโนมัติ)', () => {
  it('cartesianProduct คำนวณผลคูณคาร์ทีเซียนของทุกตัวแปรได้อย่างแม่นยำ', () => {
    const empty = cartesianProduct([]);
    expect(empty).toEqual([{}]);

    const single = cartesianProduct([['a', [1, 2, 3]]]);
    expect(single).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);

    const multi = cartesianProduct<any>([
      ['swingLength', [2, 3]],
      ['breakBy', ['close', 'wick']],
    ]);
    expect(multi).toHaveLength(4);
    expect(multi).toEqual([
      { swingLength: 2, breakBy: 'close' },
      { swingLength: 2, breakBy: 'wick' },
      { swingLength: 3, breakBy: 'close' },
      { swingLength: 3, breakBy: 'wick' },
    ]);
  });

  it('splitCombination แยกค่าระหว่าง DetectorConfig และ Strategy Params ถูกต้อง', () => {
    const { cfg, params } = splitCombination({
      swingLength: 3,
      breakBy: 'close',
      rr: 2.5,
      entryMode: 'limit',
    });
    expect(cfg).toEqual({ swingLength: 3, breakBy: 'close' });
    expect(params).toEqual({ rr: 2.5, entryMode: 'limit' });
  });

  it('formatCombinationLabel สร้างข้อความสรุปตัวแปรอย่างกระชับ', () => {
    const label = formatCombinationLabel({ swingLength: 3, breakBy: 'close', rr: 2 });
    expect(label).toBe('swingLength=3, breakBy=close, rr=2');
  });

  it('getDefaultTuningGrid สร้างตารางตัวแปรที่ครอบคลุมของแต่ละท่า', () => {
    const emaStrat = getStrategy('ema-cross')!;
    const gridEma = getDefaultTuningGrid(emaStrat);
    expect(gridEma['swingLength']).toBeDefined();
    expect(gridEma['breakBy']).toBeDefined();
    expect(gridEma['rr']).toBeDefined();

    const skStrat = getStrategy('sk-fibo')!;
    const gridSk = getDefaultTuningGrid(skStrat);
    expect(gridSk['entryLevel']).toBeDefined();
  });

  it('runGridSearch รันทุก combination บนข้อมูลจำลอง เรียงลำดับ และหา combination ที่ดีที่สุด', () => {
    const candles = generateSampleCandles({ count: 4000, timeframe: 'M5', startPrice: 2650, seed: 12 });
    const strat = getStrategy('ema-cross')!;

    const grid = {
      swingLength: [2, 3],
      rr: [1.5, 2.0],
    };

    const result = runGridSearch(candles, strat, grid, {
      tf: 'M5',
      topBaselineRuns: 30,
      maxCombinations: 10,
    });

    expect(result.strategyId).toBe('ema-cross');
    expect(result.totalCombinations).toBe(4);
    expect(result.testedCombinations).toBe(4);
    expect(result.rows).toHaveLength(4);

    // ตรวจสอบว่า rows ถูกเรียงตาม score จากมากไปน้อย
    for (let i = 1; i < result.rows.length; i++) {
      expect(result.rows[i - 1]!.score).toBeGreaterThanOrEqual(result.rows[i]!.score);
    }

    // มีแถวที่ระบุเป็นตัวที่ดีที่สุด (ถ้ามีเทรด)
    if (result.best) {
      expect(result.best.isBest).toBe(true);
      expect(result.best.tradesCount).toBeGreaterThan(0);
    }
  });

  it('จำกัดจำนวน combination สูงสุดด้วย maxCombinations', () => {
    const candles = generateSampleCandles({ count: 500, timeframe: 'M15', startPrice: 100, seed: 7 });
    const strat = getStrategy('crt')!;

    const grid = {
      swingLength: [2, 3, 5],
      breakBy: ['close', 'wick'],
      minRR: [1, 1.5, 2.0],
      entryMode: ['limit', 'market'],
    }; // 3 * 2 * 3 * 2 = 36 combinations

    const result = runGridSearch(candles, strat, grid, {
      tf: 'M15',
      maxCombinations: 5,
      topBaselineRuns: 0,
    });

    expect(result.totalCombinations).toBe(36);
    expect(result.testedCombinations).toBe(5);
    expect(result.rows).toHaveLength(5);
  });
});

describe('ชุดค่าเริ่มต้น', () => {
  const candles = generateSampleCandles({ count: 12_000, timeframe: 'M15', startPrice: 2650, seed: 5 });

  it.each(STRATEGIES.map((s) => s.id))('%s: ใช้ได้ทุกค่า ไม่เกิน 150 ชุด และทุกค่าเปลี่ยนสัญญาณจริง', (id) => {
    const strat = getStrategy(id)!;
    const grid = getDefaultTuningGrid(strat);
    expect(grid.swingLength).toEqual([2, 3, 5]);
    expect(grid.breakBy).toEqual(['close', 'wick']);
    expect(normalizeGrid(strat, grid)).toEqual(grid);
    expect(cartesianProduct(Object.entries(grid)).length).toBeLessThanOrEqual(150);

    const signals = (comb: Record<string, ParamValue>) => {
      const { cfg, params } = splitCombination(comb);
      return JSON.stringify(strat.generate({ candles, tf: 'M15', cfg, params }));
    };
    const base = Object.fromEntries(Object.entries(grid).map(([k, v]) => [k, v[0]!]));
    for (const [key, values] of Object.entries(grid)) {
      const seen = new Set(values.map((v) => signals({ ...base, [key]: v })));
      expect(seen.size, `${id} ${key} มี ${values.length} ค่า แต่ให้ผลต่างกันแค่ ${seen.size} แบบ`).toBe(values.length);
    }
  });

  it('ชื่อท่าเป็นข้อความได้ชุดเดียวกับส่ง StrategyDef และชื่อที่ไม่มีจริง → throw', () => {
    for (const s of STRATEGIES) expect(getDefaultTuningGrid(s.id)).toEqual(getDefaultTuningGrid(s));
    expect(() => getDefaultTuningGrid('liquidity-sweep')).toThrow(/liquidity-sweep/);
  });
});

describe('normalizeGrid', () => {
  const norm = (id: string, grid: Record<string, ParamValue[]>) => normalizeGrid(getStrategy(id)!, grid);

  it('แปลงชนิดให้ตรงกับที่ท่ารับ (หน้าเว็บและ CLI ส่งเป็นข้อความ)', () => {
    expect(norm('sk-fibo', { entryLevel: [0.618, '0.5'], tpExt: ['1.809'] })).toEqual({ entryLevel: ['0.618', '0.5'], tpExt: [1.809] });
    expect(norm('ema-cross', { requireConfirm: ['true', false], swingLength: ['2', 3], breakBy: ['wick'] })).toEqual({
      requireConfirm: [true, false],
      swingLength: [2, 3],
      breakBy: ['wick'],
    });
  });

  it('ค่าซ้ำเหลือตัวเดียว', () => {
    expect(norm('ema-cross', { rr: [2, '2', '2.0', 3] })).toEqual({ rr: [2, 3] });
  });

  it.each([
    ['ema-cross', 'fast', 9],
    ['amd', 'entryMode', 'fvg'],
    ['sk-fibo', 'rr', 2],
    ['sk-fibo', 'entryLevel', 0.6],
    ['ema-cross', 'rr', 99],
    ['ema-cross', 'rr', 'สอง'],
    ['ema-cross', 'rr', ''],
    ['ema-cross', 'requireConfirm', 'ใช่'],
    ['ema-cross', 'swingLength', 0],
    ['ema-cross', 'swingLength', 2.5],
    ['ema-cross', 'breakBy', 'body'],
    ['ema-cross', 'touchBy', 'wick'],
  ])('%s %s=%s → throw บอกชื่อค่า', (id, key, value) => {
    expect(() => norm(id, { [key]: [value] })).toThrow(new RegExp(key));
  });

  it('ไม่ได้ใส่ค่าเลย → throw บอกชื่อ ไม่รันค่าเดิมเงียบๆ', () => {
    expect(() => norm('ema-cross', { rr: [] })).toThrow(/rr/);
  });

  it('runGridSearch ตรวจเองเสมอ', () => {
    const candles = generateSampleCandles({ count: 500, timeframe: 'M15', startPrice: 100, seed: 7 });
    expect(() => runGridSearch(candles, getStrategy('ema-cross')!, { fast: [9] }, { tf: 'M15' })).toThrow(/fast/);
  });
});

describe('pickCombinations', () => {
  it('432 ชุด จำกัด 150 → ครบทุก swingLength และ rr ไม่ซ้ำ', () => {
    const all = cartesianProduct<ParamValue>([
      ['swingLength', [2, 3, 5]],
      ['breakBy', ['close', 'wick']],
      ['rr', [1.5, 2, 2.5, 3]],
      ['entryMode', ['limit', 'market']],
      ['slBufferAtr', [0.05, 0.1, 0.2]],
      ['minRR', [1, 1.5, 2]],
    ]);
    expect(all).toHaveLength(432);
    const picked = pickCombinations(all, 150);
    expect(new Set(picked).size).toBe(150);
    expect(new Set(picked.map((c) => c.swingLength))).toEqual(new Set([2, 3, 5]));
    expect(new Set(picked.map((c) => c.rr))).toEqual(new Set([1.5, 2, 2.5, 3]));
  });

  it('ไม่เกินจำนวนที่จำกัด → ได้ครบตามลำดับเดิม', () => {
    const all = cartesianProduct<ParamValue>([['rr', [1, 2, 3]]]);
    expect(pickCombinations(all, 3)).toEqual(all);
    expect(pickCombinations(all, 10)).toEqual(all);
  });

  it('ทุกค่าของทุกตัวแปรได้ลองอย่างน้อยหนึ่งครั้ง ไม่ว่าตารางรูปไหน และเลือกซ้ำได้ชุดเดิม', () => {
    const lost: string[] = [];
    let shapes = 0;
    for (const a of [1, 3, 5]) for (const b of [1, 2, 4]) for (const c of [2, 3, 5]) for (const d of [3, 5, 6]) for (const e of [3, 4, 6]) {
      const sizes = { a, b, c, d, e };
      const all = cartesianProduct<ParamValue>(Object.entries(sizes).map(([k, n]) => [k, Array.from({ length: n }, (_, i) => i)]));
      if (all.length <= 150) continue;
      shapes++;
      const picked = pickCombinations(all, 150);
      expect(new Set(picked).size).toBe(150);
      expect(pickCombinations(all, 150)).toEqual(picked);
      for (const [k, n] of Object.entries(sizes)) if (new Set(picked.map((x) => x[k])).size !== n) lost.push(`${[a, b, c, d, e].join('x')} ${k}`);
    }
    expect(shapes).toBeGreaterThan(50);
    expect(lost).toEqual([]);
  });
});
