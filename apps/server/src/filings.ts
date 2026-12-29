import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recentFilings, type Filing, type FilingNote } from '@zonedee/core';

/** เอกสารทั้งหมดที่มีของหุ้น 1 ตัว (กองทุนที่ไม่มีเอกสาร = ว่าง) · ดึงไม่ได้ = throw */
export type FilingsFetcher = (symbol: string) => Promise<Filing[]>;

export const FILINGS_TTL_MS = 30 * 60_000;
const CONCURRENCY = 4;

export interface FilingsRow {
  notes: FilingNote[];
  /** ดึงไม่ได้ — ห้ามแสดงว่า "ไม่มีเอกสาร" */
  error: string | null;
}

/** cache เอกสาร SEC ใน SQLite — ดึงไม่ได้ไม่ cache จะได้ลองใหม่รอบหน้า */
export class FilingsCache {
  private db: DatabaseSync;

  constructor(
    dbPath: string,
    private fetcher: FilingsFetcher,
    private now: () => number = Date.now,
  ) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS filings_cache (symbol TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL);
    `);
  }

  private async load(symbol: string): Promise<Filing[]> {
    const hit = this.db.prepare('SELECT data, fetched_at FROM filings_cache WHERE symbol = ?').get(symbol) as
      | { data: string; fetched_at: number }
      | undefined;
    if (hit && this.now() - hit.fetched_at < FILINGS_TTL_MS) return JSON.parse(hit.data) as Filing[];
    const got = await this.fetcher(symbol);
    this.db
      .prepare('INSERT INTO filings_cache (symbol, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at')
      .run(symbol, JSON.stringify(got), this.now());
    return got;
  }

  async get(symbols: readonly string[]): Promise<Record<string, FilingsRow>> {
    const list = [...new Set(symbols)];
    const out: Record<string, FilingsRow> = {};
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const s = list[next++]!;
        try {
          out[s] = { notes: recentFilings(await this.load(s), this.now()), error: null };
        } catch (err) {
          out[s] = { notes: [], error: (err as Error).message };
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return out;
  }

  close(): void {
    this.db.close();
  }
}
