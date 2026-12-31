// 작업 폴더 찾기: ~ 줄임, 묶음 폴더, 이름 정렬, 하위 폴더, 받는 작업 폴더, 프로젝트 후보.   node --test
// 가짜 홈에서만 본다. 실제 홈은 읽지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-folders-')));
const HOME = join(base, 'home'), OUT = join(base, 'outside');
process.env.HOME = HOME; // lib/folders.mjs는 읽어 들일 때 홈을 정한다
for (const k of ['LYCAO_PROJECTS', 'DUGOUT_PROJECTS', 'AI_DEBATE_PROJECTS', 'LYCAO_LANG']) delete process.env[k];
const ROOT = process.env.LYCAO_ROOT = join(HOME, '.lycao'), ENV = join(ROOT, '.env');
const dir = (...p) => { const d = join(...p); mkdirSync(d, { recursive: true }); return d; };
const repo = (...p) => dir(...p, '.git') && join(...p);

// 전에 저절로 묶음이 되던 번호 폴더
for (const n of ['alpha', 'Beta', '2_two', '10_ten', '한글', '가나', '.secret', 'node_modules', 'dist', 'build', 'target', 'venv', '__pycache__']) dir(HOME, '10_Work', n);
dir(HOME, '10_Work', 'alpha', 'deep');
writeFileSync(join(HOME, '10_Work', 'note.txt'), '메모');
dir(HOME, '20_Side', 'blog');
for (const n of ['1_x', '100_x', 'a10_x', 'stuff/tool']) dir(HOME, n);
// 링크: 폴더를 가리키는 것, 파일을 가리키는 것, 끊긴 것
dir(HOME, 'links', 'real');
symlinkSync(join(HOME, 'links', 'real'), join(HOME, 'links', 'to-dir'));
symlinkSync(join(HOME, '10_Work', 'note.txt'), join(HOME, 'links', 'to-file'));
symlinkSync(join(HOME, 'links', 'gone'), join(HOME, 'links', 'broken'));
// git 저장소: 등록한 폴더(code) 아래 1·2·3단계는 찾고 4단계는 안 찾는다
repo(HOME, 'solo'); repo(HOME, 'code', 'repo1'); repo(HOME, 'code', 'work', 'repo2'); repo(HOME, 'code', 'a', 'b', 'repo3'); repo(HOME, 'code', 'a', 'b', 'c', 'repo4');
repo(HOME, 'code', 'repo1', 'vendor', 'inner'); repo(HOME, 'Library', 'cache'); repo(HOME, '.dot', 'conf'); repo(HOME, 'node_modules', 'pkg');
dir(HOME, 'misc', 'deep', 'deeper', 'proj');
// 홈 밖
dir(OUT, 'etc'); dir(base, 'home-evil');
symlinkSync(join(OUT, 'etc'), join(HOME, 'links', 'escape'));

const f = await import('../lib/folders.mjs');
test.after(() => rmSync(base, { recursive: true, force: true }));

// 환경 변수를 잠깐 바꾼다 (groupRoots는 부를 때마다 읽는다)
function env(t, vars) {
  const old = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) if (v == null) delete process.env[k]; else process.env[k] = v;
  t.after(() => { for (const [k, v] of Object.entries(old)) if (v == null) delete process.env[k]; else process.env[k] = v; });
}
// 등록해 둔 상태를 만든다. null이면 .env가 없는 상태
function registered(t, ...list) {
  mkdirSync(ROOT, { recursive: true }); rmSync(ENV, { force: true });
  if (list[0] !== null) writeFileSync(ENV, `LYCAO_PROJECTS=${list.join(',')}\n`);
  t.after(() => rmSync(ENV, { force: true }));
}
// projectFolders는 훑은 결과를 1분 기억한다. 테스트마다 시계를 10분씩 앞으로 돌려 늘 새로 훑게 한다
let clock = Date.now();
const rescan = t => { clock += 10 * 60_000; t.mock.timers.enable({ apis: ['Date'], now: clock }); };

// ---------- tilde · untilde ----------
// [L1·EP] [L2·BV] 홈과 홈 아래만 ~로 줄인다. 홈과 앞 글자만 같은 형제 폴더는 홈이 아니다
for (const [name, from, to] of [
  ['홈 자체', HOME, '~'],
  ['홈 아래 폴더', join(HOME, '10_Work', 'alpha'), '~/10_Work/alpha'],
  ['홈과 앞 글자만 같은 형제 폴더', join(base, 'home-evil'), join(base, 'home-evil')],
  ['홈 밖', '/etc/hosts', '/etc/hosts'],
]) test(`tilde: ${name}`, () => assert.equal(f.tilde(from), to));

// [L1·EP] [L2·BV] 맨 앞의 ~만 홈으로 편다
for (const [name, from, to] of [
  ['~ 하나', '~', HOME],
  ['~/ 아래', '~/10_Work/alpha', join(HOME, '10_Work', 'alpha')],
  ['~로 시작하는 이름(~backup)', '~backup', '~backup'],
  ['중간에 있는 ~', '/data/~/x', '/data/~/x'],
  ['절대 경로', '/etc/hosts', '/etc/hosts'],
]) test(`untilde: ${name}`, () => assert.equal(f.untilde(from), to));

test('줄였다 편 경로는 처음과 같다', () => {
  // [Inv] untilde(tilde(p)) === p
  for (const p of [HOME, join(HOME, '20_Side', 'blog'), join(base, 'home-evil'), '/etc/hosts']) assert.equal(f.untilde(f.tilde(p)), p, p);
});

// ---------- isDir ----------
// [L1·EP] [L2·EP·invalid] 실제로 있는 폴더만 참
for (const [name, p, want] of [
  [ko('srv.infoDir'), join(HOME, '10_Work'), true],
  ['폴더를 가리키는 링크', join(HOME, 'links', 'to-dir'), true],
  ['파일', join(HOME, '10_Work', 'note.txt'), false],
  ['없는 경로', join(HOME, 'nope'), false],
  ['끊긴 링크', join(HOME, 'links', 'broken'), false],
]) test(`isDir: ${name} → ${want}`, () => assert.equal(f.isDir(p), want));

// ---------- groupRoots ----------
test('등록하지 않으면 묶음도 프로젝트 후보도 없다: 번호 폴더와 홈의 저장소를 저절로 찾지 않는다', t => {
  // [L1·EP] [L3·Neg] README: 등록하지 않은 곳은 보지 않는다
  registered(t, null); rescan(t);
  assert.deepEqual(f.groupRoots(), []); assert.deepEqual(f.projectFolders(), []);
});
test('.env에 적은 폴더가 묶음이다: 따옴표·공백·끝의 /·겹친 것을 정리하고 다른 줄은 보지 않는다', t => {
  registered(t, null);
  for (const [line, want] of [['LYCAO_PROJECTS=~/code,~/stuff', ['code', 'stuff']], ['export LYCAO_PROJECTS = "~/code/, ~/code , "', ['code']], ["LYCAO_PROJECTS='~/code'", ['code']], ['LYCAO_PROJECTS=', []], ['# LYCAO_PROJECTS=~/code', []]]) {
    writeFileSync(ENV, `OTHER=~/misc\n${line}\nLAST=1\n`);
    assert.deepEqual(f.groupRoots(), want.map(n => join(HOME, n)), line);
  }
});
test('등록하면 .env의 그 줄만 바뀌고, 겹쳐 등록해도 하나다. 해제하면 빠지고 폴더는 남는다', t => {
  registered(t, null); writeFileSync(ENV, '# 내 메모\nOTHER=1\n');
  f.addRoot('~/code'); f.addRoot('~/stuff'); f.addRoot(join(HOME, 'code'));
  assert.equal(readFileSync(ENV, 'utf8'), '# 내 메모\nOTHER=1\nLYCAO_PROJECTS=~/code,~/stuff\n');
  assert.equal(statSync(ENV).mode & 0o777, 0o600);
  f.removeRoot('~/code');
  assert.deepEqual(f.groupRoots(), [join(HOME, 'stuff')]); assert.ok(f.isDir(join(HOME, 'code')));
});
test('홈 전체, 홈 밖, 없는 폴더, 쉼표가 든 폴더는 등록할 수 없고 파일은 그대로다', t => {
  registered(t, '~/code'); dir(HOME, 'a,b');
  for (const bad of ['~', HOME, join(OUT, 'etc'), '~/nope', '~/a,b', '', undefined]) assert.throws(() => f.addRoot(bad), undefined, String(bad));
  assert.equal(readFileSync(ENV, 'utf8'), 'LYCAO_PROJECTS=~/code\n');
});
test('환경 변수가 있으면 .env보다 먼저고, 화면에서 바꿀 수 없다', t => {
  registered(t, '~/code'); env(t, { LYCAO_PROJECTS: '~/stuff', DUGOUT_PROJECTS: '~/misc' });
  assert.deepEqual(f.groupRoots(), [join(HOME, 'stuff')]); assert.equal(f.rootsLocked(), true);
  assert.throws(() => f.addRoot('~/misc'), koRe('err.rootsLocked')); assert.throws(() => f.removeRoot('~/code'), koRe('err.rootsLocked'));
});
test('처음 켤 때: 전부터 쓰던 사람은 번호 폴더를 옮겨 적고, 처음 쓰는 사람은 빈 줄로 시작한다. 다시 켜도 그대로다', t => {
  // 번호 폴더: 한 자리(1_x)·세 자리(100_x)·글자가 앞에 붙은 것(a10_x)은 아니다
  registered(t, null); f.initRoots();
  assert.deepEqual(f.groupRoots(), []);
  dir(ROOT, '.index'); t.after(() => rmSync(join(ROOT, '.index'), { recursive: true, force: true }));
  f.initRoots(); assert.deepEqual(f.groupRoots(), [], '이미 시작한 사람의 폴더를 나중에 넣지 않는다');
  rmSync(ENV); f.initRoots();
  assert.deepEqual(f.groupRoots().sort(), [join(HOME, '10_Work'), join(HOME, '20_Side')]);
  f.removeRoot('~/10_Work'); f.removeRoot('~/20_Side'); f.initRoots();
  assert.deepEqual(f.groupRoots(), [], '다 해제한 것을 되살리지 않는다');
});
test('DUGOUT_PROJECTS를 적으면 쉼표로 나눠 그 폴더들만 쓴다', t => {
  // [L1·EP] [L3·Neg] README: DUGOUT_PROJECTS=~/code,~/work
  env(t, { DUGOUT_PROJECTS: '~/code,~/stuff', AI_DEBATE_PROJECTS: null });
  assert.deepEqual(f.groupRoots(), [join(HOME, 'code'), join(HOME, 'stuff')]);
});
test('DUGOUT_PROJECTS의 앞뒤 공백과 빈 칸은 버린다', t => {
  // [L2·BV] 빈 항목, 공백
  env(t, { DUGOUT_PROJECTS: ' ~/code , ,/srv/app,', AI_DEBATE_PROJECTS: null });
  assert.deepEqual(f.groupRoots(), [join(HOME, 'code'), '/srv/app']);
});
test('옛 이름 AI_DEBATE_PROJECTS도 받는다', t => {
  // [L1·EP] ARCHITECTURE: DUGOUT_PROJECTS (하위 호환: AI_DEBATE_PROJECTS)
  env(t, { DUGOUT_PROJECTS: null, AI_DEBATE_PROJECTS: '~/stuff' });
  assert.deepEqual(f.groupRoots(), [join(HOME, 'stuff')]);
});
test('둘 다 있으면 DUGOUT_PROJECTS가 이긴다', t => {
  // [Prio] 새 이름 > 옛 이름
  env(t, { DUGOUT_PROJECTS: '~/code', AI_DEBATE_PROJECTS: '~/stuff' });
  assert.deepEqual(f.groupRoots(), [join(HOME, 'code')]);
});

// ---------- byName ----------
test('이름은 숫자 → 영어 → 한글 순으로 놓인다', () => {
  // [L1·EP] README: 숫자 → 영어 → 한글 순
  assert.deepEqual(['한글', 'beta', '10_ten', 'alpha', '가나', '2_two'].sort(f.byName), ['2_two', '10_ten', 'alpha', 'beta', '가나', '한글']);
});
test('숫자는 크기로 견준다 (2가 10보다 앞)', () => {
  // [L2·BV] 글자 순이면 10이 2보다 앞에 온다
  assert.deepEqual(['10_ten', '9_nine', '2_two', '100_hundred'].sort(f.byName), ['2_two', '9_nine', '10_ten', '100_hundred']);
});
test('영어는 대소문자를 가리지 않고 놓인다', () => {
  // [L2·EP] 대문자가 소문자보다 먼저 몰리지 않는다
  assert.deepEqual(['delta', 'Charlie', 'bravo', 'Alpha'].sort(f.byName), ['Alpha', 'bravo', 'Charlie', 'delta']);
});

// ---------- subdirs ----------
test('하위 폴더는 이름 순으로 나오고 숨김·빌드·패키지 폴더와 파일은 빠진다', () => {
  // [L1·EP] [L3·Neg] README: node_modules 같은 빌드·패키지 폴더는 뺀다
  assert.deepEqual(f.subdirs(join(HOME, '10_Work')), ['2_two', '10_ten', 'alpha', 'Beta', '가나', '한글']);
});
test('폴더를 가리키는 링크는 하위 폴더로 치고, 파일 링크와 끊긴 링크는 뺀다', () => {
  // [DT] 링크 대상: 폴더 / 파일 / 없음 / (escape는 홈 밖 폴더를 가리키는 링크)
  assert.deepEqual(f.subdirs(join(HOME, 'links')), ['escape', 'real', 'to-dir']);
});
for (const [name, p] of [['없는 폴더', join(HOME, 'nope')], ['폴더가 아닌 파일', join(HOME, '10_Work', 'note.txt')], ['하위 폴더가 없는 폴더', join(HOME, '20_Side', 'blog')]])
  test(`subdirs: ${name}는 빈 목록`, () => assert.deepEqual(f.subdirs(p), [])); // [L2·EP·invalid] 던지지 않는다

// ---------- checkCwd ----------
// [L1·EP] README: 서버는 홈 안의 실제로 있는 폴더만 받는다
for (const [name, raw, want] of [
  ['홈 자체', HOME, HOME],
  ['홈 아래 절대 경로', join(HOME, '10_Work', 'alpha'), join(HOME, '10_Work', 'alpha')],
  ['~/ 경로', '~/20_Side/blog', join(HOME, '20_Side', 'blog')],
]) test(`checkCwd: ${name}는 받는다`, () => assert.equal(f.checkCwd(raw), want));

// [L2·EP·invalid] 실패 원인마다 따로
for (const [name, raw, why] of [
  ['홈 밖의 폴더', join(OUT, 'etc'), koRe('err.folderOutsideHome')],
  ['..로 홈을 빠져나가는 경로', '~/10_Work/../../outside/etc', koRe('err.folderOutsideHome')],
  ['홈과 앞 글자만 같은 형제 폴더', join(base, 'home-evil'), koRe('err.folderOutsideHome')],
  ['홈의 부모 폴더', dirname(HOME), koRe('err.folderOutsideHome')],
  ['홈 안의 없는 폴더', '~/10_Work/nope', koRe('err.folderMissing')],
  ['홈 안의 파일', '~/10_Work/note.txt', koRe('err.folderMissing')],
]) test(`checkCwd: ${name}는 거절한다`, () => assert.throws(() => f.checkCwd(raw), why));

// 서버를 켠 폴더가 홈 안일 때를 만든다 (실제로 lycao는 홈 안의 저장소에서 켠다)
const inHome = (t, at) => { const old = process.cwd(); process.chdir(at); t.after(() => process.chdir(old)); };
test('checkCwd: 빈 값은 거절한다', t => {
  // [L3·Neg] 고르지 않은 것은 폴더가 아니다. 서버를 켠 폴더가 대신 들어가면 안 된다
  inHome(t, join(HOME, '10_Work'));
  assert.throws(() => f.checkCwd(''));
});
test('checkCwd: 상대 경로는 거절한다', t => {
  // [L3·Neg] 화면은 경로를 직접 입력받지 않는다. 서버를 켠 곳에 따라 뜻이 달라지는 경로는 받지 않는다
  inHome(t, join(HOME, '10_Work'));
  assert.throws(() => f.checkCwd('alpha'));
});
test('checkCwd: 홈 안에 있어도 홈 밖을 가리키는 링크는 거절한다', () => {
  // [L3·Neg] ARCHITECTURE: 경로는 realpath로 비교한다
  assert.throws(() => f.checkCwd(join(HOME, 'links', 'escape')), koRe('err.folderOutsideHome'));
});

// ---------- projectFolders ----------
test('프로젝트 후보에는 등록한 폴더와 그 바로 아래가 들어가고, 더 깊은 일반 폴더는 안 들어간다', t => {
  // [L1·EP] [L2·BV] README: 등록한 폴더와 그 바로 아래
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const list = f.projectFolders();
  for (const p of [join(HOME, '10_Work'), join(HOME, '10_Work', 'alpha'), join(HOME, '10_Work', '한글'), join(HOME, '20_Side'), join(HOME, '20_Side', 'blog')]) assert.ok(list.includes(p), p);
  assert.ok(!list.includes(join(HOME, '10_Work', 'alpha', 'deep')), '두 단계 아래는 후보가 아니다');
  assert.ok(!list.includes(join(HOME, '10_Work', 'node_modules')), '패키지 폴더는 후보가 아니다');
  assert.ok(!list.includes(join(HOME, '1_x')) && !list.includes(join(HOME, '100_x')), '등록하지 않은 것');
});
test('등록한 폴더 아래 3단계까지의 git 저장소가 들어가고 4단계는 안 들어간다. 저장소 하나를 등록하면 그것만 나온다', t => {
  // [L2·BV] README: 등록한 폴더 아래 3단계까지의 git 저장소
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const list = f.projectFolders();
  for (const p of [join(HOME, 'solo'), join(HOME, 'code', 'repo1'), join(HOME, 'code', 'work', 'repo2')]) assert.ok(list.includes(p), p);
  assert.ok(list.includes(join(HOME, 'code', 'a', 'b', 'repo3')), '3단계');
  assert.ok(!list.includes(join(HOME, 'code', 'a', 'b', 'c', 'repo4')), '4단계');
  registered(t, '~/code/repo1');
  assert.deepEqual(f.projectFolders(), [join(HOME, 'code', 'repo1')], '등록이 바뀌면 1분을 기다리지 않는다');
});
test('저장소 안의 저장소, 숨김 폴더, Library, node_modules 안은 훑지 않는다', t => {
  // [L3·Neg]
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const list = f.projectFolders();
  for (const p of [join(HOME, 'code', 'repo1', 'vendor', 'inner'), join(HOME, '.dot', 'conf'), join(HOME, 'Library', 'cache'), join(HOME, 'node_modules', 'pkg')]) assert.ok(!list.includes(p), p);
});
test('전에 쓴 작업 폴더는 남아 있는 것만 뒤에 붙는다', t => {
  // [L1·EP] [L3·Neg] README: 전에 쓴 작업 폴더
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const used = join(HOME, 'misc', 'deep', 'deeper', 'proj'), gone = join(HOME, 'misc', 'removed');
  assert.ok(!f.projectFolders().includes(used), '훑어서는 안 나오는 깊은 폴더');
  const list = f.projectFolders([used, gone]);
  assert.equal(list.at(-1), used);
  assert.ok(!list.includes(gone));
});
test('같은 폴더는 링크 경로로 또 와도 한 번만 나온다', t => {
  // [Inv] ARCHITECTURE: 경로는 realpath로 비교한다
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const real = join(HOME, 'links', 'real'), link = join(HOME, 'links', 'to-dir');
  assert.deepEqual(f.projectFolders([real, link]).filter(p => p === real || p === link), [real]);
  const again = f.projectFolders([join(HOME, 'solo')]); // 이미 훑어서 나온 것
  assert.equal(again.filter(p => p === join(HOME, 'solo')).length, 1);
  assert.equal(new Set(again.map(p => realpathSync(p))).size, again.length, '실제 경로가 겹치는 것이 없다');
});
test('DUGOUT_PROJECTS를 적으면 등록한 것 대신 그 폴더와 바로 아래가 후보다', t => {
  // [L3·Neg] README: 찾을 곳을 직접 정하려면 DUGOUT_PROJECTS (등록한 것보다 먼저다)
  env(t, { DUGOUT_PROJECTS: '~/stuff,~/nope', AI_DEBATE_PROJECTS: null }); rescan(t);
  const list = f.projectFolders();
  assert.ok(list.includes(join(HOME, 'stuff')) && list.includes(join(HOME, 'stuff', 'tool')));
  assert.ok(!list.includes(join(HOME, 'nope')), '없는 폴더는 넣지 않는다');
  assert.ok(!list.includes(join(HOME, '10_Work')) && !list.includes(join(HOME, '10_Work', 'alpha')), '등록한 것은 쓰지 않는다');
  assert.ok(!list.includes(join(HOME, 'solo')), '홈은 훑지 않는다');
});
test('훑은 결과는 1분 동안 기억하고 그 뒤에 다시 훑는다', t => {
  // [L2·BV] [Assumption] 코드 주석의 "1분 동안 기억한다". 정확히 60초까지는 예전 결과, 60초 + 1ms부터 새 결과
  registered(t, '~/10_Work', '~/20_Side', '~/code', '~/links', '~/solo'); rescan(t);
  const fresh = join(HOME, '20_Side', 'just-made');
  assert.ok(!f.projectFolders().includes(fresh));
  mkdirSync(fresh); t.after(() => rmSync(fresh, { recursive: true, force: true }));
  t.mock.timers.setTime(clock + 60_000);
  assert.ok(!f.projectFolders().includes(fresh), '60초: 아직 예전 결과');
  t.mock.timers.setTime(clock + 60_001);
  assert.ok(f.projectFolders().includes(fresh), '60초 + 1ms: 다시 훑는다');
  clock += 60_001;
});

test('새 폴더: 홈 안에만, 쓸 수 있는 이름으로만 만들고, 있는 것은 덮지 않는다', () => {
  const at = dir(HOME, 'make'), has = n => { try { return statSync(join(at, n)).isDirectory(); } catch { return false; } };
  assert.equal(f.makeFolder({ at: '~/make', name: ' 새 앱 ' }), join(at, '새 앱')); assert.ok(has('새 앱')); assert.ok(!has('새 앱/.git'));
  f.makeFolder({ at, name: 'repo', git: true }); assert.ok(has('repo/.git'));
  writeFileSync(join(at, 'repo', 'keep.txt'), '남는다'); writeFileSync(join(at, 'file'), '');
  for (const name of ['repo', 'file']) assert.throws(() => f.makeFolder({ at, name, git: true }), { message: ko('err.folderExists') });
  assert.equal(readFileSync(join(at, 'repo', 'keep.txt'), 'utf8'), '남는다');
  for (const name of ['../out', 'a/b', 'a\\b', 'a:b', '.', '..', '.hidden', 'a\nb', '가'.repeat(100)]) assert.throws(() => f.makeFolder({ at, name }), { message: ko('err.folderBadName') }, name);
  for (const name of ['', '  ', null, undefined, 3]) assert.throws(() => f.makeFolder({ at, name }), { message: ko('err.folderNoName') });
  for (const bad of [OUT, join(HOME, 'links', 'escape'), join(HOME, 'none'), 'make', '']) assert.throws(() => f.makeFolder({ at: bad, name: 'x' }));
});
