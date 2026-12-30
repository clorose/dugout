// lycao pair / join / peers / unpair (lib/peer-cli.mjs): 명령이 무엇을 보여 주고, 어떤 코드로 끝나고, 설정 파일을 어떻게 바꾸는지.   node --test
//   pair는 설정만 쓰고 포트를 열지 않는다 (듣는 것은 lycao-ui). 그쪽 기기는 127.0.0.1의 가짜 HTTP 서버로 대신한다
//   이 기기의 Tailscale 주소는 os.networkInterfaces를 바꿔 넣는다 (진짜 주소를 읽지 않는다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dg-pcli-'));
const ROOT = join(tmp, 'root'); mkdirSync(ROOT);
process.env.LYCAO_ROOT = ROOT; process.env.DUGOUT_ROOT = ROOT;
const { peerCli } = await import('../lib/peer-cli.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const CONF = join(ROOT, 'peer.json'), LIST = join(ROOT, 'peers.json');
const SECRET = 'a1b2c3d4'.repeat(8);
const saved = f => JSON.parse(readFileSync(f, 'utf8'));
const mode = f => statSync(f).mode & 0o777;
const codeOf = o => 'dugout1:' + Buffer.from(JSON.stringify(o)).toString('base64url');
const openCode = c => JSON.parse(Buffer.from(c.replace(/^dugout1:/, ''), 'base64url').toString('utf8'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
// 명령 하나를 돌린다 → { code, out, err }. 설정 파일은 시험마다 비우고 시작한다
test.beforeEach(() => { rmSync(CONF, { force: true }); rmSync(LIST, { force: true }); });
async function lycao(t, ...args) {
  const out = [], err = [];
  const a = t.mock.method(console, 'log', (...x) => out.push(x.join(' '))), b = t.mock.method(console, 'error', (...x) => err.push(x.join(' ')));
  try { return { code: await peerCli(args), out: out.join('\n'), err: err.join('\n') }; } finally { a.mock.restore(); b.mock.restore(); }
}
function ifaces(t, v) {
  const m = t.mock.method(os, 'networkInterfaces', () => v); syncBuiltinESMExports();
  t.after(() => { m.mock.restore(); syncBuiltinESMExports(); });
}
// 그쪽 기기 흉내: 비밀 값이 맞으면 이름과 OS를 알려 준다
async function fakePeer(t, secret = SECRET) {
  const got = [];
  const srv = http.createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    const ok = req.headers.authorization === `Bearer ${secret}`;
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? { name: 'box', os: 'wsl' } : { error: ko('err.pairMismatch') }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return { got, url: `http://127.0.0.1:${srv.address().port}` };
}

// ---------- pair ----------
test('lycao pair는 Tailscale 주소와 포트 4748로 듣는 설정을 쓰고 짝 코드를 보여 준다', async t => {
  // [L1·EP] README: lycao pair — Tailscale 주소로 듣기 시작하고 짝 코드(dugout1:…)를 보여 준다
  ifaces(t, { en0: [{ family: 'IPv4', address: '192.168.0.3' }], utun4: [{ family: 'IPv4', address: '100.101.2.3' }] });
  const r = await lycao(t, 'pair');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, koRe('peer.pairing', { bind: '100.101.2.3', port: 4748 }));
  assert.match(r.out, koRe('peer.pairing'));
  assert.doesNotMatch(r.out, /테스트용/);
  const code = r.out.match(/lycao join (dugout1:[\w-]+)/)[1], c = saved(CONF);
  assert.deepEqual([c.on, c.bind, c.port], [true, '100.101.2.3', 4748]);
  assert.deepEqual([openCode(code).u, openCode(code).k], ['http://100.101.2.3:4748', c.secret]);
  assert.match(c.secret, /^[0-9a-f]{64}$/);
  assert.equal(mode(CONF), 0o600);
});

test('Tailscale 주소가 없는 기기에서 lycao pair는 켜는 법을 알려 주고 1로 끝난다. 설정은 남기지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg] 집 네트워크 주소로 대신 열지 않는다
  ifaces(t, { lo0: [{ family: 'IPv4', address: '127.0.0.1' }], en0: [{ family: 'IPv4', address: '192.168.0.3' }] });
  const r = await lycao(t, 'pair');
  assert.equal(r.code, 1);
  assert.match(r.err, koRe('err.noTailscale'));
  assert.equal(r.out, '');
  assert.equal(existsSync(CONF), false);
});

for (const bind of ['0.0.0.0', '::']) test(`lycao pair --bind ${bind}는 거절하고 1로 끝난다. 설정은 남기지 않는다`, async t => {
  // [L3·Neg] README: 0.0.0.0으로는 열지 않는다
  const r = await lycao(t, 'pair', '--bind', bind);
  assert.equal(r.code, 1);
  assert.match(r.err, koRe('err.bindAll'));
  assert.doesNotMatch(r.out, /dugout1:/, '짝 코드를 보여 주지 않는다');
  assert.equal(existsSync(CONF), false);
});

test('--bind와 --port로 들을 곳을, --address로 상대가 부를 주소를 정한다. 이 기기 안 주소면 시험용이라고 알린다', async t => {
  // [L1·EP] README: --bind(들을 주소)와 --address(상대가 부를 주소)를 직접 준다
  const r = await lycao(t, 'pair', '--bind', '127.0.0.1', '--address', '100.101.2.3', '--port', '5123');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, koRe('peer.pairing', { bind: '127.0.0.1', port: 5123 }));
  assert.match(r.out, koRe('peer.loopback'));
  const c = saved(CONF);
  assert.deepEqual([c.bind, c.address, c.port], ['127.0.0.1', '100.101.2.3', 5123]);
  assert.equal(openCode(r.out.match(/lycao join (dugout1:[\w-]+)/)[1]).u, 'http://100.101.2.3:5123');
});

test('lycao pair를 다시 해도 같은 코드가 나오고, --rotate를 붙이면 새 코드가 나온다', async t => {
  // [L1·EP] README: 새 비밀 값은 lycao pair --rotate
  const code = async (...a) => (await lycao(t, 'pair', '--bind', '127.0.0.1', '--port', '5123', ...a)).out.match(/lycao join (dugout1:[\w-]+)/)[1];
  const first = await code(), again = await code(), rotated = await code('--rotate');
  assert.equal(again, first);
  assert.notEqual(rotated, first);
  assert.equal(openCode(rotated).k, saved(CONF).secret);
  assert.notEqual(openCode(rotated).k, openCode(first).k);
});

// ---------- join ----------
test('lycao join <코드> --name 이름으로 붙고, 그 이름으로 저장한다', async t => {
  // [L1·EP] README: lycao join dugout1:… — 붙는다. --name win 으로 이름표를 정할 수 있다
  const box = await fakePeer(t);
  const r = await lycao(t, 'join', codeOf({ u: box.url, k: SECRET, n: 'box' }), '--name', 'win');
  assert.equal(r.code, 0, r.err);
  assert.ok(koRe('peer.joined', { name: 'win', where: `${box.url}, wsl` }).test(r.out), r.out);
  assert.deepEqual(saved(LIST), [{ name: 'win', url: box.url, secret: SECRET }]);
  assert.equal(mode(LIST), 0o600);
  assert.deepEqual(box.got, ['GET /peer/ping']);
});

test('--name을 코드보다 먼저 써도 붙는다', async t => {
  // [L1·EP] 인자 순서
  const box = await fakePeer(t);
  const r = await lycao(t, 'join', '--name', 'win', codeOf({ u: box.url, k: SECRET }));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(saved(LIST).map(p => p.name), ['win']);
});

for (const [name, args] of [['코드 없이', []], ['짝 코드가 아닌 글로', ['http://100.101.2.3:4748']]]) test(`lycao join을 ${name} 치면 사용법을 보이고 2로 끝난다`, async t => {
  // [L2·EP·invalid]
  const r = await lycao(t, 'join', ...args);
  assert.equal(r.code, 2);
  assert.match(r.err, koRe('peer.help'));
  assert.equal(existsSync(LIST), false);
});

test('읽을 수 없는 짝 코드로 lycao join을 하면 이유를 알리고 1로 끝난다', async t => {
  // [L2·EP·invalid]
  const r = await lycao(t, 'join', 'dugout1:' + Buffer.from('주소=100.101.2.3').toString('base64url'));
  assert.equal(r.code, 1);
  assert.match(r.err, koRe('err.pairUnreadable'));
  assert.equal(existsSync(LIST), false);
});

test('그 기기에 닿지 않으면 lycao join은 확인할 것을 알리고 1로 끝난다. 저장하지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg]
  const port = await freePort();
  const r = await lycao(t, 'join', codeOf({ u: `http://127.0.0.1:${port}`, k: SECRET, n: 'win' }));
  assert.equal(r.code, 1);
  assert.match(r.err, koRe('err.peerUnreachable'));
  assert.match(r.err, koRe('err.peerUnreachable'));
  assert.equal(existsSync(LIST), false);
});

test('비밀 값이 바뀐 옛 코드로 lycao join을 하면 1로 끝나고 저장하지 않는다', async t => {
  // [L3·Neg] --rotate 뒤에는 전의 코드로 붙지 못한다
  const box = await fakePeer(t, 'n'.repeat(64));
  const r = await lycao(t, 'join', codeOf({ u: box.url, k: SECRET, n: 'win' }));
  assert.equal(r.code, 1);
  assert.match(r.err, koRe('err.pairMismatch'));
  assert.equal(existsSync(LIST), false);
});

// ---------- unpair · peers ----------
test('lycao unpair는 듣기를 끄고, 그 뒤 lycao peers는 듣지 않는다고 보여 준다', async t => {
  // [Seq] pair → peers → unpair → peers. README: 듣기 끄기는 lycao unpair
  await lycao(t, 'pair', '--bind', '127.0.0.1', '--port', '5123');
  assert.match((await lycao(t, 'peers')).out, koRe('peer.selfListening', { bind: '127.0.0.1', port: '5123' }));
  const r = await lycao(t, 'unpair');
  assert.equal(r.code, 0);
  assert.match(r.out, koRe('peer.stopped'));
  assert.equal(saved(CONF).on, false);
  assert.equal(mode(CONF), 0o600);
  const after = await lycao(t, 'peers');
  assert.equal(after.code, 0);
  assert.match(after.out, koRe('peer.selfOff'));
  assert.match(after.out, koRe('peer.noPeers'));
});

test('pair를 한 적 없는 기기에서 lycao unpair를 해도 설정 파일이 생기지 않는다', async t => {
  // [L3·Neg] 기본은 꺼짐
  const r = await lycao(t, 'unpair');
  assert.equal(r.code, 0);
  assert.equal(existsSync(CONF), false);
});

test('lycao unpair <이름>은 그 기기만 떼고, 붙은 적 없는 이름은 1로 끝난다', async t => {
  // [L1·EP] [L2·EP·invalid] README: 붙은 기기 떼기는 lycao unpair <이름>
  const list = [{ name: 'win', url: 'http://127.0.0.1:1', secret: SECRET }, { name: 'mini', url: 'http://127.0.0.1:2', secret: SECRET }];
  writeFileSync(LIST, JSON.stringify(list));
  const bad = await lycao(t, 'unpair', 'nobody');
  assert.equal(bad.code, 1);
  assert.match(bad.err, koRe('err.peerNotPaired', { name: 'nobody' }));
  assert.deepEqual(saved(LIST), list);
  const r = await lycao(t, 'unpair', 'win');
  assert.deepEqual([r.code, r.out], [0, ko('peer.unjoined', { name: 'win' })]);
  assert.deepEqual(saved(LIST), [list[1]]);
  assert.equal(existsSync(CONF), false, '이름을 주면 이 기기의 듣기 설정은 건드리지 않는다');
});

test('lycao peers는 붙은 기기마다 닿는지 보여 준다', async t => {
  // [L1·EP] README: lycao peers — 붙은 기기와 닿는지
  const box = await fakePeer(t), port = await freePort();
  writeFileSync(LIST, JSON.stringify([{ name: 'win', url: box.url, secret: SECRET }, { name: 'gone', url: `http://127.0.0.1:${port}`, secret: SECRET }, { name: 'stale', url: box.url, secret: 'n'.repeat(64) }]));
  const r = await lycao(t, 'peers');
  assert.equal(r.code, 0);
  const lines = r.out.split('\n');
  assert.equal(lines[0], ko('peer.selfOff'));
  assert.equal(lines[1], ko('peer.peerLine', { name: 'win', url: box.url, ok: ko('peer.reachable', { os: 'wsl' }) }));
  assert.match(lines[2], koRe('peer.peerLine', { name: 'gone', ok: ko('peer.unreachable', { msg: '' }) }));
  assert.equal(lines[3], ko('peer.peerLine', { name: 'stale', url: box.url, ok: ko('peer.unreachable', { msg: ko('err.pairMismatch') }) }));
  assert.equal(lines.length, 4);
});

// ---------- 사용법 ----------
for (const flag of ['-h', '--help']) test(`lycao pair ${flag}는 사용법만 보이고 듣기를 켜지 않는다`, async t => {
  // [L3·Neg] 도움말을 보려다 통로가 열리면 안 된다
  const r = await lycao(t, 'pair', flag);
  assert.equal(r.code, 0);
  assert.match(r.out, koRe('peer.help'));
  assert.equal(existsSync(CONF), false);
});

test('pair·join·peers·unpair가 아닌 명령은 사용법을 보이고 2로 끝난다', async t => {
  // [L2·EP·invalid] [Assumption] debate.mjs는 이 넷만 넘긴다
  const r = await lycao(t, 'connect', 'win');
  assert.equal(r.code, 2);
  assert.match(r.err, koRe('peer.help'));
  assert.equal(existsSync(CONF), false); assert.equal(existsSync(LIST), false);
});
