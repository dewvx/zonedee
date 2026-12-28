import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '@zonedee/core';
import { createApp } from '../src/app';
import { FX, FxStore } from '../src/fx';
import { CandleStore } from '../src/store';
import { WatchlistStore, lastUsSession, watchRows, type WatchRow } from '../src/watchlist';
import { listen } from './listen';

const DAY = 86_400_000;
const today = () => Math.floor(Date.now() / DAY) * DAY;
/** 500 วันล่าสุด (เว้นท้าย gap วัน) ราคาอยู่ใน 520–780 */
const bars = (gap = 0): Candle[] => Array.from({ length: 500 }, (_, i) => ({ time: today() - (500 + gap - i) * DAY, open: 600, high: 780, low: 520, close: 700, volume: 1 }));

describe('อัตราแลกเงิน', () => {
  let now = 1_000_000_000_000;
  let calls = 0;
  let answer: () => { rate: number; asOf: number };
  let fx: FxStore;
  beforeEach(() => {
    [now, calls] = [1_000_000_000_000, 0];
    answer = () => ({ rate: 33.5, asOf: 5 });
    fx = new FxStore(':memory:', async () => (calls++, answer()), () => now);
  });
  afterEach(() => fx.close());
  const down = () => {
    throw new Error('ต่อ Yahoo ไม่ได้');
  };

  it('ดึงวันละครั้ง', async () => {
    expect(await fx.get()).toEqual({ usdThb: { rate: 33.5, asOf: 5, source: 'yahoo' }, error: null });
    now += FX.ttlMs - 1;
    await fx.get();
    expect(calls).toBe(1);
    now += 1;
    answer = () => ({ rate: 34, asOf: 6 });
    expect((await fx.get()).usdThb!.rate).toBe(34);
  });
  it('ดึงไม่ได้: ใช้ค่าเดิม บอกสาเหตุ และไม่ถามถี่', async () => {
    await fx.get();
    now += FX.ttlMs;
    answer = down;
    expect(await fx.get()).toMatchObject({ usdThb: { rate: 33.5 }, error: 'ต่อ Yahoo ไม่ได้' });
    await fx.get();
    expect(calls).toBe(2);
    now += FX.retryMs;
    answer = () => ({ rate: 34, asOf: 6 });
    expect(await fx.get()).toMatchObject({ usdThb: { rate: 34 }, error: null });
  });
  it('ไม่เคยได้อัตราเลย → null แล้วกรอกเองได้ · ค่าเพี้ยนไม่ถูกเก็บ', async () => {
    answer = down;
    expect((await fx.get()).usdThb).toBeNull();
    expect(() => fx.setManual(3.35)).toThrow('ดูไม่ถูกต้อง');
    expect(() => fx.setManual('33')).toThrow();
    expect(fx.setManual(33.2)).toMatchObject({ usdThb: { rate: 33.2, source: 'manual' }, error: null });
    now += FX.ttlMs;
    answer = () => ({ rate: 0.03, asOf: 6 });
    expect((await fx.get()).usdThb!.rate).toBe(33.2);
  });
});

describe('รายการลงทุน', () => {
  let store: CandleStore;
  let watch: WatchlistStore;
  beforeEach(() => {
    store = new CandleStore(':memory:');
    watch = new WatchlistStore(':memory:');
    store.upsert('META', 'D1', bars());
  });
  afterEach(() => {
    store.close();
    watch.close();
  });

  it('ต้นทุนแปลก: ไม่คิดกำไร และไม่แก้ให้เอง จนกว่าจะกดแก้หรือยืนยัน', () => {
    const { id } = watch.add({ symbol: 'META', shares: 0.0254369, avgCost: 6636024 });
    const row = () => watchRows(watch.list(), store)[0]!;
    expect(row()).toMatchObject({ avgCost: 6636024, cost: null, pnl: null, costIssue: { suggestions: [{ kind: 'decimal', perShare: 663.6024 }] } });
    expect(row().value).toBeCloseTo(700 * 0.0254369);
    watch.update(id, { costConfirmed: 6636024 });
    expect(row().costIssue).toBeNull();
    expect(row().cost).toBeCloseTo(6636024 * 0.0254369);
    watch.update(id, { avgCost: 663.6024 });
    expect(row()).toMatchObject({ costIssue: null, costConfirmed: null });
    expect(row().pnl).toBeCloseTo((700 - 663.6024) * 0.0254369);
  });
  it('ยืนยันได้เฉพาะค่าที่บันทึกอยู่ · เวลาที่กรอกเปลี่ยนเมื่อต้นทุนเปลี่ยนเท่านั้น', () => {
    const a = watch.add({ symbol: 'META', shares: 1, avgCost: 5, costConfirmed: 9 });
    expect(a.costConfirmed).toBeNull();
    expect(a.costAt).toBeGreaterThan(0);
    expect(watch.update(a.id, { note: 'x' }).costAt).toBe(a.costAt);
    expect(watch.update(a.id, { avgCost: null })).toMatchObject({ costAt: null, avgCost: null });
  });
  it('หน่วยของ DCA: รายการเก่าไม่มีหน่วย → null · ลบยอดแล้วหน่วยหายไปด้วย', () => {
    const a = watch.add({ symbol: 'META', dcaMonthly: 300 });
    expect(a.dcaCurrency).toBeNull();
    expect(watch.update(a.id, { dcaCurrency: 'THB' })).toMatchObject({ dcaMonthly: 300, dcaCurrency: 'THB' });
    expect(watch.update(a.id, { dcaCurrency: 'EUR' as 'THB' }).dcaCurrency).toBeNull();
    expect(watch.update(a.id, { dcaMonthly: null, dcaCurrency: 'THB' }).dcaCurrency).toBeNull();
  });
});

describe('อัปเดตราคาเองตอนเปิดหน้า', () => {
  let server: Server;
  let store: CandleStore;
  let watch: WatchlistStore;
  let fetched: string[];
  let post: (body: object) => Promise<{ updated: number; skipped?: boolean }>;
  const open = async (gap: number) => {
    store = new CandleStore(':memory:');
    watch = new WatchlistStore(':memory:');
    fetched = [];
    store.upsert('AAPL', 'D1', bars(gap));
    watch.add({ symbol: 'AAPL', shares: 1 });
    server = await listen(createApp({ store, watchlist: watch, runFetch: async (c) => (fetched.push(c.symbol), { symbol: c.symbol, source: 'yahoo', total: 1, errors: [], durationMs: 0 }) }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/watchlist`;
    post = async (body) => (await (await fetch(`${base}/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { updated: number };
    return (await (await fetch(base)).json()) as WatchRow[];
  };
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    watch.close();
  });
  it('ราคาเก่า → ดึงครั้งเดียว · กดเองดึงได้เสมอ', async () => {
    await open(30);
    expect(await post({ auto: true })).toMatchObject({ updated: 1 });
    expect(await post({ auto: true })).toMatchObject({ updated: 0, skipped: true });
    expect(fetched).toEqual(['AAPL']);
    expect(await post({})).toMatchObject({ updated: 1 });
  });
  it('ราคาถึงวันซื้อขายล่าสุดแล้ว → ไม่ดึง', async () => {
    await open(-1);
    expect(await post({ auto: true })).toMatchObject({ skipped: true });
    expect(fetched).toEqual([]);
  });
  it('วันซื้อขายล่าสุด: ข้ามเสาร์อาทิตย์ และรอตลาดปิดก่อน', async () => {
    await open(0);
    const d = (iso: string) => new Date(lastUsSession(Date.parse(iso))).toISOString().slice(0, 10);
    expect(d('2026-12-28T10:00:00Z')).toBe('2026-12-25'); // จันทร์ก่อนตลาดเปิด → ศุกร์
    expect(d('2026-12-28T21:59:00Z')).toBe('2026-12-25');
    expect(d('2026-12-28T22:00:00Z')).toBe('2026-12-28');
    expect(d('2026-12-27T12:00:00Z')).toBe('2026-12-25');
  });
});
