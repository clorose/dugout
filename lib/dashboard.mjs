// 대시보드: 방을 프로젝트(작업 폴더)별로 묶고 상태를 매긴다. 웹과 Discord가 같이 쓴다.
//   방 상태: working(일하는 중) > merge(머지 대기: 작업 브랜치에 바뀐 게 남음) > done(끝남) > new(아직 대화 없음)
//   프로젝트 상태 = 그 프로젝트 방들 중 가장 급한 상태
import { readdirSync, statSync, existsSync, realpathSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT, isRoom, loadState, loadHistory, lockHolder, hasInbox, hasTask } from './room.mjs';
import { changes, commitsOf } from './worktree.mjs';
import { tilde } from './folders.mjs';

const RANK = { working: 0, merge: 1, done: 2, new: 3 };
const firstLine = (s, n = 140) => { const l = String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? ''; return l.length > n ? l.slice(0, n) + '…' : l; };

// 작업 폴더 없이 만든 방은 방 폴더가 cwd라서 프로젝트가 없다. 작업 방은 워크트리에서 돌아도 원래 폴더가 프로젝트다
// 같은 폴더가 링크 경로로 따로 묶이지 않게 실제 경로로 맞춘다 (git이 주는 저장소 경로는 실제 경로다)
const real = p => { try { return realpathSync(p); } catch { return p; } };
export function projectOf(dir, st) {
  if (st.worktree) return real(join(st.worktree.repo, st.worktree.sub ?? ''));
  if (!st.cwd) return null;
  // 방 폴더 안에서 한 대화. 이름을 바꾸기 전 방은 옛 데이터 폴더(~/.ai-debate, 지금은 링크) 경로로 적혀 있다
  const cwd = real(st.cwd);
  if (cwd === real(dir) || cwd.startsWith(real(ROOT) + '/') || basename(cwd) === basename(dir)) return null;
  return cwd;
}

export function roomInfo(id) {
  const dir = join(ROOT, id);
  const st = loadState(dir) ?? { members: [] };
  const h = loadHistory(dir);
  const last = h.findLast(e => e.kind === 'user' || e.kind === 'ai' || e.kind === 'end');
  const running = !!lockHolder(dir) && st.status === 'running';
  const wt = st.worktree && !st.worktree.done && existsSync(st.worktree.path) ? st.worktree : null;
  const files = wt ? changes(wt).length : 0, commits = wt ? commitsOf(wt) : 0;
  const status = running || hasInbox(dir) || hasTask(dir) ? 'working' : files || commits ? 'merge' : last ? 'done' : 'new';
  const lastAi = h.findLast(e => e.kind === 'ai' || e.kind === 'end'), lastUser = h.findLast(e => e.kind === 'user');
  return {
    id, title: st.title || h.find(e => e.kind === 'user')?.text.slice(0, 30) || '새 대화방',
    members: st.members.map(m => ({ id: m.id, cli: m.cli ?? m.id, label: m.label })), mode: st.mode ?? 'debate',
    last: last && { kind: last.kind, label: last.label, text: last.text, ts: last.ts },
    running, status,
    project: projectOf(dir, st),
    speaking: running ? st.members.find(m => m.id === st.speaking)?.label ?? null : null,
    since: status === 'working' ? lastUser?.ts ?? null : null, // 마지막 지시 시각 (일한 시간)
    // 일하는 중이면 지금 하고 있는 지시, 아니면 마지막 답
    reply: status === 'working' && lastUser ? { label: '지시', text: firstLine(lastUser.text), ts: lastUser.ts } : lastAi && { label: lastAi.kind === 'ai' ? lastAi.label : null, text: firstLine(lastAi.kind === 'end' && lastAi.proposal ? `${lastAi.text} · ${lastAi.proposal.text}` : lastAi.text), ts: lastAi.ts },
    files, commits,
    mtime: last?.ts ?? st.created ?? statSync(dir).mtimeMs,
  };
}

export function listRooms() {
  let ids = []; try { ids = readdirSync(ROOT); } catch {}
  return ids.filter(id => isRoom(join(ROOT, id))).map(roomInfo).sort((a, b) => b.mtime - a.mtime);
}

// → [{ path, name, status, rooms: [보여 줄 방], total, mtime }] 급한 순 → 최근 순. 폴더 없는 방은 path가 null인 묶음 하나로
export function dashboard(rooms = listRooms()) {
  const groups = new Map();
  for (const r of rooms) {
    const k = r.project ?? '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups].map(([k, rs]) => {
    rs.sort((a, b) => RANK[a.status] - RANK[b.status] || b.mtime - a.mtime);
    // 일하는 중·머지 대기인 방은 다 보이고, 없으면 가장 최근 방 하나
    const busy = rs.filter(r => r.status === 'working' || r.status === 'merge');
    const show = busy.length ? busy : rs.slice(0, 1);
    return {
      path: k ? tilde(k) : null, name: k ? basename(k) : '작업 폴더 없음', status: rs[0].status,
      rooms: show, total: rs.length, mtime: Math.max(...rs.map(r => r.mtime)),
    };
  }).sort((a, b) => (a.path === null) - (b.path === null) || RANK[a.status] - RANK[b.status] || b.mtime - a.mtime);
}
