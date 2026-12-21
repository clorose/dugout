// tmux 안에서 도는 AI 세션 (Claude Code, Codex, Antigravity, OpenCode …). Orca 없이 대화형 세션을 띄우고, 화면을 읽고, 답장한다.
//   읽기: tmux list-panes로 칸을 모으고, 칸 안의 프로세스 중 AI CLI를 찾는다. 화면은 capture-pane
//   보내기: 붙여 넣기(paste-buffer, 여러 줄도 한 번에) 뒤 Enter. 사용자가 그 칸에 친 것과 같다
//   띄우기: tmux new-session -d (백그라운드). 보고 싶으면 아무 터미널에서 tmux attach -t <이름>
// tmux가 없으면 목록은 비고, 띄우기는 이유를 알려 준다.
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { resolveModel } from '../adapters/opencode.mjs';
import { tt } from './i18n.mjs';

const BIN = () => process.env.DUGOUT_TMUX ?? 'tmux';
function tmux(args, input) {
  return new Promise((resolve, reject) => {
    const p = execFile(BIN(), args, { timeout: 10_000, maxBuffer: 8 << 20 }, (err, out, errOut) => err ? reject(new Error(String(errOut || err.message).trim())) : resolve(out));
    if (input != null) { p.stdin.end(input); }
  });
}

// 대화형으로 띄울 수 있는 CLI. firstArg = 첫 메시지를 넘기는 방법 (true: 마지막 인자, 문자열: 그 옵션 뒤, false: 못 넘김)
//   GLM은 전용 CLI가 없어서 OpenCode로 띄운다. 대화형 opencode에는 모델 옵션이 없고, 보통은 미리 떠 있는 OpenCode 서버(자기 설정)에 붙는다.
//   그래서 자기만의 서버(--standalone)로 띄우고 모델은 설정 환경 변수로 넘긴다
export const CLIS = {
  claude: { label: 'Claude Code', cmd: ['claude'], firstArg: true },
  codex: { label: 'Codex', cmd: ['codex'], firstArg: true },
  agy: { label: 'Antigravity', cmd: ['agy'], firstArg: false },
  opencode: { label: 'OpenCode', cmd: ['opencode'], firstArg: '--prompt' },
  glm: { label: 'GLM', cmd: ['opencode', '--standalone'], firstArg: '--prompt', model: 'latest:zai-coding-plan/glm-' },
};
// 프로세스 인자로 어느 AI인지 (node·bun 등 런타임으로 도는 CLI만 두 번째 인자까지 본다. vim claude 같은 편집기 인자는 무시)
const AGENT_RE = /(?:^|\/)(claude|codex|agy|gemini|opencode)(?:\.m?js)?$/;
const RUNTIME_RE = /(?:^|\/)(?:node|nodejs|bun|deno|npx|tsx|env)(?:\d+)?$/;
export function agentOf(args) {
  const t = String(args ?? '').trim().split(/\s+/).filter(Boolean);
  if (!t.length) return null;
  const check = [t[0]];
  if (t[1] && RUNTIME_RE.test(t[0])) check.push(t[1]);
  for (const x of check) {
    if (/\/claude\/versions\//.test(x)) return 'claude';
    const m = x.match(AGENT_RE);
    if (m) {
      if (m[1] === 'opencode' && /zai-coding-plan\/glm/.test(args ?? '')) return 'glm';
      return m[1] === 'gemini' ? 'agy' : m[1];
    }
  }
  return null;
}

let has = null;
export async function hasTmux() { return has ??= tmux(['-V']).then(() => true, () => false); }

// 칸 목록 → [{ paneId, session, cwd, title, pid(칸의 셸), agentPid, agent }] (AI가 도는 칸만)
// table = 프로세스 표 (Map pid → { ppid, args }), lib/live.mjs가 한 번 만들어 넘긴다
export async function tmuxPanes(table) {
  if (!await hasTmux()) return [];
  let out; try { out = await tmux(['list-panes', '-a', '-F', '#{pane_id}\t#{session_name}\t#{pane_pid}\t#{pane_current_path}\t#{pane_title}']); } catch { return []; } // 서버가 없으면 칸도 없다
  const kids = new Map();
  for (const [pid, p] of table) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(pid); }
  const panes = [];
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const [paneId, session, pid, cwd, title] = line.split('\t');
    // 칸의 셸부터 세 단계 아래까지에서 AI CLI를 찾는다 (셸 → claude, 셸 → node → codex …)
    let found = null, level = [Number(pid)];
    for (let d = 0; d < 4 && !found && level.length; d++) {
      for (const q of level) { const a = agentOf(table.get(q)?.args); if (a) { found = { agentPid: q, agent: a }; break; } }
      level = level.flatMap(q => kids.get(q) ?? []);
    }
    // duggle이 띄운 GLM 세션은 프로세스로는 opencode라서 세션 이름으로 가린다 (모델은 환경 변수로 넘겨서 인자에 안 보인다)
    if (found?.agent === 'opencode' && session.startsWith('dugout-glm-')) found.agent = 'glm';
    if (found) panes.push({ paneId, session, cwd, title, pid: Number(pid), ...found });
  }
  return panes;
}

// 화면 (마지막 lines줄, 줄바꿈으로 끊긴 줄은 이어서)
export async function capture(paneId, lines = 80) {
  return (await tmux(['capture-pane', '-p', '-J', '-S', `-${lines}`, '-t', paneId])).replace(/\s+$/, '');
}
// 화면이 바뀌었는지로 일하는 중을 짐작한다 (Claude 말고는 상태를 알려 주는 파일이 없다)
const SEEN = new Map();
export function activity(paneId, screen, now = Date.now()) {
  const h = createHash('sha1').update(screen).digest('hex');
  const p = SEEN.get(paneId);
  if (!p || p.h !== h) SEEN.set(paneId, { h, at: p ? now : now - 60_000 }); // 처음 본 화면은 일하는 중으로 치지 않는다
  return SEEN.get(paneId).at;
}
// 화면에서 미리보기 한 줄: 아래에서부터 글자가 있는 줄 (테두리·입력칸 장식은 건너뛴다)
export function screenLine(screen, n = 140) {
  const cut = t => t.length > n ? t.slice(0, n) + '…' : t;
  const lines = String(screen).split('\n').reverse();
  // 답 앞에 붙는 표시(Claude ⏺, Codex •)가 있으면 그 줄이 마지막 답이다 (•가 여러 개인 줄은 OpenCode 위쪽 탭 줄)
  for (const l of lines) {
    const m = l.match(/^\s*[⏺•]\s+(.+)/);
    if (m && (l.match(/•/g) ?? []).length < 2 && !/^(Worked for|Hook|Ran |Explored|Read |Edited )/.test(m[1].trim())) return cut(m[1].trim());
  }
  // 없으면 아래에서부터 글자가 있는 줄. 오른쪽 옆 칸(OpenCode의 Context 등)은 빈칸 셋 이상으로 떨어져 있어서 첫 덩어리만 본다
  const CHROME = /^(\? for shortcuts|esc |enter |shift\+tab|← for agents|ctrl\+p|Build · |Plan · |Context$)|· esc |for shortcuts$|ctrl\+p commands|tokens$|% used$/i;
  for (const l of lines) {
    const t = l.replace(/[│╭╮╰╯─━┃┏┓┗┛╹▌▐█▀▄]+/g, ' ').replace(/^\s*[›>❯⏺•]\s*/, '').trim().split(/\s{3,}/)[0];
    if (t && /[\p{L}\p{N}]/u.test(t) && !CHROME.test(t) && !/^~?\//.test(t)) return cut(t);
  }
  return '';
}

// 사용자가 친 것처럼 보낸다: 붙여 넣고 Enter
export async function sendText(paneId, text) {
  text = String(text ?? '').trim();
  if (!text) throw new Error(tt('err.nothingToSay'));
  // 보낼 때마다 다른 버퍼 이름: 두 곳에 동시에 보내도 글이 섞이지 않는다
  const buf = `dugout-send-${randomBytes(6).toString('hex')}`;
  await tmux(['load-buffer', '-b', buf, '-'], text);
  await tmux(['paste-buffer', '-p', '-d', '-b', buf, '-t', paneId]);
  await new Promise(r => setTimeout(r, 200)); // 붙여 넣기를 처리할 틈
  await tmux(['send-keys', '-t', paneId, 'Enter']);
  return { ok: true };
}
// 선택 창(폴더 신뢰, 권한 묻기)에 답할 때 쓰는 키
export const KEYS = ['Enter', 'Escape', 'Up', 'Down', 'Tab'];
export async function sendKey(paneId, key) {
  if (!KEYS.includes(key)) throw new Error(tt('err.keyNotAllowed', { key }));
  await tmux(['send-keys', '-t', paneId, key]);
  return { ok: true };
}

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// 백그라운드 세션을 띄운다 → { id: 'tmux:%3', paneId, session }
export async function startSession({ cli, cwd, text }) {
  const c = CLIS[cli];
  if (!c) throw new Error(tt('err.cliNotAllowed', { cli }));
  if (!await hasTmux()) throw new Error(tt('err.noTmux'));
  const session = `dugout-${cli}-${Date.now().toString(36).slice(-5)}`;
  const first = text?.trim() && c.firstArg ? (c.firstArg === true ? [text.trim()] : [c.firstArg, text.trim()]) : [];
  const env = c.model ? `OPENCODE_CONFIG_CONTENT=${q(JSON.stringify({ model: await resolveModel(c.model) }))} ` : '';
  const cmd = env + [...c.cmd, ...first].map(q).join(' ');
  const paneId = (await tmux(['new-session', '-d', '-s', session, '-x', '200', '-y', '50', '-c', cwd, '-P', '-F', '#{pane_id}', cmd])).trim();
  return { id: `tmux:${paneId}`, paneId, session };
}
export async function closePane(paneId) { await tmux(['kill-pane', '-t', paneId]); return { ok: true }; }
export const projectNameOf = cwd => cwd ? basename(cwd) : null;
