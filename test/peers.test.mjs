// 덕아웃끼리 통신(lib/peers.mjs, lib/peer-server.mjs): 짝 코드, 인증, 다른 기기 세션 보기·답장.   node --test
//   한 프로세스 안에서 듣는 쪽(127.0.0.1)과 붙는 쪽을 같이 돌린다. 세션은 진짜 node-pty로 띄운 sh
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-peers-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
process.env.DUGOUT_ORCA = join(tmp, 'no-orca');
process.env.DUGOUT_TMUX = join(tmp, 'no-tmux');
const P = await import('../lib/peers.mjs');
const { watchPeer } = await import('../lib/peer-server.mjs');
const L = await import('../lib/live.mjs');
const pty = await import('../lib/pty.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let stop = () => {};
test.after(() => {
  stop();
  try { process.kill(Number(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'))); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

test('Tailscale 주소만 고른다', () => {
  assert.equal(P.tailscaleAddress({ en0: [{ family: 'IPv4', address: '192.168.0.3' }], ts: [{ family: 'IPv4', address: '100.101.2.3' }] }), '100.101.2.3');
  assert.equal(P.tailscaleAddress({ en0: [{ family: 'IPv4', address: '100.200.0.1' }] }), null); // 100.64.0.0/10 밖
});

test('모든 주소로는 열지 않고, 짝 코드는 0600 파일에 비밀 값을 둔다', () => {
  assert.throws(() => P.pair({ bind: '0.0.0.0' }), /모든 주소/);
  const r = P.pair({ bind: '127.0.0.1', port: 0 });
  assert.equal(statSync(join(tmp, 'root', 'peer.json')).mode & 0o777, 0o600);
  const c = P.decodeCode(r.code);
  assert.equal(c.secret, r.conf.secret);
  assert.equal(c.secret.length, 64);
  assert.equal(P.pair({ bind: '127.0.0.1' }).conf.secret, c.secret); // 다시 해도 같은 비밀 값
  assert.notEqual(P.pair({ bind: '127.0.0.1', rotate: true }).conf.secret, c.secret);
  assert.throws(() => P.decodeCode('orca://pair?x'), /짝 코드가 아닙니다/);
});

test('짝을 지으면 그쪽 세션을 보고 답장하고, 비밀 값이 틀리면 막힌다', { skip: !!pty.ptyProblem() }, async () => {
  const port = 47000 + Math.floor(Math.random() * 900);
  const { code } = P.pair({ bind: '127.0.0.1', port });
  stop = watchPeer({ log: () => {} });
  await sleep(200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/peer/sessions`)).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${port}/peer/sessions`, { headers: { authorization: 'Bearer ' + 'x'.repeat(64) } })).status, 401);
  const j = await P.join(code, { name: 'far' });
  assert.equal(j.name, 'far');
  assert.equal(statSync(join(tmp, 'root', 'peers.json')).mode & 0o777, 0o600);

  const t = await pty.request({ op: 'spawn', cmd: 'sh', args: ['-c', 'while read x; do echo "받음:$x"; done'], cwd: tmp, env: { ...process.env, SHELL: '/bin/sh' } });
  const list = await L.collectSessions();
  const x = list.find(s => s.id === `p:far:pty:${t.id}`);
  assert.ok(x, '붙은 기기의 세션이 목록에 나온다');
  assert.equal(x.source, 'peer'); assert.equal(x.via, 'pty'); assert.equal(x.canReply, true);
  assert.equal(list.filter(s => s.id === `pty:${t.id}`).length, 1); // 이 시험은 한 기기라 자기 것도 보인다. 그쪽 목록에는 붙은 기기 것이 다시 실리지 않는다
  const theirs = await P.call(P.loadPeers()[0], 'GET', '/peer/sessions');
  assert.ok(theirs.sessions.every(s => s.source !== 'peer'));

  await L.sendToSession(x.id, '멀리서 보냄');
  await sleep(500);
  assert.match((await L.sessionDetail(x.id)).screen, /받음:멀리서 보냄/);
  await L.closeSession(x.id);
  await sleep(500);
  assert.equal((await pty.ptyList()).length, 0);

  P.unjoin('far');
  assert.equal(P.loadPeers().length, 0);
  assert.throws(() => P.splitPeerId('p:far:pty:abc'), /붙은 기기의 세션이 아닙니다/);
});
