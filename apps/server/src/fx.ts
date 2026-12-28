import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** อัตราแลกเงิน: 1 ดอลลาร์ = กี่บาท */
export interface FxRate {
  rate: number;
  /** เวลาของอัตรานี้ (UTC ms) */
  asOf: number;
  source: 'yahoo' | 'manual';
}
export interface FxResponse {
  /** null = ยังไม่เคยได้อัตราเลย ให้ผู้ใช้กรอกเอง */
  usdThb: FxRate | null;
  error: string | null;
}
export type FxFetcher = () => Promise<{ rate: number; asOf: number }>;

export const FX = {
  /** ดึงวันละครั้งพอ */
  ttlMs: 20 * 3_600_000,
  /** ดึงไม่ได้ → ลองใหม่ไม่ถี่กว่านี้ */
  retryMs: 10 * 60_000,
  /** นอกช่วงนี้ = ข้อมูลเพี้ยนหรือกรอกผิด */
  min: 15,
  max: 80,
};

export class FxStore {
  private db: DatabaseSync;
  private triedAt = -Infinity;
  private error: string | null = null;

  constructor(
    dbPath: string,
    private fetcher: FxFetcher,
    private now: () => number = Date.now,
  ) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS fx_rates (
        pair TEXT PRIMARY KEY, rate REAL NOT NULL, as_of INTEGER NOT NULL, source TEXT NOT NULL, fetched_at INTEGER NOT NULL
      );
    `);
  }

  private row() {
    return this.db.prepare("SELECT rate, as_of, source, fetched_at FROM fx_rates WHERE pair = 'USDTHB'").get() as
      | { rate: number; as_of: number; source: FxRate['source']; fetched_at: number }
      | undefined;
  }

  private save(rate: number, asOf: number, source: FxRate['source']) {
    if (!Number.isFinite(rate) || rate < FX.min || rate > FX.max) throw new Error(`อัตรา 1 ดอลลาร์ = ${rate} บาท ดูไม่ถูกต้อง (ควรอยู่ระหว่าง ${FX.min}–${FX.max})`);
    this.db
      .prepare(
        "INSERT INTO fx_rates (pair, rate, as_of, source, fetched_at) VALUES ('USDTHB', ?, ?, ?, ?) ON CONFLICT(pair) DO UPDATE SET rate = excluded.rate, as_of = excluded.as_of, source = excluded.source, fetched_at = excluded.fetched_at",
      )
      .run(rate, asOf, source, this.now());
  }

  /** อัตราล่าสุด ดึงใหม่เมื่อเก่า — ดึงไม่ได้ก็ใช้ค่าเดิม ไม่ throw */
  async get(): Promise<FxResponse> {
    const old = this.row();
    if ((!old || this.now() - old.fetched_at >= FX.ttlMs) && this.now() - this.triedAt >= FX.retryMs) {
      this.triedAt = this.now();
      try {
        const got = await this.fetcher();
        this.save(got.rate, got.asOf, 'yahoo');
        this.error = null;
      } catch (e) {
        this.error = (e as Error).message;
      }
    }
    const r = this.row();
    return { usdThb: r ? { rate: r.rate, asOf: r.as_of, source: r.source } : null, error: this.error };
  }

  /** กรอกเอง (ใช้จนกว่าจะดึงของใหม่ได้ในวันถัดไป) */
  setManual(rate: unknown): FxResponse {
    if (typeof rate !== 'number') throw new Error('ใส่อัตราเป็นตัวเลข');
    this.save(rate, this.now(), 'manual');
    this.error = null;
    const r = this.row()!;
    return { usdThb: { rate: r.rate, asOf: r.as_of, source: r.source }, error: null };
  }

  close(): void {
    this.db.close();
  }
}
