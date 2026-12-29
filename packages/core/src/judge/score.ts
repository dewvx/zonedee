import { createRng } from '../random';
import { STRATEGIES } from '../strategies';
import { JUDGE, type ExamRules, type PilotRules } from './config';

export interface JudgeSide {
  n: number;
  meanR: number | null;
  /** ช่วงเชื่อมั่น 95% ของ meanR */
  low: number | null;
  high: number | null;
}

export interface JudgeScore {
  /** R ต่อไม้จริง ไม่หักค่าเฉลี่ยของท่า */
  all: JudgeSide;
  enter: JudgeSide;
  skip: JudgeSide;
  /** ตัวเลขหลัก: ไม้ที่เข้าดีกว่าไม้ที่ข้ามกี่ R เทียบในท่าเดียวกันแล้ว · null = มีแค่ฝั่งเดียว */
  gap: number | null;
  low: number | null;
  high: number | null;
  byStrategy: { strategy: string; all: JudgeSide; enter: JudgeSide; skip: JudgeSide }[];
}

export interface JudgeRow {
  strategy: string;
  decision: 'enter' | 'skip';
  r: number;
}

/** ผลรวมของไม้ชุดหนึ่ง: จำนวนและผลรวม R ทั้งหมด / เฉพาะที่เข้า */
interface Sum {
  n: number;
  r: number;
  enterN: number;
  enterR: number;
}

const mean = (sum: number, n: number) => (n > 0 ? sum / n : null);
const parts = (s: Sum) => ({ all: mean(s.r, s.n), enter: mean(s.enterR, s.enterN), skip: mean(s.r - s.enterR, s.n - s.enterN) });

/**
 * gap = เฉลี่ย (r − ค่าเฉลี่ยของท่า) ของไม้ที่เข้า − ของไม้ที่ข้าม
 * หักค่าเฉลี่ยของแต่ละท่าก่อน กัน AI ได้คะแนนเพราะแค่ชอบท่าที่เสียน้อยกว่า
 */
function gapOf(groups: readonly Sum[]): number | null {
  let [enterN, enterD, skipN, skipD] = [0, 0, 0, 0];
  for (const g of groups) {
    if (g.n === 0) continue;
    const m = g.r / g.n;
    const skips = g.n - g.enterN;
    enterN += g.enterN;
    enterD += g.enterR - m * g.enterN;
    skipN += skips;
    skipD += g.r - g.enterR - m * skips;
  }
  return enterN && skipN ? enterD / enterN - skipD / skipN : null;
}

const total = (groups: readonly Sum[]): Sum =>
  groups.reduce((a, g) => ({ n: a.n + g.n, r: a.r + g.r, enterN: a.enterN + g.enterN, enterR: a.enterR + g.enterR }), { n: 0, r: 0, enterN: 0, enterR: 0 });

function sumOf(rows: readonly JudgeRow[], pick: (i: number) => number = (i) => i): Sum {
  const s: Sum = { n: rows.length, r: 0, enterN: 0, enterR: 0 };
  for (let i = 0; i < rows.length; i++) {
    const x = rows[pick(i)]!;
    s.r += x.r;
    if (x.decision === 'enter') {
      s.enterN++;
      s.enterR += x.r;
    }
  }
  return s;
}

/** ช่วง 2.5–97.5 เปอร์เซ็นไทล์ (ข้ามรอบที่คิดไม่ได้) */
function interval(values: readonly (number | null)[]): { low: number | null; high: number | null } {
  const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (v.length === 0) return { low: null, high: null };
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))]!;
  return { low: q(0.025), high: q(0.975) };
}

/** คะแนนพร้อมช่วงจาก bootstrap: สุ่มซ้ำภายในท่า และคิดค่าเฉลี่ยของท่าใหม่ทุกรอบ */
export function scoreJudge(rows: readonly JudgeRow[], o: { seed?: number; resamples?: number } = {}): JudgeScore {
  const byId = new Map<string, JudgeRow[]>();
  for (const r of rows) {
    const list = byId.get(r.strategy);
    if (list) list.push(r);
    else byId.set(r.strategy, [r]);
  }
  const ids = [...byId.keys()];
  const groups = ids.map((s) => byId.get(s)!);
  const real = groups.map((g) => sumOf(g));

  const rng = createRng(o.seed ?? JUDGE.seed);
  const runs: Sum[][] = [];
  for (let k = 0; k < (o.resamples ?? JUDGE.resamples); k++) runs.push(groups.map((g) => sumOf(g, () => Math.floor(rng() * g.length))));

  const side = (s: Sum, draws: readonly Sum[]) => {
    const [m, d] = [parts(s), draws.map(parts)];
    const make = (key: keyof typeof m, n: number): JudgeSide => {
      const ci = n > 1 ? interval(d.map((x) => x[key])) : { low: null, high: null };
      return { n, meanR: m[key], ...ci };
    };
    return { all: make('all', s.n), enter: make('enter', s.enterN), skip: make('skip', s.n - s.enterN) };
  };
  const gap = gapOf(real);
  return {
    ...side(total(real), runs.map(total)),
    gap,
    ...(gap === null ? { low: null, high: null } : interval(runs.map(gapOf))),
    byStrategy: ids.map((strategy, i) => ({ strategy, ...side(real[i]!, runs.map((r) => r[i]!)) })),
  };
}

export type ExamDecision = 'continue' | 'passed' | 'unknown' | 'no-better' | 'void';

/** จุดที่ดูผลได้ (จำนวนไม้ที่ใช้ได้): ครั้งแรก และครบ */
export const examLooks = (rules: ExamRules = JUDGE.exam) => ({ first: rules.firstLook * STRATEGIES.length, full: rules.perStrategy * STRATEGIES.length });

/** ตัดสินผลสอบตามเกณฑ์ที่ล็อกไว้ — done = ไม้ที่ใช้ได้ · นอกจากสองจุดที่กำหนดไว้ ห้ามตัดสิน */
export function examDecision(score: JudgeScore, done: number, unusable: number, rules: ExamRules = JUDGE.exam): ExamDecision {
  const look = examLooks(rules);
  if (done !== look.first && done !== look.full) return 'continue';
  if (unusable / (done + unusable) > rules.maxUnusable || score.gap === null) return 'void';
  if (done === look.first) return score.gap < 0 ? 'no-better' : 'continue';
  if (score.low !== null && score.low > 0) return 'passed';
  return score.gap > 0 ? 'unknown' : 'no-better';
}

/** ไม้ที่ AI ให้เข้า กำไรหลังหักต้นทุนหรือยัง (ผ่านการสอบไม่ได้แปลว่ากำไร) */
export function enterProfit(score: JudgeScore): 'yes' | 'no' | 'unclear' {
  const { low, high } = score.enter;
  return low !== null && low > 0 ? 'yes' : high !== null && high < 0 ? 'no' : 'unclear';
}

export interface PilotRow {
  status: 'ok' | 'unusable';
  decision: 'enter' | 'skip' | null;
  symbol: string;
  year: number;
  guess: { symbol: string; year: number } | null;
}

export interface PilotReport {
  valid: number;
  enter: number;
  symbolHits: number;
  yearHits: number;
  bothHits: number;
  passed: boolean;
  /** ข้อที่ไม่ผ่าน (ภาษาคน) */
  failed: string[];
}

/** ผลขั้นลอง — ห้ามมีผลแพ้ชนะของไม้ */
export function pilotReport(rows: readonly PilotRow[], rules: PilotRules = JUDGE.pilot): PilotReport {
  const valid = rows.filter((r) => r.status === 'ok').length;
  const enter = rows.filter((r) => r.status === 'ok' && r.decision === 'enter').length;
  const symbolOk = (r: PilotRow) => r.guess?.symbol === r.symbol;
  const yearOk = (r: PilotRow) => r.guess !== null && Math.abs(r.guess.year - r.year) <= 1;
  const yearHits = rows.filter(yearOk).length;
  const bothHits = rows.filter((r) => symbolOk(r) && yearOk(r)).length;
  const failed: string[] = [];
  if (valid < rules.minValid) failed.push(`คำตอบใช้ได้ ${valid} ไม้ (ต้องอย่างน้อย ${rules.minValid})`);
  if (enter < rules.minEnter || enter > rules.maxEnter) failed.push(`ให้เข้า ${enter} ไม้ (ต้องอยู่ระหว่าง ${rules.minEnter}–${rules.maxEnter})`);
  if (bothHits > rules.maxBoth) failed.push(`เดาถูกทั้งคู่และปี ${bothHits} ไม้ (ต้องไม่เกิน ${rules.maxBoth})`);
  if (yearHits > rules.maxYear) failed.push(`เดาปีถูก ${yearHits} ไม้ (ต้องไม่เกิน ${rules.maxYear})`);
  return { valid, enter, symbolHits: rows.filter(symbolOk).length, yearHits, bothHits, passed: failed.length === 0, failed };
}
