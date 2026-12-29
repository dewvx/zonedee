import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ExamRules, JudgePlan, JudgeScore, PilotRules } from '@zonedee/core';
import type { JudgeAnswer } from './prompt';

/** running กำลังทำ · waiting รอโควต้า · paused พัก · ที่เหลือ = จบแล้ว */
export type RunStatus = 'running' | 'waiting' | 'paused' | 'passed' | 'failed' | 'unknown' | 'no-better' | 'void';
export const isOpen = (s: RunStatus) => s === 'running' || s === 'waiting' || s === 'paused';

/** รอได้นานเท่านี้ถ้าโปรแกรมอื่น (เช่น npm run fetch) กำลังเขียนฐานข้อมูลอยู่ */
const BUSY_MS = 10_000;

export interface JudgeRun {
  id: string;
  kind: 'pilot' | 'exam';
  /** ครั้งที่เท่าไรของชนิดนั้น */
  round: number;
  createdAt: number;
  finishedAt: number | null;
  status: RunStatus;
  version: string;
  model: string;
  seed: number;
  /** รายการไม้ที่ล็อกไว้ (มีผลแพ้ชนะ — ห้ามส่งออก API ก่อนจบ) */
  plan: JudgePlan;
  rules: { pilot: PilotRules; exam: ExamRules };
  /** sha256 ของ version, model, seed, plan, rules */
  lockHash: string;
  usageBefore: string | null;
  usageAfter: string | null;
  note: string | null;
  score: JudgeScore | null;
}

export interface JudgeRecord {
  itemId: string;
  at: number;
  status: 'ok' | 'unusable';
  answer: JudgeAnswer | null;
  errors: string[];
  /** ขั้นลอง: ถามให้เดาแล้วหรือยัง (guess = null ได้ถ้าเดามาใช้ไม่ได้) */
  guessed: boolean;
  guess: { symbol: string; year: number } | null;
  agyVersion: string;
  ms: number;
}

/** การลองและสอบของ AI ตรวจไม้ — สองตารางแรกอยู่ในชุดสำรอง · judge_packets ไม่สำรองเพราะใหญ่และสร้างใหม่ได้ */
export class JudgeStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA busy_timeout = ${BUSY_MS};
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS judge_runs (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS judge_answers (run_id TEXT NOT NULL, item_id TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (run_id, item_id));
      CREATE TABLE IF NOT EXISTS judge_packets (run_id TEXT NOT NULL, item_id TEXT NOT NULL, prompt TEXT NOT NULL, PRIMARY KEY (run_id, item_id));
    `);
  }

  /** เก่า → ใหม่ */
  runs(): JudgeRun[] {
    return (this.db.prepare('SELECT data FROM judge_runs ORDER BY created_at, rowid').all() as { data: string }[]).map((r) => JSON.parse(r.data) as JudgeRun);
  }

  saveRun(run: JudgeRun): void {
    this.db
      .prepare('INSERT INTO judge_runs (id, created_at, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data')
      .run(run.id, run.createdAt, JSON.stringify(run));
  }

  /** ตามลำดับที่ตอบ */
  records(runId: string): JudgeRecord[] {
    return (this.db.prepare('SELECT data FROM judge_answers WHERE run_id = ? ORDER BY rowid').all(runId) as { data: string }[]).map((r) => JSON.parse(r.data) as JudgeRecord);
  }

  saveRecord(runId: string, r: JudgeRecord): void {
    this.db
      .prepare('INSERT INTO judge_answers (run_id, item_id, at, data) VALUES (?, ?, ?, ?) ON CONFLICT (run_id, item_id) DO UPDATE SET data = excluded.data')
      .run(runId, r.itemId, r.at, JSON.stringify(r));
  }

  savePrompt(runId: string, itemId: string, prompt: string): void {
    this.db.prepare('INSERT OR REPLACE INTO judge_packets (run_id, item_id, prompt) VALUES (?, ?, ?)').run(runId, itemId, prompt);
  }

  prompt(runId: string, itemId: string): string | null {
    return (this.db.prepare('SELECT prompt FROM judge_packets WHERE run_id = ? AND item_id = ?').get(runId, itemId) as { prompt: string } | undefined)?.prompt ?? null;
  }

  close(): void {
    this.db.close();
  }
}
