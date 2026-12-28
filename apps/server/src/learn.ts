import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  TIMEFRAME_MS,
  VARIANTS,
  allLessonStates,
  bucketStart,
  createRng,
  generateSampleCandles,
  isBucketClosed,
  isLessonId,
  makeQuestion,
  pickDaily,
  seedFromString,
  type Candle,
  type LearnQuestion,
  type LearnRecord,
  type LessonId,
  type LessonState,
  type QuestionInput,
  type Timeframe,
} from '@zonedee/core';
import { TYPICAL_SPREAD_POINTS } from './backtest';
import { staticContract } from './contract';
import type { CandleStore } from './store';
import type { SymbolConfig } from './symbols';
import { forexDays } from './weekly/facts';
import { weekEnd } from './weekly/week';

export class LearnError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** วิธีสุ่มจุดในอดีต */
const PICK = {
  /** แท่งที่ใช้คำนวณต่อข้อ (รวมแท่งก่อนหน้าที่ไม่แสดง) */
  bars: 600,
  minBars: 200,
  /** ลองกี่จุดต่อ symbol ก่อนเปลี่ยนตัว */
  tries: 50,
  /** อ่าน H1/H4 ทีละก้อน แล้วสุ่มจุดในก้อน — ไม่ต้องโหลดทั้งประวัติ */
  chunk: 3000,
  cacheMs: 60 * 60_000,
  /** โอกาสที่จะลองทอง/forex ก่อนหุ้น (ตัวอย่างในบทเรียนที่ใส่ seed ใช้ทอง/forex ก่อนเสมอ) */
  forexFirst: 0.65,
  /** แท่งก่อนสัปดาห์ที่ดูผล (บท 15) */
  weekContext: 40,
};

const FOREX = ['XAUUSD', 'EURUSD'];
/** TF ของกราฟแต่ละบท — บทที่ต้องใช้อ่านแผนสัปดาห์ใช้ D1 */
const TFS: Record<Exclude<LessonId, 'streak'>, Timeframe[]> = {
  candle: ['H1', 'H4', 'D1'],
  timeframe: ['H1'],
  trend: ['D1'],
  zones: ['D1'],
  cost: ['D1'],
  r: ['D1'],
  size: ['D1'],
  structure: ['H1', 'H4', 'D1'],
  sweep: ['H1', 'H4', 'D1'],
  fvg: ['H1', 'H4', 'D1'],
  sma: ['D1'],
  rsi: ['D1'],
  atr: ['D1'],
  plan: ['D1'],
  stock: ['D1'],
  proof: ['D1'],
};

export interface LearnDeps {
  store: CandleStore;
  dbPath: string;
  symbols: () => SymbolConfig[];
  now?: () => number;
}

export type QuestionResponse = LearnQuestion & {
  /** true = กราฟจำลอง (ยังไม่มีข้อมูลจริงในเครื่อง) */
  sample: boolean;
};

export type LearnService = ReturnType<typeof createLearnService>;

export function createLearnService(deps: LearnDeps) {
  const now = deps.now ?? Date.now;
  if (deps.dbPath !== ':memory:') mkdirSync(dirname(deps.dbPath), { recursive: true });
  const db = new DatabaseSync(deps.dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS learn_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, lesson TEXT NOT NULL, correct INTEGER, detail TEXT NOT NULL
    );
  `);
  const cache = new Map<string, { at: number; candles: Candle[] }>();

  /** แท่ง D1 ที่ปิดแล้วทั้งหมด (forex ตัดวันแบบเดียวกับแผนสัปดาห์) */
  function days(cfg: SymbolConfig): Candle[] {
    const hit = cache.get(cfg.symbol);
    if (hit && now() - hit.at < PICK.cacheMs) return hit.candles;
    const candles =
      cfg.market === 'forex'
        ? forexDays(deps.store, cfg.symbol, now(), 6000)
        : deps.store.latest(cfg.symbol, 'D1', 6000).filter((c) => isBucketClosed(c.time, 'D1', now()));
    cache.set(cfg.symbol, { at: now(), candles });
    return candles;
  }

  /** ก้อนแท่งสุ่มของ symbol/TF นี้ (เรียงต่อกัน ปิดแล้วทุกแท่ง) */
  function chunk(cfg: SymbolConfig, tf: Timeframe, rng: () => number): Candle[] {
    if (tf === 'D1') return days(cfg);
    const r = deps.store.seriesRange(cfg.symbol, tf);
    if (!r) return [];
    const from = r.first + rng() * Math.max(0, r.last - r.first - PICK.chunk * TIMEFRAME_MS[tf] * 1.5);
    return deps.store.after(cfg.symbol, tf, Math.floor(from), PICK.chunk).filter((c) => isBucketClosed(c.time, tf, now()));
  }

  /** ราคาของสัปดาห์ถัดจากแท่ง D1 สุดท้าย ใน TF ที่แผนใช้ให้คะแนน */
  function weekAfter(cfg: SymbolConfig, d1: readonly Candle[], all: readonly Candle[]): QuestionInput['week'] {
    const start = bucketStart(d1.at(-1)!.time, 'W1') + TIMEFRAME_MS.W1;
    if (weekEnd(start) > now()) return undefined;
    if (cfg.market === 'us-stock') {
      const future = all.filter((c) => c.time >= start && c.time < weekEnd(start));
      return future.length < 4 ? undefined : { candles: [...d1.slice(-PICK.weekContext), ...future], from: PICK.weekContext, tf: 'D1' };
    }
    const future = deps.store.range(cfg.symbol, 'H1', start, weekEnd(start));
    const before = deps.store.latest(cfg.symbol, 'H1', PICK.weekContext, start);
    return future.length < 90 ? undefined : { candles: [...before, ...future], from: before.length, tf: 'H1' };
  }

  function tryChunk(lesson: LessonId, variant: string, cfg: SymbolConfig, tf: Timeframe, all: Candle[], rng: () => number): LearnQuestion | null {
    if (all.length < PICK.minBars) return null;
    const last = deps.store.lastTime(cfg.symbol, 'D1') === null ? null : (all.at(-1)?.close ?? null);
    const { spec } = staticContract(cfg, last);
    for (let k = 0; k < PICK.tries; k++) {
      let end = PICK.minBars + Math.floor(rng() * (all.length - PICK.minBars + 1));
      if (lesson === 'plan') {
        // แผนเขียนตอนจบสัปดาห์ → ตัดที่แท่งสุดท้ายของสัปดาห์
        while (end < all.length && bucketStart(all[end]!.time, 'W1') === bucketStart(all[end - 1]!.time, 'W1')) end++;
        if (end >= all.length) continue;
      }
      const candles = all.slice(Math.max(0, end - PICK.bars), end);
      const week = lesson === 'plan' ? weekAfter(cfg, candles, all) : undefined;
      if (lesson === 'plan' && !week) continue;
      const q = makeQuestion(lesson, variant, { symbol: cfg.symbol, tf, digits: cfg.digits, candles, spec, spreadPoints: TYPICAL_SPREAD_POINTS[cfg.symbol], week }, rng);
      if (q) return q;
    }
    return null;
  }

  const shuffle = <T>(list: readonly T[], rng: () => number) =>
    list.map((v) => [rng(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

  function question(lessonId: string, wanted?: string, seed?: number): QuestionResponse {
    if (!isLessonId(lessonId) || lessonId === 'streak') throw new LearnError(`ไม่มีแบบฝึกของบท: ${lessonId}`, 404);
    const list = VARIANTS[lessonId];
    if (wanted !== undefined && !list.includes(wanted)) throw new LearnError(`บทนี้ไม่มีโจทย์แบบ: ${wanted}`);
    if (seed !== undefined && !Number.isFinite(seed)) throw new LearnError('seed ต้องเป็นตัวเลข');
    const rng = createRng(seed ?? Math.floor(Math.random() * 2 ** 32));
    const variant = wanted ?? list[Math.floor(rng() * list.length)]!;

    const all = deps.symbols();
    const forex = all.filter((s) => FOREX.includes(s.symbol));
    const stocks = all.filter((s) => s.market === 'us-stock');
    const calcOnly = lessonId === 'cost' || lessonId === 'size';
    const some = shuffle(stocks, rng).slice(0, 3);
    const fx = shuffle(forex, rng);
    const pool = lessonId === 'stock' ? shuffle(stocks, rng) : calcOnly || lessonId === 'timeframe' ? fx : seed !== undefined || rng() < PICK.forexFirst ? [...fx, ...some] : [...some, ...fx];
    for (const cfg of pool) {
      const tf = shuffle(cfg.market === 'us-stock' ? TFS[lessonId].filter((t) => t === 'D1') : TFS[lessonId], rng)[0];
      if (!tf) continue;
      const q = tryChunk(lessonId, variant, cfg, tf, chunk(cfg, tf, rng), rng);
      if (q) return { ...q, sample: false };
    }
    return { ...sampleQuestion(lessonId, variant, pool[0] ?? all[0], rng), sample: true };
  }

  /** ยังไม่มีข้อมูลในเครื่อง → ออกจากกราฟจำลอง */
  function sampleQuestion(lesson: LessonId, variant: string, cfg: SymbolConfig | undefined, rng: () => number): LearnQuestion {
    if (!cfg) throw new LearnError('ไม่มีรายชื่อ symbol', 503);
    const tf = TFS[lesson as Exclude<LessonId, 'streak'>][0]!;
    const { spec } = staticContract(cfg, cfg.samplePrice);
    for (let k = 0; k < 600; k++) {
      const all = generateSampleCandles({
        count: 460, timeframe: tf, startPrice: cfg.samplePrice, startTime: Date.UTC(2025, 0, 6), digits: cfg.digits,
        seed: seedFromString(`${lesson}${variant}${Math.floor(rng() * 1e9)}`),
        ...(lesson === 'stock' ? { volatility: 0.02 } : {}),
      });
      // กราฟจำลองเปิดต่อจากราคาปิดเสมอ → ใส่ช่องว่างราคาให้บทที่ต้องใช้
      if (lesson === 'stock') for (let i = 300; i < all.length; i++) for (const key of ['open', 'high', 'low', 'close'] as const) all[i]![key] = Number((all[i]![key] * 0.9).toFixed(cfg.digits));
      const candles = all.slice(0, 400);
      const week = { candles: all.slice(400 - PICK.weekContext), from: PICK.weekContext, tf };
      const q = makeQuestion(lesson, variant, { symbol: cfg.symbol, tf, digits: cfg.digits, candles, spec, spreadPoints: TYPICAL_SPREAD_POINTS[cfg.symbol], week }, rng);
      if (q) return q;
    }
    throw new LearnError('ออกโจทย์แบบนี้ไม่ได้ในตอนนี้ ลองข้อใหม่', 503);
  }

  const history = (): LearnRecord[] =>
    (db.prepare('SELECT at, lesson, correct, detail FROM learn_answers ORDER BY id').all() as unknown as { at: number; lesson: LessonId; correct: number | null; detail: string }[])
      .filter((r) => isLessonId(r.lesson))
      .map((r) => ({ ...r, correct: r.correct === null ? null : r.correct === 1 }));

  return {
    question,
    history,
    states: (): LessonState[] => allLessonStates(history()),
    daily: (): LessonId[] => pickDaily(allLessonStates(history()), now(), createRng(Math.floor(Math.random() * 2 ** 32))),
    record(input: { lesson?: unknown; correct?: unknown; detail?: unknown }): void {
      if (!isLessonId(input.lesson)) throw new LearnError('ไม่รู้จักบทนี้');
      if (input.correct !== null && typeof input.correct !== 'boolean') throw new LearnError('correct ต้องเป็น true, false หรือ null');
      const detail = typeof input.detail === 'string' ? input.detail.slice(0, 300) : '';
      db.prepare('INSERT INTO learn_answers (at, lesson, correct, detail) VALUES (?, ?, ?, ?)').run(
        now(), input.lesson, input.correct === null ? null : Number(input.correct), detail,
      );
    },
    close: () => db.close(),
  };
}
