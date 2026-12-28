# แผนสัปดาห์บนกราฟ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** แต่ละการ์ดในหน้าแผนมีกราฟแท่งวันที่ตรงกับแผน พร้อมสามเส้น ที่มาของราคา สัดส่วน และสถานะ

**Architecture:** server เตรียมทุกอย่างใน `weekly/chart.ts` จากไฟล์แผนที่ล็อกแล้วกับราคาใน DB (อ่านอย่างเดียว) · web วาดด้วย `CandleChart` เดิมผ่าน `PlanChart`

**Tech Stack:** TypeScript, Express 5, node:sqlite, React 19, Lightweight Charts v5, vitest

**Spec:** docs/superpowers/specs/2026-12-28-plan-chart-design.md (เจ้าของอนุมัติ 28 ธ.ค. 2026)

## Global Constraints
- ไม่เขียนไฟล์ใน `weekly/` ไม่สั่งดึงราคา และไม่เรียก agy จาก route กราฟ
- ห้ามใช้กราฟจำลอง · ใช้แท่งที่ปิดแล้วเท่านั้น · เวลา UTC ms
- สถานะใช้ `scoreScenario` (D17) ไม่เขียนกฎใหม่
- จำนวนแท่ง 60 อยู่ใน `WEEKLY.chartBars`
- หน้าอื่นที่ใช้ `CandleChart` ต้องทำงานเหมือนเดิม · สีใช้โทเคนของธีม

## Review Focus
1. เปิดแผนเก่าหลายสัปดาห์ให้หลัง: กราฟต้องจบวันศุกร์ของสัปดาห์นั้น (Task 1)
2. แท่งวันปิดระหว่างที่ agy กำลังเขียน: ต้องอยู่หลังเส้น "สร้างแผน" เพราะ AI ไม่เห็น (Task 1)
3. ไส้ทะลุเส้นเริ่มนับแต่ปิดไม่ผ่าน หรือแท่งยังไม่ปิด: ยังไม่เริ่มนับ (Task 1)
4. symbol ถูกลบออกจากแอป หรือ `data.json` เสีย: หน้าแผนยังอ่านได้ (Task 1)
5. หมุนล้อเมาส์บนกราฟเล็ก: หน้าต้องเลื่อนต่อ ไม่ใช่ซูมกราฟ (Task 2 ตรวจด้วยตา)

### Task 1: ฝั่ง server

**Files:** Create `apps/server/src/weekly/chart.ts`, `apps/server/test/weekly-chart.test.ts` · Modify `weekly/config.ts`, `weekly/files.ts`, `weekly/service.ts`, `app.ts`

**Produces:**
- `priceSource(price: number, f: SymbolFacts): string | null`
- `rewardRatio(s: WeeklyScenario): number`
- `scenarioState(bars, s, { ended, reviewed }): { state: PlanState; final: boolean }`
- `buildPlanChart({ store, cfg, plan, facts, review, week, now }): PlanChart`
- `WeeklyFiles.facts(week)`, `service.chart(week, symbol)`, `GET /api/weekly/:week/chart/:symbol`

- [x] เทสต์: ที่มาของราคาครบทุกแบบ ลำดับก่อนหลัง และหาไม่เจอ = null
- [x] เทสต์: สัดส่วนฝั่งขึ้น ฝั่งลง และต่ำกว่า 1
- [x] เทสต์: สถานะครบทุกแถวในตารางข้อ 4 ของแบบ
- [x] เทสต์: Review Focus 1–4 และไฟล์ใน `weekly/` ไม่เปลี่ยน
- [x] รันให้ไม่ผ่านก่อน แล้วเขียนโค้ดจนผ่าน: `npm test -w @zonedee/server -- weekly`
- [x] Commit

### Task 2: กราฟกับสามเส้น

**Files:** Create `apps/web/src/components/PlanChart.tsx` · Modify `CandleChart.tsx`, `OverlayPrimitive.ts`, `api.ts`, `WeeklyView.tsx`

**Consumes:** `PlanChart` จาก route ใน Task 1
**Produces:** `CandleChart` props `fitPrices?: number[]`, `wheel?: boolean` (default true) · `OverlayItem` kind `'vline'` · `fetchWeeklyChart(week, symbol)`

- [x] `fitPrices` รวมราคาเข้าไปในช่วงแกนราคา ไม่ส่งค่า = ไม่ติดตั้งอะไรเพิ่ม
- [x] เลือกฝั่ง เส้นสามเส้นพร้อมชื่อ เส้นตั้ง "สร้างแผน" โหลดเมื่อเลื่อนถึง
- [x] ไม่มีแท่งหรือโหลดไม่ได้ = กล่องข้อความเงื่อนไขแบบเดิม
- [x] เปลี่ยนชื่อปุ่มเป็น "เปิดหน้ากราฟเต็ม"

### Task 3: ข้อมูลใต้กราฟ

**Files:** Modify `PlanChart.tsx`

- [x] ตารางสามราคาพร้อมที่มาและวิธีนับ สัดส่วนพร้อมคำเตือนเมื่อต่ำกว่า 1 สถานะ และราคาล่าสุดพร้อมเวลา
- [x] ปุ่ม "อัปเดตราคา" (`triggerFetch` เดิม) และ "ดูเพิ่ม" 3 ปุ่ม ปิดไว้ก่อน ใช้ตัวเลขจาก `data.json`
- [x] typecheck และ build ผ่าน แล้ว commit

### Task 4: เอกสารและตรวจจริง

- [x] `docs/roadmap.md` (Phase 16), `docs/rules.md` (หมายเหตุ D17), `CLAUDE.md`, สถานะในแบบ
- [x] เปิดดู 6 ตัว 12 เงื่อนไข ทั้งธีมมืดและสว่าง และหน้ากราฟ Replay เรียนรู้
- [x] `npm test`, `npm run typecheck`, `npm run build` ผ่าน แล้ว commit
