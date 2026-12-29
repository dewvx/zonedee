// agy ปลอมสำหรับเทสต์: พฤติกรรมเลือกจากคำใน prompt
import { existsSync, readdirSync } from 'node:fs';
const args = process.argv.slice(2);
const say = (o) => process.stdout.write(typeof o === 'string' ? o : JSON.stringify(o));
const secrets = Object.keys(process.env).filter((k) => /KEY|TOKEN|DISCORD|LINE_/i.test(k));
const prompt = args.find((a) => a.startsWith('--print='))?.slice(8) ?? '';
if (args.includes('--version')) say(`1.6.4${secrets.length ? ` เห็นค่าลับ ${secrets}` : ''}\n`);
else if (args.at(-1) === 'usage') {
  if (args.includes('NO-USAGE')) process.exitCode = 1;
  else say('Gemini Models\tFive Hour Limit Remaining\t86%\n');
} else if (prompt.includes('EMPTY')) say({ status: 'SUCCESS', response: '' });
else if (prompt.includes('DENIED')) say({ status: 'SUCCESS', response: '', denied_actions: [{ action: 'command' }] });
else if (prompt.includes('BROKEN')) say('{oops');
else if (prompt.includes('CRASH')) { process.stderr.write('quota exceeded'); process.exitCode = 3; }
else if (prompt.includes('HANG')) setTimeout(() => {}, 60_000);
else say({ status: 'SUCCESS', structured_output: { prompt, args: args.filter((a) => !a.startsWith('--print=')), env: Object.keys(process.env), files: readdirSync('.'), schema: existsSync('schema.json') } });
