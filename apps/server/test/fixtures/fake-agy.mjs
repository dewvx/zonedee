// agy ปลอมสำหรับเทสต์: พฤติกรรมเลือกจากคำใน prompt
import { existsSync, readdirSync } from 'node:fs';
const args = process.argv.slice(2);
const prompt = args.find((a) => a.startsWith('--print=')).slice(8);
const say = (o) => process.stdout.write(typeof o === 'string' ? o : JSON.stringify(o));
if (prompt.includes('EMPTY')) say({ status: 'SUCCESS', response: '' });
else if (prompt.includes('DENIED')) say({ status: 'SUCCESS', response: '', denied_actions: [{ action: 'command' }] });
else if (prompt.includes('BROKEN')) say('{oops');
else if (prompt.includes('CRASH')) { process.stderr.write('quota exceeded'); process.exitCode = 3; }
else if (prompt.includes('HANG')) setTimeout(() => {}, 60_000);
else say({ status: 'SUCCESS', structured_output: { prompt, args: args.filter((a) => !a.startsWith('--print=')), env: Object.keys(process.env), files: readdirSync('.'), schema: existsSync('schema.json') } });
