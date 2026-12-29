import type {
  FilingNote,
  JudgeCheckId,
  JudgeScore,
  PilotReport,
  JUDGE,
  DcaResult,
  DcaSummary,
  KeyLevels,
  LearnQuestion,
  LessonId,
  LessonState,
  ScanOptions,
  StockScan,
  WatchMetrics,
  CostIssue,
  BacktestResult,
  Candle,
  ContractSpec,
  D1Cutoff,
  PracticeDecision,
  PracticeMarket,
  PracticeRecord,
  PracticeSummary,
  DetectorConfig,
  GridSearchRow,
  Market,
  ParamSpec,
  ParamValue,
  Stats,
  StockTimeframe,
  Timeframe,
  TodayStatus,
  FundamentalData,
  StockSummaryResult,
  StockNewsItem,
  StockNewsSummary,
  WalkForwardResult,
  MultiPairResult,
} from '@zonedee/core';

export type DataSourceName = 'dukascopy' | 'yahoo' | 'mt5';

export interface SymbolSummary {
  symbol: string;
  market: Market;
  digits: number;
  description: string;
  source: DataSourceName;
  timeframes: Timeframe[];
  d1Cutoff?: D1Cutoff;
  /** null = ยังไม่ได้ดึงข้อมูลจริง */
  data: { tf: Timeframe; first: number; last: number } | null;
  /** ช่วงข้อมูลที่มีของแต่ละ TF */
  coverage: Partial<Record<Timeframe, { first: number; last: number }>>;
  /** หุ้นที่ผู้ใช้เพิ่มเอง (ลบได้) */
  user?: boolean;
}

export interface CandlesResponse {
  symbol: string;
  timeframe: Timeframe;
  cutoff?: D1Cutoff;
  source: DataSourceName | 'sample';
  candles: Candle[];
  /** น่าจะยังมีแท่งเก่ากว่านี้ให้โหลดอีก */
  hasMore: boolean;
}

export interface FetchRunResult {
  symbol: string;
  source: string;
  total: number;
  errors: string[];
  durationMs: number;
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const fetchSymbols = () => request<SymbolSummary[]>('/api/symbols');

export interface SymbolSearchResult {
  symbol: string;
  description: string;
  market: Market;
  isKnown: boolean;
  type?: string;
}

export const searchSymbols = (q: string) =>
  request<SymbolSearchResult[]>(`/api/symbols/search?q=${encodeURIComponent(q)}`);

export const fetchCandles = (
  symbol: string,
  tf: Timeframe,
  count = 1000,
  before?: number,
  cutoff?: D1Cutoff,
) =>
  request<CandlesResponse>(
    `/api/candles?symbol=${symbol}&tf=${tf}&count=${count}${before !== undefined ? `&before=${before}` : ''}${cutoff ? `&cutoff=${cutoff}` : ''}`,
  );

/** แท่งตั้งแต่เวลา `after` ไป (replay) */
export const fetchCandlesAfter = (symbol: string, tf: Timeframe, after: number, count = 200) =>
  request<CandlesResponse>(`/api/candles?symbol=${symbol}&tf=${tf}&count=${count}&after=${after}`);

/** สั่ง server ดึงข้อมูลใหม่จากแหล่ง (เหมือน npm run fetch -- --symbol X) */
export const triggerFetch = (symbol: string) =>
  request<FetchRunResult>(`/api/fetch?symbol=${symbol}`, { method: 'POST' });

/** สเปกสัญญา + ข้อมูลบัญชี (MT5 ถ้าเปิดอยู่ ไม่งั้นค่ามาตรฐาน) */
export interface ContractInfo {
  spec: ContractSpec;
  leverage: number | null;
  balance: number | null;
  accountCurrency: string;
  spreadPoints: number | null;
  source: 'mt5' | 'static';
  note?: string;
}

export const fetchContract = (symbol: string) => request<ContractInfo>(`/api/contract?symbol=${symbol}`);

// ── Backtest (Phase 6–7) ──────────────────────────────────────────────

export interface StrategyInfo {
  id: string;
  name: string;
  source: string;
  description: string;
  timeframes: Timeframe[];
  params: ParamSpec[];
}

export const fetchStrategies = () => request<StrategyInfo[]>('/api/strategies');

export interface BacktestRequest {
  symbol: string;
  tf: Timeframe;
  strategy: string;
  params?: Record<string, ParamValue>;
  cfg?: Partial<DetectorConfig>;
  from?: number;
  to?: number;
  spreadPoints?: number;
  riskPct?: number;
  initialBalance?: number;
  maxBarsInTrade?: number;
  /** ข้ามไม้ที่ spread ÷ ระยะ SL เกินนี้ (0.1 = 10%) · 0 = ไม่กรอง */
  maxCostRatio?: number;
  oosFraction?: number;
  baselineRuns?: number;
  enableSwap?: boolean;
  swapLong?: number;
  swapShort?: number;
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
  skippedCost: number;
  stats: Stats;
  outOfSample: Stats;
  percentile: number | null;
}

export interface CompareResponse {
  meta: Omit<BacktestMeta, 'strategy' | 'strategyName' | 'signals'>;
  rows: CompareRow[];
}

const postJson = <T>(url: string, body: unknown) =>
  request<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const runBacktest = (req: BacktestRequest) => postJson<BacktestResponse>('/api/backtest', req);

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

export const runWalkForwardApi = (req: WalkForwardRequest) =>
  postJson<WalkForwardResponse>('/api/backtest/walk-forward', req);

export interface MultiPairRequest {
  symbols: string[];
  tf: Timeframe;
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

export const runMultiPairApi = (req: MultiPairRequest) =>
  postJson<MultiPairResponse>('/api/backtest/multi-pair', req);

export const runCompare = (req: Omit<BacktestRequest, 'strategy'>) =>
  postJson<CompareResponse>('/api/backtest', { ...req, strategy: 'all' });

export interface TuneRequest extends BacktestRequest {
  grid?: Record<string, ParamValue[]>;
  maxCombinations?: number;
  topBaselineRuns?: number;
  minSignificantTrades?: number;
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

export const runTune = (req: TuneRequest) => postJson<TuneResponse>('/api/backtest/tune', req);

// ── Journal (Phase 8) ─────────────────────────────────────────────────

export type JournalStatus = 'plan' | 'open' | 'closed' | 'cancelled';

export interface JournalEntry {
  id: number;
  createdAt: number;
  updatedAt: number;
  symbol: string;
  tf: Timeframe | null;
  direction: 'long' | 'short';
  status: JournalStatus;
  entryTime: number | null;
  entryPrice: number | null;
  sl: number | null;
  tp: number | null;
  lots: number | null;
  exitTime: number | null;
  exitPrice: number | null;
  pnl: number | null;
  r: number | null;
  strategy: string;
  signalTime: number | null;
  setup: string;
  lesson: string;
  emotion: string;
  followedPlan: boolean | null;
  tags: string[];
  images: string[];
  /** ไม้ฝึก (null = ของจริง) */
  practice: PracticeRecord | null;
  /** หน้าเว็บเติมเอง: ไม้ฝึกวางในปฏิทินตามวันที่ฝึก */
  calendarTime?: number;
}

export type JournalInput = Partial<Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'r' | 'images' | 'practice' | 'calendarTime'>>;

// ── ฝึกเทรดเป็นขั้น ────────────────────────────────────────────────────

export interface ForexRound {
  id: string;
  market: 'forex';
  symbol: string;
  tf: Timeframe;
  digits: number;
  candles: Candle[];
  spec: ContractSpec;
  spreadPoints: number;
}
/** ข้อหุ้น: ไม่มีชื่อหุ้น และเวลาของแท่งเป็นวันที่สมมติ จนกว่าจะยืนยัน */
export interface StockRound {
  id: string;
  market: 'stock';
  tf: StockTimeframe;
  digits: number;
  candles: Candle[];
}
export type PracticeRound = ForexRound | StockRound;
export interface PracticeResult {
  entry: JournalEntry;
  future: Candle[];
  summary: PracticeSummary;
  reveal?: { symbol: string; name: string; candles: Candle[] };
}
export interface PracticeSubmit {
  id: string;
  decision: PracticeDecision;
  reasons: string[];
  note: string;
  sl: number | null;
  tp: number | null;
  balance: number;
}
export const fetchPracticeSummary = (market: PracticeMarket) => request<PracticeSummary>(`/api/practice?market=${market}`);
export const fetchPracticeRound = (symbol: string, tf: Timeframe) => request<ForexRound>(`/api/practice/round?symbol=${symbol}&tf=${tf}`);
export const fetchStockRound = (tf: StockTimeframe) => request<StockRound>(`/api/practice/round?market=stock&tf=${tf}`);
export const submitPractice = (input: PracticeSubmit) => postJson<PracticeResult>('/api/practice', input);

export const fetchJournal = () => request<JournalEntry[]>('/api/journal');
export const createJournal = (input: JournalInput & { image?: string }) => postJson<JournalEntry>('/api/journal', input);
export const updateJournal = (id: number, input: JournalInput) =>
  request<JournalEntry>(`/api/journal/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
export const deleteJournal = async (id: number) => {
  const res = await fetch(`/api/journal/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`ลบไม่ได้ (HTTP ${res.status})`);
};
export const addJournalImage = (id: number, dataUrl: string) =>
  postJson<JournalEntry>(`/api/journal/${id}/images`, { dataUrl });
export const removeJournalImage = (id: number, name: string) =>
  request<JournalEntry>(`/api/journal/${id}/images/${name}`, { method: 'DELETE' });
export const journalImageUrl = (name: string) => `/api/journal-images/${name}`;

// ── แจ้งเตือน (Phase 9) ───────────────────────────────────────────────

export type PriceCondition = 'cross-above' | 'cross-below' | 'touch';
export type LevelCondition = 'near-support' | 'near-resistance' | 'broke-support' | 'broke-resistance';

export interface AlertRule {
  id: number;
  createdAt: number;
  updatedAt: number;
  name: string;
  enabled: boolean;
  symbol: string;
  tf: Timeframe;
  kind: 'strategy' | 'price' | 'level' | 'earnings';
  strategy: string;
  params: Record<string, ParamValue>;
  swingLength: number | null;
  breakBy: 'close' | 'wick' | null;
  condition: PriceCondition;
  price: number | null;
  once: boolean;
  levelCondition: LevelCondition;
  daysBefore: number;
  skipHighCost: boolean;
  notifyLine: boolean;
  lastCheckedBar: number | null;
  lastFiredAt: number | null;
  lastError: string | null;
}

export type AlertRuleInput = Partial<Omit<AlertRule, 'id' | 'createdAt' | 'updatedAt'>>;

export interface AlertEvent {
  id: number;
  ruleId: number;
  ruleName: string;
  symbol: string;
  tf: Timeframe;
  barTime: number;
  firedAt: number;
  message: string;
  signal: { direction: 'long' | 'short'; entryType: 'market' | 'limit'; entry: number; sl: number; tp: number; reason: string } | null;
  strategy: string;
  line: 'sent' | 'failed' | 'off' | 'capped';
  lineError: string | null;
}

export interface AlertStatus {
  line: { configured: boolean };
  engine: { running: boolean; lastTick: number | null; lastTickMs: number | null; checked: number; fired: number; errors: string[] };
  linePerDay: number;
  lineSentToday: number;
}

const putJson = <T>(url: string, body: unknown) =>
  request<T>(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const del = async (url: string) => {
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
};

export const fetchAlertRules = () => request<AlertRule[]>('/api/alerts/rules');
export const createAlertRule = (input: AlertRuleInput) => postJson<AlertRule>('/api/alerts/rules', input);
export const updateAlertRule = (id: number, input: AlertRuleInput) => putJson<AlertRule>(`/api/alerts/rules/${id}`, input);
export const deleteAlertRule = (id: number) => del(`/api/alerts/rules/${id}`);
export const fetchAlertEvents = (since = 0) => request<AlertEvent[]>(`/api/alerts/events?since=${since}`);
export const clearAlertEvents = () => del('/api/alerts/events');
export const fetchAlertStatus = () => request<AlertStatus>('/api/alerts/status');
export const fetchLineQuota = () => request<{ limit: number | null; used: number }>('/api/alerts/line-quota');
export const testLine = () => postJson<{ ok: true }>('/api/alerts/test-line', {});
export const checkAlertsNow = () => postJson<AlertStatus['engine']>('/api/alerts/check', {});

// ── หุ้น: เพิ่มเอง / watchlist / สแกน (Phase 10–11) ─────────────────────

export const addUserSymbol = (symbol: string, description = '') =>
  postJson<{ symbol: string }>('/api/user-symbols', { symbol, description });
export const removeUserSymbol = (symbol: string) => del(`/api/user-symbols/${symbol}`);

export type Currency = 'THB' | 'USD';
export interface WatchItem {
  id: number;
  symbol: string;
  shares: number | null;
  /** ดอลลาร์ต่อหุ้น */
  avgCost: number | null;
  costAt: number | null;
  /** ต้นทุนที่แอปทักแล้วผู้ใช้ยืนยันว่าถูก */
  costConfirmed: number | null;
  /** ในหน่วย dcaCurrency */
  dcaMonthly: number | null;
  /** null ทั้งที่มียอด = ยังไม่รู้หน่วย ต้องถามก่อนใช้ */
  dcaCurrency: Currency | null;
  targetPct: number | null;
  note: string;
  addedAt: number;
}
export interface WatchRow extends WatchItem {
  metrics: WatchMetrics | null;
  levels: KeyLevels | null;
  /** ข้อมูลงบการเงินย่อและอัตราส่วนทางการเงิน */
  fundamentals: FundamentalData | null;
  /** สรุปวิเคราะห์หุ้นอัตโนมัติภาษาไทย */
  summary: StockSummaryResult | null;
  /** วันประกาศงบครั้งถัดไป (UTC ms) */
  earnings: number | null;
  /** ต้นทุนดูแปลก รอตรวจ (cost และ pnl เป็น null) */
  costIssue: CostIssue | null;
  value: number | null;
  cost: number | null;
  pnl: number | null;
  pnlPct: number | null;
}
export type WatchInput = Partial<Omit<WatchItem, 'id' | 'addedAt' | 'costAt'>>;

export const fetchWatchlist = () => request<WatchRow[]>('/api/watchlist');
export const addWatch = (input: WatchInput) => postJson<WatchItem>('/api/watchlist', input);
export const updateWatch = (id: number, input: WatchInput) => putJson<WatchItem>(`/api/watchlist/${id}`, input);
export const removeWatch = (id: number) => del(`/api/watchlist/${id}`);
/** auto = เปิดหน้ามาเอง: server ดึงเฉพาะเมื่อราคาเก่า */
export const refreshWatchlist = (auto = false) => postJson<{ updated: number; errors: string[]; skipped?: boolean }>('/api/watchlist/refresh', { auto });

/** 1 ดอลลาร์ = กี่บาท */
export interface FxInfo {
  usdThb: { rate: number; asOf: number; source: 'yahoo' | 'manual' } | null;
  error: string | null;
}
export const fetchFx = () => request<FxInfo>('/api/fx');
export const setFx = (rate: number) => putJson<FxInfo>('/api/fx', { rate });

export type DcaBenchmark = DcaSummary & { symbol: string };
export interface DcaResponse {
  symbol: string;
  description: string;
  result: DcaResult;
  benchmark: DcaBenchmark | null;
}
export const fetchDca = (symbol: string, years: number) =>
  request<DcaResponse>(`/api/dca?symbol=${encodeURIComponent(symbol)}&years=${encodeURIComponent(years)}`);

export interface FundamentalsResponse {
  symbol: string;
  fundamentals: FundamentalData | null;
  summary: StockSummaryResult | null;
}

export const fetchFundamentals = (symbol: string) =>
  request<FundamentalsResponse>(`/api/fundamentals?symbol=${encodeURIComponent(symbol)}`);

export const fetchNews = (symbol: string, force = false) =>
  request<StockNewsSummary>(`/api/news?symbol=${encodeURIComponent(symbol)}${force ? '&force=true' : ''}`);

export const summarizeNewsWithAi = (symbol: string, provider?: 'gemini' | 'claude') =>
  postJson<{ symbol: string; aiSummary: string; provider: 'gemini' | 'claude' }>('/api/news/summarize', {
    symbol,
    provider,
  });

export interface ScanSource {
  id: string;
  label: string;
}
export interface ScanRow {
  symbol: string;
  name: string;
  marketCap: number | null;
  scan: StockScan | null;
  error: string | null;
}
export interface ScanResponse {
  source: string;
  scannedAt: number;
  rows: ScanRow[];
  error: string | null;
}
export const fetchScanSources = () => request<ScanSource[]>('/api/scan/sources');
export const runScan = (req: { source: string; symbols?: string[]; count?: number; options?: Partial<ScanOptions> }) =>
  postJson<ScanResponse>('/api/scan', req);

export interface FilingsRow {
  notes: FilingNote[];
  /** ดึงไม่ได้ (ไม่ใช่ "ไม่มีเอกสาร") */
  error: string | null;
}
export const fetchFilings = (symbols: readonly string[]) =>
  request<Record<string, FilingsRow>>(`/api/filings?symbols=${encodeURIComponent(symbols.join(','))}`);

// ── แผนรายสัปดาห์ (agy + Discord) ─────────────────────────────────────

export type WeeklyOutcome = 'hit' | 'failed' | 'unfinished' | 'not-triggered' | 'void' | 'incomplete';

export interface WeeklyOverview {
  target: string;
  auto: boolean;
  /** กำลังทำอะไรอยู่ (null = ว่าง) */
  step: string | null;
  lastError: string | null;
  discord: 'off' | 'invalid' | 'ready';
  disclaimer: string;
  score: { counted: number; hits: number; hitRate: number | null; guessRate: number | null; enough: boolean };
  minCounted: number;
  weeks: { week: string; plan: boolean; review: boolean; broken: string | null }[];
}

export interface WeeklyScenario {
  direction: 'up' | 'down';
  trigger: number;
  target: number;
  invalidation: number;
  text: string;
}

export interface WeeklySymbolPlan {
  symbol: string;
  reading: string;
  why: string;
  risk: string;
  scenarios: WeeklyScenario[];
  createdAt: number;
  added: boolean;
  close: number;
  asOf: string;
  digits: number;
}

export interface WeeklyDetail {
  week: string;
  plan: {
    createdAt: number;
    late: boolean;
    overview: string | null;
    symbols: WeeklySymbolPlan[];
    terms: { word: string; meaning: string }[];
  } | null;
  review: {
    createdAt: number;
    lesson: string | null;
    results: { symbol: string; outcome: WeeklyOutcome; guess: number | null; scenario: WeeklyScenario }[];
  } | null;
  status: { skipped: Record<string, string>; lastError: string | null };
  canGenerate: boolean;
}

export interface WeeklyChartScenario {
  sources: Record<'trigger' | 'target' | 'invalidation', string | null>;
  /** ถ้าผิดเสีย 1 ส่วน ถ้าถึงเป้าได้กี่ส่วน */
  reward: number;
  state: 'no-data' | 'waiting' | 'running' | 'pending-review' | WeeklyOutcome;
  /** false = ผลระหว่างทาง ไม่นับคะแนน */
  final: boolean;
}

/** กราฟของแผน 1 symbol (apps/server/src/weekly/chart.ts) */
export interface WeeklyChart {
  candles: Candle[];
  /** จำนวนแท่งแรกที่ AI เห็นตอนเขียน */
  known: number;
  closeTf: 'H1' | 'D1';
  last: { price: number; time: number } | null;
  ended: boolean;
  scenarios: WeeklyChartScenario[];
  layers: {
    sma50: number | null;
    sma200: number | null;
    supports: { price: number }[];
    resistances: { price: number }[];
    structure: { type: 'BOS' | 'CHoCH'; direction: 'up' | 'down'; level: number; date: string } | null;
  } | null;
}

export const fetchWeeklyChart = (week: string, symbol: string) => request<WeeklyChart>(`/api/weekly/${week}/chart/${encodeURIComponent(symbol)}`);
export const fetchWeekly = () => request<WeeklyOverview>('/api/weekly');
export const fetchWeeklyDetail = (week: string) => request<WeeklyDetail>(`/api/weekly/${week}`);
export const generateWeekly = () => postJson<{ started: true }>('/api/weekly/generate', {});
export const sendWeeklyDiscord = (week: string, what: 'plan' | 'review') => postJson<{ ok: true }>(`/api/weekly/${week}/discord`, { what });
export const setWeeklyAuto = (auto: boolean) => putJson<{ auto: boolean }>('/api/weekly/auto', { auto });

// ── หน้าเรียนรู้ ───────────────────────────────────────────────────────

/** โจทย์ + บอกว่าเป็นกราฟจำลองหรือไม่ */
export type LearnQuestionResponse = LearnQuestion & { sample: boolean };
export type { LessonState } from '@zonedee/core';

export interface TodayResponse extends TodayStatus {
  /** สัปดาห์ของแผนที่ควรอ่านตอนนี้ */
  plan: string | null;
  backup: { last: number | null; error: string | null; warning: string | null } | null;
}
export const fetchToday = () => request<TodayResponse>('/api/today');
export const fetchLearnStates = () => request<LessonState[]>('/api/learn');
export const fetchLearnDaily = () => request<LessonId[]>('/api/learn/daily');
export const fetchLearnQuestion = (lesson: LessonId, variant?: string, seed?: number) => {
  const p = new URLSearchParams({ lesson });
  if (variant !== undefined) p.set('variant', variant);
  if (seed !== undefined) p.set('seed', String(seed));
  return request<LearnQuestionResponse>(`/api/learn/question?${p}`);
};
export const recordLearnAnswer = (a: { lesson: LessonId; correct: boolean | null; detail: string }) => postJson<LessonState[]>('/api/learn/answers', a);

// ── AI ตรวจไม้ (apps/server/src/judge/service.ts) ────────────────────────
export type JudgeRunStatus = 'running' | 'waiting' | 'paused' | 'passed' | 'failed' | 'unknown' | 'no-better' | 'void';
export interface JudgeRunView {
  id: string;
  kind: 'pilot' | 'exam';
  round: number;
  createdAt: number;
  finishedAt: number | null;
  status: JudgeRunStatus;
  version: string;
  model: string;
  note: string | null;
  usageBefore: string | null;
  usageAfter: string | null;
  progress: { done: number; total: number; unusable: number };
  avgMs: number | null;
  agyVersions: string[];
  report: PilotReport | null;
  rules: { pilot: typeof JUDGE.pilot; exam: typeof JUDGE.exam };
  score: JudgeScore | null;
  profit: 'yes' | 'no' | 'unclear' | null;
}
export interface JudgeOverview {
  disclaimer: string;
  model: string | null;
  version: string | null;
  step: string | null;
  pausing: boolean;
  lastError: string | null;
  blocked: { pilot: string | null; exam: string | null; resume: string | null };
  calls: { pilot: number; exam: number };
  runs: JudgeRunView[];
}
export interface JudgeCardData {
  id: string;
  symbol: string;
  strategy: string;
  strategyName: string;
  time: number;
  direction: 'long' | 'short';
  entryType: 'market' | 'limit';
  entry: number;
  sl: number;
  tp: number;
  status: 'ok' | 'unusable';
  answer: {
    checks: Record<JudgeCheckId, { view: 'for' | 'against' | 'unclear'; note: string }>;
    mainReason: string;
    strongestAgainst: string;
    decision: 'enter' | 'skip';
    confidence: number;
  } | null;
  errors: string[];
  guess: { symbol: string; year: number } | null;
  /** null = ขั้นลอง (ห้ามดูผลแพ้ชนะ) */
  result: { fillPrice: number; entryTime: number; exitTime: number; exitPrice: number; exitReason: string; r: number } | null;
}
export const fetchJudge = () => request<JudgeOverview>('/api/judge');
export const startJudge = (kind: 'pilot' | 'exam') => postJson<JudgeOverview>(`/api/judge/${kind}`, {});
export const pauseJudge = () => postJson<JudgeOverview>('/api/judge/pause', {});
export const resumeJudge = () => postJson<JudgeOverview>('/api/judge/resume', {});
export const fetchJudgeItems = (runId: string) => request<JudgeCardData[]>(`/api/judge/runs/${runId}/items`);
export const fetchJudgePrompt = (runId: string, itemId: string) => request<{ prompt: string }>(`/api/judge/runs/${runId}/prompt?item=${encodeURIComponent(itemId)}`);
