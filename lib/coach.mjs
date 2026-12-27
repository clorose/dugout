// 코치: 프로젝트마다 하나 있는 AI. 그 프로젝트의 채팅을 모두 보고, 사용자가 시키면 채팅에 일을 넘긴다. 파일은 읽기만 한다
//   방(1:1 채널) 하나를 프로젝트의 원래 폴더에서 쓴다. state.coach = 프로젝트 이름. 목록·허들·검색·브리핑에는 나오지 않는다 (lib/dashboard.mjs)
//   AI는 사용자가 말을 걸 때와 맡겨 둔 일이 끝났을 때(lib/relay.mjs)만 돈다. 말마다 채팅 목록만 붙이고(coachNow), 마지막 답·안 합친 것·서버 같은 나머지는 코치가 필요할 때 꺼내 본다(coachLook)
// <ROOT>/coaches.json { 프로젝트 이름: 방 ID }
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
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
import { findTalk } from './relay.mjs';
import { numbers } from './numbers.mjs';
import { leftIn, leftWords } from './commit-ask.mjs';
import { baseBranch } from './branch.mjs';
import { homeNow, homeStop, homeTop, moveHome, noteMoved, pullHome } from './home-folder.mjs';
import { homeFiles } from './home-files.mjs';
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
// 화면에 줄 것 → { 프로젝트: { id, status, asking, unseen, reply, mtime, projectName, waits } }. waits = 맡겨 둔 일의 수. 결과를 받고 머지만 남은 것(stay)은 뺀다
export function coaches() {
  return Object.fromEntries(Object.entries(load()).filter(([p, id]) => live(p, id)).map(([p, id]) => {
    const r = roomInfo(id); return [p, { id, title: tt('coach.title'), mode: 'solo', members: r.members, status: r.status, asking: r.asking, unseen: r.unseen, reply: r.reply, mtime: r.mtime, projectName: p, waits: watchesOf(id).filter(w => !w.stay || w.busy).length, home: baseBranch(loadState(join(ROOT, id)).cwd) }];
  }));
}

// 사용자가 보고 있던 채팅 순서. 화면이 말을 보낼 때 같이 보낸다
export const noteShown = (dir, ids) => writeFileSync(join(dir, SHOWN), JSON.stringify(ids.filter(x => typeof x === 'string').slice(0, 200)));
const shownIn = dir => { try { const l = JSON.parse(readFileSync(join(dir, SHOWN), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };

const MAX = 40, FULL = 12, LONG = 900, SHORT = 160, WHOLE = 6000, FILES = 200; // 채팅 수, 마지막 답을 길게 싣는 채팅 수, 그 길이, 채팅 하나만 볼 때의 길이
const clock = ts => ts ? new Date(ts).toLocaleString('sv').slice(5, 16) : '';
const tail = (s, n) => { const t = String(s ?? '').trim(); return t.length > n ? '…' + t.slice(-n) : t; };
const settle = p => Promise.resolve(p).catch(() => []);
const part = (k, list, none = '') => list.length ? `${tt(k)}\n${list.join('\n')}` : none;
// 말마다 붙이는 것: 채팅의 번호·제목·일하는 중인지와 맡겨 둔 일뿐이다. 시킨 일과 상관없는 것은 싣지 않고, 필요하면 코치가 꺼내 본다 (lookText)
//   talks = [{ id, no, title, ai, state, at }] 화면 순서대로. no = 화면에 보이는 번호 (lib/numbers.mjs)
export function nowText({ talks, waits = [], home = null }) {
  return [tt('coach.now'), home?.base && home.branch !== home.base && tt('home.off', { base: home.base, branch: home.branch ?? '-' }), part('coach.talks', talks.slice(0, MAX).map(t => `${t.no ?? '-'}. ${[t.title, t.ai, tt(`coach.st.${t.state}`)].filter(Boolean).join(' · ')} | ID: ${t.id}`), tt('coach.noTalks')), talks.length > MAX && tt('common.andMore', { n: talks.length - MAX }),
    part('coach.waits', waits.map(w => `- ${w.title ?? w.subject} (${w.subject})${w.task ? ` → ${w.task}` : ''}`))].filter(Boolean).join('\n\n');
}
// 그 프로젝트의 채팅을 화면에 보이는 순서대로 → [{ id, title, ai, at, state, cwd, canTell, last() }]
async function talksOf(dir) {
  const project = loadState(dir).coach, order = shownIn(dir), pos = t => { const i = order.indexOf(t.id); return i < 0 ? order.length : i; };
  const rooms = indexedRooms().filter(r => r.projectName === project && r.archived !== 'tag').map(r => ({ id: r.id, title: r.title, ai: r.members.map(m => m.label).join(', '), at: r.mtime, state: r.asking ? 'blocked' : r.status === 'working' ? 'working' : 'idle', cwd: r.at, canTell: r.mode === 'solo' && !r.closed,
    last: async () => sinceClear(loadHistory(join(ROOT, r.id))).findLast(e => e.kind === 'ai' || e.kind === 'end')?.text }));
  const open = markSessions((await settle(collectSessions({ peers: false }))).filter(s => s.source !== 'remote' && s.projectName === project)).filter(s => !['tag', 'moved'].includes(s.archived)).map(s => ({ id: s.id, title: s.title ?? tt('common.untitled'), ai: adapters[s.agent]?.label ?? s.agent, at: s.reply?.ts ?? s.since, state: s.status === 'working' ? 'working' : ['blocked', 'waiting'].includes(s.state) ? 'blocked' : 'idle', cwd: s.project, canTell: s.canReply !== false,
    last: async () => await sessionDetail(s.id).then(d => d?.text, () => null) ?? s.reply?.text }));
  const nos = numbers();
  return [...rooms, ...open].map(t => ({ ...t, no: nos.get(t.id) })).sort((a, b) => pos(a) - pos(b) || (b.at ?? 0) - (a.at ?? 0));
}
export const coachNow = async dir => nowText({ talks: await talksOf(dir), waits: watchesOf(basename(dir)), home: baseBranch(loadState(dir).cwd) });
// ---------- 원래 폴더를 늘 main으로 (lib/home-folder.mjs) ----------
// 원래 폴더에서 바로 일하는 대화 → [{ id, title, busy, dir(lycao 채팅만), canTell }]
export async function homeTalks(top) {
  const at = c => !!c && homeTop(untilde(c)) === top;
  const rooms = indexedRooms().map(r => ({ r, st: loadState(join(ROOT, r.id)) })).filter(({ st }) => at(st?.cwd)).map(({ r }) => ({ id: r.id, title: r.title, busy: r.status === 'working', ...(r.mode === 'solo' && { dir: join(ROOT, r.id) }), canTell: false }));
  const open = (await settle(collectSessions({ peers: false }))).filter(s => s.source !== 'remote' && at(s.project)).map(s => ({ id: s.id, title: s.title ?? tt('common.untitled'), busy: s.status === 'working' || ['blocked', 'waiting'].includes(s.state), canTell: s.canReply !== false }));
  return [...rooms, ...open];
}
// 누르기 전에 보여 줄 것 → { branch, base, files, behind, stop: 지금 못 옮기는 까닭, talks: [{ title, tell }] }. tell = 새 폴더에서 일하라고 말을 보낼 채팅
export async function homeView(cwd) {
  const at = untilde(cwd), now = await homeNow(at); if (!now) throw new Error(tt('home.noGit'));
  const talks = await homeTalks(homeTop(at)), busy = talks.find(t => t.busy);
  return { ...now, stop: homeStop(at) ?? (busy ? tt('home.busy', { title: busy.title }) : null), talks: talks.filter(t => t.dir || t.canTell).map(t => ({ title: t.title, tell: t.canTell })) };
}
// lycao 채팅은 다음 말부터 옮긴 폴더에서 이어 간다. 다른 앱의 채팅은 폴더를 바꿀 수 없어서, tell이면 어디서 일할지 말을 보낸다 → { path, branch, base, failed: 말을 못 보낸 채팅 }
export async function toMain(cwd, { tell = true, say }) {
  const at = untilde(cwd), talks = await homeTalks(homeTop(at)), busy = talks.find(t => t.busy); if (busy) throw new Error(tt('home.busy', { title: busy.title }));
  const { base } = baseBranch(at), wt = moveHome(at); noteMoved(talks.filter(t => t.dir).map(t => t.dir), at, wt);
  const failed = []; if (tell) for (const t of talks.filter(t => t.canTell)) try { await say(t.id, tt('home.tell', { from: tilde(at), path: tilde(join(wt.path, wt.sub)), branch: wt.branch, base })); } catch { failed.push(t.title); }
  return { path: tilde(wt.path), branch: wt.branch, base, failed };
}
export const catchUp = cwd => pullHome(untilde(cwd));
export const homeLeft = async cwd => { const n = await homeNow(untilde(cwd)).catch(() => null); return n && { files: n.files, behind: n.behind }; };

// 아직 안 합친 것이 있는 채팅 (코치 화면 위쪽) → { left: [{ id, title, files, commits, main }], into, ahead }
export async function coachLeft(dir) {
  const { rows, into, ahead } = await leftIn(await talksOf(dir));
  return { left: rows.map(({ talk, x }) => ({ id: talk.id, title: talk.title, files: x.files, commits: x.commits, main: x.branch === x.into })), into, ahead };
}
// 코치가 꺼내 보는 것. 답 끝의 [[look: replies | 채팅]] (lib/marks.mjs). left = 안 합친 것, replies = 마지막 답(채팅 하나면 길게), trees = 채팅이 없는 워크트리, servers = 켜진 서버
const LOOKS = {
  async left(talks) {
    const { rows, into, ahead } = await leftIn(talks); if (!into) return tt('commit.noGit');
    return [part('coach.leftHead', rows.map(({ talk, x }) => `- ${talk.title} (${talk.id}) · ${leftWords(x)}`), tt('commit.nothing', { into })), rows.length && tt('coach.leftRest', { into }), ahead ? tt('coach.ahead', { into, n: ahead }) : ''].filter(Boolean).join('\n');
  },
  async replies(talks, id) {
    const one = id && findTalk(id, talks).hit, l = one ? [one] : talks.slice(0, MAX), long = new Set([...l].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, FULL));
    return part('coach.lasts', await Promise.all(l.map(async t => `${t.no ?? '-'}. ${[t.title, clock(t.at)].filter(Boolean).join(' · ')}\n   ${tail(await t.last(), one ? WHOLE : long.has(t) ? LONG : SHORT).replace(/\n+/g, '\n   ')}`)), tt('coach.noTalks'));
  },
  // 원래 폴더의 커밋 안 한 파일. 많으면 폴더마다 묶고, 폴더를 적어 달라고 하면 그 안을 보인다
  async files(_, dir, st) {
    let all = []; try { all = homeFiles(st.cwd); } catch (e) { return e.message; }
    const under = dir ? dir.replace(/\/*$/, '/') : '', l = all.filter(x => x.file.startsWith(under)), kb = n => n < 1024 ? `${n}B` : n < 1048576 ? `${Math.round(n / 1024)}KB` : `${(n / 1048576).toFixed(1)}MB`;
    const one = x => `${{ A: '+', D: '-', R: '>', M: '~' }[x.status]} ${x.was ? `${x.was} → ` : ''}${x.file}${x.at ? ` | ${clock(x.at)} | ${kb(x.size)}` : ''}`;
    if (l.length <= FILES) return part('tidy.head', l.map(one), tt('tidy.none'));
    const by = new Map(); for (const x of l) { const rest = x.file.slice(under.length), i = rest.indexOf('/'), k = i < 0 ? x.file : `${under}${rest.slice(0, i)}/`; by.set(k, [...(by.get(k) ?? []), x]); }
    return part('tidy.head', [...by].slice(0, FILES).map(([k, g]) => k.endsWith('/') ? `${k} | ${tt('wt.files', { n: g.length })} | ${clock(Math.min(...g.map(x => x.at ?? Infinity)))} ~ ${clock(Math.max(...g.map(x => x.at ?? 0)))} | ${kb(g.reduce((n, x) => n + x.size, 0))}` : one(g[0]))) + (by.size > FILES ? `\n${tt('common.andMore', { n: by.size - FILES })}` : '');
  },
  // 숨기거나 보관하거나 이전한 채팅도 열려 있으니 그 폴더는 빈 것이 아니다
  async trees(talks, _, st) {
    const away = [], open = (await settle(collectSessions({ peers: false, away }))).concat(away).filter(s => s.source !== 'remote');
    return part('coach.trees', (await settle(idleWorktrees(st.cwd, [...talks.map(t => t.cwd), ...open.map(s => s.project)].filter(Boolean).map(untilde)))).map(w => `- ${[w.branch ?? w.head, tilde(w.path), (w.files || w.commits) && leftWords(w)].filter(Boolean).join(' · ')}`), tt('coach.noTrees'));
  },
  async servers(_, __, st) { return part('coach.servers', (await settle(allRunning())).filter(s => s.project === st.coach).map(s => `- ${[s.ports.map(p => `localhost:${p}`).join(' '), s.role, s.name].filter(Boolean).join(' · ')}`), tt('coach.noServers')); },
};
export async function coachLook(dir, looks) {
  const talks = await talksOf(dir), st = loadState(dir);
  return [tt('coach.looked'), ...await Promise.all(looks.slice(0, 4).map(({ what, id }) => Object.hasOwn(LOOKS, what) ? LOOKS[what](talks, id, st) : tt('coach.noLook', { what, list: Object.keys(LOOKS).join(', ') })))].join('\n\n');
}
