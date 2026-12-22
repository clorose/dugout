// Orca에 열려 있는 AI 채팅·터미널을 읽고, 거기에 사용자 대신 글을 보낸다.
//   읽기: orca agent list → 프로젝트, 상태(일하는 중/끝남), 마지막 답
//   보내기: 채팅은 orca agent send(사용자가 그 창에 친 것과 같다. 일하는 중이면 차례 뒤로 줄 선다),
//           터미널은 orca terminal send --enter(그 터미널 입력칸에 붙여 넣고 Enter)
//   닫기: 터미널만 orca terminal close. 채팅은 orca 명령에 닫기가 없고, /exit을 보내도 "isn't available"이라며 거절한다
// Orca가 없거나 꺼져 있으면 null을 돌려준다 (그때는 대시보드가 ~/.claude/sessions만 본다).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { tilde } from './folders.mjs';
import { tt } from './i18n.mjs';

const APP = '/Applications/Orca.app/Contents/Resources/bin/orca';
const BIN = () => process.env.DUGOUT_ORCA ?? (existsSync(APP) ? APP : 'orca');
export const firstLine = (s, n = 140) => { const l = (String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? '').replace(/\*\*|`/g, '').replace(/^#+\s*/, ''); return l.length > n ? l.slice(0, n) + '…' : l; };

function orca(args) {
  return new Promise((resolve, reject) => {
    execFile(BIN(), [...args, '--json'], { timeout: 15_000, maxBuffer: 32 << 20 }, (err, out) => {
      let r; try { r = JSON.parse(out); } catch { return reject(err ?? new Error(tt('err.orcaUnreadable'))); }
      if (!r.ok) return reject(new Error(r.error?.message ?? r.message ?? tt('err.orcaRefused')));
      resolve(r.result);
    });
  });
}

const AGENT_LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', glm: 'GLM' };
const normAgent = a => a === 'antigravity' || a === 'gemini' ? 'agy' : a;

// → [{ id, kind: 'chat'|'terminal', agent, title, project, projectName, branch, status: 'working'|'idle', state, since, text, reply }] | null
export async function orcaAgents() {
  let r; try { r = await orca(['agent', 'list']); } catch { return null; }
  return (r.agents ?? []).filter(a => (a.hostId ?? 'local') === 'local').map(a => {
    const path = String(a.worktreeId ?? '').split('::')[1] ?? null;
    const working = a.state === 'working';
    const agent = normAgent(a.agent);
    return {
      id: a.orcaSessionId, kind: a.kind, agent, title: a.title ?? null,
      project: path && tilde(path), projectName: a.repo ?? (path && basename(path)), branch: a.workspace ?? null,
      where: 'Orca', status: working ? 'working' : 'idle', state: a.state, since: a.updatedAt ?? null,
      text: a.lastAssistantMessage ?? '',
      reply: working ? null : (a.lastAssistantMessage ? { label: AGENT_LABEL[agent] ?? agent, text: firstLine(a.lastAssistantMessage) } : null),
      pane: a.paneKey ?? null,
    };
  }).sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 마지막 답 전문. agent list는 채팅의 답을 200자로 줄이고 줄바꿈도 없애서, 대화 기록(agent read)에서 같은 답을 찾아 쓴다. 못 찾으면 줄인 글 그대로
const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export async function fullAnswer(a) {
  if (a.kind !== 'chat' || !a.text) return a.text;
  let r; try { r = await orca(['agent', 'read', `orca_session_id:${a.id}`, '--limit', '50']); } catch { return a.text; }
  return answerIn(a, r);
}
function answerIn(a, r) {
  if (a.kind !== 'chat' || !a.text) return a.text;
  const head = flat(a.text).slice(0, 150);
  return (r?.entries ?? []).findLast(e => e.kind === 'message' && e.role === 'assistant' && flat(e.text).startsWith(head))?.text ?? a.text;
}

// 하나를 열 때: 마지막 답 전문과 최근 대화(Orca가 주는 만큼, 많아야 100개) → { id, kind, agent, title, status, project, text, entries: [{ role, text }], limited } | null
export async function agentDetail(id) {
  const a = (await orcaAgents() ?? []).find(x => x.id === id);
  if (!a) return null;
  let r = null; try { r = await orca(['agent', 'read', `orca_session_id:${a.id}`, '--limit', '100']); } catch {}
  const entries = (r?.entries ?? []).filter(e => e.kind === 'message' && ['user', 'assistant'].includes(e.role) && e.text?.trim()).map(e => ({ role: e.role === 'user' ? 'user' : 'ai', text: e.text }));
  return { id: a.id, kind: a.kind, agent: a.agent, title: a.title, status: a.status, project: a.project, text: answerIn(a, r), entries, limited: !!r?.limited };
}

// Orca에 등록된 레포 이름, 목록 순서대로. Orca가 없으면 [], 대답하지 않으면 null
export async function orcaRepos() {
  try { return [...new Set(((await orca(['repo', 'list'])).repos ?? []).map(r => basename(r.path ?? '') || r.displayName).filter(Boolean))]; } catch (e) { return e.code === 'ENOENT' ? [] : null; }
}
// agent list의 paneKey(탭:칸)로 터미널을 찾는다
async function terminalOf(a) {
  const [tab, leaf] = String(a.pane ?? '').split(':');
  return (await orca(['terminal', 'list'])).terminals?.find(x => x.tabId === tab && x.leafId === leaf) ?? null;
}
// 터미널 세션 끝내기: 그 칸 하나만 닫는다 (--tab, --all은 다른 칸까지 닫는다)
export async function closeAgent(id) {
  const list = await orcaAgents(); if (!list) throw new Error(tt('err.orcaSilent'));
  const a = list.find(x => x.id === id);
  if (!a) throw new Error(tt('err.orcaSessionGone'));
  if (a.kind !== 'terminal') throw new Error(tt('err.orcaChatDelete'));
  const t = await terminalOf(a); if (!t) throw new Error(tt('err.orcaTermGone'));
  await orca(['terminal', 'close', '--terminal', t.handle]);
  return { ok: true };
}

// 터미널의 AI가 하던 답을 멈춘다 (Esc). 채팅은 lib/orca-chat.mjs의 stopChat
export async function escAgent(a) {
  const t = await terminalOf(a); if (!t) throw new Error(tt('err.orcaTermGone'));
  await orca(['terminal', 'send', '--terminal', t.handle, '--text', '\x1b']);
  return { ok: true };
}

// 채팅·터미널에 사용자가 친 것처럼 보낸다. → { ok: true } (실패하면 throw)
export async function sendToAgent(id, text, { now = false } = {}) {
  text = String(text ?? '').trim();
  if (!text) throw new Error(tt('err.nothingToSay'));
  const a = (await orcaAgents() ?? []).find(x => x.id === id);
  if (!a) throw new Error(tt('err.orcaChatGone'));
  if (a.kind === 'chat') { await orca(['agent', 'send', `orca_session_id:${a.id}`, text, ...(now ? ['--now'] : [])]); return { ok: true }; }
  const t = await terminalOf(a);
  if (!t?.writable) throw new Error(tt('err.orcaTermWrite'));
  await orca(['terminal', 'send', '--terminal', t.handle, '--text', text, '--enter']);
  return { ok: true };
}
