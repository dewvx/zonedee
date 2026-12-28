import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { CandleStore } from '../src/store';
import { findSymbol } from '../src/symbols';
import type { Agy } from '../src/weekly/agy';
import type { Discord } from '../src/weekly/discord';
import { createWeeklyService } from '../src/weekly/service';
import type { SymbolFacts } from '../src/weekly/types';

const H = 3_600_000;
const DAY = 24 * H;
const MON = Date.UTC(2026, 11, 28); // 2026-W53
const W = '2026-W53';
const SAT = MON - 2 * DAY + 2 * H; // เสาร์ 09:00 เวลาไทย

let dir: string;
let store: CandleStore;
let clock: number;
let symbols: string[];
let fetchFail: Set<string>;
let fetches: string[];
/** ทำงานทุกครั้งที่ดึงราคา (n = ครั้งที่เท่าไรของ symbol นั้น) */
let onFetch: (symbol: string, n: number) => void;
let prompts: string[];
let sent: string[][];
let discordError: string | null;
let discordState: Discord['state'];
/** แก้คำตอบของ agy ต่อ symbol */
let tamper: (draft: Record<string, unknown>, call: number) => unknown;
let agyError: string | null;

/** ราคาแกว่งรอบ 100 (D1/W1 ถึงศุกร์ก่อนสัปดาห์แผน) */
function seed(symbol: string, last = MON - 3 * DAY) {
  const bar = (time: number, i: number) => {
    const c = 100 + Math.sin(i / 4) * 6;
    return { time, open: c, high: c + 1, low: c - 1, close: c + 0.3, volume: 1 };
  };
  store.upsert(symbol, 'D1', Array.from({ length: 300 }, (_, i) => bar(last - (299 - i) * DAY, i)));
  store.upsert(symbol, 'W1', Array.from({ length: 30 }, (_, i) => bar(MON - (30 - i) * 7 * DAY, i)));
  // H1 ราคาเดียวกับ D1 ของวันนั้น ถึงตลาดปิด 22:00 UTC
  store.upsert(symbol, 'H1', Array.from({ length: 300 * 24 - 2 }, (_, k) => ({ ...bar(0, Math.floor(k / 24)), time: last - 299 * DAY + k * H })));
}

const agy: Agy = {
  async run(prompt) {
    prompts.push(prompt);
    if (agyError) throw new Error(agyError);
    if (!prompt.includes('scenarios 0–2')) return { text: prompt.includes('จบแล้ว') ? 'บทเรียนของสัปดาห์' : 'ภาพรวมของสัปดาห์' };
    const facts = [...prompt.matchAll(/^### (\w+)\n(.+)$/gm)].map((m) => ({ ...(JSON.parse(m[2]!) as SymbolFacts), symbol: m[1]! }));
    return {
      terms: [{ word: 'แนวรับ', meaning: 'จุดที่ราคาเคยหยุดลง' }, { word: 'มั่ว', meaning: 'ราคา 98765' }],
      symbols: facts.map((f) =>
        tamper(
          {
            symbol: f.symbol, reading: `ราคาปิด ${f.close}`, why: 'ดูจากแนวรับ', risk: 'อาจแกว่ง',
            scenarios: [{ direction: 'up', trigger: f.close, target: f.high52w, invalidation: f.low52w, text: `ถ้าปิดเหนือ ${f.close} อาจไปถึง ${f.high52w}` }],
          },
          prompts.length,
        ),
      ),
    };
  },
};

const make = () =>
  createWeeklyService({
    store,
    runFetch: async (cfg) => {
      fetches.push(cfg.symbol);
      onFetch(cfg.symbol, fetches.filter((s) => s === cfg.symbol).length);
      const errors = fetchFail.has(cfg.symbol) ? ['M1: เชื่อมต่อ MT5 ไม่ได้'] : [];
      return { symbol: cfg.symbol, source: 'x', total: 0, errors, durationMs: 0 };
    },
    symbols: () => symbols.map((s) => findSymbol(s)!),
    findSymbol: (s) => findSymbol(s),
    agy,
    discord: {
      get state() {
        return discordState;
      },
      async send(m) {
        if (discordError) throw new Error(discordError);
        sent.push([...m]);
      },
    },
    dir,
    now: () => clock,
    refetchWaitMs: 0,
  });

const file = (name: string, week = W) => readFileSync(join(dir, week, name), 'utf8');
/** แท่งของสัปดาห์แผน: อยู่ที่ c ตลอด แล้วแท่งท้ายๆ มีไส้ถึง 200 (แตะทุกเป้า) */
const liveWeek = (symbol: string) => {
  const c = 104;
  store.upsert(symbol, 'H1', Array.from({ length: 5 * 24 }, (_, i) => ({ time: MON + i * H, open: c, high: i > 100 ? 200 : c + 0.1, low: c - 0.1, close: c, volume: 1 })));
  store.upsert(symbol, 'D1', Array.from({ length: 5 }, (_, i) => ({ time: MON + i * DAY, open: c, high: i > 3 ? 200 : c + 0.1, low: c - 0.1, close: c, volume: 1 })));
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zonedee-weekly-'));
  store = new CandleStore(':memory:');
  clock = SAT;
  symbols = ['XAUUSD', 'NVDA'];
  fetchFail = new Set();
  fetches = [];
  onFetch = () => undefined;
  prompts = [];
  sent = [];
  discordError = null;
  discordState = 'ready';
  tamper = (d) => d;
  agyError = null;
  for (const s of ['XAUUSD', 'EURUSD', 'NVDA']) seed(s);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ออกแผน', () => {
  it('เสาร์เช้า: ทำแผนสัปดาห์หน้า เก็บไฟล์ และส่ง Discord ครั้งเดียว', async () => {
    const w = make();
    await w.tick();
    const { plan, status } = w.get(W);
    expect(plan!.symbols.map((s) => s.symbol)).toEqual(['XAUUSD', 'NVDA']);
    expect(plan).toMatchObject({ late: false, overview: 'ภาพรวมของสัปดาห์' });
    expect(plan!.terms.map((t) => t.word)).toEqual(['แนวรับ']);
    for (const f of ['data.json', 'plan.json', 'plan.md', 'status.json']) expect(existsSync(join(dir, W, f)), f).toBe(true);
    expect(sent).toHaveLength(1);
    expect(Object.keys(status.sent.symbols)).toEqual(['XAUUSD', 'NVDA']);

    const calls = prompts.length;
    clock += DAY;
    await w.tick();
    await w.generate();
    expect(prompts).toHaveLength(calls);
    expect(sent).toHaveLength(1);
  });

  it('ก่อนเสาร์ 08:00 ที่มีแผนแล้วไม่ทำอะไร · เปิดแอปกลางสัปดาห์ = สร้างช้า', async () => {
    clock = MON + DAY + H;
    const w = make();
    await w.tick();
    expect(w.get(W).plan!.late).toBe(true);
  });

  it('ปิดการทำเอง → tick ไม่ทำ แต่กดเองได้', async () => {
    const w = make();
    w.setAuto(false);
    await w.tick();
    expect(prompts).toEqual([]);
    await w.generate();
    expect(w.get(W).plan).not.toBeNull();
    expect(make().overview().auto).toBe(false);
  });

  it('คำสั่งถึง agy ไม่มีข้อมูลพอร์ต และแอปไม่ส่งตัวเลขที่แต่งขึ้นต่อ', async () => {
    tamper = (d) => (d.symbol === 'NVDA' ? { ...d, reading: 'เน้นรอซื้อ เป้า 777.77' } : d);
    const w = make();
    await w.generate();
    expect(prompts.join()).not.toMatch(/avgCost|shares|pnl/);
    const { plan, status } = w.get(W);
    expect(plan!.symbols.map((s) => s.symbol)).toEqual(['XAUUSD']);
    expect(status.skipped.NVDA).toContain('ตรวจไม่ผ่าน');
    expect(sent.flat().join() + file('plan.md').split('## ตัวที่ยังไม่มีแผน')[0]).not.toMatch(/777|เน้นรอซื้อ/);
    expect(sent.flat().join()).toContain('ยังไม่มีแผนของ: NVDA');
    expect(prompts.filter((p) => p.includes('รอบก่อนผิด'))).toHaveLength(1);
  });

  it('ให้แก้ 1 ครั้งแล้วผ่าน', async () => {
    symbols = ['XAUUSD'];
    tamper = (d, call) => (call === 1 ? { ...d, risk: '' } : d);
    const w = make();
    await w.generate();
    expect(w.get(W).plan!.symbols).toHaveLength(1);
    expect(w.get(W).status.skipped).toEqual({});
  });

  it('agy ล้มเหลว → ไม่มีแผน บอกสาเหตุ ไม่ส่ง Discord และไม่เรียกเองเกิน 2 ครั้ง', async () => {
    agyError = 'agy ใช้เวลาเกิน 300 วินาที';
    symbols = ['XAUUSD'];
    const w = make();
    for (let i = 0; i < 6; i++) {
      await w.tick();
      clock += 2 * H;
    }
    expect(prompts).toHaveLength(2);
    expect(w.get(W).plan).toBeNull();
    expect(w.overview().step).toBeNull();
    expect(sent).toEqual([]);
    agyError = null;
    await w.generate(); // กดเองยังได้
    expect(w.get(W).plan).not.toBeNull();
    expect(w.overview().lastError).toBeNull();
  });
});

describe('เติมทีหลัง', () => {
  const stale = () => {
    store.deleteSymbol('XAUUSD');
    seed('XAUUSD', MON - 20 * DAY);
  };

  it('ทองราคาเก่า: ตัวอื่นออกก่อน เติมทีหลังได้ โดยแผนเดิมไม่เปลี่ยน และส่งเฉพาะตัวใหม่', async () => {
    stale();
    const w = make();
    await w.tick();
    const before = w.get(W).plan!;
    expect(before.symbols.map((s) => s.symbol)).toEqual(['NVDA']);
    expect(w.get(W).status.skipped.XAUUSD).toContain('ราคาเก่า');
    expect(w.get(W).status.calls.XAUUSD).toBeUndefined();

    // รอราคา: ไม่ปลุก MT5 ทุก 10 นาที
    const n = fetches.length;
    for (let i = 0; i < 5; i++) {
      clock += 10 * 60_000;
      await w.tick();
    }
    expect(fetches).toHaveLength(n);

    clock = MON + DAY;
    store.deleteSymbol('XAUUSD');
    seed('XAUUSD');
    await w.tick();
    const after = w.get(W).plan!;
    expect(after.symbols[0]).toEqual(before.symbols[0]);
    expect(after.overview).toBe(before.overview);
    expect(after.symbols[1]).toMatchObject({ symbol: 'XAUUSD', added: true, createdAt: clock });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.join()).toContain('XAUUSD');
    expect(sent[1]!.join()).not.toContain('NVDA');
  });

  it('MT5 เพิ่งตื่น: ครั้งแรกไม่ส่งราคาใหม่แต่บอกว่าสำเร็จ → ขอซ้ำแล้วได้ครบ', async () => {
    store.deleteSymbol('XAUUSD');
    seed('XAUUSD', MON - 4 * DAY);
    onFetch = (s, n) => s === 'XAUUSD' && n === 2 && seed('XAUUSD');
    const w = make();
    await w.tick();
    expect(w.get(W).plan!.symbols.map((s) => [s.symbol, s.asOf])).toEqual([['XAUUSD', '2026-12-25'], ['NVDA', '2026-12-25']]);
  });

  it('ขอซ้ำแล้วทองยังช้ากว่าคู่อื่น → พักไว้ ไม่เอาราคาครึ่งวันมาเป็นราคาปิด', async () => {
    symbols = ['XAUUSD', 'EURUSD'];
    store.deleteSymbol('XAUUSD');
    seed('XAUUSD', MON - 4 * DAY);
    const w = make();
    await w.tick();
    expect(w.get(W).plan!.symbols.map((s) => s.symbol)).toEqual(['EURUSD']);
    expect(w.get(W).status.skipped.XAUUSD).toContain('ยังส่งราคามาไม่ครบ');
  });

  it('วันหยุด: ทุกคู่หยุดพร้อมกัน ไม่ถือว่าราคาช้า', async () => {
    symbols = ['XAUUSD', 'EURUSD'];
    for (const s of symbols) {
      store.deleteSymbol(s);
      seed(s, MON - 4 * DAY);
    }
    const w = make();
    await w.tick();
    expect(w.get(W).plan!.symbols).toHaveLength(2);
  });

  it('ดึงราคาไม่สำเร็จ → พักไว้ ไม่ใช้ราคาเดิมเงียบๆ', async () => {
    fetchFail.add('XAUUSD');
    const w = make();
    await w.tick();
    expect(w.get(W).plan!.symbols.map((s) => s.symbol)).toEqual(['NVDA']);
    expect(w.get(W).status.skipped.XAUUSD).toContain('MT5 ไม่ได้');
  });

  it('หลังพุธ 23:59 เวลาไทย เติมไม่ได้แล้ว', async () => {
    stale();
    const w = make();
    await w.tick();
    store.deleteSymbol('XAUUSD');
    seed('XAUUSD', MON + DAY);
    clock = Date.parse('2026-12-31T00:00:00+07:00');
    expect(w.get(W).canGenerate).toBe(false);
    await w.generate();
    expect(w.get(W).plan!.symbols).toHaveLength(1);
  });
});

describe('ผลตรวจ', () => {
  const END = MON + 5 * DAY;
  const planned = async () => {
    const w = make();
    await w.tick();
    return w;
  };

  it('จบสัปดาห์: ให้คะแนนจากราคาจริง ส่งครั้งเดียว แล้วทำแผนสัปดาห์ใหม่', async () => {
    const w = await planned();
    const planFile = file('plan.json');
    liveWeek('XAUUSD');
    liveWeek('NVDA');
    clock = END + 2 * H;
    await w.tick();
    const { review } = w.get(W);
    expect(review!.results.map((r) => [r.symbol, r.outcome])).toEqual([['XAUUSD', 'hit'], ['NVDA', 'hit']]);
    for (const r of review!.results) expect(r.guess).toBeGreaterThanOrEqual(0);
    expect(review!.lesson).toBe('บทเรียนของสัปดาห์');
    expect(file('review.md')).toContain('ข้อมูลยังน้อย');
    expect(file('plan.json')).toBe(planFile);
    expect(w.overview().score).toMatchObject({ counted: 2, hits: 2, enough: false });
    expect(w.get('2027-W01').plan).not.toBeNull();
    expect(sent.filter((m) => m[0]!.includes('ผลสัปดาห์'))).toHaveLength(1);
    const saved = file('review.json');
    clock += 3 * DAY;
    await w.tick();
    expect(file('review.json')).toBe(saved);
  });

  it('ราคาไม่ครบ: รอก่อน ครบ 7 วันแล้วปิดเป็นข้อมูลไม่ครบและไม่นับคะแนน', async () => {
    symbols = ['XAUUSD'];
    const w = await planned();
    liveWeek('XAUUSD');
    fetchFail.add('XAUUSD');
    clock = END + 2 * H;
    await w.tick();
    expect(w.get(W).review).toBeNull();
    clock = END + 7 * DAY + 2 * H;
    await w.tick();
    expect(w.get(W).review!.results[0]!.outcome).toBe('incomplete');
    expect(w.overview().score.counted).toBe(0);
  });

  it('ราคามาแค่ครึ่งสัปดาห์แม้ดึงสำเร็จ ก็ยังไม่ตัดสิน', async () => {
    symbols = ['XAUUSD'];
    const w = await planned();
    store.upsert('XAUUSD', 'H1', Array.from({ length: 24 }, (_, i) => ({ time: MON + i * H, open: 104, high: 200, low: 103, close: 104, volume: 1 })));
    clock = END + 2 * H;
    await w.tick();
    expect(w.get(W).review).toBeNull();
  });

  it('ทองขาดวันศุกร์แต่คู่อื่นมาครบ → ยังไม่ตัดสิน', async () => {
    symbols = ['XAUUSD', 'EURUSD'];
    const w = await planned();
    liveWeek('EURUSD');
    store.upsert('XAUUSD', 'H1', Array.from({ length: 3 * 24 + 5 }, (_, i) => ({ time: MON + i * H, open: 104, high: 104.1, low: 103.9, close: 104, volume: 1 })));
    clock = END + 2 * H;
    await w.tick();
    expect(w.get(W).review).toBeNull();
  });

  it('agy เขียนบทเรียนไม่ได้ ผลจากแอปยังออก', async () => {
    symbols = ['XAUUSD'];
    const w = await planned();
    liveWeek('XAUUSD');
    clock = END + 2 * H;
    agyError = 'ล่ม';
    await w.tick();
    expect(w.get(W).review).toMatchObject({ lesson: null });
    expect(w.get(W).review!.results[0]!.outcome).toBe('hit');
  });
});

describe('Discord และไฟล์', () => {
  it('ส่งไม่สำเร็จ → แผนยังอยู่ บอกสาเหตุ แล้วกดส่งใหม่ได้', async () => {
    discordError = 'Discord ตอบ 404 (ส่งไปแล้ว 1 จาก 2 ข้อความ)';
    const w = make();
    await w.tick();
    expect(w.get(W).plan).not.toBeNull();
    expect(w.get(W).status).toMatchObject({ sent: { symbols: {} }, lastError: expect.stringContaining('ส่งไปแล้ว 1 จาก 2') });
    expect(w.overview().lastError).toContain('Discord');
    discordError = null;
    await w.sendDiscord(W, 'plan');
    expect(sent).toHaveLength(1);
    expect(w.get(W).status.lastError).toBeNull();
    await expect(w.sendDiscord(W, 'review')).rejects.toThrow('ยังไม่มีผลตรวจ');
  });
  it('ไม่ใส่ลิงก์ → ทำแผนได้ตามปกติ ไม่ส่ง', async () => {
    discordState = 'off';
    const w = make();
    await w.tick();
    expect(sent).toEqual([]);
    expect(w.overview().lastError).toBeNull();
  });
  it('ไฟล์สัปดาห์หนึ่งเสีย → สัปดาห์อื่นยังทำงาน และไม่เขียนทับไฟล์เสีย', async () => {
    mkdirSync(join(dir, '2026-W50'), { recursive: true });
    writeFileSync(join(dir, '2026-W50', 'plan.json'), '{เสีย');
    mkdirSync(join(dir, 'อื่นๆ'));
    const w = make();
    await w.tick();
    expect(w.get(W).plan).not.toBeNull();
    expect(w.overview().weeks.map((x) => [x.week, x.broken !== null])).toEqual([[W, false], ['2026-W50', true]]);
    writeFileSync(join(dir, W, 'plan.json'), '{เสีย');
    await expect(w.generate()).rejects.toThrow('ไฟล์เสีย');
    expect(file('plan.json')).toBe('{เสีย');
  });
  it('งานซ้อนกันไม่ได้', async () => {
    const w = make();
    const first = w.generate();
    await expect(w.generate()).rejects.toThrow('กำลังทำงาน');
    await first;
  });
});

describe('API', () => {
  let server: Server;
  let base: string;
  const listen = async (weekly?: ReturnType<typeof make>) => {
    const app = createApp({ store, runFetch: async () => ({ symbol: '', source: '', total: 0, errors: [], durationMs: 0 }), weekly });
    server = await new Promise<Server>((r) => {
      const s = app.listen(0, () => r(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/weekly`;
  };
  afterEach(() => new Promise<void>((r) => server.close(() => r())));

  it('กราฟของแผน: อ่านอย่างเดียว ไม่ดึงราคา ไม่เรียก agy ไม่แตะไฟล์', async () => {
    const w = make();
    await w.tick();
    await listen(w);
    const saved = () => readdirSync(join(dir, W)).map((n) => [n, file(n)]);
    const before = saved();
    const [f, p] = [fetches.length, prompts.length];
    const ok = await fetch(`${base}/${W}/chart/xauusd`);
    expect(ok.status).toBe(200);
    const c = (await ok.json()) as { symbol: string; known: number; scenarios: { sources: Record<string, string> }[] };
    expect(c).toMatchObject({ symbol: 'XAUUSD', known: 60 });
    expect(c.scenarios[0]!.sources).toMatchObject({ target: 'จุดสูงสุดใน 52 สัปดาห์', invalidation: 'จุดต่ำสุดใน 52 สัปดาห์' });
    expect([fetches.length, prompts.length]).toEqual([f, p]);
    expect(saved()).toEqual(before);
    writeFileSync(join(dir, W, 'data.json'), '{เสีย');
    expect(await (await fetch(`${base}/${W}/chart/XAUUSD`)).json()).toMatchObject({ known: 60, layers: null });
    expect((await fetch(`${base}/${W}/chart/EURUSD`)).status).toBe(404);
    expect((await fetch(`${base}/2027-W10/chart/XAUUSD`)).status).toBe(404);
    expect((await fetch(`${base}/abc/chart/XAUUSD`)).status).toBe(404);
  });

  it('สร้าง ดู ตั้งค่า และปฏิเสธเลขสัปดาห์แปลก', async () => {
    await listen(make());
    const post = (p: string, body = {}, method = 'POST') => fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post('/generate')).status).toBe(202);
    let o: { step: string | null; weeks: unknown[] };
    do o = (await (await fetch(base)).json()) as typeof o;
    while (o.step !== null);
    expect(o.weeks).toEqual([{ week: W, plan: true, review: false, broken: null }]);
    const d = (await (await fetch(`${base}/${W}`)).json()) as { plan: { symbols: unknown[] } };
    expect(d.plan.symbols).toHaveLength(2);
    expect((await fetch(`${base}/..%2F..%2Fpackage`)).status).toBe(404);
    expect((await post('/auto', { auto: 'x' }, 'PUT')).status).toBe(400);
    expect((await post('/auto', { auto: false }, 'PUT')).status).toBe(200);
    expect((await post(`/${W}/discord`, { what: 'review' })).status).toBe(404);
  });
  it('ไม่ได้เปิดใช้ → 501', async () => {
    await listen();
    expect((await fetch(base)).status).toBe(501);
  });
});
