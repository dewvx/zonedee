import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { backupPaths, listBackups, restoreBackup } from './backup';

/** npm run restore               → ดูชุดสำรองที่มี
 *  npm run restore -- 2026-12-28 → กู้คืนชุดนั้น (ปิดแอปก่อน) */
const ENV_FILE = resolve(import.meta.dirname, '../../../.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const LABEL = { journal: 'Journal และไม้ฝึก', learn_answers: 'ผลเรียน', watchlist: 'รายการลงทุน', user_symbols: 'หุ้นที่เพิ่มเอง', alert_rules: 'กฎแจ้งเตือน', judge_runs: 'การลองและสอบ AI ตรวจไม้', judge_answers: 'คำตัดสินของ AI' };
const paths = backupPaths();
const name = process.argv[2];

if (!name) {
  const all = listBackups(paths.dir);
  console.log(all.length ? `ชุดสำรองใน ${paths.dir}\n${all.map((n) => `  ${n}`).join('\n')}\n\nกู้คืน: ปิดแอปก่อน แล้วรัน npm run restore -- ${all[0]}` : `ยังไม่มีชุดสำรองใน ${paths.dir}`);
} else {
  try {
    const r = restoreBackup(paths, name);
    console.log(`กู้คืนจากชุด ${name} แล้ว`);
    for (const [t, n] of Object.entries(r.rows)) console.log(`  ${LABEL[t as keyof typeof LABEL]}: เดิม ${n.before} → ตอนนี้ ${n.after} รายการ`);
    console.log(`  รูปที่เติมกลับ ${r.images} · ไฟล์แผนที่เติมกลับ ${r.weekly}`);
    if (r.saved) console.log(`\nของก่อนกู้คืนเก็บไว้แล้ว ถ้าอยากย้อนกลับ: npm run restore -- ${r.saved}`);
  } catch (e) {
    console.error(`กู้คืนไม่ได้: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
