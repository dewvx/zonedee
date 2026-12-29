import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AgyNoAnswer, createAgy } from '../src/weekly/agy';
import { DISCLAIMER, WEEKLY } from '../src/weekly/config';
import { createDiscord } from '../src/weekly/discord';
import { commandLength, makeBatches, planPrompt } from '../src/weekly/prompt';
import { discordPlan, renderPlanMd, splitMessages } from '../src/weekly/render';
import type { SymbolFacts, WeeklyPlan } from '../src/weekly/types';

const fake = (o: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}) =>
  createAgy({ bin: process.execPath, prefixArgs: [join(import.meta.dirname, 'fixtures/fake-agy.mjs')], ...o });

describe('เรียก agy', () => {
  it('ส่งข้อความครบ รันในโฟลเดอร์ว่าง ไม่เปิดสิทธิ์ และไม่เห็นค่าลับ', async () => {
    const prompt = 'ทอง "4,000" \\ บรรทัด\nใหม่ & | %PATH% $HOME';
    const env = { ...process.env, GEMINI_API_KEY: 'x', DISCORD_WEBHOOK_URL: 'x', LINE_CHANNEL_ACCESS_TOKEN: 'x' };
    const r = (await fake({ env }).run(prompt, { type: 'object' })) as { prompt: string; args: string[]; env: string[]; files: string[] };
    expect(r.prompt).toBe(prompt);
    expect(r.files).toEqual(['schema.json']);
    expect(r.args).toEqual(['--mode', 'plan', '--sandbox', '--output-format', 'json', '--json-schema', 'schema.json']);
    expect(r.env.filter((k) => /KEY|TOKEN|DISCORD|LINE/i.test(k))).toEqual([]);
  });
  it.each([
    ['EMPTY', 'ไม่ได้ให้คำตอบ'],
    ['DENIED', 'ไม่ได้อนุญาต'],
    ['BROKEN', 'ไม่ใช่ JSON'],
    ['CRASH', 'quota exceeded'],
  ])('%s → บอกสาเหตุ', async (word, msg) => {
    await expect(fake().run(word, {})).rejects.toThrow(msg);
  });
  it('แยกได้ว่า agy ตอบกลับมาแต่ไม่มีคำตอบ หรือ agy ล่ม', async () => {
    for (const word of ['EMPTY', 'DENIED']) await expect(fake().run(word, {})).rejects.toBeInstanceOf(AgyNoAnswer);
    for (const word of ['BROKEN', 'CRASH']) await expect(fake().run(word, {})).rejects.not.toBeInstanceOf(AgyNoAnswer);
  });
  it('ค้างเกินเวลา → หยุดแล้วบอก', async () => {
    await expect(fake({ timeoutMs: 400 }).run('HANG', {})).rejects.toThrow('ใช้เวลาเกิน');
  });
  it('ไม่มีโปรแกรม → บอกวิธีแก้', async () => {
    await expect(createAgy({ bin: 'no-such-agy-program' }).run('x', {})).rejects.toThrow('AGY_BIN');
  });
});

const fact = (symbol: string, market: SymbolFacts['market']): SymbolFacts => ({
  symbol, name: symbol, market, digits: 2, asOf: '2026-12-25', close: 4000.55, previousWeek: { high: 4100.55, low: 3900.55 },
  changePct: { d1: 1, w1: 1, m1: 1, m3: 1, y1: 1 }, sma50: 1, sma200: 1, rsi14: 50, atr14: 40, high52w: 1, low52w: 1,
  supports: [], resistances: [], structure: null, earningsDate: null,
  d1: Array.from({ length: 40 }, () => ['2026-12-25', 4000.55, 4100.55, 3900.55, 4000.55]), w1: Array.from({ length: 26 }, () => ['2026-12-25', 4000.55, 4100.55, 3900.55, 4000.55]),
});

describe('คำสั่งถึง agy', () => {
  it('แบ่งชุดไม่ให้ยาวเกิน ไม่ปน forex กับหุ้น และไม่ตกหล่น', () => {
    const facts = [...['A', 'B', 'C', 'D'].map((s) => fact(s, 'forex')), ...['E', 'F', 'G', 'H', 'I', 'J'].map((s) => fact(s, 'us-stock'))];
    const batches = makeBatches('2026-W53', facts);
    expect(batches.flat()).toEqual(facts);
    for (const b of batches) {
      expect(new Set(b.map((f) => f.market)).size).toBe(1);
      expect(commandLength(planPrompt('2026-W53', b))).toBeLessThanOrEqual(WEEKLY.maxPromptChars);
    }
  });
  it('บอกข้อผิดรอบก่อน และยังไม่เกินขีดจำกัดของ Windows', () => {
    const facts = makeBatches('2026-W53', ['A', 'B', 'C', 'D', 'E', 'F'].map((s) => fact(s, 'forex')))[0]!;
    const p = planPrompt('2026-W53', facts, Object.fromEntries(facts.map((f) => [f.symbol, Array(9).fill('ผิด'.repeat(200))])));
    expect(p).toContain('รอบก่อนผิด');
    expect(commandLength(p)).toBeLessThan(32_000);
  });
});

const plan: WeeklyPlan = {
  week: '2026-W53', createdAt: Date.UTC(2026, 11, 26, 2), late: false, overview: 'ภาพรวม', overviewSymbols: ['XAUUSD'],
  symbols: [{ symbol: 'XAUUSD', createdAt: 1, added: false, close: 4000.5, asOf: '2026-12-25', digits: 2, reading: 'อ่าน', why: 'เพราะ', risk: 'ระวัง',
    scenarios: [{ direction: 'up', trigger: 4040.3, target: 4300, invalidation: 3960.2, text: 'ถ้า' }] }],
  terms: [{ word: 'แนวรับ', meaning: 'จุดที่ราคาเคยหยุดลง' }],
};

describe('ข้อความที่แสดง', () => {
  it('plan.md และ Discord มีข้อความเตือน ราคา และตัวที่ขาด', () => {
    const md = renderPlanMd(plan, { EURUSD: 'ราคาเก่า' });
    for (const s of [DISCLAIMER, '4,040.30', 'EURUSD: ราคาเก่า', 'แนวรับ']) expect(md).toContain(s);
    const dc = discordPlan(plan, plan.symbols, { EURUSD: 'ราคาเก่า' }).join('\n');
    for (const s of [DISCLAIMER, '4,040.30', '3,960.20', 'ภาพรวม', 'ยังไม่มีแผนของ: EURUSD']) expect(dc).toContain(s);
  });
  it('แบ่งข้อความไม่เกิน 2,000 ตัวอักษรและไม่ทำเนื้อหาหาย', () => {
    const blocks = ['ก'.repeat(1500), 'ข'.repeat(1500), 'ค'.repeat(4500), 'ง'];
    const out = splitMessages(blocks);
    expect(Math.max(...out.map((m) => m.length))).toBeLessThanOrEqual(2000);
    expect(out.join('').replace(/\s/g, '')).toBe(blocks.join(''));
  });
});

describe('Discord', () => {
  const url = 'https://discord.com/api/webhooks/123456/SECRET-token_x';
  const res = (status: number, headers = {}) => new Response(status === 204 ? null : 'x', { status, headers });

  it('ส่งทุกข้อความ ปิด mention', async () => {
    const f = vi.fn(async () => res(204));
    await createDiscord(url, f as unknown as typeof fetch).send(['@everyone 1', '2']);
    expect(f).toHaveBeenCalledTimes(2);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({ content: '@everyone 1', allowed_mentions: { parse: [] } });
  });
  it('429 → รอแล้วลองใหม่ 1 ครั้ง', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(429, { 'retry-after': '0.01' })).mockResolvedValue(res(204));
    await createDiscord(url, f as unknown as typeof fetch).send(['1']);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('ล้มกลางทางหรือต่อไม่ได้ → บอกสาเหตุโดยไม่หลุดลิงก์', async () => {
    const mid = vi.fn().mockResolvedValueOnce(res(204)).mockResolvedValue(res(404));
    const down = vi.fn().mockRejectedValue(new Error(`fetch failed ${url}`));
    const errs = await Promise.all([mid, down].map((f) => createDiscord(url, f as unknown as typeof fetch).send(['1', '2']).then(() => '', (e: Error) => e.message)));
    expect(errs[0]).toContain('ส่งไปแล้ว 1 จาก 2');
    for (const e of errs) {
      expect(e).not.toBe('');
      expect(e).not.toContain('SECRET');
    }
  });
  it('ไม่ใส่ลิงก์ / ลิงก์ที่ไม่ใช่ของ Discord → ไม่ส่ง', async () => {
    const f = vi.fn();
    for (const [u, state] of [[undefined, 'off'], ['', 'off'], ['http://discord.com/api/webhooks/1/a', 'invalid'], ['https://discord.com.evil.io/api/webhooks/1/a', 'invalid']] as const) {
      const d = createDiscord(u, f as unknown as typeof fetch);
      expect(d.state).toBe(state);
      await expect(d.send(['x'])).rejects.toThrow('DISCORD_WEBHOOK_URL');
    }
    expect(f).not.toHaveBeenCalled();
  });
});
