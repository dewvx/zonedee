import { atr } from '../indicators/atr';
import { bucketStart } from '../resample';
import { keyLevels } from '../scan/key-levels';
import { detectFVGs } from '../structure/fvg';
import { detectStructure } from '../structure/market-structure';
import { detectSweeps } from '../structure/sweeps';
import type { Candle } from '../types';
import { scoreScenario, type WeeklyScenario } from '../weekly/scenario';
import { LEARN } from './config';
import { trendOf } from './trend';
import type { LearnAnswer, LearnDraw, LearnQuestion, LessonId, QuestionInput, Tone } from './types';

type Rng = () => number;
export type Made = LearnQuestion | null;

export const fmtPrice = (v: number, digits: number) =>
  v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pick = <T>(list: readonly T[], rng: Rng): T => list[Math.floor(rng() * list.length)]!;
export const choice = (options: [string, string][], correct: string): LearnAnswer => ({
  kind: 'choice',
  options: options.map(([id, label]) => ({ id, label })),
  correct,
});

/** ตัดแท่งให้เหลือที่แสดง แล้วเลื่อน index ของสิ่งที่วาดตาม */
export function question(
  lesson: LessonId,
  variant: string,
  q: QuestionInput,
  all: readonly Candle[],
  view: number,
  body: { prompt: string; draw: LearnDraw[]; answer: LearnAnswer; explain: string; solution?: LearnDraw[] },
): LearnQuestion {
  const off = Math.max(0, all.length - view);
  const move = (d: LearnDraw): LearnDraw =>
    d.kind === 'curve' || d.kind === 'pane'
      ? { ...d, values: d.values.slice(off) }
      : d.kind === 'mark'
      ? { ...d, index: d.index - off }
      : { ...d, from: Math.max(0, d.from - off), to: d.to === null ? null : Math.max(0, d.to - off) };
  const answer = body.answer.kind === 'bar'
    ? { ...body.answer, from: body.answer.from - off, to: body.answer.to - off, correct: body.answer.correct - off }
    : body.answer;
  return {
    lesson, variant, symbol: q.symbol, tf: q.tf, facts: [],
    prompt: body.prompt,
    chart: { candles: all.slice(off), digits: q.digits, draw: body.draw.map(move) },
    answer,
    explain: body.explain,
    solution: (body.solution ?? []).map(move),
  };
}

const lastAtr = (c: readonly Candle[]) => atr(c, LEARN.atrPeriod).at(-1) ?? null;

// ── บท 1 ──────────────────────────────────────────────────────────────

export function candleQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const n = q.candles.length;
  const a = lastAtr(q.candles);
  if (!a || n < 80) return null;
  const i = n - 1 - Math.floor(rng() * 20);
  const c = q.candles[i]!;
  const p = (v: number) => fmtPrice(v, q.digits);
  const mark: LearnDraw = { kind: 'mark', index: i, side: 'above', label: 'แท่งนี้', tone: 'info' };
  const min = LEARN.candleClear * a;
  if (variant.startsWith('body')) {
    const up = variant === 'body-up';
    if (up ? c.close - c.open < min : c.open - c.close < min) return null;
    return question('candle', variant, q, q.candles, LEARN.view.candle, {
      prompt: 'แท่งที่ชี้ ราคาปิดอยู่สูงหรือต่ำกว่าราคาเปิด',
      draw: [mark],
      answer: choice([['up', 'ปิดสูงกว่าเปิด'], ['down', 'ปิดต่ำกว่าเปิด']], up ? 'up' : 'down'),
      explain: `เปิด ${p(c.open)} ปิด ${p(c.close)} จึงเป็นแท่ง${up ? 'เขียว: ช่วงนั้นฝั่งซื้อดันราคาขึ้นได้' : 'แดง: ช่วงนั้นฝั่งขายกดราคาลงได้'}`,
    });
  }
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const isUpper = variant === 'wick-upper';
  if (isUpper ? upper - lower < min : lower - upper < min) return null;
  const top = Math.max(c.open, c.close);
  const bottom = Math.min(c.open, c.close);
  return question('candle', variant, q, q.candles, LEARN.view.candle, {
    prompt: 'แท่งที่ชี้ ไส้ข้างไหนยาวกว่า',
    draw: [mark],
    answer: choice([['upper', 'ไส้บน'], ['lower', 'ไส้ล่าง']], isUpper ? 'upper' : 'lower'),
    explain: isUpper
      ? `ราคาเคยขึ้นไปถึง ${p(c.high)} แต่ถูกดันกลับลงมา เนื้อแท่งจบที่ ${p(top)} ไส้บนจึงยาวกว่า`
      : `ราคาเคยลงไปถึง ${p(c.low)} แต่ถูกดันกลับขึ้นมา เนื้อแท่งเริ่มที่ ${p(bottom)} ไส้ล่างจึงยาวกว่า`,
  });
}

// ── บท 2 ──────────────────────────────────────────────────────────────

export function timeframeQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const [side, pos] = variant.split('-') as ['high' | 'low', string];
  const c = q.candles;
  const a = lastAtr(c);
  if (!a || c.length < 80 || q.tf !== 'H1') return null;
  // หาแท่ง H4 ที่มี H1 ครบ 4 แท่ง
  let i = c.length - 4 - Math.floor(rng() * 6);
  while (i > 0 && bucketStart(c[i]!.time, 'H4') !== c[i]!.time) i--;
  const four = c.slice(i, i + 4);
  if (four.length < 4 || four.some((b, k) => b.time !== c[i]!.time + k * 3_600_000)) return null;
  const vals = four.map((b) => (side === 'high' ? b.high : -b.low));
  const order = [...vals].sort((x, y) => y - x);
  const best = vals.indexOf(order[0]!);
  if (best !== Number(pos) || order[0]! - order[1]! < LEARN.clear * a) return null;
  const top = Math.max(...four.map((b) => b.high));
  const bottom = Math.min(...four.map((b) => b.low));
  const word = side === 'high' ? 'สูงสุด' : 'ต่ำสุด';
  const value = fmtPrice(side === 'high' ? top : bottom, q.digits);
  return question('timeframe', variant, q, c, LEARN.view.timeframe, {
    prompt: `4 แท่ง H1 ที่ระบายสีรวมกันเป็นแท่ง H4 หนึ่งแท่ง คลิกแท่งที่ทำจุด${word}ของแท่ง H4 นั้น`,
    draw: [{ kind: 'zone', from: i, to: i + 3, top, bottom, label: '', tone: 'info' }],
    answer: { kind: 'bar', from: i, to: i + 3, correct: i + best },
    explain: `แท่งที่ ${best + 1} ทำจุด${word}ที่ ${value} ตัวเลขนี้จึงเป็นจุด${word}ของแท่ง H4 ด้วย`,
    solution: [{ kind: 'mark', index: i + best, side: side === 'high' ? 'above' : 'below', label: `จุด${word}`, tone: 'bull' }],
  });
}

// ── บท 3 ──────────────────────────────────────────────────────────────

const TREND_TH = { up: 'ขาขึ้น', down: 'ขาลง', side: 'ไม่มีทิศ' } as const;

export function trendQuestion(variant: string, q: QuestionInput): Made {
  const c = q.candles;
  const t = trendOf(c);
  const a = lastAtr(c);
  if (!t || !a || t.label !== variant) return null;
  const view = LEARN.view.trend;
  const off = c.length - view;
  const points = [...t.highs, ...t.lows];
  if (off < 0 || points.some((s) => s.pivotIndex < off + 1)) return null;
  // ภาพทั้งจอสวนกับคำตอบ = ข้าม จะได้ไม่ตรวจว่าผิดทั้งที่อ่านภาพใหญ่ถูก
  const move = (c.at(-1)!.close - c[off]!.close) / a;
  if (variant === 'up' && move < -LEARN.trendAgainst) return null;
  if (variant === 'down' && move > LEARN.trendAgainst) return null;
  if (variant === 'side' && Math.abs(move) > LEARN.trendSideMax) return null;
  const p = (v: number) => fmtPrice(v, q.digits);
  const [h1, h2] = t.highs;
  const [l1, l2] = t.lows;
  // ราคาปิดหลุดก้นล่าสุดของขาขึ้น / ยอดล่าสุดของขาลง / กรอบของช่วงไม่มีทิศ = รูปเสียแล้ว ไม่เอามาถาม
  const floor = variant === 'side' ? Math.min(l1.price, l2.price) : l2.price;
  const ceil = variant === 'side' ? Math.max(h1.price, h2.price) : h2.price;
  if (variant !== 'down' && c.slice(l2.pivotIndex + 1).some((b) => b.close < floor)) return null;
  if (variant !== 'up' && c.slice(h2.pivotIndex + 1).some((b) => b.close > ceil)) return null;
  const cmp = (x: number, y: number) =>
    Math.abs(y - x) <= LEARN.trendFlat * a ? 'อยู่ระดับใกล้กัน' : y > x ? 'สูงขึ้น' : 'ต่ำลง';
  const why = `ยอดจาก ${p(h1.price)} เป็น ${p(h2.price)} (${cmp(h1.price, h2.price)}) ก้นจาก ${p(l1.price)} เป็น ${p(l2.price)} (${cmp(l1.price, l2.price)})`;
  const tone: Tone = variant === 'up' ? 'bull' : variant === 'down' ? 'bear' : 'warn';
  return question('trend', variant, q, c, view, {
    prompt: 'ดูยอดและก้นที่ทำเครื่องหมาย ช่วงล่าสุดของกราฟนี้เป็นแบบไหน',
    draw: [
      { kind: 'mark', index: h1.pivotIndex, side: 'above', label: 'ยอด 1', tone: 'info' },
      { kind: 'mark', index: h2.pivotIndex, side: 'above', label: 'ยอด 2', tone: 'info' },
      { kind: 'mark', index: l1.pivotIndex, side: 'below', label: 'ก้น 1', tone: 'info' },
      { kind: 'mark', index: l2.pivotIndex, side: 'below', label: 'ก้น 2', tone: 'info' },
    ],
    answer: choice([['up', TREND_TH.up], ['down', TREND_TH.down], ['side', TREND_TH.side]], variant),
    explain: `${why} จึง${variant === 'side' ? '' : 'เป็น'}${TREND_TH[variant as keyof typeof TREND_TH]}`,
    solution: [
      { kind: 'line', from: h1.pivotIndex, to: h2.pivotIndex, price: h1.price, label: 'ระดับยอด 1', tone },
      { kind: 'line', from: l1.pivotIndex, to: l2.pivotIndex, price: l1.price, label: 'ระดับก้น 1', tone },
    ],
  });
}

// ── บท 4 ──────────────────────────────────────────────────────────────

const STRENGTH = { 1: 'เบา', 2: 'กลาง', 3: 'แข็ง' } as const;

export function zonesQuestion(variant: string, q: QuestionInput): Made {
  const c = q.candles;
  const a = lastAtr(c);
  const lv = keyLevels(c);
  if (!a || !lv) return null;
  const support = variant === 'support';
  const view = LEARN.view.zones;
  const shown = c.slice(-view);
  const lo = Math.min(...shown.map((b) => b.low));
  const hi = Math.max(...shown.map((b) => b.high));
  const inView = (support ? lv.supports : lv.resistances).filter((l) => l.top <= hi && l.bottom >= lo);
  const close = c.at(-1)!.close;
  const near = inView[0];
  // ราคาต้องไม่ได้ยืนอยู่บนแนวพอดี
  if (!near || (support ? close - near.top : near.bottom - close) < LEARN.zoneMinDistance * a) return null;
  const word = support ? 'แนวรับ' : 'แนวต้าน';
  const slack = LEARN.clickSlack * a;
  return question('zones', variant, q, c, view, {
    prompt: `คลิกบริเวณที่เป็น${word}`,
    draw: [{ kind: 'line', from: Math.max(0, c.length - 25), to: null, price: close, label: 'ราคาล่าสุด', tone: 'info' }],
    answer: { kind: 'price', ranges: inView.map((l) => ({ top: l.top + slack, bottom: l.bottom - slack })) },
    explain: `${word}คือบริเวณ${support ? 'ใต้' : 'เหนือ'}ราคาที่เคยกลับตัว ในจอนี้มี ${inView
      .map((l) => `${fmtPrice(l.price, q.digits)} (${STRENGTH[l.strength]} · เคยกลับตัวแถวนี้ ${l.touches} ครั้ง)`)
      .join(', ')} แนวไหนก็แตกได้เสมอ`,
    solution: inView.map((l) => ({
      kind: 'zone', from: Math.max(0, c.length - view), to: null, top: l.top, bottom: l.bottom, label: `${word} ${STRENGTH[l.strength]}`, tone: support ? 'bull' : 'bear',
    })),
  });
}

// ── บท 9 ──────────────────────────────────────────────────────────────

export function structureQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const [type, way0] = variant.split('-');
  const want = way0 === 'up' ? 'bull' : 'bear';
  const view = LEARN.view.default;
  const all = detectStructure(q.candles);
  const found = all
    .map((e, k) => ({ e, prev: all[k - 1] }))
    .filter(({ e, prev }) => prev && e.type === type && e.direction === want && e.breakIndex >= view && e.breakIndex < q.candles.length);
  if (found.length === 0) return null;
  const { e, prev } = pick(found, rng);
  if (!prev) return null;
  const c = q.candles.slice(0, e.breakIndex + 1); // จบที่แท่งทะลุพอดี
  const a = lastAtr(c);
  const off = c.length - view;
  if (!a || prev.breakIndex <= off + 5 || prev.swingIndex <= off || e.swingIndex <= off) return null;
  if (Math.abs(c.at(-1)!.close - e.level) < LEARN.clear * a) return null;
  if (Math.abs(e.level - prev.level) < LEARN.clear * a) return null; // เส้นทับกันอ่านไม่ออก
  // เทรนด์แบบบท 3 ขัดกับการทะลุครั้งก่อน = ไม่ถาม
  const t = trendOf(q.candles.slice(0, e.breakIndex));
  if (t?.label && t.label !== 'side' && (t.label === 'up') !== (prev.direction === 'bull')) return null;
  const way = (d: 'bull' | 'bear') => (d === 'bull' ? 'ขึ้น' : 'ลง');
  return question('structure', variant, q, c, view, {
    prompt: `ครั้งก่อนราคาทะลุ${way(prev.direction)} ครั้งล่าสุด (แท่งขวาสุด) เป็น BOS หรือ CHoCH`,
    draw: [
      { kind: 'line', from: prev.swingIndex, to: prev.breakIndex, price: prev.level, label: `ครั้งก่อน: ทะลุ${way(prev.direction)}`, tone: 'info' },
      { kind: 'line', from: e.swingIndex, to: e.breakIndex, price: e.level, label: 'ครั้งล่าสุด', tone: 'warn' },
    ],
    answer: choice([['BOS', 'BOS (ไปต่อทางเดิม)'], ['CHoCH', 'CHoCH (เปลี่ยนทาง)']], e.type),
    explain: `แท่งล่าสุดปิด${way(e.direction)}ผ่าน ${fmtPrice(e.level, q.digits)} ครั้งก่อนทะลุ${way(prev.direction)} ${
      e.type === 'BOS' ? 'ทางเดียวกันจึงเป็น BOS' : 'คนละทางจึงเป็น CHoCH'
    }`,
    solution: [{ kind: 'mark', index: e.breakIndex, side: e.direction === 'bull' ? 'below' : 'above', label: e.type, tone: e.direction }],
  });
}

// ── บท 10 ─────────────────────────────────────────────────────────────

export function sweepQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const view = LEARN.view.default;
  const src = q.candles;
  const cands =
    variant === 'sweep'
      ? detectSweeps(src).map((s) => ({ index: s.index, swing: s.swingIndex, level: s.level, high: s.direction === 'bear' }))
      : detectStructure(src).map((e) => ({ index: e.breakIndex, swing: e.swingIndex, level: e.level, high: e.direction === 'bull' }));
  const ok = cands.filter((x) => x.index >= view);
  if (ok.length === 0) return null;
  const x = pick(ok, rng);
  const c = src.slice(0, x.index + 1);
  const a = lastAtr(c);
  const bar = c.at(-1)!;
  if (!a || x.swing <= c.length - view) return null;
  const wick = x.high ? bar.high - x.level : x.level - bar.low;
  const close = x.high ? bar.close - x.level : x.level - bar.close; // บวก = ปิดเลยเส้น
  const min = LEARN.clear * a;
  if (wick < min || (variant === 'sweep' ? close > -min : close < min)) return null;
  const p = (v: number) => fmtPrice(v, q.digits);
  return question('sweep', variant, q, c, view, {
    prompt: `แท่งขวาสุดเป็น sweep หรือทะลุจริง (เส้นคือ${x.high ? 'ยอด' : 'ก้น'}เดิม)`,
    draw: [{ kind: 'line', from: x.swing, to: null, price: x.level, label: x.high ? 'ยอดเดิม' : 'ก้นเดิม', tone: 'info' }],
    answer: choice([['sweep', 'Sweep (ไส้เลยแล้วปิดกลับ)'], ['break', 'ทะลุจริง (ปิดเลยเส้น)']], variant),
    explain: `ราคา${x.high ? 'ขึ้นไปถึง' : 'ลงไปถึง'} ${p(x.high ? bar.high : bar.low)} เลยเส้น ${p(x.level)} แต่สิ่งที่ตัดสินคือราคาปิด ${p(bar.close)} ซึ่ง${
      variant === 'sweep' ? 'กลับเข้ามาแล้ว จึงเป็น sweep' : 'อยู่เลยเส้นไป จึงเป็นการทะลุจริง'
    }`,
    solution: [{ kind: 'mark', index: x.index, side: x.high ? 'above' : 'below', label: variant === 'sweep' ? 'Sweep' : 'ทะลุ', tone: 'warn' }],
  });
}

// ── บท 11 ─────────────────────────────────────────────────────────────

export function fvgQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const src = q.candles;
  const atrs = atr(src, LEARN.atrPeriod);
  const first = 60;
  let i = -1;
  if (variant === 'yes') {
    const gaps = detectFVGs(src, { fvgMinAtr: LEARN.fvgMin }).filter((g) => g.confirmIndex >= first);
    if (gaps.length === 0) return null;
    i = pick(gaps, rng).confirmIndex;
  } else {
    // แท่งกลางวิ่งแรงแต่แท่งข้างยังเหลื่อมกันชัด — ดูเผินๆ เหมือนมีช่องว่าง
    const list: number[] = [];
    for (let k = first; k < src.length; k++) {
      const [x, m, z, a] = [src[k - 2]!, src[k - 1]!, src[k]!, atrs[k]];
      if (!a || Math.abs(m.close - m.open) < LEARN.fvgNoBody * a) continue;
      if (Math.min(x.high, z.high) - Math.max(x.low, z.low) >= LEARN.clear * a) list.push(k);
    }
    if (list.length === 0) return null;
    i = pick(list, rng);
  }
  const c = src.slice(0, i + 1);
  const [x, z] = [src[i - 2]!, src[i]!];
  const p = (v: number) => fmtPrice(v, q.digits);
  const up = src[i - 1]!.close > src[i - 1]!.open;
  const bull = x.high < z.low;
  const top = bull ? z.low : x.low;
  const bottom = bull ? x.high : z.high;
  return question('fvg', variant, q, c, LEARN.view.fvg, {
    prompt: '3 แท่งขวาสุดที่ทำเครื่องหมาย มีช่องว่าง (FVG) ไหม',
    draw: [
      { kind: 'mark', index: i - 2, side: 'above', label: '1', tone: 'info' },
      { kind: 'mark', index: i - 1, side: 'above', label: '2', tone: 'info' },
      { kind: 'mark', index: i, side: 'above', label: '3', tone: 'info' },
    ],
    answer: choice([['yes', 'มี FVG'], ['no', 'ไม่มี']], variant),
    explain:
      variant === 'yes'
        ? `แท่ง 1 กับแท่ง 3 ไม่แตะกันเลย เหลือช่องว่าง ${p(bottom)} ถึง ${p(top)}`
        : up
          ? `จุดสูงสุดของแท่ง 1 คือ ${p(x.high)} จุดต่ำสุดของแท่ง 3 คือ ${p(z.low)} ยังเหลื่อมกันอยู่ จึงไม่มีช่องว่าง`
          : `จุดต่ำสุดของแท่ง 1 คือ ${p(x.low)} จุดสูงสุดของแท่ง 3 คือ ${p(z.high)} ยังเหลื่อมกันอยู่ จึงไม่มีช่องว่าง`,
    solution: variant === 'yes' ? [{ kind: 'zone', from: i - 2, to: null, top, bottom, label: 'FVG', tone: bull ? 'bull' : 'bear' }] : [],
  });
}

// ── บท 15 ─────────────────────────────────────────────────────────────

const OUTCOMES: [string, string][] = [
  ['hit', 'ถึงเป้า'],
  ['failed', 'ผิดทาง'],
  ['not-triggered', 'ไม่เกิดเงื่อนไข'],
  ['unfinished', 'ยังไม่จบ'],
];

/** แผนตัวอย่างจากแนวรับต้าน D1 + กรอบสัปดาห์ก่อน (แบบเดียวกับที่แผนสัปดาห์ใช้) */
export function samplePlan(d1: readonly Candle[], direction: 'up' | 'down', a: number): WeeklyScenario | null {
  const lv = keyLevels(d1);
  if (!lv) return null;
  const week = d1.slice(-5);
  const prices = [
    ...lv.supports.map((l) => l.price),
    ...lv.resistances.map((l) => l.price),
    Math.max(...week.map((c) => c.high)),
    Math.min(...week.map((c) => c.low)),
  ];
  const s = direction === 'up' ? 1 : -1;
  const close = d1.at(-1)!.close;
  const min = LEARN.planMin * a;
  const ahead = (from: number, gap: number) =>
    prices.filter((p) => s * (p - from) >= gap).sort((x, y) => s * (x - y))[0];
  const trigger = ahead(close, 0.1 * a);
  if (trigger === undefined) return null;
  const target = ahead(trigger, min);
  const invalidation = prices.filter((p) => s * (trigger - p) >= min).sort((x, y) => s * (y - x))[0];
  return target === undefined || invalidation === undefined ? null : { direction, trigger, target, invalidation };
}

export function planQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const a = lastAtr(q.candles);
  if (!q.week || !a) return null;
  const s = samplePlan(q.candles, rng() < 0.5 ? 'up' : 'down', a);
  if (!s) return null;
  const future = q.week.candles.slice(q.week.from);
  const r = scoreScenario(future, s);
  if (r.outcome !== variant) return null;
  const up = s.direction === 'up';
  const p = (v: number) => fmtPrice(v, q.digits);
  const from = q.week.from;
  const at = (time: number | null) => q.week!.candles.findIndex((c) => c.time === time);
  const why = {
    hit: `ปิดผ่าน ${p(s.trigger)} แล้วราคาแตะเป้า ${p(s.target)} ก่อนจะปิดผ่านจุดผิดทาง`,
    failed: `ปิดผ่าน ${p(s.trigger)} แล้วกลับมาปิดผ่านจุดผิดทาง ${p(s.invalidation)}`,
    'not-triggered': `ตลอดสัปดาห์ไม่มีแท่งไหนปิดผ่าน ${p(s.trigger)} แผนจึงยังไม่เริ่มนับ (ไส้เลยไปไม่นับ)`,
    unfinished: `ปิดผ่าน ${p(s.trigger)} แล้ว แต่หมดสัปดาห์ก่อนถึงเป้าหรือจุดผิดทาง`,
  }[variant as 'hit'];
  const solution: LearnDraw[] = [];
  if (r.triggerTime !== null) solution.push({ kind: 'mark', index: at(r.triggerTime), side: up ? 'below' : 'above', label: 'เริ่มนับ', tone: 'info' });
  if (r.endTime !== null)
    solution.push({ kind: 'mark', index: at(r.endTime), side: up ? 'above' : 'below', label: variant === 'hit' ? 'ถึงเป้า' : 'ผิดทาง', tone: variant === 'hit' ? 'bull' : 'bear' });
  return {
    lesson: 'plan', variant, symbol: q.symbol, tf: q.week.tf,
    prompt: `แผน${up ? 'ฝั่งขึ้น' : 'ฝั่งลง'}: ปิดผ่านเส้น "เริ่มนับ" แล้วอาจไปถึง "เป้า" กดเล่นดูราคาทั้งสัปดาห์ แล้วตอบว่าแผนจบแบบไหน`,
    chart: {
      candles: [...q.week.candles],
      digits: q.digits,
      playFrom: from,
      draw: [
        { kind: 'line', from: 0, to: null, price: s.trigger, label: 'เริ่มนับ (ต้องปิดผ่าน)', tone: 'info' },
        { kind: 'line', from: 0, to: null, price: s.target, label: 'เป้า (แตะก็พอ)', tone: 'bull' },
        { kind: 'line', from: 0, to: null, price: s.invalidation, label: 'ผิดทาง (ต้องปิดผ่าน)', tone: 'bear' },
      ],
    },
    facts: [],
    answer: choice(OUTCOMES, variant),
    explain: why,
    solution,
  };
}

// ── บท 16 ─────────────────────────────────────────────────────────────

export function stockQuestion(q: QuestionInput, rng: Rng): Made {
  const c = q.candles;
  const atrs = atr(c, LEARN.atrPeriod);
  const k = 0.5 + Math.floor(rng() * 4) * 0.25; // SL ห่าง 0.5–1.25 ATR
  const list: number[] = [];
  for (let i = 60; i < c.length; i++) {
    const a = atrs[i - 1];
    if (a && c[i - 1]!.close - c[i]!.open >= 1.3 * k * a) list.push(i);
  }
  if (list.length === 0) return null;
  const i = pick(list, rng);
  const entry = c[i - 1]!.close;
  const round = (v: number) => Number(v.toFixed(q.digits));
  const sl = round(entry - k * atrs[i - 1]!);
  const open = c[i]!.open;
  const r = (open - entry) / (entry - sl);
  const p = (v: number) => fmtPrice(v, q.digits);
  const made = question('stock', 'gap', q, c.slice(0, i + 1), LEARN.view.stock, {
    prompt: 'ซื้อไว้ตอนปิดวันก่อน วันนี้ตลาดเปิดกระโดดลงข้าม SL จะขาดทุนจริงกี่ R (ใส่ลบถ้าขาดทุน)',
    draw: [
      { kind: 'line', from: i - 1, to: null, price: entry, label: 'ซื้อ', tone: 'info' },
      { kind: 'line', from: i - 1, to: null, price: sl, label: 'SL', tone: 'bear' },
    ],
    answer: { kind: 'number', unit: 'R', min: r - 2 * LEARN.rTolerance, max: r + 2 * LEARN.rTolerance, shown: Number(r.toFixed(2)) },
    explain: `ไม่มีใครซื้อขายที่ ${p(sl)} เพราะราคาเปิดที่ ${p(open)} เลย จึงขายได้ที่ราคาเปิด: (${p(open)} − ${p(entry)}) ÷ (${p(entry)} − ${p(sl)}) = ${r.toFixed(2)}R แย่กว่า −1R ที่ตั้งใจไว้`,
    solution: [{ kind: 'line', from: i - 1, to: null, price: open, label: 'ขายได้จริง', tone: 'warn' }],
  });
  made.facts = [
    { label: 'ราคาซื้อ', value: p(entry) },
    { label: 'SL ที่ตั้งไว้', value: p(sl) },
    { label: 'ราคาเปิดวันนี้', value: p(open) },
  ];
  return made;
}
