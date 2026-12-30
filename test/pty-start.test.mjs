// 웹의 "터미널 세션" 띄우기(lib/pty.mjs의 startPtySession)와 목록 읽기: 데몬에 무엇을 띄우라고 하는지 본다.   node --test
//   진짜 데몬 대신 시험이 연 소켓(<ROOT>/pty.sock)이 요청을 받아 적는다. 그래서 claude·codex 같은 진짜 CLI는 실행되지 않는다
//   GLM의 모델 찾기(opencode models)는 PATH 앞에 둔 가짜 opencode가 답한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-ptys-')));
const root = join(tmp, 'root'), bin = join(tmp, 'bin'), work = join(tmp, 'work');
for (const d of [root, bin, work]) mkdirSync(d);
process.env.LYCAO_ROOT = root; process.env.DUGOUT_ROOT = root;
delete process.env.OPENCODE_CONFIG_CONTENT;
writeFileSync(join(bin, 'opencode'), `#!/bin/sh\nprintf '%s\\n' anthropic/claude-sonnet zai-coding-plan/glm-4.6 zai-coding-plan/glm-5.4 zai-coding-plan/glm-4.5-air\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const P = await import('../lib/pty.mjs');
const SOCK = join(root, 'pty.sock'), PID = join(root, 'pty.pid');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 가짜 데몬: 받은 요청을 적고, ping에는 살아 있다고, 그 밖에는 answer(요청)로 답한다
function fakeDaemon(t, answer = m => ({ id: '0a1b2c3d', cli: m.cli, cmd: m.cmd, args: m.args, cwd: m.cwd })) {
  const got = [];
  const srv = createServer(sock => {
    let buf = ''; sock.setEncoding('utf8'); sock.on('error', () => {});
    sock.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); got.push(m);
        let out; try { out = { ok: true, result: m.op === 'ping' ? { ok: true, pid: process.pid } : answer(m) }; } catch (e) { out = { ok: false, error: e.message }; }
        sock.write(JSON.stringify(out) + '\n');
      }
    });
  });
  t.after(() => new Promise(r => srv.close(r)));
  return new Promise(r => srv.listen(SOCK, () => r({ got, spawns: () => got.filter(m => m.op === 'spawn') })));
}
const skip = P.ptyProblem() ? 'node-pty를 읽지 못했다' : false;

for (const cli of ['claude', 'codex']) test(`${cli}는 첫 메시지를 마지막 인자로 넘겨 띄우고, 세션 id는 pty:<id>다`, { skip }, async t => {
  // [L1·EP] README: Claude Code, Codex, OpenCode, GLM은 첫 메시지도 같이 넘긴다. ARCHITECTURE: id는 pty:<8자리>
  const d = await fakeDaemon(t);
  const r = await P.startPtySession({ cli, cwd: work, text: '로그인 버그 고쳐 줘' });
  assert.equal(r.id, 'pty:0a1b2c3d');
  assert.equal(d.spawns().length, 1);
  const m = d.spawns()[0];
  assert.deepEqual([m.cli, m.cmd, m.args, m.cwd], [cli, cli, ['로그인 버그 고쳐 줘'], work]);
  assert.equal('OPENCODE_CONFIG_CONTENT' in m.env, false, 'GLM 설정은 GLM에만 넘긴다');
});

test('OpenCode는 첫 메시지를 --prompt 뒤에 넘긴다', { skip }, async t => {
  // [L1·EP]
  const d = await fakeDaemon(t);
  await P.startPtySession({ cli: 'opencode', cwd: work, text: '테스트 돌려 줘' });
  const m = d.spawns()[0];
  assert.deepEqual([m.cli, m.cmd, m.args], ['opencode', 'opencode', ['--prompt', '테스트 돌려 줘']]);
  assert.equal('OPENCODE_CONFIG_CONTENT' in m.env, false);
});

test('GLM은 OpenCode를 --standalone으로 띄우고 가장 새 GLM 모델을 설정 환경 변수로 넘긴다', { skip }, async t => {
  // [L1·EP] README: GLM은 OpenCode를 자기만의 서버(--standalone)로 띄우고 최신 GLM 모델을 쓴다 (설정 환경 변수로 넘긴다)
  const d = await fakeDaemon(t);
  const r = await P.startPtySession({ cli: 'glm', cwd: work, text: '리팩터링 계획 세워 줘' });
  assert.equal(r.id, 'pty:0a1b2c3d');
  const m = d.spawns()[0];
  assert.deepEqual([m.cli, m.cmd, m.args], ['glm', 'opencode', ['--standalone', '--prompt', '리팩터링 계획 세워 줘']]);
  assert.deepEqual(JSON.parse(m.env.OPENCODE_CONFIG_CONTENT), { model: 'zai-coding-plan/glm-5.4' });
});

test('Antigravity는 첫 메시지를 넘기지 못하므로 인자 없이 띄운다', { skip }, async t => {
  // [L3·Neg] README: 첫 메시지를 넘기는 것은 Claude Code, Codex, OpenCode, GLM뿐이다
  const d = await fakeDaemon(t);
  await P.startPtySession({ cli: 'agy', cwd: work, text: '이 글은 넘어가면 안 된다' });
  const m = d.spawns()[0];
  assert.deepEqual([m.cli, m.cmd, m.args], ['agy', 'agy', []]);
});

test('첫 메시지가 없거나 공백뿐이면 인자 없이 띄우고, 앞뒤 공백은 떼고 넘긴다', { skip }, async t => {
  // [L2·BV] 글 없음 · 빈 글 · 공백뿐 · 앞뒤 공백
  const d = await fakeDaemon(t);
  for (const text of [undefined, '', '   \n']) await P.startPtySession({ cli: 'claude', cwd: work, text });
  await P.startPtySession({ cli: 'claude', cwd: work, text: '  배포 준비해 줘\n' });
  assert.deepEqual(d.spawns().map(m => m.args), [[], [], [], ['배포 준비해 줘']]);
});

test('데몬이 못 띄웠다고 답하면 그 이유로 실패한다', { skip }, async t => {
  // [L2·EP·invalid]
  await fakeDaemon(t, () => { throw new Error('데몬이 적은 까닭'); });
  await assert.rejects(P.startPtySession({ cli: 'claude', cwd: join(tmp, 'gone') }), /데몬이 적은 까닭/);
});

for (const cli of ['vim', 'sh', '', undefined]) test(`띄울 수 있는 AI가 아니면(${JSON.stringify(cli)}) 거절하고 데몬에 아무것도 시키지 않는다`, { skip }, async t => {
  // [L3·Neg] 웹에서 온 이름으로 아무 명령이나 띄우지 않는다
  const d = await fakeDaemon(t);
  await assert.rejects(P.startPtySession({ cli, cwd: work, text: 'x' }), koRe('err.cliNotAllowed'));
  assert.equal(d.got.length, 0, '데몬에 묻지도 않는다');
});

test('목록은 데몬이 준 그대로 돌려준다', { skip }, async t => {
  // [L1·EP]
  const rows = [{ id: '11112222', cli: 'claude', cmd: 'claude', args: [], cwd: work, pid: 4242 }];
  const d = await fakeDaemon(t, m => { if (m.op !== 'list') throw new Error('목록만'); return rows; });
  assert.deepEqual(await P.ptyList(), rows);
  assert.deepEqual(d.got.map(m => m.op), ['list'], '목록을 읽을 때는 ping도 띄우기도 하지 않는다');
});

test('데몬이 없을 때 목록을 물으면 데몬을 띄우지 않고 빈 목록을 준다', { skip }, async () => {
  // [L3·Neg] 화면이 5초마다 목록을 묻는다. 그것만으로 데몬이 뜨면 안 된다
  assert.equal(existsSync(SOCK), false, '이 시험에서는 가짜 데몬도 없다');
  assert.deepEqual(await P.ptyList(), []);
  assert.equal(existsSync(SOCK), false);
  assert.equal(existsSync(PID), false, '진짜 데몬이 뜨면 pty.pid가 생긴다');
});

test('이 파일의 시험은 진짜 데몬을 한 번도 띄우지 않았다', { skip }, () => {
  // [Inv] 가짜 데몬이 살아 있다고 답하므로 ensureDaemon이 lib/ptyd.mjs를 실행하지 않는다
  assert.equal(existsSync(PID), false);
});
