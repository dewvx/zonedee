# ตัวเลขหน้าลงทุน Implementation Plan

**Goal:** กำไร ขาดทุน และยอดซื้อต่อเดือนในหน้าลงทุนถูกต้อง และกรอกผิดแล้วแอปทัก

**Architecture:** core ตรวจต้นทุนเทียบราคาจริง (ฟังก์ชันล้วน) · server เก็บหน่วยเงิน อัตราแลกเงิน และดึงราคาเมื่อเก่า · web เป็นฟอร์มที่บอกค่าที่จะบันทึกก่อน

**Spec:** docs/superpowers/specs/2026-12-28-invest-page-design.md ส่วน A เท่านั้น (เจ้าของเลือก 28 ธ.ค. 2026)

## Global Constraints
- แอปไม่แก้ตัวเลขของผู้ใช้เอง · รายการเดิมอ่านได้เหมือนเดิม
- ต้นทุนเก็บเป็นดอลลาร์ต่อหุ้นเสมอ · DCA เก็บในหน่วยที่กรอก · แปลงไม่ได้ต้องบอก

## Review Focus
1. ต้นทุนเก่าที่เคยเป็นราคาจริง: ไม่ทัก หรือทักครั้งเดียว (Task 1)
2. ยอด DCA เดิมไม่มีหน่วย: ถามก่อน ไม่เดา (Task 2, 3)
3. ดึงอัตราแลกเงินไม่ได้: หน้าใช้ต่อได้ ไม่ตัดยอดบาททิ้งเงียบๆ (Task 2, 3)
4. วันหยุดตลาด: ไม่ดึงราคาซ้ำทุกครั้งที่เปิดหน้า (Task 2)
5. กด "แก้" แล้วบันทึกโดยไม่เปลี่ยนอะไร: ต้นทุนเท่าเดิม (Task 3)

### Task 1: core
**Files:** Create `packages/core/src/scan/cost-check.ts` และเทสต์ · **Produces:** `checkCost(input, d1, now)`, `COST_CHECK`
- [x] เทสต์จากสองกรณีจริง แล้วเขียนโค้ดจนผ่าน

### Task 2: server
**Files:** Create `apps/server/src/fx.ts`, `test/invest.test.ts` · Modify `watchlist.ts`, `app.ts`, `index.ts`, `fetchers/yahoo.ts`
**Produces:** `WatchItem.costAt/costConfirmed/dcaCurrency`, `WatchRow.costIssue` · `GET/PUT /api/fx` · `POST /api/watchlist/refresh { auto }`
- [x] เทสต์ แล้วเขียนโค้ดจนผ่าน

### Task 3: หน้าเว็บ
**Files:** Create `components/WatchForm.tsx`, `components/WatchIssues.tsx`, `money.ts` · Modify `WatchlistView.tsx`, `api.ts`
- [x] ฟอร์ม คำเตือน จัดพอร์ตเป็นบาท และอัตราแลกเงิน

### Task 4: เอกสารและตรวจจริง
- [x] ลองบนฐานข้อมูลชั่วคราวทั้งสองธีม · test, typecheck, build
