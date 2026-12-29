import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEEKLY } from './config';

export interface Agy {
  /** สั่ง agy ครั้งเดียวจบ คืนคำตอบตาม schema */
  run(prompt: string, schema: object): Promise<unknown>;
}

export interface AgyOptions {
  bin?: string;
  /** ใส่ก่อน argument ของ agy (ใช้ในเทสต์) */
  prefixArgs?: string[];
  model?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/** ตัวแปรที่ agy ต้องใช้หาโปรแกรมและบัญชีที่ login ไว้ — ค่าอื่น (รวมทุกอย่างใน .env) ไม่ส่งไป */
const ENV_ALLOW = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USER', 'APPDATA', 'LOCALAPPDATA',
  'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'LANG',
]);
export const safeEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => ENV_ALLOW.has(k.toUpperCase())));

/**
 * เรียก agy แบบ headless: โหมด plan + sandbox ในโฟลเดอร์ชั่วคราวว่างๆ ไม่ผ่าน shell
 * ห้ามเพิ่ม --dangerously-skip-permissions — agy มีหน้าที่แค่อ่านข้อมูลในข้อความแล้วตอบ
 */
export function createAgy(opts: AgyOptions = {}): Agy {
  const bin = opts.bin ?? 'agy';
  const timeoutMs = opts.timeoutMs ?? WEEKLY.agyTimeoutMs;
  return {
    async run(prompt, schema) {
      const dir = await mkdtemp(join(tmpdir(), 'zonedee-agy-'));
      try {
        await writeFile(join(dir, 'schema.json'), JSON.stringify(schema));
        const args = [
          ...(opts.prefixArgs ?? []),
          `--print=${prompt}`,
          '--mode', 'plan',
          '--sandbox',
          '--output-format', 'json',
          '--json-schema', 'schema.json',
          ...(opts.model ? ['--model', opts.model] : []),
        ];
        return parseAgy(await exec(bin, args, dir, safeEnv(opts.env ?? process.env), timeoutMs));
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
      }
    },
  };
}

/** คำสั่งสั้นๆ ที่ไม่ถาม AI (รุ่น โควต้า) */
const INFO_TIMEOUT_MS = 60_000;
const info = (arg: string, o: AgyOptions) =>
  exec(o.bin ?? 'agy', [...(o.prefixArgs ?? []), arg], tmpdir(), safeEnv(o.env ?? process.env), o.timeoutMs ?? INFO_TIMEOUT_MS).then((s) => s.trim());

export const agyVersion = (o: AgyOptions = {}): Promise<string> => info('--version', o);
/** โควต้าที่เหลือตามที่ agy บอก · อ่านไม่ได้ = null */
export const agyUsage = (o: AgyOptions = {}): Promise<string | null> => info('usage', o).then((s) => s || null, () => null);

function exec(bin: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? 'หาโปรแกรม agy ไม่เจอ — ติดตั้งก่อน หรือตั้ง AGY_BIN ใน .env' : `เปิด agy ไม่ได้ (${e.code ?? e.message})`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`agy ใช้เวลาเกิน ${Math.round(timeoutMs / 1000)} วินาที`));
      else if (code !== 0) reject(new Error(`agy จบด้วย code ${code}: ${err.trim().slice(0, 300) || 'ไม่มีข้อความ'}`));
      else resolve(out);
    });
  });
}

/** agy ทำงานปกติและตอบกลับมาแล้ว แต่ไม่มีคำตอบตามรูปแบบ (ต่างจาก agy ล่มหรือโควต้าหมด) */
export class AgyNoAnswer extends Error {}

/** อ่านผลจาก --output-format json — status SUCCESS แต่ไม่มีคำตอบก็เคยเจอ จึงดูที่ structured_output */
export function parseAgy(stdout: string): unknown {
  let r: { status?: string; structured_output?: unknown; denied_actions?: unknown[]; error?: unknown };
  try {
    r = JSON.parse(stdout);
  } catch {
    throw new Error('อ่านคำตอบของ agy ไม่ได้ (ไม่ใช่ JSON)');
  }
  if (r?.structured_output && typeof r.structured_output === 'object') return r.structured_output;
  if (r?.denied_actions?.length) throw new AgyNoAnswer('agy พยายามใช้เครื่องมือที่ไม่ได้อนุญาต จึงไม่มีคำตอบ');
  const text = `agy ไม่ได้ให้คำตอบ (สถานะ ${r?.status ?? 'ไม่ทราบ'})`;
  throw r?.status === 'SUCCESS' ? new AgyNoAnswer(text) : new Error(text);
}
