// 다른 웹페이지가 사용자의 브라우저로 dugout에 지시를 보내지 못하는지, 진짜 화면과 Tailscale은 그대로 되는지
// 근거: README "웹 UI는 lycao 화면에서 온 요청만 받는다 … 주소는 localhost와 *.ts.net만 받으니, 다른 이름으로 열려면 DUGOUT_HOSTS",
//       ARCHITECTURE lib/guard.mjs(Host·Origin), AGENTS 품질·안전 체크리스트(웹 UI에는 로그인이 없다)
// 모든 라우트가 이 확인을 거치는지는 test/server-guard.test.mjs가 본다
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blocked } from '../lib/guard.mjs';
import { ko, koRe } from './_ko.mjs';

// ---------- 판정 규칙 (서버 없이) ----------
const PORT = 4321; // 서버를 띄우지 않는다. 헤더에 적을 숫자일 뿐이다
const req = (headers, method = 'POST', url = '/api/aliases') => ({ method, url, headers });
const HOST = koRe('err.hostNotAllowed'), OTHER = koRe('err.crossSite');
// DUGOUT_HOSTS를 정해 놓고 돌린 뒤 원래대로 돌려놓는다
function withHosts(value, fn) {
  const old = process.env.DUGOUT_HOSTS;
  if (value === undefined) delete process.env.DUGOUT_HOSTS; else process.env.DUGOUT_HOSTS = value;
  try { return fn(); } finally { if (old === undefined) delete process.env.DUGOUT_HOSTS; else process.env.DUGOUT_HOSTS = old; }
}

// [L1·EP] 이 컴퓨터와 Tailscale 주소 (호스트 이름은 대소문자를 가리지 않는다)
test('localhost·127.0.0.1·*.ts.net으로 온 요청은 막지 않는다', async t => {
  for (const host of [`localhost:${PORT}`, `127.0.0.1:${PORT}`, 'mac.tail1234.ts.net', `LocalHost:${PORT}`, 'Mac.Tail1234.TS.NET'])
    await t.test(`Host: ${host}`, () => withHosts(undefined, () => assert.equal(blocked(req({ host })), null)));
});

// [L3·Neg] 허용한 이름처럼 보이게 꾸민 주소(DNS rebinding)는 Host에서 막는다
test('허용하지 않은 주소로 온 요청은 막는다', async t => {
  for (const host of [undefined, '', `evil.example:${PORT}`, 'ts.net', 'evilts.net', 'mac.ts.net.evil.example', 'localhost.evil.example', `localhost@evil.example:${PORT}`, `127.0.0.1.evil.example:${PORT}`, 'my-mac'])
    await t.test(`Host: ${host === undefined ? '없음' : host || '(빈 글자)'}`, () => withHosts(undefined, () => assert.match(blocked(req({ host })) ?? '', HOST)));
});

// [DT] DUGOUT_HOSTS: 넣은 이름만 더 받는다
test('DUGOUT_HOSTS에 넣은 이름만 추가로 받는다', async t => {
  await t.test('넣은 이름은 통과', () => withHosts('my-mac', () => assert.equal(blocked(req({ host: 'my-mac' })), null)));
  await t.test('포트가 붙어도 통과', () => withHosts('my-mac', () => assert.equal(blocked(req({ host: `my-mac:${PORT}` })), null)));
  await t.test('넣지 않은 비슷한 이름은 막는다', () => withHosts('my-mac', () => { for (const host of ['my-mac2', 'my-mac.evil.example', 'not-my-mac']) assert.match(blocked(req({ host })) ?? '', HOST, host); }));
  await t.test('비어 있으면 아무것도 더 받지 않는다', () => withHosts('', () => assert.match(blocked(req({ host: 'my-mac' })) ?? '', HOST)));
  await t.test('이름 대소문자는 가리지 않는다', () => withHosts('My-Mac', () => assert.equal(blocked(req({ host: 'my-mac' })), null)));
  // [Assumption] 여러 개를 적는 구분자는 문서에 "목록"이라고만 있다. 쉼표로 적는다
  await t.test('쉼표로 여러 개', () => withHosts('work-pc, my-mac', () => { assert.equal(blocked(req({ host: 'my-mac' })), null); assert.equal(blocked(req({ host: 'work-pc' })), null); }));
});

// [DT] Origin: 브라우저가 붙이는 "보낸 페이지". 접속한 주소와 포트까지 같아야 lycao 화면이다
test('Origin이 접속한 주소와 다르면 막는다', async t => {
  const host = `localhost:${PORT}`;
  const rows = [
    ['같은 주소·포트', `http://localhost:${PORT}`, null],
    ['Origin 대문자', `http://LOCALHOST:${PORT}`, null],
    ['남의 사이트', 'https://evil.example', OTHER],
    ['같은 컴퓨터의 다른 포트', 'http://localhost:3000', OTHER],
    ['포트 없는 localhost', 'http://localhost', OTHER],
    ['127.0.0.1로 바꿔 적은 주소', `http://127.0.0.1:${PORT}`, OTHER],
    ['출처를 숨긴 페이지(null)', 'null', OTHER],
    ['빈 Origin', '', OTHER],
    ['주소가 아닌 글자', 'localhost', OTHER],
  ];
  for (const [name, origin, want] of rows) await t.test(name, () => {
    const r = blocked(req({ host, origin }));
    if (want) assert.match(r ?? '', want); else assert.equal(r, null);
  });
});

// [DT] Origin을 안 붙이는 요청(이미지 태그, 링크)은 Sec-Fetch-Site로 가린다. 링크로 첫 화면을 여는 것만 예외다
test('Sec-Fetch-Site가 다른 사이트면 첫 화면 열기만 받는다', async t => {
  const host = `localhost:${PORT}`;
  const targets = [['GET', '/'], ['GET', '/?room=abc'], ['GET', '/api/dashboard'], ['GET', '/api/rooms/abc/events'], ['POST', '/'], ['POST', '/api/aliases'], ['DELETE', '/api/trash']];
  for (const site of ['same-origin', 'none', 'same-site', 'cross-site']) for (const [method, url] of targets) {
    const own = site === 'same-origin' || site === 'none', home = method === 'GET' && url.split('?')[0] === '/';
    await t.test(`${site} ${method} ${url}`, () => {
      const r = blocked(req({ host, 'sec-fetch-site': site }, method, url));
      if (own || home) assert.equal(r, null); else assert.match(r ?? '', OTHER);
    });
  }
});

// [Prio] 여러 가지가 한꺼번에 걸릴 때
test('주소가 틀리면 Origin이 맞아 보여도 막고, 첫 화면 예외도 남의 Origin에는 통하지 않는다', () => withHosts(undefined, () => {
  // 공격자 도메인이 127.0.0.1을 가리키면 Origin과 Host가 서로 같다. 그래도 주소에서 막는다
  assert.match(blocked(req({ host: `evil.example:${PORT}`, origin: `http://evil.example:${PORT}`, 'sec-fetch-site': 'same-origin' })) ?? '', HOST);
  assert.match(blocked(req({ host: `localhost:${PORT}`, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, 'GET', '/')) ?? '', OTHER);
  assert.match(blocked(req({ host: `localhost:${PORT}`, origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' })) ?? '', OTHER);
}));

// ---------- 실제 서버로 ----------
const UI = fileURLToPath(new URL('../ui/server.mjs', import.meta.url));
const freePort = async () => { for (;;) { const p = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); }); if (p !== 4747 && p !== 4790) return p; } };
let root, port, app, server;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'dugout-guard-')); port = await freePort();
  app = join(root, 'app'); mkdirSync(app); mkdirSync(join(root, 'bin'));
  // 실제 AI CLI·Orca·tmux·Claude 기록에 닿지 않게 한다. LYCAO_ROOT가 먼저라 둘 다 넣는다
  const env = { PATH: `${join(root, 'bin')}:/usr/bin:/bin`, HOME: root, LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent', DUGOUT_HOSTS: 'my-mac' };
  server = spawn(process.execPath, [UI, '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r, no) => { server.stdout.once('data', r); server.once('exit', () => no(new Error('서버가 꺼짐'))); });
});
after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone; }
  if (server) assert.throws(() => process.kill(server.pid, 0)); // 이 테스트가 띄운 서버가 남지 않았다
  rmSync(root, { recursive: true, force: true });
});

const ask = (method, path, headers = {}, body) => new Promise((r, no) => {
  const q = http.request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, ...headers } }, res => { let b = ''; res.on('data', d => b += d); res.on('end', () => { res.body = b; r(res); }); });
  q.on('error', no); q.end(body);
});
const aliases = () => existsSync(join(root, 'aliases.json')) ? readFileSync(join(root, 'aliases.json'), 'utf8') : '';
const save = (alias, headers) => ask('POST', '/api/aliases', { 'content-type': 'text/plain', ...headers }, JSON.stringify({ alias, path: app }));
const why = res => JSON.parse(res.body).error;

// [L3·Neg] 막는 것: 남의 사이트, 이 컴퓨터의 다른 서버, 출처를 숨긴 페이지
test('다른 웹페이지(Origin)에서 온 지시는 막고 저장하지 않는다', { timeout: 30000 }, async t => {
  for (const [name, origin] of [['남의 사이트', 'https://evil.example'], ['이 컴퓨터의 다른 서버', 'http://localhost:3000'], ['출처를 숨긴 페이지', 'null']]) await t.test(name, async () => {
    const res = await save(`나쁨-${name}`, { origin });
    assert.equal(res.statusCode, 403); assert.match(why(res), OTHER);
    assert.ok(!aliases().includes('나쁨'));
  });
});
// [L3·Neg] Origin이 없어도 브라우저가 다른 사이트라고 알려 주면 막는다 (지시도, 읽기도)
test('Sec-Fetch-Site가 cross-site인 요청은 지시도 읽기도 막는다', { timeout: 30000 }, async () => {
  const post = await save('나쁨-cross', { 'sec-fetch-site': 'cross-site' });
  assert.equal(post.statusCode, 403); assert.match(why(post), OTHER);
  const get = await ask('GET', '/api/dashboard', { 'sec-fetch-site': 'cross-site' });
  assert.equal(get.statusCode, 403); assert.match(why(get), OTHER);
  assert.ok(!aliases().includes('나쁨'));
});
// [L3·Neg] 주소만 바꾼 공격(DNS rebinding)
test('허용하지 않은 주소(DNS rebinding)로 온 요청은 지시도 읽기도 막는다', { timeout: 30000 }, async () => {
  const post = await save('나쁨-rebind', { host: `evil.example:${port}`, origin: `http://evil.example:${port}` });
  assert.equal(post.statusCode, 403); assert.match(why(post), HOST);
  const get = await ask('GET', '/api/dashboard', { host: `evil.example:${port}` });
  assert.equal(get.statusCode, 403); assert.match(why(get), HOST);
  assert.ok(!aliases().includes('나쁨'));
});

// [L1·EP] 되는 것: dugout 화면, 127.0.0.1, Tailscale 주소, 직접 허용한 주소, 터미널(curl)
test('lycao 화면·127.0.0.1·Tailscale·허용한 주소·터미널에서 온 지시는 받아서 저장한다', { timeout: 30000 }, async t => {
  const rows = [
    ['화면', { origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin' }],
    ['아이피', { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` }],
    ['폰', { host: 'mac.tail1234.ts.net', origin: 'https://mac.tail1234.ts.net' }],
    ['허용', { host: 'my-mac', origin: 'http://my-mac' }],
    ['터미널', {}],
  ];
  for (const [alias, headers] of rows) await t.test(alias, async () => {
    assert.equal((await save(alias, headers)).statusCode, 200);
    assert.ok(aliases().includes(alias));
  });
});
// [L1·EP] 링크로 첫 화면 열기. 다른 페이지가 이 화면을 안에 깔아 놓고 누르게 하지 못한다
test('다른 사이트의 링크로 첫 화면을 여는 것은 되고, 다른 페이지 안에는 넣지 못한다', { timeout: 30000 }, async () => {
  const home = await ask('GET', '/', { 'sec-fetch-site': 'cross-site' });
  assert.equal(home.statusCode, 200);
  assert.equal(home.headers['x-frame-options'], 'DENY');
});
