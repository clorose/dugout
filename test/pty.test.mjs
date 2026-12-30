// dugout 터미널(lib/pty.mjs, lib/ptyd.mjs): 띄우기, 목록, 보내기, 화면, 키, 끝내기, 세션 목록에 합치기.   node --test
//   진짜 node-pty로 sh를 띄운다 (AI는 부르지 않는다). 데몬은 시험 폴더의 소켓으로 따로 돈다
//   데몬의 통로·attach·수명은 test/ptyd.test.mjs, 웹에서 띄우기는 test/pty-start.test.mjs, 명령은 test/pty-cli.test.mjs
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-pty-'));
// LYCAO_ROOT가 먼저 읽힌다 (lib/room.mjs). 둘 다 넣어야 이 셸에 LYCAO_ROOT가 켜져 있어도 진짜 데이터 폴더와 데몬을 건드리지 않는다
process.env.LYCAO_ROOT = join(tmp, 'root');
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const P = await import('../lib/pty.mjs');
const { mergeSessions } = await import('../lib/live.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (let t = 0; t < ms; t += 100) { const v = await f(); if (v) return v; await sleep(100); } return null; };
const skip = P.ptyProblem() ? 'node-pty를 읽지 못했다' : false;
const ENV = { ...process.env, SHELL: '/bin/sh' };
const sh = script => P.request({ op: 'spawn', cli: null, cmd: 'sh', args: ['-c', script], cwd: tmp, env: ENV });
const PROMPT = 'printf "이름? "; read x; echo "받음:$x"; sleep 30';

const extra = []; // 다른 폴더로 띄운 데몬의 pid
test.after(() => {
  try { process.kill(Number(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'))); } catch {}
  for (const pid of extra) try { process.kill(pid); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

test('node-pty를 읽을 수 있다', () => assert.equal(P.ptyProblem(), null));

test('띄우면 8자리 id를 받고 목록에 작업 폴더와 함께 나온다', { skip }, async t => {
  // [L1·EP]
  const s = await sh(PROMPT); t.after(() => P.ptyKill(s.id).catch(() => {}));
  assert.match(s.id, /^[0-9a-f]{8}$/);
  assert.ok((await P.ptyList()).some(x => x.id === s.id && x.cwd === tmp));
});

test('화면을 읽고, 보낸 한글 글이 프로그램에 들어간다', { skip }, async t => {
  // [L1·EP] README: lycao 터미널은 붙여 넣기 + Enter로 답장한다
  const s = await sh(PROMPT); t.after(() => P.ptyKill(s.id).catch(() => {}));
  assert.ok(await until(async () => /이름\?/.test((await P.ptyScreen(s.id)).screen)));
  await P.ptyWrite(s.id, '한글 이름');
  assert.ok(await until(async () => /받음:한글 이름/.test((await P.ptyScreen(s.id)).screen)));
});

test('정해진 키가 아니면 보내지 않는다', { skip }, async t => {
  // [L2·EP·invalid]
  const s = await sh(PROMPT); t.after(() => P.ptyKill(s.id).catch(() => {}));
  await assert.rejects(P.ptyKey(s.id, 'F13'), koRe('err.keyNotAllowed'));
  assert.ok((await P.ptyList()).some(x => x.id === s.id), '거절한 뒤에도 세션은 그대로다');
});

test('끝내면 목록에서 빠지고, 끝난 터미널에는 보내지 않는다', { skip }, async () => {
  // [ST] 열림 → 끝남  [L3·Neg] [Seq] 끝남 → 보내기
  const s = await sh(PROMPT);
  assert.ok((await P.ptyList()).some(x => x.id === s.id));
  await P.ptyKill(s.id);
  assert.ok(await until(async () => !(await P.ptyList()).some(x => x.id === s.id)));
  await assert.rejects(P.ptyWrite(s.id, '끝난 뒤'), koRe('err.ptyGone')); // 끝난 터미널에는 보내지 않는다
});

test('데몬이 이미 떠 있으면 두 번째 데몬은 그대로 물러난다', { skip }, async () => {
  // [L3·Neg] 두 번째 데몬이 소켓을 빼앗으면 첫 데몬이 든 세션이 모두 끊긴다
  await P.ensureDaemon();
  const pid = readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8');
  const s = await sh('read _');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../lib/ptyd.mjs', import.meta.url))], { env: process.env, timeout: 5000 });
  assert.equal(r.status, 0);
  assert.equal(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'), pid);
  assert.ok((await P.ptyList()) instanceof Array);
  assert.equal((await P.request({ op: 'ping' })).pid, Number(pid), '첫 데몬이 계속 답한다');
  assert.ok((await P.ptyList()).some(x => x.id === s.id), '첫 데몬이 든 세션이 그대로 있다');
  await P.ptyKill(s.id);
});

test('처음 쓸 때 데몬이 저절로 뜨고, 통로는 나만 읽고 쓴다', { skip }, async () => {
  // [L1·EP] README: 데몬은 처음 쓸 때 저절로 뜬다. 통로는 pty.sock(나만 읽고 쓰게)
  assert.equal(typeof (await P.request({ op: 'ping' })).pid, 'number');
  assert.equal(statSync(join(tmp, 'root', 'pty.sock')).mode & 0o777, 0o600);
});

test('데몬이 없을 때 둘이 한꺼번에 물어도 데몬은 하나만 뜬다', { skip }, async () => {
  // [Inv] 데이터 폴더 하나에 데몬 하나. 새 폴더를 쓰는 자식 프로세스에서 동시에 두 번 묻는다
  const root = join(tmp, 'fresh');
  const code = `const P = await import(${JSON.stringify(new URL('../lib/pty.mjs', import.meta.url).href)});
    const [a, b] = await Promise.all([P.request({ op: 'ping' }), P.request({ op: 'ping' })]);
    console.log(JSON.stringify([a.pid, b.pid]));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, LYCAO_ROOT: root, DUGOUT_ROOT: root }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; child.stdout.on('data', d => { out += d; });
  assert.equal(await new Promise(r => child.on('close', r)), 0);
  const [a, b] = JSON.parse(out);
  extra.push(a, b);
  assert.equal(a, b, '둘 다 같은 데몬이 답했다');
  assert.equal(Number(readFileSync(join(root, 'pty.pid'), 'utf8')), a);
});

test('명령 이름으로 어느 AI인지 안다', () => {
  assert.equal(P.cliOf('claude', ['--resume']), 'claude');
  assert.equal(P.cliOf('/opt/bin/codex'), 'codex');
  assert.equal(P.cliOf('opencode', ['--standalone']), 'glm');
  assert.equal(P.cliOf('vim'), null);
});

test('직접 켠 OpenCode는 --standalone이 없으면 GLM이 아니라 OpenCode로 본다', () => {
  // [DT] opencode × --standalone 있음/없음. README: lycao가 띄운 GLM만 GLM으로 보이고, 직접 켠 OpenCode는 OpenCode로 보인다
  assert.equal(P.cliOf('opencode'), 'opencode');
  assert.equal(P.cliOf('/usr/local/bin/opencode', ['--prompt', '안녕']), 'opencode');
  assert.equal(P.cliOf('/usr/local/bin/opencode', ['--standalone', '--prompt', '안녕']), 'glm');
  assert.equal(P.cliOf('agy'), 'agy');
});

test('AI 이름이 들어 있기만 한 다른 명령은 AI로 보지 않는다', () => {
  // [L3·Neg] 이름이 정확히 같을 때만
  for (const cmd of ['claude-wrapper', 'my-codex', 'glm', 'sh', '']) assert.equal(P.cliOf(cmd), null, cmd);
  assert.equal(P.cliOf('sh', ['--standalone']), null);
});

test('dugout 터미널의 Claude는 pid로 대화 기록과 이어지고, 같은 세션이 보기만 목록에 또 나오지 않는다', () => {
  const now = Date.now();
  const claude = [{ id: 'abc', pid: 500, name: '로그인 고치기', status: 'idle', state: null, since: now - 1000, reply: { label: 'Claude', text: '고쳤어요' }, entrypoint: 'cli' }];
  const ptys = [{ id: '0123abcd', cli: 'claude', cmd: 'claude', args: [], cwd: '/tmp/p/app', pid: 500, changedAt: now, title: null }];
  const list = mergeSessions({ orca: null, panes: [], ptys, claude, table: new Map(), now });
  assert.equal(list.length, 1);
  const x = list[0];
  assert.equal(x.id, 'pty:0123abcd');
  assert.equal(x.source, 'pty');
  assert.equal(x.claudeId, 'abc');
  assert.equal(x.title, '로그인 고치기');
  assert.equal(x.canReply, true);
  assert.equal(x.attach, 'lycao attach 0123abcd');
  assert.equal(x.reply.text, '고쳤어요');
});
