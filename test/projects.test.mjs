// 왼쪽 프로젝트 순서 · 추가 · 삭제 · 경로.   node --test
// 가짜 홈과 아무것도 안 찍는 가짜 lsof를 쓴다 (실제 홈과 실제로 떠 있는 서버를 읽지 않게)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-projects-')));
const HOME = join(tmp, 'home'), ROOT = join(tmp, 'root'), LSOF = join(tmp, 'lsof');
mkdirSync(join(HOME, 'dev', 'found-repo', '.git'), { recursive: true }); // 이름으로 찾을 수 있는 레포
mkdirSync(join(HOME, 'dev', 'shop'), { recursive: true });
writeFileSync(join(HOME, 'dev', 'shop', 'README.md'), '# shop');
writeFileSync(LSOF, '#!/bin/sh\nexit 0\n'); chmodSync(LSOF, 0o755);
process.env.HOME = HOME; process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_ORCA = join(tmp, 'missing'); process.env.DUGOUT_PROJECTS = join(HOME, 'dev'); process.env.DUGOUT_LSOF = LSOF;
const { extend, place, projectOrder, moveProject, removeProject, withoutRemoved, removedProjects, addProject, projectPaths, resolveProjectPath } = await import('../lib/projects.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const FILE = join(ROOT, 'project-order.json');
const saved = () => JSON.parse(readFileSync(FILE, 'utf8'));
// 테스트마다 저장된 순서 없이 시작한다
test.beforeEach(() => rmSync(FILE, { force: true }));
const abc = new Set(['a', 'b', 'c']);
// 대화가 있는 a, b, c를 한 번 보여 주고 c를 맨 앞으로 옮긴 상태 → [c, a, b]
const cFirst = async () => { await projectOrder(abc); moveProject('c', 'a', ['a', 'b', 'c']); };
let seq = 0;
const folder = (name, under = join(tmp, `out-${++seq}`)) => { const d = join(under, name); mkdirSync(d, { recursive: true }); return d; };

// ---------- extend · place (순수 함수) ----------
test('처음에는 Orca 순서, 새 프로젝트는 끝에 붙는다', () => {
  // [L1·EP] [Prio] README: 처음에는 Orca의 레포 순서를 따르고 새 프로젝트는 맨 끝에 붙는다
  assert.deepEqual(extend([], ['z', 'b'], new Set(['c', 'a', 'b'])), ['z', 'b', 'a', 'c']);
  assert.deepEqual(extend(['z', 'b'], ['z', 'b'], new Set(['a'])), ['z', 'b', 'a']);
});
test('이미 순서에 있는 이름과 겹치는 이름은 다시 붙이지 않는다', () => {
  // [Inv] 같은 프로젝트가 두 줄로 나오지 않는다
  assert.deepEqual(extend(['a'], ['b', 'b', 'a'], new Set(['b', 'c', 'a'])), ['a', 'b', 'c']);
});
test('이름이 빈 것은 순서에 넣지 않는다', () => {
  // [L2·EP·invalid]
  assert.deepEqual(extend([], ['', null, 'shop'], new Set(['', 'blog'])), ['shop', 'blog']);
});
test('extend와 place는 받은 순서를 고치지 않고 새 목록을 돌려준다', () => {
  // [Inv] 순수 함수
  const order = ['a', 'b', 'c'], copy = [...order];
  assert.notEqual(extend(order, ['d'], new Set(['e'])), order);
  assert.notEqual(place(order, 'c', 'a'), order);
  assert.deepEqual(order, copy);
});
test('놓은 자리에 그대로 놓인다', () => {
  // [L1·EP]
  assert.deepEqual(place(['a', 'b', 'c', 'd', 'e'], 'b', 'e'), ['a', 'c', 'd', 'b', 'e']);
  assert.deepEqual(place(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(place(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
});
// [L2·BV] 앞에 둘 이름이 목록에 없을 때, 옮길 이름이 처음 보는 것일 때
for (const [name, args, want] of [
  ['앞에 둘 이름이 목록에 없으면 맨 끝', [['a', 'b', 'c'], 'a', 'zzz'], ['b', 'c', 'a']],
  ['처음 보는 이름도 놓은 자리에', [['a', 'b'], 'new', 'b'], ['a', 'new', 'b']],
  ['처음 보는 이름을 자리 없이 놓으면 맨 끝', [['a', 'b'], 'new', null], ['a', 'b', 'new']],
  ['빈 목록에 놓기', [[], 'new', null], ['new']],
]) test(`place: ${name}`, () => assert.deepEqual(place(...args), want));

// ---------- 순서 ----------
test('처음 보인 프로젝트 순서가 저장된다', async () => {
  // [L1·EP] [Inv] README: 순서는 ~/.lycao/project-order.json에 둔다
  assert.deepEqual(await projectOrder(new Set(['c', 'a', 'b'])), ['a', 'b', 'c']);
  assert.deepEqual(saved().order, ['a', 'b', 'c']);
  assert.deepEqual(readdirSync(ROOT).filter(n => n.startsWith('project-order')), ['project-order.json'], '쓰다 만 임시 파일이 남지 않는다');
});
test('순서는 저장되고, 대화가 없어졌다 돌아와도 같은 자리다', async () => {
  // [Seq] README: 사용자가 정한 자리에 고정된다. 새 답이 와도 옮기지 않는다
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['a', 'b', 'c']);
  moveProject('c', 'a', ['a', 'b', 'c']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['c', 'a', 'b']);
  assert.deepEqual(await projectOrder(new Set(['a', 'c'])), ['c', 'a']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c', 'aa'])), ['c', 'a', 'b', 'aa']);
  assert.deepEqual(JSON.parse(readFileSync(join(process.env.DUGOUT_ROOT, 'project-order.json'), 'utf8')).pinned, ['c']);
});
test('대화도 서버도 없고 옮긴 적도 없는 프로젝트는 왼쪽에 안 나온다', async () => {
  // [L3·Neg] README: 왼쪽에는 대화나 켜진 서버가 있는 것, Orca에 등록된 것, 직접 옮기거나 추가한 것이 나온다
  await projectOrder(abc);
  assert.deepEqual(await projectOrder(new Set()), []);
  assert.deepEqual(saved().order, ['a', 'b', 'c'], '자리는 기억해 둔다');
});
test('옮겨 둔 프로젝트는 대화가 없어도 폴더가 남아 있으면 나온다', async () => {
  // [L1·EP] 이름으로 찾을 수 있는 레포(found-repo)
  moveProject('found-repo', null, ['found-repo']);
  assert.deepEqual(await projectOrder(new Set()), ['found-repo']);
});
test('옮겨 둔 프로젝트라도 폴더를 찾을 수 없으면 대화가 없을 때 나오지 않는다', async () => {
  // [L3·Neg]
  moveProject('ghost', null, ['ghost']);
  assert.deepEqual(await projectOrder(new Set()), []);
  assert.deepEqual(await projectOrder(new Set(['ghost'])), ['ghost'], '대화가 생기면 나온다');
});

// ---------- 옮기기 ----------
test('모르는 프로젝트는 옮기지 않는다', async () => {
  // [L2·EP·invalid]
  await cFirst();
  assert.throws(() => moveProject('없음', 'a'), koRe('err.unknownProject'));
  assert.deepEqual(saved().order, ['c', 'a', 'b']);
});
for (const [name, value] of [['빈 이름', ''], ['null', null], ['숫자', 42]]) test(`옮길 프로젝트가 ${name}이면 받지 않는다`, () => {
  // [L2·EP·invalid]
  assert.throws(() => moveProject(value, 'a', ['a']), koRe('err.noProjectToMove'));
  assert.ok(!existsSync(FILE), '순서 파일을 만들지 않는다');
});
// [L2·BV] 놓을 자리가 없거나 모르는 이름이면 맨 끝
for (const [name, before] of [['자리를 안 주면', null], ['모르는 이름 앞이면', 'zzz']]) test(`${name} 맨 끝으로 옮긴다`, async () => {
  await projectOrder(abc);
  moveProject('a', before, ['a', 'b', 'c']);
  assert.deepEqual(await projectOrder(abc), ['b', 'c', 'a']);
});
test('아직 저장 안 된 이름도 화면에 보이던 순서로 받아 놓은 자리에 놓는다', async () => {
  // [L1·EP] 방금 생긴 프로젝트를 바로 끌어도 자리가 맞는다
  moveProject('y', 'x', ['x', 'y', 'z']);
  assert.deepEqual(saved().order, ['y', 'x', 'z']);
  assert.deepEqual(await projectOrder(new Set(['x', 'y', 'z'])), ['y', 'x', 'z']);
});
test('화면이 보낸 순서에 섞인 문자열 아닌 값은 버린다', () => {
  // [L2·EP·invalid]
  moveProject('y', null, ['x', 5, null, { name: 'z' }, 'y']);
  assert.deepEqual(saved().order, ['x', 'y']);
});
test('다른 기기가 낡은 순서를 들고 옮겨도 먼저 정한 자리는 그대로다', async () => {
  // [Seq] ARCHITECTURE: 화면은 전체 순서가 아니라 "이것을 저것 앞으로"만 보낸다 (PC와 폰이 서로의 순서를 덮어쓰지 않게)
  await projectOrder(abc);
  moveProject('c', 'a', ['a', 'b', 'c']); // PC: c를 맨 앞으로
  moveProject('b', 'a', ['a', 'b', 'c']); // 폰: 아직 a, b, c로 보이는 화면에서 b를 a 앞으로
  assert.deepEqual(await projectOrder(abc), ['c', 'b', 'a']);
  assert.deepEqual(saved().pinned, ['c', 'b']);
});
test('같은 프로젝트를 여러 번 옮겨도 옮긴 것 목록에는 한 번만 남는다', async () => {
  // [Inv]
  await projectOrder(abc);
  moveProject('c', 'a', ['a', 'b', 'c']); moveProject('c', 'b', ['c', 'a', 'b']); moveProject('c', null, ['a', 'c', 'b']);
  assert.deepEqual(saved().pinned, ['c']);
  assert.deepEqual(saved().order, ['a', 'b', 'c']);
});
test('옮겨도 삭제 목록과 기억해 둔 경로는 남는다', async () => {
  // [Inv]
  const dir = folder('keep-path');
  await projectOrder(abc); addProject(dir); removeProject('a');
  moveProject('b', null, ['a', 'b', 'c']);
  assert.deepEqual(saved().removed, ['a']);
  assert.equal(saved().paths['keep-path'], dir);
});

// ---------- 삭제 ----------
test('삭제한 프로젝트는 dugout에서만 빠지고, 새 대화가 생겨도 안 보이고, 되살리면 같은 자리로 돌아온다', async () => {
  // [ST] README: [프로젝트 삭제] → 그 폴더에서 새 대화를 열어도 다시 안 나온다 → 되살리기
  await cFirst();
  removeProject('a');
  assert.deepEqual(removedProjects(), ['a']);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['c', 'b']);
  moveProject('b', 'c', ['c', 'b']); // 옮겨도 삭제 목록은 남는다
  assert.deepEqual(removedProjects(), ['a']);
  removeProject('a', false);
  assert.deepEqual(await projectOrder(new Set(['a', 'b', 'c'])), ['b', 'c', 'a']);
  assert.deepEqual(removedProjects(), []);
});
test('삭제한 프로젝트의 대화·세션·서버 줄은 목록에서 빠진다', () => {
  // [L1·EP] [L3·Neg] README: 왼쪽 메뉴·입력 대기·허들·브리핑에 나오지 않는다. 프로젝트 없는 줄은 남는다
  removeProject('a');
  const rows = [{ projectName: 'a' }, { projectName: 'b' }, { project: 'a' }, { projectName: null }];
  assert.deepEqual(withoutRemoved(rows), [{ projectName: 'b' }, { projectName: null }]);
});
test('삭제한 프로젝트가 없으면 목록은 그대로다', () => {
  // [L3·Neg]
  const rows = [{ projectName: 'a' }, { project: 'b' }, { projectName: null }];
  assert.deepEqual(withoutRemoved(rows), rows);
});
test('뺄 이름을 직접 주면 그 이름의 줄만 뺀다', () => {
  // [L1·EP] 서버가 삭제 목록을 한 번 읽어 여러 목록에 쓴다
  removeProject('a');
  const rows = [{ projectName: 'a' }, { projectName: 'b' }, { project: 'c' }];
  assert.deepEqual(withoutRemoved(rows, new Set(['b', 'c'])), [{ projectName: 'a' }]);
});
for (const [name, value] of [['빈 이름', ''], ['null', null], ['숫자', 7]]) test(`삭제할 프로젝트가 ${name}이면 받지 않는다`, () => {
  // [L2·EP·invalid]
  assert.throws(() => removeProject(value), koRe('err.noProjectName'));
  assert.deepEqual(removedProjects(), []);
});
test('같은 프로젝트를 두 번 삭제해도 삭제 목록에는 한 번만 있다', () => {
  // [Inv] 멱등
  removeProject('a'); removeProject('b'); removeProject('a');
  assert.deepEqual(removedProjects().sort(), ['a', 'b']);
});
test('삭제한 적 없는 프로젝트를 되살려도 달라지는 것이 없다', async () => {
  // [L3·Neg]
  await cFirst(); removeProject('b');
  removeProject('a', false);
  assert.deepEqual(removedProjects(), ['b']);
  assert.deepEqual(saved().order, ['c', 'a', 'b']);
});
test('삭제해도 순서와 옮긴 것, 경로는 지우지 않는다', async () => {
  // [Inv] README: lycao에서만 빠진다. 되살리면 같은 자리로 돌아온다
  const dir = folder('my-tool');
  await cFirst(); addProject(dir);
  removeProject('c'); removeProject('my-tool');
  assert.deepEqual(saved().order, ['c', 'a', 'b', 'my-tool']);
  assert.deepEqual(saved().pinned, ['c', 'my-tool']);
  assert.equal(saved().paths['my-tool'], dir);
  assert.ok(existsSync(dir), '폴더는 그대로다');
});

// ---------- 추가 · 경로 ----------
test('프로젝트를 +로 추가하면 순서와 경로가 저장되고, 삭제했던 것도 되살아난다', async () => {
  // [L1·EP] [ST] README: 되살리려면 "프로젝트" 옆 [+]로 같은 폴더를 다시 추가한다
  const dir = join(tmp, 'my-proj'); mkdirSync(dir, { recursive: true });
  removeProject('my-proj');
  const r = addProject(dir);
  assert.equal(r.name, 'my-proj');
  assert.equal(projectPaths()['my-proj'], dir);
  assert.ok((await projectOrder(new Set())).includes('my-proj'));
  assert.deepEqual(removedProjects(), []);
});
test('홈 안의 폴더를 추가하면 경로를 ~/ 꼴로 기억한다', () => {
  // [L1·EP] 기기마다 홈 경로가 달라도 같은 파일을 쓴다
  assert.deepEqual(addProject(join(HOME, 'dev', 'shop')), { ok: true, name: 'shop', path: '~/dev/shop' });
  assert.deepEqual(projectPaths(), { shop: '~/dev/shop' });
});
test('~/ 경로와 앞뒤 공백이 있는 경로도 받는다', () => {
  // [L2·EP]
  assert.equal(addProject('  ~/dev/shop ').path, '~/dev/shop');
});
test('추가한 프로젝트는 순서의 맨 끝에 붙는다', async () => {
  // [L1·EP] README: 새 프로젝트는 맨 끝에 붙는다
  await cFirst();
  addProject(join(HOME, 'dev', 'shop'));
  assert.deepEqual(saved().order, ['c', 'a', 'b', 'shop']);
  assert.deepEqual(await projectOrder(abc), ['c', 'a', 'b', 'shop']);
});
test('같은 폴더를 두 번 추가해도 한 줄만 생긴다', () => {
  // [Inv] 멱등
  addProject(join(HOME, 'dev', 'shop')); addProject(join(HOME, 'dev', 'shop'));
  assert.deepEqual([saved().order, saved().pinned], [['shop'], ['shop']]);
});
// [L2·EP·invalid] 실패 원인마다 따로
for (const [name, value] of [['없는 폴더', join(tmp, 'nope')], ['폴더가 아닌 파일', join(HOME, 'dev', 'shop', 'README.md')], ['빈 값', ''], ['공백뿐인 값', '   '], ['null', null]])
  test(`추가할 곳이 ${name}이면 받지 않는다`, () => {
    assert.throws(() => addProject(value), koRe('err.pickExistingFolder'));
    assert.ok(!existsSync(FILE), '순서 파일을 만들지 않는다');
  });
test('추가한 프로젝트의 폴더가 없어지면 대화가 없을 때 왼쪽에서 빠진다', async () => {
  // [L3·Neg] 옮기거나 추가한 것은 폴더가 남아 있을 때만 보인다
  const dir = folder('short-lived');
  addProject(dir);
  assert.deepEqual(await projectOrder(new Set()), ['short-lived']);
  rmSync(dir, { recursive: true });
  assert.deepEqual(await projectOrder(new Set()), []);
});
test('저장된 순서 파일이 없거나 깨져 있으면 경로와 삭제 목록은 비어 있다', () => {
  // [L2·EP·invalid]
  assert.deepEqual([projectPaths(), removedProjects()], [{}, []]);
  mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE, '{"order": ["a"');
  assert.deepEqual([projectPaths(), removedProjects()], [{}, []]);
});

test('프로젝트 경로는 기억해 둔 폴더가 있으면 그것이다', async () => {
  // [L1·EP]
  const dir = folder('remembered');
  addProject(dir);
  assert.equal(await resolveProjectPath('remembered'), dir);
});
test('기억해 둔 폴더가 없어졌으면 같은 이름의 레포를 찾아 준다', async () => {
  // [Prio] 기억한 경로 > 이름으로 찾은 레포
  const old = folder('found-repo');
  addProject(old);
  assert.equal(await resolveProjectPath('found-repo'), old, '남아 있는 동안은 기억한 경로');
  rmSync(old, { recursive: true });
  assert.equal(await resolveProjectPath('found-repo'), '~/dev/found-repo');
});
test('기억한 경로가 없어도 같은 이름의 레포가 있으면 그 경로다', async () => {
  // [L1·EP]
  assert.equal(await resolveProjectPath('found-repo'), '~/dev/found-repo');
});
test('기억한 경로도 같은 이름의 레포도 없으면 null이다', async () => {
  // [L2·EP·invalid]
  assert.equal(await resolveProjectPath('nowhere'), null);
});
