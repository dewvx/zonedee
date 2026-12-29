/**
 * วัดท่าเบรกกรอบเปิดตลาด (ORB) กับหุ้น US หลังหักค่า Dime (docs/rules.md D29) — วัดผลเท่านั้น ไม่ใช่ท่าในแอป
 *
 *   npm run orb                 ดึงแท่ง 5 นาทีเพิ่ม แล้ววัด (Yahoo ให้ย้อนหลังราว 60 วัน รันเดือนละครั้งเพื่อสะสม)
 *   npm run orb -- --no-fetch   วัดจากที่เก็บไว้
 *
 * แท่งเก็บใน data/orb.sqlite แยกจากฐานข้อมูลของแอป
 */
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ORB, ROUND_TRIP_FEE, fullSessions, orbBaseline, orbPasses, orbStats, orbTrades, type OrbTrade, type Session } from '@zonedee/core';
import { fetchYahoo } from './fetchers/yahoo';
import { POPULAR_US } from './scanner';
import { CandleStore, DEFAULT_DB_PATH } from './store';

const DAY = 86_400_000;
const MAX_DAYS = 59;
const CONCURRENCY = 4;

const { values } = parseArgs({ options: { 'no-fetch': { type: 'boolean', default: false }, db: { type: 'string' } } });
const store = new CandleStore(values.db ?? join(dirname(DEFAULT_DB_PATH), 'orb.sqlite'));

if (!values['no-fetch']) {
  const now = Date.now();
  const failed: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < POPULAR_US.length) {
      const s = POPULAR_US[next++]!;
      try {
        // ย้อนทับ 1 วันจากที่มี เผื่อรอบก่อนรันตอนตลาดยังเปิด
        const from = Math.max(now - MAX_DAYS * DAY, (store.lastTime(s, 'M5') ?? 0) - DAY);
        store.upsert(s, 'M5', await fetchYahoo(s, 'M5', new Date(from), new Date(now)));
      } catch (err) {
        failed.push(`${s} (${(err as Error).message.slice(0, 60)})`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`ดึงแล้ว ${POPULAR_US.length - failed.length}/${POPULAR_US.length} ตัว${failed.length ? ` · ไม่ได้: ${failed.join(', ')}` : ''}`);
}

const data = new Map<string, Session[]>();
let skipped = 0;
for (const s of POPULAR_US) {
  const r = fullSessions(store.range(s, 'M5', 0, Date.now()));
  skipped += r.skipped;
  if (r.sessions.length) data.set(s, r.sessions);
}
const all = [...data.values()].flat();
if (all.length === 0) {
  console.error('ยังไม่มีแท่ง 5 นาทีที่ครบวัน — รันโดยไม่ใส่ --no-fetch');
  process.exit(1);
}
const ymd = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const days = all.map((s) => s.day);
console.log(`ข้อมูล: ${data.size} ตัว · ${new Set(days).size} วันทำการ (${ymd(Math.min(...days))} ถึง ${ymd(Math.max(...days))}) · ${all.length} หุ้น-วัน · ข้าม ${skipped} หุ้น-วันที่แท่งไม่ครบ`);

const signed = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(3)}`;
for (const rr of [ORB.rr, ORB.altRr]) {
  const trades: OrbTrade[] = [...data].flatMap(([s, d]) => orbTrades(s, d, rr));
  const st = orbStats(trades);
  const base = orbBaseline(trades, data, rr);
  if (!st || !base) continue;
  const risk = trades.map((t) => t.riskFrac).sort((a, b) => a - b)[Math.floor(trades.length / 2)]!;
  console.log(`
TP ${rr}R ${rr === ORB.rr ? '(แบบหลัก)' : '(ไว้เทียบ ไม่ใช้ตัดสิน)'}
  ไม้              ${st.trades} ใน ${st.days} วัน · ชนะ ${(st.winRate * 100).toFixed(1)}%
  ก่อนหักต้นทุน     ${signed(st.grossR)}R ต่อไม้
  ค่า Dime          ${st.feeR.toFixed(3)}R ต่อไม้ (SL กลางๆ ${(risk * 100).toFixed(2)}% ของราคา · ค่าไปกลับ ${(ROUND_TRIP_FEE * 100).toFixed(2)}%)
  หลังหักค่า Dime    ${signed(st.r)} ± ${st.ci.toFixed(3)}R ต่อไม้ (ยังไม่รวม spread)
  ซื้อสุ่ม           ${signed(base.mean)}R · ท่านี้ดีกว่า ${base.percentile.toFixed(1)}% ของรอบสุ่ม${rr === ORB.rr ? `\n  เกณฑ์              ${orbPasses(st, base.percentile) ? 'ผ่าน' : 'ไม่ผ่าน'}` : ''}`);
}
store.close();
