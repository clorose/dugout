// 작업 모드의 워크트리: 작업마다 브랜치를 따로 만들어 원래 폴더를 건드리지 않고 고친다.
//   만들기: <ROOT>/.worktrees/<방 ID> 에 task/<방 ID> 브랜치로 연다 (원래 폴더에서 지금 보고 있는 커밋에서 시작)
//   머지: 남은 변경을 커밋하고, 원래 폴더에서 지금 체크아웃된 브랜치에 합친 뒤 워크트리와 브랜치를 지운다
//   버리기: 워크트리와 브랜치를 지운다
// state.worktree = { repo, path, branch, base, sub, done? }  sub = 저장소 안에서 작업 폴더의 상대 경로
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './room.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error?.message ?? '') };
};
const must = (cwd, ...args) => { const r = git(cwd, ...args); if (!r.ok) throw new Error(`git ${args[0]} 실패: ${r.err.split('\n')[0]}`); return r.out; };

// 작업 폴더가 git 저장소 안이면 그 최상위 폴더, 아니면 null (커밋이 하나도 없는 저장소도 null)
export function repoOf(cwd) {
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  if (!top.ok || !git(cwd, 'rev-parse', '--verify', '-q', 'HEAD').ok) return null;
  return top.out;
}

export function makeWorktree(cwd, id) {
  const repo = repoOf(cwd);
  if (!repo) return null;
  const path = join(ROOT, '.worktrees', id), branch = `task/${id}`;
  mkdirSync(join(ROOT, '.worktrees'), { recursive: true });
  const base = must(repo, 'rev-parse', 'HEAD');
  must(repo, 'worktree', 'add', '-q', '-b', branch, path, base);
  return { repo, path, branch, base, sub: relative(realpathSync(repo), realpathSync(cwd)) };
}
// AI가 일할 폴더 (작업 폴더가 저장소의 하위 폴더면 워크트리에서도 같은 하위 폴더)
export const workDir = wt => join(wt.path, wt.sub ?? '');
// 격리할 때 열어 줄 폴더: 워크트리와, 커밋이 저장되는 원래 저장소의 .git
export const gitDirOf = wt => must(wt.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir');

// 기준 커밋 이후 바뀐 파일 (커밋한 것 + 아직 커밋 안 한 것 + 새 파일)
export function changes(wt) {
  if (!existsSync(wt.path)) return [];
  const tracked = git(wt.path, 'diff', '--name-status', wt.base).out.split('\n').filter(Boolean)
    .map(l => { const [s, ...f] = l.split('\t'); return { status: s[0], file: f.at(-1) }; });
  const fresh = git(wt.path, 'ls-files', '--others', '--exclude-standard').out.split('\n').filter(Boolean).map(file => ({ status: 'A', file }));
  return [...tracked, ...fresh];
}
export const commitsOf = wt => Number(git(wt.path, 'rev-list', '--count', `${wt.base}..HEAD`).out) || 0;

function remove(wt) {
  git(wt.repo, 'worktree', 'remove', '--force', wt.path);
  git(wt.repo, 'worktree', 'prune');
  git(wt.repo, 'branch', '-D', wt.branch);
}

// → { merged: 커밋 수, into: 합친 브랜치 } | { nothing: true }. 실패하면 원래 폴더를 머지 전으로 되돌리고 throw
export function mergeWorktree(wt, message) {
  if (changes(wt).length) {
    must(wt.path, 'add', '-A');
    if (git(wt.path, 'diff', '--cached', '--quiet').ok === false) must(wt.path, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
  }
  const n = commitsOf(wt);
  if (!n) { remove(wt); return { nothing: true }; }
  const into = git(wt.repo, 'branch', '--show-current').out;
  if (!into) throw new Error('원래 폴더가 브랜치가 아닌 커밋을 보고 있어서 합칠 수 없습니다. 원래 폴더에서 브랜치로 옮긴 뒤 다시 해 주세요.');
  const r = git(wt.repo, 'merge', '--no-edit', wt.branch);
  if (!r.ok) {
    git(wt.repo, 'merge', '--abort');
    const why = /local changes|untracked working tree files/.test(r.err) ? '원래 폴더에 커밋하지 않은 변경이 있어서 합칠 수 없습니다. 원래 폴더를 정리한 뒤 다시 해 주세요.'
      : /CONFLICT/.test(r.out + r.err) ? `원래 폴더의 ${into} 브랜치와 충돌이 나서 합치지 않았습니다. 이 스레드에서 AI에게 "${into} 브랜치를 합쳐서 충돌을 풀어 줘"라고 시킨 뒤 다시 해 주세요.`
      : `합치지 못했습니다: ${r.err.split('\n')[0]}`;
    throw new Error(why);
  }
  remove(wt);
  return { merged: n, into };
}
export const discardWorktree = remove;
