import { describe, expect, it } from 'vitest';
import { filingKind, recentFilings } from '../src';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 29, 12);
const f = (form: string, daysAgo: number) => ({ form, time: Date.UTC(2026, 11, 29) - daysAgo * DAY, url: `https://x/${form}/${daysAgo}` });

describe('filings', () => {
  it('จัดกลุ่มแบบฟอร์ม', () => {
    for (const x of ['S-1', 'S-3', 'S-3/A', 'S-3ASR', 'F-3', 'F-3ASR', '424B5']) expect(filingKind(x), x).toBe('offering');
    for (const x of ['25', '25-NSE']) expect(filingKind(x), x).toBe('delist');
    expect(filingKind('NT 10-Q')).toBe('late');
    for (const x of ['8-K', '8-K/A', '6-K']) expect(filingKind(x), x).toBe('event');
    for (const x of ['10-K', '10-Q/A', '20-F']) expect(filingKind(x), x).toBe('report');
    // หุ้นให้พนักงาน ควบรวม ผู้ถือหุ้น และแบบที่ชื่อคล้าย 8-K
    for (const x of ['S-8', 'S-4', 'SC 13G', 'DEF 14A', '8-A12B', '425']) expect(filingKind(x), x).toBeNull();
  });
  it('เอาฉบับล่าสุดของแต่ละกลุ่ม ตัดที่เก่าเกิน และเรียงเรื่องที่ควรระวังก่อน', () => {
    const r = recentFilings([f('8-K', 6), f('8-K', 1), f('8-K', 8), f('S-3', 80), f('10-Q', 30), f('S-1', 91)], NOW);
    expect(r.map((x) => [x.kind, x.form, x.count])).toEqual([['offering', 'S-3', 1], ['event', '8-K', 2]]);
    expect(r[1]!.url).toBe('https://x/8-K/1');
  });
  it('ไม่เอาเอกสารลงวันที่ในอนาคต', () => {
    expect(recentFilings([f('8-K', -1)], NOW)).toEqual([]);
  });
});
