import { simulateSignal } from '../backtest/engine';
import type { BacktestOptions, ExitReason } from '../backtest/types';
import { createRng } from '../random';
import { STRATEGIES } from '../strategies';
import type { Candle } from '../types';
import { JUDGE } from './config';
import { buildPacket } from './packet';

/** ไม้หนึ่งไม้ที่ใช้ลองหรือสอบ — ราคาจริง พร้อมผลที่คิดไว้ก่อนถาม AI */
export interface JudgeItem {
  /** `${symbol}:${strategy}:${time}` */
  id: string;
  symbol: string;
  strategy: string;
  /** เวลาเปิดของแท่งสัญญาณ */
  time: number;
  direction: 'long' | 'short';
  entryType: 'market' | 'limit';
  entry: number;
  sl: number;
  tp: number;
  expiryBars: number | null;
  /** ราคาที่ได้เข้าจริง (รวม spread) */
  fillPrice: number;
  entryTime: number;
  exitTime: number;
  exitPrice: number;
  exitReason: ExitReason;
  r: number;
}

export interface JudgeCandidate {
  strategy: string;
  index: number;
}

export interface JudgeMarket {
  symbol: string;
  candles: readonly Candle[];
  candidates: readonly JudgeCandidate[];
  opts: BacktestOptions;
}

/** จุดที่น่าจะมีสัญญาณ ทีละก้อน (ให้ผู้เรียกพักให้งานอื่นได้) — ยังต้องยืนยันด้วย confirmItem เพราะหน้าต่างของก้อนยาวกว่า */
export function* findCandidates(candles: readonly Candle[]): Generator<JudgeCandidate[]> {
  const { windowBars, chunkBars } = JUDGE;
  const end = candles.length - JUDGE.maxBarsInTrade - 1;
  const start = candles.findIndex((c, i) => i >= windowBars - 1 && c.time >= JUDGE.from);
  if (start < 0) return;
  for (let from = start; from < end; from += chunkBars) {
    const offset = from - windowBars + 1;
    const part = candles.slice(offset, from + chunkBars);
    const found = new Map<string, JudgeCandidate>();
    for (const st of STRATEGIES) {
      for (const s of st.generate({ candles: part, tf: JUDGE.tf })) {
        const index = offset + s.index;
        if (index >= from && index < Math.min(from + chunkBars, end)) found.set(`${st.id}:${index}`, { strategy: st.id, index });
      }
    }
    yield [...found.values()];
  }
}

/** สร้างไม้จากหน้าต่างที่จบตรงสัญญาณ แล้วคิดผล · null = ไม่มีสัญญาณ ไม่ได้เข้า หรือข้อมูลหมดก่อนจบไม้ */
export function confirmItem(m: JudgeMarket, c: JudgeCandidate): JudgeItem | null {
  const from = c.index - JUDGE.windowBars + 1;
  if (from < 0) return null;
  const built = buildPacket(m.candles.slice(from, c.index + 1), c.strategy, m.opts.spread ?? 0);
  if (!built) return null;
  const s = built.signal;
  const t = simulateSignal(m.candles, { ...s, index: c.index }, m.opts);
  if (!t || t.exitReason === 'eod') return null;
  const time = m.candles[c.index]!.time;
  return {
    id: `${m.symbol}:${c.strategy}:${time}`,
    symbol: m.symbol,
    strategy: c.strategy,
    time,
    direction: s.direction,
    entryType: s.entryType,
    entry: s.entry,
    sl: s.sl,
    tp: s.tp,
    expiryBars: s.entryType === 'limit' ? (s.expiryBars ?? null) : null,
    fillPrice: t.entry,
    entryTime: t.entryTime,
    exitTime: t.exitTime,
    exitPrice: t.exit,
    exitReason: t.exitReason,
    r: t.r,
  };
}

export interface PickOptions {
  perStrategy: number;
  seed: number;
  /** id ที่เคยใช้แล้ว */
  exclude: ReadonlySet<string>;
}

/**
 * สุ่มไม้ให้ทุกท่าเท่ากัน และกระจายคู่ให้ใกล้กันที่สุด · ช่วงถือในคู่เดียวกันไม่ทับกัน แม้คนละท่า
 * เป็น generator เพราะยืนยันไม้เป็นร้อยไม้ใช้เวลา — ผู้เรียกพักได้ทุก yield (ผลอยู่ใน return)
 */
export function* pickItemsSteps(markets: readonly JudgeMarket[], o: PickOptions): Generator<void, Record<string, JudgeItem[]>> {
  const rng = createRng(o.seed);
  const pools = new Map<string, JudgeCandidate[]>();
  for (const st of STRATEGIES) {
    for (const m of markets) {
      const pool = m.candidates.filter((c) => c.strategy === st.id && !o.exclude.has(`${m.symbol}:${st.id}:${m.candles[c.index]!.time}`));
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      }
      pools.set(`${st.id} ${m.symbol}`, pool);
    }
  }
  const out: Record<string, JudgeItem[]> = Object.fromEntries(STRATEGIES.map((s) => [s.id, []]));
  const held = new Map<string, JudgeItem[]>(markets.map((m) => [m.symbol, []]));
  for (let k = 0; k < o.perStrategy; k++) {
    for (const [s, st] of STRATEGIES.entries()) {
      const m = markets[(k + s) % markets.length]!;
      const pool = pools.get(`${st.id} ${m.symbol}`)!;
      const busy = held.get(m.symbol)!;
      let item: JudgeItem | null = null;
      while (!item) {
        const c = pool.pop();
        if (!c) throw new Error(`ไม้ไม่พอ: ${st.id} ${m.symbol}`);
        const made = confirmItem(m, c);
        if (made && busy.every((x) => made.time > x.exitTime || x.time > made.exitTime)) item = made;
        yield;
      }
      busy.push(item);
      out[st.id]!.push(item);
    }
  }
  return out;
}

export function pickItems(markets: readonly JudgeMarket[], o: PickOptions): Record<string, JudgeItem[]> {
  const steps = pickItemsSteps(markets, o);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** รายการไม้ที่ล็อกไว้ก่อนสอบ แยกตามท่า */
export interface JudgePlan {
  main: Record<string, JudgeItem[]>;
  reserves: Record<string, JudgeItem[]>;
}

/**
 * การสอบไปถึงไหนแล้ว: ไล่ช่องแรกของทุกท่า แล้วช่องถัดไป · ไม้ที่ใช้ไม่ได้ถูกแทนด้วยไม้สำรองของท่าเดิมทันที
 * ผลขึ้นกับแผนและสถานะเท่านั้น จึงหยุดแล้วทำต่อได้ · exhausted = ท่าที่ไม้สำรองหมด
 */
export function examState(
  plan: JudgePlan,
  status: ReadonlyMap<string, 'ok' | 'unusable'>,
): { next: JudgeItem | null; used: JudgeItem[]; unusable: number; exhausted: string | null } {
  const ids = Object.keys(plan.main);
  const slots = Math.max(0, ...ids.map((s) => plan.main[s]!.length));
  const spare = new Map(ids.map((s) => [s, 0]));
  const used: JudgeItem[] = [];
  let unusable = 0;
  for (let slot = 0; slot < slots; slot++) {
    for (const s of ids) {
      let item = plan.main[s]![slot];
      while (item && status.get(item.id) === 'unusable') {
        unusable++;
        const n = spare.get(s)!;
        spare.set(s, n + 1);
        item = plan.reserves[s]?.[n];
        if (!item) return { next: null, used, unusable, exhausted: s };
      }
      if (!item) continue;
      if (!status.has(item.id)) return { next: item, used, unusable, exhausted: null };
      used.push(item);
    }
  }
  return { next: null, used, unusable, exhausted: null };
}
