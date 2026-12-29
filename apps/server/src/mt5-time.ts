import { existsSync, linkSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TIMEFRAME_MS, bucketStart, isEuDst, isUsDst, resample, type Candle, type Timeframe } from '@zonedee/core';
import { parentNative, type SymbolConfig } from './symbols';

/**
 * แก้เวลาของราคา MT5 ที่เก็บไว้ก่อนหน้านี้ (ผลวัดและเหตุผล: docs/next-steps.md ข้อ 1)
 *
 * ตัวดึงเดิมแปลงเวลา server ด้วย +2 / +3 ตามเวลาฤดูร้อนของอเมริกา แต่ server จริงเปลี่ยนตามยุโรป
 * และคู่เงินก่อน 22 มิ.ย. 2014 ช้ากว่านั้นอีก 1 ชม. ราคาที่เก็บไว้จึงเร็วไป 0–2 ชม.
 *
 * แก้ใน "สำเนา" เสมอ ตรวจผ่านแล้วค่อยสลับไฟล์ (prepareTimeFix → applyTimeFix)
 */
export const TIME_FIX_ID = 'mt5-eu-clock-2026-12';
/** คู่ที่วัดเวลา server แล้ว — คู่อื่นประวัติอาจเปลี่ยนเวลาคนละวัน */
export const FIXABLE = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
/** เดือนที่ต้องตรงอย่างน้อยเท่านี้ถึงจะยอมสลับไฟล์ */
export const MIN_MONTHS_OK = 0.95;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** อาทิตย์ 12:00 UTC — ตลาดปิดอยู่เสมอ จึงใช้เป็นรอยต่อระหว่างสัปดาห์ */
const SUNDAY_NOON = 3 * DAY + 12 * HOUR;
const LEGACY_UNTIL = Date.UTC(2014, 5, 22);
/** ตั้งแต่นี้ไปมาจากตัวดึงที่แก้แล้ว (ช่วงก่อนหน้านี้ถึง มี.ค. 2027 ตัวเก่ากับตัวใหม่ให้ผลเท่ากัน) */
const NEW_EXPORTER_FROM = Date.UTC(2027, 0, 1);

function assertFixable(symbol: string): void {
  if (!FIXABLE.includes(symbol)) {
    throw new Error(`${symbol} ยังไม่เคยวัดเวลา server ต้องตรวจเวลากับข่าว 08:30 นิวยอร์กก่อน แล้วค่อยเพิ่มใน FIXABLE`);
  }
}

/** ราคาที่เก็บไว้เวลา `storedMs` ต้องบวกกี่ชั่วโมงถึงเป็น UTC จริง */
export function shiftHours(symbol: string, storedMs: number): 0 | 1 | 2 {
  assertFixable(symbol);
  if (storedMs >= NEW_EXPORTER_FROM) return 0;
  const used = isUsDst(storedMs) ? 3 : 2;
  const winter = storedMs < LEGACY_UNTIL && symbol !== 'XAUUSD' ? 1 : 2;
  return (used - winter - (isEuDst(storedMs) ? 1 : 0)) as 0 | 1 | 2;
}

type Db = DatabaseSync;

const tableExists = (db: Db, name: string) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

function fixState(db: Db): 'none' | 'started' | 'done' {
  if (!tableExists(db, 'data_fixes')) return 'none';
  const has = (id: string) => db.prepare('SELECT 1 FROM data_fixes WHERE id = ?').get(id) !== undefined;
  return has(TIME_FIX_ID) ? 'done' : has(`${TIME_FIX_ID}:started`) ? 'started' : 'none';
}

function stateOf(path: string): ReturnType<typeof fixState> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return fixState(db);
  } finally {
    db.close();
  }
}

function transaction(db: Db, run: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    run();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const m1Range = (db: Db, symbol: string) =>
  db
    .prepare(
      `SELECT (SELECT MIN(time) FROM candles WHERE symbol = $s AND timeframe = 'M1') AS first,
              (SELECT MAX(time) FROM candles WHERE symbol = $s AND timeframe = 'M1') AS last`,
    )
    .get({ $s: symbol }) as { first: number | null; last: number | null };

/** เลื่อน M1 ทีละสัปดาห์ สัปดาห์ละหนึ่ง transaction คืนจำนวนแท่งที่ขยับ */
function shiftM1(db: Db, symbol: string): number {
  const { first, last } = m1Range(db, symbol);
  if (first === null || last === null) return 0;
  const range = "symbol = ? AND timeframe = 'M1' AND time >= ? AND time < ?";
  const take = db.prepare(`INSERT INTO temp.moving SELECT time, open, high, low, close, volume FROM main.candles WHERE ${range}`);
  const remove = db.prepare(`DELETE FROM main.candles WHERE ${range}`);
  const put = db.prepare(
    "INSERT INTO main.candles (symbol, timeframe, time, open, high, low, close, volume) SELECT ?, 'M1', time + ?, open, high, low, close, volume FROM temp.moving",
  );
  let moved = 0;
  for (let from = Math.floor((first - SUNDAY_NOON) / WEEK) * WEEK + SUNDAY_NOON; from <= last; from += WEEK) {
    const hours = shiftHours(symbol, from);
    if (hours === 0) continue;
    transaction(db, () => {
      db.exec('DELETE FROM temp.moving');
      take.run(symbol, from, from + WEEK);
      const removed = Number(remove.run(symbol, from, from + WEEK).changes);
      // ใส่ทับของเดิมไม่ได้ (ชน = throw แล้ว ROLLBACK) จำนวนแท่งจึงเท่าเดิมเสมอ
      const added = Number(put.run(symbol, hours * HOUR).changes);
      if (added !== removed) throw new Error(`${symbol}: ย้ายแท่งได้ ${added} จาก ${removed}`);
      moved += added;
    });
  }
  return moved;
}

/** สร้าง TF ที่คำนวณจาก M1 ใหม่ทั้งหมด — TF ตั้งแต่ H1 ขึ้นไปรวมจาก H1 ทั้งชุด จึงไม่ขาดที่รอยต่อของช่วงที่อ่าน */
function rebuild(db: Db, cfg: SymbolConfig): void {
  const targets = cfg.timeframes.filter((tf) => parentNative(cfg, tf, TIMEFRAME_MS) === 'M1');
  const remove = db.prepare('DELETE FROM candles WHERE symbol = ? AND timeframe = ?');
  for (const tf of targets) remove.run(cfg.symbol, tf);
  const { first, last } = m1Range(db, cfg.symbol);
  if (first === null || last === null) return;

  const insert = db.prepare('INSERT INTO candles (symbol, timeframe, time, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const save = (tf: Timeframe, list: readonly Candle[]) => {
    for (const c of list) insert.run(cfg.symbol, tf, c.time, c.open, c.high, c.low, c.close, c.volume);
  };
  const read = db.prepare(
    "SELECT time, open, high, low, close, volume FROM candles WHERE symbol = ? AND timeframe = 'M1' AND time >= ? AND time < ? ORDER BY time",
  );
  const step = 8 * WEEK;
  const h1: Candle[] = [];
  for (let from = bucketStart(first, 'W1'); from <= last; from += step) {
    const m1 = read.all(cfg.symbol, from, from + step) as unknown as Candle[];
    for (const tf of targets) if (TIMEFRAME_MS[tf] < TIMEFRAME_MS.H1) save(tf, resample(m1, tf));
    h1.push(...resample(m1, 'H1'));
  }
  for (const tf of targets) {
    if (TIMEFRAME_MS[tf] >= TIMEFRAME_MS.H1) save(tf, resample(h1, tf, tf === 'D1' ? (cfg.d1Cutoff ?? 'utc') : 'utc'));
  }
}

export interface FixOptions {
  symbols: readonly SymbolConfig[];
  log?: (m: string) => void;
}

/** แก้ในไฟล์ที่ส่งมา (ต้องเป็นสำเนา) · แก้ไปแล้ว = คืน already: true · แก้ค้างไว้ = throw */
export function fixTimes(dbPath: string, o: FixOptions): { already: boolean; moved: Record<string, number> } {
  const log = o.log ?? (() => {});
  for (const s of o.symbols) {
    assertFixable(s.symbol);
    if (s.natives.some((n) => n.tf !== 'M1')) throw new Error(`${s.symbol} ไม่ได้ดึงจาก MT5 (M1) จึงแก้ด้วยวิธีนี้ไม่ได้`);
  }
  const db = new DatabaseSync(dbPath);
  try {
    const state = fixState(db);
    if (state === 'done') return { already: true, moved: {} };
    if (state === 'started') throw new Error('ไฟล์นี้แก้ค้างไว้ครึ่งทาง แก้ต่อไม่ได้ ต้องสร้างสำเนาใหม่จากตัวจริง');
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS data_fixes (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TEMP TABLE moving (time INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL);
    `);
    const mark = db.prepare('INSERT INTO data_fixes (id, at) VALUES (?, ?)');
    mark.run(`${TIME_FIX_ID}:started`, Date.now());

    const moved: Record<string, number> = {};
    for (const s of o.symbols) {
      moved[s.symbol] = shiftM1(db, s.symbol);
      log(`  ${s.symbol}: เลื่อนเวลา M1 ${moved[s.symbol]!.toLocaleString()} แท่ง`);
    }
    transaction(db, () => {
      for (const s of o.symbols) {
        rebuild(db, s);
        log(`  ${s.symbol}: สร้าง TF อื่นใหม่จาก M1 แล้ว`);
      }
      db.prepare('DELETE FROM data_fixes WHERE id = ?').run(`${TIME_FIX_ID}:started`);
      mark.run(TIME_FIX_ID, Date.now());
    });
    return { already: false, moved };
  } finally {
    db.close();
  }
}

export interface ClockRow {
  symbol: string;
  month: string;
  /** mismatch = สัปดาห์ที่อเมริกากับยุโรปใช้เวลาไม่ตรงกัน */
  kind: 'same' | 'mismatch';
  /** ข่าวโผล่ช้า (+) หรือเร็ว (−) ไปกี่ชั่วโมง · 0 = เวลาถูก */
  offset: number;
  days: number;
}

/** ไม่ดู −3 ชม. เพราะในสัปดาห์ที่เวลาไม่ตรงกัน ข่าวอังกฤษ 09:30 ลอนดอนตกตรงนั้นพอดี */
const CHECK_OFFSETS = [-2, -1, 0, 1, 2];
/** นับเฉพาะวันที่แท่งเหวี่ยงอย่างน้อยกี่เท่าของแท่งทั่วไปในวันนั้น — วันที่ไม่มีข่าวแรงบอกเวลาไม่ได้ */
const CLEAR_SPIKE = 6;

/**
 * ข่าว 08:30 นิวยอร์ก (พฤหัส/ศุกร์) ทำให้แท่งนาทีนั้นเหวี่ยงแรง — ดูว่าโผล่คลาดกี่ชั่วโมง แยกรายคู่และรายเดือน
 * days = จำนวนวันที่เด้งชัด · เดือนที่ไม่มีเลยไม่อยู่ในผล
 */
export function clockCheck(dbPath: string, symbols: readonly string[]): ClockRow[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const q = db.prepare("SELECT time, high - low AS size FROM candles WHERE symbol = ? AND timeframe = 'M1' AND time >= ? AND time < ?");
    const groups = new Map<string, { days: number; sums: number[] }>();
    for (const symbol of symbols) {
      const { first, last } = m1Range(db, symbol);
      if (first === null || last === null) continue;
      for (let day = Math.floor(first / DAY) * DAY; day <= last; day += DAY) {
        const weekday = new Date(day).getUTCDay();
        if (weekday !== 4 && weekday !== 5) continue;
        const us = isUsDst(day + 12 * HOUR);
        const news = day + (us ? 12.5 : 13.5) * HOUR;
        const bars = q.all(symbol, news - 4 * HOUR, news + 3 * HOUR) as unknown as { time: number; size: number }[];
        const total = bars.reduce((a, b) => a + b.size, 0);
        if (bars.length < 300 || total === 0) continue;
        const size = new Map(bars.map((b) => [b.time, b.size]));
        const spikes = CHECK_OFFSETS.map((h) => ((size.get(news + h * HOUR) ?? 0) * bars.length) / total);
        if (Math.max(...spikes) < CLEAR_SPIKE) continue;
        const key = `${symbol} ${new Date(day).toISOString().slice(0, 7)} ${us === isEuDst(day + 12 * HOUR) ? 'same' : 'mismatch'}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { days: 0, sums: CHECK_OFFSETS.map(() => 0) }));
        g.days++;
        spikes.forEach((v, i) => (g.sums[i]! += v));
      }
    }
    return [...groups]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, g]) => {
        const [symbol, month, kind] = key.split(' ') as [string, string, ClockRow['kind']];
        return { symbol, month, kind, offset: CHECK_OFFSETS[g.sums.indexOf(Math.max(...g.sums))]!, days: g.days };
      });
  } finally {
    db.close();
  }
}

export function clockSummary(rows: readonly ClockRow[]): { kind: ClockRow['kind']; ok: number; months: number }[] {
  return (['same', 'mismatch'] as const).map((kind) => {
    const list = rows.filter((r) => r.kind === kind);
    return { kind, ok: list.filter((r) => r.offset === 0).length, months: list.length };
  });
}

/** คู่ที่เวลายังไม่ผ่าน — ตัดสินแยกรายคู่ เพราะถ้ารวมกัน คู่ที่ผิดคู่เดียวจะถูกคู่อื่นกลบ */
export const clockFailures = (rows: readonly ClockRow[], symbols: readonly string[]): string[] =>
  symbols.filter((symbol) => !clockSummary(rows.filter((r) => r.symbol === symbol)).every((s) => s.months > 0 && s.ok / s.months >= MIN_MONTHS_OK));

export const clockPasses = (rows: readonly ClockRow[], symbols: readonly string[]): boolean =>
  symbols.length > 0 && clockFailures(rows, symbols).length === 0;

/** คู่ที่มี M1 ในไฟล์ (คู่ที่ยังไม่เคยดึงไม่มีอะไรให้ตรวจ) */
export function symbolsWithM1(dbPath: string, symbols: readonly string[]): string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return symbols.filter((s) => m1Range(db, s).first !== null);
  } finally {
    db.close();
  }
}

export interface TimeFixPaths {
  /** ฐานข้อมูลตัวจริง */
  dbPath: string;
  /** สำเนาที่แก้แล้ว รอสลับ */
  copyPath: string;
  /** ที่เก็บตัวเดิมหลังสลับ */
  backupPath: string;
}

const removeDb = (path: string) => {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true });
};

/** สร้างสำเนาใหม่จากตัวจริง แก้ในสำเนา แล้วตรวจ — ตัวจริงเปิดแบบอ่านอย่างเดียว */
export function prepareTimeFix(p: TimeFixPaths, o: FixOptions): { already: boolean; passed: boolean; moved: Record<string, number>; check: ClockRow[] } {
  const log = o.log ?? (() => {});
  const names = o.symbols.map((s) => s.symbol);
  if (!existsSync(p.dbPath)) throw new Error(`ไม่มีฐานข้อมูล ${p.dbPath}`);
  if (stateOf(p.dbPath) === 'done') {
    const check = clockCheck(p.dbPath, names);
    return { already: true, passed: clockPasses(check, symbolsWithM1(p.dbPath, names)), moved: {}, check };
  }
  removeDb(p.copyPath); // สำเนาเดิมอาจค้างครึ่งทางหรือเก่าแล้ว เริ่มใหม่จากตัวจริงเสมอ
  log('คัดลอกฐานข้อมูล…');
  const db = new DatabaseSync(p.dbPath, { readOnly: true });
  try {
    db.prepare('VACUUM INTO ?').run(p.copyPath);
  } finally {
    db.close();
  }
  log('แก้เวลาในสำเนา…');
  const { moved } = fixTimes(p.copyPath, o);
  log('ตรวจเวลากับข่าว 08:30 นิวยอร์ก…');
  const check = clockCheck(p.copyPath, names);
  return { already: false, passed: clockPasses(check, symbolsWithM1(p.copyPath, names)), moved, check };
}

/** ข้อมูลในตัวจริงที่ต่างจากตอนทำสำเนา (ชื่อตารางหรือคู่) — สลับทับจะทำให้ของพวกนี้หาย */
function changedSinceCopy(p: TimeFixPaths, symbols: readonly string[]): string[] {
  const db = new DatabaseSync(p.copyPath, { readOnly: true });
  try {
    db.prepare('ATTACH ? AS live').run(p.dbPath);
    const tables = (schema: string) =>
      (db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`).all() as { name: string }[])
        .map((t) => t.name)
        .filter((n) => n !== 'candles' && n !== 'data_fixes');
    const [mine, live] = [tables('main'), tables('live')];
    const out: string[] = [];
    const differs = (from: string) =>
      [['live', 'main'], ['main', 'live']].some(
        ([a, b]) => db.prepare(`SELECT * FROM ${a}.${from} EXCEPT SELECT * FROM ${b}.${from} LIMIT 1`).get() !== undefined,
      );
    for (const t of new Set([...mine, ...live])) {
      if (!mine.includes(t) || !live.includes(t) || differs(`"${t}"`)) out.push(t);
    }
    const marks = symbols.map((s) => `'${s}'`).join(', ');
    if (differs(`candles WHERE symbol NOT IN (${marks})`)) out.push('ราคาหุ้น');

    const stat = (schema: string, symbol: string) =>
      db.prepare(`SELECT COUNT(*) AS n, MAX(time) AS last FROM ${schema}.candles WHERE symbol = ? AND timeframe = 'M1'`).get(symbol) as {
        n: number;
        last: number | null;
      };
    for (const s of symbols) {
      const [a, b] = [stat('live', s), stat('main', s)];
      const last = a.last === null ? null : a.last + shiftHours(s, a.last) * HOUR;
      if (a.n !== b.n || last !== b.last) out.push(s);
    }
    return out;
  } finally {
    db.close();
  }
}

/** สลับสำเนาที่แก้แล้วขึ้นเป็นตัวจริง — ต้องปิดแอปก่อน · ตัวเดิมเก็บไว้ที่ backupPath */
export function applyTimeFix(p: TimeFixPaths, o: { symbols: readonly SymbolConfig[] }): { already: boolean } {
  const names = o.symbols.map((s) => s.symbol);
  if (stateOf(p.dbPath) === 'done') return { already: true };
  if (existsSync(p.backupPath)) throw new Error(`มีไฟล์สำรอง ${p.backupPath} อยู่แล้ว ย้ายออกก่อน (ไม่เขียนทับให้)`);
  if (!existsSync(p.copyPath)) throw new Error('ยังไม่มีสำเนาที่แก้แล้ว รัน npm run fix-time ก่อน');
  if (stateOf(p.copyPath) !== 'done') throw new Error('สำเนาแก้ไม่ครบ รัน npm run fix-time ใหม่');
  const present = symbolsWithM1(p.copyPath, names);
  const check = clockCheck(p.copyPath, present);
  if (!clockPasses(check, present)) throw new Error(`ผลตรวจเวลาของสำเนาไม่ผ่าน (${clockFailures(check, present).join(', ') || 'ไม่มีข้อมูล'}) จึงไม่สลับให้`);

  // เปลี่ยนโหมดได้เฉพาะเมื่อไม่มีใครเปิดฐานข้อมูลอยู่ (วิธีเดียวกับ restoreBackup) และทำให้ข้อมูลใน -wal รวมเข้าไฟล์หลักก่อนย้าย
  const goAlone = (path: string) => {
    const db = new DatabaseSync(path);
    try {
      return (db.prepare('PRAGMA journal_mode = DELETE').get() as { journal_mode: string }).journal_mode === 'delete';
    } catch {
      return false; // database is locked
    } finally {
      db.close();
    }
  };
  if (!goAlone(p.dbPath) || !goAlone(p.copyPath)) throw new Error('แอปยังเปิดอยู่ ปิดแอป (หน้าต่างที่รัน npm run dev) ก่อนแล้วลองใหม่');

  const changed = changedSinceCopy(p, names);
  if (changed.length) throw new Error(`ข้อมูลเปลี่ยนหลังทำสำเนา (${changed.join(', ')}) รัน npm run fix-time ใหม่แล้วค่อยสลับ`);

  // ตั้งชื่อสำรองให้ไฟล์เดิมก่อน แล้วเปลี่ยนชื่อสำเนาทับในจังหวะเดียว — ไฟดับตรงไหนก็ยังมีฐานข้อมูลครบอยู่ที่ชื่อเดิม
  mkdirSync(dirname(p.backupPath), { recursive: true });
  linkSync(p.dbPath, p.backupPath);
  try {
    renameSync(p.copyPath, p.dbPath);
  } catch (e) {
    rmSync(p.backupPath, { force: true });
    throw new Error(`สลับไฟล์ไม่สำเร็จ ตัวจริงยังเป็นของเดิม: ${(e as Error).message}`);
  }
  return { already: false };
}
