import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '@zonedee/core';
import { createApp } from '../src/app';
import { CandleStore } from '../src/store';
import { listen } from './listen';

/** สร้างแท่ง D1 เดือนละ 1 แท่ง */
function monthly(months: number, startPrice: number, step: number): Candle[] {
  return Array.from({ length: months }, (_, i) => {
    const p = startPrice + i * step;
    return { time: Date.UTC(2020, i, 1), open: p, high: p, low: p, close: p, volume: 1 };
  });
}

describe('GET /api/dca', () => {
  let server: Server;
  let store: CandleStore;
  let url: (path: string) => string;

  beforeEach(async () => {
    store = new CandleStore(':memory:');
    store.upsert('NVDA', 'D1', monthly(48, 100, 2)); // 4 ปี → ถือ 1 ปีได้ 36 แบบ
    store.upsert('SPY', 'D1', monthly(48, 300, 1));
    store.upsert('AAPL', 'D1', monthly(6, 150, 1)); // ข้อมูลน้อย
    server = await listen(
      createApp({
        store,
        runFetch: async (c) => ({ symbol: c.symbol, source: 'yahoo', total: 0, errors: [], durationMs: 0 }),
      }),
    );
    const port = (server.address() as AddressInfo).port;
    url = (path) => `http://127.0.0.1:${port}${path}`;
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });

  it('คืนผลซื้อสะสมของหุ้นที่เลือก พร้อมตัวเทียบ SPY (ไม่ส่งกราฟของ SPY)', async () => {
    const res = await fetch(url('/api/dca?symbol=NVDA&years=1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      symbol: string;
      description: string;
      result: { count: number; enough: boolean; examples: { median: unknown; worst: unknown; latest: unknown } };
      benchmark: { symbol: string; count: number; examples?: unknown } | null;
    };
    expect(body.symbol).toBe('NVDA');
    expect(body.result.count).toBe(36);
    expect(body.result.enough).toBe(true);
    expect(body.result.examples.median).toBeTruthy();
    expect(body.result.examples.worst).toBeTruthy();
    expect(body.result.examples.latest).toBeTruthy();
    expect(body.benchmark).toMatchObject({ symbol: 'SPY', count: 36 });
    expect(body.benchmark?.examples).toBeUndefined();
  });

  it('เลือก SPY เอง → benchmark เป็น null', async () => {
    const res = await fetch(url('/api/dca?symbol=SPY&years=1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { symbol: string; benchmark: unknown };
    expect(body.symbol).toBe('SPY');
    expect(body.benchmark).toBeNull();
  });

  it('ข้อมูลไม่พอ → count = 0 และ enough = false', async () => {
    const res = await fetch(url('/api/dca?symbol=AAPL&years=3'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { count: number; enough: boolean; examples: unknown } };
    expect(body.result).toMatchObject({ count: 0, enough: false, examples: null });
  });

  it('ตรวจข้อผิดพลาด: ไม่รู้จัก symbol / ไม่ใช่หุ้น US / จำนวนปีผิด', async () => {
    expect((await fetch(url('/api/dca'))).status).toBe(400);
    expect((await fetch(url('/api/dca?symbol=NOPE&years=3'))).status).toBe(404);
    expect((await fetch(url('/api/dca?symbol=XAUUSD&years=3'))).status).toBe(400);
    expect((await fetch(url('/api/dca?symbol=NVDA&years=0'))).status).toBe(400);
    expect((await fetch(url('/api/dca?symbol=NVDA&years=31'))).status).toBe(400);
    expect((await fetch(url('/api/dca?symbol=NVDA&years=1.5'))).status).toBe(400);
  });
});
