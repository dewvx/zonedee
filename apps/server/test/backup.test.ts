import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKUP, backupPaths, createBackup, expired, listBackups, readBackup, restoreBackup, type BackupPaths } from '../src/backup';
import { JournalStore } from '../src/journal';
import { createLearnService } from '../src/learn';
import { CandleStore } from '../src/store';
import { UserSymbolStore } from '../src/user-symbols';
import { WatchlistStore } from '../src/watchlist';

const DAY = 86_400_000;
/** 28 ธ.ค. 2026 09:00 เวลาไทย */
const NOW = Date.UTC(2026, 11, 28, 2);
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
let root: string;
let p: BackupPaths;
let now: number;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zonedee-backup-'));
  p = { dbPath: join(root, 'db.sqlite'), dir: join(root, 'auto'), imageDir: join(root, 'journal'), weeklyDir: join(root, 'weekly') };
  now = NOW;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** เติมข้อมูลครบทุกชนิด แล้วปิดทุกตัว (เหมือนปิดแอป) */
function fill(lessons = 6) {
  const store = new CandleStore(p.dbPath);
  store.upsert('XAUUSD', 'H1', [{ time: NOW, open: 1, high: 2, low: 0.5, close: 1.5, volume: 9 }]);
  const learn = createLearnService({ store, dbPath: p.dbPath, symbols: () => [], now: () => now });
  for (let i = 0; i < lessons; i++) learn.record({ lesson: 'candle', correct: i % 3 === 0 ? null : i % 3 === 1, detail: 'แท่งเขียว "x"' });
  const journal = new JournalStore(p.dbPath, p.imageDir);
  const real = journal.create({ symbol: 'XAUUSD', setup: "ก้นยก\n'; DROP TABLE journal;--" });
  journal.addImage(real.id, PNG);
  journal.createPractice({ symbol: 'NVDA', status: 'closed' }, { roundId: 'a', market: 'stock', decision: 'long', reasons: ['trend'], r: 1.234567890123, costR: 0.1, coinR: 0.2, exitReason: 'tp', facts: null });
  const users = new UserSymbolStore(p.dbPath);
  users.add('SOFI', 'SoFi');
  const watch = new WatchlistStore(p.dbPath);
  mkdirSync(join(p.weeklyDir, '2026-W53'), { recursive: true });
  writeFileSync(join(p.weeklyDir, '2026-W53', 'plan.json'), '{"แผน":1}');
  writeFileSync(join(p.weeklyDir, 'settings.json'), '{"auto":true}');
  for (const s of [store, learn, journal, users, watch]) s.close();
}
const dump = () => {
  const db = new DatabaseSync(p.dbPath, { readOnly: true });
  const out = Object.fromEntries([...BACKUP.tables, 'candles'].map((t) => {
    try {
      return [t, db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => ({ ...r }))];
    } catch {
      return [t, null];
    }
  }));
  db.close();
  return out as Record<string, Record<string, unknown>[] | null>;
};
const backup = () => createBackup(p, { now: () => now });

describe('สำรอง', () => {
  it('เก็บข้อมูลของผู้ใช้ครบ ไม่เก็บราคาและไฟล์อื่น ไม่เปลี่ยนฐานข้อมูล', () => {
    fill();
    writeFileSync(join(root, '.env'), 'SECRET_TOKEN=1');
    writeFileSync(join(p.weeklyDir, '.env'), 'SECRET_TOKEN=1');
    const before = dump();
    const b = backup();
    expect(b.run()).toBe(true);
    expect(listBackups(p.dir)).toEqual(['2026-12-28']);
    const d = readBackup(p.dir, '2026-12-28');
    for (const t of ['journal', 'learn_answers', 'user_symbols', 'watchlist'] as const) expect(d.tables[t]!.rows).toEqual(before[t]);
    expect(Object.keys(d.tables)).not.toContain('candles');
    expect(Object.keys(d.weekly).sort()).toEqual(['2026-W53/plan.json', 'settings.json']);
    expect(gunzipSync(readFileSync(join(p.dir, '2026-12-28.json.gz'))).toString()).not.toContain('SECRET_TOKEN');
    expect(readdirSync(join(p.dir, 'images'))).toHaveLength(1);
    expect(dump()).toEqual(before);
    expect(b.status()).toMatchObject({ error: null, warning: null });
    expect(b.status().last).not.toBeNull();
  });
  it('วันละชุดตามเวลาไทย', () => {
    fill();
    const b = backup();
    expect([b.run(), b.run()]).toEqual([true, false]);
    now = Date.UTC(2026, 11, 28, 17); // เที่ยงคืนไทย
    expect(b.run()).toBe(true);
    expect(listBackups(p.dir)).toEqual(['2026-12-29', '2026-12-28']);
  });
  it('เก็บ 14 วันล่าสุด และวันแรกของแต่ละเดือน · ชุดก่อนกู้คืนไม่ถูกลบ', () => {
    const days = Array.from({ length: 50 }, (_, i) => new Date(Date.UTC(2026, 10, 10) + i * DAY).toISOString().slice(0, 10));
    const gone = expired(days);
    const kept = days.filter((d) => !gone.includes(d));
    expect(kept).toEqual(['2026-11-10', '2026-12-01', ...days.slice(-14)]);
    expect(expired(days.slice(0, 14))).toEqual([]);

    fill();
    const b = backup();
    for (let i = 0; i < 20; i++) {
      if (i === 1) writeFileSync(join(p.dir, 'before-restore-2026-12-28-02-00-00.json.gz'), 'x');
      now = NOW + i * DAY;
      b.run();
    }
    // 28 ธ.ค. = วันแรกที่มีของเดือน · 1 ม.ค. = วันแรกของเดือน
    expect(listBackups(p.dir)).toHaveLength(14 + 2 + 1);
    expect(listBackups(p.dir)).toEqual(expect.arrayContaining(['2026-12-28', '2027-01-01', '2027-01-16', 'before-restore-2026-12-28-02-00-00']));
  });
  it('ข้อมูลว่างลงผิดปกติ → เตือน และหยุดลบชุดเก่า จนกว่าจะมีข้อมูลอีก', () => {
    fill();
    const b = backup();
    b.run();
    const db = new DatabaseSync(p.dbPath);
    db.exec('DELETE FROM learn_answers');
    db.close();
    for (let i = 1; i < 25; i++) {
      now = NOW + i * DAY;
      b.run();
    }
    expect(b.status().warning).toContain('learn_answers');
    expect(listBackups(p.dir)).toHaveLength(25);
  });
  it('เขียนไม่ได้: ไม่ throw บอกสาเหตุ ของเก่าอยู่ครบ แล้วลองใหม่ได้', () => {
    fill();
    const b = backup();
    b.run();
    now += DAY;
    mkdirSync(join(p.dir, '2026-12-29.json.gz.tmp')); // เขียนไฟล์ชั่วคราวไม่ได้
    expect(b.run()).toBe(false);
    expect(b.status().error).toBeTruthy();
    expect(listBackups(p.dir)).toEqual(['2026-12-28']);
    rmSync(join(p.dir, '2026-12-29.json.gz.tmp'), { recursive: true, force: true });
    expect(b.run()).toBe(true);
    expect(b.status().error).toBeNull();
  });
  it('ตั้งโฟลเดอร์เองได้', () => {
    expect(backupPaths({ ZONEDEE_BACKUP_DIR: root }).dir).toBe(root);
    expect(backupPaths({}).dir).toMatch(/data[\\/]backup[\\/]auto$/);
  });
});

describe('กู้คืน', () => {
  it('ได้ข้อมูล รูป และแผนกลับมาทุกแถว ราคาไม่เปลี่ยน และย้อนกลับได้', () => {
    fill();
    const good = dump();
    backup().run();

    const journal = new JournalStore(p.dbPath, p.imageDir);
    const real = journal.list().find((e) => e.images.length)!;
    journal.delete(real.id); // ลบรูปด้วย
    journal.create({ symbol: 'EURUSD' });
    journal.close();
    rmSync(p.weeklyDir, { recursive: true });
    const broken = dump();
    expect(readdirSync(p.imageDir)).toEqual([]);

    const r = restoreBackup(p, '2026-12-28', NOW + DAY);
    expect(dump()).toEqual(good);
    expect(r).toMatchObject({ images: 1, weekly: 2, rows: { journal: { before: 2, after: 2 }, learn_answers: { before: 6, after: 6 } } });
    expect(readdirSync(p.imageDir)).toHaveLength(1);
    expect(readFileSync(join(p.weeklyDir, '2026-W53', 'plan.json'), 'utf8')).toBe('{"แผน":1}');

    restoreBackup(p, r.saved!, NOW + 2 * DAY);
    expect(dump()).toEqual(broken);
    // แอปเปิดต่อได้ และรายการใหม่ไม่ชนเลขเดิม
    const again = new JournalStore(p.dbPath, p.imageDir);
    expect(again.create({ symbol: 'XAUUSD' }).id).toBeGreaterThan(3);
    again.close();
  });
  it('แอปเปิดอยู่ → ไม่ทำอะไรเลย', () => {
    fill();
    backup().run();
    const open = new JournalStore(p.dbPath, p.imageDir);
    const before = dump();
    expect(() => restoreBackup(p, '2026-12-28')).toThrow('ปิดแอป');
    expect(dump()).toEqual(before);
    expect(listBackups(p.dir)).toEqual(['2026-12-28']);
    open.create({ symbol: 'XAUUSD' }); // แอปยังเขียนต่อได้
    open.close();
  });
  it('ฐานข้อมูลหายทั้งไฟล์ → สร้างใหม่จากชุดสำรอง', () => {
    fill();
    const good = dump();
    backup().run();
    for (const s of ['', '-wal', '-shm']) rmSync(p.dbPath + s, { force: true });
    expect(restoreBackup(p, '2026-12-28').saved).toBeNull();
    const { candles, alert_rules: _a, ...rest } = dump();
    const { candles: _c, alert_rules: _b, ...want } = good;
    expect(rest).toEqual(want);
    expect(candles).toBeNull();
  });
  it('แผนที่ออกแล้วไม่ถูกเขียนทับ · ชุดที่ไม่มีหรือเสีย → บอก และไม่แตะของเดิม', () => {
    fill();
    backup().run();
    writeFileSync(join(p.weeklyDir, '2026-W53', 'plan.json'), 'ของปัจจุบัน');
    restoreBackup(p, '2026-12-28');
    expect(readFileSync(join(p.weeklyDir, '2026-W53', 'plan.json'), 'utf8')).toBe('ของปัจจุบัน');
    const before = dump();
    writeFileSync(join(p.dir, '2026-12-30.json.gz'), 'พัง');
    expect(() => restoreBackup(p, '2026-12-30')).toThrow();
    expect(() => restoreBackup(p, '../x')).toThrow('ไม่มีชุดสำรอง');
    expect(dump()).toEqual(before);
    expect(existsSync(p.dbPath)).toBe(true);
  });
});
