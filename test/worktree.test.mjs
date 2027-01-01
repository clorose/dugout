// 작업 방의 워크트리: 만들기, 바뀐 파일·diff, 머지, 버리기 (버려도 되는 임시 저장소).   node --test
// 기대값의 근거: README "작업 모드 (!작업)", ARCHITECTURE "lib/worktree.mjs". 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

// /var → /private/var 같은 링크 때문에 경로 비교가 어긋나지 않게 실제 경로로 잡는다
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-wt-')));
const ROOT = join(tmp, 'rooms');
// 실제 홈·데이터 폴더와 사용자의 git 설정(서명, quotePath, 기본 브랜치 이름)을 쓰지 않는다
Object.assign(process.env, {
  HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: '테스트', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: '테스트', GIT_COMMITTER_EMAIL: 'test@example.com',
});
for (const k of ['AI_DEBATE_ROOT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[k];
for (const d of [process.env.HOME, ROOT]) mkdirSync(d, { recursive: true });
const { repoOf, makeWorktree, workDir, gitDirOf, changes, diffOf, commitsOf, mergeWorktree, discardWorktree, idleWorktrees, fileDiff } = await import('../lib/worktree.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 앞 공백이 상태 표시인 출력(status --porcelain)이 있어서 끝 줄바꿈만 뗀다
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
const write = (dir, f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const byFile = list => [...list].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
const APP = 'const tax = 0.1;\nconst fee = 500;\nconst ship = 3000;\n';
let n = 0;
const roomId = () => `room-${++n}`;
// 커밋 하나가 있는 쇼핑몰 저장소: app.js, lib/price.js, legacy.js, 그리고 build/는 git이 무시한다
function repo() {
  const dir = join(tmp, `shop-${++n}`);
  for (const [f, t] of [['app.js', APP], ['lib/price.js', 'export const price = 1000;\n'], ['legacy.js', '// 옛 코드\n'], ['.gitignore', 'build/\n']]) write(dir, f, t);
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', '처음');
  return dir;
}
const head = dir => git(dir, 'rev-parse', 'HEAD');
// 이 저장소에서 lycao가 만든 브랜치 (시험이 직접 만드는 것은 main과 feat/…뿐이다)
const taskBranches = dir => git(dir, 'branch', '--format=%(refname:short)').split('\n').filter(b => /^[a-z]+-[a-z]+$/.test(b)).join('\n');
// 원래 폴더가 한 글자도 안 바뀌었는지 볼 때 쓴다: 커밋, 커밋 안 된 변경, stash
const snapshot = dir => ({ head: head(dir), status: git(dir, 'status', '--porcelain', '-uall'), stash: git(dir, 'stash', 'list') });
// 합친 결과에서 이어 쓸 워크트리(next)를 뺀 것. next는 '머지 뒤에도 이어 쓴다' 시험들이 본다
const summary = ({ next, ...r }) => r;
// 합친 직후의 작업 폴더: 남아 있고, 바뀐 것이 없고, 원래 폴더의 최신 커밋을 본다
function kept(shop, wt, r) {
  assert.ok(existsSync(wt.path), '작업 폴더가 남는다');
  assert.equal(r.next?.path, wt.path);
  assert.deepEqual([changes(r.next), commitsOf(r.next)], [[], 0]);
  assert.equal(head(wt.path), head(shop));
  assert.equal(git(wt.path, 'status', '--porcelain', '-uall'), '');
}

// ---------- repoOf · workDir · gitDirOf ----------

// [L1·EP] README: 작업 폴더가 git 저장소면 워크트리를 만든다. 하위 폴더에서 시작해도 저장소는 같다
test('repoOf: 저장소의 하위 폴더에서 불러도 최상위 폴더를 준다', () => {
  const shop = repo();
  assert.equal(repoOf(shop), shop);
  assert.equal(repoOf(join(shop, 'lib')), shop);
});

// [L2·EP] README: git 저장소가 아니면 작업 폴더를 바로 고친다 (= 저장소로 보지 않는다)
for (const [name, make] of [
  ['git 저장소가 아닌 폴더', () => { const d = join(tmp, `plain-${++n}`); mkdirSync(d); return d; }],
  ['없는 폴더', () => join(tmp, `missing-${++n}`)],
  // [Assumption] 커밋이 하나도 없는 저장소는 시작할 커밋이 없어서 저장소로 보지 않는다 (lib/worktree.mjs 주석)
  ['커밋이 하나도 없는 저장소', () => { const d = join(tmp, `empty-${++n}`); mkdirSync(d); git(d, 'init', '-q'); return d; }],
]) test(`repoOf: ${name}는 null`, () => assert.equal(repoOf(make()), null));

// [L1·EP] ARCHITECTURE: 작업 폴더가 저장소의 하위 폴더면 워크트리에서도 같은 하위 폴더에서 일한다
test('workDir: 하위 폴더에서 시작한 작업은 워크트리의 같은 하위 폴더에서 한다', () => {
  const shop = repo(), wt = makeWorktree(join(shop, 'lib'), roomId());
  assert.equal(workDir(wt), join(wt.path, 'lib'));
  assert.ok(existsSync(join(workDir(wt), 'price.js')));
});

// [L2·BV] 하위 폴더가 아니면 워크트리 최상위. sub가 없는 예전 방도 같다 [Assumption]
test('workDir: 저장소 최상위에서 시작했으면 워크트리 최상위다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  assert.equal(workDir(wt), wt.path);
  assert.equal(workDir({ path: wt.path }), wt.path);
});

// [L1·EP] README: 격리된 AI는 워크트리와 저장소의 .git만 연다 → 열어 줄 .git의 절대 경로
test('gitDirOf: 원래 저장소의 .git 절대 경로를 준다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  assert.equal(gitDirOf(wt), join(shop, '.git'));
});

// ---------- 만들기 ----------

// [L1·EP] 작업마다 새 브랜치의 워크트리(<ROOT>/worktrees/)를 만들어 거기서 고친다
test('만들기: <ROOT>/worktrees/<프로젝트>/<브랜치>에 두 단어 이름의 새 브랜치로, 원래 폴더가 보던 커밋에서 연다', () => {
  const shop = repo(), id = roomId(), wt = makeWorktree(shop, id);
  assert.equal(wt.path, join(ROOT, 'worktrees', basename(shop), wt.branch));
  assert.match(wt.branch, /^[a-z]+-[a-z]+$/);
  assert.equal(wt.repo, shop);
  assert.equal(wt.base, head(shop));
  assert.equal(git(wt.path, 'branch', '--show-current'), wt.branch);
  assert.equal(head(wt.path), head(shop));
  assert.equal(read(wt.path, 'app.js'), APP);
  assert.equal(taskBranches(shop), wt.branch);
});

// [L1·EP] README: 원래 폴더의 커밋 안 된 변경(새 파일 포함)도 가져가서 시작한다
test('만들기: 커밋 안 된 수정·삭제·이름 바꿈·새 파일을 가져가서 시작한다', () => {
  const shop = repo();
  write(shop, 'app.js', APP + 'const coupon = 0.05;\n');       // 고침
  rmSync(join(shop, 'legacy.js'));                             // 지움
  git(shop, 'mv', 'lib/price.js', 'lib/cost.js');              // 이름 바꿈 (스테이지됨)
  write(shop, 'docs/plan.md', '# 할인 계획\n');                 // 새 파일 (하위 폴더)
  const wt = makeWorktree(shop, roomId());
  assert.equal(read(wt.path, 'app.js'), APP + 'const coupon = 0.05;\n');
  assert.ok(!existsSync(join(wt.path, 'legacy.js')), '지운 파일은 워크트리에도 없다');
  assert.ok(!existsSync(join(wt.path, 'lib/price.js')) && read(wt.path, 'lib/cost.js') === 'export const price = 1000;\n');
  assert.equal(read(wt.path, 'docs/plan.md'), '# 할인 계획\n');
});

// [Inv] README: 원래 폴더는 !머지 전까지 그대로다
test('만들기: 커밋 안 된 변경을 가져가도 원래 폴더는 그대로다', () => {
  const shop = repo();
  write(shop, 'app.js', APP + 'const coupon = 0.05;\n'); write(shop, 'memo.txt', '메모\n');
  const before = snapshot(shop);
  makeWorktree(shop, roomId());
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'memo.txt'), '메모\n');
});

// [L3·Neg] lib/worktree.mjs: AI가 바꾼 것 = 시작 상태 이후. 가져온 변경을 AI가 한 일로 알리면 안 된다
test('만들기: 가져온 변경은 AI가 바꾼 것으로 세지 않는다', () => {
  const shop = repo();
  write(shop, 'app.js', APP + 'const coupon = 0.05;\n'); write(shop, 'memo.txt', '메모\n'); rmSync(join(shop, 'legacy.js'));
  const wt = makeWorktree(shop, roomId());
  assert.deepEqual(changes(wt), []);
  assert.equal(diffOf(wt), '');
  assert.equal(commitsOf(wt), 0);
});

// 폴더 링크·끊어진 링크·다른 저장소가 있으면 방이 만들어지지 않던 버그
test('만들기: 커밋 안 된 링크(폴더, 파일, 끊어진 것)는 적힌 그대로 가져가고, 저장소 안의 다른 저장소는 두고 간다', () => {
  const shop = repo(), deps = join(tmp, `deps-${++n}`); mkdirSync(deps);
  const links = { node_modules: deps, inside: 'lib', file: 'app.js', dead: 'nowhere' };
  for (const [name, to] of Object.entries(links)) symlinkSync(to, join(shop, name));
  write(shop, 'nested/n.txt', 'n\n'); git(join(shop, 'nested'), 'init', '-q');
  const wt = makeWorktree(shop, roomId());
  for (const [name, to] of Object.entries(links)) assert.equal(readlinkSync(join(wt.path, name)), to);
  assert.equal(existsSync(join(wt.path, 'nested')), false);
  assert.deepEqual(Object.keys(wt.carried).sort(), Object.keys(links).sort());
  assert.deepEqual(changes(wt), []);
  write(wt.path, 'file', '// AI\n'); assert.equal(read(shop, 'app.js'), APP, '링크로 고쳐도 원래 폴더의 파일은 그대로다');
});

// 가져간 링크가 원래 폴더에 그대로면 합치고, 다른 곳을 가리키게 바뀌었으면 합치지 않는다
test('머지: 가져간 폴더 링크가 그대로면 합치고, 원래 폴더에서 바꿨으면 알린다', () => {
  const shop = repo(), a = join(tmp, `a-${++n}`), b = join(tmp, `b-${n}`); mkdirSync(a); mkdirSync(b); write(a, 'keep.txt', '그대로\n');
  symlinkSync(a, join(shop, 'deps'));
  const wt = makeWorktree(shop, roomId()); write(wt.path, 'ai.js', 'AI\n');
  rmSync(join(shop, 'deps')); symlinkSync(b, join(shop, 'deps'));
  assert.throws(() => mergeWorktree(wt, 'chore: 링크'), /deps/);
  rmSync(join(shop, 'deps')); symlinkSync(a, join(shop, 'deps'));
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 링크')), { merged: 1, into: 'main' });
  assert.equal(readlinkSync(join(shop, 'deps')), a); assert.equal(read(a, 'keep.txt'), '그대로\n');
});

// [L3·Neg] [Assumption] git이 무시하는 파일(빌드 결과)은 "커밋 안 된 변경"이 아니다
test('만들기: git이 무시하는 파일은 가져가지 않는다', () => {
  const shop = repo();
  write(shop, 'build/out.js', '빌드 결과\n');
  const wt = makeWorktree(shop, roomId());
  assert.ok(!existsSync(join(wt.path, 'build')));
});

// [L2·EP] README: git 저장소가 아니면 작업 폴더를 바로 고친다 → 워크트리를 만들지 않는다
test('만들기: git 저장소가 아니면 null이고 워크트리 폴더를 만들지 않는다', () => {
  const plain = join(tmp, `plain-${++n}`), id = roomId(); mkdirSync(plain);
  assert.equal(makeWorktree(plain, id), null);
  assert.ok(!existsSync(join(ROOT, 'worktrees', basename(plain))));
});

// [L2·EP] [Inv] 폴더 이름은 브랜치 이름이다. 이름이 같은 다른 저장소의 폴더와 부딪히면 새 이름을 뽑고, 먼저 하던 작업은 남는다
test('만들기: 이름이 같은 다른 저장소가 그 폴더를 이미 쓰면 새 이름으로 만들고 먼저 만든 작업은 그대로다', () => {
  const shop = repo(), twin = join(tmp, 'twin', basename(shop)); mkdirSync(dirname(twin), { recursive: true }); execFileSync('git', ['clone', '-q', shop, twin]);
  const wt = makeWorktree(shop, roomId(), { name: 'calm-fox' }); write(wt.path, 'ai.js', 'AI가 하던 일\n');
  const other = makeWorktree(twin, roomId(), { name: 'calm-fox' });
  assert.equal(dirname(other.path), dirname(wt.path)); assert.notEqual(other.path, wt.path); assert.equal(basename(other.path), other.branch);
  assert.equal(read(wt.path, 'ai.js'), 'AI가 하던 일\n'); assert.equal(taskBranches(shop), wt.branch);
});

// [L2·EP] README: 커밋 안 된 변경(새 파일 포함)도 가져간다. 파일 이름이 한글이어도 마찬가지여야 한다
test('만들기: 한글 이름의 새 파일도 가져간다', () => {
  const shop = repo();
  write(shop, '회의 메모.txt', '할인은 5%\n');
  const wt = makeWorktree(shop, roomId());
  assert.equal(read(wt.path, '회의 메모.txt'), '할인은 5%\n');
});

// ---------- 바뀐 파일 · diff · 커밋 수 ----------

// [L1·EP] README: AI가 한 번 답할 때마다 지금까지 바뀐 파일 목록을 알린다 (+ 새 파일, - 지운 파일, ~ 고친 파일)
test('바뀐 파일: AI가 고친 것은 M, 새로 만든 것은 A, 지운 것은 D로 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2')); write(wt.path, 'src/coupon.js', 'export const coupon = 0.05;\n'); rmSync(join(wt.path, 'legacy.js'));
  assert.deepEqual(byFile(changes(wt)), [{ status: 'M', file: 'app.js' }, { status: 'D', file: 'legacy.js' }, { status: 'A', file: 'src/coupon.js' }]);
});

// [L1·EP] [Assumption] 이름을 바꾼 파일은 새 이름 하나로 알린다 (debate.mjs가 → 로 표시한다)
test('바뀐 파일: AI가 이름을 바꾼 파일은 새 이름과 R로 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  git(wt.path, 'mv', 'lib/price.js', 'lib/cost.js');
  assert.deepEqual(changes(wt), [{ status: 'R', file: 'lib/cost.js' }]);
});

// [L1·EP] lib/worktree.mjs: 바뀐 파일 = 커밋한 것 + 아직 커밋 안 한 것 + 새 파일
test('바뀐 파일: AI가 커밋해 버린 변경도 계속 나오고 커밋 수가 는다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2')); git(wt.path, 'commit', '-q', '-am', 'AI 커밋');
  write(wt.path, 'todo.md', '- 남은 일\n');
  assert.deepEqual(byFile(changes(wt)), [{ status: 'M', file: 'app.js' }, { status: 'A', file: 'todo.md' }]);
  assert.equal(commitsOf(wt), 1);
});

// [L2·EP] [Assumption] 머지·버리기로 워크트리가 사라진 방에서 불러도 오류 없이 빈 값이다
test('바뀐 파일·diff·커밋 수: 워크트리 폴더가 없으면 빈 값이다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  discardWorktree(wt);
  assert.deepEqual(changes(wt), []);
  assert.equal(diffOf(wt), '');
  assert.equal(commitsOf(wt), 0);
});

// [L1·EP] [L3·Neg] README: 봇이 바뀐 내용(diff)을 뽑아 AI들에게 넘긴다. lib/worktree.mjs: 새 파일 포함, 가져온 변경은 빼고
test('diff: AI가 고친 줄과 새 파일의 내용이 들어가고, 가져온 변경은 빠진다', () => {
  const shop = repo();
  write(shop, 'memo.txt', '사용자가 쓰던 메모\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2')); write(wt.path, 'coupon.js', 'export const coupon = 0.05;\n');
  const diff = diffOf(wt);
  assert.match(diff, /-const tax = 0\.1;\n\+const tax = 0\.2;/);
  assert.match(diff, /\+export const coupon = 0\.05;/);
  assert.ok(!diff.includes('사용자가 쓰던 메모'));
});

// [L2·BV] ARCHITECTURE: diff는 4만 자쯤 넘으면 앞부분만. 경계: 꼭 맞으면 그대로, 한 자 넘으면 자르고 알린다
test('diff: 길이가 한도와 같으면 그대로, 한 자라도 넘으면 앞부분만 주고 몇 자를 잘랐는지 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'big.txt', Array.from({ length: 600 }, (_, i) => `${i} ${'가격표 '.repeat(20)}\n`).join(''));
  const full = diffOf(wt, Infinity);
  assert.ok(full.length > 40_000, '한도보다 긴 diff로 시험한다');
  assert.equal(diffOf(wt, full.length), full);
  const cut = diffOf(wt, full.length - 1);
  assert.ok(cut.startsWith(full.slice(0, -1) + '\n'));
  assert.match(cut.slice(full.length - 1), koRe('wt.diffCut', { n: '1' }));
  const byDefault = diffOf(wt);
  assert.ok(byDefault.startsWith(full.slice(0, 40_000) + '\n'), '기본 한도는 4만 자');
  assert.match(byDefault.slice(40_000), koRe('wt.diffCut', { head: '', n: full.length - 40_000 }));
});

// [Seq] diff를 뽑으면 새 파일을 인덱스에 올린다. 그 뒤에 목록을 뽑아도 같아야 하고 새 파일이 두 번 나오면 안 된다
test('순서: diff를 먼저 뽑아도 바뀐 파일 목록은 같고 새 파일이 두 번 나오지 않는다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2')); write(wt.path, 'coupon.js', 'export const coupon = 0.05;\n');
  const before = byFile(changes(wt));
  diffOf(wt);
  assert.deepEqual(byFile(changes(wt)), before);
  assert.deepEqual(before, [{ status: 'M', file: 'app.js' }, { status: 'A', file: 'coupon.js' }]);
});

// [L2·EP] README: 바뀐 파일 목록과 함께 알린다. 사용자가 읽는 목록이라 이름이 그대로 보여야 한다
test('바뀐 파일: 한글 이름을 그대로 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, '할인 정책.md', '# 5%\n');
  assert.deepEqual(changes(wt), [{ status: 'A', file: '할인 정책.md' }]);
});

// ---------- 머지 ----------

// [L1·EP] README !머지: 바뀐 파일을 커밋하고 원래 폴더에서 지금 체크아웃된 브랜치에 합친 다. 새 요구 R1: 워크트리와 브랜치는 남긴다
test('머지: 커밋 안 한 변경을 받은 메시지로 커밋해 원래 브랜치에 합치고, 워크트리와 브랜치는 남긴다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2')); write(wt.path, 'coupon.js', 'export const coupon = 0.05;\n');
  const r = mergeWorktree(wt, 'chore: 세금 계산 고치기');
  assert.deepEqual(summary(r), { merged: 1, into: 'main' });
  assert.equal(read(shop, 'app.js'), APP.replace('0.1', '0.2'));
  assert.equal(read(shop, 'coupon.js'), 'export const coupon = 0.05;\n');
  assert.equal(git(shop, 'log', '-1', '--format=%s'), 'chore: 세금 계산 고치기');
  assert.equal(git(shop, 'status', '--porcelain'), '');
  kept(shop, wt, r);
  assert.equal(taskBranches(shop), wt.branch);
  assert.equal(git(shop, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 2, '원래 폴더와 작업 폴더');
});

// [L1·EP] [Assumption] AI가 이미 다 커밋했으면 그 커밋들을 그대로 합친다 (빈 커밋을 더 만들지 않는다)
test('머지: AI가 이미 다 커밋했으면 커밋을 더 만들지 않고 그 수를 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'a.js', '1\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI 첫 커밋');
  write(wt.path, 'b.js', '2\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI 둘째 커밋');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 쓰이지 않을 제목')), { merged: 2, into: 'main' });
  assert.deepEqual(git(shop, 'log', '--format=%s').split('\n'), ['AI 둘째 커밋', 'AI 첫 커밋', '처음']);
});

// [L1·EP] AI가 커밋한 뒤 더 고친 것이 남아 있으면 그것까지 커밋해서 합친다
test('머지: AI 커밋 뒤에 남은 변경이 있으면 그것까지 커밋한다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'a.js', '1\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI 커밋');
  write(wt.path, 'b.js', '2\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 남은 것')), { merged: 2, into: 'main' });
  assert.deepEqual(git(shop, 'log', '--format=%s').split('\n'), ['chore: 남은 것', 'AI 커밋', '처음']);
  assert.equal(read(shop, 'b.js'), '2\n');
});

// [L2·EP] [Seq] 새 요구 R3: 합칠 것이 없으면 원래 폴더에 커밋이 안 생기고 워크트리와 브랜치도 남는다. 그 뒤에 고치면 합쳐진다
test('머지: AI가 바꾼 것이 없으면 nothing이고 워크트리가 남아, 그 뒤에 고친 것을 합칠 수 있다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId()), before = snapshot(shop);
  const r = mergeWorktree(wt, 'chore: 없음');
  assert.deepEqual(summary(r), { nothing: true });
  assert.deepEqual(snapshot(shop), before);
  assert.equal(r.next?.path, wt.path);
  assert.ok(existsSync(wt.path) && taskBranches(shop) === wt.branch);
  write(wt.path, 'coupon.js', '5%\n');
  assert.equal(mergeWorktree(r.next, 'chore: 쿠폰').merged, 1);
  assert.equal(read(shop, 'coupon.js'), '5%\n');
});

// [L3·Neg] 가져온 변경은 사용자의 것이다. AI가 아무것도 안 했으면 그것을 대신 커밋하면 안 된다
test('머지: 가져온 변경만 있고 AI가 고친 것이 없으면 커밋하지 않고, 원래 폴더의 변경도 그대로다', () => {
  const shop = repo();
  write(shop, 'app.js', APP + 'const coupon = 0.05;\n'); write(shop, 'memo.txt', '메모\n');
  const before = snapshot(shop), wt = makeWorktree(shop, roomId());
  assert.equal(mergeWorktree(wt, 'chore: 없음').nothing, true);
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'app.js'), APP + 'const coupon = 0.05;\n');
  assert.equal(read(wt.path, 'memo.txt'), '메모\n', '작업 폴더도 남는다');
});

// [L1·EP] README: 가져갔던 커밋 안 된 변경이 원래 폴더에 그대로 있으면 잠시 치워 두고 합친다(합친 결과에 들어 있다)
test('머지: 가져갔던 변경(수정·새 파일·삭제)이 원래 폴더에 그대로면 치워 두고 합치고, 합친 결과에 들어 있다', () => {
  const shop = repo();
  write(shop, 'app.js', APP + 'const coupon = 0.05;\n'); write(shop, 'memo.txt', '메모\n'); rmSync(join(shop, 'legacy.js'));
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 쿠폰')), { merged: 1, into: 'main' });
  assert.equal(git(shop, 'status', '--porcelain'), '', '치워 둔 변경이 커밋 안 된 채로 다시 나오지 않는다');
  assert.equal(git(shop, 'show', 'HEAD:app.js') + '\n', APP + 'const coupon = 0.05;\n');
  assert.equal(git(shop, 'show', 'HEAD:memo.txt'), '메모');
  assert.deepEqual(git(shop, 'ls-files').split('\n').sort(), ['.gitignore', 'ai.js', 'app.js', 'lib/price.js', 'memo.txt']);
  assert.equal(git(shop, 'stash', 'list'), '', '잠시 치워 둔 것은 남기지 않는다');
});

// [L2·EP] README: 작업을 시작한 뒤 원래 폴더에서 같은 파일을 또 고쳤으면 합치지 않고 이유를 알린다
test('머지: 가져간 파일을 원래 폴더에서 또 고쳤으면 합치지 않고 어느 파일인지 알린다', () => {
  const shop = repo();
  write(shop, 'memo.txt', '메모\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  write(shop, 'memo.txt', '메모\n시작한 뒤에 더 쓴 줄\n');
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'chore: 쿠폰'), koRe('err.mergeSrcEdited', { files: 'memo.txt' }));
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'memo.txt'), '메모\n시작한 뒤에 더 쓴 줄\n');
  assert.ok(!existsSync(join(shop, 'ai.js')));
  assert.ok(existsSync(wt.path) && taskBranches(shop) === wt.branch, '작업은 남아 있어서 다시 할 수 있다');
});

// [Seq] 거절 → 원래 폴더에서 되돌림 → 다시 머지. 안내문대로 하면 합쳐져야 한다
test('순서: 또 고쳐서 거절된 뒤 원래 폴더를 되돌리고 다시 하면 합쳐진다', () => {
  const shop = repo();
  write(shop, 'memo.txt', '메모\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  write(shop, 'memo.txt', '메모\n더 쓴 줄\n');
  assert.throws(() => mergeWorktree(wt, 'chore: 쿠폰'), koRe('err.mergeSrcEdited'));
  write(shop, 'memo.txt', '메모\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 쿠폰')), { merged: 1, into: 'main' });
  assert.equal(read(shop, 'ai.js'), 'AI가 만든 파일\n');
  assert.equal(git(shop, 'status', '--porcelain'), '');
  assert.equal(git(shop, 'stash', 'list'), '');
});

// [L2·EP] README: 같은 파일을 또 고쳤으면 합치지 않는다. 가져간 적 없는 파일이어도 AI가 고친 파일이면 같다
test('머지: AI가 고친 파일을 원래 폴더에서도 커밋 없이 고쳤으면 합치지 않고 사용자의 변경을 지킨다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'app.js', APP.replace('0.1', '0.2'));
  write(shop, 'app.js', APP.replace('500', '700'));
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'chore: 세금'), koRe('err.mergeSrcEdited', { files: 'app.js' }));
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'app.js'), APP.replace('500', '700'));
});

// [L3·Neg] AI가 안 건드린 파일의 커밋 안 된 변경은 머지와 상관없다. 치우지도 커밋하지도 않는다
test('머지: AI가 안 건드린 파일의 커밋 안 된 변경은 그대로 두고 합친다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  write(shop, 'lib/price.js', 'export const price = 2000;\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 파일 추가')), { merged: 1, into: 'main' });
  assert.equal(read(shop, 'ai.js'), 'AI가 만든 파일\n');
  assert.equal(git(shop, 'status', '--porcelain'), ' M lib/price.js');
  assert.equal(read(shop, 'lib/price.js'), 'export const price = 2000;\n');
  assert.equal(git(shop, 'show', 'HEAD:lib/price.js'), 'export const price = 1000;');
});

// 원래 폴더의 main이 같은 줄을 다르게 고쳐 커밋했고, AI도 그 줄을 고쳤다 → 충돌
function conflicting(shop, wt) {
  write(wt.path, 'app.js', APP.replace('0.1', '0.2'));
  write(shop, 'app.js', APP.replace('0.1', '0.3')); git(shop, 'commit', '-q', '-am', '세금 0.3');
}

// [L2·EP] [Inv] README: 충돌이 나면 합치지 않고 이유를 알린다. 원래 폴더는 머지 전 그대로여야 한다
test('머지: 원래 브랜치와 충돌하면 합치지 않고 원래 폴더를 머지 전으로 되돌린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  conflicting(shop, wt);
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'chore: 세금'), koRe('err.mergeConflict', { into: 'main' }));
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'app.js'), APP.replace('0.1', '0.3'), '충돌 표시가 남지 않는다');
  assert.ok(!existsSync(join(shop, '.git/MERGE_HEAD')), '머지 중인 상태로 두지 않는다');
  assert.ok(existsSync(wt.path) && taskBranches(shop) === wt.branch, '작업은 남아 있어서 충돌을 풀고 다시 할 수 있다');
});

// [Inv] ARCHITECTURE: !머지는 남의 stash를 건드리지 않는다. 실패해서 치워 둔 것을 되돌릴 때도 내 것만 꺼낸다
test('머지: 충돌로 실패하면 치워 둔 변경은 원래 폴더로 돌아오고, 사용자가 쌓아 둔 stash는 그대로다', () => {
  const shop = repo();
  write(shop, 'lib/price.js', 'export const price = 9999;\n'); git(shop, 'stash', 'push', '-q', '-m', '사용자가 쌓아 둔 것');
  write(shop, 'memo.txt', '메모\n');
  const wt = makeWorktree(shop, roomId());
  conflicting(shop, wt);
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'chore: 세금'), koRe('err.mergeConflict'));
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(shop, 'memo.txt'), '메모\n');
  assert.equal(git(shop, 'stash', 'list'), 'stash@{0}: On main: 사용자가 쌓아 둔 것');
  assert.match(git(shop, 'stash', 'show', '-p', 'stash@{0}'), /\+export const price = 9999;/);
});

// [Inv] ARCHITECTURE: !머지는 남의 stash를 건드리지 않는다. 성공해서 치워 둔 것을 버릴 때도 내 것만 버린다
test('머지: 치워 두고 합치는 데 성공해도 사용자가 쌓아 둔 stash는 그대로다', () => {
  const shop = repo();
  write(shop, 'lib/price.js', 'export const price = 9999;\n'); git(shop, 'stash', 'push', '-q', '-m', '사용자가 쌓아 둔 것');
  write(shop, 'memo.txt', '메모\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 파일 추가')), { merged: 1, into: 'main' });
  assert.equal(git(shop, 'stash', 'list'), 'stash@{0}: On main: 사용자가 쌓아 둔 것');
  assert.match(git(shop, 'stash', 'show', '-p', 'stash@{0}'), /\+export const price = 9999;/);
  assert.equal(git(shop, 'status', '--porcelain'), '');
});

// [L1·EP] 원래 폴더가 그사이 다른 커밋으로 나아갔어도 겹치지 않으면 합친다 (양쪽 커밋이 다 남는다)
test('머지: 원래 브랜치에 그사이 다른 커밋이 생겼어도 충돌이 없으면 합친다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  write(shop, 'notes.md', '사용자가 그사이 커밋한 것\n'); git(shop, 'add', '-A'); git(shop, 'commit', '-q', '-m', '사용자 커밋');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 파일 추가')), { merged: 1, into: 'main' });
  assert.equal(read(shop, 'ai.js'), 'AI가 만든 파일\n');
  assert.equal(read(shop, 'notes.md'), '사용자가 그사이 커밋한 것\n');
  const subjects = git(shop, 'log', '--format=%s').split('\n');
  assert.ok(subjects.includes('chore: 파일 추가') && subjects.includes('사용자 커밋'));
  assert.equal(git(shop, 'status', '--porcelain'), '');
});

// [L1·EP] README: 원래 폴더에서 "지금 체크아웃된" 브랜치에 합친다 (작업을 시작할 때의 브랜치가 아니다)
test('머지: 작업을 시작한 뒤 원래 폴더가 다른 브랜치로 옮겼으면 그 브랜치에 합친다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  git(shop, 'checkout', '-q', '-b', 'feature/coupon');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 파일 추가')), { merged: 1, into: 'feature/coupon' });
  assert.equal(git(shop, 'rev-parse', 'main'), wt.base, 'main은 그대로');
  assert.equal(git(shop, 'show', 'feature/coupon:ai.js'), 'AI가 만든 파일');
});

// [L2·EP] 합칠 브랜치가 없으면(커밋을 직접 보고 있음) 합치지 않는다
test('머지: 원래 폴더가 브랜치가 아닌 커밋을 보고 있으면 합치지 않고 작업을 남긴다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  git(shop, 'checkout', '-q', '--detach');
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'chore: 파일 추가'), koRe('err.detachedHead'));
  assert.deepEqual(snapshot(shop), before);
  assert.ok(existsSync(join(wt.path, 'ai.js')) && taskBranches(shop) === wt.branch);
});

// [L2·EP] README: 가져갔던 변경이 그대로 있으면 치워 두고 합친다. 파일 이름이 한글이어도 마찬가지여야 한다
test('머지: 한글 이름의 가져간 변경도 치워 두고 합친다', () => {
  const shop = repo();
  write(shop, '가격표.txt', '1000원\n'); git(shop, 'add', '-A'); git(shop, 'commit', '-q', '-m', '가격표');
  write(shop, '가격표.txt', '1000원\n2000원\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI가 만든 파일\n');
  assert.deepEqual(summary(mergeWorktree(wt, 'chore: 파일 추가')), { merged: 1, into: 'main' });
  assert.equal(git(shop, 'status', '--porcelain'), '');
  assert.equal(read(shop, '가격표.txt'), '1000원\n2000원\n');
});

// ---------- 머지 뒤에도 이어 쓴다 (새로 만든 채팅) ----------

// [Seq] [Inv] 새 요구 R1: 원래 폴더가 앞서 있었어도 머지 직후 작업 폴더는 원래 폴더의 최신 커밋과 같고, 바뀐 파일·안 합친 커밋은 0
test('이어 쓰기: 원래 폴더가 그사이 앞서 있었어도 머지하면 작업 폴더가 합친 커밋에 맞춰진다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI\n');
  write(shop, 'notes.md', '그사이 커밋\n'); git(shop, 'add', '-A'); git(shop, 'commit', '-q', '-m', '사용자 커밋');
  const r = mergeWorktree(wt, 'chore: ai');
  kept(shop, wt, r);
  assert.equal(read(wt.path, 'notes.md'), '그사이 커밋\n');
});

// [Seq] 새 요구 R2: 고치고 합치기를 되풀이하면 매번 새로 바뀐 것만 합쳐진다 (AI가 직접 커밋한 것 포함)
test('이어 쓰기: 세 번 고치고 합쳐도 매번 새 커밋 하나만 들어간다', () => {
  const shop = repo(); let wt = makeWorktree(shop, roomId());
  for (const [i, byAi] of [[1, false], [2, true], [3, false]]) {
    write(wt.path, `step${i}.js`, `${i}\n`);
    if (byAi) { git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', `합치기 ${i}`); }
    assert.deepEqual(changes(wt), [{ status: 'A', file: `step${i}.js` }]);
    const r = mergeWorktree(wt, `합치기 ${i}`);
    assert.deepEqual(summary(r), { merged: 1, into: 'main' });
    kept(shop, wt, r); wt = r.next;
  }
  assert.deepEqual(git(shop, 'log', '--format=%s').split('\n'), ['합치기 3', '합치기 2', '합치기 1', '처음']);
});

// [Seq] [Inv] 새 요구 R2·R4: 한 번 합친 뒤의 머지가 실패해도 원래 폴더와 작업 폴더는 머지 전 그대로다
for (const [name, block, why] of [
  ['충돌', shop => { write(shop, 'app.js', APP.replace('500', '700')); git(shop, 'commit', '-q', '-am', '수수료 700'); }, koRe('err.mergeConflict')],
  ['원래 폴더에서 같은 파일을 고침', shop => write(shop, 'app.js', APP.replace('500', '700')), koRe('err.mergeSrcEdited', { files: 'app.js' })],
]) test(`이어 쓰기: 두 번째 머지가 실패하면(${name}) 양쪽 다 그대로다`, () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'first.js', '1\n');
  const next = mergeWorktree(wt, 'chore: 첫 번째').next;
  assert.ok(next && existsSync(wt.path), '첫 머지 뒤에 작업 폴더가 남는다');
  write(next.path, 'app.js', APP.replace('500', '900'));
  block(shop);
  const before = snapshot(shop);
  assert.throws(() => mergeWorktree(next, 'chore: 두 번째'), why);
  assert.deepEqual(snapshot(shop), before);
  assert.equal(read(next.path, 'app.js'), APP.replace('500', '900'));
  assert.deepEqual(changes(next), [{ status: 'M', file: 'app.js' }]);
});

// [EP] [Reg] 새 요구 R5: AI가 작업 폴더의 브랜치를 바꿨거나 detached로 커밋했어도 지금 보는 커밋이 합쳐진다
for (const [name, act] of [
  ['다른 브랜치로 바꿔 커밋', p => { git(p, 'switch', '-q', '-c', 'feat/ai'); write(p, 'ai.js', 'AI\n'); git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', 'AI'); }],
  ['다른 브랜치로 바꾸고 커밋 안 함', p => { git(p, 'switch', '-q', '-c', 'feat/ai'); write(p, 'ai.js', 'AI\n'); }],
  ['detached로 커밋', p => { git(p, 'switch', '-q', '--detach'); write(p, 'ai.js', 'AI\n'); git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', 'AI'); }],
]) test(`머지: AI가 작업 폴더에서 ${name}해도 실제로 합쳐지고, 이어서 또 합친다`, () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  act(wt.path);
  const r = mergeWorktree(wt, 'chore: ai');
  assert.deepEqual(summary(r), { merged: 1, into: 'main' });
  assert.equal(existsSync(join(shop, 'ai.js')) && read(shop, 'ai.js'), 'AI\n', '합쳤다고 했으면 원래 폴더에 있어야 한다');
  kept(shop, wt, r);
  write(wt.path, 'more.js', '더\n');
  assert.equal(mergeWorktree(r.next, 'chore: more').merged, 1);
  assert.equal(read(shop, 'more.js'), '더\n');
});

// ---------- 버리기 ----------

// [L1·EP] README !버리기: 워크트리와 브랜치를 지운다. 원래 폴더에 아무것도 안 남는다
test('버리기: AI의 커밋과 커밋 안 한 변경이 있어도 워크트리와 브랜치를 지우고 원래 폴더는 그대로다', () => {
  const shop = repo();
  write(shop, 'memo.txt', '메모\n');
  const before = snapshot(shop), wt = makeWorktree(shop, roomId());
  write(wt.path, 'a.js', '1\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI 커밋');
  write(wt.path, 'b.js', '2\n');
  discardWorktree(wt);
  assert.ok(!existsSync(wt.path));
  assert.equal(taskBranches(shop), '');
  assert.deepEqual(snapshot(shop), before);
  assert.ok(!existsSync(join(shop, 'a.js')) && !existsSync(join(shop, 'b.js')));
});

// [L2·EP] [Assumption] 멱등: 이미 버린 작업을 또 버려도 오류가 나지 않는다 (웹과 Discord에서 겹쳐 누를 수 있다)
test('버리기: 두 번 불러도 오류 없이 같은 상태다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  discardWorktree(wt);
  const before = snapshot(shop);
  assert.doesNotThrow(() => discardWorktree(wt));
  assert.deepEqual(snapshot(shop), before);
  assert.equal(taskBranches(shop), '');
});

// [L3·Neg] 한 작업을 버려도 같은 저장소의 다른 작업은 건드리지 않는다
test('버리기: 같은 저장소의 다른 작업 워크트리와 브랜치는 그대로다', () => {
  const shop = repo(), mine = makeWorktree(shop, roomId()), other = makeWorktree(shop, roomId());
  write(other.path, 'other.js', '다른 작업이 하던 일\n');
  discardWorktree(mine);
  assert.equal(taskBranches(shop), other.branch);
  assert.equal(read(other.path, 'other.js'), '다른 작업이 하던 일\n');
  assert.ok(!existsSync(mine.path) && existsSync(other.path));
});

// ---------- 하던 대화 옮기기 (move) ----------
// 다른 앱이 만든 워크트리: 원래 저장소의 feat/coupon 브랜치에 커밋 하나, 커밋 안 한 변경 하나, 새 파일 하나
function elsewhere() {
  const shop = repo(), other = join(tmp, `other-${++n}`); git(shop, 'worktree', 'add', '-q', '-b', 'feat/coupon', other);
  write(other, 'coupon.js', 'export const off = 10;\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', '쿠폰');
  write(other, 'app.js', APP + 'const memo = 1;\n'); write(other, 'lib/new.js', 'new\n');
  return { shop, other };
}

test('move: 다른 앱의 워크트리에서 하던 커밋과 커밋 안 한 변경을 모두 가져오고, 하던 폴더는 그대로다. 합칠 곳은 원래 저장소다', () => {
  const { shop, other } = elsewhere(), was = [snapshot(shop), snapshot(other)], wt = makeWorktree(join(other, 'lib'), roomId(), { move: true });
  assert.deepEqual([wt.repo, wt.from, wt.sub, wt.base], [shop, join(other, 'lib'), 'lib', head(shop)]);
  assert.deepEqual([read(wt.path, 'coupon.js'), read(wt.path, 'app.js'), read(wt.path, 'lib/new.js')], ['export const off = 10;\n', APP + 'const memo = 1;\n', 'new\n']);
  assert.deepEqual([snapshot(shop), snapshot(other)], was); assert.deepEqual([changes(wt), commitsOf(wt)], [[], 1]); // 그 브랜치의 커밋은 아직 합치지 않은 것이다
});

test('move: 하던 폴더를 지운 뒤에 합쳐도 옮겨 온 것이 다 들어가고, 워크트리는 남아 이어서 또 합친다', () => {
  const { shop, other } = elsewhere(), wt = makeWorktree(other, roomId(), { move: true });
  git(shop, 'worktree', 'remove', '--force', other); git(shop, 'branch', '-D', 'feat/coupon');
  const r = mergeWorktree(wt, '합치기');
  assert.deepEqual([r.merged, r.into, read(shop, 'coupon.js'), read(shop, 'app.js'), read(shop, 'lib/new.js')], [2, 'main', 'export const off = 10;\n', APP + 'const memo = 1;\n', 'new\n']);
  assert.ok(existsSync(wt.path)); assert.deepEqual([changes(r.next), commitsOf(r.next), head(wt.path)], [[], 0, head(shop)]);
  assert.equal(mergeWorktree(r.next, '또').nothing, true); assert.ok(existsSync(wt.path));
  write(wt.path, 'later.js', 'later\n'); assert.deepEqual(changes(r.next), [{ status: 'A', file: 'later.js' }]);
  assert.equal(mergeWorktree(r.next, '다음').merged, 1); assert.equal(read(shop, 'later.js'), 'later\n');
});

test('move: 원래 폴더에서 하던 것이면 거기 남은 같은 변경을 치우고 합친다. 그사이 고쳤으면 합치지 않는다', () => {
  const shop = repo(); write(shop, 'app.js', APP + '// 하던 것\n'); const wt = makeWorktree(shop, roomId(), { move: true });
  assert.deepEqual([wt.repo, commitsOf(wt), changes(wt)], [shop, 0, []]);
  write(wt.path, 'app.js', APP + '// 끝낸 것\n'); write(shop, 'app.js', APP + '// 따로 고침\n'); const was = snapshot(shop);
  assert.throws(() => mergeWorktree(wt, 'x'), /app\.js/); assert.deepEqual(snapshot(shop), was);
  write(shop, 'app.js', APP + '// 하던 것\n'); mergeWorktree(wt, 'x'); assert.equal(read(shop, 'app.js'), APP + '// 끝낸 것\n'); assert.deepEqual([git(shop, 'status', '--porcelain'), git(shop, 'stash', 'list')], ['', '']);
});

test('move: AI가 직접 커밋해 합쳤으면 남은 것으로 세지 않고, 버리면 원래 폴더의 커밋으로 돌아가 이어 쓴다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId(), { move: true });
  write(wt.path, 'done.js', '1\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI'); assert.equal(commitsOf(wt), 1);
  git(shop, 'merge', '-q', '--ff-only', wt.branch); assert.deepEqual([changes(wt), commitsOf(wt)], [[], 0]);
  write(wt.path, 'app.js', '망침\n'); write(wt.path, 'junk.js', 'x\n'); write(wt.path, 'build/keep', '무시하는 파일\n'); assert.equal(changes(wt).length, 2);
  const next = discardWorktree(wt); assert.deepEqual([changes(next), read(wt.path, 'app.js'), existsSync(join(wt.path, 'junk.js')), existsSync(join(wt.path, 'build/keep'))], [[], APP, false, true]); assert.equal(head(shop), head(wt.path));
});

// ---------- 열린 채팅이 없는 워크트리 ----------
test('idleWorktrees: 채팅이 없는 워크트리만 남은 변경과 함께 내고, 변경이 있는 것이 먼저다. 저장소는 그대로다', async () => {
  const shop = repo(), at = name => join(tmp, 'wts', `${n}-${name}`), add = (name, ...a) => { git(shop, 'worktree', 'add', '-q', ...a, at(name)); return at(name); };
  assert.deepEqual(await idleWorktrees(shop), []); // 원래 폴더는 세지 않는다
  add('clean', '-b', 'a-clean'); const dirty = add('dirty', '-b', 'z-dirty'), ahead = add('ahead', '-b', 'm-ahead'), chat = add('chat', '-b', 'with-chat'), sub = add('sub', '-b', 'with-sub'); add('loose', '--detach'); add('ws/.orca-preparing/1', '--detach'); rmSync(add('gone', '-b', 'gone'), { recursive: true });
  symlinkSync(shop, join(at('clean'), 'node_modules')); // 폴더를 가리키는 링크는 작업한 파일이 아니다
  write(dirty, 'app.js', APP + '//\n'); git(dirty, 'mv', 'legacy.js', '옛 코드.js'); write(dirty, 'new.js', '1\n'); write(ahead, 'x.js', '1\n'); git(ahead, 'add', '-A'); git(ahead, 'commit', '-q', '-m', '더함');
  const room = roomId(); write(join(ROOT, room), 'state.json', '{}'); write(join(ROOT, room), 'history.jsonl', ''); makeWorktree(shop, room); // 목록에서 빠진 채널의 작업 폴더
  mkdirSync(join(tmp, 'link'), { recursive: true }); const link = join(tmp, 'link', `${n}`); symlinkSync(chat, link); // 링크 경로로 연 채팅도 같은 폴더다
  const was = snapshot(shop), used = [shop, link, join(sub, 'lib')];
  assert.deepEqual((await idleWorktrees(shop, used)).map(w => [w.branch, w.files, w.commits, w.base]), [['z-dirty', 3, 0, 'main'], ['m-ahead', 0, 1, 'main'], [null, 0, 0, 'main'], ['a-clean', 0, 0, 'main']]);
  assert.equal((await idleWorktrees(dirty, used)).length, 4); // 워크트리에서 물어도 같다
  assert.deepEqual(snapshot(shop), was);
});
test('idleWorktrees: git 저장소가 아니거나 없는 폴더면 빈 목록', async () => {
  const d = join(tmp, 'plain-idle'); mkdirSync(d); assert.deepEqual([await idleWorktrees(d), await idleWorktrees(join(tmp, 'nope'))], [[], []]);
});

// ---------- 원래 폴더에서 끝나지 않은 git 작업 (R1) ----------

// 원래 폴더의 상태 전부: 커밋, 인덱스, 파일 내용, stash, 진행 중이던 작업의 표시
const frozen = dir => ({ ...snapshot(dir), index: git(dir, 'ls-files', '-s'), app: read(dir, 'app.js'),
  ops: ['MERGE_HEAD', 'MERGE_MSG', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].map(f => existsSync(join(dir, '.git', f)) && read(dir, `.git/${f}`)) });
const tax = v => APP.replace('0.1', v);
const taxCommit = (dir, v) => { write(dir, 'app.js', tax(v)); git(dir, 'commit', '-q', '-m', `세금 ${v}`, 'app.js'); };
// 각각 app.js 충돌을 내고 멈춘 상태를 만든다
const OPS = {
  머지: dir => { git(dir, 'switch', '-q', '-c', 'feat/tax'); taxCommit(dir, '0.2'); git(dir, 'switch', '-q', 'main'); taxCommit(dir, '0.3'); return () => git(dir, 'merge', 'feat/tax'); },
  체리픽: dir => { git(dir, 'switch', '-q', '-c', 'feat/tax'); taxCommit(dir, '0.2'); git(dir, 'switch', '-q', 'main'); taxCommit(dir, '0.3'); return () => git(dir, 'cherry-pick', 'feat/tax'); },
  리버트: dir => { taxCommit(dir, '0.2'); taxCommit(dir, '0.3'); return () => git(dir, 'revert', '--no-edit', 'HEAD~1'); },
};
// [L2·DT] [Inv] R1: 작업 종류 × 충돌을 얼마나 풀었는지. 'HEAD 쪽으로 풂'은 status가 깨끗하고 표시 파일만 남는 경계
for (const [op, prepare] of Object.entries(OPS)) for (const [state, resolved, carry = true] of [['충돌을 안 푼', null], ['충돌을 안 풀었고 가져간 파일도 없는', null, false], ['다 풀고 커밋만 안 한', '0.25'], ['HEAD 쪽으로 풀고 커밋만 안 한', '0.3']]) {
  test(`머지(R1): 원래 폴더가 ${op} ${state} 상태면 멈추고 아무것도 바꾸지 않으며, 끝낸 뒤에는 합쳐진다`, () => {
    const shop = repo(), start = prepare(shop);
    if (carry) write(shop, 'memo.txt', '사용자 메모\n'); // 가져간 파일이 있으면 stash가 먼저 막는다
    const wt = makeWorktree(shop, roomId());
    write(wt.path, 'ai.js', 'AI\n'); if (carry) write(wt.path, 'memo.txt', 'AI가 고친 메모\n');
    assert.throws(start, '충돌로 멈춰야 하는 준비 단계');
    if (resolved) { write(shop, 'app.js', tax(resolved)); git(shop, 'add', 'app.js'); }
    const before = frozen(shop);
    assert.throws(() => mergeWorktree(wt, 'chore: ai'));
    assert.deepEqual(frozen(shop), before);
    if (carry) assert.equal(read(shop, 'memo.txt'), '사용자 메모\n');
    assert.equal(read(wt.path, 'ai.js'), 'AI\n');

    write(shop, 'app.js', tax('0.25')); git(shop, 'add', 'app.js'); git(shop, 'commit', '-q', '--allow-empty', '-m', '충돌 해결');
    assert.equal(mergeWorktree(wt, 'chore: ai').into, 'main');
    assert.equal(read(shop, 'ai.js'), 'AI\n');
    if (carry) assert.equal(read(shop, 'memo.txt'), 'AI가 고친 메모\n');
    assert.equal(git(shop, 'stash', 'list'), '');
  });
}

// ---------- 글롭처럼 보이는 파일 경로 (R2) ----------

// [L2·EP] [Pair] R2: [대상 경로, 패턴으로 읽으면 걸리는 다른 파일, 대상이 새 파일인지, 다른 파일이 새 파일인지]
const GLOBS = [['app/[id]/page.js', 'app/i/page.js'], ['notes/a*.md', 'notes/ab.md'], ['data/v?.json', 'data/v1.json']]
  .flatMap(([target, other]) => [[target, other, false, false], [target, other, false, true], [target, other, true, true], [target, other, true, false]]);
for (const [target, other, newTarget, newOther] of GLOBS) for (const clash of [false, true]) {
  const name = `${newTarget ? '새' : '고친'} ${target}, ${newOther ? '새' : '고친'} ${other}, ${clash ? '충돌' : '성공'}`;
  test(`머지(R2): 그 파일만 다루고 다른 파일의 커밋 안 한 변경은 남는다 (${name})`, () => {
    const shop = repo();
    if (!newTarget) write(shop, target, '처음 대상\n');
    if (!newOther) write(shop, other, '처음 다른 것\n');
    git(shop, 'add', '-A'); git(shop, 'commit', '-q', '--allow-empty', '-m', '파일');
    write(shop, target, '가져갈 내용\n'); // 원래 폴더에 커밋 안 한 채 남아 있어서 머지할 때 치워 둔다
    const wt = makeWorktree(shop, roomId());
    write(wt.path, target, 'AI 내용\n');
    if (clash) { write(wt.path, 'app.js', tax('0.2')); taxCommit(shop, '0.3'); }
    write(shop, other, '사용자가 쓰는 중\n'); // 작업을 시작한 뒤에 생긴, AI와 상관없는 변경
    const before = snapshot(shop);
    if (clash) {
      assert.throws(() => mergeWorktree(wt, 'chore: ai'), koRe('err.mergeConflict'));
      assert.deepEqual(snapshot(shop), before);
      assert.equal(read(shop, target), '가져갈 내용\n');
    } else {
      assert.equal(mergeWorktree(wt, 'chore: ai').merged, 1);
      assert.equal(read(shop, target), 'AI 내용\n');
      assert.equal(git(shop, 'stash', 'list'), '');
    }
    assert.ok(existsSync(join(shop, other)), '다른 파일이 지워지지 않는다');
    assert.equal(read(shop, other), '사용자가 쓰는 중\n');
  });
}

// [L2·EP] R2: fileDiff는 고른 파일의 diff만
for (const fresh of [false, true]) test(`fileDiff(R2): ${fresh ? '새' : '고친'} 대괄호 경로를 고르면 다른 파일의 diff가 섞이지 않는다`, () => {
  const shop = repo(), target = 'app/[id]/page.js', other = 'app/i/page.js';
  if (!fresh) write(shop, target, '처음\n');
  write(shop, other, '처음\n'); git(shop, 'add', '-A'); git(shop, 'commit', '-q', '-m', '파일');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, target, 'TARGET_LINE\n'); write(wt.path, other, 'OTHER_LINE\n');
  const out = fileDiff(wt, target);
  assert.match(out, /TARGET_LINE/);
  assert.doesNotMatch(out, /OTHER_LINE/);
});

// ---------- AI가 작업 폴더에 따로 만든 저장소 (R3) ----------

// 작업 폴더 안에 `git init`한 폴더. commit = 안쪽에 커밋이 있는지
function inner(root, dir, commit = true) {
  write(root, `${dir}/index.js`, '안쪽\n'); git(join(root, dir), 'init', '-q', '-b', 'main');
  if (commit) { git(join(root, dir), 'add', '-A'); git(join(root, dir), 'commit', '-q', '-m', '안쪽'); }
}
const gitlinks = dir => git(dir, 'ls-tree', '-r', 'HEAD').split('\n').filter(l => l.startsWith('160000')).map(l => l.split('\t')[1]);
const nestedOf = r => [...(r.nested ?? [])].sort();

// [L1·EP] [L2·BV] [Pair] R3: [안쪽 폴더들, 안쪽 커밋 유무, 다른 변경 유무]
for (const [dirs, commit, other] of [
  [['newapp'], true, true], [['newapp'], false, true], [['newapp'], true, false], [['newapp'], false, false],
  [['packages/newapp'], true, true], [['newapp', '새 앱'], false, true], [['newapp', 'tools/cli'], true, true],
]) test(`머지(R3): 안쪽 저장소 ${dirs.join(', ')} (${commit ? '커밋 있음' : 'init만'}, 다른 변경 ${other ? '있음' : '없음'})는 빼고 nested로 알린다`, () => {
  const shop = repo(), wt = makeWorktree(shop, roomId()), was = head(shop);
  if (other) write(wt.path, 'ai.js', 'AI\n');
  for (const d of dirs) inner(wt.path, d, commit);
  const r = mergeWorktree(wt, 'chore: ai');
  assert.deepEqual(nestedOf(r), [...dirs].sort());
  assert.deepEqual(gitlinks(shop), []);
  for (const d of dirs) assert.equal(read(wt.path, `${d}/index.js`), '안쪽\n', '작업 폴더에는 그대로 남는다');
  if (other) assert.equal(read(shop, 'ai.js'), 'AI\n');
  else assert.equal(head(shop), was, '합칠 것이 없으면 커밋이 안 생긴다');
});

// [L2·EP] R3: 하위 폴더에서 시작한 작업이어도 경로는 저장소 기준
test('머지(R3): 하위 폴더에서 시작한 작업의 nested는 저장소 기준 경로다', () => {
  const shop = repo(), wt = makeWorktree(join(shop, 'lib'), roomId());
  inner(workDir(wt), 'newapp'); write(workDir(wt), 'ai.js', 'AI\n');
  assert.deepEqual(nestedOf(mergeWorktree(wt, 'chore: ai')), ['lib/newapp']);
  assert.deepEqual(gitlinks(shop), []);
});

// [DT] R3: 가져온 변경을 커밋에서 빼는 경로(skip)에서도 같다
test('머지(R3): 뺀 파일이 있어도 안쪽 저장소는 빼고 알리며 나머지는 합친다', () => {
  const shop = repo(); write(shop, 'memo.txt', '메모\n');
  const wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', 'AI\n'); inner(wt.path, 'newapp', false);
  const r = mergeWorktree(wt, 'chore: ai', ['memo.txt']);
  assert.deepEqual(nestedOf(r), ['newapp']);
  assert.equal(read(shop, 'ai.js'), 'AI\n');
  assert.equal(git(shop, 'status', '--porcelain', '-uall'), '?? memo.txt');
  assert.deepEqual(gitlinks(shop), []);
});

// [Seq] R3: 폴더는 작업 폴더에 남으므로 다음 머지도 되어야 한다. [Assumption] 그때도 다시 알린다
test('머지(R3): 안쪽 저장소를 둔 채 또 고쳐 합쳐도 되고 다시 알린다', () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  write(wt.path, 'ai.js', '1\n'); inner(wt.path, 'newapp');
  const next = mergeWorktree(wt, 'chore: 1').next;
  write(next.path, 'ai.js', '2\n');
  const r = mergeWorktree(next, 'chore: 2');
  assert.deepEqual([r.merged, nestedOf(r)], [1, ['newapp']]);
  assert.equal(read(shop, 'ai.js'), '2\n');
  assert.deepEqual(gitlinks(shop), []);
});

// [ST] R3: AI가 이미 gitlink로 커밋한 뒤
for (const other of [true, false]) test(`머지(R3): AI가 안쪽 저장소를 이미 커밋했어도 nested로 알린다 (다른 변경 ${other ? '있음' : '없음'})`, () => {
  const shop = repo(), wt = makeWorktree(shop, roomId());
  inner(wt.path, 'newapp'); if (other) write(wt.path, 'ai.js', 'AI\n');
  git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-q', '-m', 'AI');
  assert.deepEqual(nestedOf(mergeWorktree(wt, 'chore: ai')), ['newapp']);
  if (other) assert.equal(read(shop, 'ai.js'), 'AI\n');
  assert.equal(read(wt.path, 'newapp/index.js'), '안쪽\n');
});

// [L3·Neg] R3: .gitmodules에 적힌 정식 서브모듈과 보통 폴더는 nested가 아니다
const addModule = dir => { const lib = repo(); git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'vendor/lib'); };
for (const [name, before, act, links] of [
  ['원래 있던 서브모듈', shop => { addModule(shop); git(shop, 'commit', '-q', '-m', '서브모듈'); }, () => {}, ['vendor/lib']],
  ['AI가 새로 더한 서브모듈', () => {}, p => addModule(p), ['vendor/lib']],
  ['서브모듈도 안쪽 저장소도 없음', () => {}, () => {}, []],
]) test(`머지(R3): ${name}은 nested로 알리지 않는다`, () => {
  const shop = repo(); before(shop);
  const wt = makeWorktree(shop, roomId());
  act(wt.path); write(wt.path, 'docs/ai.md', 'AI\n');
  const r = mergeWorktree(wt, 'chore: ai');
  assert.deepEqual(nestedOf(r), []);
  assert.equal(read(shop, 'docs/ai.md'), 'AI\n');
  assert.deepEqual(gitlinks(shop), links);
});

// 2027-01-01부터 AI가 직접 커밋한다. 사용자가 하던 변경이 그 커밋에 섞이면 안 된다
test('AI가 자기 파일만 커밋하면 가져온 변경(고친 것·새 것·지운 것)은 들어가지 않고, 머지한 뒤에도 원래 폴더에 그대로 남는다', async () => {
  const { pending, keptFiles, uncommitted, unstageCarried } = await import('../lib/worktree.mjs');
  for (const old of [false, true]) { // old = 가져온 것을 스테이지에 올려 두던 때의 작업 폴더
    const dir = repo(); write(dir, 'app.js', `${APP}// 하던 것\n`); write(dir, 'memo.txt', '메모'); rmSync(join(dir, 'legacy.js'));
    const was = git(dir, 'status', '--porcelain'), wt = makeWorktree(dir, roomId());
    if (old) { git(wt.path, 'add', '-A'); unstageCarried(wt); }
    assert.equal(git(wt.path, 'diff', '--cached', '--name-only'), ''); assert.deepEqual(changes(wt), []); assert.deepEqual(uncommitted(wt), []);
    write(wt.path, 'new.js', 'AI'); diffOf(wt); assert.deepEqual(uncommitted(wt), ['new.js']);
    write(wt.path, 'temp.js', 'AI'); diffOf(wt); rmSync(join(wt.path, 'temp.js')); assert.ok(!pending(wt).some(x => x.file === 'temp.js')); // 만들었다가 지운 것
    git(wt.path, 'add', 'new.js'); git(wt.path, 'commit', '-q', '-m', 'AI');
    assert.equal(git(wt.path, 'show', '--name-only', '--format='), 'new.js'); assert.deepEqual(uncommitted(wt), []);
    const r = mergeWorktree(wt, '안 쓰는 제목', keptFiles(wt));
    assert.equal(r.merged, 1); assert.equal(git(dir, 'log', '-1', '--format=%s'), 'AI'); assert.equal(git(dir, 'status', '--porcelain'), was);
    assert.deepEqual(changes(r.next), []);
  }
});
