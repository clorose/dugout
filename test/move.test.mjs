// 옛 데이터 폴더와 작업 폴더 옮기기 (lib/move-root.mjs, lib/move-trees.mjs). 임시 홈과 버려도 되는 저장소만 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-move-')));
const ROOT = join(tmp, 'rooms');
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: '테스트', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: '테스트', GIT_COMMITTER_EMAIL: 'test@example.com' });
for (const k of ['DUGOUT_ROOT', 'AI_DEBATE_ROOT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[k];
for (const d of [process.env.HOME, ROOT]) mkdirSync(d, { recursive: true });
const { INDEX, createRoom, loadState, postToInbox, saveState } = await import('../lib/room.mjs');
const { discardWorktree, idleWorktrees } = await import('../lib/worktree.mjs');
const { moveTrees } = await import('../lib/move-trees.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const repo = (at = join(tmp, `r${Math.random()}`, 'shop')) => { mkdirSync(at, { recursive: true }); git(at, 'init', '-q', '-b', 'main'); writeFileSync(join(at, 'a.txt'), '처음\n'); git(at, 'add', '-A'); git(at, 'commit', '-qm', '처음'); return at; };
// 예전 방식으로 만든 채팅: <ROOT>/.worktrees/<방 ID>
function oldChat(shop, id, branch, root = ROOT, name = id) {
  const path = join(root, '.worktrees', name); git(shop, 'worktree', 'add', '-q', '-b', branch, path); writeFileSync(join(path, 'new.txt'), '커밋 안 한 것\n');
  const dir = join(root, id), st = createRoom(dir, { title: '채팅', with: 'claude', mode: 'solo', cwd: path });
  st.worktree = { repo: shop, path, branch, base: git(shop, 'rev-parse', 'HEAD'), sub: '', carried: {} }; st.members[0].sessionId = 'sess-1'; saveState(dir, st);
  return { dir, path };
}
const free = { inUse: async () => ['/'] };

test('작업 폴더: 프로젝트/브랜치 자리로 옮기고, 커밋 안 한 파일과 세션이 그대로고, 옛 자리는 링크로 열린다', async () => {
  const shop = repo(), id = '2026-12-23-05-39-이전-인수인계', { dir, path } = oldChat(shop, id, 'rosy-alpaca');
  const mark = join(INDEX, id), was = new Date('2026-12-24T00:00:00Z'); utimesSync(mark, was, was);
  assert.equal(await moveTrees(free), 1);
  const st = loadState(dir), to = join(ROOT, 'worktrees', 'shop', 'rosy-alpaca');
  assert.deepEqual([st.cwd, st.worktree.path, st.worktree.branch, st.worktree.repo, st.members[0].sessionId], [to, to, 'rosy-alpaca', shop, 'sess-1']);
  assert.equal(git(to, 'status', '--porcelain'), '?? new.txt'); assert.equal(git(to, 'branch', '--show-current'), 'rosy-alpaca');
  assert.ok(lstatSync(path).isSymbolicLink()); assert.equal(readFileSync(join(path, 'new.txt'), 'utf8'), '커밋 안 한 것\n');
  assert.equal(statSync(mark).mtimeMs, was.getTime()); assert.ok(!existsSync(join(dir, 'room.lock')));
  assert.deepEqual(await idleWorktrees(shop), []); // 채팅이 있는 폴더라서 남은 폴더로 세지 않는다
  assert.equal(await moveTrees(free), 0);
  discardWorktree(st.worktree); assert.ok(!existsSync(to) && !lstatSync(path, { throwIfNoEntry: false }));
});

test('작업 폴더: 이름이 방 ID가 아닌 폴더도 채팅이 쓰는 것이면 옮기고, 채팅이 없는 폴더는 그대로 둔다', async () => {
  const shop = repo(), { dir, path } = oldChat(shop, '2026-12-28-home', 'feat/drop-map', ROOT, 'home-20261228012348-feat-drop-map'), alone = join(ROOT, '.worktrees', 'alone'); git(shop, 'worktree', 'add', '-q', '--detach', alone);
  assert.equal(await moveTrees(free), 1); assert.equal(loadState(dir).cwd, join(ROOT, 'worktrees', 'shop', 'feat-drop-map'));
  assert.ok(lstatSync(path).isSymbolicLink() && lstatSync(alone).isDirectory());
});

test('작업 폴더: 브랜치 이름에 날짜나 한글이 있으면 두 단어 이름을 새로 뽑고 브랜치는 그대로 둔다', async () => {
  const shop = repo();
  for (const [i, b] of ['task/2026-12-24-abc', '한글-작업'].entries()) {
    const { dir } = oldChat(shop, `2026-12-25-room-${i}`, b); assert.equal(await moveTrees(free), 1);
    const wt = loadState(dir).worktree; assert.match(wt.path, /\/worktrees\/shop\/[a-z]+-[a-z]+$/); assert.equal(git(wt.path, 'branch', '--show-current'), b);
  }
});

test('작업 폴더: 메시지가 와 있거나, 프로세스가 켜져 있거나, 그 폴더에서 다른 것이 돌면 옮기지 않는다', async () => {
  const shop = repo(), a = oldChat(shop, 'busy-inbox', 'inbox-one'), b = oldChat(shop, 'busy-lock', 'lock-one'), c = oldChat(shop, 'busy-server', 'server-one');
  postToInbox(a.dir, '이어서 해 줘'); writeFileSync(join(b.dir, 'room.lock'), String(process.ppid));
  assert.equal(await moveTrees({ inUse: async () => [join(c.path, 'web')] }), 0);
  assert.equal(await moveTrees({ inUse: async () => null }), 0); // 무엇이 도는지 모르면 하지 않는다
  for (const x of [a, b, c]) assert.ok(lstatSync(x.path).isDirectory() && loadState(x.dir).cwd === x.path);
  rmSync(join(b.dir, 'room.lock')); rmSync(join(a.dir, 'inbox'), { recursive: true }); mkdirSync(join(a.dir, 'inbox')); assert.equal(await moveTrees(free), 3);
});

test('작업 폴더: 방에 적지 못하면 폴더를 제자리로 되돌린다', async () => {
  const shop = repo(), { dir, path } = oldChat(shop, 'cannot-save', 'back-again');
  mkdirSync(join(dir, `.state.${process.pid}.tmp`)); // 저장할 임시 파일 자리를 막는다
  assert.equal(await moveTrees(free), 0);
  assert.ok(lstatSync(path).isDirectory()); assert.equal(loadState(dir).cwd, path); assert.equal(git(path, 'branch', '--show-current'), 'back-again'); assert.ok(!existsSync(join(ROOT, 'worktrees', 'shop', 'back-again')));
});

// ---------- 데이터 폴더 ----------
const run = (home, code, env = {}) => {
  const clean = { ...process.env, HOME: home, ...env }; if (!env.LYCAO_ROOT) delete clean.LYCAO_ROOT;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: clean, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout;
};
const url = f => JSON.stringify(new URL(`../lib/${f}`, import.meta.url).href);
const MOVE = `await import(${url('move-root.mjs')}); const m = await import(${url('room.mjs')});`;
const newHome = () => mkdtempSync(join(tmp, 'home-'));

test('데이터 폴더: ~/.dugout을 ~/.lycao로 옮기고, 옛 경로와 방에 적힌 옛 경로가 새 폴더로 열리고, git도 워크트리를 찾는다', () => {
  const home = newHome(), old = join(home, '.dugout'), shop = repo(join(home, 'dev', 'shop')); mkdirSync(old);
  const { path } = oldChat(shop, 'room-a', 'calm-fox', old); execFileSync('ln', ['-s', old, join(home, '.ai-debate')]);
  const st = JSON.parse(run(home, `${MOVE} process.stdout.write(JSON.stringify({ root: m.ROOT, st: m.loadState(m.ROOT + '/room-a') }))`)), now = join(home, '.lycao');
  assert.equal(st.root, now); assert.deepEqual([st.st.cwd, st.st.worktree.path, st.st.worktree.repo], [join(now, '.worktrees', 'room-a'), join(now, '.worktrees', 'room-a'), shop]);
  assert.ok(lstatSync(now).isDirectory() && lstatSync(old).isSymbolicLink()); for (const p of [path, join(home, '.ai-debate', '.worktrees', 'room-a')]) assert.ok(existsSync(join(p, 'new.txt')));
  assert.match(git(shop, 'worktree', 'list'), /\/\.lycao\/\.worktrees\/room-a /); assert.equal(git(st.st.cwd, 'status', '--porcelain'), '?? new.txt');
  // 데이터 폴더를 옮긴 뒤 작업 폴더까지 이어서 옮긴다
  run(home, `${MOVE} const t = await import(${url('move-trees.mjs')}); if (await t.moveTrees({ inUse: async () => [] }) !== 1) process.exit(1)`);
  assert.ok(existsSync(join(now, 'worktrees', 'shop', 'calm-fox', 'new.txt')) && existsSync(join(path, 'new.txt')));
});

test('데이터 폴더: ~/.duggle도 옮긴다. 불러오기만 하는 모듈, 환경 변수로 정한 폴더, 이미 있는 ~/.lycao는 건드리지 않는다', () => {
  const root = `${MOVE} process.stdout.write(m.ROOT)`, a = newHome(); mkdirSync(join(a, '.duggle')); assert.equal(run(a, root), join(a, '.lycao')); assert.ok(lstatSync(join(a, '.duggle')).isSymbolicLink());
  const b = newHome(); mkdirSync(join(b, '.dugout')); run(b, `await import(${url('room.mjs')})`); run(b, root, { LYCAO_ROOT: join(b, 'other') }); assert.ok(lstatSync(join(b, '.dugout')).isDirectory());
  mkdirSync(join(b, '.lycao')); assert.equal(run(b, root), join(b, '.lycao')); assert.ok(lstatSync(join(b, '.dugout')).isDirectory());
  const c = newHome(); assert.equal(run(c, root), join(c, '.lycao')); assert.ok(!existsSync(join(c, '.lycao')));
});
