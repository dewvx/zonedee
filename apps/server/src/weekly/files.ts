import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SymbolFacts, WeeklyPlan, WeeklyReview, WeeklyStatus } from './types';
import { weekStart } from './week';

const emptyStatus = (): WeeklyStatus => ({ calls: {}, skipped: {}, sent: { symbols: {}, review: null }, lastError: null });

/** โฟลเดอร์ weekly/<สัปดาห์>/ — เขียนไฟล์ชั่วคราวก่อนแล้วค่อยเปลี่ยนชื่อ กันไฟล์ครึ่งๆ กลางๆ */
export class WeeklyFiles {
  constructor(readonly root: string) {}

  private path(week: string, name: string) {
    if (weekStart(week) === null) throw new Error(`เลขสัปดาห์ไม่ถูกต้อง: ${week}`);
    return join(this.root, week, name);
  }

  private read<T>(path: string): T | null {
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
      throw new Error(`อ่านไฟล์ ${path} ไม่ได้ (ไฟล์เสีย) — แก้หรือย้ายไฟล์นี้ออกก่อน`);
    }
  }

  private write(path: string, text: string) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  }

  weeks(): string[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root).filter((w) => weekStart(w) !== null).sort().reverse();
  }

  plan = (week: string) => this.read<WeeklyPlan>(this.path(week, 'plan.json'));
  review = (week: string) => this.read<WeeklyReview>(this.path(week, 'review.json'));
  status = (week: string): WeeklyStatus => {
    const s = this.read<WeeklyStatus>(this.path(week, 'status.json'));
    const e = emptyStatus();
    return s ? { ...e, ...s, sent: { ...e.sent, ...s.sent } } : e;
  };

  savePlan(p: WeeklyPlan, md: string) {
    this.write(this.path(p.week, 'plan.json'), JSON.stringify(p, null, 2));
    this.write(this.path(p.week, 'plan.md'), md);
  }
  saveReview(r: WeeklyReview, md: string) {
    const path = this.path(r.week, 'review.json');
    if (existsSync(path)) throw new Error(`สัปดาห์ ${r.week} มีผลตรวจแล้ว ไม่เขียนทับ`);
    this.write(path, JSON.stringify(r, null, 2));
    this.write(this.path(r.week, 'review.md'), md);
  }
  saveStatus(week: string, s: WeeklyStatus) {
    this.write(this.path(week, 'status.json'), JSON.stringify(s, null, 2));
  }
  /** ข้อมูลที่ agy เห็น ต่อ symbol */
  facts = (week: string) => this.read<Record<string, SymbolFacts>>(this.path(week, 'data.json'));
  /** เก็บข้อมูลที่ agy เห็น (ของ symbol ที่เพิ่มทีหลังต่อท้าย) */
  saveFacts(week: string, facts: readonly SymbolFacts[]) {
    const path = this.path(week, 'data.json');
    const old = this.facts(week) ?? {};
    this.write(path, JSON.stringify({ ...old, ...Object.fromEntries(facts.map((f) => [f.symbol, f])) }, null, 1));
  }

  get auto(): boolean {
    try {
      return this.read<{ auto?: boolean }>(join(this.root, 'settings.json'))?.auto ?? true;
    } catch {
      return false; // ตั้งค่าเสีย = ไม่ทำเอง ปลอดภัยกว่า
    }
  }
  set auto(on: boolean) {
    this.write(join(this.root, 'settings.json'), JSON.stringify({ auto: on }));
  }
}
