# แผนรายสัปดาห์โดย agy + Discord — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. เจ้าของสั่งให้สร้างต่อทันทีโดยไม่ต้องตรวจแผนนี้อีกรอบ

**Goal:** ได้แผนรายสัปดาห์ภาษาคนจาก agy ที่ผ่านตัวตรวจ เก็บเป็นโฟลเดอร์ ส่ง Discord และให้คะแนนย้อนหลังเทียบกับการเดา

**Architecture:** core มีฟังก์ชันให้คะแนนล้วน · `apps/server/src/weekly/` แยกไฟล์ตามหน้าที่ มี `service.ts` ร้อยเข้าด้วยกันและรับ agy / Discord / เวลา เป็น dependency · web หน้าเดียวอ่านจาก `/api/weekly`

**Tech Stack:** TypeScript strict, Express 5, node:sqlite, React 19, vitest — ไม่เพิ่ม dependency

**Spec:** `docs/superpowers/specs/2026-12-28-weekly-plan-design.md`

## Global Constraints
- ห้ามส่งคำสั่งซื้อขาย · ห้ามใช้ `--dangerously-skip-permissions` · ห้ามให้ agy เห็นค่าใน `.env`
- เวลา = UTC ms · เฉพาะแท่งที่ปิดแล้ว · ค่าที่จูนได้อยู่ใน config
- ลิงก์ webhook ห้ามหลุดใน log, API หรือ error
- แผนของ symbol ที่ออกแล้วและ review ที่ออกแล้วไม่ถูกเขียนทับ
- ห้าม push ขึ้น main

## Review Focus
- agy ตอบ `SUCCESS` แต่ไม่มี `structured_output` → ถือว่าล้มเหลวพร้อมสาเหตุ (Task 3)
- เปิดแอปวันจันทร์เช้า: แท่ง D1 หุ้นของวันจันทร์ต้องถูกนับ เพราะตลาดยังไม่เปิดตอนสร้างแผน (Task 4)
- MT5 ปิดอยู่: ทองถูกพัก ไม่ล็อกทั้งสัปดาห์ และไม่เรียก MT5 ซ้ำทุก 10 นาที (Task 4)
- ไฟล์ JSON ในโฟลเดอร์เสียหรือถูกแก้มือ → สัปดาห์อื่นยังดูได้ (Task 4)
- ส่ง Discord สำเร็จบางข้อความแล้วล้ม → บอกว่าไม่สำเร็จ แผนยังอยู่ (Task 4)

### Task 1: ให้คะแนนใน core
**Files:** Create `packages/core/src/weekly/scenario.ts`, `packages/core/test/weekly-scenario.test.ts` · Modify `packages/core/src/index.ts`, `docs/rules.md` (D17)
**Produces:** `WEEKLY_SCORE`, `scoreScenario(candles, scenario, complete)`, `guessHitRate(history, scenario, result, opts)`, `summarizeScores(rows)`
- [ ] เทสต์ทุกผลลัพธ์ (hit, failed, both→failed, not-triggered, unfinished, void, incomplete) ทั้งขาขึ้นและลง
- [ ] เทสต์ no-look-ahead: ผลที่จบแล้วไม่เปลี่ยนเมื่อเพิ่มแท่ง
- [ ] เทสต์ราคาเดินสุ่ม: อัตราถึงเป้าใกล้ `guessHitRate`
- [ ] เขียนโค้ด · รันผ่าน · commit

### Task 2: สัปดาห์ ข้อมูล และตัวตรวจ
**Files:** Create `apps/server/src/weekly/{config,types,week,facts,validate}.ts`, `apps/server/test/weekly-{week,validate}.test.ts`
**Produces:** `weekKey`, `weekStart`, `targetWeek`, `weekEnd`, `buildFacts`, `validateSymbolPlan`, `validateText`
- [ ] เทสต์ข้ามปี 2026-W53 → 2027-W01, เสาร์ 07:59/08:00 เวลาไทย
- [ ] เทสต์ราคาแต่ง, ลำดับผิด, คำชี้นำรวม "เน้นรอซื้อ", ตัวเลขยกเว้น
- [ ] เทสต์ facts ไม่ใช้แท่งที่ยังไม่ปิด และไม่มีข้อมูลพอร์ต
- [ ] เขียนโค้ด · รันผ่าน · commit

### Task 3: เรียก agy และ Discord
**Files:** Create `apps/server/src/weekly/{agy,prompt,discord,render}.ts`, `apps/server/test/weekly-io.test.ts`
**Produces:** `createAgy(opts).run(prompt, schema)`, `makeBatches`, `createDiscord(url, fetch).send(messages)`, `renderPlanMd`, `renderReviewMd`, `discordPlan`, `discordReview`
- [ ] เทสต์ด้วยโปรแกรมปลอม: สำเร็จ, ตอบว่าง, JSON เสีย, หมดเวลา, ไม่มีโปรแกรม, env ไม่มีค่าลับ
- [ ] เทสต์ Discord: 429, ลิงก์ไม่หลุด, ปิด mention, ไม่เกิน 2,000 ตัวอักษร
- [ ] เขียนโค้ด · รันผ่าน · commit

### Task 4: service, API
**Files:** Create `apps/server/src/weekly/{files,service}.ts`, `apps/server/test/weekly-service.test.ts` · Modify `app.ts`, `index.ts`, `.gitignore`, `.env.example`
**Produces:** `createWeeklyService(deps)`: `overview()`, `get(week)`, `generate({manual})`, `sendDiscord(week)`, `setAuto(on)`, `tick()`, `start()`, `stop()`
- [ ] เทสต์ flow เต็ม, เติมทีหลังโดยของเดิมไม่เปลี่ยน, จำกัดครั้ง, review รอ/ปิดผล, ส่งครั้งเดียว, Review Focus
- [ ] เขียนโค้ด · รันผ่าน · commit

### Task 5: หน้าเว็บ + เอกสาร + ลองจริง
**Files:** Create `apps/web/src/views/WeeklyView.tsx` · Modify `apps/web/src/{App.tsx,api.ts}`, `README.md`, `CLAUDE.md`, `docs/roadmap.md`
- [ ] หน้าเว็บตามข้อ 9 · typecheck · build · เทสต์ทั้งหมด
- [ ] รันกับข้อมูลจริง 1 ครั้งโดยไม่มี Discord แล้วเปิดดู · commit
