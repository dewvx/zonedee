# แก้เวลาของราคา ปุ่มจูน กฎ และเพิ่มตัวกรองต้นทุน Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ให้ราคาในเครื่องลงเวลาถูก ปุ่มจูนลองค่าที่บอกไว้จริง กฎตรงกับต้นฉบับ และข้ามไม้ที่ต้นทุนสูงเกิน

**Architecture:** แก้ตัวแปลงเวลาใน `mt5_export.py` แล้วมีสคริปต์แก้ราคาเก่าบน**สำเนา**ของฐานข้อมูล ตรวจก่อนสลับไฟล์ · core ตรวจค่าจูนกับ `ParamSpec` ของท่าและตัดไม้ต้นทุนสูงในตัวจำลอง · server กับ web แค่ส่งค่าและแสดงผล

**Tech Stack:** TypeScript strict, node:sqlite, Python (stdlib), React 19, vitest — ไม่เพิ่ม dependency

**Spec:** [docs/next-steps.md](../../next-steps.md) (ผลวัดและเหตุผล) · [รายงานเทียบต้นฉบับ](../../research/2026-12-source-review.md)

## Global Constraints

- **ห้ามแก้ `data/zonedee.sqlite` ตัวจริงจนกว่าเจ้าของจะสั่ง** เทสต์ใช้ `:memory:` หรือไฟล์ชั่วคราวเท่านั้น
- ห้ามบอกว่าแก้แล้วจะกำไร ตัวกรองแค่ลดการเสีย
- ไม่เปลี่ยนวิธีหาสัญญาณของท่าใดเลย งานนี้แก้ข้อมูล การจูน การคิดผล และเอกสาร
- เวลา UTC ms · ค่าที่จูนได้อยู่ใน config · core เป็นฟังก์ชันล้วนและมีเทสต์
- ห้าม commit อะไรจาก `data/research/` (repo เป็น public)
- แตก `fix/data-and-cost` จาก main ใช้ worktree ถ้ามีเครื่องมืออื่นทำงานอยู่ · ห้าม push เข้า main

## Review Focus

1. รันสคริปต์แก้เวลาซ้ำ: ต้องไม่เลื่อนอีกรอบ (Task 2)
2. ไฟดับหรือปิดหน้าต่างกลางทาง: ฐานข้อมูลเดิมต้องครบ (Task 2)
3. แอปยังเปิดอยู่ตอนสลับไฟล์: ปฏิเสธและไม่แตะอะไร (Task 2)
4. ผู้ใช้พิมพ์ค่าจูนที่ท่าไม่มี: บอกว่าค่าไหนผิด ไม่รันเงียบๆ (Task 3)
5. คู่ที่ไม่มีข้อมูล spread หรือ spread 0: ตัวกรองต้องไม่ตัดไม้ทิ้ง (Task 4)

---

### Task 1: แปลงเวลา MT5 ให้ถูก

**Files:** Modify `tools/mt5/mt5_export.py:56-85,155-190`, `tools/mt5/README.md` (หัวข้อ "เรื่องเวลา"), `packages/core/src/resample.ts`, `packages/core/test/resample.test.ts`, `apps/server/test/mt5-bridge.test.ts`, `apps/server/test/fixtures/fake-mt5/MetaTrader5.py` (คำอธิบาย)

**Produces:**
```python
LEGACY_UNTIL = datetime(2014, 6, 22, tzinfo=timezone.utc)
def eu_dst_active(utc: datetime) -> bool      # อาทิตย์สุดท้ายของ มี.ค. 01:00 UTC ถึงอาทิตย์สุดท้ายของ ต.ค. 01:00 UTC
def server_offset_hours(utc: datetime, symbol: str) -> int
# ก่อน LEGACY_UNTIL และไม่ใช่ทอง (ชื่อขึ้นต้น GOLD หรือ XAU): 2 ช่วง EU DST, 1 นอกช่วง · นอกนั้น: 3 / 2
def server_to_utc_seconds(server_ts: int, fixed_offset: float | None, symbol: str) -> int
def utc_to_server(dt: datetime, fixed_offset: float | None, symbol: str) -> datetime
```
```ts
export function isEuDst(timeMs: number): boolean; // packages/core/src/resample.ts ข้าง isUsDst (isUsDst ยังใช้กับเวลาปิดนิวยอร์กเหมือนเดิม)
```

- [ ] **Step 1: เขียนเทสต์** ตัว MT5 ปลอมแปลงไปกลับด้วยกฎเดียวกัน จึงจับกฎผิดไม่ได้ ให้เรียก `server_to_utc_seconds` ตรงๆ ผ่าน `python -c`

| symbol | เวลา server | ต้องได้ UTC |
|---|---|---|
| EURUSD | 2025-01-08 15:30 | 13:30 |
| EURUSD | 2025-03-12 14:30 | 12:30 |
| EURUSD | 2025-07-02 15:30 | 12:30 |
| EURUSD | 2025-10-29 14:30 | 12:30 |
| EURUSD | 2012-01-06 14:30 | 13:30 |
| EURUSD | 2012-03-15 13:30 | 12:30 |
| EURUSD | 2012-07-05 14:30 | 12:30 |
| EURUSD | 2014-06-17 14:30 | 12:30 |
| GOLD | 2014-06-17 15:30 | 12:30 |
| EURUSD | 2014-06-25 15:30 | 12:30 |

และ `isEuDst` ที่ขอบ: 2026-03-29 00:59:59 = false, 01:00 = true · 2026-10-25 00:59:59 = true, 01:00 = false
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/server -- mt5-bridge` และ `npm test -w @zonedee/core -- resample` → FAIL
- [ ] **Step 3: แก้สคริปต์ `isEuDst` และ README** `--offset` ยังแทนที่ทุกอย่างเหมือนเดิม
- [ ] **Step 4: รันให้ผ่าน** สองคำสั่งเดิม → PASS
- [ ] **Step 5: Commit** `fix(mt5): follow the server's European clock changes and its pre-2014 offset`

---

### Task 2: แก้ราคาเก่าในฐานข้อมูล

**Files:** Create `apps/server/src/mt5-time.ts`, `apps/server/src/fix-time-cli.ts`, `apps/server/test/mt5-time.test.ts` · Modify `package.json`, `apps/server/package.json` (คำสั่ง `fix-time`), `README.md`

**Consumes:** `isUsDst`, `isEuDst`, `resample`, `CandleStore`, `parentNative`

**Produces:**
```ts
export const TIME_FIX_ID = 'mt5-eu-clock-2026-12';
export const FIXABLE = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
/** ต้องบวกกี่ชั่วโมง = (isUsDst ? 3 : 2) − เวลา server จริง · คู่นอก FIXABLE = throw */
export function shiftHours(symbol: string, storedMs: number): 0 | 1 | 2;
/** แก้ในไฟล์ที่ส่งมา (สำเนา) · แก้ไปแล้ว = คืน already: true */
export function fixTimes(dbPath: string, o: { symbols: readonly SymbolConfig[]; log?: (m: string) => void }): { already: boolean; moved: Record<string, number> };
/** ข่าว 08:30 นิวยอร์กโผล่คลาดกี่ชั่วโมง แยกรายเดือน (−3..+1) */
export function clockCheck(dbPath: string, symbols: readonly string[]): { month: string; kind: 'same' | 'mismatch'; offset: number; days: number }[];
```

วิธีทำงาน:
- `npm run fix-time` = สร้างสำเนา `data/zonedee-fixed.sqlite` ด้วย `VACUUM INTO` แก้ในสำเนา แล้วพิมพ์ผลตรวจ **ไม่แตะตัวจริง** · `-- --check` = ตรวจอย่างเดียว · `-- --apply` = สลับไฟล์
- เลื่อน M1 ทีละสัปดาห์ (อาทิตย์ 12:00 ถึงอาทิตย์ 12:00 UTC) สัปดาห์ละหนึ่ง transaction: อ่าน ลบ แล้วใส่กลับด้วยเวลาใหม่ · ตลาดปิดคั่นอยู่ จึงไม่ชนสัปดาห์ถัดไป
- เลื่อนครบแล้วลบ TF ที่คำนวณจาก M1 ของสี่คู่ และสร้างใหม่จาก M1 ด้วยกฎเดียวกับ `ingest`
- บันทึก `TIME_FIX_ID` ในตาราง `data_fixes(id TEXT PRIMARY KEY, at INTEGER)` ใน transaction เดียวกับขั้นสุดท้าย สำเนาที่ทำไม่จบต้องเริ่มใหม่จากตัวจริง
- `--apply` ทำเมื่อ: สำเนาแก้ครบ ตรวจผ่าน แอปปิดอยู่ (วิธีเดียวกับ `restoreBackup`) และ M1 ล่าสุดของตัวจริงไม่ใหม่กว่าสำเนา · ย้ายตัวเดิมไป `data/backup/zonedee-before-time-fix.sqlite` ก่อน ห้ามเขียนทับไฟล์สำรองที่มีอยู่ สลับไม่สำเร็จต้องย้ายกลับ
- หุ้นและตารางของผู้ใช้ต้องเหมือนเดิมทุกแถว

- [ ] **Step 1: เขียนเทสต์** ด้วยไฟล์ชั่วคราว
```ts
it.each([['EURUSD', '2012-07-05T11:30Z', 1], ['EURUSD', '2012-03-15T10:30Z', 2], ['EURUSD', '2014-06-17T11:30Z', 1], ['XAUUSD', '2014-06-17T12:30Z', 0],
  ['EURUSD', '2014-06-25T12:30Z', 0], ['EURUSD', '2025-03-12T11:30Z', 1], ['XAUUSD', '2025-10-29T11:30Z', 1], ['EURUSD', '2025-07-02T12:30Z', 0]])('%s %s → +%i ชม.', ...)
it('จำนวนแท่ง M1 เท่าเดิม OHLCV เท่าเดิม และ H4/D1 ตรงกับ resample จาก M1 ใหม่', ...)
it('รันซ้ำ → already และเวลาไม่ขยับ', ...)
it('หยุดกลางทาง → ตัวจริงเหมือนเดิมทุกไบต์', ...)
it('แอปเปิดอยู่ หรือมีไฟล์สำรองชื่อเดิม → --apply ปฏิเสธและไม่แตะอะไร', ...)
it('หุ้น journal watchlist และ learn_answers ไม่เปลี่ยน', ...)
it('คู่นอกรายการ → throw พร้อมบอกให้ตรวจเวลาก่อน', ...)
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/server -- mt5-time` → FAIL
- [ ] **Step 3: เขียน `mt5-time.ts` และ CLI**
- [ ] **Step 4: รันให้ผ่าน** → PASS
- [ ] **Step 5: ลองบนสำเนาของฐานข้อมูลจริง** (`npm run fix-time` ไม่ใส่ `--apply`) ไฟล์ราว 2.5 GB ให้รันเบื้องหลัง · ผ่านเมื่อ `clockCheck` ของสี่คู่ได้ offset 0 อย่างน้อย 95% ของเดือนทั้ง same และ mismatch และสัปดาห์ 16–20 มิ.ย. 2014 ราคาทองกับ EURUSD สัมพันธ์กันสูงสุดที่เวลาเดียวกัน (วิธีใน `data/research/2026-12-source-review/scripts/dst5.ts`)
- [ ] **Step 6: Commit** `feat(data): repair stored MT5 times on a copy, then swap it in`

---

### Task 3: ปุ่มจูนที่ลองค่าจริง

**Files:** Modify `packages/core/src/backtest/grid-search.ts`, `packages/core/test/grid-search.test.ts`, `apps/web/src/components/TuneModal.tsx`, `apps/server/src/backtest-cli.ts:97-110`, `apps/server/src/backtest.ts`

**Produces:**
```ts
/** แปลงชนิดให้ตรง ParamSpec · throw เมื่อท่าไม่มีค่านั้น ค่าไม่อยู่ในตัวเลือก หรือนอกช่วง */
export function normalizeGrid(strategy: StrategyDef, grid: TuningGrid): TuningGrid;
/** เกิน max: เลือกกระจายเท่าๆ กันทั้งช่วง ไม่ตัดท้าย */
export function pickCombinations<T>(all: readonly T[], max: number): T[]; // ตัวที่ floor(i × all.length ÷ max)
```

ชุดค่าเริ่มต้นใหม่ (ทุกท่ามี `swingLength: [2, 3, 5]` และ `breakBy: ['close', 'wick']` ทุกชุดต้องไม่เกิน 150):

| ท่า | ค่า | ชุด |
|---|---|---|
| ema-cross | `emaFast` [9, 13] · `emaSlow` [21, 34, 55] · `rr` [1.5, 2, 3] | 108 |
| sk-fibo | `entryLevel` ['0.5', '0.618', '0.786'] · `tpExt` [1.618, 1.809, 2] | 54 |
| amd | `entryMode` ['limit', 'market'] · `tpMode` ['opposite_range', 'rr'] · `minRR` [1.5, 2] | 48 |
| fvg-sweep, ob-mss | `rr` [1.5, 2, 3] · `slBufferAtr` [0.05, 0.1, 0.2] | 54 |
| rbs-sbr | `rr` [1.5, 2, 3] · `entryMode` ['limit', 'market'] · `slBufferAtr` [0.1, 0.2] | 72 |
| bo-3tf, crt | `entryMode` ['limit', 'market'] · `slBufferAtr` [0.05, 0.1, 0.2] · `minRR` [1, 1.5, 2] | 108 |

ท่าที่ตั้งเป้าเป็น R คงที่ไม่ใส่ `minRR` เพราะเป้าสูงกว่าขั้นต่ำอยู่แล้ว ค่านั้นจึงไม่มีผล

`getDefaultTuningGrid` ที่ได้ชื่อท่าเป็นข้อความต้องหา `StrategyDef` เองและคืนชุดเดียวกัน · ลบ `case 'liquidity-sweep'` · `runGridSearch` เรียก `normalizeGrid` ก่อนเสมอ server ตอบ 400 พร้อมข้อความ

- [ ] **Step 1: เขียนเทสต์**
```ts
it.each(STRATEGIES.map((s) => s.id))('%s: ชุดเริ่มต้นใช้ได้ทุกค่า ไม่เกิน 150 และทุกค่าเปลี่ยนสัญญาณหรือผลจริง', ...)
it("sk-fibo entryLevel 0.618 (ตัวเลข) → '0.618'", ...)
it.each([['ema-cross', 'fast', 9], ['amd', 'entryMode', 'fvg'], ['sk-fibo', 'rr', 2]])('%s %s=%s → throw ชื่อค่า', ...)
it('432 ชุด จำกัด 150 → ครบทุก swingLength และ rr', ...)
it('ชื่อท่าเป็นข้อความ = ส่ง StrategyDef', ...)
```
- [ ] **Step 2: รันให้ไม่ผ่าน** `npm test -w @zonedee/core -- grid-search` → FAIL
- [ ] **Step 3: แก้ core แล้วให้ TuneModal กับ CLI ส่งค่าผ่าน `normalizeGrid`** และแสดงข้อผิดเป็นภาษาไทยในหน้าต่างจูน
- [ ] **Step 4: รันให้ผ่าน** core `grid-search` และ server `api` → PASS
- [ ] **Step 5: Commit** `fix(tune): reject values a strategy does not have and stop dropping combinations`

---

### Task 4: ตัวกรองต้นทุน

**Files:** Modify `packages/core/src/backtest/types.ts`, `engine.ts`, `run.ts`, `packages/core/test/backtest-engine.test.ts`, `apps/server/src/backtest.ts`, `backtest-cli.ts`, `alerts/store.ts`, `alerts/engine.ts`, `apps/server/test/alerts.test.ts`, `apps/web/src/api.ts`, หน้า Backtest และหน้าแจ้งเตือน

**Produces:**
```ts
export const COST_LIMIT = 0.1;               // spread ÷ ระยะเข้าถึง SL
BacktestOptions.maxCostRatio?: number;       // ไม่ส่งหรือ 0 = ไม่กรอง (ผลเดิมต้องไม่เปลี่ยน)
simulate(...): { trades; skipped; skippedCost: number } // skippedCost เป็นส่วนหนึ่งของ skipped
BacktestResult.skippedCost: number;
AlertRule.skipHighCost: boolean;             // กฎใหม่ = true · กฎเดิมที่ไม่มีค่านี้ = false
```

กฎ:
- limit: เช็กจากราคา limit ก่อนตั้งรอ เกิน = ไม่ตั้ง และไม่จองช่อง · market: เช็กที่ราคาเปิดแท่งถัดไป เกิน = ไม่เข้า
- เท่ากับ 10% พอดี = เข้าได้
- `randomBaseline` สุ่มจากไม้ที่ผ่านตัวกรองแล้ว และไม่กรองซ้ำ
- หน้า Backtest มีช่อง "ข้ามไม้ที่ต้นทุนเกิน (% ของระยะ SL)" เปิดมาเป็น 10 ใส่ 0 = ปิด ใช้กับรันท่าเดียว เทียบทุกท่า จูน walk-forward และหลายคู่ · แสดง "ข้ามเพราะต้นทุน N ไม้" · CLI `--max-cost 10` ไม่ใส่ = ไม่กรอง
- แจ้งเตือนของท่า: เพิ่มบรรทัด "ต้นทุน spread ราว x% ของระยะ SL" ใช้ `TYPICAL_SPREAD_POINTS` · `skipHighCost` และเกิน 10% = ไม่แจ้ง · ไม่รู้ spread = แจ้งตามปกติและไม่ใส่บรรทัดนี้
- ข้อความช่วยข้างช่อง: "ช่วยให้เสียน้อยลง ไม่ได้ทำให้ท่ากำไร"

- [ ] **Step 1: เขียนเทสต์** ค่าขอบ 10% ทั้ง limit และ market · limit ที่ถูกกรองไม่บังสัญญาณถัดไป · ไม่ส่งค่า = ผลเท่าเดิมทุกตัวเลข · spread 0 ไม่ตัดไม้ · กฎแจ้งเตือนเดิมยังแจ้ง
- [ ] **Step 2: รันให้ไม่ผ่าน** core `backtest-engine` และ server `alerts` → FAIL
- [ ] **Step 3: เขียนโค้ด core → server → web**
- [ ] **Step 4: รันให้ผ่าน** แล้วเปิดหน้า Backtest กับแจ้งเตือนทั้งสองธีมด้วยฐานข้อมูลชั่วคราว
- [ ] **Step 5: Commit** `feat(backtest): skip trades whose spread eats too much of the stop`

---

### Task 5: กฎและเอกสารให้ตรงต้นฉบับ

**Files:** Modify `docs/rules.md`, `.claude/skills/technical-analysis/SKILL.md`, `docs/roadmap.md`, `README.md`, `CLAUDE.md`, `docs/research/2026-12-source-review.md`

แก้ `docs/rules.md` (อ้างหน้าต้นฉบับสั้นๆ ไม่คัดลอกข้อความยาว):

| จุด | แก้เป็น |
|---|---|
| OC | สองแท่ง**สีเดียวกัน**ต่อกัน เขียวคู่ = buy แดงคู่ = sell ยังไม่มี detector |
| โครงหน้า 8 | ต้นฉบับ: BOS ทิศเดิม → CHoCH/MSS → รอย่อ · โค้ด (`ltfConfirm`) ใช้ CHoCH → BOS ทิศใหม่ ซึ่ง**เราตีความเอง** |
| ท่า 1 | เส้นอยู่ที่รอยต่อเนื้อ เข้าที่ RBS ใหม่ของ TF เล็ก SL ใต้เนื้อของการย่อ เป้าที่ต้นขา |
| ท่า 3 | SL ที่เส้น BOS ("BO3" คือ BOS พิมพ์ผิด) เป้าที่ต้นขา |
| ท่า 4 | ต้นฉบับไม่กำหนดช่วงเวลา และต้องเกิด MSS · ช่วงเอเชียเราตั้งเอง |
| ท่า 5 | ต้นฉบับเข้าตอนกลับตัวหลัง BOS และ OB เป็น**เป้า** |
| ท่า 6 | MSS เกิดภายในแท่งใหญ่ที่กวาดได้ · "ตีโดนเนื้อ" = ลากเส้นที่เนื้อ |
| ท่า 7, 8 | ต้องทะลุเส้นก่อนแล้วกลับมาทดสอบ ตัวอย่างใช้ H1 |
| Bo 3 TF | กรอบเล็กต้องซ้อนกรอบใหญ่ เป้าคือกรอบกลางอันแรก · โค้ดยังไม่เช็ก |
| sk Fibo | แยกสองเทคนิค: ส่วนขยายวัดจากก้นของการย่อ กรอบ 0.5–0.667 · buy1/buy2 เป้ายอดเดิม ใช้คู่กับ Bo |
| บรรทัด "ยังไม่ได้เขียน: ท่า 4 AMD" | ลบ AMD ออก และเพิ่มแถว `amd` ในตารางท่าที่เขียนแล้ว |
| ตาราง D | **D24** ตัวกรองต้นทุน 10% · **D25** เวลา server ของ MT5 · **D26** จุดที่โค้ดตั้งใจต่างจากต้นฉบับ (D23 จองไว้ให้ AI ตรวจไม้) · D5 เพิ่มคำถามเรื่องไส้หรือเนื้อ |

- [ ] **Step 1: แก้เอกสารทั้งหมด** รวมคำสั่ง `fix-time`, `--max-cost` และ Phase ใหม่ใน roadmap
- [ ] **Step 2: รันพร้อมกันสามงาน** `npm test` · `npm run typecheck` · `npm run build` → ผ่านทั้งหมด
- [ ] **Step 3: Commit และเปิด PR** `docs(rules): separate what the sources say from what we chose`

---

### Task 6: ใช้กับข้อมูลจริง (หลังเจ้าของ merge และสั่ง)

- [ ] **Step 1: ขออนุญาตเจ้าของ** บอกว่าจะสลับฐานข้อมูล ใช้พื้นที่เพิ่มราว 5 GB ของเดิมเก็บไว้ และต้องปิดแอป
- [ ] **Step 2: รัน** `npm run fix-time` ดูผลตรวจ แล้ว `npm run fix-time -- --apply`
- [ ] **Step 3: เทียบกับ MT5** เมื่อเจ้าของเปิด MT5 ดึงสามช่วงด้วย `mt5_export.py` ใหม่: EURUSD 5 ก.ค. 2012, EURUSD 12 มี.ค. 2025, GOLD 29 ต.ค. 2025 · เวลาและ OHLC ต้องตรงกับในฐานข้อมูล
- [ ] **Step 4: วัดใหม่** 8 ท่าเดิมบน M5, M15, H1 ทั้งแบบไม่กรองและกรอง 10% ด้วย `data/research/2026-12-source-review/scripts/real.ts` (28 งานย่อย รันพร้อมกัน 8 งาน ราว 4 นาที) เขียนผลเพิ่มใน `docs/research/2026-12-source-review.md` โดยไม่ลบตัวเลขเดิม
- [ ] **Step 5: อัปเดต `docs/next-steps.md`** แล้วถามเจ้าของว่าจะทำงาน 2 หรืองาน 3 ก่อน
