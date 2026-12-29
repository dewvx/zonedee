import { JUDGE, STRATEGIES } from '@zonedee/core';
import { describe, expect, it } from 'vitest';
import { createJudgeService } from '../src/judge/service';
import { findSymbol } from '../src/symbols';
import { N, RESULT_KEYS, SMALL, answer, api, isGuess, knows, make, passed, run, setup, t, truth } from './judge-kit';

setup();

describe('ขั้นลอง', () => {
  it('ลองครบ: 32 คำตอบ แล้ว 32 คำเดา รายงานตรง และ API ไม่มีผลแพ้ชนะเลย', async () => {
    const s = make({ pilot: JUDGE.pilot, exam: SMALL.exam });
    const r = await run(s, 'pilot');
    expect(t.prompts).toHaveLength(64);
    expect(t.prompts.map(isGuess)).toEqual([...Array(32).fill(false), ...Array(32).fill(true)]);
    const gold = Object.values(t.judge.runs()[0]!.plan.main).flat().filter((x) => x.symbol === 'XAUUSD').length;
    expect(gold).toBe(8);
    expect(r).toMatchObject({
      status: 'passed', progress: { done: 64, total: 64, unusable: 0 }, usageBefore: 'เหลือ 86%', usageAfter: 'เหลือ 86%', avgMs: 40_000, agyVersions: ['1.6.4'],
      report: { valid: 32, enter: 16, symbolHits: 8, yearHits: 0, bothHits: 0, passed: true },
    });
    const get = await api(s);
    const [overview, items, prompt] = [await get(), await get(`/runs/${r.id}/items`), await get(`/runs/${r.id}/prompt?item=${encodeURIComponent(s.items(r.id)[0]!.id)}`)];
    expect(JSON.parse(items.text)).toHaveLength(32);
    expect(JSON.parse(prompt.text).prompt).toBe(t.prompts[0]);
    for (const t of [overview.text, items.text]) expect(t).not.toMatch(RESULT_KEYS);
  }, 60_000);

  it('ไม่ผ่านบอกเหตุผล · ครบ 3 รอบแล้วเริ่มรอบที่ 4 ไม่ได้ · ไม้ไม่ซ้ำข้ามรอบ · สอบก่อนลองผ่านไม่ได้', async () => {
    const s = make();
    expect(() => s.start('exam')).toThrow('ต้องลองก่อน');
    t.decide = () => answer('skip');
    for (let k = 1; k <= 3; k++) {
      const r = await run(s, 'pilot');
      expect(r).toMatchObject({ status: 'failed', round: k });
      expect(r.note).toContain('ให้เข้า 0 ไม้');
      expect(() => s.start('exam')).toThrow('ยังไม่ผ่าน');
    }
    expect(() => s.start('pilot')).toThrow('ลองครบ 3 รอบ');
    const ids = t.judge.runs().flatMap((r) => Object.values(r.plan.main).flat().map((x) => x.id));
    expect(new Set(ids).size).toBe(3 * N);
  });

  it('คำเดาที่ใช้ไม่ได้ไม่ทำให้ค้าง', async () => {
    const s = createJudgeService({ store: t.store, judge: t.judge, findSymbol, model: t.model, rules: SMALL, markets: async () => t.markets, version: async () => { throw new Error('x'); }, usage: async () => null,
      agy: { run: async (p) => (isGuess(p) ? { symbol: 'BTC', year: 'x' } : answer(t.prompts.push(p) % 2 ? 'enter' : 'skip')) } });
    const r = await run(s, 'pilot');
    expect(r).toMatchObject({ status: 'passed', usageBefore: null, agyVersions: ['ไม่ทราบ'] });
    expect(s.items(r.id).every((x) => x.guess === null)).toBe(true);
  });
});

describe('การสอบ', () => {
  it('AI ที่คัดเก่งจบครบ · ระหว่างสอบไม่มีคะแนนหลุด · จบแล้วเห็นผลและดูทีละไม้ได้', async () => {
    const s = make();
    await passed(s);
    t.decide = knows;
    const get = await api(s);
    let checked = 0;
    t.onCall = async (n) => {
      if (n !== 20) return; // เลยจุดดูครั้งแรกแล้ว
      const o = await get();
      const id = t.judge.runs().at(-1)!.id;
      expect(o.text).not.toMatch(RESULT_KEYS);
      expect(JSON.parse(o.text).runs[0]).toMatchObject({ status: 'running', score: null, progress: { done: 19, total: 4 * N } });
      expect((await get(`/runs/${id}/items`)).status).toBe(409);
      expect((await get(`/runs/${id}/prompt?item=x`)).status).toBe(409);
      checked++;
    };
    const r = await run(s, 'exam');
    expect(checked).toBe(1);
    expect(t.prompts).toHaveLength(4 * N);
    expect(r).toMatchObject({ kind: 'exam', status: 'passed', progress: { done: 4 * N, total: 4 * N, unusable: 0 } });
    expect(r.score!.gap).toBeGreaterThan(0.5);
    const cards = s.items(r.id);
    expect(cards).toHaveLength(4 * N);
    expect(cards.filter((c) => c.answer!.decision === 'enter').every((c) => c.result!.r > 0)).toBe(true);
    expect(() => s.start('exam')).toThrow('สอบด้วยเวอร์ชันนี้ไปแล้ว');
  });

  it('กดเริ่มสองครั้งพร้อมกัน → 200 กับ 409 และมีการรันเดียว', async () => {
    const s = make();
    const get = await api(s);
    const res = await Promise.all([get('/pilot', 'POST'), get('/pilot', 'POST')]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    await s.idle();
    expect(t.judge.runs()).toHaveLength(1);
  });

  it('คำตอบใช้ไม่ได้ → เรียก agy ครั้งเดียว แล้วใช้ไม้สำรองของท่าเดิม', async () => {
    const s = make();
    await passed(s);
    t.decide = (p, n) => (n === 3 ? { ...answer('enter'), mainReason: 'รับประกันว่าถึงเป้า' } : answer(truth(p) > 0 ? 'enter' : 'skip'));
    const r = await run(s, 'exam');
    expect(r).toMatchObject({ status: 'passed', progress: { done: 4 * N, unusable: 1 } });
    expect(t.prompts).toHaveLength(4 * N + 1);
    expect(new Set(t.prompts).size).toBe(t.prompts.length);
    const [bad, next] = s.items(r.id).slice(2, 4);
    expect(bad).toMatchObject({ status: 'unusable', answer: null });
    expect(bad!.errors[0]).toContain('รับประกัน');
    expect(next!.strategy).toBe(bad!.strategy);
  });

  it('ครบจุดดูครั้งแรกแล้ว gap ติดลบ → no-better และหยุดเรียก agy', async () => {
    const s = make();
    await passed(s);
    t.decide = (p) => answer(truth(p) > 0 ? 'skip' : 'enter');
    const r = await run(s, 'exam');
    expect(r).toMatchObject({ status: 'no-better', progress: { done: 2 * N } });
    expect(r.score!.gap).toBeLessThan(0);
    expect(t.prompts).toHaveLength(2 * N);
  });

  it('ไม้สำรองของท่าหนึ่งหมด → void พร้อมชื่อท่า แล้วสอบใหม่ด้วยไม้ชุดใหม่ได้', async () => {
    const s = make();
    await passed(s);
    t.decide = (_, n) => (n <= N + 1 && (n === 1 || n === 2) ? {} : answer(n % 2 ? 'enter' : 'skip'));
    const r = await run(s, 'exam');
    expect(r).toMatchObject({ status: 'void' });
    expect(r.note).toContain(STRATEGIES[0]!.name);
    t.decide = knows;
    expect((await run(s, 'exam')).status).toBe('passed');
    const [a, b] = t.judge.runs().slice(1).map((x) => [x.plan.main, x.plan.reserves].flatMap((p) => Object.values(p).flat().map((i) => i.id)));
    expect(a!.filter((id) => b!.includes(id))).toEqual([]);
  });
});
