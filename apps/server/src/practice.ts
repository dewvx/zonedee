import { randomUUID } from 'node:crypto';
import {
  PRACTICE,
  PRACTICE_REASONS,
  PRACTICE_STOCK,
  TIMEFRAME_MS,
  calcPosition,
  isBucketClosed,
  practiceFacts,
  practiceMarket,
  practiceSummary,
  scorePractice,
  scoreStockPractice,
  stockSize,
  stockStarts,
  type BacktestOptions,
  type Candle,
  type ContractSpec,
  type PracticeDecision,
  type PracticeMarket,
  type PracticeRecord,
  type PracticeSummary,
  type StockTimeframe,
  type Timeframe,
} from '@zonedee/core';
import { TYPICAL_SPREAD_POINTS } from './backtest';
import { staticContract } from './contract';
import type { JournalEntry, JournalStore } from './journal';
import type { CandleStore } from './store';
import type { SymbolConfig } from './symbols';
import { forexDays } from './weekly/facts';

export class PracticeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface PracticeRound {
  id: string;
  market: 'forex';
  symbol: string;
  tf: Timeframe;
  digits: number;
  /** จบที่จุดหยุด — ห้ามมีแท่งหลังจากนั้น */
  candles: Candle[];
  spec: ContractSpec;
  spreadPoints: number;
}

/** ข้อหุ้น: ไม่บอกชื่อหุ้น และเวลาของแท่งเป็นวันที่สมมติ จนกว่าจะยืนยันไม้ */
export interface StockRound {
  id: string;
  market: 'stock';
  tf: StockTimeframe;
  digits: number;
  candles: Candle[];
}

export interface PracticeSubmit {
  id?: unknown;
  decision?: unknown;
  reasons?: unknown;
  note?: unknown;
  sl?: unknown;
  tp?: unknown;
  balance?: unknown;
}

export interface PracticeResult {
  entry: JournalEntry;
  /** ราคาหลังจุดหยุด */
  future: Candle[];
  summary: PracticeSummary;
  /** เฉลยของข้อหุ้น: ชื่อ และแท่งก่อนจุดหยุดพร้อมวันที่จริง */
  reveal?: { symbol: string; name: string; candles: Candle[] };
}

export type PracticeService = ReturnType<typeof createPracticeService>;

const ID = /^([A-Z]{6}):(H1|H4|D1):(\d{12,14}):[a-z0-9]{6,12}$/;
/** รหัสข้อหุ้น — สุ่มล้วน ไม่มีคำใบ้ */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** หาจุดที่มีราคาครบทั้งก่อนและหลังไม่เจอในกี่ครั้ง = ข้อมูลไม่พอ */
const TRIES = 25;
const DAY_CACHE_MS = 60 * 60_000;
/** ข้อหุ้นที่ยังไม่ยืนยัน จำไว้ได้กี่ข้อ */
const PENDING_MAX = 50;
const FAKE_START = Date.UTC(2000, 0, 3);

export function createPracticeService(deps: {
  store: CandleStore;
  journal: JournalStore;
  findSymbol: (symbol: string) => SymbolConfig | undefined;
  /** ทุก symbol ในแอป — ใช้เลือกหุ้นมาสุ่ม */
  listSymbols: () => SymbolConfig[];
  now?: () => number;
  random?: () => number;
}) {
  const { store, journal } = deps;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const { historyBars, futureBars } = PRACTICE;
  const cache = new Map<string, { at: number; candles: Candle[] }>();

  /** แท่งวันแบบเดียวกับแผนสัปดาห์ (ตัด 17:00 นิวยอร์ก) */
  function days(symbol: string): Candle[] {
    const hit = cache.get(symbol);
    if (hit && now() - hit.at < DAY_CACHE_MS) return hit.candles;
    const candles = forexDays(store, symbol, now(), 6000);
    cache.set(symbol, { at: now(), candles });
    return candles;
  }

  function config(symbol: unknown, tf: unknown): { cfg: SymbolConfig; tf: Timeframe } {
    const cfg = deps.findSymbol(String(symbol ?? '').toUpperCase());
    if (!cfg || !PRACTICE.symbols.includes(cfg.symbol)) throw new PracticeError(`ฝึกได้เฉพาะ ${PRACTICE.symbols.join(', ')}`);
    if (!PRACTICE.timeframes.includes(tf as Timeframe)) throw new PracticeError(`ฝึกได้เฉพาะ ${PRACTICE.timeframes.join(', ')}`);
    return { cfg, tf: tf as Timeframe };
  }

  /** แท่งก่อนถึงจุดหยุด (รวมแท่งที่เวลา time) และหลังจากนั้น */
  function around(symbol: string, tf: Timeframe, time: number): { before: Candle[]; after: Candle[] } {
    if (tf === 'D1') {
      const all = days(symbol);
      const i = all.findIndex((c) => c.time > time);
      const cut = i < 0 ? all.length : i;
      return { before: all.slice(Math.max(0, cut - historyBars), cut), after: all.slice(cut, cut + futureBars) };
    }
    return {
      before: store.latest(symbol, tf, historyBars, time + 1),
      after: store.after(symbol, tf, time + 1, futureBars).filter((c) => isBucketClosed(c.time, tf, now())),
    };
  }

  function costs(cfg: SymbolConfig, tf: Timeframe, price: number) {
    const { spec } = staticContract(cfg, price);
    const point = 10 ** -cfg.digits;
    const spreadPoints = TYPICAL_SPREAD_POINTS[cfg.symbol] ?? 0;
    const opts: BacktestOptions = {
      tf,
      spread: spreadPoints * point,
      swap:
        spec.swapLong !== undefined && spec.swapShort !== undefined
          ? { swapLong: spec.swapLong, swapShort: spec.swapShort, swapMode: spec.swapMode ?? 'points', swap3Day: spec.swap3Day ?? 3, digits: cfg.digits, point }
          : undefined,
    };
    return { spec, spreadPoints, opts };
  }

  const summary = (market: PracticeMarket = 'forex') =>
    practiceSummary(journal.list().flatMap((e) => (e.practice && practiceMarket(e.practice) === market ? [e.practice] : [])));

  /** ตรวจส่วนที่ทุกตลาดใช้เหมือนกัน */
  function parseChoice(input: PracticeSubmit) {
    const decision = input.decision as PracticeDecision;
    if (decision !== 'long' && decision !== 'short' && decision !== 'skip') throw new PracticeError('เลือกซื้อ ขาย หรือไม่เทรดก่อน');
    const list = PRACTICE_REASONS[decision === 'skip' ? 'skip' : 'enter'];
    const reasons = list.filter((r) => Array.isArray(input.reasons) && input.reasons.includes(r.id));
    if (reasons.length === 0) throw new PracticeError('เลือกเหตุผลอย่างน้อย 1 ข้อ');
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) : '';
    if (reasons.some((r) => r.id === 'other') && !note) throw new PracticeError('เลือก "อื่นๆ" แล้วช่วยพิมพ์เหตุผลสั้นๆ');
    return {
      decision,
      reasons: reasons.map((r) => r.id),
      text: { strategy: reasons[0]!.label, setup: [reasons.map((r) => r.label).join(' · '), note].filter(Boolean).join('\n') },
    };
  }

  function parsePrices(input: PracticeSubmit, long: boolean, close: number, digits: number) {
    const price = (v: unknown, name: string) => {
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new PracticeError(`วาง${name}ก่อน`);
      return Number(v.toFixed(digits));
    };
    const sl = price(input.sl, 'จุดผิดทาง (SL)');
    const tp = price(input.tp, 'เป้า (TP)');
    if (long ? sl >= close : sl <= close) throw new PracticeError(`${long ? 'ซื้อ' : 'ขาย'}แล้วจุดผิดทางต้องอยู่${long ? 'ใต้' : 'เหนือ'}ราคาเข้า`);
    if (long ? tp <= close : tp >= close) throw new PracticeError(`${long ? 'ซื้อ' : 'ขาย'}แล้วเป้าต้องอยู่${long ? 'เหนือ' : 'ใต้'}ราคาเข้า`);
    return { sl, tp };
  }

  // ── หุ้น (D21) ────────────────────────────────────────────────────────
  interface StockSeries {
    cfg: SymbolConfig;
    candles: Candle[];
    starts: number[];
  }
  const stockCache = new Map<string, { at: number; series: StockSeries }>();
  /** ข้อที่ส่งไปแล้วแต่ยังไม่ยืนยัน — ชื่อหุ้นและวันที่อยู่ที่นี่ที่เดียว */
  const pending = new Map<string, { symbol: string; tf: StockTimeframe; time: number }>();

  function stockSeries(cfg: SymbolConfig, tf: StockTimeframe): StockSeries {
    const key = `${cfg.symbol}:${tf}`;
    const hit = stockCache.get(key);
    if (hit && now() - hit.at < DAY_CACHE_MS) return hit.series;
    const candles = store.latest(cfg.symbol, tf, 20_000).filter((c) => isBucketClosed(c.time, tf, now()));
    const series = { cfg, candles, starts: stockStarts(candles, tf) };
    stockCache.set(key, { at: now(), series });
    return series;
  }

  function stockRound(tfIn: unknown): StockRound {
    const tf = PRACTICE_STOCK.timeframes.find((t) => t === tfIn);
    if (!tf) throw new PracticeError(`ฝึกหุ้นได้เฉพาะ ${PRACTICE_STOCK.timeframes.join(', ')}`);
    const usable = deps
      .listSymbols()
      .filter((c) => c.market === 'us-stock')
      .map((c) => stockSeries(c, tf))
      .filter((s) => s.starts.length >= PRACTICE_STOCK.minStarts[tf]);
    if (usable.length === 0) throw new PracticeError(`ราคาหุ้น ${tf} ในเครื่องยังไม่พอสำหรับฝึก — กดอัปเดตหุ้นในหน้ากราฟก่อน`, 503);
    const { cfg, candles, starts } = usable[Math.floor(random() * usable.length)]!;
    const stop = starts[Math.floor(random() * starts.length)]!;
    const id = randomUUID();
    pending.set(id, { symbol: cfg.symbol, tf, time: candles[stop]!.time });
    if (pending.size > PENDING_MAX) pending.delete(pending.keys().next().value!);
    return {
      id,
      market: 'stock',
      tf,
      digits: cfg.digits,
      candles: candles.slice(stop + 1 - PRACTICE_STOCK.bars[tf].history, stop + 1).map((c, i) => ({ ...c, time: FAKE_START + i * TIMEFRAME_MS[tf], volume: 0 })),
    };
  }

  function stockSubmit(id: string, input: PracticeSubmit): PracticeResult {
    const saved = journal.findPractice(id);
    const q = saved ? { symbol: saved.symbol, tf: saved.tf as StockTimeframe, time: saved.signalTime! } : pending.get(id);
    if (!q) throw new PracticeError('ไม่รู้จักข้อนี้ อาจเพราะแอปเปิดใหม่ระหว่างทำ กดเริ่มข้อใหม่');
    const { tf } = q;
    const cfg = deps.findSymbol(q.symbol);
    const series = cfg && stockSeries(cfg, tf);
    const stop = series ? series.candles.findIndex((c) => c.time === q.time) : -1;
    if (!series || stop < 0) throw new PracticeError('ไม่เจอราคาของข้อนี้ กดเริ่มข้อใหม่');
    const { candles } = series;
    const { history, future } = PRACTICE_STOCK.bars[tf];
    const before = candles.slice(Math.max(0, stop + 1 - history), stop + 1);
    const done = (entry: JournalEntry): PracticeResult => {
      pending.delete(id);
      return {
        entry,
        future: candles.slice(stop + 1, stop + 1 + future),
        summary: summary('stock'),
        reveal: { symbol: series.cfg.symbol, name: series.cfg.description, candles: before },
      };
    };
    if (saved) return done(saved);

    if (input.decision === 'short') throw new PracticeError('หุ้นฝึกได้แค่ซื้อหรือไม่ซื้อ เพราะ Dime ขายก่อนซื้อไม่ได้');
    const { decision, reasons, text } = parseChoice(input);
    const last = before.at(-1)!;
    const record: PracticeRecord = { roundId: id, market: 'stock', decision, reasons, r: null, costR: null, coinR: null, exitReason: null, facts: null };
    const common = { symbol: series.cfg.symbol, tf, signalTime: last.time, ...text };
    if (decision === 'skip') return done(journal.createPractice({ ...common, status: 'cancelled', entryTime: last.time }, record));

    const { sl, tp } = parsePrices(input, true, last.close, series.cfg.digits);
    const order = { direction: 'long' as const, entry: last.close, sl, tp };
    const { trade, costR, coinR } = scoreStockPractice(candles, stop, order, tf, random);
    const balance = typeof input.balance === 'number' && input.balance > 0 ? input.balance : PRACTICE_STOCK.balance;
    const price = (v: number | undefined) => (v === undefined ? null : Number(v.toFixed(series.cfg.digits)));
    return done(
      journal.createPractice(
        {
          ...common,
          direction: 'long',
          status: trade ? 'closed' : 'cancelled',
          entryTime: trade?.entryTime ?? last.time,
          entryPrice: price(trade?.entry),
          sl,
          tp,
          lots: stockSize(balance, last.close, sl).shares,
          exitTime: trade?.exitTime ?? null,
          exitPrice: price(trade?.exit),
        },
        { ...record, r: trade?.r ?? null, costR, coinR, exitReason: trade?.exitReason ?? null, facts: practiceFacts(before, order) },
      ),
    );
  }

  return {
    summary,
    stockRound,

    /** สุ่มจุดในอดีต — ส่งแค่แท่งถึงจุดหยุด */
    round(symbol: unknown, tfIn: unknown): PracticeRound {
      const { cfg, tf } = config(symbol, tfIn);
      const ms = TIMEFRAME_MS[tf];
      const d1 = tf === 'D1' ? days(cfg.symbol) : null;
      const range = d1 ? (d1.length ? { first: d1[0]!.time, last: d1.at(-1)!.time } : null) : store.seriesRange(cfg.symbol, tf);
      if (range)
        for (let k = 0; k < TRIES; k++) {
          const lo = range.first + historyBars * ms;
          const hi = range.last - futureBars * ms;
          if (hi <= lo) break;
          const { before, after } = around(cfg.symbol, tf, Math.floor(lo + random() * (hi - lo)));
          if (before.length < historyBars || after.length < futureBars) continue;
          const last = before.at(-1)!;
          const { spec, spreadPoints } = costs(cfg, tf, last.close);
          const nonce = random().toString(36).slice(2, 12).padEnd(6, '0');
          return { id: `${cfg.symbol}:${tf}:${last.time}:${nonce}`, market: 'forex', symbol: cfg.symbol, tf, digits: cfg.digits, candles: before, spec, spreadPoints };
        }
      throw new PracticeError(`ราคา ${cfg.symbol} ${tf} ในเครื่องยังไม่พอสำหรับฝึก — เปิด MT5 แล้วกดอัปเดตในหน้ากราฟก่อน`, 503);
    },

    /** ยืนยันไม้: คิดผล บันทึก แล้วค่อยส่งราคาหลังจุดหยุด · ส่งซ้ำได้รายการเดิม */
    submit(input: PracticeSubmit): PracticeResult {
      const id = String(input.id ?? '');
      if (UUID.test(id)) return stockSubmit(id, input);
      const m = ID.exec(id);
      if (!m) throw new PracticeError('ไม่รู้จักข้อนี้ กดเริ่มข้อใหม่');
      const { cfg, tf } = config(m[1], m[2]);
      const { before, after } = around(cfg.symbol, tf, Number(m[3]));
      const last = before.at(-1);
      if (!last || last.time !== Number(m[3]) || after.length === 0) throw new PracticeError('ไม่เจอราคาของข้อนี้ กดเริ่มข้อใหม่');

      const saved = journal.findPractice(id);
      if (saved) return { entry: saved, future: after, summary: summary() };

      const { decision, reasons, text } = parseChoice(input);
      const record: PracticeRecord = { roundId: id, market: 'forex', decision, reasons, r: null, costR: null, coinR: null, exitReason: null, facts: null };
      const common = {
        symbol: cfg.symbol,
        tf,
        signalTime: last.time,
        ...text,
      };
      if (decision === 'skip') {
        const entry = journal.createPractice({ ...common, status: 'cancelled', entryTime: last.time }, record);
        return { entry, future: after, summary: summary() };
      }

      const { sl, tp } = parsePrices(input, decision === 'long', last.close, cfg.digits);
      const order = { direction: decision, entry: last.close, sl, tp };
      const { spec, spreadPoints, opts } = costs(cfg, tf, last.close);
      const { trade, costR, coinR } = scorePractice([...before, ...after], before.length - 1, order, opts);
      const balance = typeof input.balance === 'number' && input.balance > 0 ? input.balance : PRACTICE.balance;
      const size = calcPosition({ spec, balance, riskPct: PRACTICE.riskPct, entry: last.close, sl, spreadPoints });
      const entry = journal.createPractice(
        {
          ...common,
          direction: decision,
          status: trade ? 'closed' : 'cancelled',
          entryTime: trade?.entryTime ?? last.time,
          entryPrice: trade ? Number(trade.entry.toFixed(cfg.digits)) : null,
          sl,
          tp,
          lots: size.valid ? size.lots : null,
          exitTime: trade?.exitTime ?? null,
          exitPrice: trade ? Number(trade.exit.toFixed(cfg.digits)) : null,
        },
        { ...record, r: trade?.r ?? null, costR, coinR, exitReason: trade?.exitReason ?? null, facts: practiceFacts(before, order) },
      );
      return { entry, future: after, summary: summary() };
    },
  };
}
