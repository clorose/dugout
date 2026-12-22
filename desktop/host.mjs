// 앱이 내장 Node로 돌리는 진입점. 앱이 꺼지면(강제 종료 포함) 표준 입력이 닫히고, 그때 여기서 켠 서버를 끄고 끝난다 (lib/desktop.mjs)
import { host } from '../lib/desktop.mjs';
import { loginEnv } from '../lib/shell-env.mjs';

let h = null, off = false;
const bye = () => { off = true; h?.stop(); process.exit(0); };
process.stdin.resume(); for (const e of ['end', 'close', 'error']) process.stdin.on(e, bye);
process.stdout.on('error', bye);
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, bye);

const env = await loginEnv();
if (!off) h = host({ port: Number(process.env.DUGGLE_PORT) || 4747, env, say: s => process.stdout.write(s + '\n') });
