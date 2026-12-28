import { describe, expect, it } from 'vitest';
import { CandleStore } from '../src/store';
import { findSymbol } from '../src/symbols';
import { buildFacts, forexDays, scoringBars } from '../src/weekly/facts';
import type { SymbolFacts } from '../src/weekly/types';
import { allowedNumbers, validateSymbolPlan, validateText } from '../src/weekly/validate';
import { addDeadline, targetWeek, weekEnd, weekKey, weekStart } from '../src/weekly/week';

const DAY = 86_400_000;
const facts: SymbolFacts = {
  symbol: 'XAUUSD', name: 'ทองคำ', market: 'forex', digits: 2, asOf: '2026-12-25', close: 4000.5,
  previousWeek: { high: 4055.25, low: 3950.75 }, changePct: { d1: 0.4, w1: -1.2, m1: null, m3: 5.5, y1: 40.1 },
  sma50: 3900.12, sma200: 3500.4, rsi14: 56.3, atr14: 48.4, high52w: 4300, low52w: 2600,
  supports: [{ price: 3960.2, touches: 12, strength: 3 }], resistances: [{ price: 4040.3, touches: 2, strength: 2 }],
  structure: { type: 'BOS', direction: 'up', level: 3980.1, date: '2026-12-10' }, earningsDate: null,
  d1: [['2026-12-25', 3990, 4010.1, 3985, 4000.5]], w1: [],
};
const good = {
  symbol: 'XAUUSD', reading: 'ราคาปิด 4,000.50 อยู่เหนือเส้น SMA 200 ที่ 3500.4', why: 'ดูจาก D1 40 แท่ง และ RSI 14 = 56',
  risk: 'แกว่งวันละราว 48.4 และวันที่ 1 ม.ค. ตลาดปิด', scenarios: [
    { direction: 'up', trigger: 4040.3, target: 4300, invalidation: 3960.2, text: 'ถ้าปิดเหนือ 4040.3 อาจไปถึง 4300' },
    { direction: 'down', trigger: 3960.2, target: 3900.12, invalidation: 4040.3, text: 'ถ้าปิดใต้ 3960.2 แรงขายอาจพาไป 3900.12' },
  ],
};
const allowed = allowedNumbers([facts]);

describe('สัปดาห์', () => {
  it('ข้ามปีถูก: 2026-W53 → 2027-W01', () => {
    const mon = Date.UTC(2026, 11, 28);
    expect(weekKey(mon)).toBe('2026-W53');
    expect(weekKey(Date.UTC(2027, 0, 3, 23))).toBe('2026-W53');
    expect(weekKey(mon + 7 * DAY)).toBe('2027-W01');
    expect(weekStart('2026-W53')).toBe(mon);
    for (let t = Date.UTC(2020, 0, 6); t < Date.UTC(2035, 0, 1); t += 7 * DAY) expect(weekStart(weekKey(t))).toBe(t);
  });
  it('เลขสัปดาห์แปลก → null', () => {
    for (const k of ['2027-W53', '2026-W00', '../x', '2026-W1', '']) expect(weekStart(k)).toBeNull();
  });
  it('เสาร์ 08:00 เวลาไทยเริ่มทำแผนสัปดาห์หน้า', () => {
    expect(targetWeek(Date.parse('2027-01-02T07:59:00+07:00'))).toBe('2026-W53');
    expect(targetWeek(Date.parse('2027-01-02T08:00:00+07:00'))).toBe('2027-W01');
    const mon = Date.UTC(2026, 11, 28);
    expect(addDeadline(mon)).toBe(Date.parse('2026-12-31T00:00:00+07:00'));
    expect(weekEnd(mon)).toBe(Date.UTC(2027, 0, 2));
  });
});

describe('ตัวตรวจแผน', () => {
  it('แผนที่ถูกต้องผ่าน', () => expect(validateSymbolPlan(good, facts)).toEqual([]));
  it('ไม่มี scenario ก็ได้', () => expect(validateSymbolPlan({ ...good, scenarios: [] }, facts)).toEqual([]));

  it('จับราคาที่แต่งขึ้น ทั้งในช่องและในข้อความ', () => {
    const s = { ...good.scenarios[0]!, target: 4250 };
    expect(validateSymbolPlan({ ...good, scenarios: [s] }, facts).join()).toContain('target 4250 ไม่มีในข้อมูล');
    for (const t of ['อาจไปถึง 4,250', 'อาจไปถึง ๔๒๕๐', 'มีโอกาส 70%', 'แถว 4000.99', 'RSI อยู่ที่ 75'])
      expect(validateText(t, allowed, 'x').join(), t).toContain('ไม่มีในข้อมูล');
  });
  it('จับลำดับราคาที่ผิด', () => {
    const [u, d] = good.scenarios as [(typeof good.scenarios)[0], (typeof good.scenarios)[0]];
    for (const s of [{ ...u, target: 3960.2, invalidation: 4300 }, { ...u, trigger: 3980.1 }, { ...d, direction: 'up' }])
      expect(validateSymbolPlan({ ...good, scenarios: [s] }, facts).join()).toContain('ต้องเรียง');
  });
  it('รูปแบบเสียไม่ทำให้พัง', () => {
    for (const x of [null, 'x', {}, { ...good, scenarios: 'a' }, { ...good, scenarios: [null] }, { ...good, scenarios: [{ direction: 'up' }] }, { ...good, reading: 5 }])
      expect(validateSymbolPlan(x, facts).length).toBeGreaterThan(0);
  });

  it.each([
    'เน้นรอซื้อตามแนวโน้ม', 'รอราคาย่อแล้วค่อยหาจังหวะซื้อ', 'ซื้อเลย', 'ควรขาย', 'แนะนำให้ซื้อ', 'ควรรอเข้า', 'เปิดสถานะได้',
    'ตั้งจุดตัดขาดทุนให้สัมพันธ์กับ ATR', 'รับประกันกำไร', 'ขึ้นแน่นอน', 'เป็นจังหวะ Buy', 'ดูต่อที่ https://x.y',
  ])('จับคำชี้นำ: %s', (t) => expect(validateText(t, allowed, 'x').join()).toContain('ห้ามใช้'));
  it.each(['ตลาดยังมีความไม่แน่นอน', 'แรงซื้อเริ่มอ่อนลง', 'ฝั่งขายคุมตลาด', 'ปริมาณซื้อขายบาง', 'แตะมาแล้ว 12 ครั้ง', 'ค่า RSI 56.3 เปลี่ยน -1.2%'])(
    'ไม่จับข้อความปกติ: %s', (t) => expect(validateText(t, allowed, 'x')).toEqual([]));
});

describe('ข้อมูลที่ให้ agy', () => {
  const mon = Date.UTC(2026, 11, 28);
  const fill = (symbol: string, tf: 'D1' | 'W1' | 'H1', first: number, step: number, n: number, store: CandleStore) =>
    store.upsert(symbol, tf, Array.from({ length: n }, (_, i) => {
      const c = 100 + Math.sin(i / 5) * 5 + i / 50;
      return { time: first + i * step, open: c, high: c + 1, low: c - 1, close: c + 0.5, volume: 1 };
    }));

  it('ใช้เฉพาะแท่งที่ปิดแล้ว และบอกเมื่อราคาเก่า', () => {
    const store = new CandleStore(':memory:');
    const nvda = findSymbol('NVDA')!;
    fill('NVDA', 'D1', mon - 99 * DAY, DAY, 100, store); // แท่งสุดท้าย = จันทร์ที่ยังไม่ปิด
    fill('NVDA', 'W1', mon - 28 * DAY, 7 * DAY, 5, store);
    const f = buildFacts(store, nvda, mon + 3_600_000, mon, mon + 2 * DAY) as SymbolFacts;
    expect(f.asOf).toBe('2026-12-27');
    expect(f.d1).toHaveLength(40);
    expect(f.d1.at(-1)![0]).toBe('2026-12-27');
    expect(f.w1.at(-1)![0]).toBe('2026-12-21');
    expect(f.earningsDate).toBe('2026-12-30');
    expect(buildFacts(store, nvda, mon + 8 * DAY, mon)).toContain('ราคาเก่า');
    expect(buildFacts(store, findSymbol('XAUUSD')!, mon, mon)).toBe('ยังมีราคาไม่พอ');
    store.close();
  });

  it('forex: รวมชั่วโมงวันอาทิตย์เข้ากับวันจันทร์แบบ MT5 และไม่เอาวันที่ราคามาไม่ครบ', () => {
    const store = new CandleStore(':memory:');
    const gold = findSymbol('XAUUSD')!;
    const H = 3_600_000;
    // ตลาดเปิดอาทิตย์ 22:00 – ศุกร์ 22:00 UTC
    const open = (t: number) => {
      const d = new Date(t).getUTCDay();
      const h = new Date(t).getUTCHours();
      return d === 0 ? h >= 22 : d === 6 ? false : d === 5 ? h < 22 : true;
    };
    const until = (end: number) =>
      Array.from({ length: 200 * 24 }, (_, k) => end - (200 * 24 - k) * H)
        .filter(open)
        .map((time, i) => ({ time, open: 100, high: 101 + (i % 7), low: 99, close: 100, volume: 1 }));
    store.upsert('XAUUSD', 'H1', until(mon + 6 * H));
    const f = buildFacts(store, gold, mon + 6 * H, mon) as SymbolFacts;
    expect(f.asOf).toBe('2026-12-25');
    expect(f.d1.every((b) => ![0, 6].includes(new Date(b[0]).getUTCDay()))).toBe(true);
    expect(f.w1.at(-1)![0]).toBe('2026-12-21');

    store.deleteSymbol('XAUUSD');
    store.upsert('XAUUSD', 'H1', until(Date.UTC(2026, 11, 24, 5)));
    expect((buildFacts(store, gold, Date.UTC(2026, 11, 26, 2), mon) as SymbolFacts).asOf).toBe('2026-12-23');
    store.close();
  });

  it('forex: สัปดาห์ที่ตลาดเปิดเร็ว/ปิดช้ากว่า 17:00 นิวยอร์ก 1 ชม. ไม่มีแท่งเสาร์อาทิตย์หลุดมา', () => {
    const store = new CandleStore(':memory:');
    const H = 3_600_000;
    // มี.ค. 2026: อเมริกาเปลี่ยนเวลาแล้ว (ตัดวัน 21:00 UTC) แต่ตลาดเปิดอาทิตย์ 20:00 และปิดศุกร์ 22:00
    const first = Date.UTC(2026, 2, 15, 20);
    const bars = Array.from({ length: 5 * 24 + 2 }, (_, i) => ({ time: first + i * H, open: 100, high: i === 0 ? 150 : 101, low: i === 5 * 24 + 1 ? 50 : 99, close: 100, volume: 1 }));
    store.upsert('EURUSD', 'H1', bars);
    const d = forexDays(store, 'EURUSD', first + 7 * DAY, 100);
    expect(d.map((c) => new Date(c.time).toISOString().slice(0, 10))).toEqual(['2026-03-16', '2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20']);
    expect(d[0]!.high).toBe(150);
    expect(d.at(-1)!.low).toBe(50);
    store.close();
  });

  it('แท่งให้คะแนน: หุ้นนับวันจันทร์ถ้าสร้างก่อนตลาดเปิด · ไม่เกินศุกร์', () => {
    const store = new CandleStore(':memory:');
    const nvda = findSymbol('NVDA')!;
    fill('NVDA', 'D1', mon - 7 * DAY, DAY, 14, store);
    const days = (at: number) => scoringBars(store, nvda, at, mon).map((c) => new Date(c.time).getUTCDate());
    expect(days(mon + 3 * 3_600_000)).toEqual([28, 29, 30, 31, 1]);
    expect(days(mon + 15 * 3_600_000)).toEqual([29, 30, 31, 1]);
    fill('XAUUSD', 'H1', mon - 2 * DAY, 3_600_000, 24 * 9, store);
    const h = scoringBars(store, findSymbol('XAUUSD')!, mon + 1000, mon);
    expect(h[0]!.time).toBe(mon + 3_600_000);
    expect(h.at(-1)!.time).toBe(weekEnd(mon) - 3_600_000);
    store.close();
  });
});
