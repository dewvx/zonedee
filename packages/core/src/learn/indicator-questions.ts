import { atr } from '../indicators/atr';
import { rsi } from '../indicators/rsi';
import { sma } from '../indicators/sma';
import type { Candle } from '../types';
import { base } from './calc-questions';
import { choice, fmtPrice, pick, question, type Made } from './chart-questions';
import { LEARN } from './config';
import type { LearnDraw, QuestionInput } from './types';

/**
 * บท 12–14: เส้นเฉลี่ย RSI และ ATR (docs/rules.md D19 — ใช้สอนเท่านั้น)
 * ค่าเดียวกับแผนสัปดาห์ · ถามว่าตัวเลข "เล่าอะไร" ไม่ถามว่าราคาจะไปทางไหน
 */
type Rng = () => number;
const closesOf = (c: readonly Candle[]) => c.map((b) => b.close);

/** แท่งที่ผ่านเงื่อนไข เลือกมา 1 แท่ง — ค้นทั้งช่วงเพราะบางแบบหายาก (RSI ต่ำกว่า 28 มีแค่ 1–4% ของวัน) */
function pickIndex(n: number, first: number, ok: (i: number) => boolean, rng: Rng): number | null {
  const list: number[] = [];
  for (let i = first; i < n; i++) if (ok(i)) list.push(i);
  return list.length === 0 ? null : pick(list, rng);
}

// ── บท 12 ─────────────────────────────────────────────────────────────

export function smaQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  if (variant === 'calc') return smaCalc(q, rng);
  const c = q.candles;
  const view = LEARN.view.sma;
  const a = atr(c, LEARN.atrPeriod);
  const last = a.at(-1);
  // ต้องมีเส้น 200 วันเต็มทั้งจอ
  if (!last || c.length < LEARN.smaSlow + view) return null;
  const closes = closesOf(c);
  const fast = sma(closes, LEARN.smaFast);
  const slow = sma(closes, LEARN.smaSlow);
  const p = (v: number) => fmtPrice(v, q.digits);
  const [f, s, close] = [fast.at(-1)!, slow.at(-1)!, closes.at(-1)!];

  if (variant.startsWith('which')) {
    let apart = 0;
    for (let i = c.length - view; i < c.length; i++) if (Math.abs(fast[i]! - slow[i]!) > LEARN.smaApart * a[i]!) apart++;
    if (apart < LEARN.smaApartShare * view) return null;
    const isA = variant === 'which-a';
    const [name, other] = isA ? ['A', 'B'] : ['B', 'A'];
    return question('sma', variant, q, c, view, {
      prompt: 'เส้นหนึ่งเฉลี่ย 50 วัน อีกเส้นเฉลี่ย 200 วัน เส้นไหนคือ 50 วัน',
      draw: [
        { kind: 'curve', values: isA ? fast : slow, label: 'A', tone: 'info' },
        { kind: 'curve', values: isA ? slow : fast, label: 'B', tone: 'warn' },
      ],
      answer: choice([['a', 'เส้น A (ฟ้า)'], ['b', 'เส้น B (เหลือง)']], isA ? 'a' : 'b'),
      explain: `เส้น ${name} เกาะราคาใกล้กว่าและเลี้ยวไวกว่า เพราะเฉลี่ยแค่ 50 วันล่าสุด ส่วนเส้น ${other} เฉลี่ย 200 วัน ราคาใหม่วันเดียวจึงแทบไม่ทำให้ขยับ`,
    });
  }

  const gap = LEARN.smaMinDistance * last;
  const side = (x: number) => (close - x >= gap ? 1 : x - close >= gap ? -1 : 0);
  const [df, ds] = [side(f), side(s)];
  if (df === 0 || ds === 0) return null;
  const actual = df !== ds ? 'between' : df === 1 ? 'above' : 'below';
  if (actual !== variant) return null;
  const way = (d: number) => (d === 1 ? 'สูงกว่า' : 'ต่ำกว่า');
  return question('sma', variant, q, c, view, {
    prompt: 'ราคาปิดล่าสุดอยู่ตรงไหนเมื่อเทียบกับเส้นเฉลี่ยสองเส้น',
    draw: [
      { kind: 'curve', values: fast, label: '50 วัน', tone: 'info' },
      { kind: 'curve', values: slow, label: '200 วัน', tone: 'warn' },
    ],
    answer: choice([['above', 'เหนือทั้งสองเส้น'], ['between', 'อยู่ระหว่างสองเส้น'], ['below', 'ใต้ทั้งสองเส้น']], variant),
    explain: `ราคาปิด ${p(close)} ${way(df)}เส้น 50 วัน (${p(f)}) และ${way(ds)}เส้น 200 วัน (${p(s)}) ${
      variant === 'between'
        ? 'ช่วงสั้นกับช่วงยาวเล่าคนละเรื่อง ภาพจึงยังไม่ชัด'
        : `แปลว่าตอนนี้ราคา${variant === 'above' ? 'สูง' : 'ต่ำ'}กว่าค่าเฉลี่ยทั้งช่วงสั้นและช่วงยาว เป็นเรื่องที่ผ่านมาแล้ว ไม่ได้บอกว่าจะไปต่อ`
    }`,
  });
}

/** ตัวเลขสมมติกลมๆ คิดในใจได้ */
function smaCalc(q: QuestionInput, rng: Rng): Made {
  const mean = pick([20, 50, 80, 100, 150, 200], rng) + Math.floor(rng() * 5);
  const offsets = pick([[-2, -1, 0, 1, 2], [-4, -1, 1, 2, 2], [3, 1, 0, -1, -3], [-3, 2, -2, 4, -1], [5, -2, -1, -3, 1]], rng);
  const values = offsets.map((d) => mean + d);
  return {
    ...base('sma', 'calc', q),
    symbol: '',
    prompt: 'ราคาปิด 5 วันเป็นแบบนี้ (ตัวเลขสมมติ) เส้นเฉลี่ย 5 วันของวันนี้อยู่ที่เท่าไร',
    facts: values.map((v, k) => ({ label: k === 4 ? 'วันนี้' : k === 3 ? 'เมื่อวาน' : `${4 - k} วันก่อน`, value: `$${v}` })),
    answer: { kind: 'number', unit: 'ดอลลาร์', min: mean - 0.01, max: mean + 0.01, shown: mean },
    explain: `(${values.join(' + ')}) ÷ 5 = ${mean} พรุ่งนี้ราคาวันแรกจะหลุดออก แล้วเอาราคาใหม่เข้ามาแทน เส้นจึงขยับตามราคาทีหลังเสมอ`,
  };
}

// ── บท 13 ─────────────────────────────────────────────────────────────

/** แท่งก่อนหน้าที่ต้องมีให้ค่า RSI / ATR แบบ Wilder นิ่ง */
const WARMUP = 120;

export function rsiQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const c = q.candles;
  const closes = closesOf(c);
  const r = rsi(closes, LEARN.rsiPeriod);
  const n = LEARN.rsiPeriod;

  if (variant.startsWith('mean')) {
    const up = variant === 'mean-up';
    const i = pickIndex(c.length, WARMUP, (k) => {
      const d = (r[k]! - 50) * (up ? 1 : -1);
      return d >= LEARN.rsiMeanMin && d <= LEARN.rsiMeanMax;
    }, rng);
    if (i === null) return null;
    const value = r[i]!.toFixed(1);
    return {
      ...base('rsi', variant, q),
      prompt: `แผนเขียนว่า "ค่า RSI อยู่ที่ ${value}" ข้อไหนแปลถูก`,
      facts: [
        { label: 'ตัวที่ดู', value: q.symbol },
        { label: 'RSI 14 วัน', value },
      ],
      answer: choice(
        [
          ['up', 'ช่วงที่ผ่านมาแรงขึ้นมากกว่าแรงลง'],
          ['down', 'ช่วงที่ผ่านมาแรงลงมากกว่าแรงขึ้น'],
          ['turn', 'ราคากำลังจะกลับตัว'],
          ['chance', `มีโอกาสขึ้น ${Math.round(r[i]!)}%`],
        ],
        up ? 'up' : 'down',
      ),
      explain: `${value} ${up ? 'สูง' : 'ต่ำ'}กว่า 50 แปลว่าช่วงที่ผ่านมาวันที่${up ? 'ขึ้น' : 'ลง'}มีแรงมากกว่า RSI ไม่ใช่เปอร์เซ็นต์โอกาส และไม่ได้บอกว่าจะกลับตัวเมื่อไร`,
    };
  }

  const a = atr(c, LEARN.atrPeriod);
  const [lo, hi] = LEARN.rsiMid;
  /** ราคาในกรอบ 14 แท่งวิ่งไปกี่ ATR */
  const moved = (k: number) => (closes[k]! - closes[k - n]!) / a[k]!;
  const i = pickIndex(c.length, WARMUP, (k) =>
    variant === 'high' ? r[k]! >= LEARN.rsiHigh && moved(k) >= LEARN.rsiMinMove
    : variant === 'low' ? r[k]! <= LEARN.rsiLow && moved(k) <= -LEARN.rsiMinMove
    : r[k]! >= lo && r[k]! <= hi && Math.abs(moved(k)) <= LEARN.rsiMidMove, rng);
  if (i === null) return null;
  const seen = c.slice(0, i + 1);
  const box = seen.slice(-n);
  const why = {
    high: 'เพราะช่วงล่าสุดวันที่ขึ้นแรงกว่าวันที่ลงมาก ค่าสูงแปลว่าขึ้นมาแรง ไม่ได้แปลว่าต้องลง',
    low: 'เพราะช่วงล่าสุดวันที่ลงแรงกว่าวันที่ขึ้นมาก ค่าต่ำแปลว่าลงมาแรง ไม่ได้แปลว่าต้องเด้ง',
    mid: 'เพราะช่วงล่าสุดแรงขึ้นกับแรงลงพอๆ กัน',
  }[variant as 'high'];
  return question('rsi', variant, q, seen, LEARN.view.rsi, {
    prompt: 'ดูจากแท่งอย่างเดียว RSI ของวันล่าสุดน่าจะอยู่แถวไหน (กรอบคือ 14 วันล่าสุด)',
    draw: [{ kind: 'zone', from: i - n + 1, to: i, top: Math.max(...box.map((b) => b.high)), bottom: Math.min(...box.map((b) => b.low)), label: '14 วัน', tone: 'info' }],
    answer: choice([['high', 'สูง (เกิน 70)'], ['mid', 'กลางๆ (แถว 50)'], ['low', 'ต่ำ (ต่ำกว่า 30)']], variant),
    explain: `RSI อยู่ที่ ${r[i]!.toFixed(1)} ${why} ดูเส้นจริงในช่องล่าง`,
    solution: [{ kind: 'pane', values: r.slice(0, i + 1), levels: [30, 70], min: 0, max: 100, label: 'RSI', tone: 'info' }],
  });
}

// ── บท 14 ─────────────────────────────────────────────────────────────

/** ปัดให้เหลือเลขสำคัญ 2 ตัว คิดตามได้ */
const round2 = (v: number, digits: number) => Number(Number(v.toPrecision(2)).toFixed(digits));

export function atrQuestion(variant: string, q: QuestionInput, rng: Rng): Made {
  const c = q.candles;
  const a = atr(c, LEARN.atrPeriod);
  const p = (v: number) => fmtPrice(v, q.digits);

  if (variant === 'times') {
    const last = a.at(-1);
    if (!last) return null;
    const one = round2(last, q.digits);
    const far = Number((one * pick([0.5, 1.5, 2, 2.5, 3, 4], rng)).toFixed(q.digits));
    const k = far / one;
    return {
      ...base('atr', variant, q),
      prompt: 'จากราคาตอนนี้ถึงเป้า ห่างเป็นกี่เท่าของ ATR',
      facts: [
        { label: 'ตัวที่ดู', value: q.symbol },
        { label: 'ATR 14 วัน (ปัดแล้ว)', value: p(one) },
        { label: 'ระยะถึงเป้า', value: p(far) },
      ],
      answer: { kind: 'number', unit: 'เท่า', min: k - LEARN.rTolerance, max: k + LEARN.rTolerance, shown: Number(k.toFixed(2)) },
      explain: `${p(far)} ÷ ${p(one)} = ${k.toFixed(1)} เท่า ${
        k < 1 ? 'แกว่งปกติวันเดียวก็กว้างกว่าระยะนี้แล้ว' : `ระยะนี้เท่ากับความกว้างของวันปกติ ${k.toFixed(1)} วันต่อกัน`
      } แต่ราคาไม่ได้วิ่งทางเดียวทุกวัน จึงบอกไม่ได้ว่าจะถึงเมื่อไร`,
    };
  }

  if (variant.startsWith('mean')) {
    const wider = variant === 'mean-wider';
    const back = LEARN.atrChangeBars;
    const i = pickIndex(c.length, WARMUP + back, (k) => (wider ? a[k]! / a[k - back]! : a[k - back]! / a[k]!) >= LEARN.atrChange, rng);
    if (i === null) return null;
    const [from, to] = [a[i - back]!, a[i]!];
    return {
      ...base('atr', variant, q),
      prompt: `ค่า ATR เปลี่ยนจาก ${p(from)} เป็น ${p(to)} ข้อไหนแปลถูก`,
      facts: [
        { label: 'ตัวที่ดู', value: q.symbol },
        { label: `ATR เมื่อ ${back} วันก่อน`, value: p(from) },
        { label: 'ATR ล่าสุด', value: p(to) },
      ],
      answer: choice(
        [
          ['wider', 'ราคาแกว่งต่อวันกว้างขึ้น'],
          ['narrower', 'ราคาแกว่งต่อวันแคบลง'],
          ['bull', 'ราคาเป็นขาขึ้น'],
          ['bear', 'ราคาเป็นขาลง'],
        ],
        wider ? 'wider' : 'narrower',
      ),
      explain: `ATR บอกแค่ความกว้างของการแกว่ง ไม่บอกทิศ ตอนนี้วันหนึ่งแกว่งราว ${p(to)} ${
        wider ? 'ระยะ SL เท่าเดิมจึงโดนง่ายขึ้น' : 'ระยะเท่าเดิมจึงถือว่าไกลขึ้น'
      }`,
    };
  }

  const [lo, hi] = LEARN.barNormal;
  const i = pickIndex(c.length, WARMUP, (k) => {
    const before = c[k - 1]!.close;
    // มีช่องว่างจากราคาปิดก่อนหน้า = ATR นับช่องว่างด้วย แต่ตามองเห็นแค่ตัวแท่ง
    if (before > c[k]!.high || before < c[k]!.low) return false;
    const w = (c[k]!.high - c[k]!.low) / a[k - 1]!;
    return variant === 'narrow' ? w <= LEARN.barNarrow : variant === 'wide' ? w >= LEARN.barWide : w >= lo && w <= hi;
  }, rng);
  if (i === null) return null;
  const bar = c[i]!;
  const one = a[i - 1]!;
  const w = bar.high - bar.low;
  const mid = (bar.high + bar.low) / 2;
  const draw: LearnDraw[] = [
    { kind: 'mark', index: i, side: 'above', label: 'แท่งนี้', tone: 'info' },
    { kind: 'zone', from: i, to: null, top: mid + one / 2, bottom: mid - one / 2, label: '1 ATR', tone: 'warn' },
  ];
  return question('atr', variant, q, c.slice(0, i + 1), LEARN.view.atr, {
    prompt: 'แท่งขวาสุดแกว่งกว้างแค่ไหนเมื่อเทียบกับปกติ (แถบเหลืองสูงเท่ากับ 1 ATR ของวันก่อนหน้า)',
    draw,
    answer: choice([['narrow', 'แคบกว่าปกติ'], ['normal', 'พอๆ กับปกติ'], ['wide', 'กว้างกว่าปกติมาก']], variant),
    explain: `แท่งนี้กว้าง ${p(w)} (${p(bar.low)} ถึง ${p(bar.high)}) ส่วน ATR คือ ${p(one)} จึงเป็น ${(w / one).toFixed(1)} เท่าของวันปกติ`,
  });
}
