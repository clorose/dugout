// 뒤처진 채팅 워크트리에 기본 브랜치의 새 커밋 받기 (lib/worktree.mjs의 pullBase). 버려도 되는 임시 저장소.   node --test
// 기대값의 근거: 기능 요구사항 1~6. 요구사항에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-pull-')));
const ROOT = join(tmp, 'rooms');
// 실제 홈·데이터 폴더와 사용자의 git 설정을 쓰지 않는다
Object.assign(process.env, {
  HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: '테스트', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: '테스트', GIT_COMMITTER_EMAIL: 'test@example.com',
});
for (const k of ['AI_DEBATE_ROOT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[k];
for (const d of [process.env.HOME, ROOT]) mkdirSync(d, { recursive: true });
const { makeWorktree, changes, commitsOf, mergeWorktree, pullBase } = await import('../lib/worktree.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
const write = (dir, f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const head = dir => git(dir, 'rev-parse', 'HEAD');
const branch = dir => git(dir, 'branch', '--show-current');
const byFile = list => [...list].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
const lines = (...over) => Array.from({ length: 12 }, (_, i) => over.find(([n]) => n === i + 1)?.[1] ?? `const line${i + 1} = ${i + 1};`).join('\n') + '\n';
const APP = lines();
let n = 0;
const roomId = () => `room-${++n}`;
function repo() {
  const dir = join(tmp, `shop-${++n}`);
  for (const [f, t] of [['app.js', APP], ['lib/price.js', 'export const price = 1000;\n'], ['legacy.js', '// 옛 코드\n'], ['cart.js', '// 장바구니\n'], ['.gitignore', 'build/\n.env\n']]) write(dir, f, t);
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', '처음');
  return dir;
}
const chat = (shop = repo()) => ({ shop, wt: makeWorktree(shop, roomId()) });
// main에 커밋을 하나 더한다. 원래 폴더의 다른 커밋 안 한 변경은 담지 않는다. 내용이 null이면 지운다
function advance(shop, files, msg = 'main 작업') {
  for (const [f, t] of Object.entries(files)) {
    if (t === null) git(shop, 'rm', '-q', '-f', f);
    else { write(shop, f, t); git(shop, 'add', '-f', '--', f); }
  }
  git(shop, 'commit', '-q', '-m', msg);
  return head(shop);
}
const commit = (dir, files, msg = 'AI 커밋') => { for (const [f, t] of Object.entries(files)) { write(dir, f, t); git(dir, 'add', '--', f); } git(dir, 'commit', '-q', '-m', msg); return head(dir); };

function walk(dir, at = '') {
  const out = {};
  for (const name of readdirSync(join(dir, at))) {
    if (name === '.git') continue;
    const p = at ? `${at}/${name}` : name, s = lstatSync(join(dir, p));
    if (s.isDirectory()) Object.assign(out, walk(dir, p));
    else out[p] = s.isSymbolicLink() ? `-> ${readlinkSync(join(dir, p))}` : read(dir, p);
  }
  return out;
}
const gitPath = (dir, p) => { const g = git(dir, 'rev-parse', '--git-path', p); return g.startsWith('/') ? g : join(dir, g); };
const OP_FILES = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'BISECT_LOG'];
// 작업 폴더의 파일 내용, 인덱스, HEAD, 브랜치, 진행 중인 작업
const frozen = dir => ({
  head: head(dir), branch: branch(dir), index: git(dir, 'ls-files', '--stage'), status: git(dir, 'status', '--porcelain', '-uall', '--ignored'),
  files: walk(dir), ops: OP_FILES.filter(f => existsSync(gitPath(dir, f))),
});
// 원래 폴더: 파일, 보는 곳, 채팅 브랜치를 뺀 브랜치, stash
const origin = (shop, work) => ({
  head: head(shop), branch: branch(shop), index: git(shop, 'ls-files', '--stage'), files: walk(shop), stash: git(shop, 'stash', 'list'),
  refs: git(shop, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/stash').split('\n').filter(l => !work.some(b => l.startsWith(`refs/heads/${b} `))),
});
// 커밋 안 한 변경과 스테이지 상태
const dirt = dir => ({ status: git(dir, 'status', '--porcelain', '-uall'), staged: git(dir, 'diff', '--cached'), unstaged: git(dir, 'diff') });

function pull(shop, wt) {
  const work = [wt.branch, branch(wt.path)], before = origin(shop, work);
  const r = pullBase(wt);
  assert.deepEqual(origin(shop, work), before, '원래 폴더는 그대로다');
  return r;
}
function got(shop, wt, count) {
  const from = head(wt.path), on = branch(wt.path), r = pull(shop, wt);
  assert.ok(r?.next, `받아 와야 한다: ${JSON.stringify(r)}`);
  assert.deepEqual([r.into, r.n, r.from, r.to], ['main', count, from, head(shop)]);
  assert.deepEqual([r.next.path, r.next.repo, r.next.branch], [wt.path, wt.repo, wt.branch]);
  assert.equal(branch(wt.path), on, '보던 브랜치 그대로');
  git(wt.path, 'merge-base', '--is-ancestor', r.to, 'HEAD');
  return r;
}
function stuck(shop, wt, count, files) {
  const before = frozen(wt.path), r = pull(shop, wt);
  assert.ok(r && !r.next, `받지 않고 알려야 한다: ${JSON.stringify(r)}`);
  assert.deepEqual(frozen(wt.path), before, '작업 폴더는 부르기 전과 같다');
  assert.deepEqual([r.into, r.n, r.tip, [...r.files].sort()], ['main', count, head(shop), [...files].sort()]);
  return r;
}
function nothing(shop, wt) {
  const before = frozen(wt.path);
  assert.equal(pull(shop, wt), null);
  assert.deepEqual(frozen(wt.path), before, '아무것도 바꾸지 않는다');
}

// ---------- 받는다 (요구사항 1) ----------

// [L1·EP] 요구 1: 커밋이 없는 채팅은 앞으로 옮기기만 한다
test('받기: 채팅에 커밋이 없으면 머지 커밋 없이 main의 커밋으로 옮긴다', () => {
  const { shop, wt } = chat();
  advance(shop, { 'coupon.js': '10\n' }); advance(shop, { 'app.js': lines([1, 'const tax = 2;']) }); advance(shop, { 'legacy.js': null });
  const r = got(shop, wt, 3);
  assert.equal(head(wt.path), r.to);
  assert.equal(read(wt.path, 'coupon.js'), '10\n');
  assert.ok(!existsSync(join(wt.path, 'legacy.js')));
  assert.equal(git(wt.path, 'status', '--porcelain'), '');
  assert.deepEqual([changes(r.next), commitsOf(r.next)], [[], 0]);
});

// [L1·EP] [Inv] 요구 1: 채팅에 커밋이 있으면 머지 커밋
test('받기: 채팅에 커밋이 있으면 머지 커밋이 생기고 두 쪽 내용이 다 있다', () => {
  const { shop, wt } = chat();
  const mine = commit(wt.path, { 'ai.js': 'AI\n' });
  advance(shop, { 'coupon.js': '10\n' }); advance(shop, { 'cart.js': '// 새 장바구니\n' });
  const r = got(shop, wt, 2);
  assert.deepEqual(git(wt.path, 'log', '-1', '--format=%P').split(' '), [mine, r.to]);
  assert.deepEqual([read(wt.path, 'ai.js'), read(wt.path, 'coupon.js')], ['AI\n', '10\n']);
});

// 커밋 안 한 변경의 모든 모양. 받는 파일(coupon.js, lib/price.js)과는 겹치지 않는다
const DIRTY = {
  '고친 파일': d => write(d, 'app.js', lines([2, 'const fee = 0;'])),
  '새 파일': d => write(d, 'docs/plan.md', '# 계획\n'),
  '지운 파일': d => rmSync(join(d, 'legacy.js')),
  '스테이지한 고침': d => { write(d, 'cart.js', '// 스테이지\n'); git(d, 'add', 'cart.js'); },
  '스테이지한 새 파일': d => { write(d, 'new.js', '1\n'); git(d, 'add', 'new.js'); },
  '스테이지한 삭제': d => git(d, 'rm', '-q', 'legacy.js'),
  '스테이지한 이름 바꿈': d => git(d, 'mv', 'cart.js', 'basket.js'),
  '부분 스테이지': d => { write(d, 'app.js', lines([1, 'staged'])); git(d, 'add', 'app.js'); write(d, 'app.js', lines([1, 'staged'], [12, 'unstaged'])); },
  '스테이지한 뒤 지운 새 파일': d => { write(d, 'gone.js', '1\n'); git(d, 'add', 'gone.js'); rmSync(join(d, 'gone.js')); },
  '내용 없이 올려 둔 새 파일(intent-to-add)': d => { write(d, 'later.js', '1\n'); git(d, 'add', '-N', 'later.js'); },
  'git이 무시하는 파일': d => write(d, 'build/out.js', 'out\n'),
};
// [L1·DT] [Inv] 요구 1: 커밋 안 한 변경과 스테이지 상태는 그대로. 채팅 커밋 유무 × 변경 모양
for (const committed of [false, true]) for (const [name, make] of Object.entries(DIRTY)) {
  test(`받기: ${name}은 그대로 남는다 (채팅 커밋 ${committed ? '있음' : '없음'})`, () => {
    const { shop, wt } = chat();
    if (committed) commit(wt.path, { 'ai.js': 'AI\n' });
    make(wt.path);
    const before = dirt(wt.path), files = walk(wt.path);
    advance(shop, { 'coupon.js': '10\n' }); advance(shop, { 'lib/price.js': 'export const price = 2000;\n' });
    got(shop, wt, 2);
    assert.deepEqual(dirt(wt.path), before);
    assert.deepEqual(walk(wt.path), { ...files, 'coupon.js': '10\n', 'lib/price.js': 'export const price = 2000;\n' });
    assert.equal(git(wt.path, 'stash', 'list'), '');
  });
}

// [L2·EP] 요구 1: 사용자의 git 설정이 머지 모양을 바꾸지 않는다
for (const [key, value, committed] of [['merge.ff', 'false', false], ['merge.ff', 'only', true]]) {
  test(`받기: 저장소 설정 ${key}=${value}여도 채팅 커밋 ${committed ? '있으면 머지한다' : '없으면 옮기기만 한다'}`, () => {
    const { shop, wt } = chat();
    git(shop, 'config', key, value);
    if (committed) commit(wt.path, { 'ai.js': 'AI\n' });
    advance(shop, { 'coupon.js': '10\n' });
    const r = got(shop, wt, 1);
    assert.equal(git(wt.path, 'log', '-1', '--format=%P').split(' ').length, committed ? 2 : 1);
    if (!committed) assert.equal(head(wt.path), r.to);
  });
}

// [L1·EP] [Assumption] 원래 저장소의 하위 폴더에서 시작한 채팅도 같다
test('받기: 하위 폴더에서 시작한 채팅도 저장소 전체를 받는다', () => {
  const shop = repo(), wt = makeWorktree(join(shop, 'lib'), roomId());
  advance(shop, { 'coupon.js': '10\n' });
  const r = got(shop, wt, 1);
  assert.equal(r.next.sub, wt.sub);
  assert.equal(read(wt.path, 'coupon.js'), '10\n');
});

// ---------- 받을 수 없다 (요구사항 2) ----------

// [L2·DT] 요구 2: 겹치는 방식마다 하나씩. [채팅 쪽 상태, main의 커밋, 겹친 파일]
const OVERLAP = {
  '둘 다 커밋한 같은 줄 (충돌)': [d => commit(d, { 'app.js': lines([1, 'AI']) }), { 'app.js': lines([1, 'main']) }, ['app.js']],
  '둘 다 같은 이름의 새 파일을 커밋 (충돌)': [d => commit(d, { 'coupon.js': 'AI\n' }), { 'coupon.js': 'main\n' }, ['coupon.js']],
  '채팅이 고쳐 커밋한 파일을 main이 지움 (충돌)': [d => commit(d, { 'legacy.js': 'AI\n' }), { 'legacy.js': null }, ['legacy.js']],
  '안 올린 고침': [d => write(d, 'app.js', lines([1, 'AI'])), { 'app.js': lines([12, 'main']) }, ['app.js']],
  '스테이지한 고침': [d => { write(d, 'app.js', lines([1, 'AI'])); git(d, 'add', 'app.js'); }, { 'app.js': lines([12, 'main']) }, ['app.js']],
  '부분 스테이지': [d => { write(d, 'app.js', lines([1, 'a'])); git(d, 'add', 'app.js'); write(d, 'app.js', lines([1, 'b'])); }, { 'app.js': lines([12, 'main']) }, ['app.js']],
  '새 파일': [d => write(d, 'coupon.js', 'AI\n'), { 'coupon.js': 'main\n' }, ['coupon.js']],
  '지운 파일': [d => rmSync(join(d, 'legacy.js')), { 'legacy.js': '// main\n' }, ['legacy.js']],
  '스테이지한 삭제': [d => git(d, 'rm', '-q', 'legacy.js'), { 'legacy.js': '// main\n' }, ['legacy.js']],
  'main이 지운 파일을 고쳐 둠': [d => write(d, 'legacy.js', 'AI\n'), { 'legacy.js': null }, ['legacy.js']],
  '한글·공백 이름의 새 파일': [d => write(d, '문서/회의 메모.txt', 'AI\n'), { '문서/회의 메모.txt': 'main\n' }, ['문서/회의 메모.txt']],
  '무시하는 .env': [d => write(d, '.env', 'KEY=mine\n'), { '.env': 'KEY=main\n' }, ['.env']],
  '무시하는 폴더 안의 파일': [d => write(d, 'build/out.js', 'mine\n'), { 'build/out.js': 'main\n' }, ['build/out.js']],
};
for (const committed of [false, true]) for (const [name, [make, main, files]] of Object.entries(OVERLAP)) {
  test(`못 받음: ${name} — 작업 폴더를 그대로 두고 겹친 파일을 알린다 (앞선 채팅 커밋 ${committed ? '있음' : '없음'})`, () => {
    const { shop, wt } = chat();
    if (committed) commit(wt.path, { 'ai.js': 'AI\n' });
    make(wt.path);
    write(wt.path, 'unrelated.md', '상관없는 새 파일\n'); write(wt.path, 'cart.js', '// 상관없는 스테이지\n'); git(wt.path, 'add', 'cart.js');
    advance(shop, { 'lib/price.js': 'export const price = 2000;\n' }); advance(shop, main);
    stuck(shop, wt, 2, files);
  });
}

// [L2·EP] 요구 2: 겹친 파일이 여럿이면 다 알리고, 안 겹친 것은 넣지 않는다
test('못 받음: 겹친 파일이 여럿이면 모두 알리고 안 겹친 파일은 빼며, 되풀이해 불러도 같다', () => {
  const { shop, wt } = chat();
  write(wt.path, 'app.js', 'AI\n'); write(wt.path, 'coupon.js', 'AI\n'); write(wt.path, 'mine.js', 'AI\n');
  advance(shop, { 'app.js': 'main\n', 'coupon.js': 'main\n', 'cart.js': 'main\n' });
  stuck(shop, wt, 1, ['app.js', 'coupon.js']);
  stuck(shop, wt, 1, ['app.js', 'coupon.js']);
});

// [L2·EP] 요구 2: 무시하는 파일과 폴더가 main의 새 경로와 엇갈려도 덮어쓰지 않는다
for (const [name, mine, main] of [['무시하는 .env 자리에 main은 폴더를 만듦', '.env', '.env/prod'], ['무시하는 폴더 자리에 main은 파일을 만듦', 'build/keep.bin', 'build']]) {
  test(`못 받음: ${name} — 내 파일이 남는다`, () => {
    const { shop, wt } = chat();
    write(wt.path, mine, '내 것\n');
    advance(shop, { [main]: 'main\n' });
    const before = frozen(wt.path), r = pull(shop, wt);
    assert.ok(r && !r.next, `받지 않고 알려야 한다: ${JSON.stringify(r)}`);
    assert.deepEqual(frozen(wt.path), before);
  });
}

// [L2·EP] 요구 2 + [Inv]: git이 알아서 stash하게 설정돼 있어도 건드리지 않는다
test('못 받음: merge.autoStash가 켜져 있어도 커밋 안 한 변경을 치웠다 되돌리지 않고 그대로 둔다', () => {
  const { shop, wt } = chat();
  git(shop, 'config', 'merge.autoStash', 'true');
  write(wt.path, 'app.js', lines([1, 'AI']));
  advance(shop, { 'app.js': lines([1, 'main']) });
  stuck(shop, wt, 1, ['app.js']);
});

// [L2·EP] 반환 why: git이 거절하면 아무것도 남기지 않고 그 까닭을 준다
test('못 받음: 훅이 머지 커밋을 거절하면 도중에 멈춘 머지 없이 되돌리고 까닭을 준다', () => {
  const { shop, wt } = chat();
  commit(wt.path, { 'ai.js': 'AI\n' }); write(wt.path, 'memo.txt', '메모\n');
  advance(shop, { 'coupon.js': '10\n' });
  for (const h of ['pre-merge-commit', 'commit-msg']) { write(shop, `.git/hooks/${h}`, '#!/bin/sh\necho "지어낸 훅이 거절" >&2\nexit 1\n'); chmodSync(join(shop, '.git/hooks', h), 0o755); }
  const before = frozen(wt.path), r = pull(shop, wt);
  if (r?.next) return assert.equal(read(wt.path, 'coupon.js'), '10\n'); // [Assumption] 훅을 건너뛰고 받는 것은 요구사항이 막지 않는다
  assert.ok(r, '까닭을 알려야 한다');
  assert.deepEqual(frozen(wt.path), before);
  assert.match(r.why ?? '', /거절/);
});

// [L2·EP] git을 못 쓰는 상태(인덱스 잠금)에서는 받았다고 하지 않는다
test('못 받음: 인덱스가 잠겨 있으면 아무것도 바꾸지 않는다', () => {
  const { shop, wt } = chat();
  advance(shop, { 'coupon.js': '10\n' });
  const lock = gitPath(wt.path, 'index.lock'); writeFileSync(lock, '');
  const at = head(wt.path), files = walk(wt.path), r = pullBase(wt);
  assert.ok(!r?.next); assert.deepEqual([head(wt.path), walk(wt.path)], [at, files]);
  rmSync(lock);
});

// ---------- null (요구사항 3) ----------

// [L2·BV] 받을 커밋 0개
test('null: 받을 커밋이 없으면 null이다 (막 만든 채팅, 채팅만 앞선 경우, 방금 받은 뒤)', () => {
  const { shop, wt } = chat();
  nothing(shop, wt);
  commit(wt.path, { 'ai.js': 'AI\n' }); write(wt.path, 'memo.txt', '메모\n');
  nothing(shop, wt);
  advance(shop, { 'coupon.js': '10\n' });
  const r = got(shop, wt, 1);
  nothing(shop, r.next);
});

// [L2·EP] 요구 3: AI가 직접 main을 받아 둔 경우
test('null: AI가 이미 main을 머지해 두었으면 null이다', () => {
  const { shop, wt } = chat();
  commit(wt.path, { 'ai.js': 'AI\n' }); advance(shop, { 'coupon.js': '10\n' });
  git(wt.path, 'merge', '-q', '--no-edit', 'main');
  nothing(shop, wt);
});

// [L3·Neg] 요구 3: 원래 폴더가 기본 브랜치를 보고 있지 않다
for (const [name, move] of [
  ['다른 브랜치를 보고 있으면', shop => { git(shop, 'switch', '-q', '-c', 'feat/event'); advance(shop, { 'event.js': '1\n' }); }],
  ['브랜치 없이 커밋을 보고 있으면', shop => git(shop, 'switch', '-q', '--detach', 'main')],
]) test(`null: 원래 폴더가 ${name} main에 새 커밋이 있어도 null이다`, () => {
  const { shop, wt } = chat();
  advance(shop, { 'coupon.js': '10\n' });
  move(shop);
  nothing(shop, wt);
});

// [L3·Neg] 요구 3: 작업 폴더가 브랜치 없이 커밋을 봄 / 끝나지 않은 작업. 충돌을 안 푼 것과 다 풀고 커밋만 안 한 것
function clash(d) { git(d, 'switch', '-q', '-c', 'side'); commit(d, { 'app.js': lines([1, 'side']) }); git(d, 'switch', '-q', '-'); commit(d, { 'app.js': lines([1, 'ours']) }); }
const solve = d => { write(d, 'app.js', lines([1, 'ours'])); git(d, 'add', 'app.js'); };
const BUSY = {
  '브랜치 없이 커밋을 보면': d => git(d, 'switch', '-q', '--detach'),
  '머지 충돌 중이면': d => { clash(d); assert.throws(() => git(d, 'merge', 'side')); },
  '머지를 풀고 커밋 전이면': d => { clash(d); assert.throws(() => git(d, 'merge', 'side')); solve(d); },
  '충돌 없는 머지를 커밋 전에 멈췄으면': d => { git(d, 'switch', '-q', '-c', 'side'); commit(d, { 'side.js': '1\n' }); git(d, 'switch', '-q', '-'); git(d, 'merge', '-q', '--no-ff', '--no-commit', 'side'); },
  '리베이스 중이면': d => { clash(d); assert.throws(() => git(d, 'rebase', 'side')); },
  '체리픽 중이면': d => { clash(d); assert.throws(() => git(d, 'cherry-pick', 'side')); },
  '체리픽을 풀고 커밋 전이면': d => { clash(d); assert.throws(() => git(d, 'cherry-pick', 'side')); solve(d); },
  '리버트 중이면': d => { commit(d, { 'app.js': lines([1, 'a']) }); commit(d, { 'app.js': lines([1, 'b']) }); assert.throws(() => git(d, 'revert', '--no-edit', 'HEAD~1')); },
  '바이섹트 중이면': d => { commit(d, { 'a.js': '1\n' }); commit(d, { 'a.js': '2\n' }); git(d, 'bisect', 'start', 'HEAD', 'HEAD~2'); },
};
for (const [name, make] of Object.entries(BUSY)) {
  test(`null: 작업 폴더가 ${name} 받지 않는다`, () => {
    const { shop, wt } = chat();
    make(wt.path);
    advance(shop, { 'coupon.js': '10\n' });
    nothing(shop, wt);
  });
}

// [L2·EP] [Assumption] 작업 폴더가 사라진 방
test('null: 작업 폴더가 없으면 오류 없이 null이다', () => {
  const { shop, wt } = chat();
  advance(shop, { 'coupon.js': '10\n' });
  rmSync(wt.path, { recursive: true });
  const before = origin(shop, [wt.branch]);
  assert.equal(pullBase(wt), null);
  assert.deepEqual(origin(shop, [wt.branch]), before);
  assert.ok(!existsSync(wt.path));
});

// ---------- 받은 뒤의 셈 (요구사항 4) ----------

// 시작할 때 원래 폴더에 커밋 안 한 변경(고침·새 파일·삭제)이 있는 채팅
function carriedChat() {
  const shop = repo();
  write(shop, 'app.js', lines([2, '사용자가 고치던 것'])); write(shop, 'memo.txt', '메모\n'); rmSync(join(shop, 'legacy.js'));
  return chat(shop);
}
const mainMoves = (shop, i) => { advance(shop, { [`main${i}.js`]: `${i}\n` }); advance(shop, { 'lib/price.js': `export const price = ${i};\n` }); };

// [L3·Neg] 요구 4: 가져온 변경과 main의 것은 AI가 한 것이 아니다
test('셈: AI가 한 것이 없으면 받은 뒤에도 바뀐 파일·커밋이 0이고, 합칠 것이 없으며 원래 폴더 변경이 남는다', () => {
  const { shop, wt } = carriedChat();
  mainMoves(shop, 1);
  const dirty = dirt(wt.path), r = got(shop, wt, 2);
  assert.deepEqual(dirt(wt.path), dirty);
  assert.deepEqual([changes(r.next), commitsOf(r.next)], [[], 0]);
  const before = origin(shop, [wt.branch]);
  mergeWorktree(r.next, 'chore: 없음');
  assert.deepEqual(origin(shop, [wt.branch]), before);
});

// AI가 할 수 있는 일들 [이름, 하는 일, 바뀐 파일, AI 커밋 수]
const WORK = [
  ['커밋 안 한 새 파일', d => write(d, 'ai.js', 'AI\n'), [['A', 'ai.js']], 0],
  ['커밋 안 한 고침·삭제', d => { write(d, 'cart.js', 'AI\n'); rmSync(join(d, '.gitignore')); }, [['D', '.gitignore'], ['M', 'cart.js']], 0],
  ['커밋한 새 파일', d => commit(d, { 'ai.js': 'AI\n' }), [['A', 'ai.js']], 1],
  ['가져온 새 파일을 다시 고침', d => write(d, 'memo.txt', 'AI가 고친 메모\n'), [['M', 'memo.txt']], 0],
  ['가져온 고침을 되돌림', d => write(d, 'app.js', APP), [['M', 'app.js']], 0],
  ['가져온 삭제를 되살림', d => write(d, 'legacy.js', '// 옛 코드\n'), [['A', 'legacy.js']], 0],
  ['커밋과 커밋 안 한 것 섞기', d => { commit(d, { 'ai.js': 'AI\n' }); write(d, 'ai.js', 'AI 2\n'); write(d, 'todo.md', '할 일\n'); }, [['A', 'ai.js'], ['A', 'todo.md']], 1],
];
// [Pair] [Inv] 요구 4: AI가 한 것은 빠지지 않고 더해지지도 않는다. 받기 전후가 같다
for (const [name, act, expected, commits] of WORK) {
  test(`셈: ${name} — 두 번 받아도 AI가 한 것만 세고, 합치면 원래 폴더의 변경을 잃지 않는다`, () => {
    const { shop, wt } = carriedChat();
    act(wt.path);
    const want = expected.map(([status, file]) => ({ status, file }));
    assert.deepEqual(byFile(changes(wt)), want, '받기 전 (시험의 전제)');
    let now = wt;
    for (const i of [1, 2]) {
      mainMoves(shop, i);
      now = got(shop, now, 2).next;
      assert.deepEqual(byFile(changes(now)), want);
      const c = commitsOf(now);
      // [Assumption] 받으며 생긴 머지 커밋을 세는지는 정해지지 않았다. main의 커밋(한 번에 2개)은 세면 안 된다
      assert.ok(commits ? c >= commits && c <= commits + i : c === 0, `AI 커밋 ${commits}개인데 ${c}개로 셈`);
    }
    const files = walk(wt.path), user = walk(shop);
    assert.equal(mergeWorktree(now, 'chore: ai').into, 'main');
    // 가져온 변경을 AI가 커밋 없이 되돌린 것은 합칠 커밋이 없어 원래 폴더에 사용자의 것이 남는다 (받기와 상관없는 mergeWorktree의 동작)
    const undone = { '가져온 고침을 되돌림': 'app.js', '가져온 삭제를 되살림': 'legacy.js' }[name];
    if (undone) { assert.equal(walk(shop)[undone], user[undone], '원래 폴더의 커밋 안 한 변경은 남는다'); delete files[undone]; }
    const merged = walk(shop); if (undone) delete merged[undone];
    assert.deepEqual(merged, files);
    assert.equal(git(shop, 'stash', 'list'), '');
  });
}

// [Inv] 요구 4: 원래 폴더에서 합치기 전에 새로 생긴 커밋 안 한 변경
test('셈: 받은 뒤 합쳐도 원래 폴더의 상관없는 커밋 안 한 변경은 남는다', () => {
  const { shop, wt } = chat();
  write(wt.path, 'ai.js', 'AI\n');
  advance(shop, { 'coupon.js': '10\n' });
  write(shop, 'cart.js', '// 사용자가 쓰는 중\n'); write(shop, 'draft.md', '초안\n');
  const r = got(shop, wt, 1);
  assert.ok(!existsSync(join(wt.path, 'draft.md')), '원래 폴더의 커밋 안 한 것은 받는 대상이 아니다');
  mergeWorktree(r.next, 'chore: ai');
  assert.deepEqual([read(shop, 'ai.js'), read(shop, 'cart.js'), read(shop, 'draft.md')], ['AI\n', '// 사용자가 쓰는 중\n', '초안\n']);
});

// [Inv] 요구 4: AI와 main이 같은 파일의 다른 줄
test('셈: AI와 main이 같은 파일의 다른 줄을 커밋했으면 그 파일은 AI가 바꾼 것으로 남고 합칠 수 있다', () => {
  const { shop, wt } = chat();
  commit(wt.path, { 'app.js': lines([1, 'AI']) });
  advance(shop, { 'app.js': lines([12, 'main']) });
  const r = got(shop, wt, 1);
  assert.deepEqual(changes(r.next), [{ status: 'M', file: 'app.js' }]);
  mergeWorktree(r.next, 'chore: ai');
  assert.equal(read(shop, 'app.js'), lines([1, 'AI'], [12, 'main']));
});

// [Inv] 요구 4: 가져온 변경을 AI가 커밋했고 main은 같은 파일의 다른 줄을 바꿨다
test('셈: AI가 커밋한 가져온 변경은, main이 같은 파일의 다른 줄을 바꿔 받은 뒤에도 AI가 한 것이 아니다', () => {
  const shop = repo();
  write(shop, 'app.js', lines([1, '사용자']));
  const { wt } = chat(shop);
  git(wt.path, 'commit', '-q', '-am', 'AI가 가져온 것까지 커밋');
  assert.deepEqual(changes(wt), [], '받기 전 (시험의 전제)');
  write(shop, 'app.js', lines([12, 'main'])); git(shop, 'commit', '-q', '-am', 'main'); write(shop, 'app.js', lines([1, '사용자'], [12, 'main']));
  const r = got(shop, wt, 1);
  assert.deepEqual(changes(r.next), []);
});

// [L2·EP] [Assumption] 가져온 변경을 사용자가 main에 커밋한 흔한 경우: 겹쳤다고 알리거나, 받고 AI 것으로 세지 않아야 한다
test('셈: 가져온 변경을 그 뒤 원래 폴더에서 커밋했으면, 받든 못 받든 AI가 한 것으로 세지 않는다', () => {
  const shop = repo();
  write(shop, 'app.js', lines([1, '사용자'])); write(shop, 'memo.txt', '메모\n');
  const { wt } = chat(shop);
  git(shop, 'add', '-A'); git(shop, 'commit', '-q', '-m', '사용자가 커밋');
  const before = frozen(wt.path), r = pull(shop, wt);
  assert.ok(r);
  if (!r.next) assert.deepEqual(frozen(wt.path), before);
  assert.deepEqual([changes(r.next ?? wt), commitsOf(r.next ?? wt)], [[], 0]);
});

// [Seq] 요구 4: 합치기 → main 전진 → 받기 → 합치기
test('셈: 합친 뒤의 next로도 받고, 받은 next로 또 합치기를 세 번 되풀이한다', () => {
  let { shop, wt } = chat();
  for (const i of [1, 2, 3]) {
    write(wt.path, `ai${i}.js`, `${i}\n`);
    advance(shop, { [`main${i}.js`]: `${i}\n` });
    wt = got(shop, wt, 1).next;
    assert.deepEqual([changes(wt), commitsOf(wt)], [[{ status: 'A', file: `ai${i}.js` }], 0]);
    wt = mergeWorktree(wt, `chore: ai${i}`).next;
    advance(shop, { [`after${i}.js`]: `${i}\n` });
    wt = got(shop, wt, 1).next;
    assert.deepEqual([changes(wt), commitsOf(wt)], [[], 0]);
  }
  for (const f of ['ai1.js', 'ai3.js', 'main2.js', 'after3.js']) assert.ok(existsSync(join(wt.path, f)), f);
});

// [Seq] 요구 2 → 4: 못 받았던 것을 풀면 받는다
test('셈: 못 받은 뒤 겹치던 변경을 치우면 받고, AI가 한 것만 남는다', () => {
  const { shop, wt } = chat();
  write(wt.path, 'app.js', 'AI\n'); write(wt.path, 'ai.js', 'AI\n');
  advance(shop, { 'app.js': 'main\n' });
  stuck(shop, wt, 1, ['app.js']);
  git(wt.path, 'checkout', '-q', '--', 'app.js');
  const r = got(shop, wt, 1);
  assert.deepEqual(changes(r.next), [{ status: 'A', file: 'ai.js' }]);
});

// [Inv] 요구 4: 다른 앱의 워크트리에서 옮겨 온 채팅
test('셈: 옮겨 온 채팅도 받은 뒤 바뀐 파일이 받기 전과 같고 합칠 수 있다', () => {
  const shop = repo(), other = join(tmp, `other-${++n}`);
  git(shop, 'worktree', 'add', '-q', '-b', 'feat/other', other);
  commit(other, { 'done.js': '커밋한 것\n' }); write(other, 'doing.js', '하던 것\n');
  const wt = makeWorktree(other, roomId(), { move: true });
  const want = byFile(changes(wt));
  advance(shop, { 'coupon.js': '10\n' });
  const r = got(shop, wt, 1);
  const listed = byFile(changes(r.next));
  mergeWorktree(r.next, 'chore: 옮긴 것');
  assert.deepEqual(['done.js', 'doing.js', 'coupon.js'].map(f => read(shop, f)), ['커밋한 것\n', '하던 것\n', '10\n']);
  assert.deepEqual(listed, want); // [Assumption] 받기 전에 세지 않던 것은 받은 뒤에도 세지 않는다
});

// ---------- AI가 만든 브랜치 (요구사항 5) ----------

for (const committed of [false, true]) {
  test(`브랜치: AI가 만든 다른 브랜치(커밋 ${committed ? '있음' : '없음'})에 받고, 처음 브랜치는 그대로다`, () => {
    const { shop, wt } = chat();
    git(wt.path, 'switch', '-q', '-c', 'feat/ai-coupon');
    if (committed) commit(wt.path, { 'ai.js': 'AI\n' }); else write(wt.path, 'ai.js', 'AI\n');
    const first = git(shop, 'rev-parse', wt.branch);
    advance(shop, { 'coupon.js': '10\n' });
    const want = byFile(changes(wt)), r = got(shop, wt, 1);
    assert.equal(branch(wt.path), 'feat/ai-coupon');
    assert.equal(git(shop, 'rev-parse', wt.branch), first);
    assert.equal(read(wt.path, 'coupon.js'), '10\n');
    assert.deepEqual(byFile(changes(r.next)), want);
    mergeWorktree(r.next, 'chore: ai');
    assert.deepEqual([read(shop, 'ai.js'), read(shop, 'coupon.js')], ['AI\n', '10\n']);
  });
}
