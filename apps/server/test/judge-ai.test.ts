import { join } from 'node:path';
import { JUDGE_CHECKS, STRATEGIES, buildPacket, generateSampleCandles, getStrategy, type JudgePacket } from '@zonedee/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { GUESS_SCHEMA, JUDGE_SCHEMA, cleanAnswer, guessPrompt, judgePrompt, judgeVersion, type JudgeAnswer } from '../src/judge/prompt';
import { createAgyQueue } from '../src/judge/queue';
import { validateAnswer } from '../src/judge/validate';
import { agyUsage, agyVersion, type Agy } from '../src/weekly/agy';
import { WEEKLY } from '../src/weekly/config';
import { commandLength } from '../src/weekly/prompt';
import { unknownNumbers } from '../src/weekly/validate';

const packets = new Map<string, JudgePacket>();
beforeAll(() => {
  for (let seed = 1; seed < 30 && packets.size < STRATEGIES.length; seed++) {
    const all = generateSampleCandles({ count: 7000, timeframe: 'H1', startPrice: 3000, seed, startTime: Date.UTC(2015, 0, 5) });
    for (const st of STRATEGIES) {
      if (packets.has(st.id)) continue;
      for (const s of getStrategy(st.id)!.generate({ candles: all, tf: 'H1' })) {
        if (s.index < 5999) continue;
        const built = buildPacket(all.slice(s.index - 5999, s.index + 1), st.id, 0.35);
        if (!built) continue;
        packets.set(st.id, built.packet);
        break;
      }
    }
  }
}, 60_000);

const good = (): JudgeAnswer => ({
  checks: Object.fromEntries(JUDGE_CHECKS.map((c, i) => [c.id, { view: (['for', 'against', 'unclear'] as const)[i % 3]!, note: 'เทรนด์ H4 ไปทางเดียวกับไม้' }])) as JudgeAnswer['checks'],
  mainReason: 'โครงสร้างหนุน และไม่มีแนวขวางใกล้ๆ',
  strongestAgainst: 'เทรนด์ใหญ่ยังไม่ชัด',
  decision: 'enter',
  confidence: 62,
});

describe('คำสั่ง', () => {
  it('ของทุกท่ายาวไม่เกินขีดจำกัด และไม่มีชื่อคู่ วันที่ หรือสถิติของท่า', () => {
    expect(packets.size).toBe(STRATEGIES.length);
    for (const p of packets.values()) {
      for (const text of [judgePrompt(p), guessPrompt(p)]) expect(commandLength(text)).toBeLessThanOrEqual(WEEKLY.maxPromptChars);
      const text = judgePrompt(p);
      expect(text).not.toMatch(/XAU|EUR|GBP|JPY|\b(19|20)\d\d-|\d\d:\d\d|expectancy|win ?rate|อัตราชนะ/i);
      expect(text).toContain(p.order.reason);
      expect(text).toContain(p.strategy.description);
      for (const c of JUDGE_CHECKS) expect(text).toContain(c.hint);
      const bar = p.bars.H1.at(-1)!;
      expect(text).toContain(`${bar.day} ${bar.session} ${bar.o},${bar.h},${bar.l},${bar.c}`);
    }
  });

  it('รูปแบบคำตอบ: ตอบ 7 ข้อก่อน แล้วค่อยเหตุผล ข้อค้าน และตัดสิน', () => {
    const s = JUDGE_SCHEMA as { required: string[]; properties: { checks: { required: string[] } } };
    expect(s.required).toEqual(['checks', 'mainReason', 'strongestAgainst', 'decision', 'confidence']);
    expect(s.properties.checks.required).toEqual(JUDGE_CHECKS.map((c) => c.id));
    expect((GUESS_SCHEMA as { required: string[] }).required).toEqual(['symbol', 'year']);
  });

  it('เปลี่ยนโมเดลหรือคำอธิบายท่า → เวอร์ชันใหม่ · เรียกซ้ำได้ค่าเดิม', () => {
    const v = judgeVersion('m1');
    expect(v).toMatch(/^[0-9a-f]{12}$/);
    expect(judgeVersion('m1')).toBe(v);
    expect(judgeVersion('m2')).not.toBe(v);
    expect(judgeVersion('m1', STRATEGIES.map((s, i) => (i ? s : { ...s, description: `${s.description}.` })))).not.toBe(v);
  });
});

describe('ตรวจคำตอบ', () => {
  const p = () => packets.get('crt')!;
  const note = (text: string) => {
    const a = good();
    a.checks.path.note = text;
    return validateAnswer(a, p());
  };

  it('คำตอบดีผ่าน', () => {
    expect(validateAnswer(good(), p())).toEqual([]);
  });

  it.each<[string, (a: Record<string, unknown>) => void]>([
    ['ขาดข้อ', (a) => delete (a.checks as Record<string, unknown>).timing],
    ['มุมมองคำอื่น', (a) => ((a.checks as JudgeAnswer['checks']).trend.view = 'maybe' as 'for')],
    ['เหตุผลว่าง', (a) => (a.mainReason = '  ')],
    ['ไม่มีข้อค้าน', (a) => delete a.strongestAgainst],
    ['ตัดสินคำอื่น', (a) => (a.decision = 'wait')],
    ['confidence เกิน', (a) => (a.confidence = 101)],
    ['confidence ไม่ใช่ตัวเลข', (a) => (a.confidence = '62')],
    ['note ยาวเกิน', (a) => ((a.checks as JudgeAnswer['checks']).trend.note = 'ก'.repeat(241))],
    ['เหตุผลยาวเกิน', (a) => (a.mainReason = 'ก'.repeat(401))],
  ])('%s → ไม่ผ่าน', (_name, change) => {
    const a = good() as unknown as Record<string, unknown>;
    change(a);
    expect(validateAnswer(a, p())).toHaveLength(1);
  });
  it.each([null, 'เข้า', []])('ไม่ใช่ object (%o) → ไม่ผ่าน', (x) => {
    expect(validateAnswer(x, p()).length).toBeGreaterThan(0);
  });

  it.each(['ราคา 1012.5 ขวางอยู่', 'ห่าง 7.77 ATR', 'ใน 500 แท่งล่าสุด', 'ควรเลื่อน SL ออกไป', 'ควรจะเพิ่ม SL ให้กว้าง', 'ลดขนาดไม้ลง', 'ปรับจุดเข้าให้ต่ำลง', 'รับประกันว่าถึงเป้า', 'ถึงเป้าแน่นอน', 'ชัวร์มาก', 'ดูที่ https://x.co'])('%s → ไม่ผ่าน', (text) => {
    expect(note(text)).toHaveLength(1);
  });

  it.each([
    'EMA 9 ตัดขึ้นเหนือ EMA 21 ชัดเจน', 'EMA9/21 ตัดขึ้น หนุนไม้ซื้อ',
    'ราคาย่อมาที่ Fibo 0.618 พอดี', 'เข้าที่ Fibo 0.5 ของขาขึ้น', 'จุดรอที่ 61.8% ของขา',
    'ทิศทางยังไม่มีความแน่นอน', 'ยังไม่ค่อยแน่นอน', 'ยังไม่ชัวร์ว่าจะกลับตัว', 'ไม่มีอะไรการันตีว่าจะไปต่อ',
    'ความแกว่งเพิ่ม SL อาจโดนง่าย', 'แรงซื้อลด เป้าอยู่ไกล', 'โครงสร้างเปลี่ยน เป้าจึงไกลเกินไป', 'ราคาปรับ เป้าเลยใกล้ขึ้น',
    'ใน 20 แท่งล่าสุดเป็นขาลง',
  ])('คำตอบธรรมดาผ่าน: %s', (text) => {
    expect(note(text)).toEqual([]);
  });

  it('คำอธิบายราคาปกติไม่ถูกเข้าใจว่าสั่งแก้ไม้', () => {
    for (const t of ['ราคาขยับเข้าใกล้แนวต้าน', 'ทิศยังไม่แน่นอน', 'แท่ง H1 ก่อนหน้า 3 แท่งเป็นขาลง']) expect(note(t)).toEqual([]);
  });

  it('ปัดตัวเลขจากข้อมูลได้: 0.83 เขียนเป็น 0.8', () => {
    const packet = { ...p(), facts: { ...p().facts, slAtr: 0.83 } };
    const a = good();
    a.checks.stop.note = 'SL ห่าง 0.8 ATR';
    expect(validateAnswer(a, packet)).toEqual([]);
    a.checks.stop.note = 'SL ห่าง 0.7 ATR';
    expect(validateAnswer(a, { ...packet, facts: { ...packet.facts, levels: [], tpAtr: 9.9, reward: 9.9, atrRatio: 9.9 } })).toHaveLength(1);
  });

  it('เก็บเฉพาะช่องที่รู้จัก', () => {
    const a = { ...good(), extra: 'x', checks: { ...good().checks, bonus: { view: 'for', note: 'x' } } };
    expect(cleanAnswer(a)).toEqual(good());
  });

  it('unknownNumbers ใช้กฎเดียวกับแผนสัปดาห์', () => {
    expect(unknownNumbers('RSI 14 ที่ 4,000.5 กับ 77', { prices: [4000.5], others: [] })).toEqual(['77']);
  });
});

describe('คิวของ agy', () => {
  it('ทำทีละงาน งานสำคัญแทรกก่อนงานที่รออยู่ และงานที่พังไม่ทำให้คิวค้าง', async () => {
    const order: string[] = [];
    let running = 0;
    const agy: Agy = {
      async run(prompt) {
        expect(++running).toBe(1);
        order.push(prompt);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        if (prompt === 'พัง') throw new Error('ล่ม');
        return prompt;
      },
    };
    const q = createAgyQueue();
    const [weekly, exam] = [q.wrap(agy, 0), q.wrap(agy, 1)];
    const jobs = [exam.run('สอบ 1', {}), exam.run('พัง', {}), exam.run('สอบ 2', {}), weekly.run('แผน', {})];
    const done = await Promise.allSettled(jobs);
    expect(order).toEqual(['สอบ 1', 'แผน', 'พัง', 'สอบ 2']);
    expect(done.map((d) => d.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
    await expect(exam.run('ต่อ', {})).resolves.toBe('ต่อ');
  });
});

describe('รุ่นและโควต้าของ agy', () => {
  const fake = (extra: string[] = [], env: NodeJS.ProcessEnv = process.env) => ({ bin: process.execPath, prefixArgs: [join(import.meta.dirname, 'fixtures/fake-agy.mjs'), ...extra], env });
  it('agyVersion ไม่เห็นค่าใน .env', async () => {
    expect(await agyVersion(fake([], { ...process.env, GEMINI_API_KEY: 'x', LINE_USER_ID: 'x' }))).toBe('1.6.4');
  });
  it('agyUsage ล้มเหลว = null', async () => {
    expect(await agyUsage(fake())).toContain('86%');
    expect(await agyUsage(fake(['NO-USAGE']))).toBeNull();
    expect(await agyUsage({ bin: 'no-such-agy-program' })).toBeNull();
  });
});
