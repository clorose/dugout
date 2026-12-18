// 왼쪽 프로젝트 순서.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-projects-'));
process.env.DUGOUT_ROOT = join(tmp, 'root'); process.env.DUGOUT_ORCA = join(tmp, 'missing'); process.env.DUGOUT_PROJECTS = join(tmp, 'none');
const { extend, place, projectOrder, moveProject } = await import('../lib/projects.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('처음에는 Orca 순서, 새 프로젝트는 끝에 붙는다', () => {
  assert.deepEqual(extend([], ['z', 'b'], new Set(['c', 'a', 'b'])), ['z', 'b', 'a', 'c']);
  assert.deepEqual(extend(['z', 'b'], ['z', 'b'], new Set(['a'])), ['z', 'b', 'a']);
});
test('놓은 자리에 그대로 놓인다', () => {
  assert.deepEqual(place(['a', 'b', 'c', 'd', 'e'], 'b', 'e'), ['a', 'c', 'd', 'b', 'e']);
  assert.deepEqual(place(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(place(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
});
test('순서는 저장되고, 대화가 없어졌다 돌아와도 같은 자리다', async () => {
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['a', 'b', 'c']);
  moveProject('c', 'a', ['a', 'b', 'c']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['c', 'a', 'b']);
  assert.deepEqual(await projectOrder(new Set(['a', 'c'])), ['c', 'a']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c', 'aa'])), ['c', 'a', 'b', 'aa']);
  assert.throws(() => moveProject('없음', 'a'), /모르는/);
  assert.deepEqual(JSON.parse(readFileSync(join(process.env.DUGOUT_ROOT, 'project-order.json'), 'utf8')).pinned, ['c']);
});

test('삭제한 프로젝트는 dugout에서만 빠지고, 새 대화가 생겨도 안 보이고, 되살리면 같은 자리로 돌아온다', async () => {
  const { removeProject, withoutRemoved, removedProjects } = await import('../lib/projects.mjs');
  removeProject('a');
  assert.deepEqual(removedProjects(), ['a']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['c', 'b']);
  const rows = [{ projectName: 'a' }, { projectName: 'b' }, { project: 'a' }, { projectName: null }];
  assert.deepEqual(withoutRemoved(rows), [{ projectName: 'b' }, { projectName: null }]);
  moveProject('b', 'c', ['c', 'b']); // 옮겨도 삭제 목록은 남는다
  assert.deepEqual(removedProjects(), ['a']);
  removeProject('a', false);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['b', 'c', 'a']);
  assert.throws(() => removeProject(''), /이름/);
});

test('프로젝트를 +로 추가하면 순서와 경로가 저장되고, 삭제했던 것도 되살아난다', async () => {
  const { addProject, projectPaths, removeProject } = await import('../lib/projects.mjs');
  const { mkdirSync } = await import('node:fs');
  const dir = join(tmp, 'my-proj'); mkdirSync(dir, { recursive: true });
  removeProject('my-proj');
  const r = addProject(dir);
  assert.equal(r.name, 'my-proj');
  assert.equal(projectPaths()['my-proj'], dir);
  assert.ok((await projectOrder(new Set())).includes('my-proj'));
  assert.throws(() => addProject(join(tmp, 'nope')), /존재하는 폴더/);
});
