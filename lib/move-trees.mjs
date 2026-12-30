// 예전 자리(<ROOT>/.worktrees/<방 ID>)의 작업 폴더를 <ROOT>/worktrees/<프로젝트>/<이름>으로 옮긴다. 웹 서버가 1분마다 부른다
//   채팅의 프로세스가 꺼져 있고, 그 폴더에서 도는 다른 프로세스(개발 서버, 다른 AI)가 없을 때만 한다. 옮기는 동안에는 방의 잠금을 잡아 새 메시지가 기다리게 한다
//   옛 자리에는 링크를 남긴다. 대화 기록에 적힌 옛 경로가 열리고, AI도 하던 대화를 그대로 이어 간다 (세션 기록은 세션 ID로 찾는다)
//   방이 없는 폴더(다른 앱의 채팅이 쓸 수 있다)는 건드리지 않는다
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { INDEX, ROOT, acquireLock, isBusy, isRoom, loadState, lockHolder, releaseLock, saveState } from './room.mjs';
import { animalName } from './animal-name.mjs';
import { markTree, treeNames, treePlace } from './worktree.mjs';

const OLD = () => join(ROOT, '.worktrees');
// 켜져 있는 프로세스들의 작업 폴더. 못 읽으면 null
export const cwds = () => new Promise(done => execFile(existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof', ['-a', '-d', 'cwd', '-Fn'], { maxBuffer: 16 << 20, timeout: 20_000 }, (e, out) => {
  const l = String(out ?? '').split('\n').filter(x => x.startsWith('n/')).map(x => x.slice(1)); done(l.length ? l : null); // 일부 프로세스를 못 읽으면 오류로 끝나도 읽은 것은 준다
}));
// 짧은 영문 브랜치면 그 이름, 날짜나 다른 글자가 든 브랜치면 새 두 단어
const nameFor = (repo, branch) => /^[a-z][\w./-]{0,39}$/i.test(branch ?? '') && !/\d{4}-\d\d/.test(branch) ? branch : animalName(treeNames(repo));

// 원래 폴더를 main으로 돌리며 만든 폴더(home-…)는 이름이 방 ID가 아니다. 새로 생기지 않으므로 서버가 켜진 뒤 한 번만 찾는다 → 폴더 이름 → 방 ID
let others = null;
function roomOf(name) {
  if (isRoom(join(ROOT, name))) return name;
  if (!others) { others = new Map(); for (const id of readdirSync(ROOT)) if (isRoom(join(ROOT, id))) { const p = loadState(join(ROOT, id))?.worktree?.path; if (p && dirname(p) === OLD()) others.set(basename(p), id); } }
  return others.get(name) ?? null;
}
const failed = new Set(); // git이 못 옮긴 것(하위 모듈이 든 것 등)은 서버를 다시 켤 때까지 다시 하지 않는다
export async function moveTrees({ inUse = cwds } = {}) {
  let names = []; try { names = readdirSync(OLD()); } catch { return 0; }
  const ready = name => {
    const path = join(OLD(), name); if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return null;
    const id = roomOf(name), dir = id && join(ROOT, id); if (!dir || lockHolder(dir) || isBusy(dir)) return null;
    const st = loadState(dir); return st?.worktree?.path === path ? dir : null;
  };
  names = names.filter(n => !failed.has(n) && ready(n)); if (!names.length) return 0;
  const used = await inUse(); if (!used) return 0;
  let n = 0;
  for (const name of names) try {
    const at = realpathSync(join(OLD(), name)); if (used.some(c => c === at || c.startsWith(at + '/'))) continue;
    const dir = ready(name); if (!dir || !acquireLock(dir)) continue;
    try { if (moveOne(dir)) n++; } finally { releaseLock(dir); }
  } catch (e) { failed.add(name); console.error(e.message); }
  return n;
}
function moveOne(dir) {
  const st = loadState(dir), wt = st.worktree, from = wt.path; if (!existsSync(wt.repo)) return false;
  const git = (...a) => { const r = spawnSync('git', ['-C', wt.repo, 'worktree', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error((r.stderr ?? '').trim() || r.error?.message); };
  const to = treePlace(wt.repo, nameFor(wt.repo, wt.branch));
  git('move', from, to);
  try {
    symlinkSync(to, from);
    const quoted = p => JSON.stringify(p).slice(0, -1), text = JSON.stringify({ ...st, members: st.members.map(({ adapter, ...m }) => m) });
    const mark = join(INDEX, basename(dir)), seen = statSync(mark, { throwIfNoEntry: false });
    saveState(dir, JSON.parse(text.replaceAll(`${quoted(from)}"`, `${quoted(to)}"`).replaceAll(`${quoted(from)}/`, `${quoted(to)}/`)));
    if (seen) utimesSync(mark, seen.atime, seen.mtime); else try { unlinkSync(mark); } catch {} // 폴더만 옮긴 것이라 최근에 바뀐 채팅으로 올라오지 않게 한다
  } catch (e) { if (lstatSync(from, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(from); git('move', to, from); throw e; }
  markTree(to, basename(dir)); return true;
}
