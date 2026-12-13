// 레포의 개발 서버 테스트.   node --test
// 가짜 홈의 가짜 레포에서 진짜 서버를 켜고 끈다. 사용자의 서버는 건드리지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-srv-')));
process.env.HOME = tmp; process.env.DUGOUT_ROOT = join(tmp, '.dugout'); process.env.DUGOUT_PROJECTS = join(tmp, 'dev');
const SERVER = "import http from 'node:http'; const s = http.createServer((q, r) => r.end('ok')); s.listen(0, '127.0.0.1', () => console.log('listening', s.address().port));";
const pkg = (dir, dev = 'node s.mjs') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', packageManager: 'npm@10.0.0', scripts: { dev } })); writeFileSync(join(dir, 's.mjs'), SERVER); };
const shop = join(tmp, 'dev', 'shop'), git = (...a) => execFileSync('git', ['-C', shop, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
pkg(join(shop, 'web')); pkg(join(shop, 'api')); pkg(join(tmp, 'dev', 'broken'), 'node -e "console.log(\'no db\');process.exit(3)"');
git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x');
const m = await import('../lib/servers.mjs');
const list = async () => { await m.runningServers({ fresh: true }); return m.serversOf('shop'); };
const until = async f => { for (let i = 0; i < 60; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } assert.fail('기다려도 안 됨'); };
const find = (name, on) => until(async () => (await list()).find(s => s.name === name && s.on === on && !s.starting));
const kids = [];
test.after(async () => { for (const s of await list()) if (s.on || s.starting) await m.stopServer('shop', s.id).catch(() => {}); for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} rmSync(tmp, { recursive: true, force: true }); });

test('레포의 서버를 찾아 켜고, 로그를 보고, 끈다. 옆 서버는 그대로 둔다', async () => {
  assert.deepEqual((await list()).map(s => [s.name, s.on]).sort(), [['api', false], ['web', false]]);
  for (const s of await list()) await m.startServer('shop', s.key, { wait: 100 });
  const web = await find('web', true); await find('api', true);
  assert.equal(web.by, 'dugout');
  assert.equal(await (await fetch(`http://127.0.0.1:${web.ports[0]}`)).text(), 'ok');
  assert.match(await m.serverLog('shop', web.id), /listening/);
  await assert.rejects(m.startServer('shop', web.key), /이미 켜져/);
  await m.stopServer('shop', web.id);
  await find('web', false);
  const api = await find('api', true); await m.stopServer('shop', api.id); await find('api', false);
});

test('밖에서 한꺼번에 켠 서버도 나오고, 하나만 꺼도 같이 띄운 것은 남는다', async () => {
  const k = spawn('/bin/sh', ['-c', '(cd web && node s.mjs) & (cd api && node s.mjs) & wait'], { cwd: shop, detached: true, stdio: 'ignore' }); kids.push(k);
  const web = await find('web', true); await find('api', true);
  assert.notEqual(web.by, 'dugout');
  await m.stopServer('shop', web.id);
  await find('web', false); await find('api', true);
  assert.equal(k.exitCode, null);
});

test('워크트리에서 도는 서버는 원래 레포에 묶인다', async () => {
  const wt = join(tmp, 'wt', 'fix-cart'); git('worktree', 'add', '-q', wt, '-b', 'fix-cart');
  kids.push(spawn('node', ['s.mjs'], { cwd: join(wt, 'web'), detached: true, stdio: 'ignore' }));
  const s = await until(async () => (await list()).find(x => x.worktree === 'fix-cart'));
  await m.stopServer('shop', s.id);
  await until(async () => !(await list()).some(x => x.worktree));
});

test('켜자마자 죽으면 이유를 보여 주고, 모르는 서버는 켜지 않는다', async () => {
  const [b] = await m.serversOf('broken');
  await assert.rejects(m.startServer('broken', b.key, { wait: 8000 }), /켜자마자 꺼졌습니다[\s\S]*no db/);
  await assert.rejects(m.startServer('shop', 'rm -rf'), /찾지 못했습니다/);
  assert.deepEqual(await m.serversOf('../../etc'), []);
});

test('기본 포트가 차 있으면 다음 빈 포트로 켠다', () => {
  const busy = new Set([8000, 8001, 5000]);
  assert.equal(m.withPort({ kind: 'Django', cmd: 'python3 manage.py runserver', port: 8000 }, busy).cmd, 'python3 manage.py runserver 8002');
  assert.equal(m.withPort({ kind: 'Flask', cmd: 'flask run', port: 5000 }, busy).env.FLASK_RUN_PORT, '5001');
  assert.deepEqual(m.withPort({ kind: 'node', cmd: 'pnpm run dev' }, busy), { cmd: 'pnpm run dev', env: {} });
});

test('켠 프로그램이 꺼져도 어느 Claude 대화가 켰는지 알고, 파일로 나간 로그를 읽는다', async () => {
  const claude = '11111111-2222-3333-4444-555555555555', log = join(tmp, 'out.log');
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: claude, ORCA_PANE_KEY: 'tab:leaf' };
  execFileSync('/bin/sh', ['-c', `nohup node s.mjs > '${log}' 2>&1 &`], { cwd: join(shop, 'web'), env });
  const s = await until(async () => (await list()).find(x => x.mark?.claude === claude));
  assert.equal(s.by, 'claude'); assert.equal(s.mark.orca, 'tab:leaf');
  await until(async () => /listening/.test(await m.serverLog('shop', s.id)));
  await m.stopServer('shop', s.id); await find('web', false);
  // dugout에서 켜면 dugout을 켠 Claude의 흔적이 따라가지 않는다
  process.env.CLAUDE_CODE_SESSION_ID = claude;
  await m.startServer('shop', s.key, { wait: 100 });
  const mine = await find('web', true); assert.equal(mine.by, 'dugout'); assert.equal(mine.mark, null);
  await m.stopServer('shop', mine.id);
});
