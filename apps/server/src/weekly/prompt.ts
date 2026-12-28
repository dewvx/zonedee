import { WEEKLY } from './config';
import type { ScoredScenario, SymbolFacts, SymbolPlan } from './types';

const str = { type: 'string' };
const num = { type: 'number' };
const obj = (properties: Record<string, object>) => ({ type: 'object', required: Object.keys(properties), properties });

export const PLAN_SCHEMA = obj({
  symbols: {
    type: 'array',
    items: obj({
      symbol: str,
      reading: str,
      why: str,
      risk: str,
      scenarios: {
        type: 'array',
        maxItems: 2,
        items: obj({ direction: { type: 'string', enum: ['up', 'down'] }, trigger: num, target: num, invalidation: num, text: str }),
      },
    }),
  },
  terms: { type: 'array', items: obj({ word: str, meaning: str }) },
});
export const TEXT_SCHEMA = obj({ text: str });

const RULES = `กติกา (โปรแกรมจะตรวจ ถ้าผิดจะถูกตัดทิ้ง):
- ข้อมูลทั้งหมดอยู่ในข้อความนี้แล้ว ห้ามเปิดไฟล์ รันคำสั่ง หรือค้นเว็บ ตอบได้ทันที
- เขียนภาษาไทยง่ายๆ ให้คนที่ดูกราฟไม่เป็นเข้าใจ ประโยคสั้น เจอศัพท์ให้อธิบายสั้นๆ
- ห้ามสั่ง แนะนำ หรือชี้นำให้ซื้อ ขาย เข้า ถือ หรือตั้งจุดตัดขาดทุน ห้ามใช้คำว่า buy sell long short และห้ามรับประกันผล
- เขียนแบบ "ถ้า...อาจ..." และบอกเสมอว่ามุมมองจะผิดเมื่อไร
- ใช้เฉพาะตัวเลขที่มีในข้อมูล ห้ามคำนวณตัวเลขใหม่ ห้ามใส่เปอร์เซ็นต์ความน่าจะเป็น ห้ามใส่ลิงก์`;

/** ย่อแท่งเทียนเป็นข้อความ เพื่อไม่ให้คำสั่งยาวเกิน */
function compact(f: SymbolFacts): string {
  const { d1, w1, ...rest } = f;
  const rows = (b: SymbolFacts['d1']) => b.map((r) => r.join(',')).join(' ');
  return `### ${f.symbol}\n${JSON.stringify(rest)}\nD1 (วันที่,open,high,low,close): ${rows(d1)}\nW1: ${rows(w1)}`;
}

export function planPrompt(week: string, facts: readonly SymbolFacts[], problems: Record<string, string[]> = {}): string {
  const fixes = Object.entries(problems)
    .map(([s, e]) => `- ${s}: ${e.slice(0, 6).join(' | ').slice(0, 600)}`)
    .join('\n');
  return `คุณเป็นครูสอนอ่านกราฟ วิเคราะห์ข้อมูลตลาดด้านล่างด้วยตัวเอง แล้วเขียนแผนติดตามราคาของสัปดาห์ ${week}

${RULES}
- ต้องมีครบทุก symbol: ${facts.map((f) => f.symbol).join(', ')}
- reading = กราฟบอกอะไร, why = ดูจากอะไร, risk = ต้องระวังอะไร ช่องละ 1–3 ประโยค
- scenarios 0–2 ข้อ (ถ้าภาพไม่ชัดไม่ต้องมี) นับเมื่อแท่ง${facts[0]?.market === 'us-stock' ? 'วัน' : ' H1'} ปิดผ่าน trigger, ถึงเป้าเมื่อราคาแตะ target, ผิดทางเมื่อปิดผ่าน invalidation
- up: invalidation < trigger < target และ trigger ไม่ต่ำกว่า close · down: invalidation > trigger > target และ trigger ไม่สูงกว่า close
- trigger, target, invalidation ต้องเป็นราคาที่คัดลอกจากข้อมูลตรงๆ และ target ควรไปถึงได้ใน 1 สัปดาห์ (ดูจาก atr14)
- terms = ศัพท์ที่ใช้ พร้อมความหมายแบบมือใหม่ ไม่เกิน 6 คำ ไม่ใส่ตัวเลข
${fixes ? `\nรอบก่อนผิดตรงนี้ แก้ให้ถูก:\n${fixes}\n` : ''}
ข้อมูล (เฉพาะแท่งที่ปิดแล้ว):
${facts.map(compact).join('\n')}`;
}

/** ความยาวจริงบนบรรทัดคำสั่ง Windows: เครื่องหมายคำพูดกลายเป็น 2 ตัว */
export const commandLength = (s: string) => s.length + (s.match(/["\\]/g)?.length ?? 0);

/** แบ่ง symbol เป็นชุดตามความยาวคำสั่ง — ไม่ปน forex กับหุ้นเพราะนับแท่งคนละแบบ */
export function makeBatches(week: string, facts: readonly SymbolFacts[], max = WEEKLY.maxPromptChars): SymbolFacts[][] {
  const out: SymbolFacts[][] = [];
  for (const f of facts) {
    const cur = out.at(-1);
    if (cur && cur[0]!.market === f.market && commandLength(planPrompt(week, [...cur, f])) <= max) cur.push(f);
    else out.push([f]);
  }
  return out;
}

const problemText = (problems: string[]) => (problems.length ? `\nรอบก่อนผิดตรงนี้ แก้ให้ถูก: ${problems.join(' | ').slice(0, 800)}\n` : '');

export function overviewPrompt(week: string, plans: readonly SymbolPlan[], problems: string[] = []): string {
  return `คุณเป็นครูสอนอ่านกราฟ เขียนภาพรวมตลาดของสัปดาห์ ${week} จากแผนด้านล่าง 2–4 ประโยค ใส่ในช่อง text

${RULES}
- บอกว่าสัปดาห์นี้อะไรน่าสังเกต และมือใหม่ควรเรียนรู้อะไร ไม่ต้องไล่ราคาทุกตัว
${problemText(problems)}
แผน:
${JSON.stringify(plans.map(({ symbol, reading, risk }) => ({ symbol, reading, risk })))}`;
}

export const OUTCOME_TH: Record<ScoredScenario['outcome'], string> = {
  hit: 'ถึงเป้า',
  failed: 'ผิดทาง',
  unfinished: 'ยังไม่จบ',
  'not-triggered': 'ไม่เกิดเงื่อนไข',
  void: 'ไม่นับ (ราคาวิ่งเลยเป้าไปแล้ว)',
  incomplete: 'ข้อมูลไม่ครบ',
};

export function reviewPrompt(week: string, results: readonly ScoredScenario[], problems: string[] = []): string {
  return `คุณเป็นครูสอนอ่านกราฟ สัปดาห์ ${week} จบแล้ว โปรแกรมตรวจผลจากราคาจริงได้ตามด้านล่าง เขียนบทเรียน 2–4 ประโยค ใส่ในช่อง text

${RULES}
- พูดถึงข้อที่ผิดตรงๆ ห้ามแก้ตัว ห้ามเดาข่าวหรือสาเหตุที่ไม่มีในข้อมูล ห้ามสรุปว่าแม่นจากผลสัปดาห์เดียว
${problemText(problems)}
ผล:
${JSON.stringify(results.map((r) => ({ symbol: r.symbol, plan: r.scenario.text, result: OUTCOME_TH[r.outcome] })))}`;
}
