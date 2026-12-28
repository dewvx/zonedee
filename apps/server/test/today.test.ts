import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { JournalStore } from '../src/journal';
import { createLearnService } from '../src/learn';
import { CandleStore } from '../src/store';
import { createTodayService, type TodayResponse } from '../src/today';
import type { WeeklyService } from '../src/weekly/service';
import { listen } from './listen';

let store: CandleStore;
let journal: JournalStore;
let learn: ReturnType<typeof createLearnService>;
beforeEach(() => {
  store = new CandleStore(':memory:');
  journal = new JournalStore(':memory:');
  learn = createLearnService({ store, dbPath: ':memory:', symbols: () => [] });
});
afterEach(() => {
  learn.close();
  journal.close();
  store.close();
});
const overview = (weeks: object[]) => ({ overview: () => ({ target: '2026-W53', weeks }) as unknown as ReturnType<WeeklyService['overview']> });
const week = (extra: object = {}) => ({ week: '2026-W53', plan: true, review: false, broken: null, ...extra });
const get = (weekly?: { overview: WeeklyService['overview'] }) => createTodayService({ learn, journal, weekly })();

describe('วันนี้', () => {
  it('รวมผลเรียน ไม้ฝึก แผน และสถานะสำรอง ผ่าน API', async () => {
    learn.record({ lesson: 'candle', correct: true });
    journal.create({ symbol: 'XAUUSD' }); // ของจริงไม่นับเป็นไม้ฝึก
    const rec = { roundId: 'a', decision: 'long' as const, reasons: ['trend'], costR: null, coinR: null, exitReason: null, facts: null };
    journal.createPractice({ symbol: 'XAUUSD', status: 'closed' }, { ...rec, r: 1 });
    journal.createPractice({ symbol: 'XAUUSD', status: 'cancelled' }, { ...rec, roundId: 'b', decision: 'skip', r: null });
    const status = { last: 5, error: null, warning: null };
    const today = createTodayService({ learn, journal, weekly: overview([week()]), backup: { status: () => status } });
    const server = await listen(createApp({ store, runFetch: async () => ({ symbol: '', source: '', total: 0, errors: [], durationMs: 0 }), today }));
    try {
      const r = (await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/today`)).json()) as TodayResponse;
      expect(r).toMatchObject({ stage: 1, today: { questions: 1, practice: 2 }, trades: { count: 1, market: 'forex' }, plan: '2026-W53', backup: status });
    } finally {
      await new Promise((x) => server.close(x));
    }
  });
  it('ไม่มีแผนของสัปดาห์นี้ แผนเสีย หรืออ่านไม่ได้ → ไม่ชวนอ่าน แต่ส่วนอื่นยังใช้ได้', () => {
    expect(get().plan).toBeNull();
    expect(get(overview([week({ week: '2026-W52' })])).plan).toBeNull();
    expect(get(overview([week({ plan: false })])).plan).toBeNull();
    expect(get(overview([week({ broken: 'ไฟล์เสีย' })])).plan).toBeNull();
    const bad = get({ overview: () => { throw new Error('อ่านไม่ได้'); } });
    expect(bad).toMatchObject({ plan: null, stage: 1 });
  });
});
