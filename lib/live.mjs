// 열린 세션: 사용자가 대화형으로 띄운 AI를 한 목록으로 모은다. 출처는 셋이고, 하나가 없어도 나머지는 돈다.
//   Orca 채팅·터미널 (Orca가 켜져 있으면): 보기 + 답장
//   tmux 칸 (tmux가 있으면): 보기 + 답장. Claude가 아닌 AI(Codex, Antigravity …)도
//   그 밖의 Claude Code 세션 (~/.claude/sessions, 아무 터미널): 보기만
// 같은 세션이 여러 출처에 나오면(Orca 터미널 안의 Claude, tmux 안의 Claude) 답장할 수 있는 쪽 하나만 남긴다.
import { execFile } from 'node:child_process';
import { orcaAgents, agentDetail, sendToAgent } from './orca.mjs';
import { openSessions, claudeAnswer } from './sessions.mjs';
import { tmuxPanes, capture, activity, screenLine, sendText, sendKey, closePane, projectNameOf, CLIS } from './tmux.mjs';
import { tilde } from './folders.mjs';

const LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode' };

// 프로세스 표 → Map pid → { ppid, args }
export function procTable() {
  return new Promise(resolve => execFile('ps', ['-A', '-o', 'pid=,ppid=,args='], { maxBuffer: 16 << 20 }, (err, out) => {
    const t = new Map();
    if (!err) for (const l of out.split('\n')) { const m = l.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/); if (m) t.set(Number(m[1]), { ppid: Number(m[2]), args: m[3] }); }
    resolve(t);
  }));
}
// 그 프로세스를 띄운 곳: 조상 중에 Orca 앱이나 tmux 서버가 있는지
export function hostOf(pid, table) {
  for (let q = table.get(pid)?.ppid, i = 0; q && q > 1 && i < 12; q = table.get(q)?.ppid, i++) {
    const a = table.get(q)?.args ?? '';
    if (/Orca/.test(a)) return 'orca';
    if (/(^|\/)tmux(:| |$)/.test(a)) return 'tmux';
  }
  return null;
}

// 세 출처를 합친다 (순수 함수라 테스트가 출처를 바꿔 끼운다)
//   orca: orcaAgents() 결과 | null, panes: tmux 칸 [{ ..., screen }], claude: openSessions() 결과, table: 프로세스 표
export function mergeSessions({ orca, panes, claude, table, now = Date.now() }) {
  const out = [];
  for (const a of orca ?? []) { const { text, pane, ...rest } = a; out.push({ ...rest, source: 'orca', canReply: true }); }
  const byPid = new Map(claude.map(s => [s.pid, s]));
  for (const p of panes) {
    const cc = p.agent === 'claude' ? byPid.get(p.agentPid) : null;
    const changed = cc ? null : activity(p.paneId, p.screen ?? '', now);
    const working = cc ? cc.status === 'working' : now - changed < 8_000;
    out.push({
      id: `tmux:${p.paneId}`, source: 'tmux', kind: 'terminal', agent: p.agent, session: p.session,
      title: cc?.name ?? (p.session.startsWith('dugout-') ? `${LABEL[p.agent] ?? p.agent} 세션` : p.session),
      project: p.cwd && tilde(p.cwd), projectName: projectNameOf(p.cwd), branch: null, where: 'tmux',
      status: working ? 'working' : 'idle', since: cc ? cc.since : changed,
      reply: cc ? cc.reply : (working ? null : (t => t ? { label: LABEL[p.agent] ?? p.agent, text: t } : null)(screenLine(p.screen ?? ''))),
      canReply: true, attach: `tmux attach -t ${p.session}`,
    });
  }
  // 나머지 Claude Code 세션: tmux 칸에 이미 나온 것, Orca가 켜져 있을 때 Orca 안의 것은 뺀다
  const inPanes = new Set(panes.map(p => p.agentPid));
  for (const s of claude) {
    if (inPanes.has(s.pid)) continue;
    if (orca && (s.entrypoint === 'orca' || hostOf(s.pid, table) === 'orca')) continue;
    const { pid, entrypoint, cwd, ...rest } = s;
    out.push({ ...rest, id: `cc:${s.id}`, pid, source: 'claude', kind: 'terminal', agent: 'claude', title: s.name, branch: null, canReply: false });
  }
  return out.sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 지금 열린 세션 전부
export async function liveSessions() {
  const [orca, table] = await Promise.all([orcaAgents(), procTable()]);
  const panes = await tmuxPanes(table);
  // Claude가 아닌 칸은 화면으로 상태·미리보기를 짐작한다
  await Promise.all(panes.filter(p => p.agent !== 'claude').map(async p => { try { p.screen = await capture(p.paneId, 40); } catch { p.screen = ''; } }));
  return mergeSessions({ orca, panes, claude: openSessions(), table });
}

const paneOf = id => { const m = String(id).match(/^tmux:(%\d+)$/); if (!m) throw new Error('tmux 세션이 아닙니다.'); return m[1]; };
// 하나 열기: 마지막 답 전문 + (tmux면) 화면
export async function sessionDetail(id) {
  if (id.startsWith('tmux:')) {
    const paneId = paneOf(id), table = await procTable();
    const p = (await tmuxPanes(table)).find(x => x.paneId === paneId);
    if (!p) return null;
    const screen = await capture(paneId, 60).catch(() => '');
    const ans = p.agent === 'claude' ? claudeAnswer({ pid: p.agentPid }) : null;
    return { id, source: 'tmux', agent: p.agent, title: p.session, text: ans?.text ?? '', screen, attach: `tmux attach -t ${p.session}`, canReply: true };
  }
  if (id.startsWith('cc:')) {
    const ans = claudeAnswer({ id: id.slice(3) });
    return ans ? { id, source: 'claude', agent: 'claude', text: ans.text, canReply: false } : null;
  }
  const a = await agentDetail(id);
  return a && { ...a, source: 'orca', canReply: true };
}
export async function sendToSession(id, text) {
  if (id.startsWith('tmux:')) return sendText(paneOf(id), text);
  if (id.startsWith('cc:')) throw new Error('이 세션은 보기만 됩니다. tmux나 Orca 안에서 켠 세션에만 답장할 수 있습니다.');
  return sendToAgent(id, text);
}
export const keyToSession = (id, key) => sendKey(paneOf(id), key);
export const closeSession = id => closePane(paneOf(id));
export { CLIS };
