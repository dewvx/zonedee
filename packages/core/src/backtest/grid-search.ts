import type { Candle, Timeframe } from '../types';
import { DEFAULTS, type DetectorConfig } from '../config';
import { createRng } from '../random';
import { STRATEGIES, getStrategy } from '../strategies';
import type { ParamSpec, ParamValue, StrategyDef } from '../strategies/types';
import type { BaselineResult, Stats } from './types';
import { RUN_DEFAULTS, runBacktest, type RunOptions } from './run';

/** ค่าของ detector ที่จูนได้กับทุกท่า (ท่าเองมีค่าของตัวเองใน `params`) */
export const DETECTOR_PARAMS: readonly ParamSpec[] = [
  { key: 'swingLength', label: 'swing (จำนวนแท่งซ้าย/ขวา)', type: 'number', default: DEFAULTS.swingLength, min: 1, max: 20, step: 1 },
  {
    key: 'breakBy',
    label: 'ทะลุด้วย',
    type: 'select',
    default: DEFAULTS.breakBy,
    options: [
      { value: 'close', label: 'ราคาปิด' },
      { value: 'wick', label: 'ไส้' },
    ],
  },
  { key: 'atrPeriod', label: 'จำนวนแท่งของ ATR', type: 'number', default: DEFAULTS.atrPeriod, min: 2, max: 200, step: 1 },
];
export const DETECTOR_CONFIG_KEYS = new Set(DETECTOR_PARAMS.map((p) => p.key));

/** จำนวนชุดค่าสูงสุดต่อการจูนหนึ่งครั้ง */
export const MAX_COMBINATIONS = 150;

export type TuningGrid = Record<string, ParamValue[]>;

export interface GridSearchRow {
  index: number;
  rank?: number;
  label: string;
  combination: Record<string, ParamValue>;
  cfg: Partial<DetectorConfig>;
  params: Record<string, ParamValue>;
  signalsCount: number;
  tradesCount: number;
  winRate: number;
  expectancyR: number;
  totalR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  stats: Stats;
  inSample: Stats;
  outOfSample: Stats;
  baseline: BaselineResult | null;
  score: number;
  isBest?: boolean;
  isSignificant?: boolean;
}

export interface GridSearchOptions extends RunOptions {
  /** จำกัดจำนวน combination สูงสุดกันเครื่องค้าง (ค่าเริ่มต้น MAX_COMBINATIONS) เกินแล้วเลือกกระจายทั้งช่วง */
  maxCombinations?: number;
  /** จำนวนรอบสุ่มเทียบสำหรับ candidate ชั้นนำ (ค่าเริ่มต้น 100) */
  topBaselineRuns?: number;
  /** จำนวนไม้ขั้นต่ำถึงจะนับว่ามีนัยสำคัญ (ค่าเริ่มต้น 25) */
  minSignificantTrades?: number;
}

export interface GridSearchResult {
  strategyId: string;
  strategyName: string;
  totalCombinations: number;
  testedCombinations: number;
  best: GridSearchRow | null;
  rows: GridSearchRow[];
}

/** คำนวณ Cartesian Product ของตัวเลือกทั้งหมด */
export function cartesianProduct<T = any>(entries: [string, T[]][]): Record<string, T>[] {
  if (entries.length === 0) return [{}];
  const [first, ...rest] = entries;
  const [key, values] = first!;
  const restCombs = cartesianProduct(rest);
  const result: Record<string, T>[] = [];
  for (const v of values) {
    for (const r of restCombs) {
      result.push({ [key]: v, ...r });
    }
  }
  return result;
}

/** แยก combination ออกเป็น cfg ของ detector และ params ของกลยุทธ์ */
export function splitCombination(comb: Record<string, ParamValue>): {
  cfg: Partial<DetectorConfig>;
  params: Record<string, ParamValue>;
} {
  const cfg: Partial<DetectorConfig> = {};
  const params: Record<string, ParamValue> = {};
  for (const [k, v] of Object.entries(comb)) {
    if (DETECTOR_CONFIG_KEYS.has(k)) {
      (cfg as Record<string, ParamValue>)[k] = v;
    } else {
      params[k] = v;
    }
  }
  return { cfg, params };
}

/** สร้างข้อความสั้นอธิบายตัวแปร เช่น "swingLength=3, breakBy=close, rr=2" */
export function formatCombinationLabel(comb: Record<string, ParamValue>): string {
  return Object.entries(comb)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
}

/** คะแนนความน่าสนใจของ combination (อิง Expectancy, OOS, Drawdown) */
export function computeRowScore(stats: Stats, oos: Stats, baseline: BaselineResult | null): number {
  if (stats.trades < 5) return -Infinity;
  let score = stats.expectancyR;

  // ผลตอบแทนช่วง Out-of-sample (ป้องกัน overfitting)
  if (oos.trades >= 5) {
    if (oos.expectancyR > 0) {
      score += 0.25 * oos.expectancyR;
    } else {
      score -= 0.6 * Math.abs(oos.expectancyR);
    }
  }

  // ปัจจัยความเสี่ยง Drawdown
  if (stats.maxDrawdownR > 0) {
    const rToDd = stats.totalR / Math.max(1, stats.maxDrawdownR);
    score += Math.min(0.2, 0.05 * rToDd);
  }

  // สถิติชนะการสุ่ม (Random Baseline)
  if (baseline && baseline.percentile >= 95) {
    score += 0.15;
  }

  return score;
}

/**
 * ค่าที่ลองจูนเป็นค่าเริ่มต้นของแต่ละท่า — ทุกค่าต้องเปลี่ยนผลจริง และทุกชุดรวมไม่เกิน MAX_COMBINATIONS (มีเทสต์คุม)
 * ท่าที่ตั้งเป้าเป็น R คงที่ไม่ใส่ minRR เพราะเป้าสูงกว่าขั้นต่ำอยู่แล้ว
 */
const DEFAULT_GRIDS: Record<string, TuningGrid> = {
  'ema-cross': { emaFast: [9, 13], emaSlow: [21, 34, 55], rr: [1.5, 2, 3] },
  'sk-fibo': { entryLevel: ['0.5', '0.618', '0.786'], tpExt: [1.618, 1.809, 2] },
  amd: { entryMode: ['limit', 'market'], tpMode: ['opposite_range', 'rr'], minRR: [1.5, 2] },
  'fvg-sweep': { rr: [1.5, 2, 3], slBufferAtr: [0.05, 0.1, 0.2] },
  'ob-mss': { rr: [1.5, 2, 3], slBufferAtr: [0.05, 0.1, 0.2] },
  'rbs-sbr': { rr: [1.5, 2, 3], entryMode: ['limit', 'market'], slBufferAtr: [0.1, 0.2] },
  'bo-3tf': { entryMode: ['limit', 'market'], slBufferAtr: [0.05, 0.1, 0.2], minRR: [1, 1.5, 2] },
  crt: { entryMode: ['limit', 'market'], slBufferAtr: [0.05, 0.1, 0.2], minRR: [1, 1.5, 2] },
};

/** ชุดค่าเริ่มต้นสำหรับจูนท่า (ส่งเป็น id หรือ StrategyDef ก็ได้ชุดเดียวกัน) */
export function getDefaultTuningGrid(strategyOrId: StrategyDef | string): TuningGrid {
  const strategy = typeof strategyOrId === 'string' ? getStrategy(strategyOrId) : strategyOrId;
  if (!strategy) throw new Error(`ไม่รู้จักท่า: ${String(strategyOrId)} (มี: ${STRATEGIES.map((s) => s.id).join(', ')})`);
  return { swingLength: [2, 3, 5], breakBy: ['close', 'wick'], ...DEFAULT_GRIDS[strategy.id] };
}

function normalizeValue(spec: ParamSpec, raw: ParamValue): ParamValue {
  const bad = (why: string) => new Error(`${spec.key} = "${String(raw)}" ใช้ไม่ได้ ${why}`);
  if (spec.type === 'select') {
    const v = String(raw);
    if (!spec.options?.some((o) => o.value === v)) throw bad(`(เลือกได้: ${spec.options?.map((o) => o.value).join(', ')})`);
    return v;
  }
  if (spec.type === 'boolean') {
    if (raw === true || raw === 'true') return true;
    if (raw === false || raw === 'false') return false;
    throw bad('(เลือกได้: true, false)');
  }
  const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad('ต้องเป็นตัวเลข');
  if (spec.step === 1 && !Number.isInteger(v)) throw bad('ต้องเป็นจำนวนเต็ม');
  const [min, max] = [spec.min ?? -Infinity, spec.max ?? Infinity];
  if (v < min || v > max) throw bad(`(ใส่ได้ ${min} ถึง ${max})`);
  return v;
}

/**
 * แปลงชนิดของค่าให้ตรงกับที่ท่ารับ (หน้าเว็บและ CLI ส่งเป็นข้อความได้) และตัดค่าซ้ำ
 * throw พร้อมชื่อค่า เมื่อท่าไม่มีค่านั้น ค่าไม่อยู่ในตัวเลือก หรืออยู่นอกช่วง — ไม่แทนด้วยค่าเดิมเงียบๆ
 */
export function normalizeGrid(strategy: StrategyDef, grid: TuningGrid): TuningGrid {
  const specs = [...DETECTOR_PARAMS, ...strategy.params];
  const out: TuningGrid = {};
  for (const [key, values] of Object.entries(grid)) {
    const spec = specs.find((p) => p.key === key);
    if (!spec) throw new Error(`${strategy.name} ไม่มีค่าชื่อ ${key} (มี: ${specs.map((p) => p.key).join(', ')})`);
    if (values.length === 0) throw new Error(`${key} ยังไม่ได้ใส่ค่า`);
    out[key] = [...new Set(values.map((v) => normalizeValue(spec, v)))];
  }
  return out;
}

/**
 * เกิน max: สุ่มเลือกแบบได้ชุดเดิมทุกครั้ง โดยเก็บให้**ทุกค่าของทุกตัวแปรได้ลองก่อน** แล้วค่อยเติมจนครบ
 * (เลือกเว้นระยะเท่าๆ กันไม่ได้ เพราะจังหวะไปตรงกับตัวแปรท้ายๆ แล้วบางค่าไม่ถูกลองเลย)
 */
export function pickCombinations(all: readonly Record<string, ParamValue>[], max: number): Record<string, ParamValue>[] {
  if (all.length <= max) return [...all];
  const rng = createRng(RUN_DEFAULTS.seed);
  const order = all.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const seen = new Set<string>();
  const covers: number[] = [];
  const rest: number[] = [];
  for (const i of order) {
    const fresh = Object.entries(all[i]!).map(([k, v]) => `${k}=${v}`).filter((x) => !seen.has(x));
    (fresh.length ? covers : rest).push(i);
    for (const x of fresh) seen.add(x);
  }
  return [...covers, ...rest].slice(0, max).sort((a, b) => a - b).map((i) => all[i]!);
}

/**
 * รัน Grid Search Optimization หาพารามิเตอร์ที่ดีที่สุดของกลยุทธ์
 */
export function runGridSearch(
  candles: readonly Candle[],
  strategy: StrategyDef,
  grid: Record<string, ParamValue[]>,
  opts: GridSearchOptions,
): GridSearchResult {
  const maxCombs = opts.maxCombinations ?? MAX_COMBINATIONS;
  const topBaselineRuns = opts.topBaselineRuns ?? 100;
  const minSigTrades = opts.minSignificantTrades ?? 25;

  // 1. สร้างรายการ combinations ทั้งหมด
  const entries = Object.entries(normalizeGrid(strategy, grid)).filter(([, vals]) => vals.length > 0);
  const allCombinations = cartesianProduct(entries);
  const combinationsToTest = pickCombinations(allCombinations, maxCombs);

  // 2. รัน simulation แต่ละ combination อย่างรวดเร็ว (ยังไม่สุ่ม baseline ในรอบแรก)
  const preliminaryRows: GridSearchRow[] = [];

  for (let idx = 0; idx < combinationsToTest.length; idx++) {
    const comb = combinationsToTest[idx]!;
    const { cfg, params } = splitCombination(comb);

    const signals = strategy.generate({
      candles,
      tf: opts.tf,
      cfg: { ...opts.fine ? {} : {}, ...cfg },
      params,
    });

    const res = runBacktest(candles, signals, {
      ...opts,
      baselineRuns: 0, // รันรอบแรกแบบเร็ว < 1ms
    });

    const score = computeRowScore(res.stats, res.outOfSample, null);

    preliminaryRows.push({
      index: idx,
      label: formatCombinationLabel(comb),
      combination: comb,
      cfg,
      params,
      signalsCount: signals.length,
      tradesCount: res.stats.trades,
      winRate: res.stats.winRate,
      expectancyR: res.stats.expectancyR,
      totalR: res.stats.totalR,
      maxDrawdownR: res.stats.maxDrawdownR,
      profitFactor: res.stats.profitFactor,
      stats: res.stats,
      inSample: res.inSample,
      outOfSample: res.outOfSample,
      baseline: null,
      score,
    });
  }

  // 3. จัดอันดับตามคะแนนเบื้องต้น
  preliminaryRows.sort((a, b) => b.score - a.score);

  // 4. สุ่ม Random Baseline เฉพาะ Top 8 candidates ที่ทำผลงานได้ดี เพื่อประหยัดเวลา
  const topCandidates = preliminaryRows.slice(0, 8);
  for (const candidate of topCandidates) {
    if (candidate.tradesCount >= 5 && topBaselineRuns > 0) {
      const signals = strategy.generate({
        candles,
        tf: opts.tf,
        cfg: candidate.cfg,
        params: candidate.params,
      });

      const res = runBacktest(candles, signals, {
        ...opts,
        baselineRuns: topBaselineRuns,
        seed: opts.seed ?? 42,
      });

      candidate.baseline = res.baseline;
      candidate.score = computeRowScore(candidate.stats, candidate.outOfSample, res.baseline);
    }
  }

  // จัดอันดับใหม่อีกครั้งหลังมีคะแนน baseline
  preliminaryRows.sort((a, b) => b.score - a.score);

  preliminaryRows.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  // 5. หา Combination ที่ดีที่สุดและมีนัยสำคัญทางสถิติ
  for (const row of preliminaryRows) {
    const isSig =
      row.tradesCount >= minSigTrades &&
      row.expectancyR > 0 &&
      row.outOfSample.expectancyR > 0 &&
      (row.baseline ? row.baseline.percentile >= 90 : true);

    row.isSignificant = isSig;
  }

  // หาผู้ชนะ: ตัวที่ได้คะแนนสูงสุดที่มีนัยสำคัญ หรือถ้าไม่มี ให้เอาตัวที่มีคะแนนสูงสุด
  const bestCandidate = preliminaryRows.find((r) => r.isSignificant) ?? preliminaryRows[0] ?? null;
  if (bestCandidate && bestCandidate.tradesCount > 0 && bestCandidate.expectancyR > 0) {
    bestCandidate.isBest = true;
  }

  return {
    strategyId: strategy.id,
    strategyName: strategy.name,
    totalCombinations: allCombinations.length,
    testedCombinations: combinationsToTest.length,
    best: bestCandidate,
    rows: preliminaryRows,
  };
}
