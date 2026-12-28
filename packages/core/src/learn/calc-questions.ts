import { calcPosition } from '../risk/position';
import type { Candle } from '../types';
import { atr } from '../indicators/atr';
import { fmtPrice, pick } from './chart-questions';
import { LEARN } from './config';
import type { LearnQuestion, LessonId, QuestionInput } from './types';

type Rng = () => number;

const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const base = (lesson: LessonId, variant: string, q: QuestionInput): Pick<LearnQuestion, 'lesson' | 'variant' | 'symbol' | 'tf' | 'chart' | 'solution'> => ({
  lesson, variant, symbol: q.symbol, tf: null, chart: null, solution: [],
});
/** ปัดระยะให้เป็นเลขกลมๆ คิดตามได้ */
const roundPoints = (points: number) => {
  const step = 10 ** Math.max(1, Math.floor(Math.log10(points)) - 1) * 5;
  return Math.max(step, Math.round(points / step) * step);
};
const atrPoints = (c: readonly Candle[], digits: number) => {
  const a = atr(c, LEARN.atrPeriod).at(-1);
  return a ? a * 10 ** digits : null;
};

// ── บท 5 ──────────────────────────────────────────────────────────────

export function costQuestion(variant: string, q: QuestionInput, rng: Rng): LearnQuestion | null {
  const spec = q.spec;
  if (!spec || !q.spreadPoints) return null;
  const point = 10 ** -spec.digits;
  const spread = Math.round((q.spreadPoints * pick([0.8, 1, 1.4, 2], rng)) / 5) * 5;
  if (variant === 'money') {
    const lots = pick([0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1], rng);
    const perPoint = (point / spec.tickSize) * spec.tickValue;
    const cost = spread * perPoint * lots;
    const tol = Math.max(cost * LEARN.moneyTolerance, 0.005);
    return {
      ...base('cost', variant, q),
      prompt: 'เปิดไม้นี้ปุ๊บ ติดลบจาก spread กี่ดอลลาร์',
      facts: [
        { label: 'ตัวที่เทรด', value: q.symbol },
        { label: 'Spread', value: `${spread} points` },
        { label: 'ขนาดไม้', value: `${lots} lot` },
        { label: '1 lot ขยับ 1 point', value: money(perPoint) },
      ],
      answer: { kind: 'number', unit: 'ดอลลาร์', min: cost - tol, max: cost + tol, shown: Number(cost.toFixed(2)) },
      explain: `${spread} × ${money(perPoint)} × ${lots} = ${money(cost)} ราคาต้องวิ่งถูกทางเท่านี้ก่อนถึงจะเท่าทุน`,
    };
  }
  const sl = spread * pick([2, 4, 5, 10, 20], rng);
  const r = spread / sl;
  return {
    ...base('cost', variant, q),
    prompt: 'Spread กินไปกี่ R ของไม้นี้ (1R = ระยะจากราคาเข้าถึง SL)',
    facts: [
      { label: 'Spread', value: `${spread} points` },
      { label: 'ระยะ SL', value: `${sl.toLocaleString('en-US')} points` },
    ],
    answer: { kind: 'number', unit: 'R', min: r - 0.006, max: r + 0.006, shown: Number(r.toFixed(2)) },
    explain: `${spread} ÷ ${sl.toLocaleString('en-US')} = ${r.toFixed(2)}R ต่อไม้ เทรด 100 ไม้เสียไป ${(r * 100).toFixed(0)}R ยิ่ง SL แคบ (มักเจอใน TF เล็ก) ยิ่งเสียเปรียบ`,
  };
}

// ── บท 6 ──────────────────────────────────────────────────────────────

export function rQuestion(variant: string, q: QuestionInput, rng: Rng): LearnQuestion | null {
  const pts = atrPoints(q.candles, q.digits);
  const last = q.candles.at(-1);
  if (!pts || !last) return null;
  const point = 10 ** -q.digits;
  const dist = roundPoints(pts * 0.6) * point;
  const long = rng() < 0.5;
  const s = long ? 1 : -1;
  const rr = pick([1.5, 2, 3], rng);
  const r = { sl: -1, 'partial-loss': pick([-0.8, -0.5, -0.2], rng), 'partial-win': pick([0.5, 0.8, 1.2], rng), tp: rr }[variant];
  if (r === undefined) return null;
  const round = (v: number) => Number(v.toFixed(q.digits));
  const entry = round(last.close);
  const sl = round(entry - s * dist);
  const tp = round(entry + s * rr * dist);
  const exit = round(entry + s * r * dist);
  if (sl <= 0 || tp <= 0) return null;
  const real = (s * (exit - entry)) / Math.abs(entry - sl);
  const p = (v: number) => fmtPrice(v, q.digits);
  return {
    ...base('r', variant, q),
    prompt: `ไม้${long ? 'ซื้อ (Buy)' : 'ขาย (Sell)'} นี้จบที่กี่ R (ใส่ลบถ้าขาดทุน)`,
    facts: [
      { label: 'ราคาเข้า', value: p(entry) },
      { label: 'SL', value: p(sl) },
      { label: 'TP', value: p(tp) },
      { label: 'ปิดไม้ที่', value: p(exit) },
    ],
    answer: { kind: 'number', unit: 'R', min: real - LEARN.rTolerance, max: real + LEARN.rTolerance, shown: Number(real.toFixed(2)) },
    explain: `1R = ${p(Math.abs(entry - sl))} (ระยะเข้าถึง SL) ไม้นี้${real < 0 ? 'เสีย' : 'ได้'} ${p(Math.abs(exit - entry))} จึงจบที่ ${real > 0 ? '+' : ''}${real.toFixed(2)}R ยังไม่หัก spread`,
  };
}

// ── บท 7 ──────────────────────────────────────────────────────────────

export function sizeQuestion(variant: string, q: QuestionInput, rng: Rng): LearnQuestion | null {
  const { spec } = q;
  const pts = atrPoints(q.candles, q.digits);
  const last = q.candles.at(-1);
  if (!spec || !pts || !last || spec.unit !== 'lot') return null;
  const small = variant === 'too-small';
  const balance = pick(small ? [50, 100, 200] : [500, 1000, 2000, 5000, 10_000], rng);
  const riskPct = pick([1, 2], rng);
  const slPoints = roundPoints(pts * pick([0.3, 0.5, 0.8], rng));
  const spreadPoints = q.spreadPoints ?? 0;
  const entry = Number(last.close.toFixed(q.digits));
  const pos = calcPosition({ spec, balance, riskPct, entry, sl: entry - slPoints * 10 ** -spec.digits, spreadPoints });
  if (!pos.valid || (small ? pos.lots !== 0 : pos.lots <= 0)) return null;
  const f = `(${slPoints.toLocaleString('en-US')} + ${spreadPoints}) points × ${money(pos.lossPerLot / (slPoints + spreadPoints))} = ${money(pos.lossPerLot)} ต่อ 1 lot`;
  return {
    ...base('size', variant, q),
    prompt: `เปิดได้มากสุดกี่ lot โดยไม่เสี่ยงเกินที่ตั้งใจ (ปัดลง 2 ตำแหน่ง · เปิดขั้นต่ำ ${spec.volumeMin} ไม่ได้ให้ตอบ 0)`,
    facts: [
      { label: 'ตัวที่เทรด', value: q.symbol },
      { label: 'ทุน', value: money(balance) },
      { label: 'ยอมเสีย', value: `${riskPct}% ของทุน` },
      { label: 'ระยะ SL', value: `${slPoints.toLocaleString('en-US')} points` },
      { label: 'Spread', value: `${spreadPoints} points` },
      { label: '1 lot ขยับ 1 point', value: money(pos.lossPerLot / (slPoints + spreadPoints)) },
    ],
    // มากกว่า = เสี่ยงเกินที่ตั้งใจ จึงไม่ให้คลาดขึ้นเลย
    answer: { kind: 'number', unit: 'lot', min: pos.lots * (1 - LEARN.lotSlack) - 1e-9, max: pos.lots + 1e-9, shown: pos.lots },
    explain: small
      ? `ยอมเสียได้ ${money(pos.riskAmount)} แต่ lot ขั้นต่ำก็เสี่ยงแล้ว ${money(pos.minLotRisk)} ไม้นี้จึงต้องข้าม ไม่ใช่ฝืนเปิด`
      : `ยอมเสียได้ ${money(pos.riskAmount)} · ถ้าโดน SL เสีย ${f} · ${money(pos.riskAmount)} ÷ ${money(pos.lossPerLot)} แล้วปัดลง = ${pos.lots} lot`,
  };
}

// ── บท 17 ─────────────────────────────────────────────────────────────

const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}R`;

export function proofQuestion(variant: string, q: QuestionInput, rng: Rng): LearnQuestion | null {
  const between = (lo: number, hi: number) => lo + rng() * (hi - lo);
  const n = Math.round(variant === 'trades' ? between(8, 60) : between(180, 900));
  const net = variant === 'net' ? -between(0.04, 0.2) : between(0.08, 0.3);
  const oos = variant === 'oos' ? -between(0.05, 0.25) : variant === 'net' ? -between(0.03, 0.2) : between(0.05, 0.25);
  const pct = Math.round(variant === 'random' ? between(40, 85) : variant === 'net' ? between(10, 60) : between(96, 99));
  const win = Math.round(between(38, 82));
  const label: Record<string, string> = {
    trades: 'จำนวนไม้น้อยไป',
    net: 'ขาดทุนหลังหักต้นทุน',
    oos: 'ช่วงที่กันไว้ขาดทุน',
    random: 'ไม่ต่างจากการเข้าสุ่ม',
    pass: 'ผ่านครบ 4 ด่าน',
  };
  const why: Record<string, string> = {
    trades: `มีแค่ ${n} ไม้ ยังไม่ถึง ${LEARN.proofMinTrades} ผลที่เห็นอาจเป็นแค่ดวง ต่อให้ช่องอื่นสวย`,
    net: `หลังหักต้นทุนเหลือ ${signed(net)} ต่อไม้ ยิ่งเทรดยิ่งเสีย ชนะ ${win}% ก็ไม่ช่วย`,
    oos: `ช่วงที่กันไว้ได้ ${signed(oos)} แปลว่ากฎอาจถูกปรับให้เข้ากับอดีตพอดี พอเจอข้อมูลใหม่ก็ใช้ไม่ได้`,
    random: `ดีกว่าการเข้าสุ่มแค่ ${pct}% ของรอบ ต้องได้อย่างน้อย ${LEARN.proofPercentile}% ถึงจะเริ่มเชื่อว่าไม่ใช่โชค`,
    pass: 'ผ่านด่านขั้นต่ำแล้ว แต่ยังไม่ใช่คำรับประกัน ขั้นต่อไปคือลองในบัญชี demo ก่อน',
  };
  return {
    ...base('proof', variant, q),
    symbol: '',
    prompt: 'มีคนส่งผลทดสอบท่านี้มาให้ ไล่จากบนลงล่าง ติดด่านไหนก่อน (ตัวเลขสมมติ)',
    facts: [
      { label: 'จำนวนไม้', value: `${n}` },
      { label: 'ชนะ', value: `${win}%` },
      { label: 'เฉลี่ยหลังหักต้นทุน', value: `${signed(net)} ต่อไม้` },
      { label: 'ช่วงที่กันไว้ (ไม่เคยใช้ปรับกฎ)', value: `${signed(oos)} ต่อไม้` },
      { label: 'ดีกว่าการเข้าสุ่ม', value: `${pct}% ของรอบ` },
    ],
    answer: {
      kind: 'choice',
      // ขาดทุนอยู่แล้ว ช่วงที่กันไว้กับการเทียบสุ่มก็มักแย่ด้วย จึงถามด่านแรกที่ติด
      options: Object.entries(label).map(([id, l]) => ({ id, label: l })),
      correct: variant,
    },
    explain: why[variant] ?? '',
  };
}
