import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  checkCost,
  keyLevels,
  summarizeStock,
  watchMetrics,
  type CostIssue,
  type FundamentalData,
  type KeyLevels,
  type StockSummaryResult,
  type WatchMetrics,
} from '@zonedee/core';
import type { CandleStore } from './store';

export type Currency = 'THB' | 'USD';

/** หุ้นในพอร์ตลงทุนระยะยาว (Dime) */
export interface WatchItem {
  id: number;
  symbol: string;
  /** จำนวนหุ้นที่ถือ (ไม่ใส่ = แค่ติดตาม) */
  shares: number | null;
  /** ต้นทุนเฉลี่ยต่อหุ้น (USD) */
  avgCost: number | null;
  /** เวลาที่กรอกต้นทุนนี้ (ใช้เทียบกับราคาช่วงนั้น) */
  costAt: number | null;
  /** ต้นทุนที่แอปทักแล้วผู้ใช้ยืนยันว่าถูก */
  costConfirmed: number | null;
  /** ตั้งใจ DCA เดือนละเท่าไร ในหน่วย dcaCurrency */
  dcaMonthly: number | null;
  /** null ทั้งที่มียอด = รายการเก่าที่ไม่เคยบอกหน่วย ต้องถามก่อนใช้ */
  dcaCurrency: Currency | null;
  /** สัดส่วนเป้าหมายในพอร์ต % (ใช้คำนวณ rebalance) */
  targetPct: number | null;
  note: string;
  addedAt: number;
}

export type WatchInput = Partial<Omit<WatchItem, 'id' | 'addedAt' | 'costAt'>>;

export interface WatchRow extends WatchItem {
  metrics: WatchMetrics | null;
  /** แนวรับต้านแบบง่ายจาก D1 */
  levels: KeyLevels | null;
  /** ข้อมูลงบการเงินย่อและอัตราส่วนทางการเงิน */
  fundamentals: FundamentalData | null;
  /** สรุปวิเคราะห์หุ้นอัตโนมัติภาษาไทย */
  summary: StockSummaryResult | null;
  /** วันประกาศงบครั้งถัดไป (UTC ms, ค่าประมาณจาก Yahoo) */
  earnings: number | null;
  /** ต้นทุนดูแปลก รอผู้ใช้ตรวจ — ระหว่างนี้ไม่คิดกำไร */
  costIssue: CostIssue | null;
  /** มูลค่าตอนนี้ / ต้นทุนรวม / กำไร (USD) */
  value: number | null;
  cost: number | null;
  pnl: number | null;
  pnlPct: number | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

export class WatchlistStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS watchlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT, added_at INTEGER NOT NULL, data TEXT NOT NULL
      );
    `);
  }

  list(): WatchItem[] {
    return (this.db.prepare('SELECT * FROM watchlist ORDER BY id').all() as unknown as { id: number; added_at: number; data: string }[]).map(
      // ช่องที่มาทีหลัง — แถวเก่าไม่มี
      (r) => {
        const d = JSON.parse(r.data) as Omit<WatchItem, 'id' | 'addedAt'>;
        return { ...d, targetPct: d.targetPct ?? null, costAt: d.costAt ?? null, costConfirmed: d.costConfirmed ?? null, dcaCurrency: d.dcaCurrency ?? null, id: r.id, addedAt: r.added_at };
      },
    );
  }

  get(id: number): WatchItem | null {
    return this.list().find((x) => x.id === id) ?? null;
  }

  private clean(m: WatchInput, cur?: WatchItem) {
    const symbol = String(m.symbol ?? '').trim().toUpperCase();
    if (!symbol) throw new Error('ต้องมี symbol');
    const target = num(m.targetPct);
    const avgCost = num(m.avgCost);
    const dcaMonthly = num(m.dcaMonthly);
    return {
      symbol,
      shares: num(m.shares),
      avgCost,
      costAt: avgCost === null ? null : cur?.avgCost === avgCost ? cur.costAt : Date.now(),
      costConfirmed: avgCost !== null && m.costConfirmed === avgCost ? avgCost : null,
      dcaMonthly,
      dcaCurrency: dcaMonthly !== null && (m.dcaCurrency === 'THB' || m.dcaCurrency === 'USD') ? m.dcaCurrency : null,
      targetPct: target === null ? null : Math.min(target, 100),
      note: String(m.note ?? '').slice(0, 500),
    };
  }

  add(input: WatchInput): WatchItem {
    const data = this.clean(input);
    if (this.list().some((x) => x.symbol === data.symbol)) throw new Error(`${data.symbol} อยู่ใน watchlist แล้ว`);
    const res = this.db.prepare('INSERT INTO watchlist (added_at, data) VALUES (?, ?)').run(Date.now(), JSON.stringify(data));
    return this.get(Number(res.lastInsertRowid))!;
  }

  update(id: number, input: WatchInput): WatchItem {
    const cur = this.get(id);
    if (!cur) throw new Error(`ไม่เจอรายการ #${id}`);
    this.db.prepare('UPDATE watchlist SET data = ? WHERE id = ?').run(JSON.stringify(this.clean({ ...cur, ...input }, cur)), id);
    return this.get(id)!;
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM watchlist WHERE id = ?').run(id);
  }

  close(): void {
    this.db.close();
  }
}

/** watchlist + ตัวเลขจากแท่ง D1 ในฐานข้อมูล + แนวรับต้าน + มูลค่าพอร์ต + งบการเงิน + สรุปวิเคราะห์ */
export function watchRows(
  items: readonly WatchItem[],
  store: CandleStore,
  earnings: (symbol: string) => number | null = () => null,
  fundamentals: (symbol: string) => FundamentalData | null = () => null,
  now = Date.now(),
): WatchRow[] {
  return items.map((it) => {
    const candles = store.latest(it.symbol, 'D1', 600);
    const metrics = watchMetrics(candles);
    const levels = keyLevels(candles);
    const value = metrics && it.shares !== null ? metrics.close * it.shares : null;
    const costIssue =
      it.avgCost === null
        ? null
        : checkCost({ avgCost: it.avgCost, shares: it.shares, confirmed: it.costConfirmed, enteredAt: it.costAt ?? it.addedAt }, store.latest(it.symbol, 'D1', 3000), now);
    const cost = !costIssue && it.shares !== null && it.avgCost !== null ? it.shares * it.avgCost : null;
    const pnl = value !== null && cost !== null ? value - cost : null;
    const fund = fundamentals(it.symbol);
    const earningsTime = earnings(it.symbol);
    const earningsDaysLeft =
      earningsTime !== null ? Math.ceil((earningsTime - Date.now()) / (24 * 3_600_000)) : null;

    const summary = metrics
      ? summarizeStock({
          symbol: it.symbol,
          metrics,
          levels,
          fundamentals: fund,
          earningsDaysLeft,
        })
      : null;

    return {
      ...it,
      metrics,
      levels,
      fundamentals: fund,
      summary,
      earnings: earningsTime,
      costIssue,
      value,
      cost,
      pnl,
      pnlPct: pnl !== null && cost ? (pnl / cost) * 100 : null,
    };
  });
}

/** วันซื้อขายล่าสุดของหุ้น US ที่ปิดแล้ว (00:00 UTC ของวันนั้น) — ไม่รู้จักวันหยุดของตลาด */
export function lastUsSession(now: number): number {
  const day = 86_400_000;
  // ปิด 20:00–21:00 UTC เผื่อให้ราคาปิดมาถึง
  let d = Math.floor((now - 22 * 3_600_000) / day) * day;
  while ([0, 6].includes(new Date(d).getUTCDay())) d -= day;
  return d;
}
