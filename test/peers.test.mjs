// 덕아웃끼리 통신(lib/peers.mjs, lib/peer-server.mjs): 짝 코드, 인증, 다른 기기 세션 보기·답장.   node --test
//   한 프로세스 안에서 듣는 쪽(127.0.0.1)과 붙는 쪽을 같이 돌린다. 세션은 진짜 node-pty로 띄운 sh
//   그쪽 기기는 127.0.0.1의 가짜 HTTP 서버로 대신하고, Tailscale 주소는 os.networkInterfaces를 바꿔 넣는다 (진짜 주소로는 듣지도 붙지도 않는다)
//   듣는 쪽 인증·받는 범위는 test/peer-server.test.mjs, 명령은 test/peer-cli.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-peers-'));
const ROOT = join(tmp, 'root');
// LYCAO_ROOT가 먼저 읽힌다 (lib/room.mjs). 둘 다 넣어야 진짜 peer.json·peers.json을 건드리지 않는다
process.env.LYCAO_ROOT = ROOT;
process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
process.env.DUGOUT_ORCA = join(tmp, 'no-orca');
process.env.DUGOUT_TMUX = join(tmp, 'no-tmux');
const P = await import('../lib/peers.mjs');
const { watchPeer } = await import('../lib/peer-server.mjs');
const L = await import('../lib/live.mjs');
const pty = await import('../lib/pty.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };
let stop = () => {};
test.after(() => {
  stop();
  try { process.kill(Number(readFileSync(join(tmp, 'root', 'pty.pid'), 'utf8'))); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

const CONF = join(ROOT, 'peer.json'), LIST = join(ROOT, 'peers.json');
const SECRET = 'a1b2c3d4'.repeat(8); // 64자
const clean = () => { rmSync(CONF, { force: true }); rmSync(LIST, { force: true }); };
const put = (f, v) => { mkdirSync(ROOT, { recursive: true }); writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
const saved = f => JSON.parse(readFileSync(f, 'utf8'));
const mode = f => statSync(f).mode & 0o777;
// 페어링 코드를 lib의 함수 없이 만들고 푼다 (README: dugout1:…, 코드에 든 것은 주소·비밀 값·이름)
const codeOf = o => 'dugout1:' + Buffer.from(JSON.stringify(o)).toString('base64url');
const openCode = c => JSON.parse(Buffer.from(c.replace(/^dugout1:/, ''), 'base64url').toString('utf8'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
// 이 기기의 네트워크 주소를 바꿔 넣는다 (진짜 Tailscale 주소를 읽지 않게)
function ifaces(t, v) {
  const m = t.mock.method(os, 'networkInterfaces', () => v); syncBuiltinESMExports();
  t.after(() => { m.mock.restore(); syncBuiltinESMExports(); });
}
const v4 = address => ({ family: 'IPv4', address });
// 그쪽 기기 흉내: 받은 요청을 적고 reply(요청)가 준 [상태, 본문]으로 답한다. 아무것도 안 주면 답하지 않는다
async function fakePeer(t, reply = () => [200, { name: 'box', os: 'linux' }]) {
  const got = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const d of req) body += d;
    const r = { method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers['content-type'] ?? null, body };
    got.push(r);
    const out = reply(r); if (!out) return;
    res.writeHead(out[0], { 'content-type': 'application/json' }); res.end(typeof out[1] === 'string' ? out[1] : JSON.stringify(out[1]));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return { got, url: `http://127.0.0.1:${srv.address().port}` };
}

// ---------- 이 기기의 Tailscale 주소 ----------
test('Tailscale 주소만 고른다', () => {
  assert.equal(P.tailscaleAddress({ en0: [{ family: 'IPv4', address: '192.168.0.3' }], ts: [{ family: 'IPv4', address: '100.101.2.3' }] }), '100.101.2.3');
  assert.equal(P.tailscaleAddress({ en0: [{ family: 'IPv4', address: '100.200.0.1' }] }), null); // 100.64.0.0/10 밖
});

test('Tailscale 대역(100.64.0.0/10)의 양 끝은 고르고, 한 칸 밖은 고르지 않는다', () => {
  // [L2·BV] 100.64.0.0 ~ 100.127.255.255
  for (const [address, want] of [['100.63.255.255', null], ['100.64.0.0', '100.64.0.0'], ['100.127.255.255', '100.127.255.255'], ['100.128.0.0', null]]) {
    assert.equal(P.tailscaleAddress({ utun4: [v4(address)] }), want, address);
  }
});

test('집·회사·공인 주소와 이 기기 안 주소는 Tailscale 주소로 치지 않는다', () => {
  // [L3·Neg] 다른 기기에서 닿는 주소로 저절로 듣기 시작하면 안 된다
  for (const address of ['192.168.0.3', '10.0.0.5', '172.16.4.1', '127.0.0.1', '8.8.8.8', '100.0.0.1', '101.64.0.1', '0.0.0.0']) {
    assert.equal(P.tailscaleAddress({ en0: [v4(address)] }), null, address);
  }
});

test('IPv6 주소뿐이거나 주소가 없으면 Tailscale 주소가 없다고 본다', () => {
  // [L2·EP] 빈 목록 · 인터페이스에 주소 없음 · IPv6뿐
  assert.equal(P.tailscaleAddress({}), null);
  assert.equal(P.tailscaleAddress({ utun4: undefined, en0: [] }), null);
  assert.equal(P.tailscaleAddress({ utun4: [{ family: 'IPv6', address: 'fd7a:115c:a1e0::1' }] }), null);
  // [Assumption] 옛 Node는 family를 숫자 4로 준다
  assert.equal(P.tailscaleAddress({ utun4: [{ family: 4, address: '100.70.1.2' }] }), '100.70.1.2');
});

test('주소가 여럿이면 앞의 다른 주소를 건너뛰고 첫 Tailscale 주소를 고른다', () => {
  // [Prio]
  assert.equal(P.tailscaleAddress({ lo0: [v4('127.0.0.1')], en0: [{ family: 'IPv6', address: 'fe80::1' }, v4('192.168.0.3')], utun4: [v4('100.90.1.1')], utun5: [v4('100.91.2.2')] }), '100.90.1.1');
});

// ---------- pair: 이 기기가 듣기 시작한다 ----------
test('모든 주소로는 열지 않는다', () => {
  // [L3·Neg] README: 0.0.0.0으로는 열지 않는다
  clean();
  assert.throws(() => P.pair({ bind: '0.0.0.0' }), koRe('err.bindAll'));
  assert.throws(() => P.pair({ bind: '::' }), koRe('err.bindAll'));
  assert.equal(existsSync(CONF), false, '거절하면 듣는 설정도 남기지 않는다');
});

// pair는 설정 파일만 쓰고 포트를 열지 않는다 (듣는 것은 ui/server.mjs의 watchPeer). 그래서 아래 시험이 실제로 모든 주소에 열지는 않는다
for (const bind of ['0', '::0', '0:0:0:0:0:0:0:0']) test(`모든 주소를 뜻하는 다른 표기(${bind})로도 열지 않는다`, () => {
  // [L3·Neg] README: 0.0.0.0으로는 열지 않는다. ARCHITECTURE: 0.0.0.0 거부
  clean();
  assert.throws(() => P.pair({ bind }), koRe('err.bindAll'));
  assert.equal(existsSync(CONF), false);
});

test('짝 코드는 0600 파일에 비밀 값을 둔다', () => {
  // [L1·EP] README: peer.json은 나만 읽게(0600) 저장된다
  clean();
  const r = P.pair({ bind: '127.0.0.1', port: 0 });
  assert.equal(statSync(join(tmp, 'root', 'peer.json')).mode & 0o777, 0o600);
  const c = P.decodeCode(r.code);
  assert.equal(c.secret, r.conf.secret);
  assert.equal(c.secret.length, 64);
  assert.match(c.secret, /^[0-9a-f]{64}$/);
  assert.deepEqual([saved(CONF).on, saved(CONF).bind, saved(CONF).secret], [true, '127.0.0.1', r.conf.secret]);
});

test('다시 pair해도 비밀 값이 같고, rotate를 주면 새 값이 된다', () => {
  // [L1·EP] README: 새 비밀 값은 lycao pair --rotate
  clean();
  const c = P.decodeCode(P.pair({ bind: '127.0.0.1', port: 0 }).code);
  assert.equal(P.pair({ bind: '127.0.0.1' }).conf.secret, c.secret); // 다시 해도 같은 비밀 값
  const rotated = P.pair({ bind: '127.0.0.1', rotate: true });
  assert.notEqual(rotated.conf.secret, c.secret);
  assert.match(rotated.conf.secret, /^[0-9a-f]{64}$/);
  assert.equal(saved(CONF).secret, rotated.conf.secret, '파일에도 새 값이 들어간다');
  assert.equal(mode(CONF), 0o600);
});

test('페어링 코드가 아닌 글은 받지 않는다', () => {
  // [L2·EP·invalid]
  assert.throws(() => P.decodeCode('orca://pair?x'), koRe('err.pairNotCode'));
});

test('Tailscale 주소가 없고 들을 주소도 안 주면 pair는 거절하고 설정을 남기지 않는다', t => {
  // [L2·EP·invalid] README: 그 기기의 Tailscale 주소만
  clean(); ifaces(t, { lo0: [v4('127.0.0.1')], en0: [v4('192.168.0.3')] });
  assert.throws(() => P.pair(), koRe('err.noTailscale'));
  assert.equal(existsSync(CONF), false);
});

test('들을 주소를 안 주면 이 기기의 Tailscale 주소와 포트 4748로 듣고, 코드에 그 주소가 든다', t => {
  // [L1·EP] README: lycao pair를 한 기기만 듣는다(포트 4748, 그 기기의 Tailscale 주소만)
  clean(); ifaces(t, { en0: [v4('192.168.0.3')], utun4: [v4('100.101.2.3')] });
  const r = P.pair({ name: 'studio' });
  assert.deepEqual([r.conf.on, r.conf.bind, r.conf.port, r.conf.address, r.loopback], [true, '100.101.2.3', 4748, '100.101.2.3', false]);
  assert.equal(P.PEER_PORT, 4748);
  const o = openCode(r.code);
  assert.deepEqual([o.u, o.k, o.n], ['http://100.101.2.3:4748', r.conf.secret, 'studio']);
});

test('상대가 부를 주소(address)를 따로 주면 코드에는 그 주소가, 듣는 곳에는 bind가 들어간다', () => {
  // [L1·EP] README: --bind(들을 주소)와 --address(상대가 부를 주소)
  clean();
  const r = P.pair({ bind: '127.0.0.1', address: '100.101.2.3', port: 5123 });
  assert.deepEqual([r.conf.bind, r.conf.address, r.conf.port], ['127.0.0.1', '100.101.2.3', 5123]);
  assert.equal(openCode(r.code).u, 'http://100.101.2.3:5123');
  // [L2·EP] IPv6 주소는 대괄호로 싸야 주소로 읽힌다
  const six = P.pair({ bind: '127.0.0.1', address: 'fd7a:115c:a1e0::1', port: 5123 });
  assert.equal(openCode(six.code).u, 'http://[fd7a:115c:a1e0::1]:5123');
  assert.equal(P.decodeCode(six.code).url, 'http://[fd7a:115c:a1e0::1]:5123');
});

test('bind가 이 기기 안 주소면 다른 기기에서 닿지 않는다고 알려 준다', () => {
  // [DT] loopback 여부
  clean();
  assert.equal(P.pair({ bind: '127.0.0.1' }).loopback, true);
  assert.equal(P.pair({ bind: '100.101.2.3' }).loopback, false);
});

test('포트가 숫자가 아니거나 0이면 4748로 듣는다', () => {
  // [L2·BV] [Assumption] 잘못된 포트를 거절하지 않고 기본 포트를 쓴다
  clean();
  for (const port of [0, 'abc', undefined, '']) assert.equal(P.pair({ bind: '127.0.0.1', port }).conf.port, 4748, String(port));
  assert.equal(P.pair({ bind: '127.0.0.1', port: '5123' }).conf.port, 5123);
});

test('이 기기 이름이 이름표로 쓸 수 없는 글이면 코드에는 lycao로 넣는다', () => {
  // [L2·EP] [Assumption] 이름표는 영문·숫자·._- 40자까지
  clean();
  assert.equal(openCode(P.pair({ bind: '127.0.0.1', name: '내 맥북 프로' }).code).n, 'lycao');
  assert.equal(openCode(P.pair({ bind: '127.0.0.1', name: 'x'.repeat(41) }).code).n, 'lycao');
  assert.equal(openCode(P.pair({ bind: '127.0.0.1', name: 'x'.repeat(40) }).code).n, 'x'.repeat(40));
});

// ---------- 듣는 설정 읽기 · 끄기 ----------
test('pair를 한 적이 없으면 듣지 않는 것으로 읽고, 끄기는 없는 설정을 만들지 않는다', () => {
  // [L3·Neg] README: 기본은 꺼짐이고, lycao pair를 한 기기만 듣는다
  clean();
  assert.equal(P.loadPeerConf(), null);
  P.unpairSelf();
  assert.equal(existsSync(CONF), false);
  assert.equal(P.loadPeerConf(), null);
});

test('pair하면 듣는 설정이 읽히고, 끄면 읽히지 않는다. 다시 pair하면 전의 비밀 값으로 켜진다', () => {
  // [ST] 꺼짐 → 켜짐 → 꺼짐 → 켜짐. README: 듣기 끄기는 lycao unpair
  clean();
  const { conf } = P.pair({ bind: '127.0.0.1', port: 5123 });
  assert.deepEqual(P.loadPeerConf(), { on: true, bind: '127.0.0.1', port: 5123, address: '127.0.0.1', secret: conf.secret });
  P.unpairSelf();
  assert.equal(P.loadPeerConf(), null);
  assert.equal(saved(CONF).on, false);
  assert.equal(mode(CONF), 0o600, '끈 뒤에도 나만 읽는다');
  // [Assumption] 끄기는 비밀 값을 지우지 않아서, 다시 켜면 전에 붙은 기기가 그대로 닿는다
  assert.equal(saved(CONF).secret, conf.secret);
  assert.equal(P.pair({ bind: '127.0.0.1', port: 5123 }).conf.secret, conf.secret);
  assert.equal(P.loadPeerConf().on, true);
});

for (const [name, body] of [
  ['깨진 JSON', '{ "on": true, "secret": '],
  ['on이 false', { on: false, bind: '127.0.0.1', port: 5123, secret: SECRET }],
  ['비밀 값이 없음', { on: true, bind: '127.0.0.1', port: 5123 }],
  ['비밀 값이 글이 아님', { on: true, bind: '127.0.0.1', port: 5123, secret: 12345678901234567890123456789012 }],
  ['비밀 값이 31자', { on: true, bind: '127.0.0.1', port: 5123, secret: 'k'.repeat(31) }],
]) test(`peer.json이 ${name}이면 듣지 않는 것으로 읽는다`, () => {
  // [L3·Neg] [L2·BV] 짧거나 없는 비밀 값으로는 통로를 열지 않는다
  put(CONF, body);
  assert.equal(P.loadPeerConf(), null);
});

test('저장된 비밀 값이 32자보다 짧으면 pair가 새로 만들고, 32자면 그대로 쓴다', () => {
  // [L2·BV] [Assumption] 최소 길이 32자는 문서에 없다
  put(CONF, { on: true, bind: '127.0.0.1', port: 5123, secret: 'k'.repeat(31) });
  assert.match(P.pair({ bind: '127.0.0.1' }).conf.secret, /^[0-9a-f]{64}$/);
  put(CONF, { on: true, bind: '127.0.0.1', port: 5123, secret: 'k'.repeat(32) });
  assert.equal(P.pair({ bind: '127.0.0.1' }).conf.secret, 'k'.repeat(32));
  assert.equal(P.loadPeerConf().secret, 'k'.repeat(32));
});

// ---------- 짝 코드 풀기 ----------
test('짝 코드에서 주소·비밀 값·이름을 꺼낸다. 앞뒤 공백은 무시한다', () => {
  // [L1·EP]
  const code = codeOf({ u: 'http://100.101.2.3:4748', k: SECRET, n: 'win' });
  assert.deepEqual(P.decodeCode(code), { url: 'http://100.101.2.3:4748', secret: SECRET, name: 'win' });
  assert.deepEqual(P.decodeCode(`  ${code}\n`), { url: 'http://100.101.2.3:4748', secret: SECRET, name: 'win' });
  assert.equal(P.encodeCode({ u: 'http://100.101.2.3:4748', k: SECRET, n: 'win' }), code);
});

for (const [name, code, why] of [
  ['빈 글', '', koRe('err.pairNotCode')],
  ['없는 값', undefined, koRe('err.pairNotCode')],
  ['접두어만', 'dugout1:', koRe('err.pairNotCode')],
  ['다른 버전 접두어', 'dugout2:' + codeOf({ u: 'http://100.101.2.3:4748', k: SECRET }).slice(8), koRe('err.pairNotCode')],
  ['JSON이 아닌 내용', 'dugout1:' + Buffer.from('주소=100.101.2.3').toString('base64url'), koRe('err.pairUnreadable')],
  ['https 주소', codeOf({ u: 'https://100.101.2.3:4748', k: SECRET }), koRe('err.pairInvalid')],
  ['경로가 붙은 주소', codeOf({ u: 'http://100.101.2.3:4748/api/tasks', k: SECRET }), koRe('err.pairInvalid')],
  ['계정이 든 주소', codeOf({ u: 'http://user@100.101.2.3:4748', k: SECRET }), koRe('err.pairInvalid')],
  ['주소 없음', codeOf({ k: SECRET }), koRe('err.pairInvalid')],
  ['비밀 값 없음', codeOf({ u: 'http://100.101.2.3:4748' }), koRe('err.pairInvalid')],
  ['31자 비밀 값', codeOf({ u: 'http://100.101.2.3:4748', k: 'k'.repeat(31) }), koRe('err.pairInvalid')],
  ['글이 아닌 비밀 값', codeOf({ u: 'http://100.101.2.3:4748', k: 12345678901234567890123456789012 }), koRe('err.pairInvalid')],
  ['JSON null', codeOf(null), koRe('err.pairInvalid')],
]) test(`페어링 코드가 ${name}이면 받지 않는다`, () => {
  // [L2·EP·invalid] 실패 원인마다 하나
  assert.throws(() => P.decodeCode(code), why);
});

test('짝 코드의 비밀 값이 32자면 받고, 이름이 이름표로 쓸 수 없는 글이면 이름만 버린다', () => {
  // [L2·BV] [Assumption] 최소 길이 32자  [L3·Neg] 이름은 세션 id(p:<이름>:…)에 들어가므로 콜론·공백을 받지 않는다
  assert.equal(P.decodeCode(codeOf({ u: 'http://100.101.2.3:4748', k: 'k'.repeat(32) })).secret, 'k'.repeat(32));
  for (const n of ['a:b', 'my mac', '', 'x'.repeat(41), undefined]) {
    assert.deepEqual(P.decodeCode(codeOf({ u: 'http://100.101.2.3:4748', k: SECRET, n })), { url: 'http://100.101.2.3:4748', secret: SECRET, name: null }, String(n));
  }
});

test('짝 코드의 이름이 글이 아니면(숫자) 이름을 버린다', () => {
  // [L2·EP·invalid] [Assumption] 이름표는 글이어야 한다 (세션 id p:<이름>:… 에 들어간다)
  assert.equal(P.decodeCode(codeOf({ u: 'http://100.101.2.3:4748', k: SECRET, n: 7 })).name, null);
});

// ---------- join · unjoin: 이 기기가 붙는다 ----------
test('이름표는 직접 준 이름, 코드의 이름, 그 기기가 알려 준 이름, peer 순으로 정한다', async t => {
  // [Prio] --name > 코드 > 그쪽 이름 > peer. README: --name win 으로 이름표를 정할 수 있다
  clean();
  const box = await fakePeer(t), anon = await fakePeer(t, () => [200, { os: 'linux' }]);
  assert.equal((await P.join(codeOf({ u: box.url, k: SECRET, n: 'from-code' }), { name: 'win' })).name, 'win');
  assert.equal((await P.join(codeOf({ u: box.url, k: SECRET, n: 'from-code' }))).name, 'from-code');
  assert.equal((await P.join(codeOf({ u: box.url, k: SECRET }))).name, 'box');
  assert.equal((await P.join(codeOf({ u: anon.url, k: SECRET }))).name, 'peer');
  assert.deepEqual(P.loadPeers().map(p => p.name).sort(), ['box', 'peer']);
});

test('붙으면 주소·비밀 값을 0600 파일에 두고, 붙기 전에 그 기기에 비밀 값으로 한 번 물어본다', async t => {
  // [L1·EP] README: peers.json(붙은 곳)은 나만 읽게(0600) 저장된다
  clean();
  const box = await fakePeer(t);
  const r = await P.join(codeOf({ u: box.url, k: SECRET, n: 'win' }));
  assert.deepEqual(r, { name: 'win', url: box.url, os: 'linux' });
  assert.deepEqual(saved(LIST), [{ name: 'win', url: box.url, secret: SECRET }]);
  assert.equal(mode(LIST), 0o600);
  assert.deepEqual(box.got.map(q => [q.method, q.url, q.auth]), [['GET', '/peer/ping', `Bearer ${SECRET}`]]);
});

test('그 기기에 닿지 않으면 붙지 않고 저장도 하지 않는다', async () => {
  // [L2·EP·invalid] [L3·Neg]
  clean();
  const port = await freePort();
  await assert.rejects(P.join(codeOf({ u: `http://127.0.0.1:${port}`, k: SECRET, n: 'win' })), koRe('err.peerUnreachable', { url: `http://127.0.0.1:${port}` }));
  assert.equal(existsSync(LIST), false);
});

test('그 기기가 비밀 값이 틀렸다고 하면 붙지 않고 저장도 하지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg] 옛 코드(rotate 전)로는 붙지 못한다
  clean();
  const box = await fakePeer(t, () => [401, { error: ko('err.pairMismatch') }]);
  await assert.rejects(P.join(codeOf({ u: box.url, k: SECRET, n: 'win' })), koRe('err.pairMismatch'));
  assert.equal(existsSync(LIST), false);
});

test('이름표로 쓸 수 없는 이름을 주면 붙지 않고 저장도 하지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg]
  clean();
  const box = await fakePeer(t);
  for (const name of ['my mac', 'a:b', 'x'.repeat(41), '']) {
    await assert.rejects(P.join(codeOf({ u: box.url, k: SECRET }), { name }), koRe('err.peerName'), name);
  }
  assert.equal(existsSync(LIST), false);
});

test('같은 이름이나 같은 주소로 다시 붙으면 줄이 늘지 않고 새 것으로 바뀐다', async t => {
  // [Inv] 이름과 주소는 목록에서 하나씩만
  clean();
  const a = await fakePeer(t), b = await fakePeer(t);
  await P.join(codeOf({ u: a.url, k: SECRET }), { name: 'win' });
  await P.join(codeOf({ u: b.url, k: 'n'.repeat(64) }), { name: 'win' });
  assert.deepEqual(saved(LIST), [{ name: 'win', url: b.url, secret: 'n'.repeat(64) }], '같은 이름: 주소와 비밀 값이 새 것으로');
  await P.join(codeOf({ u: b.url, k: 'n'.repeat(64) }), { name: 'wsl' });
  assert.deepEqual(saved(LIST), [{ name: 'wsl', url: b.url, secret: 'n'.repeat(64) }], '같은 주소: 이름이 새 것으로');
  await P.join(codeOf({ u: a.url, k: SECRET }), { name: 'mini' });
  assert.deepEqual(P.loadPeers().map(p => p.name), ['wsl', 'mini']);
});

test('붙은 기기를 떼면 그 기기만 빠지고, 붙은 적 없는 이름은 거절한다', () => {
  // [L1·EP] [L2·EP·invalid] README: 붙은 기기 떼기는 lycao unpair <이름>
  const list = [{ name: 'win', url: 'http://100.101.2.3:4748', secret: SECRET }, { name: 'mini', url: 'http://100.101.2.4:4748', secret: SECRET }];
  put(LIST, list);
  assert.throws(() => P.unjoin('nobody'), koRe('err.peerNotPaired', { name: 'nobody' }));
  assert.deepEqual(saved(LIST), list, '거절하면 목록은 그대로다');
  P.unjoin('win');
  assert.deepEqual(saved(LIST), [list[1]]);
  assert.equal(mode(LIST), 0o600);
  assert.throws(() => P.unjoin('win'), koRe('err.peerNotPaired'), '두 번 떼지 못한다');
});

test('peers.json에서 이름·주소·비밀 값이 온전한 줄만 붙은 기기로 읽는다', () => {
  // [L3·Neg] 손으로 고쳐 깨진 줄로 요청을 보내지 않는다
  const good = { name: 'win', url: 'http://100.101.2.3:4748', secret: SECRET };
  put(LIST, [good, { name: 'my mac', url: 'http://100.101.2.4:4748', secret: SECRET }, { name: 'ftp', url: 'ftp://100.101.2.5', secret: SECRET }, { name: 'no-secret', url: 'http://100.101.2.6:4748' }, { url: 'http://100.101.2.7:4748', secret: SECRET }, null, 'win']);
  assert.deepEqual(P.loadPeers(), [good]);
  put(LIST, '[{ "name": "win", ');
  assert.deepEqual(P.loadPeers(), []);
  rmSync(LIST);
  assert.deepEqual(P.loadPeers(), []);
});

// ---------- 붙은 기기의 세션 id ----------
test('붙은 기기 세션 id는 p:<이름>:<그쪽 id>이고, 그쪽 id에 든 콜론은 그대로 둔다', () => {
  // [L1·EP] ARCHITECTURE: 붙은 기기 세션 id는 p:<이름>:<그쪽 id>
  const win = { name: 'win', url: 'http://100.101.2.3:4748', secret: SECRET };
  put(LIST, [win]);
  assert.equal(P.peerId('win', 'tmux:%3'), 'p:win:tmux:%3');
  assert.deepEqual(P.splitPeerId('p:win:tmux:%3'), { peer: win, id: 'tmux:%3' });
  assert.deepEqual(P.splitPeerId('p:win:pty:0a1b2c3d'), { peer: win, id: 'pty:0a1b2c3d' });
});

test('붙은 기기의 세션 id가 아니면 어느 기기로도 풀지 않는다', () => {
  // [L3·Neg] 이 기기 세션 id나 붙지 않은 이름으로 다른 기기에 요청이 나가면 안 된다
  put(LIST, [{ name: 'win', url: 'http://100.101.2.3:4748', secret: SECRET }]);
  for (const id of ['pty:0a1b2c3d', 'tmux:%3', 'p:win', 'p:win:', 'p::pty:0a1b2c3d', 'p:mini:pty:0a1b2c3d', 'r:win:abc-1', 'P:win:pty:0a1b2c3d', '', undefined]) {
    assert.throws(() => P.splitPeerId(id), koRe('err.peerNotSession'), String(id));
  }
});

// ---------- 붙은 기기에 묻기 ----------
test('붙은 기기에는 비밀 값을 Bearer로 붙여 묻고, 보낼 것이 있을 때만 JSON 본문을 싣는다', async t => {
  // [L1·EP] ARCHITECTURE: Bearer 비밀 값
  const box = await fakePeer(t, () => [200, { ok: true }]);
  const peer = { name: 'win', url: box.url, secret: SECRET };
  assert.deepEqual(await P.call(peer, 'GET', '/peer/ping'), { ok: true });
  assert.deepEqual(await P.call(peer, 'POST', '/peer/sessions/x/message', { text: '안녕' }), { ok: true });
  assert.deepEqual(box.got, [
    { method: 'GET', url: '/peer/ping', auth: `Bearer ${SECRET}`, type: null, body: '' },
    { method: 'POST', url: '/peer/sessions/x/message', auth: `Bearer ${SECRET}`, type: 'application/json', body: '{"text":"안녕"}' },
  ]);
});

test('그 기기가 에러로 답하면 그 문구로, 문구가 없으면 기기 이름과 상태 번호로 실패한다', async t => {
  // [L2·EP·invalid] 원인마다: 문구 있는 에러 · 문구 없는 에러 · 이름 없는 기기
  const said = await fakePeer(t, () => [400, { error: '보낼 글이 없습니다.' }]), mute = await fakePeer(t, () => [500, '<html>고장</html>']);
  await assert.rejects(P.call({ name: 'win', url: said.url, secret: SECRET }, 'GET', '/peer/ping'), { message: '보낼 글이 없습니다.' });
  await assert.rejects(P.call({ name: 'win', url: mute.url, secret: SECRET }, 'GET', '/peer/ping'), { message: 'win: 500' });
  await assert.rejects(P.call({ url: mute.url, secret: SECRET }, 'GET', '/peer/ping'), { message: `${mute.url}: 500` });
});

test('그 기기가 답하지 않으면 정한 시간 뒤에 실패한다', async t => {
  // [L2·EP·invalid] 답 없는 기기 때문에 화면이 멈추면 안 된다
  const silent = await fakePeer(t, () => null);
  const at = Date.now();
  await assert.rejects(P.call({ name: 'win', url: silent.url, secret: SECRET }, 'GET', '/peer/ping', null, 150));
  assert.ok(Date.now() - at < 2000, `${Date.now() - at}ms`);
  assert.equal(silent.got.length, 1);
});

test('답장·키·끝내기·지난 대화는 그 기기의 정해진 주소로만 가고, 그쪽 id는 주소에 안전하게 싣는다', async t => {
  // [L1·EP] README: 받는 것은 열린 세션의 목록·대화·답장·키·끝내기뿐
  const box = await fakePeer(t, () => [200, { ok: true }]);
  put(LIST, [{ name: 'win', url: box.url, secret: SECRET }]);
  await P.peerSend('p:win:tmux:%3', '테스트 돌려 줘');
  await P.peerKey('p:win:tmux:%3', 'Enter');
  await P.peerClose('p:win:pty:0a1b2c3d');
  await P.peerHistory('p:win:pty:0a1b2c3d', 'sess 1/가', 40);
  await P.peerHistory('p:win:pty:0a1b2c3d', undefined, 'abc');
  assert.deepEqual(box.got.map(q => [q.method, q.url, q.body]), [
    ['POST', '/peer/sessions/tmux%3A%253/message', '{"text":"테스트 돌려 줘"}'],
    ['POST', '/peer/sessions/tmux%3A%253/keys', '{"key":"Enter"}'],
    ['POST', '/peer/sessions/pty%3A0a1b2c3d/close', '{}'],
    ['GET', '/peer/sessions/pty%3A0a1b2c3d/history?key=sess%201%2F%EA%B0%80&before=40', ''],
    ['GET', '/peer/sessions/pty%3A0a1b2c3d/history?key=&before=0', ''],
  ]);
  assert.ok(box.got.every(q => q.auth === `Bearer ${SECRET}`));
});

test('붙지 않은 기기나 이 기기의 세션 id로는 답장·키·끝내기 요청이 나가지 않는다', async t => {
  // [L3·Neg] 요청 수 0
  const box = await fakePeer(t, () => [200, { ok: true }]);
  put(LIST, [{ name: 'win', url: box.url, secret: SECRET }]);
  for (const id of ['p:mini:pty:0a1b2c3d', 'pty:0a1b2c3d', 'r:win:abc-1']) {
    await assert.rejects(P.peerSend(id, 'rm -rf 해 줘'), koRe('err.peerNotSession'), id);
    await assert.rejects(P.peerKey(id, 'Enter'), koRe('err.peerNotSession'), id);
    await assert.rejects(P.peerClose(id), koRe('err.peerNotSession'), id);
    await assert.rejects(P.peerHistory(id, 'k', 0), koRe('err.peerNotSession'), id);
    await assert.rejects(P.peerDetail(id), koRe('err.peerNotSession'), id);
  }
  assert.equal(box.got.length, 0);
});

test('붙은 기기 세션의 상세는 이쪽 id와 source peer로 바꿔 주고, 그쪽에 없으면 null이다', async t => {
  // [L1·EP] ARCHITECTURE: source: 'peer', via = 그쪽 source  [L2·EP] 닫힌 세션
  const box = await fakePeer(t, q => q.url.endsWith('0a1b2c3d') ? [200, { id: 'pty:0a1b2c3d', source: 'pty', agent: 'claude', text: '고쳤어요', attach: 'lycao attach 0a1b2c3d', canReply: true }] : [404, { error: '그 세션을 찾지 못했습니다.' }]);
  put(LIST, [{ name: 'win', url: box.url, secret: SECRET }]);
  assert.deepEqual(await P.peerDetail('p:win:pty:0a1b2c3d'), { id: 'p:win:pty:0a1b2c3d', source: 'peer', via: 'pty', peer: 'win', host: 'win', agent: 'claude', text: '고쳤어요', attach: null, canReply: true });
  assert.equal(await P.peerDetail('p:win:pty:ffffffff'), null);
});

test('붙은 기기의 세션은 p:<이름>:<그쪽 id>, source peer, 이름표 "<이름>-<os>"로 목록에 실린다', async t => {
  // [L1·EP] ARCHITECTURE: id p:<이름>:<그쪽 id>, source: 'peer', via = 그쪽 source. README: 기기 이름표를 달고 나온다
  const box = await fakePeer(t, () => [200, { os: 'wsl', sessions: [{ id: 'pty:0a1b2c3d', source: 'pty', agent: 'claude', claudeId: 'sess-1', status: 'idle', canReply: true, attach: 'lycao attach 0a1b2c3d' }, { id: 'tmux:%3', source: 'tmux', agent: 'codex', status: 'working', canReply: true }] }]);
  const list = await P.peerSessions({ peers: [{ name: 'map-win', url: box.url, secret: SECRET }] });
  assert.deepEqual(list.map(x => [x.id, x.source, x.via, x.peer, x.host, x.where, x.canReply, x.status]), [
    ['p:map-win:pty:0a1b2c3d', 'peer', 'pty', 'map-win', 'map-win-wsl', 'map-win-wsl', true, 'idle'],
    ['p:map-win:tmux:%3', 'peer', 'tmux', 'map-win', 'map-win-wsl', 'map-win-wsl', true, 'working'],
  ]);
  // 그쪽 Claude 세션 ID는 이 기기의 대화 기록과 잇지 않고 따로 둔다. 그쪽 attach 명령은 이 기기에서 못 쓰므로 뺀다
  assert.deepEqual([list[0].claudeId, list[0].farClaudeId, list[0].attach], [null, 'sess-1', null]);
  assert.deepEqual([list[1].claudeId, list[1].farClaudeId, list[1].attach], [null, null, null]);
  assert.deepEqual(box.got.map(q => [q.method, q.url, q.auth]), [['GET', '/peer/sessions', `Bearer ${SECRET}`]]);
});

test('닿지 않는 기기는 30초 전까지만 지난 목록을 주고, 그 뒤로는 비운다', async t => {
  // [L2·BV] 29.999초 / 30초  [Seq] 닿음 → 안 닿음
  let up = true;
  const box = await fakePeer(t, () => up ? [200, { os: 'linux', sessions: [{ id: 'pty:0a1b2c3d', source: 'pty' }] }] : [500, {}]);
  const peers = [{ name: 'cache-win', url: box.url, secret: SECRET }], T = 1_000_000;
  assert.equal((await P.peerSessions({ peers, now: T })).length, 1);
  up = false;
  assert.deepEqual((await P.peerSessions({ peers, now: T + 29_999 })).map(x => x.id), ['p:cache-win:pty:0a1b2c3d']);
  assert.deepEqual(await P.peerSessions({ peers, now: T + 30_000 }), []);
});

test('꺼진 기기는 처음에도 0.7초 넘게 붙들지 않고, 그다음부터는 기다리지 않는다', async t => {
  // [Reg] 연결된 PC가 꺼져 있으면 목록을 새로 받을 때마다 4초씩 걸렸다
  const box = await fakePeer(t, () => null); // 받기만 하고 답이 없다
  const peers = [{ name: 'hung-win', url: box.url, secret: SECRET }], timed = async now => { const at = performance.now(); assert.deepEqual(await P.peerSessions({ peers, now }), []); return performance.now() - at; };
  const T = Date.now(); assert.ok(await timed(T) < 1500);
  await new Promise(r => setTimeout(r, 3600)); // 물은 것이 시간 초과로 끝난다
  assert.ok(await timed(T + 5000) < 200); assert.equal(box.got.length, 1); // 10초 안에는 다시 묻지 않는다
  assert.ok(await timed(T + 12_000) < 200); await new Promise(r => setTimeout(r, 100)); assert.equal(box.got.length, 2);
});

test('한 번도 닿은 적 없는 기기는 빈 목록이고, 그 기기 때문에 다른 기기의 목록이 빠지지 않는다', async t => {
  // [L2·EP] [L3·Neg] 기기 하나가 꺼져 있어도 나머지는 보인다
  const ok = await fakePeer(t, () => [200, { sessions: [{ id: 'tmux:%1', source: 'tmux' }] }]), port = await freePort();
  const list = await P.peerSessions({ peers: [{ name: 'never-up', url: `http://127.0.0.1:${port}`, secret: SECRET }, { name: 'up-mini', url: ok.url, secret: SECRET }] });
  assert.deepEqual(list.map(x => [x.id, x.host]), [['p:up-mini:tmux:%1', 'up-mini']], 'os를 안 알려 주면 이름표는 이름만');
  assert.deepEqual(await P.peerSessions({ peers: [] }), []);
});

// ---------- 처음부터 끝까지 ----------
test('짝을 지으면 그쪽 세션을 보고 답장하고, 비밀 값이 틀리면 막힌다', { skip: !!pty.ptyProblem() }, async () => {
  clean();
  const port = await freePort();
  const { code } = P.pair({ bind: '127.0.0.1', port });
  const logs = [];
  stop = watchPeer({ log: m => logs.push(m) });
  assert.ok(await until(() => logs.some(m => koRe('peer.listening').test(m))), logs.join('\n'));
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
  assert.ok(theirs.sessions.some(s => s.id === `pty:${t.id}`), '그쪽 목록이 비어서 통과한 것이 아니다');

  await L.sendToSession(x.id, '멀리서 보냄');
  assert.ok(await until(async () => /받음:멀리서 보냄/.test((await L.sessionDetail(x.id)).screen)));
  assert.match((await L.sessionDetail(x.id)).screen, /받음:멀리서 보냄/);
  await L.closeSession(x.id);
  assert.ok(await until(async () => (await pty.ptyList()).length === 0));
  assert.equal((await pty.ptyList()).length, 0);

  P.unjoin('far');
  assert.equal(P.loadPeers().length, 0);
  assert.throws(() => P.splitPeerId('p:far:pty:abc'), koRe('err.peerNotSession'));
});
