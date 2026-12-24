import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { generateSampleCandles } from '@zonedee/core';
import { CandleStore } from '../src/store';

const SERVER = resolve(import.meta.dirname, '..');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zonedee-cli-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('--multipair รันหลายคู่จาก CLI ได้', async () => {
  const db = join(dir, 'test.sqlite');
  const store = new CandleStore(db);
  for (const [i, symbol] of ['XAUUSD', 'EURUSD'].entries()) {
    store.upsert(symbol, 'M15', generateSampleCandles({ count: 1000, timeframe: 'M15', startPrice: 2650, startTime: Date.UTC(2026, 9, 12), seed: i + 1 }));
  }
  store.close();
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--import', 'tsx', 'src/backtest-cli.ts', '--multipair', '--symbols', 'XAUUSD,EURUSD', '--tf', 'M15', '--strategy', 'ema-cross'],
    { cwd: SERVER, env: { ...process.env, ZONEDEE_DB: db } },
  );
  expect(stdout).toContain('XAUUSD, EURUSD (M15)');
}, 20_000);
