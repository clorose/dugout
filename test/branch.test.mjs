// 폴더의 브랜치 (lib/branch.mjs).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchOf, forget } from '../lib/branch.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dgl-br-'))); test.after(() => rmSync(tmp, { recursive: true, force: true }));
test('저장소, 하위 폴더, 워크트리의 브랜치를 읽는다. 커밋만 꺼냈거나 저장소가 아니면 null', () => {
  const repo = join(tmp, 'shop'), wt = join(tmp, 'wt'), sub = join(repo, 'src', 'a'); mkdirSync(sub, { recursive: true });
  const git = (d, ...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...a], { stdio: 'pipe' });
  git(repo, 'init', '-qb', 'feat/pay'); writeFileSync(join(repo, 'a'), '1'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'a', '--no-gpg-sign'); git(repo, 'worktree', 'add', '-qb', 'fix/x', wt);
  assert.deepEqual([repo, sub, wt].map(d => branchOf(d).branch), ['feat/pay', 'feat/pay', 'fix/x']);
  const loose = join(tmp, 'loose'); git(repo, 'worktree', 'add', '-q', '--detach', loose); assert.equal(branchOf(loose).branch, null);
  assert.deepEqual([join(tmp, 'none'), null, '상대/경로'].map(d => branchOf(d).branch), [null, null, null]);
  assert.deepEqual([join(tmp, 'none'), tmp, repo, null, '상대/경로'].map(d => !!branchOf(d).gone), [true, false, false, false, false], '없어진 폴더만 없다고 한다');
  // [L3·Neg] 기본 브랜치(origin/HEAD, main, master)가 없는 저장소는 원래 폴더라도 참이 아니다
  assert.deepEqual([repo, sub, wt, loose, join(tmp, 'none'), null].map(d => branchOf(d).main), [false, false, false, false, false, false]);
});

test('main은 지금 기본 브랜치를 보는 폴더만 참이다. 원래 폴더, 워크트리, 하위 폴더는 상관없다', () => {
  const repo = join(tmp, 'blog'), wt = join(tmp, 'blog-wt'), sub = join(repo, 'posts'), wtSub = join(wt, 'posts'); mkdirSync(sub, { recursive: true });
  const git = (d, ...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...a], { stdio: 'pipe' });
  const mains = () => { forget(); return [repo, sub, wt, wtSub].map(d => branchOf(d).main); };
  git(repo, 'init', '-qb', 'master'); writeFileSync(join(sub, 'a'), '1'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'a', '--no-gpg-sign'); git(repo, 'worktree', 'add', '-qb', 'feat/draft', wt);
  assert.deepEqual(mains(), [true, true, false, false], '[L1] main이 없으면 master'); // [EP·valid]
  git(repo, 'branch', 'main');
  assert.deepEqual(mains(), [false, false, false, false], '[Prio] main이 생기면 master는 기본이 아니다');
  git(repo, 'switch', '-q', 'main');
  assert.deepEqual(mains(), [true, true, false, false], '[ST] 원래 폴더가 main으로 바꾸면 하위 폴더까지 참');
  git(repo, 'switch', '-qc', 'feat/pay'); git(wt, 'switch', '-q', 'main');
  assert.deepEqual(mains(), [false, false, true, true], '[Seq] main이 워크트리로 옮겨 가면 참도 옮겨 간다');
  git(repo, 'pack-refs', '--all');
  assert.deepEqual(mains(), [false, false, true, true], '[BV] 브랜치가 packed-refs에만 있어도 같다');
  git(wt, 'switch', '-q', '--detach');
  assert.deepEqual(mains(), [false, false, false, false], '[Neg] main의 커밋을 꺼냈을 뿐이면 거짓');
  git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/v2'); git(wt, 'switch', '-q', 'main'); git(repo, 'switch', '-qc', 'release/v2');
  assert.deepEqual(mains(), [true, true, false, false], '[Prio] origin/HEAD가 정한 브랜치가 main보다 먼저');
});
