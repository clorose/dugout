// Antigravity가 명령을 실행하기 직전에 부르는 훅 (PreToolUse). 자동 승인·전체 액세스에서는 lycao에 묻지 않고 실행하므로, 직접 하는 머지·푸시와 비밀값이 나가는 것(lib/secret-out.mjs)만 묻게 한다(force_ask)
//   물으면 lib/agy-live.mjs가 다른 AI와 똑같이 거절하고 횟수를 센다. 나머지 명령은 아무 말도 하지 않아 권한대로 실행된다
//   사용자의 Antigravity 설정(~/.gemini)은 건드리지 않는다. 훅만 든 폴더를 --add-dir로 붙여서 lycao가 켠 것에만 건다
//   Antigravity는 훅이 실패하면 그냥 실행한다. 그래서 판단하다 실패해도 묻게 한다
import { secretOut } from './secret-out.mjs';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './root.mjs';
import { ownGit } from './own-git.mjs';
import { timesOf } from './tags.mjs';
import { intoOf } from './worktree.mjs';

const ENV = 'LYCAO_GIT_GUARD', FILE = fileURLToPath(import.meta.url), sh = s => `'${s.replaceAll("'", "'\\''")}'`;
// where = { repo, tree } (lib/own-git.mjs의 guard와 같다). git을 쓰지 않는 폴더면 null이고, 비밀값만 본다 → agy에 붙일 인자와 환경 변수
export function hookFor(where) {
  const dir = join(ROOT, 'agy-hook'), at = join(dir, '.agents'); mkdirSync(at, { recursive: true });
  writeFileSync(join(at, 'hooks.json'), JSON.stringify({ lycao: { PreToolUse: ['run_command', 'view_file'].map(matcher => ({ matcher, hooks: [{ type: 'command', command: `${sh(process.execPath)} ${sh(FILE)}`, timeout: 20 }] })) } }, null, 2));
  return { args: ['--add-dir', dir], env: { [ENV]: JSON.stringify(where) } };
}
export function decide(input, where) {
  const a = input?.toolCall?.args ?? {}; const leak = a.AbsolutePath ? secretOut('Read', { file_path: a.AbsolutePath }, input?.cwd) : secretOut('Bash', { command: a.CommandLine }, a.Cwd || input?.cwd);
  if (leak) return { decision: 'force_ask', reason: 'lycao' }; // 비밀값이 나가는 것
  if (!where || !timesOf().git) return {}; // git을 쓰지 않는 폴더이거나 설정에서 껐다
  return ownGit(a.CommandLine, a.Cwd || input?.cwd, { ...where, into: () => intoOf({ repo: where.repo }) }) ? { decision: 'force_ask', reason: 'lycao' } : {};
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(FILE)) {
  let s = ''; for await (const d of process.stdin) s += d;
  let out = { decision: 'force_ask', reason: 'lycao' }; try { out = process.env[ENV] ? decide(JSON.parse(s), JSON.parse(process.env[ENV])) : {}; } catch {}
  console.log(JSON.stringify(out));
}
