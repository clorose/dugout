// Codex가 명령을 실행하기 직전에 부르는 훅 (PreToolUse). 자동 승인에서는 Codex의 검토 AI가 허락하고, 읽기만 하는 명령은 어떤 권한이든 lycao에 묻지 않는다. MCP 도구에도 건다
//   그래서 직접 하는 머지·푸시(lib/own-git.mjs)와 비밀값이 나가는 것(lib/leak.mjs)은 여기서 까닭과 함께 거절한다. 하위 에이전트의 명령에도 걸린다. 나머지는 아무 말도 하지 않아 권한대로 실행된다
//   사용자의 Codex 설정(~/.codex)은 건드리지 않는다. 켤 때 인자(-c)로 넘겨서 lycao가 켠 것에만 건다. 사용자가 쓰던 훅은 그대로 돈다
//   Codex는 신뢰한다고 적은 훅만 돌린다. 그 지문을 여기서 계산해 이 훅 하나만 적는다. --dangerously-bypass-hook-trust는 사용자가 아직 확인하지 않은 훅까지 돌려서 쓰지 않는다
//   지문 계산이 Codex 버전에 따라 달라지면 훅이 조용히 안 돈다. 켤 때 hooked로 확인하고, 안 걸렸으면 lib/codex-live.mjs가 검토 AI 대신 lycao에 묻게 한다 (2026-12-31에 codex 0.180.0으로 확인)
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tt } from './i18n.mjs';
import { ownGit } from './own-git.mjs';
import { leakOut } from './leak.mjs';
import { timesOf } from './tags.mjs';
import { intoOf } from './worktree.mjs';

const ENV = 'LYCAO_GIT_GUARD', FILE = fileURLToPath(import.meta.url), KEY = '/<session-flags>/config.toml:pre_tool_use:0:0', MARK = '\n\n$ ', sh = s => `'${s.replaceAll("'", "'\\''")}'`;
const command = `${sh(process.execPath)} ${sh(FILE)}`, matcher = '^(?:Bash$|mcp__)', timeout = 20;
// 켜 둔 셸에 나중에 넣는 글(write_stdin)은 훅을 거치지 않아서 넣지 못하게 끈다. 오래 걸리는 명령을 켜 두고 결과를 읽는 것은 그대로 된다 (2027-01-01에 codex 0.180.0으로 확인)
// where = { repo, tree } (lib/own-git.mjs의 guard와 같다). 없으면 비밀값만 본다 → codex에 붙일 인자와 환경 변수
export function hookFor(where) {
  const hash = createHash('sha256').update(JSON.stringify({ event_name: 'pre_tool_use', hooks: [{ async: false, command, timeout, type: 'command' }], matcher })).digest('hex');
  return { env: { [ENV]: JSON.stringify(where ?? null) }, args: ['-c', `hooks.PreToolUse=[{matcher=${JSON.stringify(matcher)},hooks=[{type="command",command=${JSON.stringify(command)},timeout=${timeout}}]}]`, '-c', `hooks.state={${JSON.stringify(KEY)}={trusted_hash="sha256:${hash}"}}`, '-c', 'features.unified_exec_tty=false', ...web()] };
}
// 웹 검색은 OpenAI 쪽에서 돌아서 훅이 걸리지 않는다. 저장된 색인만 쓰게 해서, 주소에 값을 붙여 아무 사이트나 여는 길을 막는다. 사용자가 Codex 설정에 정해 두었으면 그대로 둔다
function web() {
  try { if (/^\s*web_search\s*=/m.test(readFileSync(join(process.env.DUGOUT_CODEX_DIR || join(homedir(), '.codex'), 'config.toml'), 'utf8'))) return []; } catch {}
  return ['-c', 'web_search="cached"'];
}
// hooks/list의 답 → 이 훅이 도는가
export const hooked = r => !!r?.data?.some(d => d.hooks?.some(h => h.key === KEY && h.command === command && h.enabled && h.trustStatus === 'trusted'));
// hook/completed → 이 훅이 막은 머지·푸시 명령. 아니면 null
export const gitDenied = run => run?.source === 'sessionFlags' && run.status === 'blocked' ? run.entries?.map(e => e.text?.split(MARK)).find(x => x?.length > 1)?.slice(1).join(MARK) ?? null : null;
export function decide(input, where) {
  const mcp = /^mcp__/.test(input?.tool_name), c = input?.tool_input?.command; if (!mcp && typeof c !== 'string') return null;
  const leak = mcp ? leakOut(input.tool_name, input.tool_input, input.cwd) : leakOut('Bash', { command: c }, input.cwd); if (leak) return tt(`sys.secretAi.${leak}`);
  if (mcp) return null;
  return where && timesOf().git && ownGit(c, input.cwd, { ...where, into: () => intoOf({ repo: where.repo }) }) ? `${tt('sys.ownGitAi')}${MARK}${c}` : null;
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(FILE)) {
  let s = ''; for await (const d of process.stdin) s += d;
  let why; try { why = decide(JSON.parse(s), JSON.parse(process.env[ENV] ?? 'null')); } catch (e) { why = `lycao: ${e.message}`; } // 훅이 실패하면 Codex는 그냥 실행한다. 판단하다 실패해도 막는다
  if (why) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
}
