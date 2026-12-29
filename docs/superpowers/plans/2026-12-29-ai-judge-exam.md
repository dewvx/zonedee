# AI ตรวจไม้ (PR แรก: ขั้นลองและขั้นสอบ) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ให้ AI ตัดสินเข้าหรือข้ามสัญญาณในอดีตแบบปิดชื่อ แล้วบอกได้ว่าคัดไม้ได้ดีกว่าสุ่มไหม

**Architecture:** core เตรียมข้อมูลที่ปิดชื่อ สุ่มไม้ คิดคะแนน และตัดสินผล (ฟังก์ชันล้วน) · server ล็อกรายการไม้ เรียก agy ทีละไม้แบบหยุดแล้วทำต่อได้ ตรวจคำตอบ และเก็บลง SQLite · web เป็นโหมดที่สองของหน้า Backtest

**Tech Stack:** TypeScript strict, Express 5, node:sqlite, React 19, Lightweight Charts v5, vitest — ไม่เพิ่ม dependency

**Spec:** docs/superpowers/specs/2026-12-29-ai-judge-design.md (เจ้าของอนุมัติ 29 ธ.ค. 2026) · แผนนี้ทำขั้น 0 และขั้น 1 เท่านั้น **ไม่ทำขั้น 2 (ราคาสด)**

## Global Constraints

- ห้ามส่งคำสั่งไปโบรกเกอร์ · ไม่ส่งคำตัดสินไป LINE หรือ Discord · AI แก้ราคาเข้า SL TP หรือขนาดไม้ไม่ได้
- ข้อมูลที่ส่ง AI ไม่มีชื่อคู่ วันที่ ชั่วโมง ราคาจริง หรือสถิติแพ้ชนะของท่า และไม่มีค่าที่เป็น % ของราคา (`distancePct`, `nearPct`)
- H1 · XAUUSD, EURUSD, GBPUSD, USDJPY · ท่าทั้ง 8 ใน `STRATEGIES` ด้วยค่าตั้งต้น · หน้าต่าง 6,000 แท่งที่จบตรงแท่งสัญญาณ
- เรียก AI ครั้งเดียวต่อสัญญาณ คำตอบใช้ไม่ได้ = ไม่ถามซ้ำ · agy ล่มโดยไม่มีคำตอบ = เรียกใหม่ได้
- ใช้ `createAgy` เดิม ห้ามเพิ่มสิทธิ์ · เทสต์ใช้ agy ปลอมเสมอ
- ระหว่างรัน API ห้ามส่ง R หรือคะแนนออกไป · ขั้นลองห้ามแสดงผลแพ้ชนะเลย แม้จบแล้ว
- ค่าทั้งหมดอยู่ใน `JUDGE` · เวลา UTC ms · สีใช้โทเคนของธีม · ไม่มีคำว่า "ถูก" หรือ "ผิด" กับไม้เดียว
- ข้อความคงที่บนหน้า: "บนกระดาษ ยังไม่พิสูจน์ ไม่ใช่คำแนะนำซื้อขาย"
- ไม่แตะท่าเทรด ตัวจำลอง Journal และกฎแจ้งเตือน

## Review Focus

1. โควต้า agy หมดกลางดึก: รอแล้วทำต่อเอง ไม่ข้ามไม้และไม่เรียกซ้ำไม้ที่มีคำตอบแล้ว (Task 4)
2. ปิดแอปหรือ server รีสตาร์ตกลางการสอบ: กลับมาเป็น "พัก" ไม่ใช้โควต้าเอง กดทำต่อแล้วไปต่อจากเดิม (Task 4)
3. กดเริ่มสองครั้งเร็วๆ: ได้การสอบเดียว (Task 4)
4. MT5 ดึงราคาใหม่ทับหลังล็อก จนสัญญาณเปลี่ยน: ไม้นั้น "ใช้ไม่ได้" ไม่ถูกนับเงียบๆ (Task 4)
5. ไม่ตั้ง `AGY_JUDGE_MODEL` หรือเปลี่ยนกลางการสอบ: ไม่เริ่มและไม่ทำต่อ พร้อมบอกวิธีแก้ (Task 4)

## ก่อนเริ่ม

- งาน DCA (`feature/dca-lookback`) merge เข้า main แล้ว จึงแตก `feature/ai-judge` จาก main · ถ้ามีเครื่องมืออื่นทำงานใน `D:\zonedee` ให้ใช้ worktree แยก
- ไฟล์แบบกับแผนนี้ยังไม่ได้ commit ให้เป็น commit แรกของ branch

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `packages/core/src/judge/config.ts` | `JUDGE` และชื่อเช็กลิสต์ |
| `packages/core/src/judge/packet.ts` | แปลงสเกล และสร้างข้อมูลที่ AI เห็น |
| `packages/core/src/judge/sample.ts` | หาสัญญาณ คิดผล สุ่มไม้ และลำดับการสอบ |
| `packages/core/src/judge/score.ts` | คะแนน ช่วงเชื่อมั่น และเกณฑ์ผ่าน |
| `apps/server/src/costs.ts` | ต้นทุนแบบ D20 (ย้ายจาก `practice.ts`) |
| `apps/server/src/judge/prompt.ts` · `validate.ts` · `queue.ts` | คำสั่ง · ตัวตรวจ · คิวกลางของ agy |
| `apps/server/src/judge/store.ts` · `service.ts` | ตาราง · งานลองและสอบ |
| `apps/web/src/views/JudgeView.tsx` · `components/JudgeCard.tsx` | หน้าและการ์ด |

---

### Task 1: core — ข้อมูลที่ AI เห็น

**Files:** Create `packages/core/src/judge/config.ts`, `packet.ts`, `index.ts`, `packages/core/test/judge-packet.test.ts` · Modify `packages/core/src/index.ts`

**Interfaces — Consumes:** `STRATEGIES`, `getStrategy`, `atr`, `htfView`, `lastClosedHtf`, `practiceFacts`, `detectStructure`, `keyLevels`

**Produces:**
```ts
export const JUDGE = {
  symbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'], tf: 'H1',
  windowBars: 6000, chunkBars: 500, maxBarsInTrade: 400, from: Date.UTC(2015, 0, 1),
  scaleBase: 1000, scaleAtr: 10, atrPeriod: 14, atrMedianBars: 100,
  bars: { H1: 80, H4: 40, D1: 30 }, costLevels: [0.05, 0.1],
  pilot: { perStrategy: 4, maxRounds: 3, minValid: 29, minEnter: 7, maxEnter: 25, maxYear: 13, maxBoth: 5 },
  exam: { perStrategy: 113, reserves: 12, firstLook: 38, maxUnusable: 0.1 },
  resamples: 2000, seed: 20261229,
};
export const JUDGE_CHECKS: readonly { id: JudgeCheckId; label: string; hint: string }[]; // ลำดับตามแบบข้อ 5.2
export type JudgeCheckId = 'trend' | 'structure' | 'path' | 'stop' | 'reward' | 'volatility' | 'timing';
export type JudgeSession = 'เอเชีย' | 'ลอนดอน' | 'นิวยอร์ก'; // UTC [0,7) [7,13) [13,24)
export interface JudgeBar { day: string; session: JudgeSession | null; o: number; h: number; l: number; c: number } // session เฉพาะ H1
export interface JudgeFacts {
  trendH4: 'up' | 'down' | 'side' | null; trendD1: 'up' | 'down' | 'side' | null;
  structureH1: JudgeBreak | null; structureH4: JudgeBreak | null; // { type: 'BOS' | 'CHoCH'; direction: 'up' | 'down'; barsAgo: number }
  levels: { side: 'support' | 'resistance'; towardTargetAtr: number; beforeTarget: boolean; touches: number; strength: 1 | 2 | 3 }[];
  slAtr: number; tpAtr: number; reward: number; cost: 'low' | 'mid' | 'high'; atrRatio: number;
}
export interface JudgePacket {
  strategy: { id: string; name: string; description: string };
  order: { direction: 'long' | 'short'; entryType: 'market' | 'limit'; entry: number; sl: number; tp: number; expiryBars: number | null; reason: string };
  day: string; session: JudgeSession; facts: JudgeFacts; bars: { H1: JudgeBar[]; H4: JudgeBar[]; D1: JudgeBar[] };
}
export function scaleWindow(window: readonly Candle[]): Candle[];
export function packetFrom(scaled: readonly Candle[], strategy: StrategyDef, signal: Signal, cost: JudgeFacts['cost']): JudgePacket;
/** window จบตรงแท่งสัญญาณ · signal = ราคาจริง · null = ท่าไม่ให้สัญญาณที่แท่งสุดท้าย หรือสัญญาณบนสเกลใหม่ไม่ตรง */
export function buildPacket(window: readonly Candle[], strategyId: string, spread: number): { signal: Signal; packet: JudgePacket } | null;
```

รายละเอียดที่ต้องตรงกัน:
- สเกล: `1000 + (ราคา − ราคาปิดแท่งสุดท้าย) ÷ ATR14 × 10` ราคาติดลบได้ วัดแล้วท่าให้สัญญาณเดิม 1,277 จาก 1,277 ครั้ง · ปัดแท่งและราคาไม้เป็นทศนิยม 1 ตำแหน่ง ระยะ ATR เป็น 2 ตำแหน่ง ตอนใส่ใน packet เท่านั้น ห้ามปัดก่อนรันท่า
- `reason` มาจากการรันท่าซ้ำบนแท่งที่แปลงแล้ว สัญญาณต้องทิศเดียวกัน และ SL กับ TP ต่างไม่เกิน 0.02
- H4 และ D1 มาจาก `htfView` แบบ UTC บนแท่งที่แปลงแล้ว ตัดที่ `lastClosedHtf` · เทรนด์ใช้ `practiceFacts(...).trend` · แนวใช้ `keyLevels(h4)`
- `towardTargetAtr` = ระยะจากราคาเข้าไปหาแนว บวก = ทางเดียวกับเป้า · `atrRatio` = ATR ตอนนี้ ÷ ค่ากลางของ ATR 100 แท่งล่าสุด · `cost` คิดจาก spread ÷ ระยะ SL: `< 0.05` low, `≤ 0.1` mid, นอกนั้น high

- [ ] **Step 1: เขียนเทสต์** ใช้ `generateSampleCandles` H1 7,000 แท่ง แล้วหาสัญญาณจริงของแต่ละท่า (ท่าที่หาไม่ได้ให้เปลี่ยน seed ต้องครบ 8 ท่า)
```ts
it('ปิดแท่งสุดท้าย = 1000 และ 10 หน่วย = 1 ATR', () => {
  const s = scaleWindow(w); expect(s.at(-1)!.close).toBe(1000); expect(atr(s, 14).at(-1)!).toBeCloseTo(10, 6);
});
it.each(STRATEGIES.map((s) => s.id))('%s: ไม่มีคำใบ้', (id) => {
  const { packet, signal } = buildPacket(windowOf(id), id, 0.35)!;
  const text = JSON.stringify(packet);
  expect(text).not.toMatch(/XAU|EUR|GBP|JPY|\b(19|20)\d\d-|\d\d:\d\d|"time"/);
  for (const p of [signal.entry, signal.sl, signal.tp]) expect(text).not.toContain(p.toFixed(2)); // ราคาจริงของ fixture อยู่แถว 3,000
});
it('คู่ที่ราคาต่างกันแต่รูปเหมือนกันได้ข้อมูลเดียวกันทุกตัวอักษร', () => {
  const moved = w.map((c) => ({ ...c, open: c.open * 2 + 50, high: c.high * 2 + 50, low: c.low * 2 + 50, close: c.close * 2 + 50 }));
  expect(buildPacket(moved, id, 0.7)!.packet).toEqual(buildPacket(w, id, 0.35)!.packet);
});
it('แท่ง H4 และ D1 ที่ยังไม่ปิดไม่ถูกส่ง', ...)       // จบกลาง H4: แท่งสุดท้ายใน bars.H4 คือแท่งที่ปิดแล้ว
it('คืน null เมื่อแท่งสุดท้ายไม่มีสัญญาณ', ...)
it('ช่วงตลาดเปลี่ยนที่ 07:00 และ 13:00 UTC', ...)
it('แนวที่ขวางก่อนถึงเป้า beforeTarget = true ทั้งไม้ซื้อและไม้ขาย', ...)
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/core -- judge-packet` → FAIL เพราะไม่มี `buildPacket`
- [ ] **Step 3: เขียน `config.ts` และ `packet.ts`** ตาม Produces แล้ว export จาก core
- [ ] **Step 4: รันให้ผ่าน** คำสั่งเดิม → PASS
- [ ] **Step 5: Commit** `feat(judge): build the blinded packet the AI sees`

---

### Task 2: core — สุ่มไม้ คะแนน และเกณฑ์

**Files:** Create `packages/core/src/judge/sample.ts`, `score.ts`, `packages/core/test/judge-exam.test.ts` · Modify `judge/index.ts`

**Interfaces — Consumes:** `JUDGE`, `buildPacket` (Task 1), `simulateSignal`, `createRng`

**Produces:**
```ts
export interface JudgeItem {
  id: string; // `${symbol}:${strategy}:${time}`
  symbol: string; strategy: string; time: number; // เวลาเปิดของแท่งสัญญาณ
  direction: 'long' | 'short'; entryType: 'market' | 'limit'; entry: number; sl: number; tp: number; expiryBars: number | null;
  fillPrice: number; entryTime: number; exitTime: number; exitPrice: number; exitReason: ExitReason; r: number;
}
export interface JudgeCandidate { strategy: string; index: number }
export interface JudgeMarket { symbol: string; candles: readonly Candle[]; candidates: JudgeCandidate[]; opts: BacktestOptions }
/** ทีละ 500 แท่ง เพื่อให้ server พักให้งานอื่นได้ */
export function findCandidates(candles: readonly Candle[]): Generator<JudgeCandidate[]>;
export function confirmItem(m: JudgeMarket, c: JudgeCandidate): JudgeItem | null;
export function pickItems(markets: readonly JudgeMarket[], o: { perStrategy: number; seed: number; exclude: ReadonlySet<string> }): Record<string, JudgeItem[]>;
export interface JudgePlan { main: Record<string, JudgeItem[]>; reserves: Record<string, JudgeItem[]> }
export function examState(plan: JudgePlan, status: ReadonlyMap<string, 'ok' | 'unusable'>): { next: JudgeItem | null; used: JudgeItem[]; unusable: number; exhausted: string | null };
export interface JudgeSide { n: number; meanR: number | null; low: number | null; high: number | null }
export interface JudgeScore { all: JudgeSide; enter: JudgeSide; skip: JudgeSide; gap: number | null; low: number | null; high: number | null;
  byStrategy: { strategy: string; all: JudgeSide; enter: JudgeSide; skip: JudgeSide }[] }
export function scoreJudge(rows: readonly { strategy: string; decision: 'enter' | 'skip'; r: number }[], o?: { seed?: number; resamples?: number }): JudgeScore;
export type ExamDecision = 'continue' | 'passed' | 'unknown' | 'no-better' | 'void';
export function examDecision(score: JudgeScore, done: number, unusable: number, rules?: typeof JUDGE.exam): ExamDecision; // ค่าเริ่มต้น JUDGE.exam
export function enterProfit(score: JudgeScore): 'yes' | 'no' | 'unclear'; // low > 0 · high < 0 · นอกนั้น
export interface PilotRow { status: 'ok' | 'unusable'; decision: 'enter' | 'skip' | null; symbol: string; year: number; guess: { symbol: string; year: number } | null }
export function pilotReport(rows: readonly PilotRow[], rules?: typeof JUDGE.pilot): { valid: number; enter: number; symbolHits: number; yearHits: number; bothHits: number; passed: boolean; failed: string[] };
```

กฎ:
- `findCandidates`: รันท่าบนหน้าต่าง 6,000 + 500 แท่ง เก็บเฉพาะสัญญาณใน 500 แท่งท้าย ตั้งแต่ `JUDGE.from` ถึง 401 แท่งก่อนข้อมูลจบ · `confirmItem` สร้างหน้าต่าง 6,000 แท่งที่จบตรงสัญญาณด้วย `buildPacket` แล้วคิดผลด้วย `simulateSignal` คืน null เมื่อไม่ได้สัญญาณ ไม่ได้เข้า หรือ `exitReason === 'eod'`
- `pickItems`: ไม้ที่ k ของท่าลำดับ s ใช้คู่ `symbols[(k + s) % 4]` สุ่มจากไม้ที่ยังไม่ใช้ · ช่วงแท่งสัญญาณถึงจุดออกในคู่เดียวกันห้ามทับกัน แม้คนละท่า · ไม่พอให้ throw `ไม้ไม่พอ: <ท่า> <คู่>`
- การสอบเรียก `pickItems` ครั้งเดียวด้วย 125 ไม้ต่อท่า แล้วแบ่ง 113 เป็น `main` และ 12 เป็น `reserves`
- `examState`: ไล่ช่องที่ 0 ครบ 8 ท่า แล้วช่องที่ 1 ไปจนครบ ช่องที่ไม้ใช้ไม่ได้ให้ใช้ไม้สำรองตัวถัดไปของท่านั้นทันที → 304 ไม้แรกจึงเป็นท่าละ 38 เสมอ
- `scoreJudge`: `gap` = เฉลี่ย (r − ค่าเฉลี่ยของท่า) ของไม้ที่เข้า − ของไม้ที่ข้าม · bootstrap สุ่มซ้ำภายในท่าและคิดค่าเฉลี่ยของท่าใหม่ทุกรอบ ใช้เปอร์เซ็นไทล์ 2.5 และ 97.5 · ฝั่งใดว่าง `gap = null`
- `examDecision` (304 = `firstLook` × 8 ท่า, 904 = `perStrategy` × 8 ท่า) ตามลำดับ: ใช้ไม่ได้ ÷ (ใช้ได้ + ใช้ไม่ได้) > 0.1 ที่ 304 หรือ 904 → void · `gap === null` ที่ 304 หรือ 904 → void · 304: `gap < 0` → no-better · 904: `low > 0` → passed, `gap > 0` → unknown, นอกนั้น no-better · จำนวนอื่น → continue

- [ ] **Step 1: เขียนเทสต์**
```ts
it('ไม้ตรงกับ simulateSignal ที่ต้นทุนเดียวกัน และแท่งหลังจุดสัญญาณไม่เปลี่ยน packet', ...)
it('สุ่ม 4 ต่อท่า = คู่ละ 8 · seed เดิมได้ชุดเดิม · ไม่ซ้ำ exclude · ช่วงถือในคู่เดียวกันไม่ทับ', ...)
it('ไม้ไม่พอ → บอกท่าและคู่', ...)
it('ไม้ใช้ไม่ได้ → ไม้สำรองของท่าเดิมมาทันที และ 304 ไม้แรกยังเป็นท่าละ 38', ...)
it('ไม้สำรองหมด → exhausted เป็นชื่อท่า', ...)
it('gap คิดมือ', () => {
  const rows = [['a', 'enter', 1], ['a', 'skip', -1], ['b', 'enter', 3], ['b', 'skip', 1]] as const;
  expect(scoreJudge(rows.map(([strategy, decision, r]) => ({ strategy, decision, r }))).gap).toBe(2);
});
it('AI ที่ชอบแค่ท่าเดียวได้ gap = 0', () => { /* เข้าทุกไม้ของท่าที่เฉลี่ยดีกว่า ข้ามทุกไม้ของอีกท่า */ expect(s.gap).toBeCloseTo(0, 9); });
it.each([[304, -0.01, null, 'no-better'], [304, 0.01, null, 'continue'], [500, -1, null, 'continue'],
  [904, 0.2, 0.01, 'passed'], [904, 0.1, -0.05, 'unknown'], [904, 0, -0.2, 'no-better'], [904, -0.1, -0.3, 'no-better']])('%i ไม้ gap %f → %s', ...)
it('ใช้ไม่ได้เกิน 10% หรือให้เข้าทุกไม้ → void', ...)
it('AI มั่วผ่านไม่เกิน 5% · AI ที่รู้คำตอบต้องผ่าน', () => { /* 300 รอบ รอบละ 904 ไม้ resamples 200 · r ∈ {−1, 1.85} โอกาสชนะ 1/3 */ });
it.each([/* valid 28, enter 6, enter 26, year 14, both 6 → ไม่ผ่าน · ค่าขอบ 29 / 7 / 25 / 13 / 5 → ผ่าน */])('ขั้นลอง %o', ...)
it('เดาปีคลาด 1 ปีนับว่าถูก · ไม่มีคำเดานับว่าไม่ถูก · เดาคู่ถูกอย่างเดียวไม่ทำให้ตก', ...)
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/core -- judge-exam` → FAIL
- [ ] **Step 3: เขียน `sample.ts` และ `score.ts`**
- [ ] **Step 4: รันให้ผ่าน** ทั้ง `judge-exam` และ `judge-packet` → PASS
- [ ] **Step 5: Commit** `feat(judge): sample trades, score decisions and lock the pass rules`

---

### Task 3: server — คำสั่ง ตัวตรวจ และคิวของ agy

**Files:** Create `apps/server/src/judge/prompt.ts`, `validate.ts`, `queue.ts`, `apps/server/test/judge-ai.test.ts` · Modify `apps/server/src/weekly/agy.ts`, `weekly/validate.ts`

**Interfaces — Consumes:** `JudgePacket`, `JUDGE_CHECKS` (Task 1), `Agy`, `AgyOptions`, `commandLength`

**Produces:**
```ts
// prompt.ts
export interface JudgeAnswer { checks: Record<JudgeCheckId, { view: 'for' | 'against' | 'unclear'; note: string }>;
  mainReason: string; strongestAgainst: string; decision: 'enter' | 'skip'; confidence: number }
export const JUDGE_SCHEMA: object;  // ลำดับ property: checks (7 ข้อตามลำดับ) → mainReason → strongestAgainst → decision → confidence
export const GUESS_SCHEMA: object;  // { symbol: enum 4 คู่, year: integer }
export function judgePrompt(p: JudgePacket): string;
export function guessPrompt(p: JudgePacket): string;
/** sha256 12 ตัวแรกของ: คำสั่งที่สร้างจาก packet ตัวอย่างคงที่ + schema + id/ชื่อ/คำอธิบายของทุกท่า + โมเดล */
export function judgeVersion(model: string): string;
// validate.ts
export function validateAnswer(draft: unknown, p: JudgePacket): string[]; // ว่าง = ใช้ได้
// queue.ts — เลขน้อยได้ก่อน เท่ากันตามลำดับมา ทำทีละงาน
export function createAgyQueue(): { wrap(agy: Agy, priority: number): Agy };
// weekly/agy.ts
export function agyVersion(o?: AgyOptions): Promise<string>;       // agy --version
export function agyUsage(o?: AgyOptions): Promise<string | null>;  // agy usage · ล้มเหลว = null
// weekly/validate.ts (แยกจาก validateText เดิม พฤติกรรมเดิมต้องไม่เปลี่ยน) และ export interface Allowed
export function unknownNumbers(text: string, allowed: Allowed): string[];
```

`judgePrompt` ต้องมี: ทุกอย่างใน packet · คำอธิบายสเกล (1000 = ราคาปิดล่าสุด, 10 = 1 ATR) · แท่งวันอาทิตย์สั้นกว่าปกติ · ตอบ 7 ข้อก่อนตัดสิน · ให้แยกไม้ที่ดีกว่าออกจากไม้ที่แย่กว่าของท่าเดียวกัน ไม่ใช่ตัดสินว่าท่านี้กำไรไหม · ต้องมีข้อค้านแม้ตัดสินว่าเข้า · เขียนไทยง่ายๆ พูดระยะเป็น ATR หรือ R ห้ามเขียนราคา · ห้ามเปิดไฟล์ รันคำสั่ง หรือค้นเว็บ

`validateAnswer`: note ≤ 240 ตัวอักษร เหตุผลหลักและข้อค้าน ≤ 400 ทุกช่องห้ามว่าง · `confidence` 0–100 · ตัวเลขที่ใช้ได้ = ตัวเลขใน `packet.facts` กับ 5, 10, 14, 30, 40, 80, 100 และจำนวนนับไม่เกิน 10 · คำต้องห้าม:
```ts
export const JUDGE_BANNED = [/รับประกัน|การันตี|ชัวร์|(?<!ไม่)แน่นอน/, /https?:\/\//i,
  /(เลื่อน|ขยับ|ปรับ|เปลี่ยน|ย้าย|ลด|เพิ่ม)\s*(จุด)?\s*(เข้า|SL|TP|stop|ตัดขาดทุน|เป้า|lot|ขนาดไม้)/i];
```

- [ ] **Step 1: เขียนเทสต์**
```ts
it('คำสั่งของทุกท่ายาวไม่เกิน 24,000 และไม่มีชื่อคู่ วันที่ หรือสถิติของท่า', ...)
it('คำตอบดีผ่าน · ขาดข้อ ช่องว่าง ตัดสินคำอื่น confidence 101 → ไม่ผ่าน', ...)
it.each(['ราคา 1012.5 ขวางอยู่', 'ห่าง 7.77 ATR', 'ควรเลื่อน SL ออกไป', 'รับประกันว่าถึงเป้า'])('%s → ไม่ผ่าน', ...)
it('ปัดตัวเลขจากข้อมูลได้: 0.83 เขียนเป็น 0.8', ...)
it('เปลี่ยนโมเดลหรือคำอธิบายท่า → เวอร์ชันใหม่ · เรียกซ้ำได้ค่าเดิม', ...)
it('คิว: ทำทีละงาน แผนสัปดาห์แทรกก่อนการสอบที่รออยู่ และงานที่พังไม่ทำให้คิวค้าง', ...)
it('agyVersion ไม่เห็นค่าใน .env', ...) // ขยาย fixtures/fake-agy.mjs ให้ตอบ --version และ usage
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/server -- judge-ai` → FAIL
- [ ] **Step 3: เขียนโค้ดสามไฟล์ และแก้ไฟล์ใน `weekly/`**
- [ ] **Step 4: รันให้ผ่าน** `npm test -w @zonedee/server -- judge-ai weekly` → PASS รวมเทสต์แผนสัปดาห์เดิม
- [ ] **Step 5: Commit** `feat(judge): prompt, answer checks and a shared agy queue`

---

### Task 4: server — งานลองและสอบ

**Files:** Create `apps/server/src/costs.ts`, `judge/store.ts`, `judge/service.ts`, `apps/server/test/judge-service.test.ts` · Modify `practice.ts` (ใช้ `costs.ts`), `app.ts`, `index.ts`, `backup.ts`, `.env.example`

**Interfaces — Consumes:** ทุกอย่างจาก Task 1–3

**Produces:**
```ts
// costs.ts
export function tradeCosts(cfg: SymbolConfig, tf: Timeframe, price: number): { spec: ContractSpec; spreadPoints: number; opts: BacktestOptions };
// store.ts
export type RunStatus = 'running' | 'waiting' | 'paused' | 'passed' | 'failed' | 'unknown' | 'no-better' | 'void';
export interface JudgeRun { id: string; kind: 'pilot' | 'exam'; round: number; createdAt: number; finishedAt: number | null; status: RunStatus;
  version: string; model: string; seed: number; plan: JudgePlan; rules: { pilot: typeof JUDGE.pilot; exam: typeof JUDGE.exam }; lockHash: string;
  usageBefore: string | null; usageAfter: string | null; note: string | null; score: JudgeScore | null }
export interface JudgeRecord { itemId: string; at: number; status: 'ok' | 'unusable'; answer: JudgeAnswer | null; errors: string[];
  guess: { symbol: string; year: number } | null; agyVersion: string; ms: number }
// service.ts
export function createJudgeService(deps: { store: CandleStore; judge: JudgeStore; findSymbol: (s: string) => SymbolConfig | undefined; agy: Agy;
  version: () => Promise<string>; usage: () => Promise<string | null>; model: string | undefined; now?: () => number; wait?: (ms: number) => Promise<void>; log?: (m: string) => void;
  rules?: { pilot: typeof JUDGE.pilot; exam: typeof JUDGE.exam };  // ค่าเริ่มต้น JUDGE
  markets?: () => Promise<JudgeMarket[]> }): JudgeService;         // ค่าเริ่มต้น: หาจากราคาใน store
```

ตาราง: `judge_runs(id TEXT PRIMARY KEY, created_at INTEGER, data TEXT)` · `judge_answers(run_id TEXT, item_id TEXT, at INTEGER, data TEXT, PRIMARY KEY(run_id, item_id))` · `judge_packets(run_id TEXT, item_id TEXT, prompt TEXT, PRIMARY KEY(run_id, item_id))` — สองตารางแรกเพิ่มใน `BACKUP.tables` ส่วน `judge_packets` ไม่สำรองเพราะใหญ่

| Route | ทำอะไร |
|---|---|
| `GET /api/judge` | โมเดล เวอร์ชัน การรันทั้งหมด ความคืบหน้า และเหตุผลที่ยังเริ่มไม่ได้ |
| `POST /api/judge/pilot` · `/exam` · `/pause` · `/resume` | เริ่ม พัก ทำต่อ (ตอบทันที งานทำเบื้องหลัง) |
| `GET /api/judge/runs/:id/items` | การ์ดของการรันที่จบแล้ว กำลังรัน = 409 · ของขั้นลองไม่มี R ราคาออก และเวลาออก |
| `GET /api/judge/runs/:id/prompt?item=` | ข้อความที่ AI เห็น |

กฎ:
- **เริ่มลอง:** มีโมเดล · ไม่มีงานค้าง · นับรอบลองหลังการสอบครั้งล่าสุดที่จบแล้ว ไม่เกิน 3 · สุ่มไม่ซ้ำกับทุกการรันก่อนหน้า
- **เริ่มสอบ:** การลองล่าสุดผ่านด้วยเวอร์ชันเดียวกัน และยังไม่เคยสอบด้วยเวอร์ชันนี้ (การสอบที่เป็น void เริ่มใหม่ได้ด้วยไม้ชุดใหม่)
- **ล็อก:** บันทึกการรันหลังสุ่มครบแล้วเท่านั้น `lockHash` = sha256 ของ version, model, seed, plan, rules · ก่อนคิดคะแนนตรวจซ้ำ ไม่ตรง → void
- **แต่ละไม้:** สร้าง packet ใหม่จากราคาในเครื่อง ทิศ ราคาเข้า SL TP ต้องตรงกับที่ล็อก ไม่ตรง → unusable "ราคาในเครื่องเปลี่ยนหลังล็อก" ไม่เรียก agy · เก็บ prompt → เรียก agy → ตรวจ → เก็บคำตอบ
- **ขั้นลอง:** ครบ 32 คำตอบแล้วจึงถาม `guessPrompt` แยกทีละไม้ · จบแล้วเก็บ `agy usage` ก่อนและหลัง และเวลาต่อครั้ง
- **agy ล่ม:** ไม้เดิมลอง 3 ครั้ง เว้น 30 วินาทีและ 2 นาที → พักไม้นั้นไว้แล้วลองไม้ถัดไป ไม้ถัดไปสำเร็จ = ไม้ที่พักเป็น unusable "agy ไม่ตอบ" · ไม้ถัดไปก็ล่ม = `waiting` ลองใหม่ทุก 30 นาที ไม่เกิน 12 ครั้ง (โควต้ารอบ 5 ชั่วโมง) แล้วเป็น `paused`
- **เปิด server:** การรันที่ค้าง `running` หรือ `waiting` เปลี่ยนเป็น `paused` ต้องกดทำต่อเอง
- **ไม้สำรองหมด** (`exhausted`) → void ทันทีพร้อมบอกชื่อท่า
- **คะแนน:** คิดเฉพาะตอนครบ 304 และ 904 · `score` ออกทาง API เมื่อจบแล้วเท่านั้น
- `index.ts`: คิวเดียว แผนสัปดาห์ priority 0 การสอบ 1 · `AGY_JUDGE_MODEL` แยกจาก `AGY_MODEL`
- หาไม้จากราคาจริงใช้ราว 2 นาที ต้องคืนจังหวะให้ server (`setImmediate`) ทุกก้อนของ `findCandidates`

- [ ] **Step 1: เขียนเทสต์** ฐานข้อมูล `:memory:` แท่งจำลอง 4 คู่ agy ปลอม `wait` ปลอม · ส่ง `rules` ขนาดเล็ก (สอบท่าละ 4 สำรอง 1 ดูครั้งแรกที่ 2) และ `markets` ที่คำนวณครั้งเดียวใน `beforeAll` เพื่อให้เทสต์เร็ว
```ts
it('ลองครบ: 32 คำตอบ แล้ว 32 คำเดา รายงานตรง และ API ไม่มี r เลย', ...)
it('ลองครบ 3 รอบแล้วเริ่มรอบที่ 4 ไม่ได้ · เริ่มสอบก่อนลองผ่านไม่ได้', ...)
it('กดเริ่มสองครั้งพร้อมกัน → 200 กับ 409 และมีการรันเดียว', ...)
it('ระหว่างสอบ GET /api/judge ไม่มี score, r หรือ exitPrice', ...)
it('คำตอบใช้ไม่ได้ → เรียก agy ครั้งเดียว แล้วใช้ไม้สำรอง', ...)
it('โควต้าหมด 4 ชั่วโมงแล้วกลับมา → จบครบ และไม่มีไม้ไหนมีคำตอบแล้วถูกเรียกซ้ำ', ...)
it('ไม้เดียวที่ agy ไม่ตอบ → unusable และไม่หยุดทั้งการสอบ', ...)
it('สร้าง service ใหม่กลางการสอบ → paused ไม่เรียก agy จนกดทำต่อ แล้วต่อจากเดิม', ...)
it('ราคาเปลี่ยนหลังล็อก → unusable และไม่เรียก agy', ...)
it('แก้ plan ในฐานข้อมูลหลังล็อก → void', ...)
it('ไม่ตั้งโมเดล → เริ่มไม่ได้พร้อมบอก AGY_JUDGE_MODEL · เปลี่ยนโมเดลกลางการสอบ → ทำต่อไม่ได้', ...)
it('ครบจุดดูครั้งแรกแล้ว gap ติดลบ → no-better และหยุดเรียก agy', ...)
it('ไม้สำรองของท่าหนึ่งหมด → void พร้อมชื่อท่า', ...)
it('สำรองแล้วกู้คืน ได้การรันและคำตอบครบ', ...)
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/server -- judge-service` → FAIL
- [ ] **Step 3: ย้ายต้นทุนไป `costs.ts`** แล้วรัน `npm test -w @zonedee/server -- practice` → PASS ตัวเลขเดิม
- [ ] **Step 4: เขียน `store.ts`, `service.ts`, routes และต่อสายใน `index.ts`**
- [ ] **Step 5: รันให้ผ่าน** `npm test -w @zonedee/server -- judge practice backup weekly` → PASS
- [ ] **Step 6: Commit** `feat(judge): run the pilot and the blind exam with pause and resume`

---

### Task 5: หน้าเว็บ

**Files:** Rename `views/BacktestView.tsx` → `views/StrategyTest.tsx` (รับ `modeSwitch: ReactNode`) · Create `views/BacktestView.tsx` (สลับโหมดแบบ `ReplayView` จำใน `zonedee:backtest-mode` เปิดมาเป็น "ทดสอบท่า"), `views/JudgeView.tsx`, `components/JudgeCard.tsx` · Modify `api.ts`

**Interfaces — Consumes:** routes ของ Task 4 · **Produces:** `fetchJudge`, `startJudge(kind)`, `pauseJudge`, `resumeJudge`, `fetchJudgeItems(runId)`, `fetchJudgePrompt(runId, itemId)`

- [ ] **Step 1: โหมดสลับ** "ทดสอบท่า | AI ตรวจไม้" หน้าทดสอบท่าเดิมทำงานเหมือนเดิมทุกปุ่ม
- [ ] **Step 2: แถบสถานะและปุ่ม** ลองก่อน → สอบ → ราคาสด (เขียนว่า "ยังไม่สร้าง") · ความคืบหน้า พัก ทำต่อ · ก่อนเริ่มบอกจำนวนครั้งที่จะเรียก AI (ลอง 64 · สอบ 904 ขึ้นไป) และว่าโควต้าใช้ร่วมกับงานอื่นใน agy · ปุ่มเริ่มสอบแสดงเวลาที่คาดจากขั้นลอง และต้องกดยืนยัน
- [ ] **Step 3: ผลลองและผลสอบ** ตารางขั้นลองตามแบบข้อ 7 · ตารางสามแถว (ท่าเดิมทั้งหมด / AI ให้เข้า / AI ให้ข้าม) ตัวเลขหลักพร้อมช่วง หมายเหตุ "เทียบในท่าเดียวกันแล้ว" กำไรหลังต้นทุน ผลแยกท่า และจำนวนครั้งที่สอบมาแล้ว · ข้อความผล: passed "คัดได้ดีกว่าสุ่ม" · unknown "ยังบอกไม่ได้" · no-better "ไม่เห็นว่าดีกว่า" · void "การสอบเป็นโมฆะ" พร้อมสาเหตุ
- [ ] **Step 4: การ์ดและตัวกรอง** เช็กลิสต์ 7 ข้อ (✓ ✕ ? มีคำกำกับ ไม่พึ่งสี) ข้อค้านที่แรงที่สุด คำตัดสิน ความมั่นใจ ผลจริง · กรองเข้า/ข้าม ท่า คู่ · แสดงทีละ 30 ใบ · ปุ่มดูกราฟใช้ `TradePreview` · ปุ่ม "AI เห็นอะไร" · การ์ดขั้นลองไม่มีผลและไม่มีปุ่มดูกราฟ
- [ ] **Step 5: ตรวจ** `npm run typecheck -w @zonedee/web` และ `npm run build` → ผ่าน · เปิดด้วยฐานข้อมูลชั่วคราว (`ZONEDEE_DB`) กับ agy ปลอม (`AGY_BIN`) ดูทุกสถานะทั้งสองธีม
- [ ] **Step 6: Commit** `feat(judge): AI review mode on the Backtest page`

---

### Task 6: เอกสาร ตรวจรวม และขั้นลองจริง

**Files:** Modify `docs/rules.md` (D23 และหมายเหตุ D18), `docs/roadmap.md` (Phase 23 ขั้นลองและสอบ), `README.md`, `CLAUDE.md` (โครงสร้าง และข้อยกเว้นของแบบข้อ 9), สถานะในแบบ · แก้บรรทัดเก่าใน rules.md ที่ยังบอกว่าท่า 4 AMD ยังไม่ได้เขียน

- [ ] **Step 1: เอกสาร** D23 ลอกจากแบบข้อ 6 และเกณฑ์ข้อ 7
- [ ] **Step 2: รันพร้อมกันสามงาน** `npm test` · `npm run typecheck` · `npm run build` → ผ่านทั้งหมด
- [ ] **Step 3: ตรวจกับราคาจริงแบบไม่เรียก AI** สุ่มชุดลองและชุดสอบจริงด้วย agy ปลอมบนสำเนาฐานข้อมูล: ครบ 32 และ 904 + 96 ไม้ ไม่มีคำใบ้ในทุก prompt และ `git status` ไม่มีไฟล์แปลก
- [ ] **Step 4: Commit และเปิด PR** `docs(judge): rules, roadmap and how to run the pilot`
- [ ] **Step 5: เจ้าของเลือกโมเดล** จาก `agy models` แล้วใส่ `AGY_JUDGE_MODEL` ใน `.env` เอง
- [ ] **Step 6: รันขั้นลองจริง 32 ไม้** (เรียก AI 64 ครั้ง) แล้ว **หยุด** รายงานเวลา โควต้า และผลเช็กทุกข้อให้เจ้าของ การสอบ 904 ไม้เริ่มเมื่อเจ้าของกดเท่านั้น
- [ ] **Step 7: หลังสอบจบ** เขียนผลตามจริงใน `docs/research/` ไม่ว่าผลเป็นแบบไหน (ทำเป็นงานแยกหลัง PR นี้)
