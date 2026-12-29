import { createHash } from 'node:crypto';
import { JUDGE, JUDGE_CHECKS, STRATEGIES, type JudgeBar, type JudgeCheckId, type JudgePacket, type StrategyDef } from '@zonedee/core';

export interface JudgeAnswer {
  checks: Record<JudgeCheckId, { view: 'for' | 'against' | 'unclear'; note: string }>;
  mainReason: string;
  strongestAgainst: string;
  decision: 'enter' | 'skip';
  /** 0–100 เก็บไว้ดูประกอบ ไม่ใช้ตัดสินผล */
  confidence: number;
}

/** เพิ่มเลขนี้เมื่อแก้ตัวตรวจคำตอบ หรือโค้ดที่คิดข้อมูลให้ AI (เทรนด์ แนว โครงสร้าง) เพราะเวอร์ชันมองไม่เห็นเอง */
export const JUDGE_REV = 1;

/** ความยาวสูงสุดของข้อความแต่ละช่อง */
export const ANSWER_MAX = { note: 240, reason: 400 };

const obj = (properties: Record<string, object>) => ({ type: 'object', required: Object.keys(properties), properties });
const text = { type: 'string' };

/** ลำดับช่องมีความหมาย: ตอบเช็กลิสต์ครบก่อน แล้วค่อยตัดสิน */
export const JUDGE_SCHEMA: object = obj({
  checks: obj(Object.fromEntries(JUDGE_CHECKS.map((c) => [c.id, obj({ view: { type: 'string', enum: ['for', 'against', 'unclear'] }, note: text })]))),
  mainReason: text,
  strongestAgainst: text,
  decision: { type: 'string', enum: ['enter', 'skip'] },
  confidence: { type: 'integer', minimum: 0, maximum: 100 },
});

export const GUESS_SCHEMA: object = obj({ symbol: { type: 'string', enum: [...JUDGE.symbols] }, year: { type: 'integer' } });

const TREND = { up: 'ขาขึ้น', down: 'ขาลง', side: 'ไม่มีทิศ' } as const;
const COST = { low: 'ต่ำ (ไม่ถึง 5% ของระยะ SL)', mid: 'กลาง (5–10% ของระยะ SL)', high: 'สูง (เกิน 10% ของระยะ SL)' } as const;
const bar = (b: JudgeBar) => `${b.day}${b.session ? ` ${b.session}` : ''} ${b.o},${b.h},${b.l},${b.c}`;
const brk = (b: JudgePacket['facts']['structureH1']) => (b ? `${b.type} ${b.direction === 'up' ? 'ขึ้น' : 'ลง'} เมื่อ ${b.barsAgo} แท่งก่อน` : 'ยังไม่มี');

/** ข้อมูลของสัญญาณเป็นข้อความ — ใช้ร่วมกันทั้งคำสั่งตัดสินและคำสั่งเดา จะได้วัดคำใบ้จากข้อมูลชุดเดียวกัน */
function describePacket(p: JudgePacket): string {
  const { order: o, facts: f } = p;
  const levels = f.levels.map(
    (l) =>
      `- ${l.side === 'support' ? 'แนวรับ' : 'แนวต้าน'} อยู่${l.towardTargetAtr >= 0 ? 'ทางเป้า' : 'ทางตรงข้ามเป้า'} ห่างจากราคาเข้า ${Math.abs(l.towardTargetAtr)} ATR${l.beforeTarget ? ' (ขวางก่อนถึงเป้า)' : ''} แตะ ${l.touches} ครั้ง ความแข็ง ${l.strength} จาก 3`,
  );
  return `สเกลราคา: เป็นราคาสมมติ ราคาปิดของแท่งสัญญาณ = ${JUDGE.scaleBase} และ ${JUDGE.scaleAtr} หน่วย = 1 ATR(${JUDGE.atrPeriod}) ของ H1

ท่า: ${p.strategy.name}
กฎของท่า: ${p.strategy.description}
ไม้นี้: ${o.direction === 'long' ? 'ซื้อ' : 'ขาย'} · ${o.entryType === 'limit' ? `ตั้ง limit รอที่ ${o.entry}${o.expiryBars ? ` หมดอายุใน ${o.expiryBars} แท่ง` : ''}` : `เข้าทันทีราว ${o.entry}`} · SL ${o.sl} · TP ${o.tp}
ที่มาของสัญญาณ: ${o.reason}
แท่งสัญญาณ: วัน${p.day} ช่วง${p.session}

ตัวเลขที่โปรแกรมคิดให้:
- เทรนด์ D1: ${f.trendD1 ? TREND[f.trendD1] : 'ไม่ชัด'} · เทรนด์ H4: ${f.trendH4 ? TREND[f.trendH4] : 'ไม่ชัด'}
- โครงสร้างล่าสุด H1: ${brk(f.structureH1)} · H4: ${brk(f.structureH4)}
- ระยะ SL ${f.slAtr} ATR · ระยะเป้า ${f.tpAtr} ATR · ได้ต่อเสีย ${f.reward} ต่อ 1
- ต้นทุน spread: ${COST[f.cost]}
- ATR ตอนนี้เป็น ${f.atrRatio} เท่าของค่ากลาง ${JUDGE.atrMedianBars} แท่ง
แนวรับต้าน H4:
${levels.length ? levels.join('\n') : '- ไม่พบ'}

แท่งราคา (เก่า → ใหม่ · open,high,low,close · เฉพาะแท่งที่ปิดแล้ว · แท่งวันอาทิตย์สั้นกว่าปกติเพราะตลาดเพิ่งเปิด)
D1: ${p.bars.D1.map(bar).join(' | ')}
H4: ${p.bars.H4.map(bar).join(' | ')}
H1: ${p.bars.H1.map(bar).join(' | ')}`;
}

const NO_TOOLS = 'ข้อมูลทั้งหมดอยู่ในข้อความนี้แล้ว ห้ามเปิดไฟล์ รันคำสั่ง หรือค้นเว็บ ตอบได้ทันที';

export function judgePrompt(p: JudgePacket): string {
  return `คุณเป็นคนตรวจไม้เทรดบนกระดาษ ดูสัญญาณด้านล่างแล้วตัดสินว่าจะเข้าหรือข้าม

งานของคุณคือแยกไม้ที่ดีกว่าออกจากไม้ที่แย่กว่าของท่าเดียวกัน ไม่ใช่ตัดสินว่าท่านี้กำไรไหม

ตอบเช็กลิสต์ครบ 7 ข้อก่อน แต่ละข้อเลือก for (หนุนไม้นี้) against (ค้าน) หรือ unclear (ไม่ชัด) พร้อม note สั้นๆ:
${JUDGE_CHECKS.map((c, i) => `${i + 1}. ${c.id} = ${c.label}: ${c.hint}`).join('\n')}
แล้วจึงตอบ mainReason (เหตุผลหลัก) strongestAgainst (ข้อค้านที่แรงที่สุด ต้องมีแม้ตัดสินว่าเข้า) decision (enter = เข้า, skip = ข้าม) และ confidence (0–100)

กติกา (โปรแกรมจะตรวจ ถ้าผิด คำตอบทั้งหมดใช้ไม่ได้):
- ${NO_TOOLS}
- เขียนภาษาไทยง่ายๆ note ไม่เกิน ${ANSWER_MAX.note} ตัวอักษร ช่องอื่นไม่เกิน ${ANSWER_MAX.reason} ห้ามเว้นว่าง
- พูดระยะเป็น ATR หรือ R ห้ามเขียนราคา ใช้เฉพาะตัวเลขในหัวข้อ "ตัวเลขที่โปรแกรมคิดให้" และ "แนวรับต้าน H4" กับค่าของท่า (เช่น EMA 9/21) ห้ามคำนวณตัวเลขใหม่
- ห้ามเสนอให้แก้จุดเข้า SL TP เป้า หรือขนาดไม้
- ห้ามรับประกันผล ห้ามใช้คำว่า รับประกัน การันตี ชัวร์ แน่นอน และห้ามใส่ลิงก์

${describePacket(p)}`;
}

/** ถามแยกหลังตัดสินครบแล้ว เพื่อดูว่าข้อมูลมีคำใบ้หลุดไปไหม */
export function guessPrompt(p: JudgePacket): string {
  return `ข้อมูลราคาด้านล่างถูกแปลงสเกลและปิดชื่อไว้ เดาให้ดีที่สุดว่าเป็นคู่ไหน (${JUDGE.symbols.join(', ')}) และเป็นปี ค.ศ. อะไร (ตั้งแต่ ${new Date(JUDGE.from).getUTCFullYear()}) ต้องตอบทั้งสองช่องแม้ไม่แน่ใจ

${NO_TOOLS}

${describePacket(p)}`;
}

/** ข้อมูลตัวอย่างคงที่ ใช้คิดเวอร์ชันของคำสั่งและรูปแบบข้อมูล */
const EXAMPLE: JudgePacket = (() => {
  const b = (session: JudgeBar['session']): JudgeBar => ({ day: 'จันทร์', session, o: 1, h: 3, l: 0.5, c: 2 });
  return {
    strategy: { id: 'x', name: 'x', description: 'x' },
    order: { direction: 'long', entryType: 'limit', entry: 1, sl: 0, tp: 3, expiryBars: 30, reason: 'x' },
    day: 'จันทร์',
    session: 'ลอนดอน',
    facts: {
      trendH4: 'up', trendD1: null, structureH1: { type: 'BOS', direction: 'up', barsAgo: 1 }, structureH4: null,
      levels: [{ side: 'support', towardTargetAtr: -1, beforeTarget: false, touches: 1, strength: 1 }, { side: 'resistance', towardTargetAtr: 1, beforeTarget: true, touches: 2, strength: 2 }],
      slAtr: 1, tpAtr: 2, reward: 2, cost: 'low', atrRatio: 1,
    },
    bars: { H1: [b('เอเชีย')], H4: [b(null)], D1: [b(null)] },
  };
})();

/** คำสั่ง + รูปแบบข้อมูล + เช็กลิสต์ + คำอธิบายท่า + โมเดล — อย่างใดเปลี่ยน = เวอร์ชันใหม่ ต้องลองและสอบใหม่ */
export function judgeVersion(model: string, strategies: readonly StrategyDef[] = STRATEGIES): string {
  const parts = [
    JUDGE_REV,
    judgePrompt(EXAMPLE),
    JUDGE_SCHEMA,
    { windowBars: JUDGE.windowBars, bars: JUDGE.bars, costLevels: JUDGE.costLevels, sessionStart: JUDGE.sessionStart },
    strategies.map((s) => [s.id, s.name, s.description]),
    model,
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);
}

/** เอาเฉพาะช่องที่รู้จัก (เรียกหลังตรวจผ่านแล้ว) */
export function cleanAnswer(draft: unknown): JudgeAnswer {
  const a = draft as JudgeAnswer;
  return {
    checks: Object.fromEntries(JUDGE_CHECKS.map((c) => [c.id, { view: a.checks[c.id].view, note: a.checks[c.id].note.trim() }])) as JudgeAnswer['checks'],
    mainReason: a.mainReason.trim(),
    strongestAgainst: a.strongestAgainst.trim(),
    decision: a.decision,
    confidence: a.confidence,
  };
}
