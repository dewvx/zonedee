import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { thaiDay } from '@zonedee/core';
import { DEFAULT_DB_PATH } from './store';

/**
 * สำรองเฉพาะข้อมูลของผู้ใช้ (docs/superpowers/specs/2026-12-28-today-design.md ข้อ 5)
 * ราคา ข่าว และงบดึงใหม่ได้จึงไม่เก็บ · .env มีรหัสลับ ห้ามเก็บ
 *
 *   <dir>/2026-12-28.json.gz   ตาราง + ไฟล์แผนรายสัปดาห์
 *   <dir>/images/              รูปใน journal (เพิ่มอย่างเดียว ไม่ลบ)
 */
export const BACKUP = {
  tables: ['journal', 'learn_answers', 'watchlist', 'user_symbols', 'alert_rules', 'judge_runs', 'judge_answers'] as const,
  keepDays: 14,
  /** เคยมีอย่างน้อยเท่านี้แล้วเหลือ 0 = ผิดปกติ → หยุดลบชุดเก่า */
  suspectRows: 5,
  firstMs: 5_000,
  checkMs: 60 * 60_000,
};
type Table = (typeof BACKUP.tables)[number];
type Row = Record<string, string | number | null>;

interface BackupData {
  version: 1;
  createdAt: number;
  tables: Partial<Record<Table, { sql: string; rows: Row[] }>>;
  /** ชื่อไฟล์ (เทียบกับโฟลเดอร์ weekly) → เนื้อหา */
  weekly: Record<string, string>;
}

export interface BackupPaths {
  dbPath: string;
  dir: string;
  imageDir: string;
  weeklyDir: string;
}

export interface BackupStatus {
  /** ชุดล่าสุดที่ใช้ได้ (UTC ms) */
  last: number | null;
  error: string | null;
  warning: string | null;
}

/** ที่อยู่จริงของข้อมูล — ใช้ร่วมกันทั้งแอปและคำสั่งกู้คืน (เรียกหลังโหลด .env) */
export function backupPaths(env: NodeJS.ProcessEnv = process.env): BackupPaths {
  const data = dirname(DEFAULT_DB_PATH);
  return {
    dbPath: DEFAULT_DB_PATH,
    dir: env.ZONEDEE_BACKUP_DIR ? resolve(env.ZONEDEE_BACKUP_DIR) : join(data, 'backup', 'auto'),
    imageDir: join(data, 'journal'),
    weeklyDir: env.ZONEDEE_WEEKLY_DIR ?? resolve(import.meta.dirname, '../../../weekly'),
  };
}

const DAILY = /^\d{4}-\d{2}-\d{2}$/;
const SUFFIX = '.json.gz';
const WEEKLY_FILE = /^(\d{4}-W\d{2}\/)?[A-Za-z][\w-]*\.(json|md)$/;
const IMAGE = /^[\w-]+\.(png|jpg|webp)$/;

const names = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
/** ชื่อชุดสำรองทั้งหมด ใหม่ → เก่า */
export const listBackups = (dir: string) =>
  names(dir).filter((n) => n.endsWith(SUFFIX)).map((n) => n.slice(0, -SUFFIX.length)).sort().reverse();
const daily = (dir: string) => listBackups(dir).filter((n) => DAILY.test(n));

export function readBackup(dir: string, name: string): BackupData {
  const d = JSON.parse(gunzipSync(readFileSync(join(dir, name + SUFFIX))).toString('utf8')) as BackupData;
  if (d.version !== 1 || typeof d.tables !== 'object' || typeof d.weekly !== 'object') throw new Error(`ไฟล์สำรอง ${name} ไม่ใช่รูปแบบที่รู้จัก`);
  return d;
}

function readWeekly(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of names(root)) {
    const path = join(root, n);
    const files = statSync(path).isDirectory() ? names(path).map((f) => `${n}/${f}`) : [n];
    for (const f of files) if (WEEKLY_FILE.test(f)) out[f] = readFileSync(join(root, f), 'utf8');
  }
  return out;
}

/** อ่านทุกตารางในจังหวะเดียวกัน โดยไม่เขียนอะไรลงฐานข้อมูล */
function readTables(dbPath: string): BackupData['tables'] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('BEGIN');
    const out: BackupData['tables'] = {};
    for (const t of BACKUP.tables) {
      const made = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) as { sql: string } | undefined;
      if (made) out[t] = { sql: made.sql, rows: (db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all() as unknown as Row[]).map((r) => ({ ...r })) };
    }
    db.exec('COMMIT');
    return out;
  } finally {
    db.close();
  }
}

/** เขียนชุดสำรอง 1 ชุด: เขียนไฟล์ชั่วคราว อ่านกลับมาเทียบ แล้วค่อยเปลี่ยนชื่อ */
function writeBackup(p: BackupPaths, name: string, at: number): BackupData {
  const images = join(p.dir, 'images');
  mkdirSync(images, { recursive: true });
  const data: BackupData = { version: 1, createdAt: at, tables: readTables(p.dbPath), weekly: readWeekly(p.weeklyDir) };

  for (const n of names(p.imageDir)) {
    if (!IMAGE.test(n)) continue;
    const [from, to] = [join(p.imageDir, n), join(images, n)];
    const size = statSync(from).size;
    if (existsSync(to) && statSync(to).size === size) continue;
    copyFileSync(from, `${to}.tmp`);
    renameSync(`${to}.tmp`, to);
    if (statSync(to).size !== size) throw new Error(`คัดลอกรูป ${n} ไม่ครบ`);
  }

  const text = JSON.stringify(data);
  const file = join(p.dir, name + SUFFIX);
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, gzipSync(text));
    if (gunzipSync(readFileSync(tmp)).toString('utf8') !== text) throw new Error('อ่านไฟล์สำรองกลับมาแล้วไม่ตรงกับข้อมูลจริง');
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return data;
}

/** ตารางที่เคยมีข้อมูลแต่ตอนนี้ว่าง */
function vanished(dir: string, now: BackupData, others: readonly string[]): string[] {
  const empty = BACKUP.tables.filter((t) => !now.tables[t]?.rows.length);
  if (empty.length === 0) return [];
  const found = new Set<string>();
  for (const n of others) {
    try {
      const old = readBackup(dir, n);
      for (const t of empty) if ((old.tables[t]?.rows.length ?? 0) >= BACKUP.suspectRows) found.add(t);
    } catch {
      /* ชุดเก่าที่อ่านไม่ได้ ไม่ทำให้ชุดใหม่ล้ม */
    }
  }
  return [...found];
}

/** เก็บ keepDays วันล่าสุด + วันแรกที่มีของแต่ละเดือน (ชุดที่ชื่อไม่ใช่วันที่ไม่ถูกลบ) */
export function expired(days: readonly string[], keepDays = BACKUP.keepDays): string[] {
  const sorted = [...days].sort();
  const firsts = new Set(sorted.filter((d, i) => i === 0 || sorted[i - 1]!.slice(0, 7) !== d.slice(0, 7)));
  return sorted.slice(0, Math.max(0, sorted.length - keepDays)).filter((d) => !firsts.has(d));
}

export function createBackup(paths: BackupPaths, opts: { now?: () => number; log?: (s: string) => void } = {}) {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => {});
  let error: string | null = null;
  let warning: string | null = null;
  let timers: NodeJS.Timeout[] = [];

  return {
    /** สำรองของวันนี้ถ้ายังไม่มี — ไม่ throw ปัญหาอยู่ใน status() */
    run(): boolean {
      const day = thaiDay(now());
      try {
        if (daily(paths.dir).includes(day)) return false;
        const data = writeBackup(paths, day, now());
        const gone = vanished(paths.dir, data, daily(paths.dir).filter((d) => d !== day));
        warning = gone.length ? `ข้อมูล ${gone.join(', ')} ว่างลงผิดปกติ จึงหยุดลบชุดสำรองเก่าไว้ก่อน` : null;
        if (!gone.length) for (const d of expired(daily(paths.dir))) rmSync(join(paths.dir, d + SUFFIX));
        error = null;
        log(`[backup] สำรองข้อมูลแล้ว: ${join(paths.dir, day + SUFFIX)}${warning ? ` · ${warning}` : ''}`);
        return true;
      } catch (e) {
        error = (e as Error).message;
        log(`[backup] สำรองข้อมูลไม่สำเร็จ: ${error}`);
        return false;
      }
    },
    status(): BackupStatus {
      let last: number | null = null;
      try {
        const d = daily(paths.dir)[0];
        last = d ? statSync(join(paths.dir, d + SUFFIX)).mtimeMs : null;
      } catch {
        /* โฟลเดอร์หายระหว่างอ่าน — บอกว่ายังไม่มี */
      }
      return { last, error, warning };
    },
    start() {
      timers = [setTimeout(() => this.run(), BACKUP.firstMs), setInterval(() => this.run(), BACKUP.checkMs)];
      for (const t of timers) t.unref();
    },
    stop() {
      for (const t of timers) clearTimeout(t);
    },
  };
}
export type BackupService = ReturnType<typeof createBackup>;

export interface RestoreResult {
  /** ชุดที่เก็บของเดิมไว้ก่อนกู้คืน (null = ยังไม่มีฐานข้อมูลเดิม) */
  saved: string | null;
  rows: Partial<Record<Table, { before: number; after: number }>>;
  images: number;
  weekly: number;
}

/**
 * กู้คืนข้อมูลของผู้ใช้จากชุดสำรอง — ต้องปิดแอปก่อน
 * เก็บของปัจจุบันเป็นชุด before-restore-... ก่อนเสมอ · ราคาไม่ถูกแตะ · ไฟล์แผนที่มีอยู่แล้วไม่เขียนทับ
 */
export function restoreBackup(p: BackupPaths, name: string, now = Date.now()): RestoreResult {
  if (!listBackups(p.dir).includes(name)) throw new Error(`ไม่มีชุดสำรองชื่อ ${name}`);
  const data = readBackup(p.dir, name);
  const existed = existsSync(p.dbPath);
  mkdirSync(dirname(p.dbPath), { recursive: true });
  const db = new DatabaseSync(p.dbPath);
  try {
    // เปลี่ยนโหมดได้เฉพาะเมื่อไม่มีใครเปิดฐานข้อมูลอยู่ จึงใช้เช็กว่าปิดแอปแล้ว
    let alone = false;
    try {
      alone = (db.prepare('PRAGMA journal_mode = DELETE').get() as { journal_mode: string }).journal_mode === 'delete';
    } catch {
      /* database is locked */
    }
    if (!alone) throw new Error('แอปยังเปิดอยู่ ปิดแอป (หน้าต่างที่รัน npm run dev) ก่อนแล้วลองใหม่');

    const saved = existed ? `before-restore-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}` : null;
    if (saved) writeBackup(p, saved, now);

    const rows: RestoreResult['rows'] = {};
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of BACKUP.tables) {
        const src = data.tables[t];
        if (!src) continue; // ชุดเก่าที่ยังไม่มีตารางนี้ → ไม่แตะของปัจจุบัน
        db.exec(src.sql.replace(/^CREATE TABLE (IF NOT EXISTS )?/i, 'CREATE TABLE IF NOT EXISTS '));
        const count = () => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
        const before = count();
        const columns = new Set((db.prepare(`PRAGMA table_info(${t})`).all() as unknown as { name: string }[]).map((c) => c.name));
        db.exec(`DELETE FROM ${t}`);
        for (const r of src.rows) {
          const keys = Object.keys(r).filter((k) => columns.has(k));
          db.prepare(`INSERT INTO ${t} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => r[k]!));
        }
        const after = count();
        if (after !== src.rows.length) throw new Error(`กู้คืน ${t} ได้ ${after} จาก ${src.rows.length} แถว`);
        rows[t] = { before, after };
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    let [images, weekly] = [0, 0];
    const pool = join(p.dir, 'images');
    for (const n of names(pool)) {
      if (!IMAGE.test(n) || existsSync(join(p.imageDir, n))) continue;
      mkdirSync(p.imageDir, { recursive: true });
      copyFileSync(join(pool, n), join(p.imageDir, n));
      images++;
    }
    for (const [f, text] of Object.entries(data.weekly)) {
      const path = join(p.weeklyDir, f);
      if (!WEEKLY_FILE.test(f) || existsSync(path)) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      weekly++;
    }
    return { saved, rows, images, weekly };
  } finally {
    try {
      db.exec('PRAGMA journal_mode = WAL');
    } catch {
      /* แอปเปิดอยู่ — โหมดเดิมไม่ได้เปลี่ยน */
    }
    db.close();
  }
}
