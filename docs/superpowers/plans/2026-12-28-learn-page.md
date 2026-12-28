# หน้าเรียนรู้ — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. เจ้าของสั่งให้สร้างครบ 14 บทต่อทันที

**Goal:** หน้าเรียนรู้ 14 บท โจทย์จากกราฟจริงที่แอปออกและตรวจเอง พร้อมความคืบหน้า

**Architecture:** core ออกโจทย์จากแท่งเทียน (ฟังก์ชันล้วน เฉลยอยู่ในโจทย์) · server เลือกช่วงราคาแบบสุ่ม เรียก core และเก็บผลใน SQLite · web แสดงบทเรียน ให้ตอบ ตรวจด้วย `checkAnswer` ของ core แล้วส่งผลไปเก็บ

**Tech Stack:** TypeScript strict, Express 5, node:sqlite, React 19, vitest — ไม่เพิ่ม dependency

**Spec:** `docs/superpowers/specs/2026-12-28-learn-page-design.md`

## Global Constraints
- ห้ามถามว่าราคาจะขึ้นหรือลง · เฉลยมาจาก detector เดิมด้วยค่าตั้งต้น · ใช้แท่งถึงจุดตัดเท่านั้น
- ระยะวัดเป็น × ATR และอยู่ใน `LEARN` (config) · เวลา UTC ms · สีใช้โทเคนของธีม

## Review Focus
- คลิกนอกแท่งที่ระบายสี (บท 2) → ไม่นับว่าตอบ
- ตอบ lot มากกว่าที่คิดได้แม้นิดเดียว → ผิด · lot ต่ำกว่าขั้นต่ำ → คำตอบคือ 0
- ไม่มีข้อมูลในเครื่อง → ใช้กราฟจำลองและบอกว่าเป็นกราฟจำลอง
- พิมพ์คำตอบว่างหรือไม่ใช่ตัวเลข → เตือน ไม่นับ
- กดตอบซ้ำเร็วๆ → บันทึกครั้งเดียว

### Task 1: core — ออกโจทย์และตรวจ
**Files:** `packages/core/src/learn/{config,types,trend,chart-questions,calc-questions,streak,progress,index}.ts`, `packages/core/test/learn.test.ts`, `docs/rules.md` (D18)
**Produces:** `LESSON_IDS`, `VARIANTS`, `makeQuestion(lesson, variant, input, rng)`, `checkAnswer(q, value)`, `trendOf`, `simulateStreak`, `streakOdds`, `lessonState`, `pickDaily`
- [ ] เทสต์กราฟทำมือ ข้อกำกวม ไม่แอบดูอนาคต เฉลยตรง detector และทุก variant ออกได้จริง · เขียนโค้ด · commit

### Task 2: server — เลือกช่วงราคา เก็บผล
**Files:** `apps/server/src/learn.ts`, `apps/server/src/weekly/facts.ts` (แยก `forexDays` ให้ใช้ร่วม), `app.ts`, `index.ts`, `apps/server/test/learn.test.ts`
**Produces:** `GET /api/learn`, `GET /api/learn/question?lesson&variant&seed`, `GET /api/learn/daily`, `POST /api/learn/answers`

### Task 3: web — เนื้อหาและหน้า
**Files:** `apps/web/src/learn/lessons/*.ts` (14 บท), `apps/web/src/learn/{LessonChart,Exercise,StreakLab}.tsx`, `apps/web/src/views/LearnView.tsx`, `App.tsx`, `WeeklyView.tsx`, `ReplayView` ไม่แตะ

### Task 4: ตรวจจริง
- [ ] ดูโจทย์จริงด้วยตาแบบละ 10 ข้อ · เปิดครบทุกบท · เทสต์ทั้งหมด · เอกสาร · commit
