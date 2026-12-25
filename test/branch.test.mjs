// 폴더의 브랜치 (lib/branch.mjs).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchOf } from '../lib/branch.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dgl-br-'))); test.after(() => rmSync(tmp, { recursive: true, force: true }));
test('저장소, 하위 폴더, 워크트리의 브랜치를 읽는다. 커밋만 꺼냈거나 저장소가 아니면 null', () => {
  const repo = join(tmp, 'shop'), wt = join(tmp, 'wt'), sub = join(repo, 'src', 'a'); mkdirSync(sub, { recursive: true });
  const git = (d, ...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...a], { stdio: 'pipe' });
  git(repo, 'init', '-qb', 'feat/pay'); writeFileSync(join(repo, 'a'), '1'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'a', '--no-gpg-sign'); git(repo, 'worktree', 'add', '-qb', 'fix/x', wt);
  assert.deepEqual([repo, sub, wt].map(d => branchOf(d).branch), ['feat/pay', 'feat/pay', 'fix/x']);
  const loose = join(tmp, 'loose'); git(repo, 'worktree', 'add', '-q', '--detach', loose); assert.equal(branchOf(loose).branch, null);
  assert.deepEqual([join(tmp, 'none'), null, '상대/경로'].map(d => branchOf(d).branch), [null, null, null]);
  assert.deepEqual([join(tmp, 'none'), tmp, repo, null, '상대/경로'].map(d => !!branchOf(d).gone), [true, false, false, false, false], '없어진 폴더만 없다고 한다');
  // 원래 폴더인지는 브랜치 이름이 아니라 폴더로 안다. 저장소가 아니면 원래 폴더라고 하지 않는다
  assert.deepEqual([repo, sub, wt, loose, join(tmp, 'none'), null].map(d => branchOf(d).main), [true, true, false, false, false, false]);
});
