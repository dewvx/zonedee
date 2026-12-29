import {
  RUN_DEFAULTS,
  STRATEGIES,
  TIMEFRAME_MS,
  getDefaultTuningGrid,
  getStrategy,
  MAX_COMBINATIONS,
  normalizeGrid,
  isTimeframe,
  runBacktest,
  runGridSearch,
  runWalkForward,
  runMultiPair,
  type BacktestResult,
  type Candle,
  type DetectorConfig,
  type FineData,
  type GridSearchRow,
  type GridSearchResult,
  type ParamValue,
  type Stats,
  type Timeframe,
  type WalkForwardResult,
  type MultiPairResult,
  type MultiPairSymbolInput,
} from '@zonedee/core';
import type { CandleStore } from './store';
import type { SymbolConfig } from './symbols';
import { STATIC } from './contract';

/**
 * spread ทั่วไปของบัญชี XM Standard (points) — ค่าประมาณ ใช้เมื่อไม่ได้ระบุ
 * ของจริงดูในแผงคำนวณ lot (ดึงจาก MT5) แล้วกรอกเองได้
 */
export const TYPICAL_SPREAD_POINTS: Record<string, number> = {
  XAUUSD: 35,
  EURUSD: 16,
  GBPUSD: 20,
  USDJPY: 20,
};

export interface BacktestRequest {
  symbol: string;
  tf: string;
  /** id ของท่า หรือ 'all' = รันทุกท่าด้วยค่า default แล้วสรุปเทียบกัน */
  strategy: string;
  params?: Record<string, ParamValue>;
  cfg?: Partial<DetectorConfig>;
  /** ช่วงข้อมูล (UTC ms) — ไม่ส่ง = ทั้งหมดที่มี */
  from?: number;
  to?: number;
  spreadPoints?: number;
  riskPct?: number;
  initialBalance?: number;
  maxBarsInTrade?: number;
  /** ข้ามไม้ที่ spread ÷ ระยะ SL เกินนี้ (0.1 = 10%) · ไม่ส่งหรือ 0 = ไม่กรอง */
  maxCostRatio?: number;
  oosFraction?: number;
  baselineRuns?: number;
  seed?: number;
  /** คำนวณ Swap ข้ามคืนหรือไม่ (default true สำหรับ forex/ทอง) */
  enableSwap?: boolean;
  swapLong?: number;
  swapShort?: number;
  swapMode?: 'points' | 'money' | 'percent' | 'disabled';
  swap3Day?: number;
}

export interface BacktestMeta {
  symbol: string;
  tf: Timeframe;
  strategy: string;
  strategyName: string;
  bars: number;
  from: number | null;
  to: number | null;
  signals: number;
  spreadPoints: number;
  swapLong?: number;
  swapShort?: number;
  /** มีแท่ง M1 ไว้แยกแท่งที่โดนทั้ง SL/TP ไหม (D10) */
  fineData: boolean;
  durationMs: number;
}

export interface BacktestResponse {
  meta: BacktestMeta;
  result: BacktestResult;
}

export interface CompareRow {
  strategy: string;
  strategyName: string;
  source: string;
  signals: number;
  /** ข้ามเพราะต้นทุนเกิน maxCostRatio */
  skippedCost: number;
  stats: Stats;
  outOfSample: Stats;
  percentile: number | null;
}

export interface CompareResponse {
  meta: Omit<BacktestMeta, 'strategy' | 'strategyName' | 'signals'>;
  rows: CompareRow[];
}

export interface TuneRequest extends BacktestRequest {
  grid?: Record<string, ParamValue[]>;
  maxCombinations?: number;
  topBaselineRuns?: number;
  minSignificantTrades?: number;
}


export interface WalkForwardRequest extends BacktestRequest {
  trainDays?: number;
  testDays?: number;
  stepDays?: number;
  windowsCount?: number;
}

export interface WalkForwardResponse {
  meta: BacktestMeta;
  strategy: string;
  strategyName: string;
  result: WalkForwardResult;
}

export interface MultiPairRequest {
  symbols: string[];
  tf: string;
  strategy: string;
  params?: Record<string, ParamValue>;
  cfg?: Partial<DetectorConfig>;
  from?: number;
  to?: number;
  riskPct?: number;
  initialBalance?: number;
  maxBarsInTrade?: number;
  maxCostRatio?: number;
  enableSwap?: boolean;
}

export interface MultiPairResponse {
  meta: {
    symbols: string[];
    tf: Timeframe;
    strategy: string;
    strategyName: string;
    durationMs: number;
  };
  result: MultiPairResult;
}

export interface TuneResponse {
  meta: BacktestMeta;
  strategy: string;
  strategyName: string;
  totalCombinations: number;
  testedCombinations: number;
  best: GridSearchRow | null;
  rows: GridSearchRow[];
}

export class BacktestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** แท่งของ TF ที่รันสูงสุดต่อครั้ง (กันเครื่องค้าง) เกินนี้ใช้เฉพาะแท่งล่าสุด — M1 ปีกว่าๆ / M5 ราว 8 ปี */
export const MAX_BARS = 600_000;

interface Loaded {
  tf: Timeframe;
  candles: Candle[];
  fine: FineData | undefined;
  spreadPoints: number;
  spread: number;
  swap?: {
    swapLong: number;
    swapShort: number;
    swapMode?: 'points' | 'money' | 'percent' | 'disabled';
    swap3Day?: number;
    digits?: number;
    point?: number;
  };
}

function load(store: CandleStore, cfg: SymbolConfig, req: BacktestRequest): Loaded {
  const tf = String(req.tf ?? '').toUpperCase();
  if (!isTimeframe(tf) || !cfg.timeframes.includes(tf)) {
    throw new BacktestError(`${cfg.symbol} ไม่มี timeframe ${req.tf} (มี: ${cfg.timeframes.join(', ')})`);
  }
  const from = Number.isFinite(req.from) ? req.from! : 0;
  const to = Number.isFinite(req.to) ? req.to! : Date.now() + TIMEFRAME_MS.W1;
  const candles = store.range(cfg.symbol, tf, from, to, MAX_BARS);
  if (candles.length < 100) {
    throw new BacktestError(
      `ข้อมูล ${cfg.symbol} ${tf} มีแค่ ${candles.length} แท่ง — ดึงข้อมูลก่อน (ปุ่ม ⟳ อัปเดต หรือ npm run fetch)`,
      422,
    );
  }
  // M1 ไว้แยกแท่งที่โดนทั้ง SL และ TP (D10) — ให้ engine ขอทีละแท่งจาก DB ไม่โหลดทั้งช่วง (หลายล้านแท่ง = หน่วยความจำเต็ม)
  let fine: FineData | undefined;
  if (tf !== 'M1' && cfg.timeframes.includes('M1')) {
    const range = (a: number, b: number) => store.range(cfg.symbol, 'M1', a, b);
    const hasM1 = store.range(cfg.symbol, 'M1', candles[0]!.time, candles.at(-1)!.time + TIMEFRAME_MS[tf], 1).length > 0;
    if (hasM1) fine = { tf: 'M1', range };
  }
  const spreadPoints = Number.isFinite(req.spreadPoints)
    ? Math.max(0, req.spreadPoints!)
    : (TYPICAL_SPREAD_POINTS[cfg.symbol] ?? 0);

  let swap: Loaded['swap'] = undefined;
  if (req.enableSwap !== false && cfg.market !== 'us-stock') {
    const staticSpec = STATIC[cfg.symbol];
    const swapLong = req.swapLong ?? staticSpec?.swapLong;
    const swapShort = req.swapShort ?? staticSpec?.swapShort;
    const swapMode = req.swapMode ?? staticSpec?.swapMode ?? 'points';
    const swap3Day = req.swap3Day ?? staticSpec?.swap3Day ?? 3;
    if (swapLong !== undefined && swapShort !== undefined && swapMode !== 'disabled') {
      swap = {
        swapLong,
        swapShort,
        swapMode,
        swap3Day,
        digits: cfg.digits,
        point: 10 ** -cfg.digits,
      };
    }
  }

  return { tf, candles, fine, spreadPoints, spread: spreadPoints * 10 ** -cfg.digits, swap };
}

function runOne(d: Loaded, req: BacktestRequest, strategyId: string, params?: Record<string, ParamValue>) {
  const strat = getStrategy(strategyId);
  if (!strat) throw new BacktestError(`ไม่รู้จักท่า: ${strategyId} (มี: ${STRATEGIES.map((s) => s.id).join(', ')})`);
  const signals = strat.generate({ candles: d.candles, tf: d.tf, cfg: req.cfg, params });
  const result = runBacktest(d.candles, signals, {
    tf: d.tf,
    spread: d.spread,
    maxBarsInTrade: req.maxBarsInTrade ?? 0,
    maxCostRatio: req.maxCostRatio,
    fine: d.fine,
    swap: d.swap,
    riskPct: req.riskPct ?? RUN_DEFAULTS.riskPct,
    initialBalance: req.initialBalance ?? RUN_DEFAULTS.initialBalance,
    oosFraction: req.oosFraction ?? RUN_DEFAULTS.oosFraction,
    baselineRuns: req.baselineRuns ?? RUN_DEFAULTS.baselineRuns,
    seed: req.seed ?? RUN_DEFAULTS.seed,
  });
  return { strat, signals, result };
}

const baseMeta = (cfg: SymbolConfig, d: Loaded, started: number) => ({
  symbol: cfg.symbol,
  tf: d.tf,
  bars: d.candles.length,
  from: d.candles[0]?.time ?? null,
  to: d.candles.at(-1)?.time ?? null,
  spreadPoints: d.spreadPoints,
  swapLong: d.swap?.swapLong,
  swapShort: d.swap?.swapShort,
  fineData: d.fine !== undefined,
  durationMs: Date.now() - started,
});

/** backtest ท่าเดียว — ใช้ข้อมูลจาก SQLite (ไม่ดึงใหม่) */
export function backtestOne(store: CandleStore, cfg: SymbolConfig, req: BacktestRequest): BacktestResponse {
  const started = Date.now();
  const d = load(store, cfg, req);
  const { strat, signals, result } = runOne(d, req, req.strategy, req.params);
  return {
    meta: { ...baseMeta(cfg, d, started), strategy: strat.id, strategyName: strat.name, signals: signals.length },
    result,
  };
}

/** รันทุกท่า (ค่า default) บนข้อมูลชุดเดียวกัน แล้วเรียงตาม expectancy */
export function backtestCompare(store: CandleStore, cfg: SymbolConfig, req: BacktestRequest): CompareResponse {
  const started = Date.now();
  const d = load(store, cfg, req);
  const rows: CompareRow[] = STRATEGIES.filter((s) => s.timeframes.includes(d.tf)).map((s) => {
    const { signals, result } = runOne(d, { ...req, baselineRuns: req.baselineRuns ?? 100 }, s.id);
    return {
      strategy: s.id,
      strategyName: s.name,
      source: s.source,
      signals: signals.length,
      skippedCost: result.skippedCost,
      stats: result.stats,
      outOfSample: result.outOfSample,
      percentile: result.baseline?.percentile ?? null,
    };
  });
  rows.sort((a, b) => b.stats.expectancyR - a.stats.expectancyR);
  return { meta: baseMeta(cfg, d, started), rows };
}

/** รัน Grid Search Optimization หาค่าที่ดีที่สุดของท่า */
export function backtestTune(store: CandleStore, cfg: SymbolConfig, req: TuneRequest): TuneResponse {
  const started = Date.now();
  const strat = getStrategy(req.strategy);
  if (!strat) throw new BacktestError(`ไม่รู้จักท่า: ${req.strategy} (มี: ${STRATEGIES.map((s) => s.id).join(', ')})`);
  let grid = getDefaultTuningGrid(strat);
  if (req.grid && Object.keys(req.grid).length > 0) {
    try {
      grid = normalizeGrid(strat, req.grid);
    } catch (e) {
      throw new BacktestError((e as Error).message);
    }
  }
  const d = load(store, cfg, req);

  const res = runGridSearch(d.candles, strat, grid, {
    tf: d.tf,
    spread: d.spread,
    maxBarsInTrade: req.maxBarsInTrade ?? 0,
    maxCostRatio: req.maxCostRatio,
    fine: d.fine,
    swap: d.swap,
    riskPct: req.riskPct ?? RUN_DEFAULTS.riskPct,
    initialBalance: req.initialBalance ?? RUN_DEFAULTS.initialBalance,
    oosFraction: req.oosFraction ?? RUN_DEFAULTS.oosFraction,
    maxCombinations: req.maxCombinations ?? MAX_COMBINATIONS,
    topBaselineRuns: req.topBaselineRuns ?? 50,
    minSignificantTrades: req.minSignificantTrades ?? 25,
    seed: req.seed ?? RUN_DEFAULTS.seed,
  });

  return {
    meta: {
      ...baseMeta(cfg, d, started),
      strategy: strat.id,
      strategyName: strat.name,
      signals: res.best?.signalsCount ?? 0,
    },
    strategy: strat.id,
    strategyName: strat.name,
    totalCombinations: res.totalCombinations,
    testedCombinations: res.testedCombinations,
    best: res.best,
    rows: res.rows,
  };
}

/** รายชื่อท่าสำหรับ UI (ไม่มีฟังก์ชัน) */

/** รัน Walk-Forward Analysis แบ่งหน้าต่างเวลาเลื่อนไปเรื่อยๆ */
export function backtestWalkForward(
  store: CandleStore,
  cfg: SymbolConfig,
  req: WalkForwardRequest,
): WalkForwardResponse {
  const started = Date.now();
  const d = load(store, cfg, req);
  const strat = getStrategy(req.strategy);
  if (!strat) throw new BacktestError(`ไม่รู้จักท่า: ${req.strategy} (มี: ${STRATEGIES.map((s) => s.id).join(', ')})`);

  const result = runWalkForward(d.candles, strat, {
    tf: d.tf,
    spread: d.spread,
    maxBarsInTrade: req.maxBarsInTrade ?? 0,
    maxCostRatio: req.maxCostRatio,
    fine: d.fine,
    swap: d.swap,
    trainDays: req.trainDays,
    testDays: req.testDays,
    stepDays: req.stepDays,
    windowsCount: req.windowsCount,
    riskPct: req.riskPct ?? RUN_DEFAULTS.riskPct,
    initialBalance: req.initialBalance ?? RUN_DEFAULTS.initialBalance,
    params: req.params,
    cfg: req.cfg,
  });

  return {
    meta: {
      ...baseMeta(cfg, d, started),
      strategy: strat.id,
      strategyName: strat.name,
      signals: result.combinedOutOfSampleTrades.length,
    },
    strategy: strat.id,
    strategyName: strat.name,
    result,
  };
}

/** รัน Backtest รวมหลายคู่เงินเข้าเป็นพอร์ตโฟลิโอเดียว (Multi-Pair Portfolio) */
export function backtestMultiPair(
  store: CandleStore,
  symbolsList: SymbolConfig[],
  req: MultiPairRequest,
): MultiPairResponse {
  const started = Date.now();
  const strat = getStrategy(req.strategy);
  if (!strat) throw new BacktestError(`ไม่รู้จักท่า: ${req.strategy} (มี: ${STRATEGIES.map((s) => s.id).join(', ')})`);

  if (!req.symbols || req.symbols.length === 0) {
    throw new BacktestError('กรุณาเลือก symbol อย่างน้อย 1 รายการ');
  }

  const inputs: MultiPairSymbolInput[] = [];

  for (const symName of req.symbols) {
    const cfg = symbolsList.find((s) => s.symbol === symName.toUpperCase());
    if (!cfg) continue;

    try {
      const d = load(store, cfg, {
        symbol: cfg.symbol,
        tf: req.tf,
        strategy: req.strategy,
        from: req.from,
        to: req.to,
        enableSwap: req.enableSwap,
      });

      const signals = strat.generate({ candles: d.candles, tf: d.tf, cfg: req.cfg, params: req.params });
      inputs.push({
        symbol: cfg.symbol,
        candles: d.candles,
        signals,
        options: {
          tf: d.tf,
          spread: d.spread,
          maxBarsInTrade: req.maxBarsInTrade ?? 0,
          maxCostRatio: req.maxCostRatio,
          fine: d.fine,
          swap: d.swap,
        },
      });
    } catch {
      // ข้ามถ้าไม่มีข้อมูลหรือโหลดไม่พอ
    }
  }

  if (inputs.length === 0) {
    throw new BacktestError('ไม่มี symbol ใดที่มีข้อมูลเพียงพอสำหรับการ backtest', 422);
  }

  const result = runMultiPair(inputs, {
    riskPct: req.riskPct ?? RUN_DEFAULTS.riskPct,
    initialBalance: req.initialBalance ?? RUN_DEFAULTS.initialBalance,
  });

  return {
    meta: {
      symbols: inputs.map((i) => i.symbol),
      tf: req.tf as Timeframe,
      strategy: strat.id,
      strategyName: strat.name,
      durationMs: Date.now() - started,
    },
    result,
  };
}

export const strategyList = () =>
  STRATEGIES.map(({ id, name, source, description, timeframes, params }) => ({
    id,
    name,
    source,
    description,
    timeframes,
    params,
  }));
