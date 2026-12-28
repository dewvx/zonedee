# ฝึกหุ้น Implementation Plan

**Goal:** ฝึกตัดสินใจซื้อหุ้นด้วย 4 ขั้นเดิม โดยไม่รู้ชื่อหุ้น คิดค่าธรรมเนียม Dime และเทียบกับการซื้อมั่ว

**Architecture:** core คิดค่าธรรมเนียม ขนาดไม้ และซื้อมั่ว โดยไม่แตะตัวจำลอง · server สุ่มหุ้น จำชื่อกับวันที่ไว้เอง แล้วเฉลยพร้อมผล · web ใช้หน้าฝึกเดิม เพิ่มตัวเลือกตลาด

**Spec:** docs/superpowers/specs/2026-12-28-practice-stocks-design.md (เจ้าของอนุมัติ 28 ธ.ค. 2026)

## Global Constraints
- ก่อนยืนยัน ห้ามส่งชื่อหุ้น วันที่จริง หรือราคาหลังจุดหยุด
- ผลและคะแนนของทองกับค่าเงินต้องเท่าเดิม · ค่าทั้งหมดอยู่ใน `PRACTICE_STOCK`

## Review Focus
1. ข้อความผิดพลาดก่อนยืนยันหลุดชื่อหุ้น (Task 2)
2. เปิดแอปใหม่ระหว่างทำข้อ: บอกให้เริ่มใหม่ ส่วนข้อที่ยืนยันแล้วส่งซ้ำได้ผลเดิม (Task 2)
3. SL แคบจนต้องใช้เงินเกินทุน: ซื้อเท่าที่มีและบอก (Task 1, 3)
4. ราคาเปิดกระโดดข้าม SL: เสียเกิน 1R และบอกสาเหตุ (Task 1, 3)
5. ดูไม้หุ้นรายวันบนกราฟจาก Journal: แท่งต้องตรงวัน (Task 3)

### Task 1: core
**Files:** Create `packages/core/src/practice/stock.ts`, `packages/core/test/practice-stock.test.ts` · Modify `practice/index.ts`

**Produces:** `PRACTICE_STOCK`, `stockFee(buy, sell)`, `stockSize(balance, entry, sl)`, `stockStarts(candles, tf)`, `scoreStockPractice(candles, index, order, tf, random)`, `PracticeRecord.market?`, `practiceMarket(record)`

- [x] เทสต์คิดมือ แล้วเขียนโค้ดจนผ่าน

### Task 2: server
**Files:** Modify `apps/server/src/practice.ts`, `app.ts`, `index.ts` · Create `apps/server/test/practice-stock.test.ts`

**Produces:** `GET /api/practice?market` · `GET /api/practice/round?market=stock&tf` · `POST /api/practice` เพิ่ม `reveal { symbol, name, candles }`

- [x] เทสต์ไม่หลุดคำตอบ ยืนยันซ้ำ เปิดแอปใหม่ และแยกคะแนน แล้วเขียนโค้ดจนผ่าน

### Task 3: หน้าเว็บ
**Files:** Modify `PracticeView.tsx`, `PracticeEntry.tsx`, `CandleChart.tsx` (`hideTime`), `JournalView.tsx`, `api.ts`

- [x] เลือกตลาด เฉลยชื่อ เงินที่ใช้ และตัวกรองใน Journal

### Task 4: เอกสารและตรวจจริง
- [x] D21, roadmap, README, CLAUDE.md · ฝึกจริงอย่างน้อย 10 ข้อทั้งสองธีม · test, typecheck, build
