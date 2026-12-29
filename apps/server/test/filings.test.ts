import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Filing } from '@zonedee/core';
import { createApp } from '../src/app';
import { FILINGS_TTL_MS, FilingsCache } from '../src/filings';
import { mapYahooFilings } from '../src/fetchers/yahoo';
import { CandleStore } from '../src/store';
import { listen } from './listen';

const TODAY = Date.UTC(2026, 11, 29);
const S3: Filing = { time: TODAY - 86_400_000, form: 'S-3', url: 'https://x/s3' };

describe('เอกสาร SEC', () => {
  it('แปลงข้อมูล Yahoo: ตัดแถวเสียและลิงก์ที่ไม่ใช่ https', () => {
    expect(
      mapYahooFilings([
        { type: '8-K', date: '2026-12-28', edgarUrl: 'https://x/1', title: 'a' },
        { type: '8-K', date: '2026-12-28', edgarUrl: 'javascript:alert(1)' },
        { type: '8-K', edgarUrl: 'https://x/2' },
        { date: '2026-12-28', edgarUrl: 'https://x/3' },
      ]),
    ).toEqual([{ time: Date.UTC(2026, 11, 28), form: '8-K', url: 'https://x/1' }]);
  });

  it('cache 30 นาที · ตัวที่ดึงไม่ได้บอก error ไม่พังตัวอื่น และลองใหม่ได้', async () => {
    let now = TODAY;
    const calls: string[] = [];
    let broken = true;
    const c = new FilingsCache(
      ':memory:',
      async (s) => {
        calls.push(s);
        if (s === 'BAD' && broken) throw new Error('429');
        return [S3];
      },
      () => now,
    );
    const r = await c.get(['GPRO', 'BAD', 'GPRO']);
    expect(r.GPRO!.notes[0]).toMatchObject({ kind: 'offering', form: 'S-3' });
    expect(r.BAD).toEqual({ notes: [], error: '429' });
    broken = false;
    expect((await c.get(['GPRO', 'BAD'])).BAD!.error).toBeNull();
    expect(calls).toEqual(['GPRO', 'BAD', 'BAD']);
    now += FILINGS_TTL_MS;
    await c.get(['GPRO']);
    expect(calls).toHaveLength(4);
    c.close();
  });

  it('API: ตัด ticker แปลก · ไม่ส่งอะไรมา = 400', async () => {
    const store = new CandleStore(':memory:');
    const filings = new FilingsCache(':memory:', async () => [S3], () => TODAY);
    const server = await listen(createApp({ store, filings, runFetch: async () => { throw new Error('ไม่ควรถูกเรียก'); } }));
    const base = `http://localhost:${(server.address() as AddressInfo).port}/api/filings`;
    expect(Object.keys((await (await fetch(`${base}?symbols=gpro,!!`)).json()) as object)).toEqual(['GPRO']);
    expect((await fetch(base)).status).toBe(400);
    server.close();
    filings.close();
    store.close();
  });
});
