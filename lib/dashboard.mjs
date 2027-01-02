// 대시보드: 사용자가 손댈 방만 모은다. 웹과 Discord가 같이 쓴다.
//   방 상태: working(일하는 중) · merge(머지 대기: 작업 브랜치에 바뀐 게 남음) · waiting(입력 대기: 1:1 작업 방에서 AI가 답을 마쳤고 사용자 차례. 읽었는지와 상관없다.
//            토론은 AI끼리 결론을 내고 끝나는 것이라 입력 대기가 아니다)
//            done(머지·버려서 끝난 작업 방, 또는 사용자 말로 끝남) · new(아직 대화 없음)
//   보관(lib/tags.mjs): 회색 태그를 달았거나 입력 대기로 2일 넘게 둔 방. 손댈 것 목록에서 빠지고 archived에 모인다
// 방이 몇 개든 하는 일이 늘지 않게, 전체 방을 훑지 않고 최근에 바뀐 방 표시(<ROOT>/.index)만 읽는다.
// 손댈 것 없이 KEEP_DAYS 넘게 조용한 표시는 지운다 → 표시 수 = 최근 활동량. 전체를 훑는 건 검색뿐이다.
import { plainVisuals } from './visuals.mjs';
import { branchOf, headAt, homeOf } from './branch.mjs';
import { readdirSync, statSync, existsSync, realpathSync, mkdirSync, writeFileSync, unlinkSync, utimesSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT, INDEX, isRoom, loadState, loadHistory, lockHolder, hasInbox, hasTask, isPacking, seenAt, readTime, markSeen } from './room.mjs';
import { changes, commitsOf } from './worktree.mjs';
import { askedTitle } from './merge.mjs';
import { kindOf } from './roles.mjs';
import { openOf, wsPicked } from './workspace.mjs';
import { tilde } from './folders.mjs';
import { openSessions } from './sessions.mjs';
import { loadTitles, named } from './titles.mjs';
import { loadTags, markArchive, markSessions } from './tags.mjs';
import { tt } from './i18n.mjs';
import { firstLine } from './preview.mjs';
import { isAsking } from './ask.mjs';

const KEEP_DAYS = 7;
const RECENT = 12; // 목록에 보여 줄 최근 방 수

// 작업 폴더 없이 만든 방은 방 폴더가 cwd라서 프로젝트가 없다. 작업 방은 워크트리에서 돌아도 원래 폴더가 프로젝트다
// 같은 폴더가 링크 경로로 따로 묶이지 않게 실제 경로로 맞춘다 (git이 주는 저장소 경로는 실제 경로다)
const real = p => { try { return realpathSync(p); } catch { return p; } };
export function projectOf(dir, st) {
  if (st.worktree) return real(join(st.worktree.repo, st.worktree.sub ?? ''));
  if (openOf(st)) return real(st.workspace.src); // 파일만 복사해 놓고 하는 토론도 원래 폴더가 프로젝트다
  if (!st.cwd) return null;
  // 방 폴더 안에서 한 대화. 이름을 바꾸기 전 방은 옛 데이터 폴더(~/.ai-debate, 지금은 링크) 경로로 적혀 있다
  const cwd = real(st.split?.home && !existsSync(st.cwd) ? st.split.home : st.cwd), home = homeOf(cwd); if (home) return real(home); // 이미 있는 워크트리에서 바로 하는 대화
  if (cwd === real(dir) || cwd.startsWith(real(ROOT) + '/') || basename(cwd) === basename(dir)) return null;
  return cwd;
}

// 합칠 것이 있는 1:1 작업인가. 목록의 상태로는 만들지 않는다 (한 단위의 일이 끝나야 합친다: lib/merge.mjs). 토론에서 바꾼 파일(copy)은 상태가 merge다
export const canMerge = r => !!r && !r.copy && r.status !== 'working' && !!(r.files || r.commits);
const titleOf = (st, h) => st.title || firstLine(h.find(e => e.kind === 'user')?.text).slice(0, 30) || tt('common.newRoom');

// 합치지 않은 파일 수. 목록은 5초마다 새로 받으므로(quick), 기록과 커밋이 그대로면 앞서 센 것을 20초까지 쓴다. 답이 끝나거나 합치면 기록이 늘어서 바로 다시 센다
const COUNTED = new Map(), COUNT_FOR = 20_000;
function filesOf(wt, mark, quick) {
  const had = COUNTED.get(wt.path); mark = `${mark} ${wt.base} ${headAt(wt.path)}`;
  if (quick && had?.mark === mark && Date.now() - had.at < COUNT_FOR) return had.n;
  const n = changes(wt).length; if (COUNTED.size > 1000) COUNTED.clear(); COUNTED.set(wt.path, { mark, at: Date.now(), n }); return n;
}
export function roomInfo(id, tags = loadTags(), titles = loadTitles(), quick = false) {
  const dir = join(ROOT, id);
  const st = loadState(dir) ?? { members: [] };
  const full = loadHistory(dir), cut = full.findLastIndex(e => e.event === 'cleared'), h = cut < 0 ? full : full.slice(cut); // /clear로 비웠으면 그 뒤만 본다. 아직 아무 말도 안 했으면 비웠다는 표시가 마지막 답 자리에 온다
  const last = h.findLast(e => e.kind === 'user' || e.kind === 'ai' || e.kind === 'end') ?? h.find(e => e.event === 'cleared');
  const ai = h.findLastIndex(e => e.kind === 'ai' || e.kind === 'end' || e.event === 'cleared' || e.asked), user = h.findLastIndex(e => e.kind === 'user');
  const lastAi = h[ai], lastUser = h[user];
  const running = !!lockHolder(dir) && st.status === 'running' && !st.compacting; // 쉬는 동안의 압축은 목록에서 티 내지 않는다
  const ask = st.asking?.length && lockHolder(dir) ? st.asking[0] : null; // 도구를 써도 되는지 묻고 기다린다 (1:1 작업). 상태는 working이지만 손댈 것이다
  const wt = st.worktree && !st.worktree.done && existsSync(st.worktree.path) ? st.worktree : null;
  const ws = openOf(st); // 토론이 끝났고 가져갈 파일이 있으면 머지 대기와 같이 다룬다
  const files = wt ? filesOf(wt, `${full.length} ${running}`, quick) : ws && !running ? wsPicked(ws).length : 0, commits = wt ? commitsOf(wt) : 0;
  // 사용자가 그 뒤에 말했거나 열어 봤으면 본 것이다 (Discord는 열어 본 걸 알 수 없어서 답한 것만 센다)
  // (같은 밀리초에 쌓인 기록도 있어서 사용자 말과는 시각이 아니라 순서로 비교한다)
  const unseen = ai > user && lastAi.event !== 'cleared' && lastAi.ts > seenAt(dir);
  const readAt = ai > user && !unseen ? lastAi.event === 'cleared' ? lastAi.ts : readTime(dir) : null; // 그 답을 읽은 시각 (화면은 읽고 나서 정한 시간 동안 활동 중에 둔다: tags.mjs의 TIMES.read)
  const asked = wt && !running ? askedTitle(h) : null, mergeAsk = files || commits ? asked : null; // 합칠지 AI가 물었고 아직 답하지 않은 것
  const status = running || ask || isAsking(dir) || hasInbox(dir) || hasTask(dir) && !isPacking(dir) ? 'working' : ws && files ? 'merge' : ai > user && !st.worktree?.done && st.mode === 'solo' || st.mode === 'group' && last ? 'waiting' : last ? 'done' : 'new';
  const project = projectOf(dir, st);
  const info = named({
    id, title: titleOf(st, full), coach: st.coach ?? null,
    members: st.members.map(m => ({ id: m.id, cli: m.cli ?? m.id, label: m.label })), mode: st.mode ?? 'debate', kind: kindOf(st), // kind = 토론 이름 (레드팀 등), 1:1이면 null
    last: last && { kind: last.kind, label: last.label, text: last.text, ts: last.ts },
    running, status, ...(running && st.packing && { packing: st.packing }), asking: ask ? ask.kind ?? 'perm' : false, ...(ask && (ask.kind ?? 'perm') === 'perm' && { askOf: { id: ask.id, tool: ask.tool, what: ask.what ?? '', why: ask.why ?? '', ...(ask.whyKinds?.length && { whyKinds: ask.whyKinds }), ...(ask.whyRaw && { whyRaw: ask.whyRaw }), patch: h.findLast(e => e.ask === ask.id && e.patch)?.patch ?? null } }), ...(mergeAsk ? { mergeAsk } : asked && { landed: true }), shell: !!(Array.isArray(st.tasks) && st.tasks.length && lockHolder(dir)), unseen: !!ask || unseen && status !== 'working', readAt, // 안 본 답: 굵게 표시만 한다
    project: project && tilde(project), projectName: project ? basename(project) : null, ...(project && { ...branchOf(wt?.path ?? ws?.src ?? (st.worktree ? project : real(st.cwd))), at: tilde(wt?.path ?? st.cwd) }), // at = 실제로 일하는 폴더
    speaking: running ? st.members.find(m => m.id === st.speaking)?.label ?? null : null,
    since: status === 'working' ? lastUser?.ts ?? null : null, // 마지막 지시 시각 (일한 시간)
    // 일하는 중이면 사용자가 마지막으로 한 말(label 없음), 아니면 마지막 답
    reply: ask ? { label: ask.tool, text: firstLine(ask.what), ts: h.findLast(e => e.ask === ask.id)?.ts ?? Date.now() } : status === 'working' && lastUser ? { label: null, text: firstLine(lastUser.text), ts: lastUser.ts } : lastAi && {
      label: lastAi.kind === 'ai' ? lastAi.label : null,
      text: firstLine(lastAi.kind === 'end' && lastAi.proposal ? `${lastAi.text} · ${lastAi.proposal.text}` : plainVisuals(lastAi.text)), ts: lastAi.ts,
    },
    // landed = 합칠지 물었는데 남은 것이 없다. 다른 곳에서 합쳤는지는 lib/relay.mjs의 noteLanded가 본다
    files, commits, copy: !!ws, ...(wt && st.mode === 'solo' && !st.coach && { canPull: true, ...(st.pullTold && { pullStuck: st.pullTold }) }), // canPull = 기본 브랜치의 새 커밋을 받을 수 있는 채팅 (lib/pull.mjs). pullStuck = 겹쳐서 못 받은 커밋. 그 뒤에 풀었는지는 ui/server.mjs가 hasCommit으로 본다. 합치지 않은 파일과 커밋 수. copy = 머지가 아니라 파일 가져오기
    closed: !!st.worktree?.done, // 머지하거나 버려서 끝난 작업 방
    mtime: last?.ts ?? st.created ?? statSync(dir).mtimeMs,
  }, titles);
  return status === 'working' ? Object.assign(info, { tag: tags.tags[id] ?? null, wait: false, archived: null }) : markArchive(info, { wait: status === 'waiting', at: lastAi?.ts }, tags);
}

// 표시가 아직 없으면(처음 실행) 한 번만 전체 방으로 만든다. 그때까지 있던 방은 본 것으로 친다
function seedIndex() {
  mkdirSync(INDEX, { recursive: true });
  let ids = []; try { ids = readdirSync(ROOT); } catch {}
  for (const id of ids) {
    const dir = join(ROOT, id);
    if (id.startsWith('.') || !isRoom(dir)) continue;
    const at = roomInfo(id).mtime;
    markSeen(dir, at);
    try { utimesSync(join(INDEX, id), at / 1000, at / 1000); } catch {}
  }
}

// 최근에 바뀐 방 → [roomInfo] 최근 순. 지운 방과, 손댈 것 없이 오래 조용한 방은 표시를 지운다
export function indexedRooms({ quick = false } = {}) {
  if (!existsSync(INDEX)) seedIndex();
  const out = [], tags = loadTags(), titles = loadTitles();
  for (const id of readdirSync(INDEX)) {
    const f = join(INDEX, id), dir = join(ROOT, id);
    if (!isRoom(dir)) { try { unlinkSync(f); } catch {} continue; }
    const r = roomInfo(id, tags, titles, quick);
    if ((r.status === 'done' || r.status === 'new' || r.archived === 'auto') && !canMerge(r) && r.archived !== 'tag' && !r.unseen && Date.now() - statSync(f).mtimeMs > KEEP_DAYS * 864e5) { try { unlinkSync(f); } catch {} continue; }
    if (!r.coach) out.push(r); // 코치(lib/coach.mjs)는 채팅이 아니라서 목록·허들·브리핑·지시 나누기에 넣지 않는다
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

// → { waiting, merge, working, recent, archived, sessions } 앞의 셋 = 손댈 것(보관한 방은 뺀다), recent = 손댈 것 아닌 최근 방 몇 개 (목록용), archived = 보관한 방
// sessions = 열린 세션 (웹은 lib/live.mjs의 Orca·tmux·터미널, unseen = 안 본 답이 있음. 웹 화면은 그것도 답 기다림에 넣는다)
export function dashboard(rooms = indexedRooms(), sessions = openSessions()) {
  const pick = st => rooms.filter(r => r.status === st && !r.archived);
  return {
    waiting: pick('waiting'), merge: pick('merge'), working: pick('working'),
    recent: rooms.filter(r => (r.status === 'done' || r.status === 'new') && !r.archived).slice(0, RECENT),
    archived: rooms.filter(r => r.archived && r.status !== 'working'),
    sessions: markSessions(sessions), // 세션마다 tag, wait(입력 대기), archived
  };
}

// 전체 방에서 제목·프로젝트 이름으로 찾는다. 사용자가 찾을 때만 훑는다. 최근 순으로 limit개씩 끊어서 준다
// mode를 주면 그 방식의 방만 (왼쪽 메뉴의 "토론"은 빈 검색어 + mode 'debate')
export function searchRooms(q, { offset = 0, limit = 30, mode = null } = {}) {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  let ids = []; try { ids = readdirSync(ROOT); } catch {}
  const hits = [], titles = loadTitles();
  for (const id of ids) {
    const dir = join(ROOT, id);
    if (id.startsWith('.') || !isRoom(dir)) continue;
    const st = loadState(dir) ?? {};
    if (st.coach || mode && (st.mode ?? 'debate') !== mode) continue;
    const project = st.worktree ? basename(join(st.worktree.repo, st.worktree.sub ?? '')) : basename((openOf(st)?.src ?? homeOf(st.cwd) ?? st.cwd) ?? '');
    const hay = `${titles[id]?.title ?? ''} ${st.title ?? ''} ${project}`.toLowerCase();
    if (words.every(w => hay.includes(w))) hits.push({ id, at: statSync(join(dir, 'history.jsonl')).mtimeMs });
  }
  hits.sort((a, b) => b.at - a.at);
  return { total: hits.length, rooms: hits.slice(offset, offset + limit).map(h => roomInfo(h.id)) };
}

export const touchSeen = id => markSeen(join(ROOT, id));
