# ฝึกเทรดเป็นขั้น Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** โหมดฝึกเทรด 4 ขั้นในหน้า Replay ที่คิดต้นทุนจริงและเก็บลง Journal แยกจากไม้จริง

**Architecture:** core คิดข้อเท็จจริง โยนเหรียญ และสรุปคะแนน · server สุ่มจุด ซ่อนอนาคต คิดผลด้วย `simulateSignal` และบันทึกในคำขอเดียว · web แยกแบบเร็วเดิมออก แล้วเพิ่มหน้าฝึก

**Tech Stack:** TypeScript, Express 5, node:sqlite, React 19, vitest

**Spec:** docs/superpowers/specs/2026-12-28-practice-trading-design.md (เจ้าของอนุมัติ 28 ธ.ค. 2026)

## Global Constraints
- ราคาหลังจุดหยุดส่งให้หลังยืนยันเท่านั้น · ห้ามใช้กราฟจำลอง · ห้ามส่งคำสั่งไปโบรกเกอร์
- XAUUSD, EURUSD, GBPUSD, USDJPY · H1, H4, D1 (ค่าเริ่มต้น H4) · ทุนฝึก $10,000 เสี่ยง 1%
- ไม่มีข้อความตัดสินว่าถูกหรือผิดจากผลแพ้ชนะ · ค่าทั้งหมดอยู่ใน `PRACTICE`
- รายการ Journal เดิมถือเป็นของจริง · แบบเร็วต้องทำงานเหมือนเดิม

## Review Focus
1. กดยืนยันสองครั้งเร็วๆ: ได้รายการเดียว (Task 2)
2. ราคาเปิดแท่งถัดไปกระโดดข้าม SL: ไม่ได้เข้า ไม่นับคะแนน (Task 1)
3. แก้ไม้ฝึกผ่านหน้า Journal: ราคาและผลต้องไม่เปลี่ยน (Task 2)
4. ไม้ฝึกจากกราฟปี 2018 ในปฏิทิน: อยู่วันที่ฝึก (Task 1)
5. ทุนไม่พอเปิดไม้เล็กสุด: บอกให้รู้และฝึกต่อได้ (Task 2, 3)

### Task 1: core
**Files:** Create `packages/core/src/practice/index.ts`, `packages/core/test/practice.test.ts` · Modify `journal/calendar.ts`, `index.ts`

**Produces:** `PRACTICE`, `PRACTICE_REASONS`, `PracticeRecord`, `practiceFacts(candles, order)`, `scorePractice(candles, index, order, opts)`, `practiceSummary(rows)`, `TradeCalendarItem.calendarTime?`

- [x] เทสต์คิดมือ แล้วเขียนโค้ดจนผ่าน

### Task 2: server
**Files:** Create `apps/server/src/practice.ts`, `apps/server/test/practice.test.ts` · Modify `journal.ts`, `app.ts`, `index.ts`

**Produces:** `GET /api/practice` (สรุป) · `GET /api/practice/round?symbol&tf` · `POST /api/practice` `{ id, decision, reasons, note, sl, tp, balance }` → `{ entry, future, summary }` · `JournalEntry.kind`, `JournalEntry.practice`

- [x] เทสต์กันเห็นอนาคต กันซ้ำ และแยกของจริง แล้วเขียนโค้ดจนผ่าน

### Task 3: หน้าฝึก
**Files:** Rename `views/ReplayView.tsx` → `views/QuickReplay.tsx` · Create `views/ReplayView.tsx` (สลับโหมด), `views/PracticeView.tsx` · Modify `App.tsx`, `LearnView.tsx`, `api.ts`

- [x] 4 ขั้น เฉลย ข้อเท็จจริง และสรุปคะแนน

### Task 4: Journal
**Files:** Create `components/PracticeEntry.tsx` · Modify `JournalView.tsx`, `JournalCalendar.tsx`, `TradePreview.tsx`

- [x] สลับ "ของจริง | ฝึก" สถิติ ปฏิทิน และรายการแยกกัน

### Task 5: เอกสารและตรวจจริง
- [x] D20, roadmap, README, CLAUDE.md · ฝึกจริง 10 ไม้ทั้งสองธีม · test, typecheck, build
