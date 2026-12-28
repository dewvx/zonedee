/** ค่าตั้งต้นของแบบฝึก (docs/superpowers/specs/2026-12-28-learn-page-design.md) — ระยะเป็น × ATR */
export const LEARN = {
  atrPeriod: 14,
  /** ATR ต้องกว้างอย่างน้อยกี่หน่วยเล็กสุดของราคา — หุ้นเก่าที่ปรับแตกพาร์เหลือไม่กี่สิบเซนต์ ตัวเลขจะปัดจนเท่ากันหมด */
  minAtrPoints: 40,
  /** จำนวนแท่งที่แสดง */
  view: { default: 100, candle: 40, timeframe: 24, trend: 60, zones: 150, fvg: 30, sma: 120, rsi: 60, atr: 30, stock: 60 },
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
  /** บท 12–14 (D19) ใช้ค่าเดียวกับแผนสัปดาห์ */
  smaFast: 50,
  smaSlow: 200,
  /** ราคาต้องห่างเส้นเฉลี่ยอย่างน้อยเท่านี้ */
  smaMinDistance: 0.5,
  /** ข้อ "เส้นไหนคือ 50 วัน": สองเส้นห่างกันเกิน smaApart ATR อย่างน้อยสัดส่วนนี้ของจอ */
  smaApart: 1,
  smaApartShare: 0.6,
  rsiPeriod: 14,
  rsiHigh: 72,
  rsiLow: 28,
  rsiMid: [45, 55] as [number, number],
  /** RSI สูง/ต่ำ: 14 แท่งล่าสุดต้องวิ่งไปทางนั้นชัดด้วยตา */
  rsiMinMove: 2,
  /** RSI กลางๆ แต่ 14 แท่งล่าสุดวิ่งไปไกลกว่านี้ = ดูแล้วสับสน ข้าม */
  rsiMidMove: 1,
  /** ข้อแปลค่า: ห่างจาก 50 อย่างน้อย และไม่เกิน */
  rsiMeanMin: 10,
  rsiMeanMax: 30,
  /** ความกว้างแท่งเทียบ ATR ของวันก่อนหน้า */
  barNarrow: 0.55,
  barNormal: [0.85, 1.15] as [number, number],
  barWide: 1.7,
  /** ATR ต่างจาก atrChangeBars แท่งก่อนอย่างน้อยกี่เท่า */
  atrChange: 1.3,
  atrChangeBars: 60,
  /** บท 15: ระยะขั้นต่ำระหว่างเริ่มนับ เป้า และผิดทาง */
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
  /** ด่านของบท 17 ตาม rules.md */
  proofMinTrades: 100,
  proofPercentile: 95,
};
