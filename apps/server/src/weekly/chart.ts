import { isBucketClosed, scoreScenario, type Candle, type ScenarioOutcome, type WeeklyScenario } from '@zonedee/core';
import type { CandleStore } from '../store';
import type { SymbolConfig } from '../symbols';
import { WEEKLY } from './config';
import { forexDays, scoreTf, scoringBars } from './facts';
import type { FactLevel, SymbolFacts, SymbolPlan, WeeklyReview } from './types';
import { WEEK_MS, weekEnd, weekStart } from './week';

/**
 * กราฟของแผน 1 symbol — อ่านจากแผนที่ล็อกแล้วกับราคาในฐานข้อมูลเท่านั้น ไม่เขียนไฟล์ ไม่ดึงราคา
 * แบบ: docs/superpowers/specs/2026-12-28-plan-chart-design.md
 */
const DAY = 86_400_000;
const H1 = 3_600_000;

/** no-data = ยังไม่มีแท่งปิดหลังสร้างแผน · waiting = ยังไม่เริ่มนับ · running = เริ่มนับแล้ว · pending-review = จบสัปดาห์ รอผลตรวจ */
export type PlanState = 'no-data' | 'waiting' | 'running' | 'pending-review' | ScenarioOutcome;

export interface PlanChartScenario {
  /** ราคานี้มาจากไหน (null = หาไม่เจอ) */
  sources: Record<'trigger' | 'target' | 'invalidation', string | null>;
  /** ถ้าผิดเสีย 1 ส่วน ถ้าถึงเป้าได้กี่ส่วน (ระยะบนกราฟ ไม่รวมต้นทุน) */
  reward: number;
  state: PlanState;
  /** true = มาจากผลตรวจจริง · false = ผลระหว่างทาง ไม่นับคะแนน */
  final: boolean;
}

export interface PlanChart {
  week: string;
  symbol: string;
  digits: number;
  /** แท่งวันที่ปิดแล้ว ถึงไม่เกินวันศุกร์ของสัปดาห์แผน */
  candles: Candle[];
  /** แท่งแรกถึงแท่งที่เท่าไรที่ AI เห็นตอนเขียน */
  known: number;
  /** แท่งที่ใช้ตัดสินว่า "ปิดผ่าน" */
  closeTf: 'H1' | 'D1';
  /** ราคาปิดล่าสุดของ closeTf · time = เวลาปิดแท่ง (H1) หรือวันที่ของแท่ง (D1) */
  last: { price: number; time: number } | null;
  /** จบสัปดาห์แล้ว */
  ended: boolean;
  scenarios: PlanChartScenario[];
  /** ตัวเลขที่ AI เห็นตอนเขียน (null = ไม่มี data.json) */
  layers: Pick<SymbolFacts, 'sma50' | 'sma200' | 'supports' | 'resistances' | 'structure'> | null;
}

const thaiDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/** หาที่มาของราคาจากตัวเลขที่ AI เห็น ตรงหลายอย่างใช้อันแรก — ไม่เจอคืน null ห้ามเดา */
export function priceSource(price: number, f: SymbolFacts): string | null {
  const same = (v: number | null | undefined) => v != null && Math.abs(v - price) < 0.5 * 10 ** -f.digits;
  if (same(f.previousWeek?.high)) return 'จุดสูงสุดของสัปดาห์ก่อน';
  if (same(f.previousWeek?.low)) return 'จุดต่ำสุดของสัปดาห์ก่อน';
  const level = (list: FactLevel[], name: string) => {
    const i = list.findIndex((l) => same(l.price));
    return i < 0 ? null : i === 0 ? `${name}ใกล้สุด` : `${name}ลำดับที่ ${i + 1}`;
  };
  const lv = level(f.supports, 'แนวรับ') ?? level(f.resistances, 'แนวต้าน');
  if (lv) return lv;
  if (same(f.sma50)) return 'เส้นเฉลี่ย 50 วัน (SMA50)';
  if (same(f.sma200)) return 'เส้นเฉลี่ย 200 วัน (SMA200)';
  if (f.structure && same(f.structure.level)) return `จุดที่ราคาทะลุ${f.structure.direction === 'up' ? 'ขึ้น' : 'ลง'} (${f.structure.type})`;
  if (same(f.high52w)) return 'จุดสูงสุดใน 52 สัปดาห์';
  if (same(f.low52w)) return 'จุดต่ำสุดใน 52 สัปดาห์';
  if (same(f.close)) return 'ราคาปิดตอนเขียนแผน';
  const parts = [[2, 'จุดสูงสุด'], [3, 'จุดต่ำสุด'], [1, 'ราคาเปิด'], [4, 'ราคาปิด']] as const;
  for (const [bars, when] of [[f.d1, 'วันที่'], [f.w1, 'สัปดาห์ที่เริ่ม']] as const)
    for (const [k, name] of parts) {
      const bar = bars.findLast((b) => same(b[k]));
      if (bar) return `${name}ของ${when} ${thaiDay(bar[0])}`;
    }
  return null;
}

export const rewardRatio = (s: WeeklyScenario) => Math.abs(s.target - s.trigger) / Math.abs(s.trigger - s.invalidation);

/** bars = แท่งที่ปิดแล้วหลังสร้างแผน · ใช้กฎให้คะแนนตัวเดิม (D17) */
export function scenarioState(
  bars: readonly Candle[],
  s: WeeklyScenario,
  o: { ended: boolean; reviewed: ScenarioOutcome | null },
): Pick<PlanChartScenario, 'state' | 'final'> {
  if (o.reviewed) return { state: o.reviewed, final: true };
  if (o.ended) return { state: 'pending-review', final: false };
  if (bars.length === 0) return { state: 'no-data', final: false };
  const { outcome } = scoreScenario(bars, s);
  const state = outcome === 'not-triggered' ? 'waiting' : outcome === 'unfinished' ? 'running' : outcome;
  return { state, final: false };
}

export function buildPlanChart(x: {
  store: CandleStore;
  /** undefined = symbol ถูกลบออกจากแอปแล้ว */
  cfg: SymbolConfig | undefined;
  plan: SymbolPlan;
  facts: SymbolFacts | null;
  review: WeeklyReview | null;
  week: string;
  now: number;
}): PlanChart {
  const { store, cfg, plan, facts } = x;
  const start = weekStart(x.week)!;
  const ended = x.now >= weekEnd(start);
  const until = Math.min(x.now, weekEnd(start));
  const closeTf = cfg ? scoreTf(cfg) : 'H1';

  let candles: Candle[] = [];
  let known = 0;
  let bars: Candle[] = [];
  let last: PlanChart['last'] = null;
  if (cfg) {
    // เผื่อแท่งของสัปดาห์แผน แล้วค่อยตัดให้เหลือเท่าที่แสดง
    const days =
      cfg.market === 'forex'
        ? forexDays(store, cfg.symbol, until, WEEKLY.chartBars + 10)
        : store
            .range(cfg.symbol, 'D1', until - WEEKLY.chartBars * 2 * DAY - WEEK_MS, until)
            .filter((c) => isBucketClosed(c.time, 'D1', until, cfg.d1Cutoff));
    // เส้น "สร้างแผน" อยู่หลังแท่งสุดท้ายที่ AI เห็น ไม่ใช่เวลาออกแผน เพราะแท่งอาจปิดระหว่างที่ agy เขียน
    const iso = (c: Candle) => new Date(c.time).toISOString().slice(0, 10);
    const seen = days.filter((c) => iso(c) <= plan.asOf).slice(-WEEKLY.chartBars);
    // แท่งที่ AI เห็นยึดตาม data.json แม้ราคาในเครื่องถูกแก้ทีหลัง
    const frozen = new Map(facts?.d1.map((b) => [b[0], b]));
    const fixed = seen.map((c) => {
      const b = frozen.get(iso(c));
      return b ? { ...c, open: b[1], high: b[2], low: b[3], close: b[4] } : c;
    });
    known = fixed.length;
    candles = [...fixed, ...days.filter((c) => iso(c) > plan.asOf)];

    const step = closeTf === 'H1' ? H1 : DAY;
    bars = scoringBars(store, cfg, plan.createdAt, start).filter((c) => c.time + step <= x.now);
    const bar = store.range(cfg.symbol, closeTf, until - 2 * WEEK_MS, until).findLast((c) => c.time + step <= until);
    if (bar) last = { price: bar.close, time: closeTf === 'H1' ? bar.time + H1 : bar.time };
  }

  const reviewed = x.review?.results.filter((r) => r.symbol === plan.symbol) ?? [];
  return {
    week: x.week,
    symbol: plan.symbol,
    digits: plan.digits,
    candles,
    known,
    closeTf,
    last,
    ended,
    scenarios: plan.scenarios.map((s, k) => ({
      sources: {
        trigger: facts && priceSource(s.trigger, facts),
        target: facts && priceSource(s.target, facts),
        invalidation: facts && priceSource(s.invalidation, facts),
      },
      reward: rewardRatio(s),
      ...scenarioState(bars, s, { ended, reviewed: reviewed[k]?.outcome ?? null }),
    })),
    layers: facts && { sma50: facts.sma50, sma200: facts.sma200, supports: facts.supports, resistances: facts.resistances, structure: facts.structure },
  };
}
