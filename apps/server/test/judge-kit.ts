import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JUDGE, JUDGE_CHECKS, STRATEGIES, findCandidates, generateSampleCandles, type JudgeMarket } from '@zonedee/core';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { createApp } from '../src/app';
import { tradeCosts } from '../src/costs';
import { createJudgeService, type JudgeRules } from '../src/judge/service';
import { JudgeStore } from '../src/judge/store';
import { CandleStore } from '../src/store';
import { findSymbol } from '../src/symbols';
import { listen } from './listen';

/** ของที่เทสต์ AI ตรวจไม้สองไฟล์ใช้ร่วมกัน: ราคาจำลอง 4 คู่ agy ปลอม และนาฬิกาปลอม */
export const N = STRATEGIES.length;
/** สอบท่าละ 4 สำรอง 1 ดูครั้งแรกที่ท่าละ 2 · ลองท่าละ 1 */
export const SMALL: JudgeRules = {
  pilot: { perStrategy: 1, maxRounds: 3, minValid: N - 1, minEnter: 1, maxEnter: N - 1, maxYear: N, maxBoth: N },
  exam: { perStrategy: 4, reserves: 1, firstLook: 2, maxUnusable: 0.1 },
};

export const answer = (decision: 'enter' | 'skip') => ({
  checks: Object.fromEntries(JUDGE_CHECKS.map((c) => [c.id, { view: 'unclear', note: 'ยังดูไม่ออก' }])),
  mainReason: 'เหตุผล', strongestAgainst: 'ข้อค้าน', decision, confidence: 50,
});
export const isGuess = (prompt: string) => prompt.includes('เดาให้ดีที่สุด');

/** สถานะของเทสต์ปัจจุบัน (ตั้งใหม่ทุกข้อ) */
export const t = {} as {
  store: CandleStore;
  markets: JudgeMarket[];
  judge: JudgeStore;
  clock: number;
  prompts: string[];
  waits: number[];
  decide: (prompt: string, n: number) => unknown;
  model: string | undefined;
  onWait: (ms: number) => Promise<void> | void;
  /** ทำงานระหว่างที่ agy "คิด" */
  onCall: (n: number) => Promise<void> | void;
  servers: Server[];
};

export function setup(): void {
  beforeAll(() => {
    // หน้าต่างสั้นลงให้เทสต์เร็ว — ความถูกต้องของหน้าต่างเต็มอยู่ใน core/test/judge-*.test.ts
    JUDGE.windowBars = 1500;
    t.store = new CandleStore(':memory:');
    t.markets = JUDGE.symbols.map((symbol, k) => {
      const cfg = findSymbol(symbol)!;
      const candles = generateSampleCandles({ count: 9000, timeframe: 'H1', startPrice: cfg.samplePrice, seed: 20 + k, startTime: Date.UTC(2015, 0, 5), digits: cfg.digits });
      t.store.upsert(symbol, 'H1', candles);
      return { symbol, candles, candidates: [...findCandidates(candles)].flat(), opts: { ...tradeCosts(cfg, 'H1', cfg.samplePrice).opts, maxBarsInTrade: JUDGE.maxBarsInTrade } };
    });
  }, 60_000);
  afterAll(() => t.store.close());
  beforeEach(() => {
    Object.assign(t, {
      judge: new JudgeStore(':memory:'), clock: Date.UTC(2026, 11, 29), prompts: [], waits: [], model: 'fake-model', servers: [],
      decide: (_: string, n: number) => answer(n % 2 ? 'enter' : 'skip'), onWait: () => {}, onCall: () => {},
    });
  });
  afterEach(async () => {
    await Promise.all(t.servers.map((s) => new Promise((r) => s.close(r))));
  });
}

export const make = (rules: JudgeRules = SMALL, own = t.store) =>
  createJudgeService({
    store: own, judge: t.judge, findSymbol, model: t.model, rules,
    markets: async () => t.markets,
    now: () => t.clock,
    wait: async (ms) => {
      t.waits.push(ms);
      t.clock += ms;
      await t.onWait(ms);
    },
    version: async () => '1.6.4',
    usage: async () => 'เหลือ 86%',
    agy: {
      async run(prompt) {
        t.prompts.push(prompt);
        t.clock += 40_000;
        await t.onCall(t.prompts.length);
        if (isGuess(prompt)) return { symbol: 'XAUUSD', year: 2001 };
        const r = t.decide(prompt, t.prompts.length);
        if (r instanceof Error) throw r;
        return r;
      },
    },
  });
export type Service = ReturnType<typeof make>;

export async function run(s: Service, kind: 'pilot' | 'exam') {
  s.start(kind);
  await s.idle();
  expect(s.overview().lastError).toBeNull();
  return s.overview().runs[0]!;
}

/** ลองให้ผ่านก่อน แล้วล้างประวัติการเรียก */
export async function passed(s: Service) {
  expect((await run(s, 'pilot')).status).toBe('passed');
  t.prompts = [];
  t.waits = [];
}

export async function api(s: Service) {
  const server = await listen(createApp({ store: t.store, runFetch: async () => ({ symbol: '', source: 'mt5', total: 0, errors: [], durationMs: 0 }), judge: s }));
  t.servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/judge`;
  return async (path = '', method = 'GET') => {
    const res = await fetch(base + path, { method });
    return { status: res.status, text: await res.text() };
  };
}

/** ผลจริงของไม้ที่กำลังถูกถาม (เทสต์แอบดู ของจริง AI ไม่เห็น) */
export const truth = (prompt: string) => {
  const r = t.judge.runs().at(-1)!;
  return [r.plan.main, r.plan.reserves].flatMap((p) => Object.values(p).flat()).find((x) => t.judge.prompt(r.id, x.id) === prompt)!.r;
};
/** AI ที่รู้คำตอบ */
export const knows = (p: string) => answer(truth(p) > 0 ? 'enter' : 'skip');
/** ช่องที่มีผลแพ้ชนะ ต้องไม่อยู่ใน API ก่อนจบการสอบ */
export const RESULT_KEYS = /"(r|exitPrice|exitTime|entryTime|fillPrice|exitReason|score|meanR|plan)":(?!null)/;
