// 레포의 개발 서버 테스트.   node --test
// 가짜 홈의 가짜 레포에서 진짜 서버를 켜고 끈다. 사용자의 서버는 건드리지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-srv-')));
process.env.HOME = tmp; process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, '.dugout'); process.env.DUGOUT_PROJECTS = join(tmp, 'dev');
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
// 별명을 붙여 볼 레포 (화면 하나)
const alias = join(tmp, 'dev', 'alias'); mkdirSync(alias, { recursive: true });
writeFileSync(join(alias, 'package.json'), JSON.stringify({ packageManager: 'npm@10.0.0', scripts: { dev: 'vite' } }));
// 넘겨받은 환경 변수 이름을 로그에 찍고 뜨는 서버 (값은 찍지 않는다)
const envy = join(tmp, 'dev', 'envy'); mkdirSync(envy, { recursive: true });
writeFileSync(join(envy, 'package.json'), JSON.stringify({ packageManager: 'npm@10.0.0', scripts: { dev: 'node env.mjs' } }));
writeFileSync(join(envy, 'env.mjs'), `console.log('ENV ' + JSON.stringify({ keys: Object.keys(process.env), HOME: process.env.HOME })); ${SERVER}`);
git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x');
const m = await import('../lib/servers.mjs');
const list = async () => { await m.runningServers({ fresh: true }); return m.serversOf('shop'); };
const until = async f => { for (let i = 0; i < 60; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } assert.fail('기다려도 안 됨'); };
const find = (name, on) => until(async () => (await list()).find(s => s.name === name && s.on === on && !s.starting));
const kids = [];
const SERVERS = join(tmp, '.dugout', '.servers');
// 테스트가 도중에 실패해도 켜 둔 서버와 넣고 뺀 목록이 다음 테스트로 넘어가지 않게 한다
// (목록에는 가짜 홈의 레포에서 도는 것, 곧 이 테스트가 띄운 것만 나온다)
test.afterEach(async () => {
  await m.runningServers({ fresh: true });
  for (const s of await m.allRunning()) await m.stopServer(s.project, s.id).catch(() => {});
  for (const k of kids.splice(0)) try { process.kill(-k.pid, 'SIGKILL'); } catch {}
  for (const f of ['added.json', 'hidden.json', 'names.json', 'started.json']) rmSync(join(SERVERS, f), { force: true });
});
test.after(async () => { for (const s of await list()) if (s.on || s.starting) await m.stopServer('shop', s.id).catch(() => {}); for (const s of await m.allRunning()) await m.stopServer(s.project, s.id).catch(() => {}); for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} rmSync(tmp, { recursive: true, force: true }); });

test('레포의 서버를 찾아 켜고, 로그를 보고, 끈다. 옆 서버는 그대로 둔다', async () => {
  assert.deepEqual((await list()).map(s => [s.name, s.on]).sort(), [['api', false], ['web', false]]);
  for (const s of await list()) await m.startServer('shop', s.key, { wait: 100 });
  const web = await find('web', true); await find('api', true);
  assert.equal(web.by, 'lycao');
  assert.equal(await (await fetch(`http://127.0.0.1:${web.ports[0]}`)).text(), 'ok');
  assert.match(await m.serverLog('shop', web.id), /listening/);
  await assert.rejects(m.startServer('shop', web.key), koRe('err.srvAlreadyOn'));
  await m.stopServer('shop', web.id);
  await find('web', false);
  const api = await find('api', true); await m.stopServer('shop', api.id); await find('api', false);
});

test('밖에서 한꺼번에 켠 서버도 나오고, 하나만 꺼도 같이 띄운 것은 남는다', async () => {
  const k = spawn('/bin/sh', ['-c', '(cd web && node s.mjs) & (cd api && node s.mjs) & wait'], { cwd: shop, detached: true, stdio: 'ignore' }); kids.push(k);
  const web = await find('web', true); await find('api', true);
  assert.notEqual(web.by, 'lycao');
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

test('켜자마자 죽으면 로그 끝부분과 함께 이유를 보여 준다', async () => {
  // [L2·EP·invalid]
  const [b] = await m.serversOf('broken');
  await assert.rejects(m.startServer('broken', b.key, { wait: 8000 }), e => koRe('err.srvDiedAtStart').test(e.message) && /no db/.test(e.message));
});
test('목록에 없는 key로는 아무것도 켜지 않는다', async () => {
  // [L3·Neg] 브라우저가 명령을 보내는 길은 없다. 찾은 것 중에서 고르기만 한다
  await assert.rejects(m.startServer('shop', 'rm -rf'), koRe('err.srvStartMissing'));
  assert.deepEqual((await list()).map(s => [s.name, s.on, s.starting]).sort(), [['api', false, false], ['web', false, false]]);
});
test('경로를 빠져나가려는 레포 이름에는 서버가 없다', async () => {
  // [L3·Neg]
  assert.deepEqual(await m.serversOf('../../etc'), []);
  await assert.rejects(m.startServer('../../etc', 'x'), koRe('err.srvStartMissing'));
});
test('끈 서버의 로그는 꺼진 뒤에도 볼 수 있다', async () => {
  // [ST] 꺼짐 → 켜짐 → 꺼짐. 죽은 까닭을 보려면 꺼진 뒤의 로그가 필요하다
  const off = (await list()).find(s => s.name === 'web');
  await m.startServer('shop', off.key, { wait: 100 });
  const on = await find('web', true);
  await until(async () => /listening/.test(await m.serverLog('shop', on.id)));
  await m.stopServer('shop', on.id);
  const again = await find('web', false);
  assert.deepEqual([again.id, again.log], [`key:${off.key}`, true]);
  assert.match(await m.serverLog('shop', again.id), /listening/);
});
test('lycao에서 켠 서버에는 lycao를 켠 쪽의 흔적(Claude · Orca · tmux · node --watch)이 넘어가지 않는다', async t => {
  // [L3·Neg] [Pair] 넘기면 켠 쪽을 잘못 알아보거나 켠 서버가 lycao에 붙으려 한다. 그 밖의 환경(PATH, HOME)은 그대로 간다
  const leak = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: '11111111-2222-3333-4444-555555555555', CLAUDE_PID: '4242', ORCA_PANE_KEY: 'tab:leaf', TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%3', NODE_OPTIONS: '--no-warnings', WATCH_REPORT_DEPENDENCIES: '1' };
  const old = Object.fromEntries(Object.keys(leak).map(k => [k, process.env[k]]));
  Object.assign(process.env, leak);
  t.after(() => { for (const [k, v] of Object.entries(old)) if (v == null) delete process.env[k]; else process.env[k] = v; });
  const [c] = await m.serversOf('envy');
  await m.startServer('envy', c.key, { wait: 100 });
  const seen = JSON.parse(await until(async () => (await m.serverLog('envy', `key:${c.key}`))?.match(/^ENV (.*)$/m)?.[1]));
  assert.deepEqual(Object.keys(leak).filter(k => seen.keys.includes(k)), []);
  assert.equal(seen.HOME, tmp);
  assert.ok(seen.keys.includes('PATH'));
  // [Inv] 켠 기록은 started.json에 key → { pid, at }으로 남는다
  const st = JSON.parse(readFileSync(join(SERVERS, 'started.json'), 'utf8'));
  assert.deepEqual(Object.keys(st), [c.key]);
  assert.ok(st[c.key].pid > 0 && Math.abs(Date.now() - st[c.key].at) < 30_000);
  // [Inv] [Assumption] 로그에는 코드와 오류가 찍히므로 나만 읽게 둔다
  assert.equal(statSync(join(SERVERS, `${c.key}.log`)).mode & 0o777, 0o600);
  assert.equal(statSync(SERVERS).mode & 0o777, 0o700);
  const on = await until(async () => { await m.runningServers({ fresh: true }); return (await m.serversOf('envy')).find(s => s.on); });
  assert.deepEqual([on.by, on.mark], ['lycao', null]);
  await m.stopServer('envy', on.id);
});

test('기본 포트가 차 있으면 다음 빈 포트로 켠다', () => {
  // [L1·EP] [L2·BV] 8000, 8001이 연달아 차 있으면 8002
  const busy = new Set([8000, 8001, 5000]);
  assert.equal(m.withPort({ kind: 'Django', cmd: 'python3 manage.py runserver', port: 8000 }, busy).cmd, 'python3 manage.py runserver 8002');
  assert.equal(m.withPort({ kind: 'Flask', cmd: 'flask run', port: 5000 }, busy).env.FLASK_RUN_PORT, '5001');
  assert.deepEqual(m.withPort({ kind: 'node', cmd: 'pnpm run dev' }, busy), { cmd: 'pnpm run dev', env: {} });
});
// [DT] [Assumption] 서버 틀마다 포트를 넘기는 방법이 다르다
for (const [kind, c, want] of [
  ['FastAPI', { cmd: 'fastapi dev', port: 8000 }, { cmd: 'fastapi dev --port 8001', env: {} }],
  ['Streamlit', { cmd: "streamlit run 'app.py'", port: 8501 }, { cmd: "streamlit run 'app.py' --server.port 8502", env: {} }],
  ['Spring Boot', { cmd: './mvnw spring-boot:run', port: 8080 }, { cmd: './mvnw spring-boot:run', env: { SERVER_PORT: '8081' } }],
]) test(`${kind}의 기본 포트가 차 있으면 다음 포트를 그 틀의 방법으로 넘긴다`, () => {
  assert.deepEqual(m.withPort({ kind, ...c }, new Set([8000, 8501, 8080])), want);
});
// [L3·Neg] 기본 포트가 비어 있으면 명령과 환경을 건드리지 않는다
for (const [kind, c] of [['Django', { cmd: 'python3 manage.py runserver', port: 8000 }], ['Flask', { cmd: 'flask run', port: 5000 }], ['Spring Boot', { cmd: 'gradle bootRun', port: 8080 }]])
  test(`${kind}의 기본 포트가 비어 있으면 그대로 켠다`, () => assert.deepEqual(m.withPort({ kind, ...c }, new Set([8001, 5001, 3000])), { cmd: c.cmd, env: {} }));

test('켠 프로그램이 꺼져도 어느 Claude 대화가 켰는지 알고, 파일로 나간 로그를 읽는다', async t => {
  const before = process.env.CLAUDE_CODE_SESSION_ID;
  t.after(() => { if (before == null) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = before; });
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
  const mine = await find('web', true); assert.equal(mine.by, 'lycao'); assert.equal(mine.mark, null);
  await m.stopServer('shop', mine.id);
});

test('[+]로 추가한 스크립트는 포트를 안 열어도 켜짐으로 나오고, 터미널에서 켠 것도 알아본다', async () => {
  const bots = async () => { await m.runningServers({ fresh: true }); return m.serversOf('botty'); };
  const bot = (on, name = 'bot') => until(async () => (await bots()).find(s => s.name === name && s.on === on && !s.starting));
  assert.deepEqual(await bots(), []);
  const picks = await m.scriptsOf('botty');
  assert.deepEqual(picks.map(c => c.script), ['bot', 'hook']);
  await assert.rejects(m.addServer('botty', 'rm -rf /'), koRe('err.srvScriptMissing'));
  for (const c of picks) await m.addServer('botty', c.key);
  assert.deepEqual(await m.scriptsOf('botty'), []);
  // dugout에서 켜고 끈다
  const off = await bot(false); await m.startServer('botty', off.key, { wait: 100 });
  const on = await bot(true);
  assert.deepEqual([on.ports, on.by, on.role], [[], 'lycao', null]);
  await assert.rejects(m.removeServer('botty', on.key), koRe('err.srvRunning'));
  assert.ok((await m.allRunning()).some(s => s.project === 'botty' && s.name === 'bot'));
  await until(async () => /bot up/.test(await m.serverLog('botty', on.id)));
  await assert.rejects(m.startServer('botty', off.key), koRe('err.srvAlreadyOn'));
  await m.stopServer('botty', on.id); await bot(false);
  // 밖에서 켠 것: 한 줄로만 나오고, 끄면 띄운 npm까지 꺼진다. 같은 폴더의 다른 스크립트는 꺼진 채로 나온다
  const k = spawn('npm', ['run', 'bot'], { cwd: botty, detached: true, stdio: 'ignore' }); kids.push(k);
  const ext = await bot(true); assert.notEqual(ext.by, 'lycao');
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

// 명령이 무엇을 켜는지(화면 · 백엔드), 돌리면 끝나는지는 test/server-role.test.mjs에서 본다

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

test('서버 별명: package.json lycao.servers와 웹 별명(names.json)을 읽고 되돌린다', async t => {
  // [Prio] README: 웹에서 붙인 별명(names.json) > package.json의 lycao.servers > 하위 폴더·스크립트 이름
  const pkgPath = join(alias, 'package.json'), orig = JSON.parse(readFileSync(pkgPath, 'utf8'));
  t.after(() => writeFileSync(pkgPath, JSON.stringify(orig)));
  let [dev] = await m.serversOf('alias');
  assert.deepEqual([dev.name, dev.label, dev.customLabel], ['서버', null, null], '아무것도 안 붙였으면 기본 이름만');
  writeFileSync(pkgPath, JSON.stringify({ ...orig, lycao: { servers: { dev: '어드민 화면' } } }));
  [dev] = await m.serversOf('alias');
  assert.equal(dev.label, '어드민 화면'); assert.equal(dev.customLabel, null);
  await m.renameServer('alias', dev.key, '내 프론트');
  [dev] = await m.serversOf('alias');
  assert.equal(dev.label, '내 프론트'); assert.equal(dev.customLabel, '내 프론트');
  await m.renameServer('alias', dev.key, '');
  [dev] = await m.serversOf('alias');
  assert.equal(dev.label, '어드민 화면'); assert.equal(dev.customLabel, null);
  writeFileSync(pkgPath, JSON.stringify({ ...orig, duggle: { servers: { dev: '예전 이름' } } })); // 이름을 바꾸기 전에 적은 것
  [dev] = await m.serversOf('alias');
  assert.equal(dev.label, '예전 이름');
});

test('다중 포트 런처(dev:all)는 1줄로 묶이고 하위 패키지가 중복 꺼짐으로 나오지 않으며, 끄면 함께 꺼진다', async t => {
  const pkgPath = join(shop, 'package.json');
  writeFileSync(pkgPath, JSON.stringify({ packageManager: 'npm@10.0.0', scripts: { 'dev:all': '(cd web && node s.mjs) & (cd api && node s.mjs) & wait' } }));
  t.after(() => rmSync(pkgPath, { force: true }));
  const all = async () => { await m.runningServers({ fresh: true }); return m.serversOf('shop'); };
  const devAll = (await m.scriptsOf('shop')).find(c => c.script === 'dev:all');
  assert.ok(devAll, 'dev:all이 [+] 목록에 있어야 한다');
  await m.addServer('shop', devAll.key);
  await m.startServer('shop', devAll.key, { wait: 100 });
  const grouped = await until(async () => (await all()).find(s => s.key === devAll.key && s.on && s.ports.length === 2));
  const cur = await all();
  assert.equal(cur.filter(s => !s.temp).length, 1, 'web·api가 중복 꺼짐 줄로 나오지 않고 dev:all 1줄만 나와야 한다');
  assert.equal(grouped.ports.length, 2);
  assert.ok(Object.keys(grouped.portRoles).every(p => grouped.ports.includes(Number(p))), '포트별 종류는 열린 포트에만 붙는다');
  await m.stopServer('shop', grouped.id);
  await until(async () => { const l = await all(); return l.some(s => s.key === devAll.key && !s.on && !s.starting); });
  assert.equal((await all()).filter(s => s.on).length, 0, '묶인 자식 서버가 모두 꺼져야 한다');
});

test('.sh 셸 스크립트를 [+]에서 추가해 켜고 끄고 뺄 수 있으며 일회성 이름(build.sh)은 제외된다', async t => {
  const scriptsDir = join(botty, 'scripts'); mkdirSync(scriptsDir, { recursive: true });
  writeFileSync(join(scriptsDir, 'start.sh'), '#!/bin/sh\nexec node s.mjs\n');
  writeFileSync(join(scriptsDir, 'build.sh'), '#!/bin/sh\necho build\n');
  t.after(() => rmSync(scriptsDir, { recursive: true, force: true }));
  const picks = await m.scriptsOf('botty');
  assert.ok(picks.some(c => c.script === 'scripts/start.sh'), 'start.sh가 [+]에 나와야 한다');
  assert.ok(!picks.some(c => c.script === 'scripts/build.sh'), 'build.sh는 제외돼야 한다');
  const sh = picks.find(c => c.script === 'scripts/start.sh');
  await m.addServer('botty', sh.key);
  await m.startServer('botty', sh.key, { wait: 100 });
  const all = async () => { await m.runningServers({ fresh: true }); return m.serversOf('botty'); };
  const on = await until(async () => (await all()).find(s => s.key === sh.key && s.on && s.ports.length === 1));
  assert.equal(on.name, 'scripts/start.sh');
  await m.restartServer('botty', on.id);
  const restarted = await until(async () => (await all()).find(s => s.key === sh.key && s.on && s.id !== on.id));
  assert.equal(restarted.ports.length, 1);
  await m.stopServer('botty', restarted.id);
  await until(async () => (await all()).find(s => s.key === sh.key && !s.on && !s.starting));
  await m.removeServer('botty', sh.key);
});

test('워크트리에서 도는 서버는 임시 실행 중(temp: true)으로 구분된다', async () => {
  const wt = join(tmp, 'wt', 'temp-check'); git('worktree', 'add', '-q', wt, '-b', 'temp-check');
  kids.push(spawn('node', ['s.mjs'], { cwd: join(wt, 'web'), detached: true, stdio: 'ignore' }));
  const s = await until(async () => (await list()).find(x => x.worktree === 'temp-check'));
  assert.equal(s.temp, true);
  await m.stopServer('shop', s.id);
  await until(async () => !(await list()).some(x => x.worktree === 'temp-check'));
});
