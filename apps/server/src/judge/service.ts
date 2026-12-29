import { createHash } from 'node:crypto';
import {
  JUDGE,
  STRATEGIES,
  buildPacket,
  enterProfit,
  examDecision,
  examLooks,
  examState,
  findCandidates,
  getStrategy,
  isBucketClosed,
  pickItemsSteps,
  pilotReport,
  scoreJudge,
  type ExamDecision,
  type ExamRules,
  type JudgeCandidate,
  type JudgeItem,
  type JudgeMarket,
  type JudgePacket,
  type JudgePlan,
  type JudgeScore,
  type PilotReport,
  type PilotRules,
} from '@zonedee/core';
import { tradeCosts } from '../costs';
import type { CandleStore } from '../store';
import type { SymbolConfig } from '../symbols';
import { AgyNoAnswer, type Agy } from '../weekly/agy';
import { GUESS_SCHEMA, JUDGE_SCHEMA, cleanAnswer, guessPrompt, judgePrompt, judgeVersion } from './prompt';
import { isOpen, type JudgeRecord, type JudgeRun, type JudgeStore, type RunStatus } from './store';
import { validateAnswer } from './validate';

export const JUDGE_DISCLAIMER = 'บนกระดาษ ยังไม่พิสูจน์ ไม่ใช่คำแนะนำซื้อขาย';

/** จังหวะการลองใหม่เมื่อ agy ไม่ตอบ */
export const JUDGE_RETRY = {
  /** พักก่อนลองไม้เดิมซ้ำ (ลองทั้งหมด = จำนวนนี้ + 1 ครั้ง) */
  itemMs: [30_000, 120_000] as readonly number[],
  /** สองไม้ติดกันไม่ตอบ = โควต้าหมดหรือ agy ล่ม → รอแล้วลองใหม่ */
  waitMs: 30 * 60_000,
  maxWaits: 12,
  /** ลองไม้อื่นกี่ไม้ก่อนสรุปว่า agy ล่ม: เริ่มที่ probes แล้วเพิ่มทีละหนึ่งทุกครั้งที่รอ */
  probes: 2,
  maxProbes: 5,
  /** ฐานข้อมูลถูกล็อก: บันทึกคำตอบซ้ำ เพราะถามใหม่เท่ากับให้ตัดสินสองรอบ */
  saveMs: 5_000,
  saveTries: 6,
  /** ถามรุ่นของ agy ใหม่ทุกเท่านี้ (agy อัปเดตตัวเองได้ระหว่างสอบ) */
  versionMs: 10 * 60_000,
};

export class JudgeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface JudgeRules {
  pilot: PilotRules;
  exam: ExamRules;
}

export interface JudgeDeps {
  store: CandleStore;
  judge: JudgeStore;
  findSymbol: (symbol: string) => SymbolConfig | undefined;
  agy: Agy;
  version: () => Promise<string>;
  usage: () => Promise<string | null>;
  /** AGY_JUDGE_MODEL — ไม่ตั้ง = เริ่มไม่ได้ */
  model: string | undefined;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
  rules?: JudgeRules;
  /** ค่าเริ่มต้น: หาจากราคาใน store */
  markets?: () => Promise<JudgeMarket[]>;
}

export interface JudgeRunView {
  id: string;
  kind: JudgeRun['kind'];
  round: number;
  createdAt: number;
  finishedAt: number | null;
  status: RunStatus;
  version: string;
  model: string;
  note: string | null;
  usageBefore: string | null;
  usageAfter: string | null;
  /** done / total = ไม้ที่ใช้ได้ (ขั้นลองรวมจำนวนครั้งที่ถามให้เดา) */
  progress: { done: number; total: number; unusable: number };
  /** เวลาเฉลี่ยต่อครั้งที่เรียก AI */
  avgMs: number | null;
  agyVersions: string[];
  /** ขั้นลองที่จบแล้ว */
  report: PilotReport | null;
  rules: JudgeRules;
  /** การสอบที่จบแล้ว */
  score: JudgeScore | null;
  profit: 'yes' | 'no' | 'unclear' | null;
}

export interface JudgeOverview {
  disclaimer: string;
  model: string | null;
  version: string | null;
  /** กำลังทำอะไร (null = ว่าง) */
  step: string | null;
  pausing: boolean;
  lastError: string | null;
  /** เหตุผลที่ยังเริ่มไม่ได้ (null = เริ่มได้) */
  blocked: { pilot: string | null; exam: string | null; resume: string | null };
  /** จำนวนครั้งที่จะเรียก AI อย่างน้อย */
  calls: { pilot: number; exam: number };
  runs: JudgeRunView[];
}

export interface JudgeCardView {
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
  status: JudgeRecord['status'];
  answer: JudgeRecord['answer'];
  errors: string[];
  guess: JudgeRecord['guess'];
  /** เฉพาะการสอบ — ขั้นลองห้ามดูผลแพ้ชนะ */
  result: { fillPrice: number; entryTime: number; exitTime: number; exitPrice: number; exitReason: string; r: number } | null;
}

/** agy ไม่ให้คำตอบครบทุกครั้งที่ลอง · alive = agy ตอบกลับมา แค่ไม่มีคำตอบ (ไม่ใช่โควต้าหมด) */
class AgyDown extends Error {
  constructor(message: string, readonly alive: boolean) {
    super(message);
  }
}
/** ผู้ใช้กดพักระหว่างรอ */
class Paused extends Error {}

/** งานหนึ่งชิ้นที่ต้องถาม AI · ask คืน true = agy ตอบแล้ว, false = จบได้โดยไม่ต้องถาม */
interface Task {
  key: string;
  ask: () => Promise<boolean>;
  /** บันทึกว่าไม้นี้ agy ไม่ตอบ (เรียกเมื่อรู้ว่า agy ไม่ได้ล่ม) */
  giveUp: () => void;
}

const STALE_NOTE = 'คำสั่งหรือโมเดลเปลี่ยนกลางทาง จึงเริ่มใหม่ด้วยเวอร์ชันใหม่';
const NO_MODEL = 'ยังไม่ได้เลือกโมเดล — ดูรายชื่อด้วยคำสั่ง agy models แล้วใส่ AGY_JUDGE_MODEL ใน .env จากนั้นเปิดแอปใหม่';
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const breathe = () => new Promise<void>((r) => setImmediate(r));
const lockOf = (r: Pick<JudgeRun, 'version' | 'model' | 'seed' | 'plan' | 'rules'>) =>
  createHash('sha256').update(JSON.stringify([r.version, r.model, r.seed, r.plan, r.rules])).digest('hex');
/** ไม้ทุกท่าทีละช่อง (ช่องแรกของทุกท่าก่อน) */
const inOrder = (lists: Record<string, JudgeItem[]>): JudgeItem[] => {
  const all = Object.values(lists);
  return Array.from({ length: Math.max(0, ...all.map((l) => l.length)) }, (_, k) => all.flatMap((l) => l[k] ?? [])).flat();
};

export type JudgeService = ReturnType<typeof createJudgeService>;

export function createJudgeService(deps: JudgeDeps) {
  const { store, judge } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => void setTimeout(r, ms).unref()));
  const rules = deps.rules ?? { pilot: JUDGE.pilot, exam: JUDGE.exam };
  const model = deps.model?.trim() || undefined;
  const version = model ? judgeVersion(model) : null;

  /** กำลังทำอะไรอยู่ · ไม่ null = มีงานเบื้องหลัง */
  let step: string | null = null;
  let lastError: string | null = null;
  let pauseAsked = false;
  let wake: () => void = () => {};
  let job: Promise<void> = Promise.resolve();
  let agyVer: { at: number; text: string } | null = null;

  // เปิด server ใหม่: ไม่ใช้โควต้าเอง ต้องกดทำต่อ
  for (const r of judge.runs()) {
    if (r.status === 'running' || r.status === 'waiting') judge.saveRun({ ...r, status: 'paused', note: 'แอปปิดหรือเริ่มใหม่ระหว่างทำ กดทำต่อได้เลย' });
  }

  const openRun = () => judge.runs().find((r) => isOpen(r.status));

  function blockPilot(): JudgeError | null {
    if (!model) return new JudgeError(NO_MODEL);
    if (step !== null) return new JudgeError('กำลังทำงานอยู่ รอให้จบหรือกดพักก่อน', 409);
    const runs = judge.runs();
    if (runs.some((r) => isOpen(r.status) && r.version === version)) return new JudgeError('มีงานที่พักไว้ กดทำต่อให้จบก่อน', 409);
    const lastExam = runs.findLastIndex((r) => r.kind === 'exam' && !isOpen(r.status) && r.note !== STALE_NOTE);
    const rounds = runs.slice(lastExam + 1).filter((r) => r.kind === 'pilot').length;
    if (rounds >= rules.pilot.maxRounds) return new JudgeError(`ลองครบ ${rules.pilot.maxRounds} รอบแล้ว หยุดก่อนแล้วคุยกันว่าจะทำอย่างไรต่อ`, 409);
    return null;
  }

  function blockExam(): JudgeError | null {
    if (!model) return new JudgeError(NO_MODEL);
    if (step !== null) return new JudgeError('กำลังทำงานอยู่ รอให้จบหรือกดพักก่อน', 409);
    const runs = judge.runs();
    if (runs.some((r) => isOpen(r.status))) return new JudgeError('มีงานที่พักไว้ กดทำต่อให้จบก่อน', 409);
    const pilot = runs.filter((r) => r.kind === 'pilot').at(-1);
    if (!pilot) return new JudgeError('ต้องลองก่อนให้ผ่าน แล้วจึงสอบได้', 409);
    if (pilot.version !== version) return new JudgeError('คำสั่งหรือโมเดลเปลี่ยนไปหลังลอง ต้องลองใหม่ให้ผ่านก่อน', 409);
    if (pilot.status !== 'passed') return new JudgeError('การลองล่าสุดยังไม่ผ่าน จึงยังสอบไม่ได้', 409);
    if (runs.some((r) => r.kind === 'exam' && r.version === version && r.status !== 'void')) return new JudgeError('สอบด้วยเวอร์ชันนี้ไปแล้ว จะสอบใหม่ต้องเป็นเวอร์ชันใหม่', 409);
    return null;
  }

  function blockResume(): JudgeError | null {
    const run = openRun();
    if (!run) return new JudgeError('ไม่มีงานที่พักไว้');
    if (step !== null && !pauseAsked) return new JudgeError('กำลังทำงานอยู่แล้ว', 409);
    if (!model) return new JudgeError(NO_MODEL);
    if (run.model !== model) return new JudgeError(`งานนี้เริ่มด้วยโมเดล ${run.model} — ตั้ง AGY_JUDGE_MODEL กลับเป็นตัวนี้แล้วเปิดแอปใหม่ หรือเริ่มลองใหม่ด้วยโมเดลปัจจุบัน (งานนี้จะเป็นโมฆะ)`, 409);
    if (run.version !== version) return new JudgeError('คำสั่งที่ส่ง AI เปลี่ยนไปหลังเริ่มงานนี้ ทำต่อไม่ได้ — เริ่มลองใหม่ (งานนี้จะเป็นโมฆะ)', 409);
    return null;
  }

  // ── เตรียมไม้ ──────────────────────────────────────────────────────

  async function findMarkets(): Promise<JudgeMarket[]> {
    const out: JudgeMarket[] = [];
    for (const symbol of JUDGE.symbols) {
      step = `หาสัญญาณในอดีตของ ${symbol}`;
      const cfg = deps.findSymbol(symbol);
      const candles = store.range(symbol, JUDGE.tf, 0, now()).filter((c) => isBucketClosed(c.time, JUDGE.tf, now()));
      const last = candles.at(-1);
      if (!cfg || !last) throw new JudgeError(`ยังไม่มีราคา ${symbol} ${JUDGE.tf} ในเครื่อง — เปิด MT5 แล้วกดอัปเดตก่อน`, 503);
      const candidates: JudgeCandidate[] = [];
      for (const part of findCandidates(candles)) {
        candidates.push(...part);
        await breathe();
        if (pauseAsked) throw new Paused();
      }
      const fine = { tf: 'M1' as const, range: (a: number, b: number) => store.range(symbol, 'M1', a, b) };
      out.push({ symbol, candles, candidates, opts: { ...tradeCosts(cfg, JUDGE.tf, last.close).opts, fine, maxBarsInTrade: JUDGE.maxBarsInTrade } });
    }
    return out;
  }

  async function prepare(kind: JudgeRun['kind']): Promise<JudgeRun> {
    const runs = judge.runs();
    const exclude = new Set(runs.flatMap((r) => [r.plan.main, r.plan.reserves].flatMap((p) => Object.values(p).flat().map((x) => x.id))));
    const seed = JUDGE.seed + runs.length;
    const markets = await (deps.markets ?? findMarkets)();
    step = 'สุ่มไม้และล็อกรายการ';
    const { perStrategy, reserves } = kind === 'pilot' ? { perStrategy: rules.pilot.perStrategy, reserves: 0 } : rules.exam;
    const steps = pickItemsSteps(markets, { perStrategy: perStrategy + reserves, seed, exclude });
    let r = steps.next();
    while (!r.done) {
      await breathe();
      if (pauseAsked) throw new Paused();
      r = steps.next();
    }
    const cut = (from: number, to?: number) => Object.fromEntries(Object.entries(r.value as Record<string, JudgeItem[]>).map(([s, l]) => [s, l.slice(from, to)]));
    const plan: JudgePlan = { main: cut(0, perStrategy), reserves: cut(perStrategy) };
    const base = { version: version!, model: model!, seed, plan, rules };
    const createdAt = now();
    // งานเก่าที่ทำต่อไม่ได้แล้วเพราะเวอร์ชันเปลี่ยน
    for (const old of runs) if (isOpen(old.status)) judge.saveRun({ ...old, status: 'void', finishedAt: createdAt, note: STALE_NOTE });
    const run: JudgeRun = {
      id: `${kind}-${createdAt}`,
      kind,
      round: runs.filter((x) => x.kind === kind).length + 1,
      createdAt,
      finishedAt: null,
      status: 'running',
      ...base,
      lockHash: lockOf(base),
      usageBefore: await deps.usage(),
      usageAfter: null,
      note: null,
      score: null,
    };
    judge.saveRun(run);
    log(`[judge] เริ่ม${kind === 'pilot' ? 'ลอง' : 'สอบ'} ${inOrder(plan.main).length} ไม้ (${run.id})`);
    return run;
  }

  // ── ทำทีละไม้ ──────────────────────────────────────────────────────

  /** รอ แต่ตื่นทันทีเมื่อกดพัก */
  async function sleep(ms: number): Promise<void> {
    if (pauseAsked) throw new Paused();
    await Promise.race([wait(ms), new Promise<void>((r) => (wake = r))]);
    if (pauseAsked) throw new Paused();
  }

  async function askAgy(prompt: string, schema: object): Promise<{ draft: unknown; ms: number }> {
    for (let k = 0; ; k++) {
      const t = now();
      try {
        return { draft: await deps.agy.run(prompt, schema), ms: now() - t };
      } catch (e) {
        log(`[judge] agy ไม่ตอบ: ${msg(e)}`);
        const pause = JUDGE_RETRY.itemMs[k];
        const alive = e instanceof AgyNoAnswer;
        if (pause === undefined) throw new AgyDown(msg(e), alive);
        if (pauseAsked) throw new Paused();
        if (!alive) await sleep(pause);
      }
    }
  }

  async function agyVersionNow(): Promise<string> {
    if (!agyVer || now() - agyVer.at > JUDGE_RETRY.versionMs) agyVer = { at: now(), text: await deps.version().catch(() => 'ไม่ทราบ') };
    return agyVer.text;
  }

  /** สร้างข้อมูลใหม่จากราคาในเครื่อง · null = สัญญาณไม่ตรงกับที่ล็อกไว้แล้ว */
  function rebuild(item: JudgeItem): JudgePacket | null {
    const cfg = deps.findSymbol(item.symbol);
    const window = store.latest(item.symbol, JUDGE.tf, JUDGE.windowBars, item.time + 1);
    const last = window.at(-1);
    if (!cfg || window.length < JUDGE.windowBars || last?.time !== item.time) return null;
    const built = buildPacket(window, item.strategy, tradeCosts(cfg, JUDGE.tf, last.close).opts.spread ?? 0);
    if (!built) return null;
    const s = built.signal;
    const same = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;
    return s.direction === item.direction && s.entryType === item.entryType && same(s.entry, item.entry) && same(s.sl, item.sl) && same(s.tp, item.tp) ? built.packet : null;
  }

  async function work(run: JudgeRun): Promise<void> {
    const records = new Map(judge.records(run.id).map((r) => [r.itemId, r]));
    const packets = new Map<string, JudgePacket>();
    const save = (r: JudgeRecord) => {
      judge.saveRecord(run.id, r);
      records.set(r.itemId, r);
    };
    /** คำตอบที่จ่ายโควต้าไปแล้วต้องไม่หายเพราะฐานข้อมูลถูกล็อกชั่วคราว */
    const saveAnswer = async (r: JudgeRecord): Promise<void> => {
      for (let k = 1; ; k++) {
        try {
          return save(r);
        } catch (e) {
          if (k >= JUDGE_RETRY.saveTries) throw e;
          log(`[judge] บันทึกคำตอบไม่ได้ จะลองใหม่: ${msg(e)}`);
          await wait(JUDGE_RETRY.saveMs);
        }
      }
    };
    const update = (patch: Partial<JudgeRun>) => {
      Object.assign(run, patch);
      judge.saveRun(run);
    };
    const finish = async (status: RunStatus, note: string | null, score: JudgeScore | null = null) => {
      update({ status, note, score, usageAfter: await deps.usage(), finishedAt: now() });
      log(`[judge] ${run.id} จบ: ${status}${note ? ` (${note})` : ''}`);
      return 'finished' as const;
    };
    const unusable = (item: JudgeItem, why: string, guessed = true): void =>
      save({ itemId: item.id, at: now(), status: 'unusable', answer: null, errors: [why], guessed, guess: null, agyVersion: agyVer?.text ?? 'ไม่ทราบ', ms: 0 });

    const decide = (item: JudgeItem): Task => ({
      key: `ask:${item.id}`,
      giveUp: () => unusable(item, 'agy ไม่ตอบ', run.kind === 'exam'),
      ask: async () => {
        const packet = rebuild(item);
        if (!packet) {
          unusable(item, 'ราคาในเครื่องเปลี่ยนหลังล็อก');
          return false;
        }
        const prompt = judgePrompt(packet);
        judge.savePrompt(run.id, item.id, prompt);
        const ver = await agyVersionNow();
        const { draft, ms } = await askAgy(prompt, JUDGE_SCHEMA);
        const errors = validateAnswer(draft, packet);
        const ok = errors.length === 0;
        if (run.kind === 'pilot') packets.set(item.id, packet);
        await saveAnswer({ itemId: item.id, at: now(), status: ok ? 'ok' : 'unusable', answer: ok ? cleanAnswer(draft) : null, errors, guessed: run.kind === 'exam', guess: null, agyVersion: ver, ms });
        return true;
      },
    });

    const guess = (item: JudgeItem): Task => {
      const record = (g: JudgeRecord['guess']): JudgeRecord => ({ ...records.get(item.id)!, guessed: true, guess: g });
      const done = (g: JudgeRecord['guess']) => save(record(g));
      return {
        key: `guess:${item.id}`,
        giveUp: () => done(null),
        ask: async () => {
          const packet = packets.get(item.id) ?? rebuild(item);
          if (!packet) {
            done(null);
            return false;
          }
          const { draft } = await askAgy(guessPrompt(packet), GUESS_SCHEMA);
          const g = draft as { symbol?: unknown; year?: unknown } | null;
          await saveAnswer(record(typeof g?.symbol === 'string' && JUDGE.symbols.includes(g.symbol) && Number.isInteger(g.year) ? { symbol: g.symbol, year: g.year as number } : null));
          return true;
        },
      };
    };

    interface Entry {
      task: Task;
      item: JudgeItem;
    }
    /** งานถัดไปที่ไม่ใช่ตัวที่พักไว้ · null = เหลือแค่ตัวที่พักไว้ · finished = จบการรันแล้ว */
    async function next(parked: readonly Entry[]): Promise<Entry | null | 'finished'> {
      if (run.kind === 'pilot') {
        const held = new Set(parked.map((p) => p.task.key));
        const items = inOrder(run.plan.main);
        // ถามให้เดาหลังตัดสินครบ — ยกเว้นเหลือแต่ไม้ที่ agy ไม่ตอบ ให้ใช้คำถามเดาเช็กว่า agy ยังทำงานไหม
        const pending = [...items.filter((x) => !records.has(x.id)).map((item) => ({ item, task: decide(item) })), ...items.filter((x) => records.get(x.id)?.guessed === false).map((item) => ({ item, task: guess(item) }))];
        const free = pending.find((x) => !held.has(x.task.key));
        if (free) return free;
        if (parked.length) return null;
        if (lockOf(run) !== run.lockHash) return finish('void', 'รายการไม้หรือเกณฑ์ถูกแก้หลังล็อก');
        const report = reportOf(run, records);
        return finish(report.passed ? 'passed' : 'failed', report.failed.join(' · ') || null);
      }

      const status = new Map([...records].map(([id, r]) => [id, r.status]));
      for (const p of parked) status.set(p.item.id, 'unusable'); // ลองไม้ถัดไปก่อน ยังไม่บันทึก
      const st = examState(run.plan, status);
      if (parked.length) {
        // ไม้สำรองของท่านั้นไม่เหลือให้ลอง → ถามไม้ถัดๆ ไปของท่าอื่นล่วงหน้าแทน (คำตอบใช้เมื่อถึงคิว)
        const other = st.next ?? inOrder(run.plan.main).find((x) => !status.has(x.id));
        return other ? { task: decide(other), item: other } : null;
      }
      const looks = examLooks(run.rules.exam);
      const strategyName = (id: string) => getStrategy(id)?.name ?? id;
      if (st.exhausted) return finish('void', `ไม้สำรองของ${strategyName(st.exhausted)}หมด (คำตอบใช้ไม่ได้มากเกินไป)`);
      if (st.used.length === looks.first || st.used.length === looks.full) {
        if (lockOf(run) !== run.lockHash) return finish('void', 'รายการไม้หรือเกณฑ์ถูกแก้หลังล็อก');
        const score = scoreJudge(st.used.map((x) => ({ strategy: x.strategy, decision: records.get(x.id)!.answer!.decision, r: x.r })));
        const d: ExamDecision = examDecision(score, st.used.length, st.unusable, run.rules.exam);
        if (d === 'void') return finish('void', score.gap === null ? 'AI ตัดสินเหมือนกันทุกไม้ จึงเทียบไม่ได้' : `คำตอบใช้ไม่ได้ ${st.unusable} ไม้ เกินเกณฑ์ที่ล็อกไว้`, score);
        if (d !== 'continue') return finish(d, st.used.length === looks.full ? null : `หยุดที่ ${looks.first} ไม้ตามเกณฑ์ เพราะไม้ที่ให้เข้าไม่ดีกว่าไม้ที่ให้ข้าม`, score);
      }
      if (!st.next) throw new Error('การสอบไม่มีไม้ถัดไปแต่ยังตัดสินไม่ได้');
      return { task: decide(st.next), item: st.next };
    }

    /** ไม้ที่ agy ไม่ตอบ ยังไม่รู้ว่าไม้มีปัญหาเองหรือ agy ล่ม */
    let parked: Entry[] = [];
    let waits = 0;

    /** เพิ่งรู้ว่า agy ยังทำงาน: กลับไปลองไม้ที่พักไว้อีกรอบ ยังไม่ตอบ = ไม้นั้นมีปัญหาเอง */
    async function recheck(): Promise<void> {
      waits = 0;
      if (run.status !== 'running') update({ status: 'running', note: null });
      while (parked.length > 0) {
        const [p, ...rest] = parked as [Entry, ...Entry[]];
        parked = rest;
        try {
          await p.task.ask();
        } catch (e) {
          if (!(e instanceof AgyDown)) throw e;
          p.task.giveUp();
          // agy อาจเพิ่งล่มพอดี ไม้ที่เหลือจึงต้องรอหลักฐานใหม่ก่อน
          if (!e.alive) return;
        }
      }
    }

    update({ status: 'running', note: null });
    for (;;) {
      try {
        if (pauseAsked) throw new Paused();
        step = run.kind === 'pilot' ? 'กำลังลอง' : 'กำลังสอบ';
        const n = await next(parked);
        if (n === 'finished') return;
        let down = 'เหลือแต่ไม้ที่ agy ไม่ตอบ';
        if (n) {
          try {
            if (await n.task.ask()) await recheck();
            await breathe();
            continue;
          } catch (e) {
            if (!(e instanceof AgyDown)) throw e;
            if (e.alive) {
              n.task.giveUp();
              await recheck();
              continue;
            }
            parked.push(n);
            if (parked.length < Math.min(JUDGE_RETRY.probes + waits, JUDGE_RETRY.maxProbes)) continue;
            down = e.message;
          }
        }
        if (++waits > JUDGE_RETRY.maxWaits) {
          if (!n) {
            // ไม่มีไม้อื่นให้เทียบ และรอนานกว่าโควต้ารอบ 5 ชั่วโมงแล้ว → ถือว่าไม้มีปัญหาเอง ไม่ให้ค้างตลอดไป
            for (const p of parked) p.task.giveUp();
            parked = [];
            waits = 0;
            continue;
          }
          update({ status: 'paused', note: `agy ไม่ตอบมานาน พักไว้ก่อน กดทำต่อเมื่อพร้อม (${down})` });
          return;
        }
        update({ status: 'waiting', note: `agy ยังไม่ตอบ อาจเพราะโควต้าหมด จะลองใหม่เองทุก ${JUDGE_RETRY.waitMs / 60_000} นาที (${down})` });
        step = 'รอ agy';
        parked = [];
        await sleep(JUDGE_RETRY.waitMs);
      } catch (e) {
        if (!(e instanceof Paused)) throw e;
        update({ status: 'paused', note: null });
        return;
      }
    }
  }

  function reportOf(run: JudgeRun, records: ReadonlyMap<string, JudgeRecord>): PilotReport {
    return pilotReport(
      inOrder(run.plan.main).map((x) => {
        const r = records.get(x.id);
        return { status: r?.status ?? 'unusable', decision: r?.answer?.decision ?? null, symbol: x.symbol, year: new Date(x.time).getUTCFullYear(), guess: r?.guess ?? null };
      }),
      run.rules.pilot,
    );
  }

  /** ทำงานเบื้องหลัง — ข้อผิดพลาดอยู่ใน lastError และการรันกลายเป็นพัก */
  function background(first: string, run: () => Promise<JudgeRun>): void {
    step = first;
    lastError = null;
    pauseAsked = false;
    job = (async () => {
      try {
        await work(await run());
      } catch (e) {
        if (e instanceof Paused) return;
        lastError = msg(e);
        log(`[judge] ${lastError}`);
        try {
          const open = openRun();
          if (open && open.status !== 'paused') judge.saveRun({ ...open, status: 'paused', note: lastError });
        } catch (again) {
          // ฐานข้อมูลยังเขียนไม่ได้ — เปิดแอปใหม่แล้วการรันจะเป็นพักเอง ห้ามให้ server ล้ม
          log(`[judge] บันทึกสถานะพักไม่ได้: ${msg(again)}`);
        }
      } finally {
        step = null;
        pauseAsked = false;
      }
    })();
  }

  function view(run: JudgeRun): JudgeRunView {
    const records = judge.records(run.id);
    const byId = new Map(records.map((r) => [r.itemId, r]));
    const open = isOpen(run.status);
    const asked = records.filter((r) => r.ms > 0);
    const pilot = run.kind === 'pilot';
    const items = inOrder(run.plan.main).length;
    return {
      id: run.id, kind: run.kind, round: run.round, createdAt: run.createdAt, finishedAt: run.finishedAt, status: run.status,
      version: run.version, model: run.model, note: run.note, usageBefore: run.usageBefore, usageAfter: run.usageAfter, rules: run.rules,
      progress: {
        done: pilot ? records.length + records.filter((r) => r.guessed).length : examState(run.plan, new Map(records.map((r) => [r.itemId, r.status]))).used.length,
        total: pilot ? items * 2 : items,
        unusable: records.filter((r) => r.status === 'unusable').length,
      },
      avgMs: asked.length ? asked.reduce((a, r) => a + r.ms, 0) / asked.length : null,
      agyVersions: [...new Set(records.map((r) => r.agyVersion))],
      report: pilot && (run.status === 'passed' || run.status === 'failed') ? reportOf(run, byId) : null,
      score: open ? null : run.score,
      profit: open || !run.score ? null : enterProfit(run.score),
    };
  }

  function finished(runId: string): JudgeRun {
    const run = judge.runs().find((r) => r.id === runId);
    if (!run) throw new JudgeError('ไม่เจอการรันนี้', 404);
    if (isOpen(run.status)) throw new JudgeError('ดูทีละไม้ได้หลังจบแล้ว', 409);
    return run;
  }

  return {
    overview(): JudgeOverview {
      return {
        disclaimer: JUDGE_DISCLAIMER,
        model: model ?? null,
        version,
        step,
        pausing: pauseAsked,
        lastError,
        blocked: { pilot: blockPilot()?.message ?? null, exam: blockExam()?.message ?? null, resume: blockResume()?.message ?? null },
        calls: { pilot: rules.pilot.perStrategy * STRATEGIES.length * 2, exam: examLooks(rules.exam).full },
        runs: judge.runs().reverse().map(view),
      };
    },

    /** เริ่มลองหรือสอบ — ตอบทันที งานทำเบื้องหลัง */
    start(kind: JudgeRun['kind']): void {
      const why = kind === 'pilot' ? blockPilot() : blockExam();
      if (why) throw why;
      background('เตรียมไม้', () => prepare(kind));
    },

    pause(): void {
      if (step === null) throw new JudgeError('ไม่มีงานที่กำลังทำ');
      pauseAsked = true;
      wake();
    },

    resume(): void {
      const why = blockResume();
      if (why) throw why;
      if (step !== null) pauseAsked = false; // กดพักแล้วเปลี่ยนใจก่อนไม้ปัจจุบันจบ
      else background('เริ่มทำต่อ', async () => openRun()!);
    },

    items(runId: string): JudgeCardView[] {
      const run = finished(runId);
      const items = new Map([run.plan.main, run.plan.reserves].flatMap((p) => Object.values(p).flat()).map((x) => [x.id, x]));
      return judge.records(run.id).flatMap((r) => {
        const x = items.get(r.itemId);
        if (!x) return [];
        return {
          id: x.id, symbol: x.symbol, strategy: x.strategy, strategyName: getStrategy(x.strategy)?.name ?? x.strategy, time: x.time,
          direction: x.direction, entryType: x.entryType, entry: x.entry, sl: x.sl, tp: x.tp,
          status: r.status, answer: r.answer, errors: r.errors, guess: r.guess,
          result: run.kind === 'exam' ? { fillPrice: x.fillPrice, entryTime: x.entryTime, exitTime: x.exitTime, exitPrice: x.exitPrice, exitReason: x.exitReason, r: x.r } : null,
        };
      });
    },

    /** ข้อความที่ AI เห็น */
    prompt(runId: string, itemId: string): string {
      const text = judge.prompt(finished(runId).id, itemId);
      if (text === null) throw new JudgeError('ไม่มีข้อความของไม้นี้ (ไม่ได้ส่งให้ AI หรือกู้คืนจากชุดสำรอง)', 404);
      return text;
    },

    /** รอให้งานเบื้องหลังหยุด (ใช้ในเทสต์) */
    idle: () => job,
  };
}
