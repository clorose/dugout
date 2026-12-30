// 떠 있는 서버 목록과 끄기의 안전 장치.   node --test
// 가짜 lsof가 "이 pid가 이 포트를 열었다"고 알려 준다. 실제 포트는 하나도 열지 않는다.
// 프로세스는 가짜 홈에서 아무 일도 안 하는 node 스크립트(idle.mjs)만 띄우고, 띄운 pid만 끈다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-srvlist-')));
const HOME = join(tmp, 'home'), DEV = join(HOME, 'dev'), ROOT = join(tmp, 'root'), LSOF = join(tmp, 'lsof'), STATE = join(tmp, 'lsof.json'), BIN = join(tmp, 'bin'), NODE = process.execPath;
const write = (dir, files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof text === 'string' ? text : JSON.stringify(text)); } return dir; };
const IDLE = "console.log('idle up'); setInterval(() => {}, 1000);";
const node = { 'package.json': { scripts: { dev: 'node idle.mjs' } }, 'idle.mjs': IDLE };
const shop = join(DEV, 'shop'), web = write(join(shop, 'web'), node), api = write(join(shop, 'api'), node);
const blog = write(join(DEV, 'blog'), node);
write(join(DEV, 'ledger'), { 'package.json': { scripts: { dev: 'node server.mjs' } }, 'server.mjs': "import express from 'express'; const app = express(); app.listen(4000);" }); // 켜지는 않는다
write(join(DEV, 'front'), { 'package.json': { scripts: { dev: 'vite' } } });
const notes = write(join(HOME, 'notes'), { 'idle.mjs': IDLE }); // 레포가 아닌 폴더
// 이름이 claude인 프로그램 (AI CLI 흉내). 인자를 주면 그 폴더에서 idle.mjs를 띄우고 pid를 적는다
write(BIN, { 'claude.mjs': "import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';\nif (process.argv[2]) { const c = spawn(process.execPath, ['idle.mjs'], { cwd: process.argv[2], stdio: 'ignore' }); writeFileSync(process.argv[3], String(c.pid)); }\nsetInterval(() => {}, 1000);" });
// 가짜 lsof: lsof.json의 { listen: { pid: [포트] }, cwd: { pid: 폴더 }, out: { pid: 출력 파일 } }을 lsof -F 꼴로 찍는다
writeFileSync(LSOF, `#!${NODE}
const fs = require('fs'), a = process.argv.slice(2); let s = {}; try { s = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8')); } catch {}
const pids = (a.includes('-p') ? a[a.indexOf('-p') + 1] : '').split(',').filter(Boolean), what = a.includes('-d') ? a[a.indexOf('-d') + 1] : '', out = [];
if (a.includes('-iTCP')) for (const [pid, ports] of Object.entries(s.listen ?? {})) { out.push('p' + pid); for (const p of ports) out.push('f9', 'n*:' + p); }
else if (what === 'cwd') { for (const pid of pids) if (s.cwd?.[pid]) out.push('p' + pid, 'fcwd', 'n' + s.cwd[pid]); }
else if (what === '1') { for (const pid of pids) if (s.out?.[pid]) out.push('p' + pid, 'f1', 'tREG', 'n' + s.out[pid]); }
console.log(out.join('\\n'));
`);
chmodSync(LSOF, 0o755);
process.env.HOME = HOME; process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT; process.env.DUGOUT_PROJECTS = DEV; process.env.DUGOUT_LSOF = LSOF;
const m = await import('../lib/servers.mjs');

const mine = new Set(); // 이 테스트가 띄운 pid
const CLEAN = { PATH: process.env.PATH, HOME }; // 테스트를 돌린 터미널·AI의 흔적이 넘어가지 않게
const alive = pid => { try { process.kill(pid, 0); } catch { return false; } return !/Z/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout); }; // 좀비는 죽은 것이다
const until = async (f, what = '기다려도 안 됨') => { for (let i = 0; i < 80; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail(what); };
const kill = pid => { try { process.kill(pid, 'SIGKILL'); } catch {} mine.delete(pid); };
const groups = new Set(); // 이 테스트가 자기 묶음으로 띄운 부모 pid
const killGroup = pid => { try { process.kill(-pid, 'SIGKILL'); } catch {} groups.delete(pid); kill(pid); };
test.after(() => { for (const pid of [...groups]) killGroup(pid); for (const pid of [...mine]) kill(pid); rmSync(tmp, { recursive: true, force: true }); });
test.beforeEach(() => { rmSync(STATE, { force: true }); rmSync(join(ROOT, '.servers'), { recursive: true, force: true }); });
// 부모 없이(띄운 셸이 바로 끝난다) 도는 프로그램 → pid
function orphan(t, cwd, { env = {}, out = '/dev/null', script = 'idle.mjs' } = {}) {
  const pid = Number(execFileSync('/bin/sh', ['-c', `nohup '${NODE}' '${script}' > '${out}' 2>&1 & echo $!`], { cwd, env: { ...CLEAN, ...env }, encoding: 'utf8' }).trim());
  mine.add(pid); t.after(() => kill(pid));
  return pid;
}
// 직접 띄운 부모(셸·AI 흉내)와 그것이 띄운 idle.mjs → { parent, child }
async function family(t, cmd, args, cwd, { input = null } = {}) {
  const pidfile = join(tmp, `pid-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  // 자기 묶음(프로세스 그룹)으로 띄워서, 끝낼 때 셸이 돌리던 sleep까지 그 묶음만 지운다
  const parent = spawn(cmd, args.map(a => a.replace('PIDFILE', pidfile)), { cwd, env: CLEAN, detached: true, stdio: [input ? 'pipe' : 'ignore', 'ignore', 'ignore'] });
  mine.add(parent.pid); groups.add(parent.pid); t.after(() => killGroup(parent.pid));
  if (input) parent.stdin.write(input.replace('PIDFILE', pidfile));
  const child = Number(await until(() => existsSync(pidfile) && readFileSync(pidfile, 'utf8').trim(), '자식 pid를 못 받음'));
  mine.add(child); t.after(() => kill(child));
  return { parent, child };
}
const lsof = s => writeFileSync(STATE, JSON.stringify(s));
const list = async name => { await m.runningServers({ fresh: true }); return m.serversOf(name); };
const running = async () => { await m.runningServers({ fresh: true }); return m.allRunning(); };

// ---------- 목록 ----------
test('레포 안에서 포트를 연 프로세스는 그 레포의 켜진 서버로 나오고 옆 서버는 꺼진 채로 나온다', async t => {
  // [L1·EP] ARCHITECTURE: 떠 있는 것은 lsof로 포트를 연 프로세스의 작업 폴더를 보고 레포에 묶는다
  const pid = orphan(t, web);
  lsof({ listen: { [pid]: [5180, 3000] }, cwd: { [pid]: web } });
  const l = await list('shop');
  assert.deepEqual(l.map(s => [s.name, s.on]).sort(), [['api', false], ['web', true]]);
  const s = l.find(x => x.on);
  assert.deepEqual([s.id, s.ports, s.project, s.dir, s.self], [`pid:${pid}`, [3000, 5180], 'shop', '~/dev/shop/web', false]);
  assert.deepEqual((await running()).map(x => [x.project, x.id]), [['shop', `pid:${pid}`]]);
});
test('lsof를 쓸 수 없으면 떠 있는 서버는 없는 것으로 보고 꺼진 서버 목록은 그대로 준다', async t => {
  // [L2·EP·invalid] README: 개발 서버는 lsof가 필요하다
  process.env.DUGOUT_LSOF = join(tmp, 'no-such-lsof'); t.after(() => { process.env.DUGOUT_LSOF = LSOF; });
  assert.deepEqual(await m.runningServers({ fresh: true }), []);
  assert.deepEqual((await m.serversOf('shop')).map(s => [s.name, s.on]).sort(), [['api', false], ['web', false]]);
});
test('레포가 아닌 폴더에서 포트를 연 프로세스는 서버 목록에 나오지 않는다', async t => {
  // [L3·Neg]
  const pid = orphan(t, notes);
  lsof({ listen: { [pid]: [9000] }, cwd: { [pid]: notes } });
  assert.deepEqual(await running(), []);
});
test('AI CLI가 자기 일에 쓰려고 연 포트는 서버로 치지 않는다', async t => {
  // [L3·Neg] 같은 폴더에서 같은 포트를 열어도 프로그램이 AI CLI(claude)면 뺀다. 대조: 첫 테스트의 idle.mjs는 나온다
  const pid = orphan(t, web, { script: join(BIN, 'claude.mjs') });
  lsof({ listen: { [pid]: [5180] }, cwd: { [pid]: web } });
  assert.deepEqual((await list('shop')).map(s => [s.name, s.on]).sort(), [['api', false], ['web', false]]);
  assert.deepEqual(await running(), []);
});
test('켜진 서버 전체는 오래 켜 둔 것부터 나온다', async t => {
  // [L1·EP] README: 켜진 서버(모든 레포에서 지금 떠 있는 개발 서버, 오래된 것부터). 켠 시각은 초 단위라 2초 넘게 띄워 놓고 견준다
  const first = orphan(t, blog);
  await new Promise(r => setTimeout(r, 2100));
  const second = orphan(t, web);
  lsof({ listen: { [second]: [3000], [first]: [4321] }, cwd: { [first]: blog, [second]: web } });
  const l = await running();
  assert.deepEqual(l.map(s => [s.project, s.id]), [['blog', `pid:${first}`], ['shop', `pid:${second}`]]);
  assert.ok(l[0].since < l[1].since);
});

// ---------- 누가 켰는가 ----------
// [DT] README: 터미널이나 AI가 켠 서버도 나오고, Claude가 켠 것은 어느 대화에서 켰는지도 나온다. 켠 프로그램이 꺼진 뒤(부모 없음)의 흔적으로 가린다
const SESSION = '11111111-2222-3333-4444-555555555555';
for (const [name, opts, by, claude] of [
  ['아무 흔적이 없으면 모른다', {}, null, null],
  ['터미널 앱의 흔적(TERM_PROGRAM)이 있으면 터미널', { env: { TERM_PROGRAM: 'iTerm.app' } }, 'terminal', null],
  ['Claude 세션 ID가 있으면 그 대화', { env: { CLAUDE_CODE_SESSION_ID: SESSION, TERM_PROGRAM: 'iTerm.app' } }, 'claude', SESSION],
]) test(`켠 곳: ${name}`, async t => {
  const pid = orphan(t, web, opts);
  lsof({ listen: { [pid]: [3000] }, cwd: { [pid]: web } });
  const s = (await list('shop')).find(x => x.on);
  assert.deepEqual([s.by, s.mark?.claude ?? null], [by, claude]);
});
test('켠 곳: 출력이 devdock 로그 파일로 가면 devdock이고 그 파일이 로그다', async t => {
  // [L1·EP] 출력이 파일로 가면 그 파일을 로그로 읽는다
  const out = join(HOME, 'devdock', 'logs', 'shop-web.log'); mkdirSync(dirname(out), { recursive: true });
  const pid = orphan(t, web, { out });
  lsof({ listen: { [pid]: [3000] }, cwd: { [pid]: web }, out: { [pid]: out } });
  const s = (await list('shop')).find(x => x.on);
  assert.deepEqual([s.by, s.log], ['devdock', true]);
  await until(async () => /idle up/.test(await m.serverLog('shop', s.id) ?? ''), '로그를 못 읽음');
});
test('출력이 파일로 가지 않는 서버는 로그를 볼 수 없다', async t => {
  // [L3·Neg] README: 출력이 터미널 창으로만 나가는 서버는 로그를 볼 수 없다
  const pid = orphan(t, web);
  lsof({ listen: { [pid]: [3000] }, cwd: { [pid]: web } });
  const s = (await list('shop')).find(x => x.on);
  assert.equal(s.log, false);
  assert.equal(await m.serverLog('shop', s.id), null);
});
test('모르는 서버 id의 로그는 없다', async () => {
  // [L2·EP·invalid] 파일 경로는 브라우저에서 받지 않는다
  for (const id of ['pid:999999', 'key:nope', '../../etc/passwd']) assert.equal(await m.serverLog('shop', id), null, id);
  assert.equal(await m.serverLog('no-such-repo', 'pid:1'), null);
});

// ---------- 포트 사용 중 ----------
test('백엔드가 쓸 포트를 다른 프로그램이 쓰고 있으면 사용 중으로 나온다', async t => {
  // [L1·EP] README: 백엔드가 쓸 포트를 다른 프로그램이 쓰고 있으면 "4000번 사용 중"이라고 나온다
  const other = orphan(t, notes);
  lsof({ listen: { [other]: [4000] }, cwd: { [other]: notes } });
  assert.deepEqual((await list('ledger')).map(s => [s.role, s.port, s.on, s.busy]), [['백엔드', 4000, false, true]]);
});
test('쓸 포트가 비어 있으면 사용 중이 아니다', async t => {
  // [L3·Neg] [L2·BV] 바로 옆 포트(4001)만 차 있을 때
  const other = orphan(t, notes);
  lsof({ listen: { [other]: [4001] }, cwd: { [other]: notes } });
  assert.deepEqual((await list('ledger')).map(s => [s.port, s.busy]), [[4000, false]]);
});
test('화면은 포트가 차 있어도 스스로 옮기므로 사용 중으로 표시하지 않는다', async t => {
  // [L3·Neg] vite 기본 포트 5173이 차 있을 때
  const other = orphan(t, notes);
  lsof({ listen: { [other]: [5173] }, cwd: { [other]: notes } });
  assert.deepEqual((await list('front')).map(s => [s.role, s.port, s.busy]), [['화면', 5173, false]]);
});

// ---------- 끄기 ----------
test('끄면 그 서버 프로세스만 죽고 같은 레포의 다른 서버는 살아 있다', async t => {
  // [L1·EP] [L3·Neg]
  const a = orphan(t, web), b = orphan(t, api);
  lsof({ listen: { [a]: [3000], [b]: [4000] }, cwd: { [a]: web, [b]: api } });
  const s = (await list('shop')).find(x => x.name === 'web');
  assert.deepEqual(await m.stopServer('shop', s.id), { ok: true });
  assert.equal(alive(a), false);
  assert.equal(alive(b), true);
});
test('서버 목록에 없는 pid는 끄라고 해도 죽이지 않는다', async t => {
  // [L3·Neg] 브라우저가 아무 pid나 보내도 그 레포의 서버가 아니면 건드리지 않는다
  const outsider = orphan(t, notes), other = orphan(t, blog);
  lsof({ listen: { [other]: [4321] }, cwd: { [other]: blog } });
  await list('shop');
  await assert.rejects(m.stopServer('shop', `pid:${outsider}`), koRe('err.srvGone'), '서버가 아닌 프로세스');
  await assert.rejects(m.stopServer('shop', `pid:${other}`), koRe('err.srvGone'), '다른 레포의 서버');
  await assert.rejects(m.stopServer('shop', `pid:${process.pid}`), koRe('err.srvGone'), '테스트 자신');
  assert.deepEqual([alive(outsider), alive(other)], [true, true]);
});
// [L2·EP·invalid] 끌 것을 못 찾는 경우마다 따로
for (const [name, repo, id] of [['모르는 id', 'shop', 'nonsense'], ['이미 죽은 pid', 'shop', 'pid:999999'], ['모르는 레포', 'no-such-repo', 'pid:1']])
  test(`끄기: ${name}면 못 찾았다고 알린다`, async () => { await list('shop'); await assert.rejects(m.stopServer(repo, id), koRe('err.srvGone')); });
test('끄기: 꺼져 있는 서버를 끄라고 하면 못 찾았다고 알린다', async () => {
  // [L2·EP·invalid] [ST] 꺼짐 → 끄기
  const off = (await list('shop')).find(x => x.name === 'web');
  assert.equal(off.on, false);
  await assert.rejects(m.stopServer('shop', off.id), koRe('err.srvGone'));
});
test('서버를 띄운 셸(sh -c)이 같은 레포 안에 있으면 그것까지 함께 끈다', async t => {
  // [L1·EP] ARCHITECTURE: 끌 때는 서버를 띄운 부모 프로세스까지 올라간다
  const { parent, child } = await family(t, '/bin/sh', ['-c', `'${NODE}' idle.mjs & echo $! > 'PIDFILE'; wait; sleep 30`], web);
  lsof({ listen: { [child]: [3000] }, cwd: { [child]: web, [parent.pid]: web } });
  const s = (await list('shop')).find(x => x.on);
  await m.stopServer('shop', s.id);
  assert.deepEqual([alive(child), alive(parent.pid)], [false, false]);
});
test('서버를 띄운 셸이 레포 밖에서 돌고 있으면 서버만 끄고 그 셸은 남긴다', async t => {
  // [L3·Neg] ARCHITECTURE: … 레포 밖 … 프로세스에서 멈춘다
  const { parent, child } = await family(t, '/bin/sh', ['-c', `(cd '${web}' && exec '${NODE}' idle.mjs) & echo $! > 'PIDFILE'; wait; sleep 30`], notes);
  lsof({ listen: { [child]: [3000] }, cwd: { [child]: web, [parent.pid]: notes } });
  const s = (await list('shop')).find(x => x.on);
  await m.stopServer('shop', s.id);
  assert.deepEqual([alive(child), alive(parent.pid)], [false, true]);
});
test('대화형 셸에서 켠 서버는 터미널이 켠 것으로 나오고, 끄면 서버만 죽고 셸은 남는다', async t => {
  // [L3·Neg] ARCHITECTURE: … 대화형 셸 … 에서 멈춘다. 사용자가 쓰던 터미널을 닫아 버리지 않는다
  const { parent, child } = await family(t, '/bin/sh', [], web, { input: `'${NODE}' idle.mjs & echo $! > 'PIDFILE'; wait\n` });
  lsof({ listen: { [child]: [3000] }, cwd: { [child]: web, [parent.pid]: web } });
  const s = (await list('shop')).find(x => x.on);
  assert.equal(s.by, 'terminal');
  await m.stopServer('shop', s.id);
  assert.deepEqual([alive(child), alive(parent.pid)], [false, true]);
});
test('AI가 켠 서버는 그 AI가 켠 것으로 나오고, 끄면 서버만 죽고 AI는 남는다', async t => {
  // [L3·Neg] ARCHITECTURE: … AI … 에서 멈춘다. 서버를 끈다고 일하던 AI까지 죽이지 않는다
  const { parent, child } = await family(t, NODE, [join(BIN, 'claude.mjs'), web, 'PIDFILE'], web);
  lsof({ listen: { [child]: [3000] }, cwd: { [child]: web, [parent.pid]: web } });
  const s = (await list('shop')).find(x => x.on);
  assert.equal(s.by, 'claude');
  await m.stopServer('shop', s.id);
  assert.deepEqual([alive(child), alive(parent.pid)], [false, true]);
});
