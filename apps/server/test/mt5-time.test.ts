import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resample, type Candle, type Timeframe } from '@zonedee/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingest } from '../src/ingest';
import { JournalStore } from '../src/journal';
import { createLearnService } from '../src/learn';
import { applyTimeFix, clockCheck, clockPasses, fixTimes, prepareTimeFix, shiftHours, type TimeFixPaths } from '../src/mt5-time';
import { CandleStore } from '../src/store';
import { findSymbol, type SymbolConfig } from '../src/symbols';
import { WatchlistStore } from '../src/watchlist';

const H = 3_600_000;
const M = 60_000;
const NAMES = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const SYMBOLS = NAMES.map((s) => findSymbol(s)!);

/** วันที่มีข่าว 08:30 นิวยอร์ก (เวลา UTC จริง) กับจำนวนชั่วโมงที่ของเก่าเก็บเร็วไป [คู่เงิน, ทอง] — null = ยังไม่มีข้อมูล */
const DAYS: [news: string, fx: number, gold: number | null][] = [
  ['2012-01-06T13:30Z', 1, null],
  ['2012-03-15T12:30Z', 2, null],
  ['2012-07-05T12:30Z', 1, null],
  ['2014-06-19T12:30Z', 1, 0],
  ['2014-06-26T12:30Z', 0, 0],
  ['2025-03-13T12:30Z', 1, 1],
  ['2025-07-03T12:30Z', 0, 0],
  ['2025-10-30T12:30Z', 1, 1],
];

let root: string;
let p: TimeFixPaths;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zonedee-time-'));
  p = { dbPath: join(root, 'db.sqlite'), copyPath: join(root, 'fixed.sqlite'), backupPath: join(root, 'backup', 'before.sqlite') };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** แท่ง M1 เวลาจริง: 7 ชม. ก่อนข่าวถึง 6 ชม. หลังข่าว + เปิดตลาดคืนอาทิตย์และก่อนปิดวันศุกร์ของสัปดาห์นั้น */
function trueBars(news: number, seed: number): Candle[] {
  const sunday = news - ((new Date(news).getUTCDay() * 24 * H) + (news % (24 * H)));
  const times: number[] = [];
  for (let t = sunday + 22 * H; t < sunday + 22 * H + 20 * M; t += M) times.push(t);
  for (let t = news - 7 * H; t < news + 6 * H; t += M) times.push(t);
  const friday = sunday + 5 * 24 * H + 19 * H;
  for (let t = Math.max(friday, times.at(-1)! + M); t < friday + 30 * M; t += M) times.push(t);
  return times.map((time, i) => {
    const open = 100 + seed + (i % 17) * 0.1;
    const r = time === news ? 5 : 0.2;
    return { time, open, high: open + r, low: open - r, close: open + 0.05, volume: 1 + (i % 5) };
  });
}

/** [เวลาจริงทั้งหมด] ของแต่ละคู่ และเขียนลงฐานข้อมูลด้วยเวลาที่ผิดแบบเดิม */
function fill(): Map<string, Candle[]> {
  const store = new CandleStore(p.dbPath);
  const truth = new Map<string, Candle[]>();
  NAMES.forEach((symbol, k) => {
    const all: Candle[] = [];
    for (const [iso, fx, gold] of DAYS) {
      const early = symbol === 'XAUUSD' ? gold : fx;
      if (early === null) continue;
      const bars = trueBars(Date.parse(iso), k);
      all.push(...bars);
      ingest(store, findSymbol(symbol)!, 'M1', bars.map((c) => ({ ...c, time: c.time - early * H })));
    }
    truth.set(symbol, all);
  });
  ingest(store, findSymbol('NVDA')!, 'D1', trueBars(Date.parse('2012-07-05T12:30Z'), 9).slice(0, 5));
  const learn = createLearnService({ store, dbPath: p.dbPath, symbols: () => [] });
  learn.record({ lesson: 'candle', correct: true, detail: 'ทดสอบ' });
  const journal = new JournalStore(p.dbPath, join(root, 'journal'));
  journal.create({ symbol: 'EURUSD', setup: 'ก้นยก' });
  const watch = new WatchlistStore(p.dbPath);
  for (const s of [learn, journal, watch, store]) s.close();
  return truth;
}

const rows = (path: string, sql: string): unknown[] => {
  const db = new DatabaseSync(path, { readOnly: true });
  const out = db.prepare(sql).all().map((r) => ({ ...r }));
  db.close();
  return out;
};
const candles = (path: string, symbol: string, tf: Timeframe) =>
  rows(path, `SELECT time, open, high, low, close, volume FROM candles WHERE symbol = '${symbol}' AND timeframe = '${tf}' ORDER BY time`);
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

describe('shiftHours', () => {
  it.each([
    ['EURUSD', '2012-07-05T11:30Z', 1],
    ['EURUSD', '2012-03-15T10:30Z', 2],
    ['EURUSD', '2012-01-06T12:30Z', 1],
    ['EURUSD', '2014-06-17T11:30Z', 1],
    ['XAUUSD', '2014-06-17T12:30Z', 0],
    ['EURUSD', '2014-06-25T12:30Z', 0],
    ['EURUSD', '2025-03-12T11:30Z', 1],
    ['XAUUSD', '2025-10-29T11:30Z', 1],
    ['EURUSD', '2025-07-02T12:30Z', 0],
  ])('%s ที่เก็บไว้ %s → +%i ชม.', (symbol, stored, want) => {
    expect(shiftHours(symbol, Date.parse(stored))).toBe(want);
  });

  it('แท่งตั้งแต่ปี 2027 มาจากตัวดึงที่แก้แล้ว → ไม่เลื่อน แม้เป็นสัปดาห์ที่เวลาไม่ตรงกัน', () => {
    expect(shiftHours('EURUSD', Date.parse('2027-03-17T12:30Z'))).toBe(0);
  });

  it('คู่นอกรายการ → throw พร้อมบอกให้ตรวจเวลาก่อน', () => {
    expect(() => shiftHours('AUDUSD', Date.parse('2025-07-02T12:30Z'))).toThrow(/AUDUSD.*ตรวจเวลา/);
  });
});

describe('fixTimes', () => {
  it('M1 กลับมาเป็นเวลาจริง ราคาเท่าเดิม และทุก TF ตรงกับ resample จาก M1 ใหม่', () => {
    const truth = fill();
    const res = fixTimes(p.dbPath, { symbols: SYMBOLS });
    expect(res.already).toBe(false);
    for (const s of SYMBOLS) {
      const m1 = truth.get(s.symbol)!;
      expect(candles(p.dbPath, s.symbol, 'M1')).toEqual(m1);
      for (const tf of s.timeframes.filter((t) => t !== 'M1')) expect(candles(p.dbPath, s.symbol, tf)).toEqual(resample(m1, tf));
    }
    const perDay = trueBars(Date.parse(DAYS[0]![0]), 0).length;
    expect(res.moved.EURUSD).toBeGreaterThan(perDay * 5);
    expect(res.moved.XAUUSD).toBeLessThan(perDay * 3);
  });

  it('D1 แบบ NY Close ก็ตรงกับ resample ทั้งชุด (แท่งคร่อมเที่ยงคืนวันจันทร์)', () => {
    const truth = fill();
    const symbols: SymbolConfig[] = SYMBOLS.map((s) => ({ ...s, d1Cutoff: 'ny-close' }));
    fixTimes(p.dbPath, { symbols });
    expect(candles(p.dbPath, 'EURUSD', 'D1')).toEqual(resample(truth.get('EURUSD')!, 'D1', 'ny-close'));
  });

  it('รันซ้ำ → already และเวลาไม่ขยับ', () => {
    const truth = fill();
    fixTimes(p.dbPath, { symbols: SYMBOLS });
    expect(fixTimes(p.dbPath, { symbols: SYMBOLS })).toEqual({ already: true, moved: {} });
    expect(candles(p.dbPath, 'EURUSD', 'M1')).toEqual(truth.get('EURUSD'));
  });

  it('ไฟล์ที่แก้ค้างไว้ครึ่งทาง → ไม่ยอมแก้ต่อ (กันเลื่อนสองรอบ)', () => {
    fill();
    const stop = () => {
      throw new Error('ไฟดับ');
    };
    expect(() => fixTimes(p.dbPath, { symbols: SYMBOLS, log: stop })).toThrow('ไฟดับ');
    expect(() => fixTimes(p.dbPath, { symbols: SYMBOLS })).toThrow(/ค้าง/);
  });

  it('หุ้น journal watchlist และ learn_answers ไม่เปลี่ยน', () => {
    fill();
    const read = () => ['journal', 'watchlist', 'learn_answers', "candles WHERE symbol = 'NVDA'"].map((t) => rows(p.dbPath, `SELECT * FROM ${t}`));
    const before = read();
    fixTimes(p.dbPath, { symbols: SYMBOLS });
    expect(read()).toEqual(before);
    expect(before[0]).toHaveLength(1);
    expect(before[3]).not.toHaveLength(0);
  });

  it('คู่นอกรายการ → throw ก่อนแตะข้อมูล', () => {
    fill();
    const before = candles(p.dbPath, 'EURUSD', 'M1');
    expect(() => fixTimes(p.dbPath, { symbols: [...SYMBOLS, { ...SYMBOLS[1]!, symbol: 'AUDUSD' }] })).toThrow(/AUDUSD.*ตรวจเวลา/);
    expect(candles(p.dbPath, 'EURUSD', 'M1')).toEqual(before);
  });
});

describe('clockCheck', () => {
  it('ก่อนแก้เห็นว่าคลาดกี่ชั่วโมง หลังแก้เป็น 0 ทุกเดือน', () => {
    fill();
    const pick = () => clockCheck(p.dbPath, ['EURUSD']).map((r) => [r.month, r.kind, r.offset]);
    expect(pick()).toEqual([
      ['2012-01', 'same', -1],
      ['2012-03', 'mismatch', -2],
      ['2012-07', 'same', -1],
      ['2014-06', 'same', expect.any(Number)],
      ['2025-03', 'mismatch', -1],
      ['2025-07', 'same', 0],
      ['2025-10', 'mismatch', -1],
    ]);
    expect(clockPasses(clockCheck(p.dbPath, NAMES), NAMES)).toBe(false);
    fixTimes(p.dbPath, { symbols: SYMBOLS });
    expect(pick().every((r) => r[2] === 0)).toBe(true);
    expect(clockPasses(clockCheck(p.dbPath, NAMES), NAMES)).toBe(true);
    expect(clockPasses(clockCheck(p.dbPath, ['EURUSD']), NAMES)).toBe(false); // คู่ที่ไม่มีผลตรวจ = ไม่ผ่าน
  });

  it('นับเฉพาะวันที่ราคาเด้งชัด: วันที่มีแต่ข่าวอังกฤษ 09:30 ลอนดอน (3 ชม. ก่อน) หรือเด้งเบาๆ ไม่ถูกนับ', () => {
    const store = new CandleStore(p.dbPath);
    const put = (iso: string, spikes: [hours: number, size: number][]) => {
      const news = Date.parse(iso);
      const bars = trueBars(news, 1).map((c) => {
        const size = spikes.find(([h]) => c.time === news + h * H)?.[1] ?? 0.2;
        return { ...c, high: c.open + size, low: c.open - size };
      });
      ingest(store, findSymbol('EURUSD')!, 'M1', bars);
    };
    put('2025-03-13T12:30Z', [[-3, 5]]);
    put('2025-03-20T12:30Z', [[1, 0.6]]);
    put('2025-03-27T12:30Z', [[0, 5], [-3, 8]]);
    store.close();
    expect(clockCheck(p.dbPath, ['EURUSD'])).toEqual([{ symbol: 'EURUSD', month: '2025-03', kind: 'mismatch', offset: 0, days: 1 }]);
  });

  it('ไม่มีข้อมูลให้ตรวจ = ไม่ผ่าน', () => {
    expect(clockPasses([], ['EURUSD'])).toBe(false);
  });
});

describe('prepareTimeFix / applyTimeFix', () => {
  const prepare = () => prepareTimeFix(p, { symbols: SYMBOLS });
  const apply = () => applyTimeFix(p, { symbols: SYMBOLS });

  it('เตรียมสำเนา: ตัวจริงเหมือนเดิมทุกไบต์ แล้วสลับ: ตัวจริงใหม่ถูก ของเดิมอยู่ในไฟล์สำรอง', () => {
    const truth = fill();
    const before = hash(p.dbPath);
    expect(prepare()).toMatchObject({ already: false, passed: true });
    expect(hash(p.dbPath)).toBe(before);
    expect(apply()).toEqual({ already: false });
    expect(candles(p.dbPath, 'EURUSD', 'M1')).toEqual(truth.get('EURUSD'));
    expect(hash(p.backupPath)).not.toBe(hash(p.dbPath));
    expect(candles(p.backupPath, 'EURUSD', 'M1')).not.toEqual(truth.get('EURUSD'));
    expect(existsSync(p.copyPath)).toBe(false);
    // ตัวจริงแก้แล้ว รันซ้ำทั้งสองคำสั่งต้องไม่ทำอะไร
    expect(prepare()).toMatchObject({ already: true });
    expect(apply()).toEqual({ already: true });
  });

  it('หยุดกลางทาง → ตัวจริงเหมือนเดิมทุกไบต์ สลับไม่ได้ และเริ่มใหม่จากตัวจริงได้', () => {
    const truth = fill();
    const before = hash(p.dbPath);
    expect(() =>
      prepareTimeFix(p, {
        symbols: SYMBOLS,
        log: (m) => {
          if (m.includes('EURUSD')) throw new Error('ไฟดับ');
        },
      }),
    ).toThrow('ไฟดับ');
    expect(hash(p.dbPath)).toBe(before);
    expect(apply).toThrow(/ไม่ครบ/);
    expect(existsSync(p.backupPath)).toBe(false);
    prepare();
    apply();
    expect(candles(p.dbPath, 'EURUSD', 'M1')).toEqual(truth.get('EURUSD'));
  });

  /** สลับต้องถูกปฏิเสธ และไม่มีไฟล์ไหนเปลี่ยน */
  function refuses(why: RegExp) {
    const before = [candles(p.dbPath, 'EURUSD', 'M1'), rows(p.dbPath, 'SELECT * FROM journal'), existsSync(p.backupPath) && hash(p.backupPath)];
    expect(apply).toThrow(why);
    expect([candles(p.dbPath, 'EURUSD', 'M1'), rows(p.dbPath, 'SELECT * FROM journal'), existsSync(p.backupPath) && hash(p.backupPath)]).toEqual(before);
    expect(existsSync(p.copyPath)).toBe(true);
  }

  it('แอปเปิดอยู่ → ปฏิเสธและไม่แตะอะไร', () => {
    fill();
    prepare();
    const app = new CandleStore(p.dbPath);
    try {
      refuses(/ปิดแอป/);
    } finally {
      app.close();
    }
  });

  it('มีไฟล์สำรองชื่อเดิม → ปฏิเสธ ไม่เขียนทับ', () => {
    fill();
    prepare();
    mkdirSync(join(root, 'backup'));
    writeFileSync(p.backupPath, 'ของเดิม');
    refuses(/มีไฟล์สำรอง/);
    expect(readFileSync(p.backupPath, 'utf8')).toBe('ของเดิม');
  });

  it('ยังไม่ได้เตรียมสำเนา → บอกคำสั่งที่ต้องรันก่อน', () => {
    fill();
    expect(apply).toThrow(/npm run fix-time/);
  });

  it('ดึงราคาเพิ่มหลังเตรียมสำเนา → ปฏิเสธ', () => {
    fill();
    prepare();
    const store = new CandleStore(p.dbPath);
    ingest(store, SYMBOLS[1]!, 'M1', trueBars(Date.parse('2026-12-24T13:30Z'), 1));
    store.close();
    refuses(/เปลี่ยน.*EURUSD/);
  });

  it('จดบันทึกเพิ่มหลังเตรียมสำเนา → ปฏิเสธ ไม้ที่จดไม่หาย', () => {
    fill();
    prepare();
    const journal = new JournalStore(p.dbPath, join(root, 'journal'));
    journal.create({ symbol: 'XAUUSD', setup: 'ไม้ใหม่' });
    journal.close();
    refuses(/เปลี่ยน.*journal/);
  });

  it('คู่เดียวเวลาผิด (ดึงใหม่ไปก่อนด้วยตัวดึงที่แก้แล้ว) → ไม่ผ่าน แม้อีกสามคู่ถูก', () => {
    const truth = fill();
    const store = new CandleStore(p.dbPath);
    store.deleteSymbol('USDJPY');
    ingest(store, findSymbol('USDJPY')!, 'M1', truth.get('USDJPY')!);
    store.close();
    expect(prepare()).toMatchObject({ passed: false });
    refuses(/ผลตรวจเวลา.*USDJPY/);
  });

  it('คู่ที่ยังไม่เคยดึงราคา ไม่ทำให้สลับไม่ได้', () => {
    fill();
    const store = new CandleStore(p.dbPath);
    store.deleteSymbol('GBPUSD');
    store.close();
    expect(prepare()).toMatchObject({ passed: true });
    expect(apply()).toEqual({ already: false });
  });

  it('ผลตรวจเวลาไม่ผ่าน → ปฏิเสธ', () => {
    // ฐานข้อมูลที่เวลาถูกอยู่แล้ว (ดึงใหม่ด้วยตัวดึงที่แก้แล้ว) — การแก้ทำให้ผิด ต้องสลับไม่ได้
    const store = new CandleStore(p.dbPath);
    for (const [iso] of DAYS) ingest(store, SYMBOLS[1]!, 'M1', trueBars(Date.parse(iso), 1));
    store.close();
    new JournalStore(p.dbPath, join(root, 'journal')).close();
    expect(prepare()).toMatchObject({ passed: false });
    refuses(/ผลตรวจเวลา/);
  });
});
