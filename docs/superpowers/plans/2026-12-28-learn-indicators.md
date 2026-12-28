# บทเรียนเส้นเฉลี่ย RSI และ ATR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เพิ่ม 3 บทที่สอนตัวเลขที่แผนสัปดาห์ใช้ พร้อมโจทย์จากราคาจริงและปุ่มจากศัพท์ในแผน

**Architecture:** ตัวออกโจทย์เป็นฟังก์ชันล้วนใน core ใช้ `sma` / `rsi` / `atr` เดิม · server แค่เลือก D1 · web เพิ่มเส้นโค้งและช่องล่างให้ `CandleChart`

**Tech Stack:** TypeScript, React 19, Lightweight Charts v5 (panes), vitest

**Spec:** docs/superpowers/specs/2026-12-28-learn-indicators-design.md (เจ้าของอนุมัติ 28 ธ.ค. 2026)

## Global Constraints
- ห้ามถามว่าราคาจะขึ้นหรือลง · ไม่ใช้แท่งในอนาคต · ข้อก้ำกึ่งข้าม
- ค่าตัดสินทั้งหมดอยู่ใน `LEARN` · SMA 50/200, RSI 14, ATR 14 ตรงกับแผน
- ความคืบหน้าเดิมใช้ชื่อบท ห้ามเปลี่ยนชื่อเดิม · หน้าอื่นที่ใช้ `CandleChart` ต้องเหมือนเดิม

## Review Focus
1. RSI ต่ำกว่า 28 หายาก: ต้องไม่หล่นไปกราฟจำลอง (Task 1)
2. เส้น SMA200 ต้องคิดจากแท่งก่อนหน้าที่ไม่แสดง และเต็มทั้งจอ (Task 1)
3. วันที่มีช่องว่างราคา: ห้ามถามความกว้างแท่ง เพราะตาเห็นไม่ตรงกับ ATR (Task 1)
4. ไปข้อต่อไปหลังเฉลย RSI: ช่องล่างต้องหายไป (Task 2 ตรวจด้วยตา)
5. ศัพท์ "เส้นค่าเฉลี่ย" ในแผนต้องพาไปบทใหม่ (Task 3)

### Task 1: ตัวออกโจทย์
**Files:** Create `packages/core/src/learn/indicator-questions.ts` · Modify `types.ts`, `config.ts`, `index.ts`, `chart-questions.ts`, `calc-questions.ts`, `apps/server/src/learn.ts` · Test `packages/core/test/learn.test.ts`

**Produces:** `LessonId` เพิ่ม `sma | rsi | atr` · `LearnDraw` เพิ่ม `{ kind: 'curve'; values; label; tone }` และ `{ kind: 'pane'; values; levels; min; max; label; tone }` (values ยาวเท่า `chart.candles`) · `smaQuestion`, `rsiQuestion`, `atrQuestion` `(variant, q, rng)`

- [x] เทสต์เฉลยเทียบ `sma` / `rsi` / `atr` ตรงๆ ข้อก้ำกึ่ง และ Review Focus 1–3 แล้วเขียนโค้ดจนผ่าน

### Task 2: วาดบนกราฟ
**Files:** Modify `CandleChart.tsx`, `LessonChart.tsx`

**Produces:** props `curves?: ChartCurve[]`, `pane?: ChartPane`

- [x] เส้นโค้งบนกราฟราคา และช่องล่างพร้อมเส้นระดับ ไม่ส่งค่า = เหมือนเดิม

### Task 3: เนื้อหาและทางเข้า
**Files:** Create `lessons/12-sma.ts`, `13-rsi.ts`, `14-atr.ts` · เลื่อนไฟล์เดิมเป็น `15-plan`, `16-stock`, `17-proof` · Modify `lessons/index.ts`, `types.ts`, `LearnView.tsx`, `terms.ts`, `PlanChart.tsx`

- [x] 5 ส่วน 17 บท · ศัพท์ในแผน W53 พาไปถูกบททุกคำ

### Task 4: เอกสารและตรวจจริง
- [x] ผลวัดใน `docs/research/`, D19, roadmap, README, CLAUDE.md
- [x] ออกโจทย์จริงแบบละ 200 ครั้ง ดูด้วยตาทั้งสองธีม แล้วรัน test, typecheck, build
