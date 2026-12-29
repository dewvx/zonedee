/** เอกสารที่บริษัทยื่นต่อ SEC (docs/rules.md D28) — ข้อมูลให้อ่านต่อ ไม่ใช่สัญญาณและไม่มีผลกับคะแนนสแกน */
export interface Filing {
  /** วันที่ยื่น (UTC ms เที่ยงคืน — Yahoo ให้แค่วันที่) */
  time: number;
  /** ชื่อแบบฟอร์ม เช่น 8-K, S-3 */
  form: string;
  url: string;
}

export type FilingKind = 'offering' | 'delist' | 'late' | 'event' | 'report';

/** แสดงเอกสารย้อนหลังกี่วัน — การเปิดทางออกหุ้นใหม่มีผลนาน จึงดูย้อนไกลกว่า */
export const FILING_DAYS: Record<FilingKind, number> = {
  offering: 90,
  delist: 90,
  late: 90,
  event: 7,
  report: 7,
};

const RULES: [FilingKind, RegExp][] = [
  // S-8 (หุ้นให้พนักงาน) และ S-4 (ควบรวม) ไม่ใช่การระดมทุน จึงไม่อยู่ในกลุ่มนี้
  ['offering', /^(S-1|S-3|F-1|F-3)(ASR|MEF)?(\/A)?$|^424B/],
  ['delist', /^25(-NSE)?(\/A)?$/],
  ['late', /^NT /],
  ['event', /^(8-K|6-K)(\/A)?$/],
  ['report', /^(10-K|10-Q|20-F|40-F)(\/A)?$/],
];

/** null = เอกสารที่ไม่ต้องสนใจตอนสแกน (ผู้ถือหุ้น ประชุม จดหมายโต้ตอบ ฯลฯ) */
export function filingKind(form: string): FilingKind | null {
  return RULES.find(([, re]) => re.test(form.trim().toUpperCase()))?.[0] ?? null;
}

export interface FilingNote extends Filing {
  kind: FilingKind;
  /** ยื่นแบบเดียวกันกี่ฉบับในช่วงที่ดู */
  count: number;
}

/** ฉบับล่าสุดของแต่ละกลุ่มที่ยังไม่เก่าเกิน เรียงเรื่องที่ควรระวังก่อน */
export function recentFilings(filings: readonly Filing[], now: number): FilingNote[] {
  const best = new Map<FilingKind, FilingNote>();
  for (const f of filings) {
    const kind = filingKind(f.form);
    if (!kind || f.time > now || now - f.time > FILING_DAYS[kind] * 86_400_000) continue;
    const cur = best.get(kind);
    const count = (cur?.count ?? 0) + 1;
    best.set(kind, cur && cur.time >= f.time ? { ...cur, count } : { ...f, kind, count });
  }
  return RULES.flatMap(([kind]) => best.get(kind) ?? []);
}
