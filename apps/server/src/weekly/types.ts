import type { ScenarioResult, WeeklyScenario } from '@zonedee/core';

export interface FactLevel {
  price: number;
  touches: number;
  strength: 1 | 2 | 3;
}

/** [วันที่, open, high, low, close] */
export type FactBar = [string, number, number, number, number];

/** ข้อมูลของ 1 symbol ที่ agy เห็น — ไม่มีข้อมูลพอร์ต */
export interface SymbolFacts {
  symbol: string;
  name: string;
  market: 'forex' | 'us-stock';
  digits: number;
  /** วันที่ของแท่ง D1 ล่าสุดที่ปิดแล้ว */
  asOf: string;
  close: number;
  previousWeek: { high: number; low: number } | null;
  changePct: { d1: number | null; w1: number | null; m1: number | null; m3: number | null; y1: number | null };
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  atr14: number | null;
  high52w: number;
  low52w: number;
  supports: FactLevel[];
  resistances: FactLevel[];
  /** BOS / CHoCH ล่าสุดของ D1 */
  structure: { type: 'BOS' | 'CHoCH'; direction: 'up' | 'down'; level: number; date: string } | null;
  earningsDate: string | null;
  d1: FactBar[];
  w1: FactBar[];
}

export interface PlanScenario extends WeeklyScenario {
  text: string;
}

/** ส่วนที่ agy เขียน */
export interface SymbolDraft {
  symbol: string;
  reading: string;
  why: string;
  risk: string;
  scenarios: PlanScenario[];
}

export interface SymbolPlan extends SymbolDraft {
  createdAt: number;
  /** เพิ่มเข้ามาหลังแผนหลักออกแล้ว */
  added: boolean;
  close: number;
  asOf: string;
  digits: number;
}

export interface Term {
  word: string;
  meaning: string;
}

export interface WeeklyPlan {
  week: string;
  createdAt: number;
  /** สร้างหลังสัปดาห์เริ่มแล้ว */
  late: boolean;
  overview: string | null;
  /** symbol ที่มีตอนเขียน overview */
  overviewSymbols: string[];
  symbols: SymbolPlan[];
  terms: Term[];
}

export interface ScoredScenario extends ScenarioResult {
  symbol: string;
  scenario: PlanScenario;
  /** โอกาสถึงเป้าถ้าเดา (0–1) */
  guess: number | null;
}

export interface WeeklyReview {
  week: string;
  createdAt: number;
  results: ScoredScenario[];
  /** คำอธิบายจาก agy (null = agy เขียนไม่สำเร็จ) */
  lesson: string | null;
}

export interface WeeklyStatus {
  /** เรียก agy ไปแล้วกี่ครั้งต่อ symbol */
  calls: Record<string, number>;
  /** symbol ที่ยังไม่มีแผน และเพราะอะไร */
  skipped: Record<string, string>;
  /** ส่ง Discord แล้วเมื่อไร */
  sent: { symbols: Record<string, number>; review: number | null };
  lastError: string | null;
}
