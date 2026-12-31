// 열린 세션: 사용자가 대화형으로 띄운 AI를 한 목록으로 모은다. 출처는 셋이고, 하나가 없어도 나머지는 돈다.
//   Orca 채팅·터미널 (Orca가 켜져 있으면): 보기 + 답장
//   lycao 터미널 (lib/pty.mjs, lycao run이나 웹에서 띄운 것): 보기 + 답장. Orca·tmux 없이 된다
//   tmux 칸 (tmux가 있으면): 보기 + 답장. Claude가 아닌 AI(Codex, Antigravity …)도
//   그 밖의 Claude Code 세션 (~/.claude/sessions, 아무 터미널): 보기. 맥 iTerm2·Terminal.app이면 답장도
//   그 밖의 터미널에서 켠 Codex·Antigravity (lib/term-ai.mjs): 위와 같다. id = tty:<pid>-<켠 때>
//   다른 기기의 Claude Code·Codex·Antigravity (lib/remote.mjs, hosts.json에 적은 기기만): 보기만. 이름표 = host
//   짝을 지은 다른 기기의 lycao (lib/peers.mjs): 그쪽 열린 세션 전부. 보기 + 답장. id = p:<기기>:<그쪽 id>
// 같은 세션이 여러 출처에 나오면(Orca 터미널 안의 Claude, tmux 안의 Claude) 답장할 수 있는 쪽 하나만 남긴다.
import { branchOf } from './branch.mjs';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, realpathSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT, alive } from './room.mjs';
import { orcaAgents, agentDetail, sendToAgent, closeAgent, escAgent } from './orca.mjs';
import { firstLine } from './preview.mjs';
import { chatOptions, setChatOptions, stopChat, stopChatTask, orcaLinkOn, chatAsks } from './orca-chat.mjs';
import { openSessions, claudeTranscript } from './sessions.mjs';
import { withAgents } from './subagents.mjs';
import { agyKey, agyUsageOf, findAgyTranscript, isAgyFile, readAgyTurns } from './agy-sessions.mjs';
import { transcriptOf, readTurns, findTranscript, waitingIn, lastStep, usageOf, tasksOf, packingOf } from './transcript.mjs';
import { readCodexTurns, findCodexTranscript, codexUsageOf, codexStatusOf } from './codex-sessions.mjs';
import { agentOf, tmuxPanes, capture, activity, screenLine, sendText, sendKey, closePane, projectNameOf, CLIS } from './tmux.mjs';
import { claudeCap } from './context.mjs';
import { tilde, untilde } from './folders.mjs';
import { ptyList, ptyScreen, ptyWrite, ptyKey, ptyKill } from './pty.mjs';
import { repoOf } from './servers.mjs';
import { remoteSessions, tailFile } from './remote.mjs';
import { termTtys, ttysOf, termOf, termSend, termKey } from './macterm.mjs';
import { statusOf, termAi, termAis } from './term-ai.mjs';
import { peerSessions, peerDetail, peerHistory, peerSend, peerKey, peerClose, peerStop, peerStopTask, peerOptions } from './peers.mjs';
import { tt } from './i18n.mjs';
import { loadTitles, named } from './titles.mjs';

const LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', glm: 'GLM' };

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
export function mergeSessions({ orca, panes, ptys = [], claude, others = [], table, terms = new Map(), now = Date.now() }) {
  const out = [];
  const byPid0 = new Map(claude.map(s => [s.pid, s]));
  // lycao 터미널: 셸 없이 AI를 바로 띄워서 터미널 pid = AI pid
  for (const t of ptys) {
    const agent = t.cli === 'glm' ? 'glm' : t.cli ?? agentOf([t.cmd, ...t.args].join(' ')) ?? t.cmd;
    const cc = agent === 'claude' ? byPid0.get(t.pid) : null;
    const working = cc ? cc.status === 'working' : now - t.changedAt < 8_000;
    out.push({
      id: `pty:${t.id}`, source: 'pty', kind: 'terminal', agent, session: t.id,
      title: cc?.name ?? t.title ?? tt('live.sessionTitle', { name: LABEL[agent] ?? agent }),
      project: t.cwd && tilde(t.cwd), projectName: projectNameOf(t.cwd), branch: null, where: 'lycao',
      status: working ? 'working' : 'idle', state: cc?.state ?? null, since: cc ? cc.since : t.changedAt,
      reply: cc ? cc.reply : (working ? null : (x => x ? { label: LABEL[agent] ?? agent, text: x } : null)(screenLine(t.screen ?? ''))),
      ...(cc?.packing && { packing: cc.packing }), claudeId: cc?.id ?? null, canReply: true, attach: `lycao attach ${t.id}`,
    });
  }
  for (const a of orca ?? []) { const { text, ...rest } = a; out.push({ ...rest, source: 'orca', canReply: true }); }
  const byPid = new Map(claude.map(s => [s.pid, s]));
  for (const p of panes) {
    const cc = p.agent === 'claude' ? byPid.get(p.agentPid) : null;
    const changed = cc ? null : activity(p.paneId, p.screen ?? '', now);
    const working = cc ? cc.status === 'working' : now - changed < 8_000;
    out.push({
      id: `tmux:${p.paneId}`, source: 'tmux', kind: 'terminal', agent: p.agent, session: p.session,
      title: cc?.name ?? (p.session.startsWith('dugout-') ? tt('live.sessionTitle', { name: LABEL[p.agent] ?? p.agent }) : p.session),
      project: p.cwd && tilde(p.cwd), projectName: projectNameOf(p.cwd), branch: null, where: 'tmux',
      status: working ? 'working' : 'idle', state: cc?.state ?? null, since: cc ? cc.since : changed,
      reply: cc ? cc.reply : (working ? null : (t => t ? { label: LABEL[p.agent] ?? p.agent, text: t } : null)(screenLine(p.screen ?? ''))),
      ...(cc?.packing && { packing: cc.packing }), claudeId: cc?.id ?? null, canReply: true, attach: `tmux attach -t ${p.session}`,
    });
  }
  // 나머지 Claude Code 세션: tmux 칸에 이미 나온 것, Orca가 켜져 있을 때 Orca 안의 것은 뺀다
  const inPanes = new Set([...panes.map(p => p.agentPid), ...ptys.map(t => t.pid)]);
  for (const s of claude) {
    if (inPanes.has(s.pid)) continue;
    if (orca && (s.entrypoint === 'orca' || hostOf(s.pid, table) === 'orca')) continue;
    const { pid, entrypoint, cwd, ...rest } = s;
    // 맥 iTerm2·Terminal.app 안이면 답장도 된다 (lib/macterm.mjs). terms = pid → 'iterm' | 'terminal'
    const it = terms.get(pid);
    out.push({ ...rest, ...(it && { where: it === 'iterm' ? 'iTerm2' : 'Terminal', term: it }), id: `cc:${s.id}`, claudeId: s.id, pid, source: 'claude', kind: 'terminal', agent: 'claude', title: s.name, branch: null, canReply: !!it });
  }
  for (const x of others) {
    const it = terms.get(x.pid), s = x.status, name = LABEL[x.agent];
    out.push({
      id: x.id, source: 'term', kind: 'terminal', agent: x.agent, title: tt('live.sessionTitle', { name }), project: tilde(x.cwd), projectName: projectNameOf(x.cwd), branch: null,
      where: it === 'iterm' ? 'iTerm2' : it ? 'Terminal' : tt('src.terminal'), ...(it && { term: it }), pid: x.pid, claudeId: null, canReply: !!it,
      status: s?.working ? 'working' : 'idle', state: null, since: s?.since ?? x.started, reply: s?.working ? (s.user && { label: null, ...s.user }) : (s?.reply && { label: name, ...s.reply }),
    });
  }
  return out.sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 안 본 답: 세션이 일을 마친 시각이 사용자가 그 세션을 마지막으로 본 시각보다 뒤면 답 기다림이다.
//   본 시각은 <ROOT>/sessions-seen.json { id: ms }. 처음 보는 세션은 이미 본 것으로 친다 (lycao를 켜기 전부터 있던 답이 한꺼번에 뜨지 않게)
//   목록에서 빠진 세션도 KEEP개까지 남겨 둔다. Orca나 터미널을 껐다 켜면 세션이 잠깐 사라졌다 돌아오는데, 바로 지우면 안 읽은 답이 읽은 것이 된다
const KEEP = 500;
const SEEN = () => join(ROOT, 'sessions-seen.json');
const loadSeen = () => { try { return JSON.parse(readFileSync(SEEN(), 'utf8')); } catch { return {}; } };
function saveSeen(m) { try { mkdirSync(ROOT, { recursive: true }); writeFileSync(SEEN() + '.tmp', JSON.stringify(m)); renameSync(SEEN() + '.tmp', SEEN()); } catch {} }
// 일을 마친 시각: 쉬는 중일 때 마지막 답 시각, 없으면 상태가 바뀐 시각
export const doneAt = x => x.status === 'idle' ? (x.reply?.ts ?? x.since ?? null) : null;
// → { list(각 세션에 unseen), seen(새 표), changed }  (순수 함수)
export function markUnseen(list, seen, now = Date.now()) {
  const next = {}; let changed = false;
  for (const x of list) {
    const at = doneAt(x);
    next[x.id] = seen[x.id] ?? at ?? now; // 처음 보는 세션의 지난 답은 그 답이 온 때 읽은 것으로 친다 (방금 읽은 것으로 보이지 않게)
    if (seen[x.id] == null) changed = true;
    x.unseen = at != null && at > next[x.id];
    x.readAt = at != null && !x.unseen ? next[x.id] : null; // 그 답을 읽은 시각
  }
  const gone = Object.entries(seen).filter(([id]) => !(id in next)).sort((a, b) => b[1] - a[1]);
  Object.assign(next, Object.fromEntries(gone.slice(0, KEEP))); if (gone.length > KEEP) changed = true;
  return { list, seen: next, changed };
}
export const sessionSeenAt = id => loadSeen()[id] ?? 0;
export function markSessionSeen(id, at = Date.now()) { const m = loadSeen(); if ((m[id] ?? 0) < at) { m[id] = at; saveSeen(m); } }
// 안 읽은 것으로 되돌린다: 본 시각을 그 답(at) 바로 앞으로. 앞으로 당기기만 한다
export function markSessionUnseen(id, at) { const m = loadSeen(); if (at > 0 && (m[id] ?? Infinity) >= at) { m[id] = at - 1; saveSeen(m); } }

// 숨긴 외부 세션(Orca 채팅처럼 lycao가 닫을 수 없는 세션). 평소 목록·허들·프로젝트에서 완전히 뺀다
const HIDDEN = () => join(ROOT, 'hidden-sessions.json');
export function hiddenSessions() { try { const a = JSON.parse(readFileSync(HIDDEN(), 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } }
export function hideSession(id, on = true) {
  if (typeof id !== 'string' || !id) throw new Error(tt('err.noSessionId'));
  const rest = hiddenSessions().filter(x => x !== id);
  const next = on ? [...rest, id].slice(-1000) : rest;
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(HIDDEN() + '.tmp', JSON.stringify(next), { mode: 0o600 });
  renameSync(HIDDEN() + '.tmp', HIDDEN());
  return { ok: true };
}

// Orca는 Claude가 차례를 마치고 백그라운드 셸만 돌릴 때도 working이라고 한다. 그 Claude의 상태 파일이 shell·idle이면 쉬는 중으로 고친다
//   Orca 세션과 Claude 프로세스는 Orca가 넣어 주는 환경 변수로 잇는다: 터미널은 ORCA_AGENT_PANE(= 칸 paneKey), 채팅은 ORCA_AGENT_SESSION_ID(= Orca 세션 ID)
const envOf = pid => new Promise(resolve => {
  try { return resolve(readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')); } catch {}
  execFile('ps', ['eww', '-o', 'command=', '-p', String(pid)], (err, out) => resolve(err ? [] : String(out).split(' ')));
});
//   그 환경 변수는 그 Claude가 띄운 다른 Claude도 물려받는다. 딸린 것의 상태를 채팅의 상태로 읽으면 일하는 중인 채팅이 쉬는 것으로 보여 보낸 말이 대기열을 건너뛴다.
//   그래서 다른 Claude 밑에서 도는 것은 빼고(table), 부모가 먼저 꺼져 가릴 수 없는 것이 남으면 모두 쉴 때만 고친다
export async function settleOrca(orca, claude, env = envOf, table = new Map()) {
  const busy = (orca ?? []).filter(a => a.agent === 'claude' && a.state === 'working' && (a.pane || a.id));
  const resting = claude.filter(s => ['shell', 'idle'].includes(s.state));
  if (!busy.length || !resting.length && !claude.some(s => s.reply || s.packing)) return;
  const by = new Map(), pids = new Set(claude.map(s => s.pid)); // 칸·채팅 → 거기 속한 Claude들
  const nested = pid => { for (let p = table.get(pid)?.ppid, i = 0; p > 1 && i < 30; p = table.get(p)?.ppid, i++) if (pids.has(p)) return true; return false; };
  await Promise.all(claude.filter(s => !nested(s.pid)).map(async s => { for (const e of await env(s.pid)) { const m = e.match(/^ORCA_AGENT_(?:PANE|SESSION_ID)=(.+)$/); if (m) by.set(m[1], [...by.get(m[1]) ?? [], s]); } }));
  for (const a of busy) {
    const own = by.get(a.pane) ?? by.get(a.id) ?? [], s = own[0]; if (!s) continue;
    // 일하는 중이면 시킨 말과 압축하는 중인지를 넘겨준다. Orca는 둘 다 알려 주지 않는다
    const at = own.find(x => !resting.includes(x)); if (at) { if (at.reply) a.reply = at.reply; if (at.packing) a.packing = at.packing; continue; }
    a.status = 'idle'; a.state = 'done'; a.shell = s.state === 'shell'; a.since = s.since ?? a.since;
    // 새 말을 받은 직후에는 Orca가 앞의 답을 비웠는데 Claude의 상태는 아직 쉬는 중이다. 답이 없는 대화로 보면 진행 중 목록에서 잠깐 빠지므로 기록의 마지막 답을 쓴다
    const last = a.text ? firstLine(a.text) : s.reply?.text; if (last) a.reply = { label: 'Claude', text: last };
  }
}

// 지금 열린 세션 전부 (안 본 답 표시 포함)
//   away에 배열을 주면 목록에서 숨긴 세션을 거기에 담아 준다 (다시 꺼내는 화면용)
export async function liveSessions(away) {
  const { list, seen, changed } = markUnseen(await collectSessions({ away }), loadSeen());
  if (changed) saveSeen(seen);
  return list;
}
export async function collectSessions({ peers = true, away = [] } = {}) {
  const [orca, table, remote, far] = await Promise.all([orcaAgents(), procTable(), remoteSessions().catch(() => []), peers ? peerSessions().catch(() => []) : []]);
  const [panes, ptys] = await Promise.all([tmuxPanes(table), ptyList()]);
  await Promise.all(ptys.filter(t => t.cli !== 'claude').map(async t => { try { t.screen = (await ptyScreen(t.id, 40)).screen; } catch { t.screen = ''; } }));
  // Claude가 아닌 칸은 화면으로 상태·미리보기를 짐작한다
  await Promise.all(panes.filter(p => p.agent !== 'claude').map(async p => { try { p.screen = await capture(p.paneId, 40); } catch { p.screen = ''; } }));
  const claude = openSessions();
  // Orca 채팅의 Claude는 뒤에서 명령이나 서브에이전트가 돌아도 shell이 아니라 idle이라고 한다. 기록을 보고 고친다
  for (const s of claude) if (s.state === 'idle' && tasksOf(transcriptOf(s.cwd, s.id), s.startedAt).length) s.state = 'shell';
  for (const s of claude) if (s.status === 'working') { const at = packingOf(transcriptOf(s.cwd, s.id), claudeCap()); if (at) s.packing = at; }
  await settleOrca(orca, claude, envOf, table);
  const known = new Set([...panes.map(p => p.agentPid), ...ptys.map(t => t.pid)]), others = await termAis(table, pid => known.has(pid) || !!hostOf(pid, table));
  // 그냥 터미널에서 켠 것 중 iTerm2·Terminal.app 안에 있는 것 (pid → 앱)
  const ttys = await ttysOf([...claude, ...others].map(s => s.pid)), open = ttys.size ? await termTtys() : new Map();
  const terms = new Map([...ttys].filter(([, t]) => open.has(t)).map(([p, t]) => [p, open.get(t)]));
  const list = mergeSessions({ orca, panes, ptys, claude, others, table, terms });
  // 워크트리나 하위 폴더에서 켠 세션도 원래 레포 이름으로 묶는다 (Orca는 레포 이름을 준다)
  for (const x of list) {
    if (x.agent === 'codex' && !['orca', 'term'].includes(x.source) && x.project) {
      const cf = findCodexTranscript(untilde(x.project));
      const cs = cf && codexStatusOf(cf);
      if (cs) {
        x.status = cs.working ? 'working' : 'idle';
        if (cs.since) x.since = cs.since;
        if (cs.working && cs.user) x.reply = { label: null, ...cs.user };
        else if (!cs.working && cs.reply) x.reply = { label: 'Codex', ...cs.reply };
      }
    }
    if (x.source !== 'orca' && x.project) { let r = null; try { r = repoOf(realpathSync(untilde(x.project))); } catch {} if (r) x.projectName = basename(r.path); }
    if (x.project) { const { gone, ...b } = branchOf(untilde(x.project)); if (gone && !['peer', 'remote'].includes(x.source)) x.gone = true; Object.assign(x, b.branch || x.source !== 'orca' ? b : { main: b.main }); } // Orca는 브랜치가 아니라 작업 칸 이름을 준다
  }
  // 같은 기기를 hosts.json(SSH)과 lycao 연결 양쪽으로 보면 같은 Claude 세션이 두 번 나온다. lycao 연결 쪽만 남긴다
  const viaPeer = new Set(far.map(x => x.farClaudeId).filter(Boolean));
  const hidden = new Set(hiddenSessions());
  const titles = loadTitles();
  return [...list, ...remote.filter(x => !viaPeer.has(x.id.split(':').slice(2).join(':'))), ...far]
    .map(x => named(x, titles)).filter(x => !hidden.has(x.id) || !away.push(x))
    .sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 서버를 켠 대화 찾기. mark = 그 서버에 남은 표시 { claude: Claude 세션 ID, orca: Orca 칸, tmux: tmux 칸 }
//   같은 칸에서 새 대화를 시작했을 수 있어서, Orca 터미널은 그 Claude 세션이 아직 열려 있을 때만 잇는다
export function sessionOfMark(mark, sessions, openIds) {
  if (!mark?.claude) return null;
  return sessions.find(x => x.source === 'orca' ? x.pane === mark.orca && (x.kind === 'chat' || openIds.has(mark.claude)) : x.claudeId === mark.claude) ?? null;
}

const paneOf = id => { const m = String(id).match(/^tmux:(%\d+)$/); if (!m) throw new Error(tt('err.notTmux')); return m[1]; };
// 하나 열기: 대화 기록의 마지막 쪽 + (tmux면) 화면. 앞쪽은 sessionHistory로 이어 읽는다
//   turns = { key, items, start }  key = 기록 파일의 세션 ID (/clear로 새 대화가 되면 바뀐다), start = 더 읽을 위치(0이면 처음까지)
//   기록 파일을 못 찾은 Orca 세션은 Orca가 준 최근 대화만 { items, start: 0, limited }, 기록을 못 읽는 AI는 null(화면만)
export const sessionFile = id => isAgyFile(FILES.get(id)) ? null : FILES.get(id) ?? null; // sessionDetail이 찾아 둔 기록 파일. Antigravity의 것은 이어 열거나 쓴 양을 셀 수 없어서 주지 않는다 (말은 talkOf로)
export const talkOf = (id, limit) => isAgyFile(FILES.get(id)) ? readAgyTurns(FILES.get(id), { limit }) : null;
const FILES = new Map(); // 세션 id → 기록 파일. 화면이 보낸 경로를 쓰지 않으려고 서버가 기억한다
const VIEW = { think: true, limit: 80 }; // 대화 화면: 생각도 넣고, 생각만큼 더 읽는다
const isCodexFile = f => !!f && basename(f).startsWith('rollout-');
const readerOf = f => isCodexFile(f) ? readCodexTurns : isAgyFile(f) ? readAgyTurns : readTurns, keyOf = f => isAgyFile(f) ? agyKey(f) : basename(f, '.jsonl');
function turnsOf(id, file) {
  if (!file) { FILES.delete(id); return null; }
  FILES.set(id, file);
  return { key: keyOf(file), ...readerOf(file)(file, VIEW) };
}
export async function sessionHistory(id, key, before) {
  if (id.startsWith('p:')) return peerHistory(id, key, before).catch(() => null);
  if (!FILES.has(id)) await sessionDetail(id);
  const file = FILES.get(id);
  return file && keyOf(file) === key ? readerOf(file)(file, { ...VIEW, before }) : null;
}
// 그 기록의 Claude가 백그라운드로 돌리는 것과 서브에이전트 → [{ id, what, at, agent? }] (lib/subagents.mjs). 꺼진 Claude의 것은 함께 꺼졌다
const claudeOf = file => file && openSessions().find(s => s.id === basename(file, '.jsonl'));
const tasksIn = (file, s = claudeOf(file)) => s ? withAgents(file, tasksOf(file, s.startedAt), !['idle', 'shell'].includes(s.state)) : [];
const shown = l => l.length > 0 && { tasks: l.map(({ id, ...t }) => t) }; // 여기서 하나씩 끌 수 없는 세션은 ID를 주지 않는다. 화면은 ID가 있는 것에만 중지를 둔다
const lastAnswer = t => t?.items.findLast(x => x.role === 'ai')?.text ?? '';
const ptyOf = id => { const m = String(id).match(/^pty:([0-9a-f]{8})$/); if (!m) throw new Error(tt('err.notPty')); return m[1]; };
export async function sessionDetail(id) {
  const d = await detailOf(id), at = d?.working && d.agent === 'claude' && !d.packing ? packingOf(FILES.get(id), claudeCap()) : null;
  return at ? { ...d, packing: at } : d; // packing = 대화를 압축하기 시작한 때. 붙은 기기의 것은 그쪽이 붙여 준다
}
async function detailOf(id) {
  if (id.startsWith('p:')) return peerDetail(id);
  if (id.startsWith('pty:')) {
    let t; try { t = await ptyScreen(ptyOf(id), 60); } catch { return null; }
    const agent = t.cli ?? agentOf([t.cmd, ...t.args].join(' ')) ?? t.cmd;
    const file = agent === 'claude' ? claudeTranscript({ pid: t.pid }) : agent === 'codex' ? findCodexTranscript(t.cwd) : null;
    const turns = turnsOf(id, file);
    const busy = agent === 'codex' && file ? !!codexStatusOf(file)?.working : !!(turns && openSessions().find(s => s.pid === t.pid)?.status === 'working');
    const usage = file ? (isCodexFile(file) ? codexUsageOf(file) : usageOf(file)) : null;
    return { working: busy, waiting: busy && agent === 'claude' ? waitingIn(file) : [], id, source: 'pty', agent, title: t.title ?? tt('live.sessionTitle', { name: LABEL[agent] ?? agent }), text: lastAnswer(turns), turns, ...(usage && { usage }), ...shown(tasksIn(file)), screen: t.screen, attach: `lycao attach ${t.id}`, canReply: true, canStop: true };
  }
  if (id.startsWith('tmux:')) {
    const paneId = paneOf(id), table = await procTable();
    const p = (await tmuxPanes(table)).find(x => x.paneId === paneId);
    if (!p) return null;
    const screen = await capture(paneId, 60).catch(() => '');
    const file = p.agent === 'claude' ? claudeTranscript({ pid: p.agentPid }) : p.agent === 'codex' ? findCodexTranscript(p.cwd) : null;
    const turns = turnsOf(id, file);
    const busy = p.agent === 'codex' && file ? !!codexStatusOf(file)?.working : !!(turns && openSessions().find(s => s.pid === p.agentPid)?.status === 'working');
    const usage = file ? (isCodexFile(file) ? codexUsageOf(file) : usageOf(file)) : null;
    return { working: busy, waiting: busy && p.agent === 'claude' ? waitingIn(file) : [], id, source: 'tmux', agent: p.agent, title: p.session, text: lastAnswer(turns), turns, ...(usage && { usage }), ...shown(tasksIn(file)), screen, attach: `tmux attach -t ${p.session}`, canReply: true, canStop: true };
  }
  if (id.startsWith('r:')) {
    const [, host, sid] = id.split(':'), x = (await remoteSessions()).find(s => s.id === id);
    if (!x || !/^[\w.@-]+$/.test(host) || !/^[\w-]+$/.test(sid)) return null;
    const file = tailFile(host, sid, x.agent), turns = turnsOf(id, existsSync(file) ? file : null) ?? { key: null, items: [], start: 0 };
    const usage = x.agent === 'claude' ? usageOf(FILES.get(id)) : x.agent === 'codex' && FILES.get(id) ? codexUsageOf(FILES.get(id)) : null;
    return { id, source: 'remote', agent: x.agent, host: x.host, title: x.title, working: x.status === 'working', waiting: [], text: lastAnswer(turns), turns, ...(usage && { usage }), canReply: false };
  }
  if (id.startsWith('tty:')) {
    const x = await termAi(id, procTable); if (!x || !alive(x.pid)) return null;
    const turns = turnsOf(id, x.file), term = await termOf(x.pid), usage = x.file && !isAgyFile(x.file) ? codexUsageOf(x.file) : null, working = !!statusOf(x, x.file)?.working;
    return { id, source: 'term', agent: x.agent, title: tt('live.sessionTitle', { name: LABEL[x.agent] }), text: lastAnswer(turns), turns: turns ?? { key: null, items: [], start: 0 }, ...(usage && { usage }), ...(!usage && isAgyFile(x.file) && (m => m && { using: { model: m } })(agyUsageOf(x.file)?.model)), working, waiting: [], ...(term && { term: term.app }), canReply: !!term, canStop: term?.app === 'iterm' };
  }
  if (id.startsWith('cc:')) {
    const turns = turnsOf(id, claudeTranscript({ id: id.slice(3) }));
    const s = openSessions().find(x => x.id === id.slice(3)), term = s && await termOf(s.pid);
    const usage = usageOf(FILES.get(id));
    return turns ? { id, source: 'claude', agent: 'claude', text: lastAnswer(turns), turns, ...(usage && { usage }), working: s?.status === 'working', waiting: s?.status === 'working' ? waitingIn(FILES.get(id)) : [], ...(s && shown(tasksIn(FILES.get(id), s))), ...(term && { term: term.app }), canReply: !!term, canStop: term?.app === 'iterm' } : null;
  }
  const a = await agentDetail(id); if (!a) return null;
  const { project, entries, limited, ...rest } = a;
  const file = project && a.agent === 'claude' ? findTranscript(untilde(project), entries.map(e => e.text))
    : project && a.agent === 'codex' ? findCodexTranscript(untilde(project), entries.map(e => e.text))
    : a.agent === 'agy' ? findAgyTranscript(entries.map(e => e.text), FILES.get(id)) : null;
  // Orca는 답이 끝나도 백그라운드로 도는 것이 있으면 working이라고 한다. 목록(settleOrca)처럼 그 Claude의 상태로 고친다
  const s = a.agent === 'claude' ? claudeOf(file) : null, busy = a.status === 'working' && !(s && ['shell', 'idle'].includes(s.state)), tasks = s ? tasksIn(file, s) : [];
  // options = 채팅의 모델·노력 수준·권한. null이면 Orca에 닿지 않아 바꿀 수 없다. orcaLink가 false면 사용자가 아직 허락하지 않은 것이다
  const options = a.kind === 'chat' ? await chatOptions(id, a.agent) : undefined;
  const asks = options && ['blocked', 'waiting'].includes(a.state) ? await chatAsks(id) : [];
  const turns = turnsOf(id, file) ?? { key: null, items: entries.map((e, at) => ({ at, ...e, ts: null })), start: 0, limited };
  const usage = file && !isAgyFile(file) ? (isCodexFile(file) ? codexUsageOf(file) : usageOf(file)) : null;
  return { ...rest, ...(a.status === 'working' && !busy && { status: 'idle', state: 'done' }), working: busy, waiting: file && a.agent === 'claude' && busy ? waitingIn(file) : [], turns, ...(tasks.length && (options ? { tasks } : shown(tasks))), ...(usage && { usage }), ...(options !== undefined && { options, orcaLink: orcaLinkOn() }), ...(asks.length && { asks }), source: 'orca', canReply: true, canStop: true };
}
// 열린 세션의 AI가 마지막으로 도구 하나를 마친 때 (lib/queue.mjs가 틈을 찾을 때). 기록을 못 읽는 세션은 null
export async function stepOf(id) {
  if (!FILES.has(id)) await sessionDetail(id);
  return FILES.has(id) ? lastStep(FILES.get(id)) : null;
}
// now: 일하는 중이면 끼어든다 (Orca 채팅만 따로 말해야 한다. 터미널 Claude Code는 다음 도구를 쓰기 전에 읽는다)
export async function sendToSession(id, text, { now = false } = {}) {
  if (id.startsWith('p:')) return peerSend(id, text);
  if (id.startsWith('pty:')) return ptyWrite(ptyOf(id), text);
  if (id.startsWith('tmux:')) return sendText(paneOf(id), text);
  if (/^(?:cc|tty):/.test(id)) return termSend(await ccTerm(id), text);
  if (id.startsWith('r:')) throw new Error(tt('err.readOnlyRemote'));
  return sendToAgent(id, text, { now });
}
// 모델·노력 수준 바꾸기 { model?, effort? }. Orca 채팅만 된다 (터미널은 /model, /effort를 친다)
export async function setSessionOptions(id, o) {
  if (id.startsWith('p:')) return peerOptions(id, o);
  const a = (await orcaAgents() ?? []).find(x => x.id === id);
  if (a?.kind !== 'chat') throw new Error(tt('err.orcaChatGone'));
  return setChatOptions(id, a.agent, o);
}
// 그냥 터미널에서 켠 AI가 iTerm2·Terminal.app 안에 있으면 { tty, app }
async function ccTerm(id) {
  const s = id.startsWith('tty:') ? await termAi(id, procTable) : openSessions().find(x => x.id === id.slice(3)), term = s && await termOf(s.pid);
  if (!term) throw new Error(tt('err.readOnlyLocal'));
  return term;
}
export const keyToSession = async (id, key) => /^(?:cc|tty):/.test(id) ? termKey(await ccTerm(id), key) : id.startsWith('p:') ? peerKey(id, key) : id.startsWith('pty:') ? ptyKey(ptyOf(id), key) : sendKey(paneOf(id), key);
// 하던 답만 멈춘다. 세션과 대화는 그대로다 → { stopped } 그사이 답이 끝났으면 false
//   터미널은 Esc를 누른다. 쉬는 Claude에서 Esc는 다른 뜻(되감기)이라 일하는 중일 때만 보낸다
export async function stopSession(id) {
  if (id.startsWith('p:')) return peerStop(id);
  if (id.startsWith('r:')) throw new Error(tt('err.readOnlyRemote'));
  if (!/^(pty|tmux|cc|tty):/.test(id)) {
    const a = (await orcaAgents() ?? []).find(x => x.id === id); if (!a) throw new Error(tt('err.orcaSessionGone'));
    if (a.kind === 'chat') return stopChat(id);
    if (a.status !== 'working') return { stopped: false };
    await escAgent(a); return { stopped: true };
  }
  const d = await sessionDetail(id); if (!d) throw new Error(tt('err.noSession'));
  if (!d.working) return { stopped: false };
  await keyToSession(id, 'Escape'); return { stopped: true };
}
// 백그라운드로 도는 것 하나만 멈춘다. Orca 채팅만 된다 → { stopped } 그사이 끝났으면 false
export async function stopSessionTask(id, task) {
  if (id.startsWith('p:')) return peerStopTask(id, task);
  const d = /^(r|pty|tmux|cc|tty):/.test(id) ? null : await sessionDetail(id);
  if (!d?.tasks?.some(t => t.id && t.id === task)) throw new Error(tt('err.taskGone'));
  return stopChatTask(id, task);
}
// 세션 끝내기. 누르는 사이에 AI가 끝나고 셸이나 편집기만 남은 칸은 닫지 않는다
export async function closeSession(id) {
  if (/^(?:cc|tty):/.test(id)) throw new Error(tt('err.readOnlyClose'));
  if (id.startsWith('p:')) return peerClose(id);
  if (id.startsWith('pty:')) return ptyKill(ptyOf(id));
  if (!id.startsWith('tmux:')) return closeAgent(id);
  const paneId = paneOf(id);
  if (!(await tmuxPanes(await procTable())).some(p => p.paneId === paneId)) throw new Error(tt('err.paneNoAi'));
  return closePane(paneId);
}
export { CLIS };
