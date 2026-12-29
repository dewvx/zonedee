import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { COST_LIMIT, DEFAULTS, type BaselineResult, type ParamValue, type Stats, type Timeframe, type Trade, type TuningGrid } from '@zonedee/core';
import {
  fetchStrategies,
  fetchSymbols,
  runBacktest,
  runCompare,
  runTune,
  type BacktestResponse,
  type CompareResponse,
  type StrategyInfo,
  type SymbolSummary,
  type TuneResponse,
  type WalkForwardResponse,
  type MultiPairResponse,
  runWalkForwardApi,
  runMultiPairApi,
} from '../api';
import { EquityChart } from '../components/EquityChart';
import { ParamForm } from '../components/ParamForm';
import { Icon } from '../components/Icon';
import { Empty, Field, Note, Section, SidePanel, Stat } from '../components/ui';
import { TradePreview } from '../components/TradePreview';
import { TuneModal } from '../components/TuneModal';
import { fmtPct, fmtR, formatThaiDate, formatThaiTime } from '../format';

interface BtSettings {
  symbol: string;
  tf: Timeframe;
  strategy: string;
  /** ค่าของแต่ละท่า (จำแยกกัน) */
  params: Record<string, Record<string, ParamValue>>;
  swingLength: number;
  breakBy: 'close' | 'wick';
  /** null = ใช้ spread ทั่วไปของ symbol */
  spreadPoints: number | null;
  riskPct: number;
  balance: number;
  /** ย้อนหลังกี่วัน (0 = ทั้งหมดที่มี) */
  days: number;
  oosPct: number;
  baselineRuns: number;
  maxBarsInTrade: number;
  /** ข้ามไม้ที่ spread เกินกี่ % ของระยะ SL (0 = ไม่กรอง) */
  maxCostPct: number;
  enableSwap: boolean;
  swapLong: number | null;
  swapShort: number | null;
}

const KEY = 'zonedee:backtest';
const DEFAULT_BT: BtSettings = {
  symbol: 'XAUUSD',
  tf: 'M15',
  strategy: 'ema-cross',
  params: {},
  swingLength: DEFAULTS.swingLength,
  breakBy: DEFAULTS.breakBy,
  spreadPoints: null,
  riskPct: 1,
  balance: 1000,
  days: 0,
  oosPct: 30,
  baselineRuns: 200,
  maxBarsInTrade: 0,
  maxCostPct: COST_LIMIT * 100,
  enableSwap: true,
  swapLong: null,
  swapShort: null,
};

function loadBt(): BtSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_BT;
    const s = JSON.parse(raw) as Partial<BtSettings>;
    return { ...DEFAULT_BT, ...s, params: typeof s.params === 'object' && s.params ? s.params : {} };
  } catch {
    return DEFAULT_BT;
  }
}

const RANGE_OPTIONS = [
  { days: 0, label: 'ทั้งหมด' },
  { days: 30, label: '30 วัน' },
  { days: 90, label: '3 เดือน' },
  { days: 180, label: '6 เดือน' },
  { days: 365, label: '1 ปี' },
];

type Tone = 'good' | 'warn' | 'bad';

/** สรุปผลเป็นภาษาคน ตามเกณฑ์ใน docs/rules.md (≥ 100 เทรด, out-of-sample, ชนะการสุ่ม) */
function verdict(all: Stats, oos: Stats, base: BaselineResult | null): { tone: Tone; text: string } {
  if (all.trades === 0) return { tone: 'bad', text: 'ไม่มีเทรดเลย — ลองช่วงข้อมูลยาวขึ้น หรือปรับค่าของท่า' };
  if (all.expectancyR <= 0) return { tone: 'bad', text: 'ยังไม่มี edge — เฉลี่ยต่อไม้ติดลบหลังหัก spread' };
  if (all.trades < 100) return { tone: 'warn', text: `กำไร แต่มีแค่ ${all.trades} เทรด — ต้อง ≥ 100 ถึงจะเริ่มเชื่อได้` };
  if (oos.trades >= 20 && oos.expectancyR <= 0)
    return { tone: 'warn', text: 'ดีแค่ช่วงแรก — ช่วง out-of-sample ติดลบ ระวังจูนจนพอดีกับอดีต (overfit)' };
  if (base && base.percentile < 90)
    return { tone: 'warn', text: `ยังไม่ชนะการเข้าแบบสุ่มชัดเจน (ดีกว่าสุ่ม ${base.percentile.toFixed(0)}% — อยากเห็น ≥ 95%)` };
  return { tone: 'good', text: 'มีแวว ✓ — กำไรทั้งสองช่วงและชนะการสุ่ม (ยังต้องลองกับข้อมูลช่วงอื่น/คู่เงินอื่น)' };
}

const tone = (v: number) => (v > 0 ? 'text-bull' : v < 0 ? 'text-bear' : '');

/** ข้อมูลประกอบ (ป้ายจาง + ค่า) เรียงเป็นแถว */
function Meta({ items }: { items: [string, string][] }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
      {items.map(([k, val]) => (
        <span key={k} className="text-faint">
          {k} <span className="text-fg-2">{val}</span>
        </span>
      ))}
    </div>
  );
}

const pf = (s: Stats) => (s.profitFactor === null ? (s.trades ? '∞' : '-') : s.profitFactor.toFixed(2));

function StatsRow({ label, s }: { label: string; s: Stats }) {
  return (
    <tr>
      <td className="pl-0 text-muted">{label}</td>
      <td className="text-right tabular-nums">{s.trades}</td>
      <td className="text-right tabular-nums">{s.trades ? fmtPct(s.winRate) : '-'}</td>
      <td className={`text-right font-medium tabular-nums ${tone(s.expectancyR)}`}>{s.trades ? fmtR(s.expectancyR) : '-'}</td>
      <td className="pr-0 text-right tabular-nums">{pf(s)}</td>
    </tr>
  );
}

/** แถบเทียบกับการเข้าแบบสุ่ม: ช่วง 5%–95% ของการสุ่ม + จุดของท่านี้ */
function BaselineBar({ base, value }: { base: BaselineResult; value: number }) {
  const lo = Math.min(base.p5, value);
  const hi = Math.max(base.p95, value);
  const span = hi - lo || 1;
  const x = (v: number) => `${((v - lo) / span) * 100}%`;
  return (
    <div>
      <div className="relative h-6">
        <div className="absolute top-2.5 h-1 rounded bg-line-strong" style={{ left: x(base.p5), width: `calc(${x(base.p95)} - ${x(base.p5)})` }} />
        <div className="absolute top-1.5 h-3 w-px bg-faint" style={{ left: x(base.p50) }} title="ค่ากลางของการสุ่ม" />
        <div
          className={`absolute top-0.5 h-5 w-1.5 -translate-x-1/2 rounded ${value >= base.p95 ? 'bg-bull' : value <= base.p50 ? 'bg-bear' : 'bg-warn'}`}
          style={{ left: x(value) }}
          title="ท่านี้"
        />
      </div>
      <div className="flex justify-between tabular-nums text-[11px] text-faint">
        <span>{fmtR(lo)}</span>
        <span>สุ่ม {base.runs} รอบ — ท่านี้ดีกว่า {base.percentile.toFixed(0)}% ของรอบ</span>
        <span>{fmtR(hi)}</span>
      </div>
    </div>
  );
}

type TradeFilter = 'all' | 'long' | 'short' | 'win' | 'loss';

/** ทดสอบท่ากับราคาย้อนหลัง (โหมดแรกของหน้า Backtest) */
export default function StrategyTest({ modeSwitch, onOpenChart }: { modeSwitch: ReactNode; onOpenChart?: (symbol: string, tf: Timeframe) => void }) {
  const [s, setS] = useState<BtSettings>(loadBt);
  const update = (patch: Partial<BtSettings>) => setS((cur) => ({ ...cur, ...patch }));
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* เบราว์เซอร์ไม่ให้เก็บ — ไม่เป็นไร */
    }
  }, [s]);

  const [symbols, setSymbols] = useState<SymbolSummary[]>([]);
  const [strategies, setStrategies] = useState<StrategyInfo[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([fetchSymbols(), fetchStrategies()])
      .then(([sy, st]) => {
        setSymbols(sy);
        setStrategies(st);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  const info = symbols.find((x) => x.symbol === s.symbol);
  const strat = strategies.find((x) => x.id === s.strategy) ?? strategies[0];
  const params = (strat && s.params[strat.id]) ?? {};
  const coverage = info?.coverage[s.tf];

  const [running, setRunning] = useState(false);
  const [tuning, setTuning] = useState(false);
  const [tuneModalOpen, setTuneModalOpen] = useState(false);
  const [tuneNotice, setTuneNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [single, setSingle] = useState<BacktestResponse | null>(null);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [tuneResult, setTuneResult] = useState<TuneResponse | null>(null);
  const [equityMode, setEquityMode] = useState<'r' | 'balance'>('r');
  const [filter, setFilter] = useState<TradeFilter>('all');
  const [shown, setShown] = useState(200);
  const [selected, setSelected] = useState<number | null>(null);
  const [wfRunning, setWfRunning] = useState(false);
  const [wfResult, setWfResult] = useState<WalkForwardResponse | null>(null);
  const [wfWindows, setWfWindows] = useState(4);
  const [wfTrainDays, setWfTrainDays] = useState<number | null>(null);
  const [wfTestDays, setWfTestDays] = useState<number | null>(null);

  const [mpRunning, setMpRunning] = useState(false);
  const [mpResult, setMpResult] = useState<MultiPairResponse | null>(null);
  const [mpSymbols, setMpSymbols] = useState<string[]>(['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY']);

  const handleRunWf = async () => {
    if (!strat) return;
    setWfRunning(true);
    setError(null);
    setTuneNotice(null);
    try {
      const res = await runWalkForwardApi({
        ...request(),
        strategy: strat.id,
        params: s.params[strat.id] ?? {},
        windowsCount: wfWindows,
        trainDays: wfTrainDays ?? undefined,
        testDays: wfTestDays ?? undefined,
      });
      setWfResult(res);
      setSingle(null);
      setCompare(null);
      setTuneResult(null);
      setMpResult(null);
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWfRunning(false);
    }
  };

  const handleRunMp = async () => {
    if (!strat) return;
    if (mpSymbols.length === 0) {
      setError('กรุณาเลือกอย่างน้อย 1 คู่เงินสำหรับ Multi-Pair');
      return;
    }
    setMpRunning(true);
    setError(null);
    setTuneNotice(null);
    try {
      const res = await runMultiPairApi({
        symbols: mpSymbols,
        tf: s.tf,
        strategy: strat.id,
        params: s.params[strat.id] ?? {},
        cfg: { swingLength: s.swingLength, breakBy: s.breakBy },
        from: s.days > 0 && coverage ? coverage.last - s.days * 86_400_000 : undefined,
        riskPct: s.riskPct,
        initialBalance: s.balance,
        maxBarsInTrade: s.maxBarsInTrade,
        maxCostRatio: s.maxCostPct / 100,
        enableSwap: s.enableSwap,
      });
      setMpResult(res);
      setSingle(null);
      setCompare(null);
      setTuneResult(null);
      setWfResult(null);
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMpRunning(false);
    }
  };


  const request = () => ({
    symbol: s.symbol,
    tf: s.tf,
    cfg: { swingLength: s.swingLength, breakBy: s.breakBy },
    from: s.days > 0 && coverage ? coverage.last - s.days * 86_400_000 : undefined,
    spreadPoints: s.spreadPoints ?? undefined,
    riskPct: s.riskPct,
    initialBalance: s.balance,
    maxBarsInTrade: s.maxBarsInTrade,
    maxCostRatio: s.maxCostPct / 100,
    oosFraction: s.oosPct / 100,
    baselineRuns: s.baselineRuns,
    enableSwap: s.enableSwap,
    swapLong: s.swapLong ?? undefined,
    swapShort: s.swapShort ?? undefined,
  });

  const run = async (mode: 'single' | 'compare', strategyId = strat?.id) => {
    if (!strategyId) return;
    setRunning(true);
    setError(null);
    setTuneNotice(null);
    try {
      if (mode === 'single') {
        const res = await runBacktest({ ...request(), strategy: strategyId, params: s.params[strategyId] ?? {} });
        setSingle(res);
        setCompare(null);
        setTuneResult(null);
        setSelected(null);
        setShown(200);
      } else {
        setCompare(await runCompare(request()));
        setSingle(null);
        setTuneResult(null);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const handleRunTune = async (grid: TuningGrid, baselineRuns: number) => {
    if (!strat) return;
    setTuning(true);
    setError(null);
    setTuneNotice(null);
    try {
      const res = await runTune({
        ...request(),
        strategy: strat.id,
        grid,
        baselineRuns,
      });
      setTuneResult(res);
      setSingle(null);
      setCompare(null);
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setTuning(false);
    }
  };

  const applyCombination = (combo: Record<string, any>, autoRun = false) => {
    if (!strat) return;
    const detectorKeys = ['swingLength', 'breakBy'];
    const newSwing = combo.swingLength !== undefined ? Number(combo.swingLength) : s.swingLength;
    const newBreak = combo.breakBy !== undefined ? (combo.breakBy as 'close' | 'wick') : s.breakBy;
    const stratParams: Record<string, any> = { ...(s.params[strat.id] ?? {}) };
    for (const [k, v] of Object.entries(combo)) {
      if (!detectorKeys.includes(k)) {
        stratParams[k] = v;
      }
    }

    const nextS: BtSettings = {
      ...s,
      swingLength: newSwing,
      breakBy: newBreak,
      params: {
        ...s.params,
        [strat.id]: stratParams,
      },
    };
    setS(nextS);
    setTuneNotice(`อัปเดตค่าพารามิเตอร์สำหรับ ${strat.name} เรียบร้อยแล้ว`);

    if (autoRun) {
      void (async () => {
        setRunning(true);
        setError(null);
        try {
          const req = {
            symbol: nextS.symbol,
            tf: nextS.tf,
            strategy: strat.id,
            params: stratParams,
            cfg: { swingLength: newSwing, breakBy: newBreak },
            from: nextS.days > 0 && coverage ? coverage.last - nextS.days * 86_400_000 : undefined,
            spreadPoints: nextS.spreadPoints ?? undefined,
            riskPct: nextS.riskPct,
            initialBalance: nextS.balance,
            maxBarsInTrade: nextS.maxBarsInTrade,
            maxCostRatio: nextS.maxCostPct / 100,
            oosFraction: nextS.oosPct / 100,
            baselineRuns: nextS.baselineRuns,
            enableSwap: nextS.enableSwap,
            swapLong: nextS.swapLong ?? undefined,
            swapShort: nextS.swapShort ?? undefined,
          };
          const res = await runBacktest(req);
          setSingle(res);
          setCompare(null);
          setTuneResult(null);
          setSelected(null);
          setShown(200);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setRunning(false);
        }
      })();
    }
  };

  const trades = useMemo(() => {
    const all = single?.result.trades ?? [];
    const keep: Record<TradeFilter, (t: Trade) => boolean> = {
      all: () => true,
      long: (t) => t.direction === 'long',
      short: (t) => t.direction === 'short',
      win: (t) => t.r > 0,
      loss: (t) => t.r <= 0,
    };
    return all.filter(keep[filter]);
  }, [single, filter]);

  const exitCounts = useMemo(() => {
    const c = { tp: 0, sl: 0, time: 0, eod: 0 };
    for (const t of single?.result.trades ?? []) c[t.exitReason]++;
    return c;
  }, [single]);

  const digits = info?.digits ?? 2;
  const sel = selected !== null ? trades[selected] : undefined;
  const r = single?.result;
  const v = r ? verdict(r.stats, r.outOfSample, r.baseline) : null;
  const forex = symbols.filter((x) => x.market === 'forex');
  const others = symbols.filter((x) => x.market !== 'forex');

  return (
    <div className="flex h-full min-w-0">
      {/* ── ฟอร์ม ─────────────────────────────────────────── */}
      <SidePanel
        footer={
          <>
            <div className="flex gap-2">
              <button
                onClick={() => void run('single')}
                disabled={running || tuning || wfRunning || mpRunning || !strat || !strat.timeframes.includes(s.tf)}
                className="btn btn-primary flex-1"
              >
                <Icon name="play" size={14} />
                {running ? 'กำลังรัน…' : 'รัน backtest'}
              </button>
              <button
                onClick={() => void run('compare')}
                disabled={running || tuning || wfRunning || mpRunning}
                title="รันทุกท่าด้วยค่าเริ่มต้นบนข้อมูลชุดเดียวกัน"
                className="btn"
              >
                เทียบทุกท่า
              </button>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void handleRunWf()}
                disabled={running || tuning || wfRunning || mpRunning || !strat || !strat.timeframes.includes(s.tf)}
                title="ทดสอบความทนทานด้วยหน้าต่างเวลาเลื่อน (Walk-Forward Analysis)"
                className="btn flex-1"
              >
                {wfRunning ? 'กำลังคำนวณ…' : '🔄 Walk-Forward'}
              </button>
              <button
                onClick={() => void handleRunMp()}
                disabled={running || tuning || wfRunning || mpRunning || !strat}
                title="จำลองพอร์ตโฟลิโอหลายคู่เงินพร้อมกัน"
                className="btn flex-1"
              >
                {mpRunning ? 'กำลังคำนวณ…' : '🌐 Multi-Pair'}
              </button>
            </div>
            <button
              onClick={() => setTuneModalOpen(true)}
              disabled={running || tuning || wfRunning || mpRunning || !strat || !strat.timeframes.includes(s.tf)}
              title="ค้นหาชุดพารามิเตอร์ที่ให้ผลลัพธ์ดีที่สุด (Grid Search)"
              className="btn w-full"
            >
              <Icon name="sliders" size={14} />
              {tuning ? 'กำลังจูนพารามิเตอร์…' : 'จูนพารามิเตอร์ (Grid Search)'}
            </button>
            <p className="text-xs leading-relaxed text-faint">
              ใช้ข้อมูลที่ดึงไว้แล้ว · เข้าแท่งถัดจากสัญญาณ · ถือทีละไม้ · ผลเป็น R (1R = ระยะ SL)
            </p>
          </>
        }
      >
        {modeSwitch}
        {loadError && <Note kind="bad">โหลดไม่ได้: {loadError}</Note>}

        <Section
          title="ข้อมูล"
          hint={
            coverage
              ? `มี ${formatThaiDate(coverage.first)} – ${formatThaiDate(coverage.last)}`
              : 'ยังไม่มีข้อมูล TF นี้ — ไปหน้ากราฟแล้วกดอัปเดต'
          }
        >
          <Field label="Symbol">
            <select value={s.symbol} onChange={(e) => update({ symbol: e.target.value })} className="field">
              <optgroup label="Forex / ทอง">
                {forex.map((x) => (
                  <option key={x.symbol} value={x.symbol}>
                    {x.symbol}
                    {x.data ? '' : ' (ยังไม่มีข้อมูล)'}
                  </option>
                ))}
              </optgroup>
              <optgroup label="หุ้น US">
                {others.map((x) => (
                  <option key={x.symbol} value={x.symbol}>
                    {x.symbol}
                    {x.data ? '' : ' (ยังไม่มีข้อมูล)'}
                  </option>
                ))}
              </optgroup>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="TF ที่เทรด">
              <select value={s.tf} onChange={(e) => update({ tf: e.target.value as Timeframe })} className="field">
                {(info?.timeframes ?? [s.tf]).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="ช่วงข้อมูล">
              <select value={s.days} onChange={(e) => update({ days: Number(e.target.value) })} className="field">
                {RANGE_OPTIONS.map((o) => (
                  <option key={o.days} value={o.days}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Section>

        <Section title="ท่า">
          <select value={strat?.id ?? ''} onChange={(e) => update({ strategy: e.target.value })} className="field" aria-label="ท่า">
            {strategies.map((x) => (
              <option key={x.id} value={x.id} disabled={!x.timeframes.includes(s.tf)}>
                {x.name} — {x.source}
              </option>
            ))}
          </select>
          {strat && (
            <>
              <p className="text-xs leading-relaxed text-muted">{strat.description}</p>
              {!strat.timeframes.includes(s.tf) && <Note kind="warn">ท่านี้ใช้กับ {s.tf} ไม่ได้</Note>}
              <ParamForm
                specs={strat.params}
                values={params}
                onChange={(k, val) => update({ params: { ...s.params, [strat.id]: { ...params, [k]: val } } })}
              />
              {Object.keys(params).length > 0 && (
                <button onClick={() => update({ params: { ...s.params, [strat.id]: {} } })} className="text-xs text-accent hover:underline">
                  คืนค่าเริ่มต้นของท่า
                </button>
              )}
            </>
          )}
        </Section>

        <Section title="โครงสร้าง + ต้นทุน">
          <div className="grid grid-cols-2 gap-3">
            <Field label="swing (แท่ง)" title="D1: จำนวนแท่งซ้าย/ขวาของ swing">
              <input type="number" min={1} max={20} value={s.swingLength} onChange={(e) => update({ swingLength: Math.max(1, e.target.valueAsNumber || 1) })} className="field tabular-nums" />
            </Field>
            <Field label="ทะลุ (D3)" title="ทะลุ = ปิดทะลุ หรือไส้ทะลุ">
              <select value={s.breakBy} onChange={(e) => update({ breakBy: e.target.value as 'close' | 'wick' })} className="field">
                <option value="close">ปิดทะลุ</option>
                <option value="wick">ไส้ทะลุ</option>
              </select>
            </Field>
            <Field label="spread (points)" title="ว่าง = ค่าทั่วไปของบัญชี XM Standard (ทอง 35, EURUSD 16)">
              <input
                type="number"
                min={0}
                placeholder="ค่าทั่วไป"
                value={s.spreadPoints ?? ''}
                onChange={(e) => update({ spreadPoints: e.target.value === '' ? null : Math.max(0, e.target.valueAsNumber) })}
                className="field tabular-nums"
              />
            </Field>
            <Field label="ถือสูงสุด (แท่ง)" title="ปิดสถานะเมื่อถือครบกี่แท่ง (0 = ไม่จำกัด)">
              <input type="number" min={0} value={s.maxBarsInTrade} onChange={(e) => update({ maxBarsInTrade: Math.max(0, e.target.valueAsNumber || 0) })} className="field tabular-nums" />
            </Field>
          </div>
          <Field label="ข้ามไม้ที่ต้นทุนเกิน (% ของระยะ SL)" title="ต้นทุน = spread ÷ ระยะจากราคาเข้าถึง SL · 0 = ไม่กรอง">
            <input
              type="number"
              min={0}
              max={100}
              step="any"
              value={s.maxCostPct}
              onChange={(e) => update({ maxCostPct: Math.min(100, Math.max(0, e.target.valueAsNumber || 0)) })}
              className="field tabular-nums"
            />
          </Field>
          <p className="text-xs leading-relaxed text-faint">ช่วยให้เสียน้อยลง ไม่ได้ทำให้ท่ากำไร · ใส่ 0 = ปิด</p>
          <div className="border-t border-line/60 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg">คิด Swap ข้ามคืน</span>
              <label className="flex items-center gap-1.5 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={s.enableSwap}
                  onChange={(e) => update({ enableSwap: e.target.checked })}
                  className="accent-accent"
                />
                <span className="text-muted">{s.enableSwap ? 'เปิด' : 'ปิด'}</span>
              </label>
            </div>
            {s.enableSwap && (
              <div className="mt-2.5 grid grid-cols-2 gap-3">
                <Field label="Swap Long (pt)" title="อัตรา Swap ฝั่ง Buy (ว่าง = ค่ามาตรฐาน XM)">
                  <input
                    type="number"
                    step="any"
                    placeholder="มาตรฐาน XM"
                    value={s.swapLong ?? ''}
                    onChange={(e) => update({ swapLong: e.target.value === '' ? null : Number(e.target.value) })}
                    className="field tabular-nums"
                  />
                </Field>
                <Field label="Swap Short (pt)" title="อัตรา Swap ฝั่ง Sell (ว่าง = ค่ามาตรฐาน XM)">
                  <input
                    type="number"
                    step="any"
                    placeholder="มาตรฐาน XM"
                    value={s.swapShort ?? ''}
                    onChange={(e) => update({ swapShort: e.target.value === '' ? null : Number(e.target.value) })}
                    className="field tabular-nums"
                  />
                </Field>
              </div>
            )}
          </div>
        </Section>

        <Section title="เงิน + การทดสอบ">
          <div className="grid grid-cols-2 gap-3">
            <Field label="ทุนเริ่ม">
              <input type="number" min={1} value={s.balance} onChange={(e) => update({ balance: Math.max(1, e.target.valueAsNumber || 1) })} className="field tabular-nums" />
            </Field>
            <Field label="เสี่ยง % ต่อไม้">
              <input type="number" min={0.1} max={10} step={0.1} value={s.riskPct} onChange={(e) => update({ riskPct: e.target.valueAsNumber || 1 })} className="field tabular-nums" />
            </Field>
            <Field label="out-of-sample %" title="กันข้อมูลช่วงท้ายไว้ทดสอบ (ไม่ใช้ตอนจูน)">
              <input type="number" min={0} max={80} value={s.oosPct} onChange={(e) => update({ oosPct: Math.min(80, Math.max(0, e.target.valueAsNumber || 0)) })} className="field tabular-nums" />
            </Field>
            <Field label="สุ่มเทียบ (รอบ)" title="จำนวนรอบที่สุ่มจุดเข้าเพื่อเทียบ (0 = ไม่ทำ)">
              <input type="number" min={0} max={2000} step={50} value={s.baselineRuns} onChange={(e) => update({ baselineRuns: Math.max(0, e.target.valueAsNumber || 0) })} className="field tabular-nums" />
            </Field>
          </div>
        </Section>
      </SidePanel>

      {/* ── ผล ─────────────────────────────────────────────── */}
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] space-y-5 p-6">
          {error && <Note kind="bad">{error}</Note>}
          {tuneNotice && (
            <Note kind="ok" onClose={() => setTuneNotice(null)}>
              {tuneNotice}
            </Note>
          )}

          {!single && !compare && !tuneResult && !wfResult && !mpResult && !error && (
            <Empty icon="backtest" title="เลือกท่าแล้วกดรัน backtest">
              ดูว่าท่าจากไฟล์ริวเรน / Braron ทำกำไรจริงไหมบนข้อมูลย้อนหลัง — จะเริ่มเชื่อได้เมื่อมีอย่างน้อย 100 เทรด, กำไรในช่วง
              out-of-sample และชนะการเข้าแบบสุ่ม หรือใช้ปุ่ม "จูนพารามิเตอร์" เพื่อค้นหาค่าที่ดีที่สุดอัตโนมัติ
            </Empty>
          )}

          {compare && (
            <section className="card overflow-hidden">
              <div className="border-b border-line px-5 py-4">
                <h2 className="text-[15px] font-semibold text-fg">
                  เทียบทุกท่า — {compare.meta.symbol} {compare.meta.tf}
                </h2>
                <Meta
                  items={[
                    ['ข้อมูล', `${compare.meta.bars.toLocaleString()} แท่ง`],
                    ['ช่วง', `${compare.meta.from ? formatThaiDate(compare.meta.from) : ''} – ${compare.meta.to ? formatThaiDate(compare.meta.to) : ''}`],
                    ['spread', `${compare.meta.spreadPoints} pt`],
                    ['ใช้เวลา', `${(compare.meta.durationMs / 1000).toFixed(1)} วิ`],
                  ]}
                />
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th className="pl-5">ท่า (ค่าเริ่มต้น) — คลิกเพื่อดูรายละเอียด</th>
                    <th className="text-right">เทรด</th>
                    <th className="text-right">ชนะ</th>
                    <th className="text-right">เฉลี่ย/ไม้</th>
                    <th className="text-right">รวม</th>
                    <th className="text-right">PF</th>
                    <th className="text-right">out-of-sample</th>
                    <th className="pr-5 text-right">ชนะสุ่ม</th>
                  </tr>
                </thead>
                <tbody>
                  {compare.rows.map((row) => (
                    <tr
                      key={row.strategy}
                      onClick={() => {
                        update({ strategy: row.strategy });
                        void run('single', row.strategy);
                      }}
                      className="cursor-pointer hover:bg-hover"
                    >
                      <td className="pl-5">
                        <span className="font-medium text-fg">{row.strategyName}</span>
                        <span className="ml-2 text-xs text-faint">{row.source}</span>
                        {row.skippedCost > 0 && <span className="block text-xs text-faint">ข้ามเพราะต้นทุน {row.skippedCost} ไม้</span>}
                      </td>
                      <td className="text-right tabular-nums">{row.stats.trades}</td>
                      <td className="text-right tabular-nums">{row.stats.trades ? fmtPct(row.stats.winRate) : '-'}</td>
                      <td className={`text-right font-medium tabular-nums ${tone(row.stats.expectancyR)}`}>
                        {row.stats.trades ? fmtR(row.stats.expectancyR) : '-'}
                      </td>
                      <td className="text-right tabular-nums">{row.stats.trades ? fmtR(row.stats.totalR, 1) : '-'}</td>
                      <td className="text-right tabular-nums">{pf(row.stats)}</td>
                      <td className={`text-right tabular-nums ${tone(row.outOfSample.expectancyR)}`}>
                        {row.outOfSample.trades ? `${fmtR(row.outOfSample.expectancyR)} (${row.outOfSample.trades})` : '-'}
                      </td>
                      <td className="pr-5 text-right tabular-nums">{row.percentile === null ? '-' : `${row.percentile.toFixed(0)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          
          {wfResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="badge bg-accent/15 font-semibold text-accent">Walk-Forward</span>
                    <span
                      className={`badge font-semibold ${
                        wfResult.result.isRobust ? 'bg-bull/15 text-bull' : 'bg-warn/15 text-warn'
                      }`}
                    >
                      {wfResult.result.isRobust ? 'ROBUST (ทนทาน ✓)' : 'OVERFITTING RISK (ระวัง Overfit ⚠)'}
                    </span>
                    <h2 className="text-lg font-semibold leading-tight text-fg">
                      Walk-Forward Analysis — {wfResult.strategyName}
                    </h2>
                  </div>
                  <Meta
                    items={[
                      ['ตลาด', `${wfResult.meta.symbol} ${wfResult.meta.tf}`],
                      ['จำนวนรอบ', `${wfResult.result.totalWindows} Windows`],
                      ['ช่วง', `${wfResult.meta.from ? formatThaiDate(wfResult.meta.from) : ''} – ${wfResult.meta.to ? formatThaiDate(wfResult.meta.to) : ''}`],
                      ['WFE', `${wfResult.result.walkForwardEfficiencyPct}%`],
                      ['ใช้เวลา', `${(wfResult.meta.durationMs / 1000).toFixed(2)} วิ`],
                    ]}
                  />
                </div>
                <button onClick={() => void handleRunWf()} disabled={wfRunning} className="btn btn-sm">
                  <Icon name="play" size={14} />
                  {wfRunning ? 'กำลังรัน…' : 'รันใหม่'}
                </button>
              </div>

              <div className="card grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3 xl:grid-cols-6">
                <Stat
                  label="Walk-Forward Efficiency"
                  value={`${wfResult.result.walkForwardEfficiencyPct}%`}
                  tone={wfResult.result.walkForwardEfficiencyPct >= 50 ? 'up' : 'down'}
                  sub={wfResult.result.walkForwardEfficiencyPct >= 50 ? 'ผ่านเกณฑ์ (≥ 50%)' : 'ต่ำกว่าเกณฑ์ (< 50%)'}
                />
                <Stat
                  label="OOS เทรดรวม"
                  value={wfResult.result.combinedOutOfSampleStats.trades}
                  sub={`ชนะ ${wfResult.result.combinedOutOfSampleStats.wins} แพ้ ${wfResult.result.combinedOutOfSampleStats.losses}`}
                />
                <Stat
                  label="OOS ชนะ %"
                  value={fmtPct(wfResult.result.combinedOutOfSampleStats.winRate)}
                />
                <Stat
                  label="OOS เฉลี่ยต่อไม้"
                  value={fmtR(wfResult.result.combinedOutOfSampleStats.expectancyR)}
                  tone={wfResult.result.combinedOutOfSampleStats.expectancyR > 0 ? 'up' : 'down'}
                />
                <Stat
                  label="OOS รวม"
                  value={fmtR(wfResult.result.combinedOutOfSampleStats.totalR, 1)}
                  tone={wfResult.result.combinedOutOfSampleStats.totalR > 0 ? 'up' : 'down'}
                />
                <Stat
                  label="OOS DD สูงสุด"
                  value={`${wfResult.result.combinedOutOfSampleStats.maxDrawdownR.toFixed(1)}R`}
                  sub={`${wfResult.result.combinedOutOfSampleStats.maxDrawdownPct.toFixed(1)}%`}
                />
              </div>

              <div className="card p-4">
                <div className="mb-2 flex items-center justify-between text-xs text-muted">
                  <span className="text-[13px] font-semibold text-fg">เส้น Out-of-Sample Equity สะสม (Walk-Forward)</span>
                  <span className="text-faint">สะท้อนผลการเทรดบนข้อมูลที่ยังไม่เคยเห็นในอดีตอย่างต่อเนื่อง</span>
                </div>
                <div className="h-64">
                  <EquityChart points={wfResult.result.equity} splitTime={null} mode="r" />
                </div>
              </div>

              <section className="card overflow-hidden">
                <div className="border-b border-line px-5 py-3">
                  <h3 className="text-[14px] font-semibold text-fg">รายละเอียดแต่ละหน้าต่างเลื่อน (Sliding Windows)</h3>
                  <p className="text-xs text-muted">เปรียบเทียบผลลัพธ์ In-Sample (Train) กับ Out-of-Sample (Test)</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="pl-5">รอบ</th>
                        <th>ช่วงทดสอบ (OOS)</th>
                        <th className="text-right">Train ไม้</th>
                        <th className="text-right">Train Win%</th>
                        <th className="text-right">Train เฉลี่ย</th>
                        <th className="text-right">Test ไม้</th>
                        <th className="text-right">Test Win%</th>
                        <th className="text-right">Test เฉลี่ย</th>
                        <th className="text-right">Test รวม</th>
                        <th className="pr-5 text-right">WFE (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wfResult.result.steps.map((st) => (
                        <tr key={st.window.index} className="hover:bg-hover">
                          <td className="pl-5 font-semibold">#{st.window.index + 1}</td>
                          <td className="text-xs tabular-nums text-muted">
                            {formatThaiDate(st.window.testStartTime)} – {formatThaiDate(st.window.testEndTime)}
                          </td>
                          <td className="text-right tabular-nums">{st.inSampleTradesCount}</td>
                          <td className="text-right tabular-nums">{fmtPct(st.inSample.winRate)}</td>
                          <td className={`text-right font-medium tabular-nums ${tone(st.inSample.expectancyR)}`}>
                            {fmtR(st.inSample.expectancyR)}
                          </td>
                          <td className="text-right font-semibold tabular-nums">{st.outOfSampleTradesCount}</td>
                          <td className="text-right tabular-nums">{fmtPct(st.outOfSample.winRate)}</td>
                          <td className={`text-right font-semibold tabular-nums ${tone(st.outOfSample.expectancyR)}`}>
                            {fmtR(st.outOfSample.expectancyR)}
                          </td>
                          <td className="text-right tabular-nums">{fmtR(st.outOfSample.totalR, 1)}</td>
                          <td
                            className={`pr-5 text-right font-semibold tabular-nums ${
                              st.efficiencyPct >= 50 ? 'text-bull' : st.efficiencyPct > 0 ? 'text-warn' : 'text-bear'
                            }`}
                          >
                            {st.efficiencyPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {mpResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="badge bg-bull/15 font-semibold text-bull">Multi-Pair Portfolio</span>
                    <h2 className="text-lg font-semibold leading-tight text-fg">
                      พอร์ตโฟลิโอหลายคู่เงิน — {mpResult.meta.strategyName}
                    </h2>
                  </div>
                  <Meta
                    items={[
                      ['คู่เงิน', mpResult.meta.symbols.join(', ')],
                      ['Timeframe', mpResult.meta.tf],
                      ['Diversification', `${mpResult.result.diversificationRatio}x`],
                      ['ใช้เวลา', `${(mpResult.meta.durationMs / 1000).toFixed(2)} วิ`],
                    ]}
                  />
                </div>
                <button onClick={() => void handleRunMp()} disabled={mpRunning} className="btn btn-sm">
                  <Icon name="play" size={14} />
                  {mpRunning ? 'กำลังรัน…' : 'รันใหม่'}
                </button>
              </div>

              <div className="card grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3 xl:grid-cols-6">
                <Stat
                  label="เทรดรวมทั้งพอร์ต"
                  value={mpResult.result.portfolioStats.trades}
                  sub={`ชนะ ${mpResult.result.portfolioStats.wins} แพ้ ${mpResult.result.portfolioStats.losses}`}
                />
                <Stat
                  label="Win Rate พอร์ต"
                  value={fmtPct(mpResult.result.portfolioStats.winRate)}
                />
                <Stat
                  label="เฉลี่ยต่อไม้"
                  value={fmtR(mpResult.result.portfolioStats.expectancyR)}
                  tone={mpResult.result.portfolioStats.expectancyR > 0 ? 'up' : 'down'}
                />
                <Stat
                  label="ผลตอบแทนรวม"
                  value={fmtR(mpResult.result.portfolioStats.totalR, 1)}
                  tone={mpResult.result.portfolioStats.totalR > 0 ? 'up' : 'down'}
                />
                <Stat
                  label="Max Drawdown พอร์ต"
                  value={`${mpResult.result.portfolioStats.maxDrawdownR.toFixed(1)}R`}
                  sub={`${mpResult.result.portfolioStats.maxDrawdownPct.toFixed(1)}%`}
                />
                <Stat
                  label="Diversification Benefit"
                  value={`${mpResult.result.diversificationRatio}x`}
                  tone={mpResult.result.diversificationRatio > 1.2 ? 'up' : undefined}
                  sub="ลด DD รวมเทียบกับแยกเดี่ยว"
                />
              </div>

              <div className="card p-4">
                <div className="mb-2 flex items-center justify-between text-xs text-muted">
                  <span className="text-[13px] font-semibold text-fg">เส้น Portfolio Equity รวมทุกคู่เงิน</span>
                  <div className="seg">
                    {(['r', 'balance'] as const).map((m) => (
                      <button key={m} onClick={() => setEquityMode(m)} aria-pressed={equityMode === m}>
                        {m === 'r' ? 'R' : 'เงิน'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="h-64">
                  <EquityChart points={mpResult.result.portfolioEquity} splitTime={null} mode={equityMode} />
                </div>
              </div>

              <section className="card overflow-hidden">
                <div className="border-b border-line px-5 py-3">
                  <h3 className="text-[14px] font-semibold text-fg">ผลงานแยกตามคู่เงิน (Symbol Breakdown)</h3>
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th className="pl-5">คู่เงิน</th>
                      <th className="text-right">เทรด</th>
                      <th className="text-right">ชนะ %</th>
                      <th className="text-right">เฉลี่ย / ไม้</th>
                      <th className="text-right">รวม (R)</th>
                      <th className="text-right">Profit Factor</th>
                      <th className="text-right">Max DD</th>
                      <th className="pr-5 text-right">เงินปลายทาง</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mpResult.result.symbolSummaries.map((sym) => (
                      <tr key={sym.symbol} className="hover:bg-hover">
                        <td className="pl-5 font-semibold text-fg">{sym.symbol}</td>
                        <td className="text-right tabular-nums">{sym.tradesCount}</td>
                        <td className="text-right tabular-nums">{fmtPct(sym.winRate)}</td>
                        <td className={`text-right font-medium tabular-nums ${tone(sym.expectancyR)}`}>
                          {fmtR(sym.expectancyR)}
                        </td>
                        <td className="text-right font-semibold tabular-nums">{fmtR(sym.totalR, 1)}</td>
                        <td className="text-right tabular-nums">{sym.profitFactor ? sym.profitFactor.toFixed(2) : '-'}</td>
                        <td className="text-right tabular-nums text-bear">{sym.maxDrawdownR.toFixed(1)}R</td>
                        <td className="pr-5 text-right tabular-nums text-fg">{sym.finalBalance.toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}

          {tuneResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="badge bg-accent/15 text-accent font-semibold">Grid Search</span>
                    <h2 className="text-lg font-semibold leading-tight text-fg">
                      ผลการจูนพารามิเตอร์ — {tuneResult.strategyName}
                    </h2>
                  </div>
                  <Meta
                    items={[
                      ['ตลาด', `${tuneResult.meta.symbol} ${tuneResult.meta.tf}`],
                      ['ชุดค่าผสม', `${tuneResult.testedCombinations} / ${tuneResult.totalCombinations} ชุด`],
                      ['ข้อมูล', `${tuneResult.meta.bars.toLocaleString()} แท่ง`],
                      ['ช่วง', `${tuneResult.meta.from ? formatThaiDate(tuneResult.meta.from) : ''} – ${tuneResult.meta.to ? formatThaiDate(tuneResult.meta.to) : ''}`],
                      ['spread', `${tuneResult.meta.spreadPoints} pt`],
                      ['ใช้เวลา', `${(tuneResult.meta.durationMs / 1000).toFixed(2)} วิ`],
                    ]}
                  />
                </div>
                <button
                  onClick={() => setTuneModalOpen(true)}
                  className="btn btn-sm"
                  title="ปรับเปลี่ยนช่วงค่าและค้นหาใหม่"
                >
                  <Icon name="sliders" size={14} />
                  ปรับเงื่อนไขจูน
                </button>
              </div>

              {/* 🏆 กล่องแชมป์ / ค่าที่ดีที่สุด */}
              {tuneResult.best ? (
                <div className="card border-accent/40 bg-accent/5 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-bold text-fg">🏆 ชุดพารามิเตอร์ที่ดีที่สุด (Rank #1)</span>
                        {tuneResult.best.isSignificant ? (
                          <span className="badge bg-bull/15 text-bull">✓ ผ่านเกณฑ์สถิติ (OOS & ชนะสุ่ม ≥ 90%)</span>
                        ) : (
                          <span className="badge bg-warn/15 text-warn">⚠️ ยังไม่ผ่านเกณฑ์สถิติทั้งหมด</span>
                        )}
                      </div>
                      <div className="font-mono text-sm font-medium text-accent">
                        {tuneResult.best.label}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => applyCombination(tuneResult.best!.combination, false)}
                        className="btn btn-sm"
                        title="โหลดค่านี้ใส่ลงในฟอร์มด้านซ้าย"
                      >
                        นำค่านี้ไปใส่ฟอร์ม
                      </button>
                      <button
                        onClick={() => applyCombination(tuneResult.best!.combination, true)}
                        className="btn btn-sm btn-primary"
                        title="โหลดค่านี้และรัน backtest ละเอียดทันที"
                      >
                        <Icon name="play" size={12} />
                        ใช้ค่านี้และรัน Backtest ทันที
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-4 border-t border-line/60 pt-4 sm:grid-cols-4 xl:grid-cols-7">
                    <Stat label="เทรดทั้งหมด" value={tuneResult.best.stats.trades} sub={`ชนะ ${tuneResult.best.stats.wins} แพ้ ${tuneResult.best.stats.losses}`} />
                    <Stat label="Win Rate" value={fmtPct(tuneResult.best.stats.winRate)} />
                    <Stat
                      label="เฉลี่ยต่อไม้"
                      value={fmtR(tuneResult.best.stats.expectancyR)}
                      tone={tuneResult.best.stats.expectancyR > 0 ? 'up' : tuneResult.best.stats.expectancyR < 0 ? 'down' : undefined}
                    />
                    <Stat
                      label="กำไรรวม"
                      value={fmtR(tuneResult.best.stats.totalR, 1)}
                      tone={tuneResult.best.stats.totalR > 0 ? 'up' : tuneResult.best.stats.totalR < 0 ? 'down' : undefined}
                    />
                    <Stat label="Max Drawdown" value={`${tuneResult.best.stats.maxDrawdownR.toFixed(1)}R`} />
                    <Stat
                      label="Out-of-sample"
                      value={tuneResult.best.outOfSample.trades ? fmtR(tuneResult.best.outOfSample.expectancyR) : '-'}
                      tone={tuneResult.best.outOfSample.expectancyR > 0 ? 'up' : tuneResult.best.outOfSample.expectancyR < 0 ? 'down' : undefined}
                      sub={`${tuneResult.best.outOfSample.trades} เทรด`}
                    />
                    <Stat
                      label="ชนะการสุ่ม"
                      value={tuneResult.best.baseline ? `${tuneResult.best.baseline.percentile.toFixed(0)}%` : '-'}
                      tone={tuneResult.best.baseline && tuneResult.best.baseline.percentile >= 90 ? 'up' : undefined}
                      sub={tuneResult.best.baseline ? `สุ่ม ${tuneResult.best.baseline.runs} รอบ` : 'ไม่ได้สุ่ม'}
                    />
                  </div>
                </div>
              ) : (
                <Note kind="warn">
                  ไม่พบชุดพารามิเตอร์ที่ผ่านเกณฑ์หรือมีสัญญาณเทรดเลย — ลองขยายช่วงตัวแปรหรือเพิ่มช่วงข้อมูล
                </Note>
              )}

              {/* ตารางจัดอันดับ */}
              <section className="card overflow-hidden">
                <div className="border-b border-line px-5 py-3.5">
                  <h3 className="text-[14px] font-semibold text-fg">
                    ตารางเปรียบเทียบทุกชุดค่าผสม (เรียงตามคะแนน Edge + สถิติ)
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    อันดับ 1-8 ด้านบนจะได้รับการสุ่ม Random Baseline เพื่อยืนยันว่ากำไรไม่ได้เกิดจากความบังเอิญ
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="pl-5 text-center w-12">#</th>
                        <th>ชุดพารามิเตอร์</th>
                        <th className="text-right">เทรด</th>
                        <th className="text-right">ชนะ</th>
                        <th className="text-right">เฉลี่ย/ไม้</th>
                        <th className="text-right">รวม</th>
                        <th className="text-right">DD สูงสุด</th>
                        <th className="text-right">out-of-sample</th>
                        <th className="text-right">ชนะสุ่ม</th>
                        <th className="pr-5 text-right">นำไปใช้</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tuneResult.rows.map((row, idx) => {
                        const rank = row.rank ?? idx + 1;
                        return (
                          <tr
                            key={`${rank}-${row.label}`}
                            className={`hover:bg-hover ${rank === 1 ? 'bg-accent/5' : ''}`}
                          >
                            <td className="pl-5 text-center tabular-nums">
                              {rank === 1 ? (
                                <span className="badge bg-bull/20 text-bull font-bold">1</span>
                              ) : (
                                <span className="text-muted text-xs">{rank}</span>
                              )}
                            </td>
                            <td>
                              <div className="font-mono text-xs font-medium text-fg">
                                {row.label}
                              </div>
                              {row.isSignificant && (
                                <span className="text-[10px] text-bull font-medium">✓ ผ่านเกณฑ์สถิติ</span>
                              )}
                            </td>
                            <td className="text-right tabular-nums">{row.stats.trades}</td>
                            <td className="text-right tabular-nums">
                              {row.stats.trades ? fmtPct(row.stats.winRate) : '-'}
                            </td>
                            <td className={`text-right font-medium tabular-nums ${tone(row.stats.expectancyR)}`}>
                              {row.stats.trades ? fmtR(row.stats.expectancyR) : '-'}
                            </td>
                            <td className={`text-right tabular-nums ${tone(row.stats.totalR)}`}>
                              {row.stats.trades ? fmtR(row.stats.totalR, 1) : '-'}
                            </td>
                            <td className="text-right tabular-nums text-muted">
                              {row.stats.trades ? `${row.stats.maxDrawdownR.toFixed(1)}R` : '-'}
                            </td>
                            <td className={`text-right tabular-nums ${tone(row.outOfSample.expectancyR)}`}>
                              {row.outOfSample.trades
                                ? `${fmtR(row.outOfSample.expectancyR)} (${row.outOfSample.trades})`
                                : '-'}
                            </td>
                            <td className="text-right tabular-nums">
                              {row.baseline ? `${row.baseline.percentile.toFixed(0)}%` : '-'}
                            </td>
                            <td className="pr-5 text-right">
                              <button
                                onClick={() => applyCombination(row.combination, false)}
                                className="btn btn-sm text-xs hover:border-accent hover:text-accent"
                                title="นำค่าชุดนี้ไปใส่ในฟอร์ม"
                              >
                                เลือกใช้
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {single && r && v && (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold leading-tight text-fg">{single.meta.strategyName}</h2>
                  <Meta
                    items={[
                      ['ตลาด', `${single.meta.symbol} ${single.meta.tf}`],
                      ['ข้อมูล', `${single.meta.bars.toLocaleString()} แท่ง`],
                      ['ช่วง', `${single.meta.from ? formatThaiDate(single.meta.from) : ''} – ${single.meta.to ? formatThaiDate(single.meta.to) : ''}`],
                      ['สัญญาณ', `${single.meta.signals} (ข้าม ${r.skipped})`],
                      ...(r.skippedCost > 0 ? [['ข้ามเพราะต้นทุน', `${r.skippedCost} ไม้`] as [string, string]] : []),
                      ['spread', `${single.meta.spreadPoints} pt`],
                      ['swap', single.meta.swapLong !== undefined ? `Buy ${single.meta.swapLong} / Sell ${single.meta.swapShort} pt` : 'ไม่คิด'],
                      ['แยก SL/TP ด้วย M1', single.meta.fineData ? 'มี' : 'ไม่มี'],
                    ]}
                  />
                </div>
                {onOpenChart && (
                  <button onClick={() => onOpenChart(single.meta.symbol, single.meta.tf)} className="btn btn-sm ml-auto">
                    <Icon name="chart" size={14} />
                    เปิดกราฟ
                  </button>
                )}
              </div>

              <Note kind={v.tone === 'good' ? 'ok' : v.tone}>{v.text}</Note>

              <div className="card grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-4 xl:grid-cols-8">
                <Stat label="เทรด" value={r.stats.trades} sub={`buy ${r.stats.longs} / sell ${r.stats.shorts}`} />
                <Stat label="ชนะ" value={r.stats.trades ? fmtPct(r.stats.winRate) : '-'} sub={`${r.stats.wins} ชนะ ${r.stats.losses} แพ้`} />
                <Stat
                  label="เฉลี่ยต่อไม้"
                  value={r.stats.trades ? fmtR(r.stats.expectancyR) : '-'}
                  tone={r.stats.expectancyR > 0 ? 'up' : r.stats.expectancyR < 0 ? 'down' : undefined}
                  sub={`ชนะ ${fmtR(r.stats.avgWinR, 1)} แพ้ ${fmtR(r.stats.avgLossR, 1)}${r.stats.totalSwapR ? ` · swap ${fmtR(r.stats.totalSwapR, 2)}R` : ''}`}
                />
                <Stat label="รวม" value={fmtR(r.stats.totalR, 1)} tone={r.stats.totalR > 0 ? 'up' : r.stats.totalR < 0 ? 'down' : undefined} />
                <Stat label="Profit factor" value={pf(r.stats)} />
                <Stat label="DD สูงสุด" value={`${r.stats.maxDrawdownR.toFixed(1)}R`} sub={`${r.stats.maxDrawdownPct.toFixed(1)}% ของเงิน`} />
                <Stat label="แพ้ติดกัน" value={r.stats.maxConsecLosses} sub={`ถือเฉลี่ย ${r.stats.avgBarsHeld.toFixed(0)} แท่ง`} />
                <Stat
                  label="เงิน"
                  value={r.stats.finalBalance.toFixed(0)}
                  tone={r.stats.finalBalance > s.balance ? 'up' : r.stats.finalBalance < s.balance ? 'down' : undefined}
                  sub={`เริ่ม ${s.balance} เสี่ยง ${s.riskPct}%`}
                />
              </div>

              <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
                <div className="card p-4">
                  <div className="mb-2 flex items-center gap-3 text-xs text-muted">
                    <span className="text-[13px] font-semibold text-fg">เส้น equity</span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-0.5 w-3 rounded bg-[#6ea8fe]" />
                      in-sample
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-0.5 w-3 rounded bg-[#f5b94a]" />
                      out-of-sample
                    </span>
                    <div className="seg ml-auto">
                      {(['r', 'balance'] as const).map((m) => (
                        <button key={m} onClick={() => setEquityMode(m)} aria-pressed={equityMode === m}>
                          {m === 'r' ? 'R' : 'เงิน'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="h-64">
                    <EquityChart points={r.equity} splitTime={r.splitTime} mode={equityMode} />
                  </div>
                </div>

                <div className="card space-y-4 p-4">
                  <div>
                    <div className="mb-1 text-[13px] font-semibold text-fg">ช่วงข้อมูล</div>
                    <table className="table">
                      <thead>
                        <tr>
                          <th className="pl-0" />
                          <th className="text-right">เทรด</th>
                          <th className="text-right">ชนะ</th>
                          <th className="text-right">เฉลี่ย</th>
                          <th className="pr-0 text-right">PF</th>
                        </tr>
                      </thead>
                      <tbody>
                        <StatsRow label="in-sample" s={r.inSample} />
                        <StatsRow label="out-of-sample" s={r.outOfSample} />
                      </tbody>
                    </table>
                    {r.splitTime && <p className="mt-1 text-xs text-faint">out-of-sample เริ่ม {formatThaiTime(r.splitTime)}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Stat label="buy เฉลี่ย" value={r.stats.longs ? fmtR(r.stats.longExpectancyR) : '-'} />
                    <Stat label="sell เฉลี่ย" value={r.stats.shorts ? fmtR(r.stats.shortExpectancyR) : '-'} />
                  </div>
                  <p className="text-xs text-muted">
                    ออกที่ TP {exitCounts.tp} ไม้ · SL {exitCounts.sl} ไม้
                    {exitCounts.time ? ` · ครบเวลา ${exitCounts.time}` : ''}
                    {exitCounts.eod ? ` · ข้อมูลหมด ${exitCounts.eod}` : ''}
                  </p>
                  {r.baseline && r.baseline.runs > 0 && (
                    <div>
                      <div className="mb-1 text-[13px] font-semibold text-fg">เทียบกับเข้าแบบสุ่ม</div>
                      <BaselineBar base={r.baseline} value={r.stats.expectancyR} />
                    </div>
                  )}
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                  <span className="text-[13px] font-semibold text-fg">รายการเทรด</span>
                  <span className="text-xs text-muted">คลิกแถวเพื่อดูบนกราฟ</span>
                  <div className="seg ml-auto">
                    {(
                      [
                        ['all', 'ทั้งหมด'],
                        ['long', 'buy'],
                        ['short', 'sell'],
                        ['win', 'ชนะ'],
                        ['loss', 'แพ้'],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        aria-pressed={filter === k}
                        onClick={() => {
                          setFilter(k);
                          setSelected(null);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th className="pl-5">เข้า (เวลาไทย)</th>
                      <th />
                      <th className="text-right">ราคาเข้า</th>
                      <th className="text-right">SL</th>
                      <th className="text-right">TP</th>
                      <th className="text-right">ออก</th>
                      <th className="text-right">R</th>
                      <th className="pr-5">เหตุผล</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.slice(0, shown).map((t, k) => (
                      <tr key={`${t.entryIndex}-${k}`} onClick={() => setSelected(k)} className="cursor-pointer hover:bg-hover">
                        <td className="pl-5 tabular-nums text-muted">{formatThaiTime(t.entryTime)}</td>
                        <td>
                          <span className={`badge ${t.direction === 'long' ? 'bg-bull/12 text-bull' : 'bg-bear/12 text-bear'}`}>
                            {t.direction === 'long' ? 'BUY' : 'SELL'}
                          </span>
                        </td>
                        <td className="text-right tabular-nums">{t.entry.toFixed(digits)}</td>
                        <td className="text-right tabular-nums text-muted">{t.sl.toFixed(digits)}</td>
                        <td className="text-right tabular-nums text-muted">{t.tp.toFixed(digits)}</td>
                        <td className="text-right tabular-nums">
                          {t.exit.toFixed(digits)} <span className="text-xs text-faint">{t.exitReason.toUpperCase()}</span>
                        </td>
                        <td className={`text-right font-medium tabular-nums ${t.r > 0 ? 'text-bull' : 'text-bear'}`}>
                          <div>{fmtR(t.r)}</div>
                          {t.holdingNights && t.holdingNights > 0 ? (
                            <div
                              className="text-[11px] font-normal text-muted"
                              title={`ถือ ${t.holdingNights} คืน (คิด ${t.effectiveNights} คืน) ${t.swapR !== undefined ? `Swap: ${fmtR(t.swapR)}` : ''}`}
                            >
                              {t.holdingNights} คืน ({t.swapR !== undefined && t.swapR > 0 ? '+' : ''}{t.swapR !== undefined ? fmtR(t.swapR) : ''})
                            </div>
                          ) : null}
                        </td>
                        <td className="max-w-[26rem] truncate pr-5 text-muted" title={t.reason}>
                          {t.reason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {trades.length > shown && (
                  <div className="border-t border-line p-3">
                    <button onClick={() => setShown((n) => n + 500)} className="btn w-full">
                      แสดงเพิ่มอีก {trades.length - shown} รายการ
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </main>

      {sel && single && (
        <TradePreview
          symbol={single.meta.symbol}
          tf={single.meta.tf}
          digits={digits}
          trade={{
            ...sel,
            title: `${single.meta.symbol} ${single.meta.tf}`,
            subtitle: `${sel.reason}${sel.holdingNights ? ` · ถือ ${sel.holdingNights} คืน (Swap: ${sel.swapR !== undefined && sel.swapR > 0 ? '+' : ''}${sel.swapR !== undefined ? fmtR(sel.swapR) : ''})` : ''}`,
          }}
          onClose={() => setSelected(null)}
          onPrev={selected! > 0 ? () => setSelected((k) => (k ?? 1) - 1) : undefined}
          onNext={selected! < trades.length - 1 ? () => setSelected((k) => (k ?? 0) + 1) : undefined}
        />
      )}

      {tuneModalOpen && strat && (
        <TuneModal
          isOpen={tuneModalOpen}
          onClose={() => setTuneModalOpen(false)}
          strategyId={strat.id}
          strategyName={strat.name}
          symbol={s.symbol}
          tf={s.tf}
          availableParams={strat.params}
          onRun={handleRunTune}
          running={tuning}
        />
      )}
    </div>
  );
}
