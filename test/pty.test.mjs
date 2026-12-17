// dugout 터미널(lib/pty.mjs, lib/ptyd.mjs): 띄우기, 목록, 보내기, 화면, 키, 끝내기, 세션 목록에 합치기.   node --test
//   진짜 node-pty로 sh를 띄운다 (AI는 부르지 않는다). 데몬은 시험 폴더의 소켓으로 따로 돈다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-pty-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const P = await import('../lib/pty.mjs');
const { mergeSessions } = await import('../lib/live.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (let t = 0; t < ms; t += 100) { const v = await f(); if (v) return v; await sleep(100); } return null; };

test.after(() => {
  try { process.kill(Number(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'))); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

test('node-pty를 읽을 수 있다', () => assert.equal(P.ptyProblem(), null));

test('띄우고, 보내고, 화면을 읽고, 끝내면 목록에서 빠진다', { skip: !!P.ptyProblem() }, async () => {
  const t = await P.request({ op: 'spawn', cli: null, cmd: 'sh', args: ['-c', 'printf "이름? "; read x; echo "받음:$x"; sleep 30'], cwd: tmp, env: { ...process.env, SHELL: '/bin/sh' } });
  assert.match(t.id, /^[0-9a-f]{8}$/);
  assert.ok((await P.ptyList()).some(x => x.id === t.id && x.cwd === tmp));
  assert.ok(await until(async () => /이름\?/.test((await P.ptyScreen(t.id)).screen)));
  await P.ptyWrite(t.id, '한글 이름');
  assert.ok(await until(async () => /받음:한글 이름/.test((await P.ptyScreen(t.id)).screen)));
  await assert.rejects(P.ptyKey(t.id, 'F13'), /보낼 수 없는 키/);
  await P.ptyKill(t.id);
  assert.ok(await until(async () => !(await P.ptyList()).some(x => x.id === t.id)));
  await assert.rejects(P.ptyWrite(t.id, '끝난 뒤'), /그 터미널이 없습니다/); // 끝난 터미널에는 보내지 않는다
});

test('데몬이 이미 떠 있으면 두 번째 데몬은 그대로 물러난다', { skip: !!P.ptyProblem() }, async () => {
  await P.ensureDaemon();
  const pid = readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8');
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [new URL('../lib/ptyd.mjs', import.meta.url).pathname], { env: process.env, timeout: 5000 });
  assert.equal(r.status, 0);
  assert.equal(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'), pid);
  assert.ok((await P.ptyList()) instanceof Array);
});

test('명령 이름으로 어느 AI인지 안다', () => {
  assert.equal(P.cliOf('claude', ['--resume']), 'claude');
  assert.equal(P.cliOf('/opt/bin/codex'), 'codex');
  assert.equal(P.cliOf('opencode', ['--standalone']), 'glm');
  assert.equal(P.cliOf('vim'), null);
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
  assert.equal(x.attach, 'duggle attach 0123abcd');
  assert.equal(x.reply.text, '고쳤어요');
});
