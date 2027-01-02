// 백그라운드 작업이 도는 채팅을 머지하기 (lib/engine.mjs의 liveTree, lib/room.mjs의 tree). 진짜 debate.mjs에 가짜 claude를 붙인다. AI는 부르지 않는다.   node --test
// 근거: 사용자가 정한 것: 백그라운드로 돌리던 명령이 있으면 끄지 않고 머지하고, 켜진 프로세스도 새 워크트리 정보를 갖는다. 없으면 전처럼 끈다. 적어 둔 것이 나중에 옛 정보로 되돌리지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-mlive-'))), root = join(tmp, 'root'), bin = join(tmp, 'bin'), LOG = join(tmp, 'log'); for (const d of [root, bin, join(tmp, 'home')]) mkdirSync(d);
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), PATH: `${bin}:${process.env.PATH}`, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
// "뒤에서"가 든 말이면 명령을 백그라운드로 돌려 놓고 답한다
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
require(${JSON.stringify(fileURLToPath(new URL('_live-cli.cjs', import.meta.url)))})(process.argv.slice(2), async ({ prompt }) => { if (prompt.includes('#뒤에서')) { const c = require('child_process').spawn('sleep', ['120'], { stdio: 'ignore' }); process.on('exit', () => c.kill()); process.on('SIGTERM', () => process.exit(0)); require('fs').writeFileSync(${JSON.stringify(LOG)}, String(c.pid)); console.log(JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep', start_time: 5 }] })); } return '답'; }) || process.exit(1);
`, { mode: 0o755 });
const { mergeOrAsk } = await import('../lib/conflict.mjs'), E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs'), kids = [];
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
test.after(async () => { for (const p of kids) p.kill('SIGTERM'); await new Promise(r => setTimeout(r, 500)); for (const p of kids) p.kill('SIGKILL'); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const until = async (ok, what, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
let n = 0;
function room() {
  const src = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a\n'); git(src, 'add', '-A'); git(src, 'commit', '-qm', '처음');
  const { dir } = E.openRoom({ key: `k${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title: 't', task: true }), cwd = R.loadState(dir).cwd, said = [];
  const launch = (...a) => { const p = spawn(process.execPath, a, { env: { ...process.env, LYCAO_LIVE_IDLE: '60000' }, stdio: 'ignore' }); kids.push(p); return p; }, ais = () => R.loadHistory(dir).filter(e => e.kind === 'ai').length, rest = () => R.lockHolder(dir) && !R.isBusy(dir);
  return { src, dir, cwd, said, launch, commit: f => { writeFileSync(join(cwd, f), 'x\n'); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', f); }, merge: () => mergeOrAsk(dir, { title: 'x' }, { send: (d, t) => said.push(t) }),
    base: () => R.loadState(dir).worktree.base, head: () => git(src, 'rev-parse', 'HEAD'), left: () => readdirSync(join(dir, 'control')).filter(f => f.includes('-tree-')),
    start: async text => { R.postToInbox(dir, text); launch(fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir); await until(() => ais() === 1 && rest(), '첫 답'); }, say: async text => { const was = ais(); R.postToInbox(dir, text); await until(() => ais() > was && rest(), '다음 답'); } };
}
// 머지한 것이 들어갔고, 다음에 누가 적어 둔 것을 읽어도 새 정보 그대로다
function settled(c, f) { assert.ok(existsSync(join(c.src, f)), f); assert.equal(c.base(), c.head()); }

test('백그라운드 작업이 있으면 켜진 프로세스와 그 작업을 끄지 않고 머지하고, 그 프로세스가 다시 저장해도 새 워크트리 정보가 남는다', async () => {
  // [L1·EP] [Seq] 두 번 이어서 머지한다
  const c = room(); await c.start('#뒤에서 돌려'); await until(() => R.loadState(c.dir).tasks?.length === 1, '뒤에서 도는 것'); const pid = R.lockHolder(c.dir), job = Number(readFileSync(LOG, 'utf8')), old = c.base();
  for (const f of ['b.txt', 'c.txt']) { c.commit(f); const r = await c.merge(); assert.deepEqual([r.ok, r.asked], [true, undefined], r.error); assert.equal(R.lockHolder(c.dir), pid); assert.ok(alive(job), '돌리던 명령'); settled(c, f); assert.notEqual(c.base(), old); assert.deepEqual(c.left(), []); await c.say('이어서 해'); settled(c, f); }
  assert.equal(R.lockHolder(c.dir), pid); assert.equal(R.loadHistory(c.dir).filter(e => e.event === 'merge').length, 2); assert.equal(await R.releaseIdle(c.dir), true); settled(c, 'c.txt'); // 꺼지면서 저장한 것도
});
test('백그라운드 작업이 없으면 전처럼 켜진 프로세스를 끄고 머지한다', async () => {
  // [L3·Neg]
  const c = room(); await c.start('안녕'); const pid = R.lockHolder(c.dir); c.commit('b.txt'); const r = await c.merge(); assert.equal(r.ok, true, r.error); assert.equal(R.lockHolder(c.dir), null); assert.ok(!alive(pid)); settled(c, 'b.txt'); assert.deepEqual(c.left(), []);
});

// 새 정보를 모르는 프로세스. how = 'old'면 옛 상태를 되풀이해 저장하고 꺼질 때도 저장한다. 'busy'면 적어 둔 것을 보자마자 일을 시작한다
const fake = join(tmp, 'holder.mjs'); writeFileSync(fake, `import { readdirSync } from 'node:fs'; import { join } from 'node:path'; const R = await import(${JSON.stringify(new URL('../lib/room.mjs', import.meta.url).href)}), [dir, how] = process.argv.slice(2);
const st = R.loadState(dir); R.acquireLock(dir); Object.assign(st, { status: 'idle', tasks: [{ id: 'b1', what: 'sleep', at: 1 }] }); R.saveState(dir, st); setInterval(() => { if (how === 'busy' && readdirSync(join(dir, 'control')).length) st.status = 'running'; R.saveState(dir, st); }, 100);
process.on('SIGTERM', () => { st.status = 'idle'; R.saveState(dir, st); R.releaseLock(dir); process.exit(0); });
`);
test('새 정보를 받을 줄 모르는 예전 프로세스면 끄고 새 정보를 적으며, 나중에 되돌리는 것을 남기지 않는다', async () => {
  // [L2·EP·invalid]
  const c = room(); c.launch(fake, c.dir, 'old'); await until(() => R.lockHolder(c.dir) && R.loadState(c.dir).tasks?.length, '예전 프로세스'); c.commit('b.txt'); const r = await c.merge(); assert.equal(r.ok, true, r.error); assert.equal(R.lockHolder(c.dir), null); settled(c, 'b.txt');
  c.commit('c.txt'); await c.merge(); settled(c, 'c.txt'); R.applyControlIfIdle(c.dir); settled(c, 'c.txt'); assert.deepEqual(c.left(), []);
});
test('적어 둔 것을 읽지 못하고 프로세스가 죽은 뒤 다시 머지해도, 남은 것이 옛 정보로 되돌리지 않는다', async () => {
  // [Seq] [Fault] 머지 → 일하다 죽음 → 다시 머지 → 남은 것을 읽음
  const c = room(), p = c.launch(fake, c.dir, 'busy'); await until(() => R.lockHolder(c.dir) && R.loadState(c.dir).tasks?.length, '켜진 프로세스'); c.commit('b.txt'); const r = await c.merge(); assert.equal(r.ok, true, r.error); p.kill('SIGKILL'); await until(() => !R.lockHolder(c.dir), '죽음');
  c.commit('c.txt'); await c.merge(); settled(c, 'c.txt'); R.applyControlIfIdle(c.dir); settled(c, 'c.txt');
});
