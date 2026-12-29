import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FIXABLE, applyTimeFix, clockCheck, clockPasses, clockSummary, prepareTimeFix, type ClockRow, type TimeFixPaths } from './mt5-time';
import { DEFAULT_DB_PATH } from './store';
import { SYMBOLS } from './symbols';

/** npm run fix-time             → แก้เวลาในสำเนา แล้วตรวจ (ไม่แตะตัวจริง)
 *  npm run fix-time -- --check  → ตรวจอย่างเดียว
 *  npm run fix-time -- --apply  → สลับสำเนาที่แก้แล้วขึ้นเป็นตัวจริง (ปิดแอปก่อน) */
const data = dirname(DEFAULT_DB_PATH);
const paths: TimeFixPaths = {
  dbPath: DEFAULT_DB_PATH,
  copyPath: join(data, 'zonedee-fixed.sqlite'),
  backupPath: join(data, 'backup', 'zonedee-before-time-fix.sqlite'),
};
const symbols = SYMBOLS.filter((s) => s.source === 'mt5');

const KIND = { same: 'สัปดาห์ปกติ', mismatch: 'สัปดาห์ที่อเมริกากับยุโรปเวลาไม่ตรงกัน' };
function report(title: string, rows: readonly ClockRow[]): void {
  console.log(`\n${title}: ${clockPasses(rows) ? 'ผ่าน' : 'ไม่ผ่าน'}`);
  for (const s of clockSummary(rows)) console.log(`  ${KIND[s.kind]}: เวลาตรง ${s.ok} จาก ${s.months} เดือน`);
  const bad = rows.filter((r) => r.offset !== 0);
  if (bad.length) console.log(`  เดือนที่ไม่ตรง: ${bad.slice(0, 12).map((r) => `${r.month} (${r.offset > 0 ? '+' : ''}${r.offset} ชม., ${r.days} วัน)`).join(', ')}${bad.length > 12 ? ` และอีก ${bad.length - 12} เดือน` : ''}`);
}

const arg = process.argv[2];
try {
  if (arg === '--check') {
    report('ตัวจริง', clockCheck(paths.dbPath, FIXABLE));
    if (existsSync(paths.copyPath)) report('สำเนา', clockCheck(paths.copyPath, FIXABLE));
  } else if (arg === '--apply') {
    const r = applyTimeFix(paths, { symbols });
    console.log(r.already ? 'ฐานข้อมูลนี้แก้เวลาไปแล้ว ไม่ต้องทำอะไร' : `สลับแล้ว ราคาลงเวลาถูกแล้ว · ของเดิมเก็บไว้ที่ ${paths.backupPath}`);
  } else if (arg === undefined) {
    const r = prepareTimeFix(paths, { symbols, log: console.log });
    report(r.already ? 'ตัวจริงแก้เวลาไปแล้ว ผลตรวจ' : 'ผลตรวจสำเนา', r.check);
    if (!r.already) {
      console.log(`\nสำเนาอยู่ที่ ${paths.copyPath} ตัวจริงยังไม่เปลี่ยน`);
      if (r.passed) console.log('ถ้าจะใช้: ปิดแอปก่อน แล้วรัน npm run fix-time -- --apply');
    }
    if (!r.passed) process.exitCode = 1;
  } else {
    throw new Error(`ไม่รู้จัก ${arg} (ใช้ได้: --check, --apply)`);
  }
} catch (e) {
  console.error(`แก้เวลาไม่ได้: ${(e as Error).message}`);
  process.exitCode = 1;
}
