// 레포의 개발 서버 테스트.   node --test
// 가짜 홈의 가짜 레포에서 진짜 서버를 켜고 끈다. 사용자의 서버는 건드리지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-srv-')));
process.env.HOME = tmp; process.env.DUGOUT_ROOT = join(tmp, '.dugout'); process.env.DUGOUT_PROJECTS = join(tmp, 'dev');
const SERVER = "import http from 'node:http'; const s = http.createServer((q, r) => r.end('ok')); s.listen(0, '127.0.0.1', () => console.log('listening', s.address().port));";
const pkg = (dir, dev = 'node s.mjs') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', packageManager: 'npm@10.0.0', scripts: { dev } })); writeFileSync(join(dir, 's.mjs'), SERVER); };
const shop = join(tmp, 'dev', 'shop'), git = (...a) => execFileSync('git', ['-C', shop, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
pkg(join(shop, 'web')); pkg(join(shop, 'api')); pkg(join(tmp, 'dev', 'broken'), 'node -e "console.log(\'no db\');process.exit(3)"');
// [+]로 추가할 스크립트만 있는 레포
const botty = join(tmp, 'dev', 'botty'); mkdirSync(botty, { recursive: true });
writeFileSync(join(botty, 'package.json'), JSON.stringify({ packageManager: 'npm@10.0.0', scripts: { bot: 'node bot.mjs --loop', hook: 'node s.mjs --hook' } }));
writeFileSync(join(botty, 'bot.mjs'), "console.log('bot up'); setInterval(() => {}, 1000);"); writeFileSync(join(botty, 's.mjs'), SERVER);
// 화면(vite)과 백엔드가 같은 폴더에 있는 레포
const roll = join(tmp, 'dev', 'roll'); mkdirSync(roll, { recursive: true }); writeFileSync(join(roll, 's.mjs'), SERVER);
writeFileSync(join(roll, 'package.json'), JSON.stringify({ packageManager: 'npm@10.0.0', scripts: { dev: 'vite', back: 'node s.mjs', build: 'vite build', lint: 'eslint .' } }));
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
  assert.equal(web.by, 'duggle');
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
  assert.notEqual(web.by, 'duggle');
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
  const mine = await find('web', true); assert.equal(mine.by, 'duggle'); assert.equal(mine.mark, null);
  await m.stopServer('shop', mine.id);
});

test('[+]로 추가한 스크립트는 포트를 안 열어도 켜짐으로 나오고, 터미널에서 켠 것도 알아본다', async () => {
  const bots = async () => { await m.runningServers({ fresh: true }); return m.serversOf('botty'); };
  const bot = (on, name = 'bot') => until(async () => (await bots()).find(s => s.name === name && s.on === on && !s.starting));
  assert.deepEqual(await bots(), []);
  const picks = await m.scriptsOf('botty');
  assert.deepEqual(picks.map(c => c.script), ['bot', 'hook']);
  await assert.rejects(m.addServer('botty', 'rm -rf /'), /찾지 못했습니다/);
  for (const c of picks) await m.addServer('botty', c.key);
  assert.deepEqual(await m.scriptsOf('botty'), []);
  // dugout에서 켜고 끈다
  const off = await bot(false); await m.startServer('botty', off.key, { wait: 100 });
  const on = await bot(true);
  assert.deepEqual([on.ports, on.by, on.role], [[], 'duggle', null]);
  await assert.rejects(m.removeServer('botty', on.key), /끈 뒤에/);
  assert.ok((await m.allRunning()).some(s => s.project === 'botty' && s.name === 'bot'));
  await until(async () => /bot up/.test(await m.serverLog('botty', on.id)));
  await assert.rejects(m.startServer('botty', off.key), /이미 켜져/);
  await m.stopServer('botty', on.id); await bot(false);
  // 밖에서 켠 것: 한 줄로만 나오고, 끄면 띄운 npm까지 꺼진다. 같은 폴더의 다른 스크립트는 꺼진 채로 나온다
  const k = spawn('npm', ['run', 'bot'], { cwd: botty, detached: true, stdio: 'ignore' }); kids.push(k);
  const ext = await bot(true); assert.notEqual(ext.by, 'duggle');
  assert.deepEqual((await bots()).map(s => [s.name, s.on]), [['bot', true], ['hook', false]]);
  await m.stopServer('botty', ext.id); await bot(false);
  await until(async () => k.exitCode !== null || k.signalCode !== null);
  // 포트를 여는 스크립트는 주소와 함께 한 줄
  kids.push(spawn('npm', ['run', 'hook'], { cwd: botty, detached: true, stdio: 'ignore' }));
  const hook = await until(async () => (await bots()).find(s => s.name === 'hook' && s.ports?.length));
  assert.equal((await bots()).length, 2);
  await m.stopServer('botty', hook.id); await bot(false, 'hook');
  for (const c of picks) await m.removeServer('botty', c.key);
  assert.deepEqual(await bots(), []);
});

test('명령과 켜는 파일을 읽어 화면인지 백엔드인지 정하고, 모르면 지어내지 않는다', async () => {
  const { roleOf, runsOnce } = await import('../lib/server-role.mjs');
  const d = join(tmp, 'roles'); mkdirSync(join(d, 'server'), { recursive: true }); mkdirSync(join(d, 'web'));
  writeFileSync(join(d, 'server/main.ts'), "import { createServer } from 'node:http'; import { createReadStream } from 'node:fs';\nconst port = Number(process.env.PORT ?? 4000), distDir = join(root, 'dist');\nconst server = createServer((q, r) => createReadStream(distDir).pipe(r)); server.listen(port);");
  writeFileSync(join(d, 'server/api.js'), "import express from 'express'; const app = express(); app.listen(8787);");
  writeFileSync(join(d, 'server/bot.mjs'), "// createServer().listen(1)\nsetInterval(() => {}, 1000);");
  writeFileSync(join(d, 'vite.config.ts'), 'export default { server: { port: 5180 } }');
  const s = { build: 'tsc -b && vite build', host: 'pnpm build && node server/main.ts', 'dev:server': 'node --watch server/main.ts' };
  const say = (l, all) => { const r = roleOf(l, d, s, all); return r && [r.role, r.tag, r.port]; };
  assert.deepEqual(say(s.host), ['백엔드 + 화면', '', 4000]);
  assert.deepEqual(say(s['dev:server']), ['백엔드', '개발용', 4000]);
  assert.deepEqual(say('PORT=9000 node server/api.js'), ['백엔드', '', 9000]);
  assert.deepEqual(say('vite'), ['화면', '개발용', 5180]);
  assert.deepEqual(say('vite preview'), ['화면', '빌드 미리보기', 4173]);
  assert.deepEqual(say('/usr/bin/node /x/node_modules/vite/bin/vite.js --port 5200'), ['화면', '개발용', 5200]);
  assert.deepEqual(say('node node_modules/vite/bin/vite.js'), ['화면', '개발용', 5180]);
  for (const l of ['node server/bot.mjs', 'node 없는파일.js', 'vite & node server/main.ts', '']) assert.equal(say(l), null, l);
  const all = () => [{ dir: join(d, 'web'), name: 'web', scripts: { dev: 'next dev', build: 'next build' } }];
  assert.deepEqual(say('pnpm --filter web dev', all), ['화면', '개발용', 3000]);
  assert.ok(runsOnce('pnpm -r build', d, s, all));
  for (const l of [s.build, 'eslint .', 'vitest run', 'pnpm build', 'node gen.mjs && vite build']) assert.ok(runsOnce(l, d, s), l);
  for (const l of [s.host, 'vite', 'node server/bot.mjs', 'tsc --watch']) assert.ok(!runsOnce(l, d, s), l);
});

test('자동으로 찾은 서버도 빼고 다시 넣는다. 끝나는 명령은 [+]에 없고, 같은 폴더의 백엔드를 화면으로 잘못 보지 않는다', async () => {
  const all = async () => { await m.runningServers({ fresh: true }); return m.serversOf('roll'); }, names = async () => (await m.scriptsOf('roll')).map(c => [c.script, c.role]);
  const [dev] = await all(); assert.deepEqual([dev.role, dev.script, dev.port], ['화면', 'dev', 5173]);
  assert.deepEqual(await names(), [['back', '백엔드']]);
  await m.removeServer('roll', dev.key); assert.deepEqual(await all(), []);
  assert.deepEqual(await names(), [['dev', '화면'], ['back', '백엔드']]);
  await m.addServer('roll', dev.key); assert.equal((await all()).length, 1); assert.deepEqual(await names(), [['back', '백엔드']]);
  kids.push(spawn('node', ['s.mjs'], { cwd: roll, detached: true, stdio: 'ignore' }));
  const l = await until(async () => { const l = await all(); return l.some(s => s.on) && l; });
  assert.deepEqual(l.map(s => [s.role, s.on]), [['화면', false], ['백엔드', true]]);
  await m.stopServer('roll', l[1].id);
});

test('서버 별명: package.json duggle.servers와 웹 별명(names.json)을 읽고 되돌린다', async () => {
  const pkgPath = join(roll, 'package.json'), orig = JSON.parse(readFileSync(pkgPath, 'utf8'));
  writeFileSync(pkgPath, JSON.stringify({ ...orig, duggle: { servers: { dev: '어드민 화면' } } }));
  let [dev] = await m.serversOf('roll');
  assert.equal(dev.label, '어드민 화면'); assert.equal(dev.customLabel, null);
  await m.renameServer('roll', dev.key, '내 프론트');
  [dev] = await m.serversOf('roll');
  assert.equal(dev.label, '내 프론트'); assert.equal(dev.customLabel, '내 프론트');
  await m.renameServer('roll', dev.key, '');
  [dev] = await m.serversOf('roll');
  assert.equal(dev.label, '어드민 화면'); assert.equal(dev.customLabel, null);
  writeFileSync(pkgPath, JSON.stringify(orig));
});
