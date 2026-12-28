/** ค่าตั้งต้นของแบบฝึก (docs/superpowers/specs/2026-12-28-learn-page-design.md) — ระยะเป็น × ATR */
export const LEARN = {
  atrPeriod: 14,
  /** ATR ต้องกว้างอย่างน้อยกี่หน่วยเล็กสุดของราคา — หุ้นเก่าที่ปรับแตกพาร์เหลือไม่กี่สิบเซนต์ ตัวเลขจะปัดจนเท่ากันหมด */
  minAtrPoints: 40,
  /** จำนวนแท่งที่แสดง */
  view: { default: 100, candle: 40, timeframe: 24, trend: 60, zones: 150, fvg: 30, stock: 60 },
  /** ต้องห่างจากเส้นแบ่งเท่านี้ ไม่งั้นถือว่ากำกวม */
  clear: 0.15,
  /** เนื้อ/ไส้ต้องต่างกันชัดด้วยตา */
  candleClear: 0.25,
  /** บท 3: swing กว้างเท่าแนวรับต้านในแผน */
  trendSwing: 5,
  trendMin: 0.5,
  trendFlat: 0.25,
  /** ภาพรวมทั้งจอสวนคำตอบเกินนี้ = ข้าม */
  trendAgainst: 1,
  /** ไม่มีทิศ แต่ทั้งจอวิ่งไปไกลกว่านี้ = ข้าม */
  trendSideMax: 3,
  /** คลิกพลาดจากขอบโซนได้ */
  clickSlack: 0.25,
  zoneMinDistance: 0.5,
  fvgMin: 0.3,
  /** แท่งกลางของข้อที่ "ไม่มี FVG" ต้องแรงพอจะดูน่าสงสัย */
  fvgNoBody: 0.8,
  /** บท 12: ระยะขั้นต่ำระหว่างเริ่มนับ เป้า และผิดทาง */
  planMin: 0.5,
  /** ตอบ lot น้อยกว่าที่คิดได้ไม่เกินนี้ */
  lotSlack: 0.1,
  rTolerance: 0.05,
  moneyTolerance: 0.02,
  /** พร้อม = ทำอย่างน้อย readyCount ข้อ และข้อล่าสุดเท่านี้ถูกอย่างน้อย readyCorrect */
  readyCount: 10,
  readyCorrect: 8,
  streakRuns: 3,
  dailyCount: 5,
  /** ด่านของบท 14 ตาม rules.md */
  proofMinTrades: 100,
  proofPercentile: 95,
};
