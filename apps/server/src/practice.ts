import {
  PRACTICE,
  PRACTICE_REASONS,
  TIMEFRAME_MS,
  calcPosition,
  isBucketClosed,
  practiceFacts,
  practiceSummary,
  scorePractice,
  type BacktestOptions,
  type Candle,
  type ContractSpec,
  type PracticeDecision,
  type PracticeRecord,
  type PracticeSummary,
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
  symbol: string;
  tf: Timeframe;
  digits: number;
  /** จบที่จุดหยุด — ห้ามมีแท่งหลังจากนั้น */
  candles: Candle[];
  spec: ContractSpec;
  spreadPoints: number;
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
}

export type PracticeService = ReturnType<typeof createPracticeService>;

const ID = /^([A-Z]{6}):(H1|H4|D1):(\d{12,14}):[a-z0-9]{6,12}$/;
/** หาจุดที่มีราคาครบทั้งก่อนและหลังไม่เจอในกี่ครั้ง = ข้อมูลไม่พอ */
const TRIES = 25;
const DAY_CACHE_MS = 60 * 60_000;

export function createPracticeService(deps: {
  store: CandleStore;
  journal: JournalStore;
  findSymbol: (symbol: string) => SymbolConfig | undefined;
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

  const summary = () => practiceSummary(journal.list().flatMap((e) => (e.practice ? [e.practice] : [])));

  return {
    summary,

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
          return { id: `${cfg.symbol}:${tf}:${last.time}:${nonce}`, symbol: cfg.symbol, tf, digits: cfg.digits, candles: before, spec, spreadPoints };
        }
      throw new PracticeError(`ราคา ${cfg.symbol} ${tf} ในเครื่องยังไม่พอสำหรับฝึก — เปิด MT5 แล้วกดอัปเดตในหน้ากราฟก่อน`, 503);
    },

    /** ยืนยันไม้: คิดผล บันทึก แล้วค่อยส่งราคาหลังจุดหยุด · ส่งซ้ำได้รายการเดิม */
    submit(input: PracticeSubmit): PracticeResult {
      const id = String(input.id ?? '');
      const m = ID.exec(id);
      if (!m) throw new PracticeError('ไม่รู้จักข้อนี้ กดเริ่มข้อใหม่');
      const { cfg, tf } = config(m[1], m[2]);
      const { before, after } = around(cfg.symbol, tf, Number(m[3]));
      const last = before.at(-1);
      if (!last || last.time !== Number(m[3]) || after.length === 0) throw new PracticeError('ไม่เจอราคาของข้อนี้ กดเริ่มข้อใหม่');

      const saved = journal.findPractice(id);
      if (saved) return { entry: saved, future: after, summary: summary() };

      const decision = input.decision as PracticeDecision;
      if (decision !== 'long' && decision !== 'short' && decision !== 'skip') throw new PracticeError('เลือกซื้อ ขาย หรือไม่เทรดก่อน');
      const list = PRACTICE_REASONS[decision === 'skip' ? 'skip' : 'enter'];
      const reasons = list.filter((r) => Array.isArray(input.reasons) && input.reasons.includes(r.id));
      if (reasons.length === 0) throw new PracticeError('เลือกเหตุผลอย่างน้อย 1 ข้อ');
      const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) : '';
      if (reasons.some((r) => r.id === 'other') && !note) throw new PracticeError('เลือก "อื่นๆ" แล้วช่วยพิมพ์เหตุผลสั้นๆ');

      const record: PracticeRecord = { roundId: id, decision, reasons: reasons.map((r) => r.id), r: null, costR: null, coinR: null, exitReason: null, facts: null };
      const common = {
        symbol: cfg.symbol,
        tf,
        signalTime: last.time,
        strategy: reasons[0]!.label,
        setup: [reasons.map((r) => r.label).join(' · '), note].filter(Boolean).join('\n'),
      };
      if (decision === 'skip') {
        const entry = journal.createPractice({ ...common, status: 'cancelled', entryTime: last.time }, record);
        return { entry, future: after, summary: summary() };
      }

      const price = (v: unknown, name: string) => {
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new PracticeError(`วาง${name}ก่อน`);
        return Number(v.toFixed(cfg.digits));
      };
      const sl = price(input.sl, 'จุดผิดทาง (SL)');
      const tp = price(input.tp, 'เป้า (TP)');
      const long = decision === 'long';
      if (long ? sl >= last.close : sl <= last.close) throw new PracticeError(`${long ? 'ซื้อ' : 'ขาย'}แล้วจุดผิดทางต้องอยู่${long ? 'ใต้' : 'เหนือ'}ราคาเข้า`);
      if (long ? tp <= last.close : tp >= last.close) throw new PracticeError(`${long ? 'ซื้อ' : 'ขาย'}แล้วเป้าต้องอยู่${long ? 'เหนือ' : 'ใต้'}ราคาเข้า`);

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
