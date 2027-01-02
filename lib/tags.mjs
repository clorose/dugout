// 태그와 보관: 대화(방·열린 세션)에 맥처럼 색 점을 단다. 회색이 보관이다.
//   입력 대기 = AI가 답을 마치고 사용자의 입력을 기다리는 대화. 읽었는지가 아니라 대화 상태로 정한다
//     (Orca나 터미널에서 답해도 똑같이 풀린다). 기본은 다 보여 주고, 보관한 것만 뺀다
//   보관 = 사용자가 회색을 단 것(뗄 때까지), 또는 답을 읽고 나서 입력 대기로 정한 날(TIMES.auto) 넘게 둔 것(AI가 새로 답하면 풀린다)
//   저장: <ROOT>/tags.json { tags: { id: 색 }, kept: { id: 저절로 보관을 푼 시각 }, names: { 색: 사용자가 붙인 이름 }, times: { 목록을 나누는 시간. 바꾼 것만 }, moved: { 열린 세션 id: { to: 이전한 채널 id, at } }, ignored: { chats: { 브리핑에서 무시할 대화 id: 그때 제목 }, projects: [무시할 프로젝트] } }
//   이전함 = Orca·터미널에서 하던 대화를 lycao 채널로 옮긴 것(lib/adopt.mjs). 보관이 아니라서 목록에 그대로 두고 표시만 단다. 답할 차례로 세지는 않는다. 거기서 다시 일하거나 새 답이 오면, 또는 옮긴 채널을 지우면 보통 대화로 돌아온다
//   이름은 기본이 색 이름이고, 사용자가 바꿀 수 있다 (맥 Finder처럼). 회색은 보관이라 바꾸지 않는다
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

export const COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
export const ARCHIVE = 'gray';
// 목록을 나누는 시간의 기본값. 사용자가 설정에서 바꾼다 (0 = 하지 않음)
//   read: 읽은 답이 새 답에 남는 분, stale: 대기 중에서 한참 멈춘 대화로 접는 시간, auto: 저절로 보관하는 날
//   clock: 시각을 12시간제·24시간제 중 무엇으로 쓸지 (12 | 24, 0 = 고른 언어에서 흔히 쓰는 것). 앱과 브라우저가 같은 값을 쓰도록 여기 함께 둔다
//   compact·compactCodex·compactAgy: 쉬는 1:1 채널을 압축할지 (1 | 0). Claude, Codex, Antigravity를 따로 정한다 (lib/idle-compact.mjs)
//   pull: 사용자가 메시지를 보낼 때 기본 브랜치의 새 커밋을 저절로 받을지 (1 = 켬, 0 = 끔, 2 = 채팅마다 켠 것만, lib/pull.mjs). 기본이 2라서 아무 채팅도 켜지 않았으면 받지 않는다
//   rest: 브리핑에 대기 중인 채팅도 보일지 (1 | 0). 번호를 매기는 서버(lib/hq.mjs)도 이 값을 본다
//   test: AI의 테스트를 lycao가 돌릴지 (1 | 0, lib/test-run.mjs)
//   git: AI가 git으로 직접 하는 머지·푸시를 막을지 (1 | 0, lib/own-git.mjs)
//   updClaude 등: 그 AI를 저절로 업데이트할지 (1 | 0, lib/ai-update.mjs)
//   tree: 쓰지 않는 워크트리를 저절로 지울지 (1 | 0, lib/tree-sweep.mjs)
//   code: 프로젝트의 코드 탭에서 파일을 열고 고칠지 (1 | 0, lib/code.mjs)
export const TIMES = { read: 30, stale: 24, auto: 2, clock: 0, compact: 1, compactCodex: 1, compactAgy: 1, rest: 0, pull: 2, test: 0, git: 1, tree: 1, code: 1, updClaude: 0, updCodex: 0, updAgy: 0, updOpencode: 0 };
const TIME_MAX = { read: 1440, stale: 720, auto: 365, clock: 24, compact: 1, compactCodex: 1, compactAgy: 1, rest: 1, pull: 2, test: 1, git: 1, tree: 1, code: 1, updClaude: 1, updCodex: 1, updAgy: 1, updOpencode: 1 };

const FILE = () => join(ROOT, 'tags.json'), names = l => Array.isArray(l) ? l.filter(x => typeof x === 'string' && x) : [];
export function loadTags() {
  try { const j = JSON.parse(readFileSync(FILE(), 'utf8')); return { tags: j.tags ?? {}, kept: j.kept ?? {}, names: j.names ?? {}, times: j.times ?? {}, moved: j.moved ?? {}, ignored: { chats: j.ignored?.chats ?? {}, projects: names(j.ignored?.projects) } }; } catch { return { tags: {}, kept: {}, names: {}, times: {}, moved: {}, ignored: { chats: {}, projects: [] } }; }
}
function save(t) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(t)); renameSync(FILE() + '.tmp', FILE()); }

// 태그 이름 바꾸기. 빈 이름이면 색 이름으로 되돌린다
export const TAG_NAME_MAX = 20;
export function setTagName(color, name) {
  if (!COLORS.includes(color) || color === ARCHIVE) throw new Error(tt('err.tagNoRename'));
  const t = loadTags(), n = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, TAG_NAME_MAX);
  if (n) t.names[color] = n; else delete t.names[color];
  save(t); return t;
}
// 하나로 켜고 끄던 때에 정한 값(compact)은 세 AI 모두에 쓴다. 하나라도 따로 정하면 셋을 다 적는다
const PACKS = ['compact', 'compactCodex', 'compactAgy'];
export const timesOf = (t = loadTags()) => ({ ...TIMES, ...Object.fromEntries(PACKS.map(k => [k, t.times?.compact ?? 1])), ...t.times });
export function setTimes(b) {
  const t = loadTags(), ks = Object.keys(b ?? {}).filter(k => Object.hasOwn(TIMES, k));
  if (!ks.length || ks.some(k => !Number.isInteger(b[k]) || b[k] < 0 || b[k] > TIME_MAX[k] || (k === 'clock' && ![0, 12, 24].includes(b[k])))) throw new Error(tt('err.badTime'));
  t.times = { ...t.times, ...(ks.some(k => PACKS.includes(k)) && (x => Object.fromEntries(PACKS.map(k => [k, x[k]])))(timesOf(t))), ...Object.fromEntries(ks.map(k => [k, b[k]])) };
  save(t); return timesOf(t);
}
// 브리핑에서 무시할 것. 브리핑과 요약에 안 나오고, 브리핑 목록만 보는 감독도 보지 않는다. 다른 화면에는 그대로 나온다. { id, title | project, on }
//   제목을 함께 적는 것은 설정의 목록 때문이다. 오래된 채팅은 화면이 받는 목록에 없어서 이름을 모른다
export function setIgnored({ id, title, project, on = true } = {}) {
  const v = typeof id === 'string' && id ? id : typeof project === 'string' && project ? project : null; if (!v || v.length > 500) throw new Error(tt('err.ignoreWhat'));
  const t = loadTags(), g = t.ignored;
  if (v === id) { g.chats = Object.fromEntries(Object.entries(g.chats).filter(([k]) => k !== v)); if (on) g.chats[v] = String(title ?? '').slice(0, 200); }
  else { g.projects = g.projects.filter(x => x !== v); if (on) g.projects.push(v); }
  save(t); return g;
}
export const isIgnored = (x, { chats, projects } = loadTags().ignored) => Object.hasOwn(chats, x.id) || projects.includes(x.projectName ?? x.project);
// 활동 중: 일하는 중, 안 읽은 답, 허락 대기, 읽은 지 얼마 안 된 답. 진행 중 화면의 actGroupOf(ui/app/list.js)와 같은 기준이다. 허락 대기는 읽었어도 AI가 멈춰 있어 늘 활동 중이다
export const isLive = (t, times, now = Date.now()) => t.status === 'working' || t.status === 'blocked' || !!t.unseen || now - (t.readAt ?? 0) < times.read * 60_000;
// 브리핑에 나오는가: 활동 중인 것, 설정에서 켰으면(rest) 대기 중인 것까지. 한참 멈춘 것은 뺀다
export const inBriefing = (t, times, now = Date.now()) => isLive(t, times, now) || !!times.rest && !(times.stale && now - t.at > times.stale * 3600_000);
// color: COLORS 중 하나 | null(떼기). 저절로 보관된 대화에서 회색을 떼면 그때부터 다시 센다
export function setTag(id, color, now = Date.now()) {
  if (!id || (color != null && !COLORS.includes(color))) throw new Error(tt('err.unknownTag'));
  const t = loadTags(), wasArchive = t.tags[id] === ARCHIVE;
  if (color) t.tags[id] = color; else delete t.tags[id];
  if (color === ARCHIVE) delete t.kept[id]; else if (color == null || wasArchive) t.kept[id] = now;
  save(t); return t;
}

// 열린 세션을 채널로 옮겼다. 달려 있던 태그는 새 채널로 갔으니 뗀다
export function setMoved(id, to, now = Date.now()) { const t = loadTags(); t.moved[id] = { to, at: now }; delete t.tags[id]; if (Object.hasOwn(t.ignored.chats, id)) t.ignored.chats[to] = t.ignored.chats[id]; save(t); return t; }
// 이 표시가 없을 때 옮긴 것은 보관해 두었다: list = [{ id, to, at }]를 한 번만 표시로 바꾼다. make = 목록을 만드는 함수 (이미 바꿨으면 부르지 않는다)
export function seedMoved(make) {
  let raw = {}; try { raw = JSON.parse(readFileSync(FILE(), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return false; }
  if (raw.moved) return false;
  const t = loadTags();
  for (const { id, to, at } of make()) { t.moved[id] = { to, at }; if (t.tags[id] === ARCHIVE) delete t.tags[id]; }
  save(t); return true;
}

// 대화 하나에 tag, archived('tag' | 'moved' | 'auto' | null)를 붙인다. moved면 movedTo = 옮긴 채널, movedAt = 옮긴 때
//   wait: 입력 대기인지, at: 입력 대기가 된 시각(마지막 답). 안 읽은 답(x.unseen)은 아무리 오래돼도 저절로 보관하지 않고, 읽은 때(x.readAt)부터 센다
export function markArchive(x, { wait, at }, t = loadTags(), now = Date.now()) {
  const tag = t.tags[x.id] ?? null, from = Math.max(at ?? 0, x.readAt ?? 0, t.kept[x.id] ?? 0), days = timesOf(t).auto;
  x.tag = tag;
  x.wait = !!wait;
  const m = t.moved?.[x.id], gone = m && x.status !== 'working' && !((x.reply?.ts ?? (x.unseen ? x.since : null) ?? 0) > m.at) && existsSync(join(ROOT, m.to, 'state.json'));
  if (gone) Object.assign(x, { movedTo: m.to, movedAt: m.at });
  x.archived = tag === ARCHIVE ? 'tag' : gone ? 'moved' : wait && !x.unseen && days && from && now - from > days * 864e5 ? 'auto' : null;
  return x;
}

// 열린 세션의 입력 대기: 쉬는 중이고 허락을 기다리거나 마지막 답이 있을 때
export const sessionWait = x => x.status !== 'working' && (['blocked', 'waiting'].includes(x.state) || !!x.reply?.text);
export const markSessions = (list, t = loadTags(), now = Date.now()) => list.map(x => markArchive(x, { wait: sessionWait(x), at: x.reply?.ts ?? x.since ?? null }, t, now));
