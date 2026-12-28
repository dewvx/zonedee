import { WEEKLY_SCORE, atr, guessHitRate, scoreScenario, summarizeScores, type ScoreSummary } from '@zonedee/core';
import type { FetchOptions } from '../fetch-job';
import type { RunResult } from '../fetch-runner';
import type { CandleStore } from '../store';
import type { SymbolConfig } from '../symbols';
import type { Agy } from './agy';
import { buildPlanChart, type PlanChart } from './chart';
import { DISCLAIMER, WEEKLY } from './config';
import type { Discord } from './discord';
import { buildFacts, expectedForexTime, guessHistory, lastBar, scoreTf, scoringBars } from './facts';
import { WeeklyFiles } from './files';
import { PLAN_SCHEMA, TEXT_SCHEMA, makeBatches, overviewPrompt, planPrompt, reviewPrompt } from './prompt';
import { discordPlan, discordReview, renderPlanMd, renderReviewMd } from './render';
import type { ScoredScenario, SymbolDraft, SymbolFacts, SymbolPlan, Term, WeeklyPlan, WeeklyReview, WeeklyStatus } from './types';
import { allowedNumbers, cleanDraft, validateSymbolPlan, validateText } from './validate';
import { addDeadline, targetWeek, weekEnd, weekStart } from './week';

export class WeeklyError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface WeeklyDeps {
  store: CandleStore;
  runFetch: (cfg: SymbolConfig, opts?: FetchOptions) => Promise<RunResult>;
  /** symbol ที่ทำแผน (forex + watchlist) */
  symbols: () => SymbolConfig[];
  findSymbol: (symbol: string) => SymbolConfig | undefined;
  earnings?: (symbol: string) => number | null;
  agy: Agy;
  discord: Discord;
  dir: string;
  now?: () => number;
  log?: (msg: string) => void;
  fetchTimeoutMs?: number;
  refetchWaitMs?: number;
}

export interface WeeklyOverview {
  target: string;
  auto: boolean;
  /** กำลังทำอะไรอยู่ (null = ว่าง) */
  step: string | null;
  lastError: string | null;
  discord: Discord['state'];
  disclaimer: string;
  score: ScoreSummary;
  minCounted: number;
  weeks: { week: string; plan: boolean; review: boolean; broken: string | null }[];
}

export interface WeeklyDetail {
  week: string;
  plan: WeeklyPlan | null;
  review: WeeklyReview | null;
  status: WeeklyStatus;
  /** ยังสร้าง/เติมได้ไหม */
  canGenerate: boolean;
}

export type WeeklyService = ReturnType<typeof createWeeklyService>;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** seed คงที่ต่อข้อ เพื่อให้คิดซ้ำได้ผลเดิม */
const seedOf = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

export function createWeeklyService(deps: WeeklyDeps) {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const files = new WeeklyFiles(deps.dir);
  let step: string | null = null;
  let lastError: string | null = null;
  let autoAfter = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];

  /** ทำทีละงาน — ซ้อนกันไม่ได้ */
  async function exclusive<T>(first: string, fn: () => Promise<T>): Promise<T> {
    if (step !== null) throw new WeeklyError('กำลังทำงานอยู่ รอให้เสร็จก่อน', 409);
    step = first;
    lastError = null;
    try {
      return await fn();
    } catch (e) {
      lastError = msg(e);
      throw e;
    } finally {
      step = null;
    }
  }

  /** อัปเดตราคาทุกตัว คืนเหตุผลของตัวที่ราคายังไม่พร้อม */
  async function updateAll(list: readonly SymbolConfig[]): Promise<Map<string, string>> {
    const errors = new Map<string, string>();
    const slow: SymbolConfig[] = [];
    for (const cfg of list) {
      const err = await update(cfg);
      if (err) errors.set(cfg.symbol, `อัปเดตราคาไม่สำเร็จ: ${err}`);
      else if (cfg.market === 'forex' && lastBar(deps.store, cfg) < expectedForexTime(now()) - WEEKLY.behindMs) slow.push(cfg);
    }
    if (slow.length > 0) {
      step = 'รอ MT5 ส่งราคาล่าสุด';
      await new Promise((r) => setTimeout(r, deps.refetchWaitMs ?? WEEKLY.refetchWaitMs));
      for (const cfg of slow) await update(cfg);
      const newest = Math.max(...deps.symbols().filter((c) => c.market === 'forex').map((c) => lastBar(deps.store, c)));
      for (const cfg of slow)
        if (lastBar(deps.store, cfg) < newest - WEEKLY.behindPeersMs) errors.set(cfg.symbol, 'MT5 ยังส่งราคามาไม่ครบ — เปิด MT5 ค้างไว้สักครู่แล้วลองใหม่');
    }
    return errors;
  }

  /** อัปเดตราคา คืนข้อผิดพลาดของ TF ที่ใช้ให้คะแนน (null = สำเร็จ) */
  async function update(cfg: SymbolConfig): Promise<string | null> {
    step = `อัปเดตราคา ${cfg.symbol}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('ดึงราคานานเกินไป')), deps.fetchTimeoutMs ?? 180_000);
      });
      const r = await Promise.race([deps.runFetch(cfg), late]);
      // หุ้นใช้แค่ D1 — H1 พังไม่เป็นไร
      const bad = cfg.market === 'us-stock' ? r.errors.filter((e) => e.startsWith(scoreTf(cfg))) : r.errors;
      return bad.length ? bad.join(' · ') : null;
    } catch (e) {
      return msg(e);
    } finally {
      clearTimeout(timer);
    }
  }

  function cumulative(extra: readonly ScoredScenario[] = []): ScoreSummary {
    const rows = [...extra];
    for (const w of files.weeks()) {
      try {
        rows.push(...(files.review(w)?.results ?? []));
      } catch {
        /* ไฟล์เสียของสัปดาห์หนึ่งไม่ทำให้ที่เหลือดูไม่ได้ */
      }
    }
    return summarizeScores(rows);
  }

  /** ให้ agy เขียนข้อความเดียว ตรวจแล้วให้แก้ได้ 1 ครั้ง — ไม่ผ่าน = null */
  async function writeText(facts: readonly SymbolFacts[], prompt: (problems: string[]) => string): Promise<string | null> {
    let problems: string[] = [];
    for (let k = 0; k < 2; k++) {
      try {
        const r = (await deps.agy.run(prompt(problems), TEXT_SCHEMA)) as { text?: unknown };
        problems = validateText(r?.text, allowedNumbers(facts), 'text');
        if (problems.length === 0) return (r.text as string).trim();
      } catch (e) {
        log(`[weekly] agy: ${msg(e)}`);
        return null;
      }
    }
    log(`[weekly] ตัดข้อความออก: ${problems.join(' | ')}`);
    return null;
  }

  // ── แผน ─────────────────────────────────────────────────────────────

  function missingSymbols(week: string, manual: boolean): SymbolConfig[] {
    const start = weekStart(week)!;
    const plan = files.plan(week);
    if (now() >= weekEnd(start) || (plan && now() >= addDeadline(start))) return [];
    const { calls } = files.status(week);
    return deps
      .symbols()
      .filter((c) => !plan?.symbols.some((s) => s.symbol === c.symbol))
      .filter((c) => manual || (calls[c.symbol] ?? 0) < WEEKLY.autoCalls);
  }

  async function makePlan(week: string, manual: boolean): Promise<void> {
    const start = weekStart(week)!;
    const todo = missingSymbols(week, manual);
    if (todo.length === 0) return;
    const status = files.status(week);

    const facts: SymbolFacts[] = [];
    const behind = await updateAll(todo);
    for (const cfg of todo) {
      const f = behind.get(cfg.symbol) ?? buildFacts(deps.store, cfg, now(), start, deps.earnings?.(cfg.symbol) ?? null);
      if (typeof f === 'string') status.skipped[cfg.symbol] = f;
      else facts.push(f);
    }

    const drafts = new Map<string, SymbolDraft>();
    const terms: Term[] = [];
    let batches = makeBatches(week, facts);
    let problems: Record<string, string[]> = {};
    for (let round = 0; round < 2 && batches.length > 0; round++) {
      const retry: SymbolFacts[] = [];
      for (const [k, batch] of batches.entries()) {
        step = `agy กำลัง${round ? 'แก้' : 'เขียน'}แผน (ชุด ${k + 1}/${batches.length})`;
        for (const f of batch) status.calls[f.symbol] = (status.calls[f.symbol] ?? 0) + 1;
        files.saveStatus(week, status); // นับก่อนเรียก เผื่อแอปถูกปิดกลางทาง
        let answer: { symbols?: unknown; terms?: unknown };
        try {
          answer = (await deps.agy.run(planPrompt(week, batch, problems), PLAN_SCHEMA)) as typeof answer;
        } catch (e) {
          for (const f of batch) status.skipped[f.symbol] = msg(e);
          continue; // agy ล้มทั้งชุด — รอรอบหน้า ไม่ใช่เรื่องที่สั่งแก้ได้
        }
        const list = Array.isArray(answer.symbols) ? (answer.symbols as SymbolDraft[]) : [];
        for (const f of batch) {
          const mine = list.filter((x) => x?.symbol === f.symbol);
          const errors = mine.length === 1 ? validateSymbolPlan(mine[0], f) : [mine.length ? 'มีซ้ำ' : 'ไม่มีแผนของ symbol นี้'];
          if (errors.length === 0) drafts.set(f.symbol, cleanDraft(mine[0]!));
          else {
            problems = { ...problems, [f.symbol]: errors };
            status.skipped[f.symbol] = `แผนของ AI ตรวจไม่ผ่าน: ${errors.slice(0, 2).join(' · ')}`;
            if (manual || status.calls[f.symbol]! < WEEKLY.autoCalls) retry.push(f);
          }
        }
        if (Array.isArray(answer.terms)) terms.push(...(answer.terms as Term[]));
      }
      batches = makeBatches(week, retry);
      problems = Object.fromEntries(retry.map((f) => [f.symbol, problems[f.symbol] ?? []]));
    }

    const written = facts.filter((f) => drafts.has(f.symbol));
    if (written.length === 0) {
      files.saveStatus(week, { ...status, lastError: 'ยังไม่มีแผน: ไม่มี symbol ไหนผ่าน' });
      throw new WeeklyError(`ยังไม่มีแผนใหม่ — ${Object.entries(status.skipped).map(([s, w]) => `${s}: ${w}`).join(' / ')}`);
    }

    const before = files.plan(week);
    const createdAt = now();
    const added: SymbolPlan[] = written.map((f) => ({
      ...drafts.get(f.symbol)!,
      createdAt,
      added: before !== null,
      close: f.close,
      asOf: f.asOf,
      digits: f.digits,
    }));
    let overview: string | null = null;
    if (!before) {
      step = 'agy กำลังเขียนภาพรวม';
      overview = await writeText(written, (p) => overviewPrompt(week, added, p));
    }
    // เวลาที่ออกแผนจริง = หลัง agy เขียนครบ (ใช้เริ่มให้คะแนน)
    const issuedAt = now();
    for (const s of added) s.createdAt = issuedAt;
    const plan: WeeklyPlan = before
      ? { ...before, symbols: [...before.symbols, ...added], terms: mergeTerms(before.terms, terms) }
      : { week, createdAt: issuedAt, late: issuedAt >= start, overview, overviewSymbols: added.map((s) => s.symbol), symbols: added, terms: mergeTerms([], terms) };
    for (const s of added) delete status.skipped[s.symbol];
    status.lastError = null;
    files.saveFacts(week, written);
    files.savePlan(plan, renderPlanMd(plan, status.skipped));
    files.saveStatus(week, status);
    log(`[weekly] ${week}: ออกแผน ${added.map((s) => s.symbol).join(', ')}`);

    if (deps.discord.state !== 'off') {
      const unsent = plan.symbols.filter((s) => !status.sent.symbols[s.symbol]);
      await sendPlan(plan, unsent, status);
    }
  }

  async function sendPlan(plan: WeeklyPlan, symbols: readonly SymbolPlan[], status: WeeklyStatus) {
    step = 'ส่งแผนเข้า Discord';
    await send(plan.week, status, discordPlan(plan, symbols, status.skipped), () => {
      for (const s of symbols) status.sent.symbols[s.symbol] = now();
    });
  }

  async function send(week: string, status: WeeklyStatus, messages: string[], done: () => void) {
    try {
      await deps.discord.send(messages);
      done();
      status.lastError = null;
    } catch (e) {
      status.lastError = `ส่ง Discord ไม่สำเร็จ: ${msg(e)}`;
      throw new WeeklyError(status.lastError, 502);
    } finally {
      files.saveStatus(week, status);
    }
  }

  // ── ผลตรวจ ───────────────────────────────────────────────────────────

  /** สัปดาห์ที่จบแล้วแต่ยังไม่มีผลตรวจ */
  function dueReviews(): string[] {
    return files.weeks().filter((w) => {
      try {
        return now() >= weekEnd(weekStart(w)!) && files.plan(w) !== null && files.review(w) === null;
      } catch {
        return false;
      }
    });
  }

  /** คืน false = ราคายังไม่ครบ รอรอบหน้า */
  async function makeReview(week: string): Promise<boolean> {
    const plan = files.plan(week)!;
    const start = weekStart(week)!;
    const end = weekEnd(start);
    const results: ScoredScenario[] = [];
    let waiting = false;
    const scored = plan.symbols.filter((x) => x.scenarios.length > 0);
    const behind = await updateAll(scored.flatMap((s) => deps.findSymbol(s.symbol) ?? []));
    for (const s of scored) {
      const cfg = deps.findSymbol(s.symbol);
      const err = behind.get(s.symbol);
      const bars = cfg ? scoringBars(deps.store, cfg, s.createdAt, start) : [];
      const last = bars.at(-1);
      const complete = !err && last !== undefined && last.time >= end - WEEKLY.completeWithinMs - 3_600_000;
      if (!complete) waiting = true;
      const history = cfg ? guessHistory(deps.store, cfg, s.createdAt) : [];
      const a = atr(history, WEEKLY_SCORE.atrPeriod).at(-1) ?? 0;
      s.scenarios.forEach((scenario, k) => {
        const r = scoreScenario(bars, scenario, complete);
        results.push({ ...r, symbol: s.symbol, scenario, guess: guessHitRate(history, scenario, r, { atr: a, seed: seedOf(`${week}/${s.symbol}/${k}`) }) });
      });
    }
    if (waiting && now() < end + WEEKLY.reviewWaitDays * 86_400_000) return false;

    step = 'agy กำลังเขียนบทเรียน';
    const lesson = results.length ? await writeText(lessonFacts(plan), (p) => reviewPrompt(week, results, p)) : null;
    const review: WeeklyReview = { week, createdAt: now(), results, lesson };
    const total = cumulative(results);
    files.saveReview(review, renderReviewMd(review, plan, total));
    log(`[weekly] ${week}: ออกผลตรวจ ${results.length} ข้อ`);
    if (deps.discord.state !== 'off') await sendReview(review, plan, total);
    return true;
  }

  async function sendReview(review: WeeklyReview, plan: WeeklyPlan, total: ScoreSummary) {
    step = 'ส่งผลตรวจเข้า Discord';
    const status = files.status(review.week);
    await send(review.week, status, discordReview(review, plan, total), () => (status.sent.review = now()));
  }

  // ── งานรวม ───────────────────────────────────────────────────────────

  async function runAll(manual: boolean): Promise<void> {
    let error: unknown = null;
    for (const w of dueReviews()) {
      try {
        if (!(await makeReview(w))) log(`[weekly] ${w}: ราคายังไม่ครบ รอตรวจผล`);
      } catch (e) {
        error = e; // ผลตรวจล้มไม่ขวางการทำแผนใหม่
      }
    }
    await makePlan(targetWeek(now()), manual);
    if (error) throw error;
  }

  const api = {
    overview(): WeeklyOverview {
      return {
        target: targetWeek(now()),
        auto: files.auto,
        step,
        lastError,
        discord: deps.discord.state,
        disclaimer: DISCLAIMER,
        score: cumulative(),
        minCounted: WEEKLY_SCORE.minCounted,
        weeks: files.weeks().map((week) => {
          try {
            return { week, plan: files.plan(week) !== null, review: files.review(week) !== null, broken: null };
          } catch (e) {
            return { week, plan: false, review: false, broken: msg(e) };
          }
        }),
      };
    },
    get(week: string): WeeklyDetail {
      if (weekStart(week) === null) throw new WeeklyError('ไม่เจอสัปดาห์นี้', 404);
      return {
        week,
        plan: files.plan(week),
        review: files.review(week),
        status: files.status(week),
        canGenerate: week === targetWeek(now()) && missingSymbols(week, true).length > 0,
      };
    },
    /** กราฟของ 1 symbol ในแผน (อ่านอย่างเดียว) */
    chart(week: string, symbol: string): PlanChart {
      const { plan, review } = api.get(week);
      const s = plan?.symbols.find((x) => x.symbol === symbol);
      if (!s) throw new WeeklyError('แผนสัปดาห์นี้ไม่มีตัวนี้', 404);
      let facts: SymbolFacts | null = null;
      try {
        facts = files.facts(week)?.[symbol] ?? null;
      } catch (e) {
        log(`[weekly] ${msg(e)}`); // ไม่มีที่มาของราคา แต่ยังดูกราฟได้
      }
      return buildPlanChart({ store: deps.store, cfg: deps.findSymbol(symbol), plan: s, facts, review, week, now: now() });
    },
    /** ปุ่ม "สร้างแผน / เติมตัวที่ขาด" */
    generate: () => exclusive('เริ่มงาน', () => runAll(true)),
    sendDiscord: (week: string, what: 'plan' | 'review') =>
      exclusive('ส่งเข้า Discord', async () => {
        const { plan, review, status } = api.get(week);
        if (!plan) throw new WeeklyError('สัปดาห์นี้ยังไม่มีแผน', 404);
        if (what === 'plan') return sendPlan(plan, plan.symbols, status);
        if (!review) throw new WeeklyError('สัปดาห์นี้ยังไม่มีผลตรวจ', 404);
        return sendReview(review, plan, cumulative());
      }),
    setAuto(on: boolean) {
      files.auto = on;
      autoAfter = 0;
    },
    /** ทำเองตามเวลา — ไม่มีอะไรต้องทำก็ไม่แตะเน็ตหรือ agy */
    async tick(): Promise<void> {
      if (step !== null || !files.auto || now() < autoAfter) return;
      try {
        if (dueReviews().length === 0 && missingSymbols(targetWeek(now()), false).length === 0) return;
        autoAfter = now() + WEEKLY.retryMs;
        await exclusive('เริ่มงาน', () => runAll(false));
      } catch (e) {
        lastError = msg(e);
        log(`[weekly] ${msg(e)}`);
      }
    },
    start(firstMs = 15_000) {
      timers = [setTimeout(() => void api.tick(), firstMs), setInterval(() => void api.tick(), WEEKLY.tickMs)];
    },
    stop() {
      timers.forEach(clearTimeout);
      timers = [];
    },
  };
  return api;
}

/** ตัวเลขที่บทเรียนพูดถึงได้ = ราคาในแผนเดิม */
const lessonFacts = (plan: WeeklyPlan): SymbolFacts[] =>
  plan.symbols.map((s) => ({
    symbol: s.symbol, name: s.symbol, market: 'forex', digits: s.digits, asOf: s.asOf, close: s.close, previousWeek: null,
    changePct: { d1: null, w1: null, m1: null, m3: null, y1: null }, sma50: null, sma200: null, rsi14: null, atr14: null,
    high52w: s.close, low52w: s.close, structure: null, earningsDate: null, resistances: [], d1: [], w1: [],
    supports: s.scenarios.flatMap((x) => [x.trigger, x.target, x.invalidation]).map((price) => ({ price, touches: 0, strength: 1 as const })),
  }));

/** รวมศัพท์ไม่ให้ซ้ำ คำที่ไม่ผ่านการตรวจทิ้งไปเงียบๆ (ไม่กระทบแผน) */
function mergeTerms(old: readonly Term[], extra: readonly Term[]): Term[] {
  const out = new Map(old.map((t) => [t.word, t]));
  for (const t of extra) {
    if (typeof t?.word !== 'string' || !t.word.trim() || t.word.length > 60) continue;
    if (validateText(t.meaning, { prices: [], others: [] }, 'terms').length > 0) continue;
    const word = t.word.trim();
    if (!out.has(word)) out.set(word, { word, meaning: t.meaning.trim() });
  }
  return [...out.values()].slice(0, 20);
}
