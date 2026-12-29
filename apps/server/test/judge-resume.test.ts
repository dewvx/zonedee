import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STRATEGIES } from '@zonedee/core';
import { describe, expect, it } from 'vitest';
import { createBackup, listBackups, restoreBackup } from '../src/backup';
import { JUDGE_RETRY } from '../src/judge/service';
import { JudgeStore } from '../src/judge/store';
import { CandleStore } from '../src/store';
import { AgyNoAnswer } from '../src/weekly/agy';
import { N, SMALL, answer, knows, make, passed, run, setup, t, truth } from './judge-kit';

setup();

describe('agy ล่มและโควต้าหมด', () => {
  it('โควต้าหมด 4 ชั่วโมงแล้วกลับมา → จบครบ และไม่มีไม้ไหนมีคำตอบแล้วถูกเรียกซ้ำ', async () => {
    const s = make();
    await passed(s);
    const answered: string[] = [];
    let [from, until] = [Infinity, Infinity];
    const seen = new Set<string>();
    t.decide = (p, n) => {
      if (n === 11) [from, until] = [t.clock, t.clock + 4 * 3_600_000];
      if (t.clock >= from && t.clock < until) {
        seen.add(t.judge.runs().at(-1)!.status);
        return new Error('quota exceeded');
      }
      answered.push(p);
      return answer(truth(p) > 0 ? 'enter' : 'skip');
    };
    const r = await run(s, 'exam');
    expect(r).toMatchObject({ status: 'passed', note: null, progress: { done: 4 * N, unusable: 0 } });
    expect(new Set(answered).size).toBe(answered.length);
    expect(answered.length).toBeLessThanOrEqual(4 * N + 1); // อาจถามไม้สำรองเกินไปหนึ่งไม้ตอนโควต้ากลับมา
    expect(seen).toContain('waiting');
    expect(t.waits.filter((w) => w === JUDGE_RETRY.waitMs).length).toBeGreaterThan(3);
  });

  it('agy ไม่กลับมาเลย → รอ 12 ครั้งแล้วพัก บอกวิธีทำต่อ', async () => {
    const s = make();
    await passed(s);
    t.decide = () => new Error('quota exceeded');
    const r = await run(s, 'exam');
    expect(t.waits.filter((w) => w === JUDGE_RETRY.waitMs)).toHaveLength(JUDGE_RETRY.maxWaits);
    expect(r).toMatchObject({ status: 'paused', progress: { done: 0, unusable: 0 } });
    expect(r.note).toContain('กดทำต่อ');
    t.decide = knows;
    s.resume();
    await s.idle();
    expect(s.overview().runs[0]).toMatchObject({ status: 'passed', progress: { unusable: 0 } });
  });

  it.each(['pilot', 'exam'] as const)('%s: ไม้เดียวที่ agy ไม่ตอบ → unusable และไม่หยุดทั้งงาน', async (kind) => {
    const s = make();
    if (kind === 'exam') await passed(s);
    let stuck: string | null = null;
    t.decide = (p, n) => {
      if (n === 5) stuck = p;
      if (p === stuck) return new Error('timeout');
      return answer(kind === 'pilot' ? (n % 2 ? 'enter' : 'skip') : truth(p) > 0 ? 'enter' : 'skip');
    };
    const r = await run(s, kind);
    expect(r).toMatchObject({ status: 'passed', progress: { unusable: 1 } });
    // ลองครบ 3 ครั้ง → ถามไม้อื่นได้ แปลว่า agy ไม่ได้ล่ม → กลับมาลองอีกรอบเดียวก่อนตัดใจ
    expect(t.prompts.filter((p) => p === stuck)).toHaveLength(6);
    expect(t.waits).toEqual([...JUDGE_RETRY.itemMs, ...JUDGE_RETRY.itemMs]);
    expect(s.items(r.id).find((x) => x.status === 'unusable')!.errors).toEqual(['agy ไม่ตอบ']);
  });
});

describe('ไม้ที่ agy ไม่ตอบเลยทั้งที่ agy ปกติ', () => {
  it.each([
    ['ไม้สุดท้าย', [N]],
    ['สองไม้ติดกัน', [3, 4]],
    ['สองไม้สุดท้าย', [N - 1, N]],
  ])('%s ของขั้นลอง → ไม่ค้าง', async (_name, bad) => {
    const s = make({ ...SMALL, pilot: { ...SMALL.pilot, minValid: N - 2 } });
    const stuck = new Set<string>();
    const seen: string[] = [];
    t.decide = (p, n) => {
      if (!seen.includes(p)) seen.push(p);
      if (bad.includes(seen.indexOf(p) + 1)) {
        stuck.add(p);
        return new Error('timeout');
      }
      return answer(n % 2 ? 'enter' : 'skip');
    };
    const r = await run(s, 'pilot');
    expect(r).toMatchObject({ status: 'passed', progress: { done: 2 * N, unusable: bad.length } });
    expect(stuck.size).toBe(bad.length);
  });

  it('โมเดลไม่ยอมเดา (agy ตอบกลับมาแต่ไม่มีคำตอบ) → จบได้ ไม่ต้องรอโควต้า', async () => {
    const s = make();
    t.onCall = (n) => {
      if (n > N) throw new AgyNoAnswer('agy ไม่ได้ให้คำตอบ (สถานะ SUCCESS)');
    };
    const r = await run(s, 'pilot');
    expect(r).toMatchObject({ status: 'passed', progress: { done: 2 * N } });
    expect(t.waits).not.toContain(JUDGE_RETRY.waitMs);
  });
});

describe('ฐานข้อมูลถูกล็อกชั่วคราว', () => {
  it('บันทึกคำตอบซ้ำจนสำเร็จ ไม่ถาม AI ไม้เดิมอีก', async () => {
    const s = make();
    const real = t.judge.saveRecord.bind(t.judge);
    let fails = 3;
    t.judge.saveRecord = (id, r) => {
      if (fails-- > 0) throw new Error('database is locked');
      real(id, r);
    };
    const r = await run(s, 'pilot');
    expect(r).toMatchObject({ status: 'passed', progress: { unusable: 0 } });
    expect(new Set(t.prompts).size).toBe(t.prompts.length);
  });

  it('ล็อกไม่เลิก → พักพร้อมบอกปัญหา server ไม่ล้ม', async () => {
    const s = make();
    t.onCall = () => {
      t.judge.saveRecord = t.judge.saveRun = () => {
        throw new Error('database is locked');
      };
    };
    s.start('pilot');
    await expect(s.idle()).resolves.toBeUndefined();
    expect(s.overview()).toMatchObject({ step: null, lastError: 'database is locked' });
  });

  it('อีกโปรแกรมล็อกฐานข้อมูลอยู่ครู่หนึ่ง → รอ ไม่ล้มทันที', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zonedee-lock-'));
    try {
      const path = join(root, 'db.sqlite');
      const store = new JudgeStore(path);
      const code = `const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]); db.exec('BEGIN IMMEDIATE'); console.log('locked'); setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);`;
      const other = spawn(process.execPath, ['--no-warnings', '-e', code, path], { stdio: ['ignore', 'pipe', 'inherit'] });
      const closed = new Promise((r) => other.on('close', r));
      await new Promise((r) => other.stdout.once('data', r));
      store.savePrompt('r', 'i', 'x');
      expect(store.prompt('r', 'i')).toBe('x');
      await closed;
      store.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('พัก ปิดแอป และทำต่อ', () => {
  it('พักกลางทาง → เก็บคำตอบที่กำลังถาม แล้วทำต่อจากเดิม · พักระหว่างรอโควต้าได้ทันที', async () => {
    const s = make();
    await passed(s);
    t.decide = knows;
    t.onCall = (n) => {
      if (n === 7) s.pause();
    };
    expect(await run(s, 'exam')).toMatchObject({ status: 'paused', progress: { done: 7 } });
    expect(() => s.pause()).toThrow('ไม่มีงาน');
    expect(() => s.start('pilot')).toThrow('กดทำต่อ');
    t.onCall = () => {};
    t.decide = () => new Error('quota');
    t.onWait = (ms) => (ms === JUDGE_RETRY.waitMs ? new Promise<void>(() => setTimeout(() => s.pause(), 5)) : undefined); // ไม่มีวันครบเวลา
    s.resume();
    await s.idle();
    expect(s.overview().runs[0]).toMatchObject({ status: 'paused', progress: { done: 7, unusable: 0 } });
    t.decide = knows;
    s.resume();
    await s.idle();
    expect(s.overview().runs[0]).toMatchObject({ status: 'passed', progress: { done: 4 * N } });
  });

  it('สร้าง service ใหม่กลางการสอบ → paused ไม่เรียก agy จนกดทำต่อ แล้วต่อจากเดิม', async () => {
    const s = make();
    await passed(s);
    t.decide = knows;
    t.onCall = (n) => (n === 9 ? new Promise<void>(() => {}) : undefined); // แอปถูกปิดระหว่างรอคำตอบที่ 9
    s.start('exam');
    while (t.prompts.length < 9) await new Promise((r) => setTimeout(r, 5));
    t.onCall = () => {};
    const again = make();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.prompts).toHaveLength(9);
    expect(again.overview()).toMatchObject({ step: null, runs: [{ status: 'paused', progress: { done: 8 } }, {}] });
    again.resume();
    await again.idle();
    expect(again.overview().runs[0]).toMatchObject({ status: 'passed', progress: { done: 4 * N } });
    expect(t.prompts).toHaveLength(4 * N + 1); // ไม้ที่ 9 ยังไม่มีคำตอบ จึงถามใหม่ครั้งเดียว
  });

  it('ไม่ตั้งโมเดล → เริ่มไม่ได้พร้อมบอก AGY_JUDGE_MODEL · เปลี่ยนโมเดลกลางทาง → ทำต่อไม่ได้ เริ่มลองใหม่แล้วงานเดิมเป็นโมฆะ', async () => {
    t.model = undefined;
    const none = make();
    expect(none.overview()).toMatchObject({ model: null, version: null });
    expect(() => none.start('pilot')).toThrow('AGY_JUDGE_MODEL');
    t.model = 'a';
    const s = make();
    t.onCall = (n) => {
      if (n === 2) s.pause();
    };
    expect((await run(s, 'pilot')).status).toBe('paused');
    t.model = 'b';
    t.onCall = () => {};
    const other = make();
    expect(() => other.resume()).toThrow(/โมเดล a.*AGY_JUDGE_MODEL/);
    expect(other.overview().blocked.pilot).toBeNull();
    expect((await run(other, 'pilot')).status).toBe('passed');
    expect(t.judge.runs()[0]).toMatchObject({ status: 'void', model: 'a' });
  });
});

describe('ความถูกต้องของชุดที่ล็อก', () => {
  it('ราคาเปลี่ยนหลังล็อก → unusable และไม่เรียก agy', async () => {
    const own = new CandleStore(':memory:');
    try {
      for (const m of t.markets) own.upsert(m.symbol, 'H1', m.candles);
      const s = make(SMALL, own);
      await passed(s);
      t.decide = knows;
      let id = '';
      t.onCall = (n) => {
        if (n !== 1) return;
        const x = t.judge.runs().at(-1)!.plan.main[STRATEGIES[3]!.id]![0]!;
        id = x.id;
        const bar = own.latest(x.symbol, 'H1', 1, x.time + 1)[0]!;
        own.upsert(x.symbol, 'H1', [{ ...bar, close: bar.open, high: bar.open, low: bar.open }]);
      };
      const r = await run(s, 'exam');
      expect(r.progress).toMatchObject({ done: 4 * N, unusable: 1 });
      expect(t.prompts).toHaveLength(4 * N);
      expect(s.items(r.id).find((x) => x.id === id)).toMatchObject({ status: 'unusable', errors: ['ราคาในเครื่องเปลี่ยนหลังล็อก'] });
      expect(() => s.prompt(r.id, id)).toThrow('ไม่มีข้อความ');
    } finally {
      own.close();
    }
  });

  it('แก้ plan ในฐานข้อมูลหลังล็อก → void', async () => {
    const s = make();
    await passed(s);
    t.decide = knows;
    t.onCall = (n) => {
      if (n === 5) s.pause();
    };
    await run(s, 'exam');
    const saved = t.judge.runs().at(-1)!;
    saved.plan.main[STRATEGIES[0]!.id]![0]!.r = 50;
    t.judge.saveRun(saved);
    s.resume();
    await s.idle();
    expect(s.overview().runs[0]).toMatchObject({ status: 'void', score: null });
    expect(s.overview().runs[0]!.note).toContain('ถูกแก้หลังล็อก');
  });

  it('สำรองแล้วกู้คืน ได้การรันและคำตอบครบ', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zonedee-judge-'));
    const paths = { dbPath: join(root, 'db.sqlite'), dir: join(root, 'auto'), imageDir: join(root, 'journal'), weeklyDir: join(root, 'weekly') };
    try {
      t.judge = new JudgeStore(paths.dbPath);
      const s = make();
      const r = await run(s, 'pilot');
      const before = [t.judge.runs(), t.judge.records(r.id)];
      t.judge.close();
      expect(createBackup(paths, { now: () => t.clock }).run()).toBe(true);
      rmSync(paths.dbPath);
      restoreBackup(paths, listBackups(paths.dir)[0]!);
      t.judge = new JudgeStore(paths.dbPath);
      expect([t.judge.runs(), t.judge.records(r.id)]).toEqual(before);
      expect(make().overview().blocked.exam).toBeNull();
      t.judge.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
