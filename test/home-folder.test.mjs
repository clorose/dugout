// 원래 폴더는 늘 기본 브랜치, 일은 작업 폴더에서 (lib/home-folder.mjs, lib/coach.mjs, debate.mjs의 ownFolder). 임시 저장소와 가짜 AI·Orca로 확인한다.   node --test
// 근거: 요구사항 1~8 (각 시험의 [R번호])
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-home-'))), ROOT = join(tmp, 'root'), BIN = join(tmp, 'bin'), ORCA = join(tmp, 'orca'), SC = join(tmp, 'sc.json'), LOG = join(tmp, 'calls.jsonl');
for (const d of [ROOT, BIN, join(tmp, 'home')]) mkdirSync(d, { recursive: true });
for (const k of Object.keys(process.env)) if (/^(GIT_|DUGGLE_|AI_DEBATE_|LYCAO_|DUGOUT_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, LYCAO_LANG: 'ko', DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), DUGOUT_ORCA: ORCA, DUGOUT_TMUX: '/nonexistent', LOG,
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
writeFileSync(ORCA, `#!${process.execPath}\nconst sc = JSON.parse(require('fs').readFileSync(${JSON.stringify(SC)})), a = process.argv.slice(2); console.log(JSON.stringify({ ok: true, result: a[1] === 'list' ? { agents: sc } : { entries: [] } }));`, { mode: 0o755 });
const orca = (agents = []) => writeFileSync(SC, JSON.stringify(agents)); orca();
writeFileSync(join(BIN, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), args = process.argv.slice(2), note = p => fs.appendFileSync(process.env.LOG, JSON.stringify({ args, cwd: process.cwd(), p }) + '\\n');
if (!require('./_live-cli.cjs')(args, async ({ prompt }) => { note(prompt); return '답'; })) { note(fs.readFileSync(0, 'utf8')); console.log(JSON.stringify({ result: '답', session_id: 's', usage: {} })); }
`, { mode: 0o755 });
copyFileSync(new URL('_live-cli.cjs', import.meta.url), join(BIN, '_live-cli.cjs'));
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const { moveHome, homeNow, pullHome } = await import('../lib/home-folder.mjs');
const { baseBranch, forget } = await import('../lib/branch.mjs');
const { homeView, toMain } = await import('../lib/coach.mjs');
const R = await import('../lib/room.mjs');

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
const tryGit = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
const put = (d, f, text) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), text); };
const read = (d, f) => readFileSync(join(d, f), 'utf8');
const commit = (d, msg = 'c') => { git(d, 'add', '-A'); git(d, 'commit', '-qm', msg); };
let n = 0;
function repo(files = { 'app.js': '1\n' }, base = 'main') {
  const d = join(tmp, `shop-${++n}`); mkdirSync(d); git(d, 'init', '-q', '-b', base);
  for (const [f, t] of Object.entries(files)) put(d, f, t);
  commit(d, '처음'); return d;
}
const onBranch = (d, b = `feat/pay-${n}`) => { git(d, 'switch', '-qc', b); return d; }; // 작업 폴더 이름이 겹치지 않게 저장소마다 다른 이름
// 폴더에 있는 파일 전부 (무시된 것 포함, .git 제외): 내용, 실행 권한, 링크
function walk(top, at = '', out = {}) {
  for (const name of readdirSync(join(top, at)).sort()) {
    if (name === '.git') continue;
    const f = at ? `${at}/${name}` : name, s = lstatSync(join(top, f));
    if (s.isDirectory()) walk(top, f, out);
    else out[f] = s.isSymbolicLink() ? `-> ${readlinkSync(join(top, f))}` : `${s.mode & 0o111 ? 'x ' : ''}${readFileSync(join(top, f)).toString('base64')}`;
  }
  return out;
}
const work = d => ({ head: git(d, 'rev-parse', 'HEAD'), status: git(d, 'status', '--porcelain', '-uall'), index: git(d, 'ls-files', '-s') });
const snap = d => ({ ...work(d), branch: git(d, 'rev-parse', '--abbrev-ref', 'HEAD'), files: walk(d), stash: git(d, 'stash', 'list'), refs: git(d, 'for-each-ref', '--format=%(refname) %(objectname)'), trees: git(d, 'worktree', 'list', '--porcelain'), made: existsSync(join(ROOT, 'worktrees')) ? readdirSync(join(ROOT, 'worktrees')).flatMap(p => readdirSync(join(ROOT, 'worktrees', p))) : [] });
const clean = (d, base = 'main') => assert.deepEqual([git(d, 'rev-parse', '--abbrev-ref', 'HEAD'), git(d, 'status', '--porcelain', '-uno')], [base, '']);
// 거절하면 까닭을 말하고, 원래 폴더도 브랜치도 작업 폴더도 그대로다
function refuses(d, why, at = d) { forget(); const was = snap(d); let err; try { moveHome(at); } catch (e) { err = e; } assert.ok(err, '거절해야 하는데 옮겼다'); assert.deepEqual(snap(d), was); assert.throws(() => { throw err; }, why); }

// ---------- [R1] 기본 브랜치 ----------
test('[R1] 기본 브랜치는 origin/HEAD, 없으면 main, 그다음 master. 셋 다 없으면 모름이고 아무것도 하지 않는다', () => {
  const both = repo(); git(both, 'branch', 'master');
  const master = repo(undefined, 'master'); git(master, 'pack-refs', '--all');
  const remote = repo(); git(remote, 'update-ref', 'refs/remotes/origin/develop', 'HEAD'); git(remote, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop'); git(remote, 'branch', 'develop'); put(remote, 'app.js', '2\n');
  assert.deepEqual([both, master, remote].map(d => baseBranch(d).base), ['main', 'master', 'develop']);
  const wt = moveHome(remote); clean(remote, 'develop'); assert.equal(wt.branch, 'main'); // main이어도 기본 브랜치가 아니면 그 브랜치째 옮긴다
  const none = onBranch(repo(undefined, 'trunk')); put(none, 'app.js', '2\n');
  assert.equal(baseBranch(none).base, null); refuses(none, koRe('home.noBase')); assert.throws(() => pullHome(none), koRe('home.noBase'));
});

// ---------- [R2] 그대로 옮기기 ----------
test('[R2] 기능 브랜치의 커밋, 스테이지, 안 한 변경, 새 파일, 특수한 이름이 그대로 옮겨지고 원래 폴더는 깨끗한 main이 된다', async () => {
  const files = { '.gitignore': '.env\nnode_modules/\n', 'app/[id]/page.tsx': 'p1\n', 'app/i/page.tsx': 'i1\n', 'mm.js': '1\n', 'gone-staged.js': 'g\n', 'gone.js': 'g2\n', 'old name.js': 'rename me please\n'.repeat(5), 'moved-plain.js': 'm\n', 'run.sh': 'echo\n', 'run2.sh': 'echo 2\n', 'logo.bin': Buffer.from([0, 1, 2, 255]), 'ad.js': 'a\n' };
  const d = onBranch(repo(files)), mainTip = git(d, 'rev-parse', 'main'), name = git(d, 'branch', '--show-current');
  put(d, 'stashed.js', 's\n'); git(d, 'stash', 'push', '-qu', '-m', '남의 것');
  put(d, 'committed.js', 'c\n'); commit(d, '기능');
  put(d, 'app/[id]/page.tsx', 'p2\n'); put(d, 'mm.js', '2\n'); git(d, 'add', '--', 'mm.js', ':(literal)app/[id]/page.tsx'); put(d, 'mm.js', '3\n'); put(d, 'app/i/page.tsx', 'i2\n');
  git(d, 'rm', '-q', 'gone-staged.js'); unlinkSync(join(d, 'gone.js')); git(d, 'mv', 'old name.js', '새 이름.js'); renameSync(join(d, 'moved-plain.js'), join(d, 'moved-to.js'));
  chmodSync(join(d, 'run.sh'), 0o755); git(d, 'add', 'run.sh'); chmodSync(join(d, 'run2.sh'), 0o755);
  put(d, 'logo.bin', Buffer.from([9, 0, 9])); put(d, 'new.bin', Buffer.from([0, 255, 0, 128]));
  put(d, 'am.js', '1\n'); git(d, 'add', 'am.js'); put(d, 'am.js', '2\n'); put(d, 'added-then-gone.js', 'x\n'); git(d, 'add', 'added-then-gone.js'); unlinkSync(join(d, 'added-then-gone.js'));
  for (const f of ['한글 파일.txt', 'say "hi".js', "it's.md", ' 앞 공백', '-dash.txt', ':colon.txt', 'a*b?.txt', 'line\nbreak.txt', 'deep/new/[x]/y z.ts']) put(d, f, f);
  symlinkSync('app.none', join(d, 'broken-link')); symlinkSync('app', join(d, 'dir-link')); symlinkSync('mm.js', join(d, 'file-link')); git(d, 'add', 'file-link');
  put(d, '.env', 'KEY=1\n'); put(d, 'node_modules/p/i.js', 'm\n'); put(d, 'deep/new/.env', 'K\n');
  const inner = join(d, 'vendor/inner'); mkdirSync(inner, { recursive: true }); git(inner, 'init', '-q'); put(inner, 'lib.js', '1\n'); commit(inner); put(inner, 'lib.js', '2\n');
  const stay = ['.env', 'node_modules/p/i.js', 'deep/new/.env', 'vendor/inner/lib.js'];
  const was = snap(d), innerWas = work(inner), before = await homeNow(d);
  assert.deepEqual([before.branch, before.base, before.files > 0], [name, 'main', true]);
  const wt = moveHome(d);
  assert.deepEqual(work(wt.path), { head: was.head, index: was.index, status: was.status.split('\n').filter(l => !l.includes('vendor/')).join('\n') });
  assert.deepEqual(walk(wt.path), Object.fromEntries(Object.entries(was.files).filter(([f]) => !stay.includes(f))));
  assert.deepEqual([wt.branch, git(wt.path, 'branch', '--show-current'), wt.repo, wt.sub], [name, name, d, '']);
  clean(d); assert.equal(git(d, 'rev-parse', 'HEAD'), mainTip);
  for (const f of stay) assert.equal(walk(d)[f], was.files[f], f);
  assert.deepEqual(work(inner), innerWas); assert.equal(git(d, 'stash', 'list'), was.stash);
  assert.deepEqual(Object.keys(walk(d)).filter(f => !stay.includes(f)).sort(), git(d, 'ls-tree', '-r', '--name-only', '-z', 'main').split('\0').filter(Boolean).sort(), '옮긴 새 파일이 원래 폴더에 남지 않는다');
});

test('[R2] git add -N으로 올려 둔 새 파일도 스테이지 상태가 그대로다', () => {
  const d = onBranch(repo()); put(d, 'later.js', 'x\n'); git(d, 'add', '-N', 'later.js'); const was = work(d);
  assert.deepEqual(work(moveHome(d).path), was);
});

test('[R2] 줄바꿈을 맞추는 저장소(text=auto)에서도 CRLF 파일의 내용이 바이트 그대로 옮겨진다', () => {
  const d = onBranch(repo({ '.gitattributes': '* text=auto\n', 'app.js': '1\n' })); put(d, 'win.csv', 'a,b\r\n1,2\r\n'); put(d, 'app.js', '2\r\n3\r\n');
  let wt; try { wt = moveHome(d); } catch { assert.equal(read(d, 'win.csv'), 'a,b\r\n1,2\r\n', '못 옮기면 그대로 둔다'); return; }
  assert.deepEqual([read(wt.path, 'win.csv'), read(wt.path, 'app.js')], ['a,b\r\n1,2\r\n', '2\r\n3\r\n']);
});

test('[R2] 추적을 끊고(git rm --cached) 무시하게 한 .env는 원래 폴더에 고친 내용 그대로 남는다', () => {
  const d = onBranch(repo({ '.env': 'KEY=예시\n', 'app.js': '1\n' }));
  git(d, 'rm', '-q', '--cached', '.env'); put(d, '.gitignore', '.env\n'); put(d, '.env', 'KEY=내가 고친 값\n');
  let wt; try { wt = moveHome(d); } catch { assert.equal(read(d, '.env'), 'KEY=내가 고친 값\n'); return; }
  const kept = [d, wt.path].filter(x => existsSync(join(x, '.env'))).map(x => read(x, '.env'));
  assert.ok(kept.includes('KEY=내가 고친 값\n'), `고친 값이 어디에도 없다: ${JSON.stringify(kept)}`);
  assert.equal(read(d, '.env'), 'KEY=내가 고친 값\n');
});

test('[R2] 브랜치 없이 커밋만 꺼냈거나 main에 안 한 변경이 있으면 새 브랜치로 옮기고, main에만 있던 커밋은 main에 남는다', () => {
  const dirty = repo(); put(dirty, 'app.js', 'local commit\n'); commit(dirty, 'main에만'); put(dirty, 'app.js', 'editing\n');
  const loose = repo(); git(loose, 'switch', '-q', '--detach'); put(loose, 'x.js', 'x\n'); commit(loose, '떠 있는 커밋');
  const tidy = repo(); git(tidy, 'switch', '-q', '--detach');
  for (const d of [dirty, loose, tidy]) {
    forget(); const was = work(d), tip = git(d, 'rev-parse', 'main'), wt = moveHome(d);
    assert.deepEqual(work(wt.path), was); assert.equal(git(wt.path, 'branch', '--show-current'), wt.branch); assert.notEqual(wt.branch, 'main');
    clean(d); assert.equal(git(d, 'rev-parse', 'main'), tip);
  }
});

test('[R2] 옮길 것이 없는 깨끗한 main은 아무것도 만들지 않는다. 안 한 변경이 없는 기능 브랜치는 브랜치만 옮긴다', () => {
  const d = repo(); put(d, '.gitignore', '.env\n'); commit(d); put(d, '.env', 'K\n'); refuses(d, koRe('home.nothing'));
  onBranch(d, 'feat/only'); forget(); const wt = moveHome(d); clean(d); assert.equal(git(wt.path, 'branch', '--show-current'), 'feat/only');
});

test('[R8] 하위 폴더 프로젝트: 저장소 전체를 옮기고 같은 하위 폴더를 알려 준다', async () => {
  const d = onBranch(repo({ 'web/a.js': '1\n', 'api/b.js': '1\n' })); put(d, 'web/a.js', '2\n'); put(d, 'api/b.js', '2\n'); const was = work(d);
  assert.equal((await homeNow(join(d, 'web'))).files, 2);
  const wt = moveHome(join(d, 'web'));
  assert.deepEqual([wt.sub, wt.repo, work(wt.path)], ['web', d, was]); clean(d);
});

// ---------- [R3] 실패하면 그대로 ----------
test('[R3] main으로 바꾸면 무시한 파일을 덮어쓰게 될 때: 멈추고 전부 누르기 전과 같다', () => {
  const d = onBranch(repo({ 'local.json': 'base\n', 'app.js': '1\n' }));
  git(d, 'rm', '-q', 'local.json'); put(d, '.gitignore', 'local.json\n'); commit(d); put(d, 'local.json', '내 설정\n');
  put(d, 'app.js', '2\n'); git(d, 'add', 'app.js'); put(d, 'app.js', '3\n'); put(d, 'new/x.js', 'x\n');
  refuses(d, Error);
});

test('[R3] 원래 폴더에서 post-checkout 훅이 실패해도 브랜치까지 누르기 전과 같다', () => {
  const d = onBranch(repo()); put(d, 'app.js', '2\n'); git(d, 'add', 'app.js'); put(d, 'new.js', 'n\n');
  writeFileSync(join(d, '.git/hooks/post-checkout'), `#!/bin/sh\n[ "$(pwd -P)" = "${d}" ] && exit 1\nexit 0\n`, { mode: 0o755 });
  const was = snap(d); let failed = false; try { moveHome(d); } catch { failed = true; }
  if (failed) assert.deepEqual(snap(d), was); else clean(d); // 실패라고 했으면 그대로, 성공이라고 했으면 main
});

// ---------- [R4] 옮기지 않는 때 ----------
const conflicting = () => { const d = repo(); git(d, 'switch', '-qc', 'other'); put(d, 'app.js', 'other\n'); commit(d); put(d, 'b.js', 'b\n'); commit(d); git(d, 'switch', '-q', 'main'); onBranch(d); put(d, 'app.js', 'mine\n'); commit(d); return d; };
for (const [name, make, why] of [
  ['끝나지 않은 머지', d => { assert.notEqual(tryGit(d, 'merge', 'other').status, 0); }, koRe('home.midway')],
  ['충돌을 풀었지만 커밋하지 않은 머지', d => { tryGit(d, 'merge', 'other'); put(d, 'app.js', 'done\n'); git(d, 'add', 'app.js'); }, koRe('home.midway')],
  ['끝나지 않은 rebase', d => { assert.notEqual(tryGit(d, 'rebase', 'other').status, 0); }, koRe('home.midway')],
  ['끝나지 않은 cherry-pick', d => { assert.notEqual(tryGit(d, 'cherry-pick', 'other~1').status, 0); }, koRe('home.midway')],
  ['첫 충돌은 커밋했고 나머지가 남은 cherry-pick', d => { tryGit(d, 'cherry-pick', 'other~1', 'other'); put(d, 'app.js', 'done\n'); git(d, 'add', 'app.js'); git(d, 'commit', '-qm', 'r'); assert.match(git(d, 'status'), /[Cc]herry-pick.*in progress/); }, koRe('home.midway')],
  ['main에서 첫 충돌은 커밋했고 나머지가 남은 cherry-pick', d => { git(d, 'switch', '-q', 'main'); put(d, 'app.js', 'main\n'); commit(d); tryGit(d, 'cherry-pick', 'other~1', 'other'); put(d, 'app.js', 'done\n'); git(d, 'add', 'app.js'); git(d, 'commit', '-qm', 'r'); put(d, 'c.js', 'c\n'); assert.match(git(d, 'status'), /[Cc]herry-pick.*in progress/); }, koRe('home.midway')],
  ['stash를 꺼내다 남은 충돌', d => { put(d, 'app.js', 'st\n'); git(d, 'stash', '-q'); put(d, 'app.js', 'newer\n'); commit(d); assert.notEqual(tryGit(d, 'stash', 'apply').status, 0); }, koRe('home.midway')],
  ['main을 다른 폴더가 씀', d => { git(d, 'worktree', 'add', '-q', join(tmp, `main-at-${n}`), 'main'); }, koRe('home.elsewhere')],
  ['sparse checkout', d => { put(d, 'docs/a.md', 'a\n'); put(d, 'src/a.js', 'a\n'); commit(d); git(d, 'sparse-checkout', 'set', 'src'); }, /sparse checkout/],
  ['assume-unchanged로 숨긴 파일', d => { git(d, 'update-index', '--assume-unchanged', 'app.js'); put(d, 'app.js', '숨김\n'); }, /assume-unchanged/],
  ...[['하위 모듈에서 고친 파일', s => put(s, 'app.js', 'edited\n')], ['하위 모듈의 새 파일', s => put(s, 'new.js', 'n\n')]].map(([t, edit]) => [t, d => { git(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo(), 'sub'); commit(d); edit(join(d, 'sub')); }, koRe('home.submodule')]),
]) test(`[R4] ${name}: 옮기지 않고 까닭을 말한다`, () => { const d = conflicting(); make(d); refuses(d, why); });

test('[R4] 저장소가 아닌 폴더, 커밋이 없는 저장소, 작업 폴더는 옮기지 않는다', () => {
  const plain = join(tmp, 'plain'), empty = join(tmp, 'empty'); mkdirSync(plain); mkdirSync(empty); git(empty, 'init', '-q', '-b', 'main'); put(empty, 'a', 'a');
  for (const d of [plain, empty]) assert.throws(() => moveHome(d), koRe('home.noGit'));
  assert.equal(read(empty, 'a'), 'a');
  const d = repo(), side = join(tmp, 'side'); git(d, 'worktree', 'add', '-qb', 'feat/side', side); put(side, 'app.js', '2\n'); refuses(side, koRe('home.noGit'));
});

// ---------- [R6] 받기 ----------
function behind(change = d => put(d, 'app.js', 'remote\n')) {
  const d = repo({ 'app.js': '1\n', 'other.js': '1\n' }), bare = join(tmp, `origin-${n}.git`), side = join(tmp, `push-${n}`);
  git(tmp, 'init', '-q', '--bare', bare); git(d, 'remote', 'add', 'origin', bare); git(d, 'push', '-q', 'origin', 'main');
  git(d, 'worktree', 'add', '-qb', 'feat/push', side); change(side); commit(side, '원격'); git(side, 'push', '-q', 'origin', 'HEAD:main');
  git(d, 'remote', 'set-url', 'origin', '/nonexistent'); forget(); return { d, side, to: git(side, 'rev-parse', 'HEAD') };
}
test('[R6] 받기: 알려진 origin/main까지 앞으로만 간다. 네트워크에 닿지 않고, 겹치지 않는 안 한 변경은 남는다', async () => {
  const { d, to } = behind(); put(d, 'other.js', 'editing\n'); put(d, 'mine.js', 'm\n');
  assert.equal((await homeNow(d)).behind, 1);
  assert.deepEqual(pullHome(d), { n: 1 });
  assert.deepEqual([git(d, 'rev-parse', 'HEAD'), read(d, 'app.js'), read(d, 'other.js'), read(d, 'mine.js')], [to, 'remote\n', 'editing\n', 'm\n']);
  assert.deepEqual(pullHome(d), { n: 0 });
});
for (const [name, change, mine, why] of [
  ['갈라졌을 때', undefined, d => { put(d, 'local.js', 'l\n'); commit(d); }, koRe('home.apart')],
  ['안 한 변경과 겹칠 때', undefined, d => put(d, 'app.js', 'editing\n'), koRe('err.mergeDirty')],
  ['스테이지한 변경과 겹칠 때', undefined, d => { put(d, 'app.js', 'staged\n'); git(d, 'add', 'app.js'); }, Error],
  ['새 파일과 겹칠 때', d => put(d, 'add.js', 'remote\n'), d => put(d, 'add.js', 'mine\n'), koRe('err.mergeDirty')],
  ['무시한 파일과 겹칠 때', d => put(d, '.env', 'remote\n'), d => { appendFileSync(join(d, '.git/info/exclude'), '.env\n'); put(d, '.env', 'mine\n'); }, Error],
  ['원래 폴더가 main이 아닐 때', undefined, d => onBranch(d, 'feat/x'), koRe('home.noBase')],
]) test(`[R6] 받기를 하지 않는다: ${name}`, () => { const { d } = behind(change); mine(d); forget(); const was = snap(d); assert.throws(() => pullHome(d), why); assert.deepEqual(snap(d), was); });

// ---------- [R4·R5·R7] 채팅 ----------
let k = 0;
function room(cwd, more = {}, mode = 'solo') {
  const id = `room-${++k}`, dir = join(ROOT, id), st = R.createRoom(dir, { title: `채팅 ${k}`, cwd, mode, with: mode === 'solo' ? 'claude' : 'claude,codex', timeout: 20 });
  st.members[0].sessionId = 'S-old'; R.saveState(dir, { ...st, ...more }); R.appendHistory(dir, [], { kind: 'user', text: '해 줘' }); R.touchRoom(dir); return { id, dir };
}
const drop = (...rooms) => rooms.forEach(r => rmSync(r.dir, { recursive: true, force: true })); // 다음 시험의 목록에 남지 않게
const agent = (id, cwd, state = 'done', title = id) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state, worktreeId: `r::${cwd}`, repo: cwd.split('/').at(-1), hostId: 'local', title, lastAssistantMessage: '네', updatedAt: 1 });
async function talk(r, text = '이어서') {
  const from = existsSync(LOG) ? read(tmp, 'calls.jsonl').split('\n').length - 1 : 0;
  R.postToInbox(r.dir, text);
  const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', r.dir], { env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, LYCAO_LIVE_IDLE: '0' }, stdio: 'ignore' });
  const t = setTimeout(() => p.kill('SIGKILL'), 30_000); await new Promise(done => p.on('close', done)); clearTimeout(t);
  const calls = existsSync(LOG) ? read(tmp, 'calls.jsonl').trim().split('\n').slice(from).map(JSON.parse) : [];
  const log = R.loadHistory(r.dir); assert.ok(log.some(e => e.kind === 'ai'), JSON.stringify(log));
  return { st: R.loadState(r.dir), log, calls };
}

for (const [name, busy] of [
  ['lycao 채팅이 답하는 중', d => { const r = room(d); R.saveState(r.dir, { ...R.loadState(r.dir), status: 'running' }); writeFileSync(join(r.dir, 'room.lock'), String(process.pid)); return () => drop(r); }],
  ['다른 앱의 채팅이 일하는 중', d => { orca([agent('o-w', d, 'working')]); return () => orca(); }],
  ['다른 앱의 채팅이 답을 기다림', d => { orca([agent('o-b', d, 'blocked')]); return () => orca(); }],
]) test(`[R4] ${name}이면 옮기지 않는다`, async () => {
  const d = onBranch(repo()); put(d, 'app.js', '2\n'); const undo = busy(d);
  try {
    const was = snap(d), said = [];
    assert.match((await homeView(d)).stop ?? '', koRe('home.busy'));
    await assert.rejects(toMain(d, { say: async id => said.push(id) }), koRe('home.busy'));
    assert.deepEqual([snap(d), said], [was, []]);
  } finally { undo(); }
});

test('[R5] 원래 폴더의 채팅만 옮겨 간다: 첫 lycao 채팅은 옮긴 폴더, 나머지는 거기서 갈라 자기 폴더. 다른 앱에는 말하고 못 보내면 알린다', async () => {
  const d = onBranch(repo()), other = onBranch(repo(), 'feat/other'), side = join(tmp, `side-${++n}`); git(d, 'worktree', 'add', '-qb', 'feat/side', side);
  put(d, 'app.js', '2\n'); put(d, 'new.js', 'n\n');
  const name = git(d, 'branch', '--show-current'), a = room(d), b = room(d), inTree = room(side), away = room(other);
  orca([agent('o-home', d), agent('o-fail', d, 'done', '못 받는 채팅'), agent('o-tree', side, 'working'), agent('o-away', other, 'working')]);
  try {
    const view = await homeView(d); assert.equal(view.stop, null); assert.equal(view.talks.length, 4);
    const said = [], r = await toMain(d, { say: async (id, text) => { if (id === 'o-fail') throw new Error('x'); said.push([id, text]); } });
    orca();
    const path = r.path.replace(/^~/, process.env.HOME);
    assert.deepEqual([r.branch, r.base, r.failed], [name, 'main', ['못 받는 채팅']]);
    assert.deepEqual(said.map(x => x[0]), ['o-home']); assert.ok(said[0][1].includes(r.path) && said[0][1].includes(name));
    clean(d);
    const got = [await talk(a), await talk(b)], first = got.filter(g => g.st.cwd === path), rest = got.filter(g => g.st.cwd !== path);
    assert.deepEqual([first.length, rest.length], [1, 1]);
    assert.equal(first[0].st.worktree.branch, name);
    const own = rest[0].st; assert.ok(own.cwd.startsWith(join(ROOT, 'worktrees')) && own.cwd !== d); assert.notEqual(own.worktree.branch, name);
    assert.equal(git(own.cwd, 'rev-parse', 'HEAD'), git(path, 'rev-parse', 'HEAD')); assert.deepEqual([read(own.cwd, 'app.js'), read(own.cwd, 'new.js')], ['2\n', 'n\n']);
    for (const g of got) { assert.ok(g.calls.every(c => c.cwd === g.st.cwd), 'AI가 옮긴 폴더에서 돈다'); assert.ok(g.calls[0].args.includes('--fork-session') && g.calls[0].args.includes('S-old'), '하던 대화를 잇는다'); }
    clean(d);
    for (const [x, cwd] of [[inTree, side], [away, other]]) { const g = await talk(x); assert.equal(g.log.some(e => e.event === 'adopted' && /기본 브랜치로 돌려서/.test(e.text)), false); if (x === inTree) assert.deepEqual([g.st.cwd, g.st.worktree ?? null], [cwd, null]); }
    assert.equal(git(other, 'branch', '--show-current'), 'feat/other');
  } finally { orca(); drop(a, b, inTree, away); }
});

test('[R5·R8] 하위 폴더의 채팅은 옮긴 폴더의 같은 하위 폴더에서 이어 간다. tell을 끄면 다른 앱에는 말하지 않는다', async () => {
  const d = onBranch(repo({ 'web/a.js': '1\n' })), at = join(d, 'web'); put(d, 'web/a.js', '2\n');
  const a = room(at); orca([agent('o-sub', at)]);
  try {
    const said = [], r = await toMain(at, { tell: false, say: async id => said.push(id) }); orca(); assert.deepEqual(said, []);
    const g = await talk(a); assert.equal(g.st.cwd, join(r.path.replace(/^~/, process.env.HOME), 'web')); assert.equal(read(g.st.cwd, 'a.js'), '2\n'); clean(d);
  } finally { orca(); drop(a); }
});

test('[R7] 원래 폴더에서 바로 일하던 lycao 채팅은 다음 말에 자기 작업 폴더로 옮긴다 (하위 폴더도)', async () => {
  const d = repo({ 'web/a.js': '1\n' }); put(d, 'web/a.js', '하던 것\n'); const was = work(d), a = room(d), sub = room(join(d, 'web'));
  try {
    for (const [r, tail] of [[a, ''], [sub, 'web']]) {
      const g = await talk(r);
      assert.equal(g.st.cwd, join(g.st.worktree.path, tail)); assert.equal(g.st.worktree.repo, d); assert.ok(g.st.worktree.path.startsWith(join(ROOT, 'worktrees')));
      assert.equal(read(g.st.worktree.path, 'web/a.js'), '하던 것\n'); assert.ok(g.calls.every(c => c.cwd === g.st.cwd));
      const again = await talk(r); assert.equal(again.st.cwd, g.st.cwd, '한 번만 옮긴다');
    }
    assert.deepEqual(work(d), was);
  } finally { drop(a, sub); }
});

test('[R7] 넘겨받아 사용자가 고른 폴더에 있는 채팅과 이미 있는 워크트리의 채팅은 그대로 둔다', async () => {
  const d = repo(), side = join(tmp, `side-${++n}`); git(d, 'worktree', 'add', '-qb', 'feat/side', side);
  const handed = room(d, { from: { chat: 'room-old', fresh: true, file: '/x/history.jsonl', start: 0 } }), tree = room(side);
  try {
    for (const [r, cwd] of [[handed, d], [tree, side]]) { const g = await talk(r); assert.deepEqual([g.st.cwd, g.st.worktree ?? null], [cwd, null]); }
  } finally { drop(handed, tree); }
});

// 새 요구 R10: 원래 폴더인지로 가른다. 원래 폴더가 보는 브랜치는 상관없다
for (const [name, at] of [['feat/… 브랜치', d => onBranch(d, `feat/direct-${n}`)], ['브랜치 없이 커밋만 꺼낸 상태', d => git(d, 'switch', '-q', '--detach')]])
  test(`원래 폴더가 ${name}여도 거기서 바로 일하던 채팅은 다음 말에 자기 작업 폴더로 옮긴다`, async () => {
    const d = repo(); at(d); put(d, 'app.js', '하던 것\n'); const was = [work(d), git(d, 'rev-parse', '--abbrev-ref', 'HEAD')], a = room(d);
    try {
      const g = await talk(a);
      assert.equal(g.log.filter(e => e.event === 'adopted').length, 1);
      assert.deepEqual([g.st.cwd, g.st.worktree.repo], [g.st.worktree.path, d]);
      assert.ok(g.st.cwd.startsWith(join(ROOT, 'worktrees')) && g.calls.every(c => c.cwd === g.st.cwd));
      assert.equal(read(g.st.cwd, 'app.js'), '하던 것\n');
      assert.deepEqual([work(d), git(d, 'rev-parse', '--abbrev-ref', 'HEAD')], was, '원래 폴더는 그대로');
    } finally { drop(a); }
  });

test('따로 만든 워크트리가 main을 보고 있어도 그 폴더의 채팅은 옮기지 않는다', async () => {
  const d = onBranch(repo(), 'feat/home-side'), side = join(tmp, `main-side-${++n}`); git(d, 'worktree', 'add', '-q', side, 'main'); const a = room(side);
  try {
    const g = await talk(a);
    assert.deepEqual([g.st.cwd, g.st.worktree ?? null, g.log.filter(e => e.event === 'adopted').length], [side, null, 0]);
  } finally { drop(a); }
});

test('저장소가 아닌 폴더의 채팅은 옮기지 않는다', async () => {
  const plain = join(tmp, 'plain-chat'); mkdirSync(plain); const a = room(plain);
  try {
    const g = await talk(a);
    assert.deepEqual([g.st.cwd, g.st.worktree ?? null, g.log.filter(e => e.event === 'adopted').length], [plain, null, 0]);
  } finally { drop(a); }
});
