// 코치: 프로젝트마다 하나 있는 AI. 그 프로젝트의 채팅을 모두 보고, 사용자가 시키면 채팅에 일을 넘긴다. 파일은 읽기만 한다
//   방(1:1 채널) 하나를 프로젝트의 원래 폴더에서 쓴다. state.coach = 프로젝트 이름. 목록·허들·검색·브리핑에는 나오지 않는다 (lib/dashboard.mjs)
//   AI는 사용자가 말을 걸 때와 맡겨 둔 일이 끝났을 때(lib/relay.mjs)만 돈다. 프로젝트 상황은 duggle이 AI 없이 모아 말에 붙여 준다 (coachNow)
// <ROOT>/coaches.json { 프로젝트 이름: 방 ID }
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adapters } from '../adapters/index.mjs';
import { ROOT, createRoom, isRoom, loadHistory, loadState, newRoomId, saveState, sinceClear } from './room.mjs';
import { indexedRooms, roomInfo } from './dashboard.mjs';
import { collectSessions, sessionDetail } from './live.mjs';
import { idleWorktrees } from './worktree.mjs';
import { allRunning } from './servers.mjs';
import { modelFor, parseModel } from './models.mjs';
import { markSessions } from './tags.mjs';
import { watchesOf } from './watch.mjs';
import { tilde, untilde } from './folders.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'coaches.json'), SHOWN = 'shown.json';
const load = () => { try { const o = JSON.parse(readFileSync(FILE(), 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
function save(o) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(o), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }
const live = (project, id) => typeof id === 'string' && isRoom(join(ROOT, id)) && loadState(join(ROOT, id))?.coach === project;

export const canCoach = cli => !!adapters[cli]?.perms?.includes('read'); // 읽기만으로 묶을 수 없는 AI에게는 원래 폴더를 맡기지 않는다
// 그 프로젝트의 코치 방. 없으면 만든다 (AI는 부르지 않는다) → 방 ID
export function openCoach(project, cwd) {
  if (typeof project !== 'string' || !project) throw new Error(tt('err.noProjectName'));
  const had = load(); if (Object.hasOwn(had, project) && live(project, had[project])) return had[project];
  if (!cwd || !existsSync(untilde(cwd))) throw new Error(tt('coach.noFolder', { project }));
  const m = parseModel(modelFor('coach')); if (!m) throw new Error(tt('err.modelNone'));
  if (!canCoach(m.cli)) throw new Error(tt('coach.needsRead', { name: adapters[m.cli].label }));
  const title = tt('coach.roomTitle', { project }), id = newRoomId(title), dir = join(ROOT, id);
  const st = createRoom(dir, { title, cwd: untilde(cwd), mode: 'solo', with: m.model ? `${m.cli}:${m.model}` : m.cli });
  st.coach = project; st.members[0].perm = 'read'; saveState(dir, st);
  save({ ...load(), [project]: id });
  return id;
}
// 화면에 줄 것 → { 프로젝트: { id, status, asking, unseen, reply, mtime, projectName, waits } }. waits = 맡겨 둔 일의 수
export function coaches() {
  return Object.fromEntries(Object.entries(load()).filter(([p, id]) => live(p, id)).map(([p, id]) => {
    const r = roomInfo(id); return [p, { id, title: tt('coach.title'), mode: 'solo', members: r.members, status: r.status, asking: r.asking, unseen: r.unseen, reply: r.reply, mtime: r.mtime, projectName: p, waits: watchesOf(id).length }];
  }));
}

// 사용자가 보고 있던 채팅 순서. 화면이 말을 보낼 때 같이 보낸다. "2번 방"이 어느 방인지 AI도 같게 안다
export const noteShown = (dir, ids) => writeFileSync(join(dir, SHOWN), JSON.stringify(ids.filter(x => typeof x === 'string').slice(0, 200)));
const shownIn = dir => { try { const l = JSON.parse(readFileSync(join(dir, SHOWN), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };

const MAX = 40, FULL = 12, LONG = 900, SHORT = 160; // 채팅 수, 마지막 답을 길게 싣는 채팅 수, 그 길이
const clock = ts => ts ? new Date(ts).toLocaleString('sv').slice(5, 16) : '';
const tail = (s, n) => { const t = String(s ?? '').trim(); return t.length > n ? '…' + t.slice(-n) : t; };
const settle = p => Promise.resolve(p).catch(() => []);
// 지금 상황 글 (순수 함수). talks = [{ id, title, ai, state, at, branch, files, commits, text }]
export function nowText({ talks, order = [], trees = [], servers = [], waits = [] }) {
  const pos = t => { const i = order.indexOf(t.id); return i < 0 ? order.length : i; };
  const l = [...talks].sort((a, b) => pos(a) - pos(b) || (b.at ?? 0) - (a.at ?? 0)), long = new Set([...l].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, FULL));
  const rows = l.slice(0, MAX).map((t, i) => {
    const left = t.files || t.commits ? tt('coach.left', { files: t.files ?? 0, commits: t.commits ?? 0 }) : '';
    return `${i + 1}. ${[t.title, t.ai, tt(`coach.st.${t.state}`), clock(t.at), t.branch, left].filter(Boolean).join(' · ')}\n   ID: ${t.id}${t.text ? `\n   ${tt('coach.last')}: ${tail(t.text, long.has(t) ? LONG : SHORT).replace(/\n+/g, '\n   ')}` : ''}`;
  });
  const part = (k, list) => list.length ? `${tt(k)}\n${list.join('\n')}` : '';
  return [tt('coach.now'), rows.length ? part('coach.talks', rows) : tt('coach.noTalks'), l.length > MAX && tt('common.andMore', { n: l.length - MAX }),
    part('coach.waits', waits.map(w => `- ${w.title ?? w.subject} (${w.subject})${w.task ? ` → ${w.task}` : ''}`)),
    part('coach.trees', trees.map(w => `- ${[w.branch ?? w.head, w.path, (w.files || w.commits) && tt('coach.left', { files: w.files, commits: w.commits })].filter(Boolean).join(' · ')}`)),
    part('coach.servers', servers.map(s => `- ${[s.ports.map(p => `localhost:${p}`).join(' '), s.role, s.name].filter(Boolean).join(' · ')}`))].filter(Boolean).join('\n\n');
}
// 코치에게 붙여 줄 지금 상황. 그 프로젝트의 것만 모은다
export async function coachNow(dir) {
  const st = loadState(dir), project = st.coach, id = dir.split('/').pop(), all = indexedRooms().filter(r => r.projectName === project), rooms = all.filter(r => r.archived !== 'tag');
  const sessions = markSessions((await settle(collectSessions({ peers: false }))).filter(s => s.source !== 'remote' && s.projectName === project)), open = sessions.filter(s => s.archived !== 'tag');
  const recent = new Set([...open].sort((a, b) => (b.reply?.ts ?? b.since ?? 0) - (a.reply?.ts ?? a.since ?? 0)).slice(0, FULL).map(s => s.id));
  const [talk, trees, servers] = await Promise.all([
    Promise.all(open.map(async s => ({ id: s.id, title: s.title ?? tt('common.untitled'), ai: adapters[s.agent]?.label ?? s.agent, at: s.reply?.ts ?? s.since, branch: s.branch,
      state: s.status === 'working' ? 'working' : ['blocked', 'waiting'].includes(s.state) ? 'blocked' : 'idle', text: recent.has(s.id) ? await sessionDetail(s.id).then(d => d?.text, () => null) ?? s.reply?.text : s.reply?.text }))),
    settle(idleWorktrees(st.cwd, [...all, ...sessions].map(x => x.at ?? x.project).filter(Boolean).map(untilde))),
    settle(allRunning()),
  ]);
  const room = rooms.map(r => ({ id: r.id, title: r.title, ai: r.members.map(m => m.label).join(', '), at: r.mtime, branch: r.branch, files: r.files, commits: r.commits,
    state: r.asking ? 'blocked' : r.status === 'working' ? 'working' : 'idle', text: sinceClear(loadHistory(join(ROOT, r.id))).findLast(e => e.kind === 'ai' || e.kind === 'end')?.text }));
  return nowText({ talks: [...room, ...talk], order: shownIn(dir), trees: trees.map(w => ({ ...w, path: tilde(w.path) })), servers: servers.filter(s => s.project === project), waits: watchesOf(id) });
}
