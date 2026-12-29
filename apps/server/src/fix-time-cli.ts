import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FIXABLE, applyTimeFix, clockCheck, clockFailures, clockPasses, clockSummary, prepareTimeFix, symbolsWithM1, type ClockRow, type TimeFixPaths } from './mt5-time';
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
function report(title: string, rows: readonly ClockRow[], checked: readonly string[]): void {
  console.log(`\n${title}: ${clockPasses(rows, checked) ? 'ผ่าน' : 'ไม่ผ่าน'}`);
  const failed = clockFailures(rows, checked);
  for (const symbol of checked) {
    const mine = rows.filter((r) => r.symbol === symbol);
    const parts = clockSummary(mine).map((s) => `${KIND[s.kind]} ${s.ok}/${s.months} เดือน`);
    console.log(`  ${symbol} ${failed.includes(symbol) ? 'ไม่ผ่าน' : 'ผ่าน'} · เวลาตรง: ${parts.join(' · ')}`);
    const bad = mine.filter((r) => r.offset !== 0);
    if (bad.length) console.log(`    ไม่ตรง: ${bad.slice(0, 6).map((r) => `${r.month} (${r.offset > 0 ? '+' : ''}${r.offset} ชม., ${r.days} วัน)`).join(', ')}${bad.length > 6 ? ` และอีก ${bad.length - 6} เดือน` : ''}`);
  }
}
const check = (title: string, path: string) => {
  const present = symbolsWithM1(path, FIXABLE);
  report(title, clockCheck(path, present), present);
};

const arg = process.argv[2];
try {
  if (arg === '--check') {
    check('ตัวจริง', paths.dbPath);
    if (existsSync(paths.copyPath)) check('สำเนา', paths.copyPath);
  } else if (arg === '--apply') {
    const r = applyTimeFix(paths, { symbols });
    console.log(r.already ? 'ฐานข้อมูลนี้แก้เวลาไปแล้ว ไม่ต้องทำอะไร' : `สลับแล้ว ราคาลงเวลาถูกแล้ว · ของเดิมเก็บไว้ที่ ${paths.backupPath}`);
  } else if (arg === undefined) {
    const r = prepareTimeFix(paths, { symbols, log: console.log });
    report(r.already ? 'ตัวจริงแก้เวลาไปแล้ว ผลตรวจ' : 'ผลตรวจสำเนา', r.check, symbolsWithM1(r.already ? paths.dbPath : paths.copyPath, symbols.map((s) => s.symbol)));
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
