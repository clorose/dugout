// 열린 채팅이 없는 워크트리를 저절로 지우기: 잃을 것이 있거나 쓰는 중이면 지우지 않는다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-sw-'))), ROOT = join(tmp, 'rooms');
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
for (const d of [process.env.HOME, ROOT]) mkdirSync(d, { recursive: true });
const { sweepTrees, sweptTrees, removeTree, REST_MS } = await import('../lib/tree-sweep.mjs'), { setTimes } = await import('../lib/tags.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), write = (d, f, t = 'x') => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
let n = 0;
function repo() {
  const home = join(tmp, `repo-${++n}`), at = b => join(tmp, `wt-${n}`, b); mkdirSync(home); git(home, 'init', '-q', '-b', 'main'); for (const f of ['a.js', 'b.js', 'c.js']) write(home, f); write(home, '.gitignore', 'node_modules/\n.env\nmemo.txt\n'); write(home, '.env', 'A=1'); git(home, 'add', '.'); git(home, 'commit', '-qm', 'x');
  return { home, at, add: (b, ...a) => { git(home, 'worktree', 'add', '-q', ...(a.length ? a : ['-b', b]), at(b)); return at(b); } };
}
const later = () => Date.now() + REST_MS + 60_000, none = async () => ['/'], sweep = (r, o = {}) => sweepTrees([r.home], { now: later(), inUse: none, ...o });

test('잃을 것이 없는 워크트리만 지우고, 브랜치와 원래 폴더는 그대로 둔다', async () => {
  const r = repo(), clean = r.add('clean'); write(clean, 'node_modules/x/i.js'); write(clean, '.env', 'A=1'); // 다시 만들 수 있는 것, 원래 폴더에 똑같이 있는 것
  const keep = { dirty: r.add('dirty'), fresh: r.add('newfile'), ahead: r.add('ahead'), memo: r.add('memo'), env: r.add('env'), locked: r.add('locked'), loose: r.add('loose', '--detach'), part: r.add('part') };
  write(keep.dirty, 'a.js', 'y'); write(keep.fresh, 'new.js'); write(keep.ahead, 'z.js'); git(keep.ahead, 'add', '.'); git(keep.ahead, 'commit', '-qm', 'y'); write(keep.memo, 'memo.txt'); write(keep.env, '.env', 'A=2'); git(r.home, 'worktree', 'lock', keep.locked); write(keep.loose, 'q.js'); git(keep.loose, 'add', '.'); git(keep.loose, 'commit', '-qm', 'q');
  rmSync(join(keep.part, 'a.js')); // 하나만 지운 것은 사용자가 한 일이다
  const gone = r.add('gone'); for (const f of ['a.js', 'b.js', 'c.js']) rmSync(join(gone, f)); // 임시 폴더에서 파일이 사라졌다
  assert.deepEqual((await sweep(r)).map(x => x.branch).sort(), ['clean', 'gone']); assert.equal(existsSync(clean) || existsSync(gone), false);
  for (const [k, p] of Object.entries(keep)) assert.ok(existsSync(p), k);
  assert.ok(git(r.home, 'branch', '--list', 'clean')); assert.equal(git(r.home, 'status', '--porcelain'), ''); assert.deepEqual(sweptTrees(r.home).map(x => x.branch).sort(), ['clean', 'gone']);
});

test('방금 만들었거나, 채팅·세션·프로그램이 쓰거나, 설정을 껐으면 지우지 않는다', async () => {
  const r = repo(), p = r.add('one'), still = async (o, why) => { assert.deepEqual(await sweep(r, o), [], why); assert.ok(existsSync(p), why); };
  await still({ now: Date.now() }, '방금 만듦'); await still({ open: [p] }, '열린 채팅'); await still({ inUse: async () => [join(p, 'sub')] }, '그 폴더의 프로그램'); await still({ inUse: async () => null }, '프로그램을 못 읽음');
  write(join(ROOT, 'old'), 'state.json', JSON.stringify({ cwd: p })); await still({}, '목록에서 빠진 오래된 채팅'); write(join(ROOT, 'old'), 'state.json', '{깨짐'); await assert.rejects(sweep(r)); assert.ok(existsSync(p)); rmSync(join(ROOT, 'old'), { recursive: true });
  setTimes({ tree: 0 }); await still({}, '끔'); setTimes({ tree: 1 }); assert.equal((await sweep(r)).length, 1);
});

test('줄에서 지우면 남은 변경이 있어도 지우고 커밋은 남긴다. 목록에 없는 폴더는 거절한다', async () => {
  const r = repo(), p = r.add('ahead'); write(p, 'z.js'); git(p, 'add', '.'); git(p, 'commit', '-qm', 'y'); write(p, 'a.js', 'y'); const tip = git(p, 'rev-parse', 'HEAD');
  const l = r.add('loose', '--detach'); write(l, 'q.js'); git(l, 'add', '.'); git(l, 'commit', '-qm', 'q'); const loose = git(l, 'rev-parse', 'HEAD');
  for (const x of [r.home, tmp, join(tmp, 'none')]) await assert.rejects(removeTree(r.home, x)); await assert.rejects(removeTree(r.home, p, [p])); assert.ok(existsSync(p) && existsSync(r.home));
  await removeTree(r.home, p); assert.equal(existsSync(p), false); assert.equal(git(r.home, 'rev-parse', 'ahead'), tip);
  const { branch } = await removeTree(r.home, l); assert.equal(git(r.home, 'rev-parse', branch), loose);
});
