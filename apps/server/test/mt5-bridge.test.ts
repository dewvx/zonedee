import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMt5Output } from '../src/fetchers/mt5';

const SCRIPT = resolve(import.meta.dirname, '../../../tools/mt5/mt5_export.py');
const FAKE = resolve(import.meta.dirname, 'fixtures/fake-mt5');
const PYTHON = process.env.ZONEDEE_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');

function hasPython(): boolean {
  try {
    execFileSync(PYTHON, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function run(args: string[]): string {
  return execFileSync(PYTHON, [SCRIPT, ...args], {
    env: { ...process.env, PYTHONPATH: FAKE, PYTHONIOENCODING: 'utf-8' },
    encoding: 'utf8',
  });
}

/** เรียกฟังก์ชันใน mt5_export.py ตรงๆ แล้วคืนค่าเป็นตัวเลข */
function py(expr: string): number {
  const code = `import sys; sys.path.insert(0, sys.argv[1]); import mt5_export as m; print(${expr})`;
  return Number(
    execFileSync(PYTHON, ['-c', code, dirname(SCRIPT)], {
      env: { ...process.env, PYTHONPATH: FAKE, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'utf8',
    }),
  );
}

describe.skipIf(!hasPython())('tools/mt5/mt5_export.py (ใช้ MetaTrader5 ปลอม)', () => {
  it('หน้าหนาว: แปลงเวลาเซิร์ฟเวอร์ GMT+2 กลับเป็น UTC และคืนตรงช่วงที่ขอ', () => {
    const from = '2026-01-12T10:00:00Z';
    const to = '2026-01-12T10:05:00Z';
    const candles = parseMt5Output(run(['--symbol', 'GOLD', '--timeframe', 'M1', '--from', from, '--to', to]));
    expect(candles.map((c) => new Date(c.time).toISOString())).toEqual([
      '2026-01-12T10:00:00.000Z',
      '2026-01-12T10:01:00.000Z',
      '2026-01-12T10:02:00.000Z',
      '2026-01-12T10:03:00.000Z',
      '2026-01-12T10:04:00.000Z',
    ]);
    expect(candles[0]).toMatchObject({ open: 2650, high: 2651, low: 2649, close: 2650.5, volume: 42 });
  });

  it('หน้าร้อน: ใช้ GMT+3', () => {
    const candles = parseMt5Output(
      run(['--symbol', 'GOLD', '--from', '2026-07-01T00:00:00Z', '--to', '2026-07-01T00:02:00Z']),
    );
    expect(candles.map((c) => new Date(c.time).toISOString())).toEqual([
      '2026-07-01T00:00:00.000Z',
      '2026-07-01T00:01:00.000Z',
    ]);
  });

  // ตัว MT5 ปลอมแปลงไปกลับด้วยกฎเดียวกับสคริปต์ จึงจับกฎผิดไม่ได้ — เรียกตัวแปลงตรงๆ เทียบกับเวลาข่าว 08:30 นิวยอร์ก
  it.each([
    ['EURUSD', '2025-01-08T15:30', '2025-01-08T13:30'],
    ['EURUSD', '2025-03-12T14:30', '2025-03-12T12:30'],
    ['EURUSD', '2025-07-02T15:30', '2025-07-02T12:30'],
    ['EURUSD', '2025-10-29T14:30', '2025-10-29T12:30'],
    ['EURUSD', '2012-01-06T14:30', '2012-01-06T13:30'],
    ['EURUSD', '2012-03-15T13:30', '2012-03-15T12:30'],
    ['EURUSD', '2012-07-05T14:30', '2012-07-05T12:30'],
    ['EURUSD', '2014-06-17T14:30', '2014-06-17T12:30'],
    ['GOLD', '2014-06-17T15:30', '2014-06-17T12:30'],
    ['EURUSD', '2014-06-25T15:30', '2014-06-25T12:30'],
  ])('%s เวลา server %s = UTC %s และแปลงกลับได้เท่าเดิม', (symbol, server, utc) => {
    const sec = (s: string) => Date.parse(`${s}:00Z`) / 1000;
    expect(py(`m.server_to_utc_seconds(${sec(server)}, None, '${symbol}')`)).toBe(sec(utc));
    expect(
      py(`int(m.utc_to_server(m.datetime.fromtimestamp(${sec(utc)}, tz=m.timezone.utc), None, '${symbol}').timestamp())`),
    ).toBe(sec(server));
  });

  it('--offset แทนที่ทุกกฎ แม้ก่อนปี 2014', () => {
    const t = Date.UTC(2012, 6, 5, 14, 30) / 1000;
    expect(py(`m.server_to_utc_seconds(${t}, 5, 'EURUSD')`)).toBe(t - 5 * 3600);
  });

  it('ดึงผ่านคำสั่งจริง: สัปดาห์ที่อเมริกากับยุโรปเวลาไม่ตรงกัน และก่อนปี 2014 คืนตรงช่วงที่ขอ', () => {
    for (const day of ['2025-03-12', '2012-07-05']) {
      const from = `${day}T12:30:00Z`;
      const out = parseMt5Output(run(['--symbol', 'EURUSD', '--from', from, '--to', `${day}T12:32:00Z`]));
      expect(out.map((c) => c.time)).toEqual([Date.parse(from), Date.parse(from) + 60_000]);
    }
  });

  it('--list แสดงชื่อ symbol', () => {
    expect(run(['--list', 'GOLD'])).toContain('GOLD');
  });

  it('symbol ไม่มีใน MT5 → error พร้อมชื่อที่ใกล้เคียง', () => {
    expect(() => run(['--symbol', 'XAUUSD', '--from', '2026-01-12T00:00:00Z', '--to', '2026-01-12T00:01:00Z'])).toThrow();
  });
});
