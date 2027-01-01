// 웹 서버의 모든 라우트가 "lycao 화면에서 온 요청인지" 확인을 거치는지, 잘못된 요청에 서버가 죽지 않는지.   node --test
// 근거: AGENTS 품질·안전 체크리스트("웹 UI에는 로그인이 없다. 새 API도 lib/guard.mjs 확인을 건너뛰지 않게"),
//       ARCHITECTURE lib/guard.mjs("모든 요청이 라우팅 전에 거친다"), README "서버는 이 컴퓨터(127.0.0.1)에서만 열린다"
// 이 파일의 서버에는 상태를 바꾸는 요청을 성공시키지 않는다 (막히는 것과 읽기만 본다)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const UI = fileURLToPath(new URL('../ui/server.mjs', import.meta.url));
const freePort = async () => { for (;;) { const p = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); }); if (p !== 4747 && p !== 4790) return p; } };
let home, root, port, server;
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'lycao-srvguard-')); root = join(home, 'root'); port = await freePort();
  mkdirSync(root); mkdirSync(join(home, 'bin'));
  // 방 하나를 파일로 미리 둔다 (서버를 거치지 않고). 방 라우트가 404가 아니라 실제 분기까지 가게
  mkdirSync(join(root, 'guard-room'));
  writeFileSync(join(root, 'guard-room', 'state.json'), JSON.stringify({ version: 2, mode: 'debate', title: '막기 시험 방', cwd: join(root, 'guard-room'), status: 'idle', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }] }));
  writeFileSync(join(root, 'guard-room', 'history.jsonl'), '');
  // 실제 AI CLI·Orca·tmux·Claude/Codex 기록·lsof에 닿지 않게 한다. LYCAO_ROOT가 먼저라 둘 다 넣는다
  const env = { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' };
  server = spawn(process.execPath, [UI, '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r, no) => { server.stdout.once('data', r); server.once('exit', () => no(new Error('서버가 꺼짐'))); });
});
after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone; }
  if (server) assert.throws(() => process.kill(server.pid, 0)); // 이 테스트가 띄운 서버가 남지 않았다
  rmSync(home, { recursive: true, force: true });
});

const ask = (method, path, { headers = {}, body } = {}) => new Promise((r, no) => {
  // 요청마다 새 연결을 쓴다 (막힌 요청이 남긴 본문이 다음 요청에 섞이지 않게)
  const q = http.request({ host: '127.0.0.1', port, method, path, agent: false, headers: { host: `localhost:${port}`, connection: 'close', ...headers } }, res => {
    let b = ''; res.on('data', d => b += d);
    res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch {} r({ status: res.statusCode, headers: res.headers, text: b, json }); });
  });
  q.on('error', no); q.end(body === undefined || typeof body === 'string' ? body : JSON.stringify(body));
});
// ROOT 안의 모든 파일과 내용. 요청 뒤에 달라지지 않았는지 본다
const snapshot = (d = root, out = {}) => { for (const n of readdirSync(d).sort()) { const f = join(d, n); if (statSync(f).isDirectory()) { out[f.slice(root.length) + '/'] = ''; snapshot(f, out); } else out[f.slice(root.length)] = readFileSync(f, 'utf8'); } return out; };

// ---------- 라우트 표 ----------
// ui/server.mjs의 모든 라우트. 새 라우트를 넣으면 아래 "소스와 표가 같다" 테스트가 실패하니 여기에 한 줄 넣는다
const R = 'guard-room', S = 'pty:0a1b2c3d';
const ROUTES = [
  ['GET', '/'], ['GET', '/avatars/claude.png'], ['GET', '/vendor/sortable.min.js'], ['GET', '/vendor/highlight.min.js'], ['GET', '/app.css'], ['GET', '/app/core.js'],
  ['GET', '/api/adapters'], ['GET', '/api/setup'], ['GET', '/api/usage'], ['GET', '/api/changelog'], ['GET', '/api/update'], ['POST', '/api/update'],
  ['GET', '/api/i18n'], ['POST', '/api/i18n'],
  ['GET', '/api/trash'], ['GET', '/api/trash/old-room'], ['GET', '/api/trash/old-room/file'], ['DELETE', '/api/trash'], ['POST', '/api/trash/old-room/restore'], ['DELETE', '/api/trash/old-room'],
  ['GET', '/api/cloud'], ['GET', '/api/rooms/x/cloud'], ['POST', '/api/rooms/x/cloud'],
  ['GET', '/api/dashboard'], ['POST', '/api/load'], ['POST', '/api/stall'],
  ['GET', '/api/projects/code'], ['POST', '/api/projects/code'],
  ['GET', '/api/skills'], ['POST', '/api/skills'], ['GET', '/api/ai-update'], ['POST', '/api/ai-update'], ['POST', '/api/folders/new'], ['POST', '/api/folders/finder'],
  ['POST', '/api/upload'], ['GET', '/api/upload/20261215-090507-0a1b2c3d.png'],
  ['POST', '/api/tag'], ['POST', '/api/tag-name'], ['POST', '/api/times'], ['POST', '/api/ignore'], ['GET', '/api/commit-format'], ['POST', '/api/commit-format'],
  ['POST', '/api/projects/add'], ['GET', '/api/projects/path?name=shop-api'], ['GET', '/api/projects/worktrees?name=shop-api'], ['POST', '/api/projects/worktrees/remove'], ['POST', '/api/projects/remove'], ['POST', '/api/projects/open'], ['POST', '/api/projects/coach'], ['GET', '/api/projects/home?name=shop-api'], ['POST', '/api/projects/home'], ['GET', '/api/projects/files?name=shop-api'], ['POST', '/api/projects/files'], ['POST', '/api/projects/move'],
  ['GET', '/api/repos'], ['GET', '/api/repos/shop-api/servers'], ['GET', '/api/repos/shop-api/servers/output?id=dev'], ['GET', '/api/repos/shop-api/servers/scripts'],
  ['POST', '/api/repos/shop-api/servers/add'], ['POST', '/api/repos/shop-api/servers/remove'], ['POST', '/api/repos/shop-api/servers/rename'], ['POST', '/api/repos/shop-api/servers/start'], ['POST', '/api/repos/shop-api/servers/stop'], ['POST', '/api/repos/shop-api/servers/restart'],
  ['GET', '/api/sessions/clis'], ['POST', '/api/sessions'],
  ['GET', `/api/sessions/${S}`], ['GET', `/api/sessions/${S}/history`], ['GET', '/api/sessions/abc/visual/a.html'], ['POST', `/api/sessions/${S}/seen`], ['POST', `/api/sessions/${S}/message`], ['POST', `/api/sessions/${S}/options`], ['POST', `/api/sessions/${S}/watch`],
  ['POST', `/api/sessions/${S}/queue`], ['POST', `/api/sessions/${S}/keys`], ['POST', `/api/sessions/${S}/stop`], ['POST', `/api/sessions/${S}/close`], ['POST', `/api/sessions/${S}/hide`], ['POST', `/api/sessions/${S}/title`], ['GET', `/api/sessions/${S}/context`], ['GET', `/api/sessions/${S}/file?path=a.md`],
  ['GET', '/api/chats'], ['POST', '/api/adopt'], ['GET', '/api/orca-link'], ['POST', '/api/orca-link'],
  ['GET', '/api/archive'], ['GET', '/api/archive/turns?id=s1'], ['GET', '/api/archive/shown?id=past:x&name=y'], ['GET', '/api/archive/search?q=x'], ['POST', '/api/archive'], ['POST', '/api/archive/delete'],
  ['POST', '/api/plan'], ['POST', '/api/dispatch'], ['GET', '/api/briefing'], ['POST', '/api/briefing'], ['POST', '/api/commander'], ['POST', '/api/hq/log'], ['GET', '/api/hq/last'],
  ['GET', '/api/manager'], ['POST', '/api/manager'], ['POST', '/api/manager/tick'],
  ['GET', '/api/aliases'], ['POST', '/api/aliases'],
  ['GET', '/api/search?q=캐시'], ['GET', '/api/styles'], ['POST', '/api/debate/plan'],
  ['GET', '/api/folders'], ['GET', '/api/folders/children?path=~'], ['GET', '/api/folders/status?path=~'], ['POST', '/api/folders/prefs'], ['POST', '/api/folders/roots'],
  ['GET', '/api/models'], ['POST', '/api/models'], ['GET', '/api/models/claude'],
  ['POST', '/api/rooms'],
  ['GET', `/api/rooms/${R}/events`], ['POST', `/api/rooms/${R}/seen`], ['POST', `/api/rooms/${R}/message`], ['POST', `/api/rooms/${R}/queue`], ['POST', `/api/rooms/${R}/stop`], ['POST', `/api/rooms/${R}/unask`], ['POST', `/api/rooms/${R}/vsc`],
  ['POST', `/api/rooms/${R}/join`], ['POST', `/api/rooms/${R}/leave`], ['POST', `/api/rooms/${R}/delete`], ['POST', `/api/rooms/${R}/model`], ['POST', `/api/rooms/${R}/perm`], ['POST', `/api/rooms/${R}/answer`], ['POST', `/api/rooms/${R}/role`],
  ['POST', `/api/rooms/${R}/summary`], ['GET', `/api/rooms/${R}/context`], ['GET', `/api/rooms/${R}/file?path=a.md`], ['GET', `/api/rooms/${R}/commands`], ['GET', `/api/rooms/${R}/part?from=0&to=1`], ['GET', `/api/rooms/${R}/find?q=a`], ['GET', `/api/rooms/${R}/shown/0123456789abcdef.html`], ['GET', `/api/rooms/${R}/doc?ts=1`], ['POST', `/api/rooms/${R}/work`], ['GET', `/api/rooms/${R}/pull`], ['POST', `/api/rooms/${R}/pull`], ['GET', `/api/rooms/${R}/merge`], ['POST', `/api/rooms/${R}/merge`], ['POST', `/api/rooms/${R}/discard`], ['POST', `/api/rooms/${R}/switch`], ['POST', `/api/rooms/${R}/title`], ['POST', `/api/rooms/${R}/watch`], ['GET', `/api/rooms/${R}/before`],
];
const pathOf = p => encodeURI(p).split('?')[0], plain = p => p.split('?')[0];

// [Inv] 소스에서 뽑은 라우트와 위 표가 같다. 새 API가 guard 확인 없이(이 표에 없이) 들어오는 것을 잡는다
test('ui/server.mjs의 라우트가 하나도 빠짐없이 이 표에 있다', () => {
  const src = readFileSync(UI, 'utf8'), all = (re, f = m => m[1]) => [...src.matchAll(re)].map(f);
  // 요청을 받는 서버는 하나이고, 그 처리 함수는 경로를 보기 전에 guard부터 부른다
  assert.equal(all(/createServer\(/g, m => m[0]).length, 1);
  const guardAt = src.indexOf('blocked(req)', src.indexOf('async function handle(')), firstRoute = src.search(/\bp === '|\bp\.match\(|\bp\.startsWith\(/);
  assert.ok(src.indexOf('async function handle(') >= 0 && guardAt >= 0 && guardAt < firstRoute, 'guard 확인이 라우팅보다 앞에 있어야 한다');
  const table = new Set(ROUTES.map(([m, p]) => `${m} ${plain(p)}`)), paths = ROUTES.map(([, p]) => plain(p));
  // 1. 글자 그대로 견주는 경로 (p === '…')
  const literals = [...new Set(all(/\bp === '([^']+)'/g))];
  assert.ok(literals.length >= 30, `경로를 ${literals.length}개밖에 못 뽑았다. 서버의 라우팅 방식이 바뀌었으면 이 테스트를 고친다`);
  for (const l of literals) assert.ok(paths.includes(l), `표에 없는 라우트: ${l}`);
  for (const [, m, l] of src.matchAll(/req\.method === '([A-Z]+)' && p === '([^']+)'/g)) assert.ok(table.has(`${m} ${l}`), `표에 없는 라우트: ${m} ${l}`);
  // 2. 앞부분으로 견주는 경로 (p.startsWith('…'))
  const prefixes = all(/\bp\.startsWith\('([^']+)'\)/g);
  for (const pre of prefixes) assert.ok(paths.some(p => p.startsWith(pre) && p.length > pre.length), `표에 없는 라우트: ${pre}…`);
  // 3. 정규식으로 견주는 경로 (p.match(/…/)). 괄호 안에 나열한 동작 하나하나가 표에 있어야 한다
  const patterns = all(/\bp\.match\(\/(\^.+?\$)\/\)/g);
  assert.equal(patterns.length, 9, `정규식 라우트 수가 달라졌다: ${patterns.length}`);
  for (const source of patterns) {
    const re = new RegExp(source), hits = paths.filter(p => re.test(p));
    assert.ok(hits.length, `표에 없는 라우트: ${source}`);
    const acts = [...source.matchAll(/\((?!\?)([a-z|]+)\)/g)].flatMap(m => m[1].split('|'));
    for (const a of acts) assert.ok(hits.some(p => p.endsWith(`/${a}`)), `표에 없는 라우트: ${source} 의 ${a}`);
    if (/\(\?:\\\/\([a-z|]+\)\)\?\$$/.test(source)) assert.ok(hits.some(p => !acts.some(a => p.endsWith(`/${a}`))), `표에 없는 라우트: ${source} 의 동작 없는 꼴`);
  }
  // 4. 거꾸로: 표의 줄은 모두 소스의 어느 라우트에 맞는다 (없어진 라우트가 표에 남지 않게)
  for (const p of paths) assert.ok(literals.includes(p) || prefixes.some(pre => p.startsWith(pre)) || patterns.some(s => new RegExp(s).test(p)), `소스에 없는 라우트가 표에 있다: ${p}`);
});

// [L3·Neg] 모든 라우트: 다른 웹페이지가 보낸 요청은 403이고 아무것도 바뀌지 않는다
test('모든 라우트가 다른 웹페이지(Origin)에서 온 요청을 막고 아무것도 바꾸지 않는다', { timeout: 30000 }, async () => {
  const before = snapshot();
  for (const [method, path] of ROUTES) {
    const res = await ask(method, encodeURI(path), { headers: { origin: 'https://evil.example', 'content-type': 'text/plain' }, body: method === 'GET' ? undefined : { id: R, text: '남의 페이지가 보낸 지시', on: true, alias: '나쁨', cwd: '~', who: 'claude', color: 'red', name: 'x', key: 'dev', mode: 'full' } });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.match(res.json?.error ?? '', koRe('err.crossSite'), `${method} ${path}`);
  }
  assert.deepEqual(snapshot(), before);
});
// [L3·Neg] 모든 라우트: 주소만 바꾼 공격(DNS rebinding)
test('모든 라우트가 허용하지 않은 주소(Host)로 온 요청을 막고 아무것도 바꾸지 않는다', { timeout: 30000 }, async () => {
  const before = snapshot();
  for (const [method, path] of ROUTES) {
    const res = await ask(method, encodeURI(path), { headers: { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }, body: method === 'GET' ? undefined : { id: R, text: '남의 페이지가 보낸 지시', on: true } });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.match(res.json?.error ?? '', koRe('err.hostNotAllowed'), `${method} ${path}`);
  }
  assert.deepEqual(snapshot(), before);
});
// [L3·Neg] Host가 아예 없는 요청 (HTTP/1.0)
test('Host 없이 온 요청은 막는다', { timeout: 10000 }, async () => {
  const first = await new Promise((r, no) => { const c = net.connect(port, '127.0.0.1', () => c.write('POST /api/trash/guard-room/restore HTTP/1.0\r\n\r\n')); let b = ''; c.on('data', d => b += d); c.on('end', () => r(b.split('\r\n')[0])); c.on('error', no); });
  assert.match(first, /^HTTP\/1\.[01] 403 /);
});

// [L3·Neg] 이미지 태그·링크(GET)로는 상태를 바꿀 수 없다: 바꾸는 라우트는 GET을 받지 않는다
test('상태를 바꾸는 라우트는 GET으로 부르면 없는 경로이고 아무것도 바뀌지 않는다', { timeout: 30000 }, async () => {
  const gets = new Set(ROUTES.filter(([m]) => m === 'GET').map(([, p]) => plain(p)));
  const writes = [...new Set(ROUTES.filter(([m]) => m !== 'GET').map(([, p]) => plain(p)))].filter(p => !gets.has(p));
  assert.ok(writes.length >= 40);
  const before = snapshot();
  for (const p of writes) {
    const res = await ask('GET', encodeURI(p));
    assert.equal(res.status, 404, `GET ${p}`);
  }
  assert.deepEqual(snapshot(), before);
  assert.equal(existsSync(join(root, R, 'state.json')), true);
});

// [L2·EP·invalid] 없는 경로와 받지 않는 메서드
test('없는 경로와 받지 않는 메서드는 404 JSON으로 답한다', { timeout: 10000 }, async t => {
  for (const [method, path] of [['GET', '/api/no-such-route'], ['GET', '/index.html'], ['GET', '/../lib/guard.mjs'], ['GET', '/avatars/../../package.json'], ['GET', '/app/../server.mjs'], ['GET', '/app/none.js'], ['PUT', '/api/aliases'], ['PATCH', '/api/manager'], ['DELETE', '/api/rooms/guard-room'], ['POST', '/'], ['PUT', '/api/trash/guard-room'], ['POST', '/api/trash/guard-room']])
    await t.test(`${method} ${path}`, async () => {
      const res = await ask(method, path);
      assert.equal(res.status, 404); assert.equal(typeof res.json?.error, 'string');
    });
  await t.test('HEAD /api/trash', async () => assert.equal((await ask('HEAD', '/api/trash')).status, 404));
});

// [L2·EP·invalid][Seq] 서버 주석: 요청 하나에서 난 예외로 서버 전체가 꺼지지 않게 한다 (잘못 인코딩된 주소 등)
test('잘못 인코딩된 주소는 400으로 답하고 서버는 다음 요청을 계속 받는다', { timeout: 10000 }, async t => {
  for (const [method, path] of [['POST', '/api/rooms/%E0%A4%A/message'], ['DELETE', '/api/trash/%E0%A4%A'], ['POST', '/api/trash/%E0%A4%A/restore'], ['GET', '/api/upload/%E0%A4%A'], ['GET', '/api/repos/%E0%A4%A/servers']])
    await t.test(`${method} ${path}`, async () => {
      const res = await ask(method, path);
      assert.equal(res.status, 400); assert.equal(typeof res.json?.error, 'string');
      assert.equal((await ask('GET', '/api/trash')).status, 200);
    });
});

// [L2·EP·invalid] 본문이 객체가 아니거나 깨졌을 때: 4xx로 거절하고 아무것도 바꾸지 않는다. 서버는 살아 있다
test('본문이 null·배열·깨진 JSON이면 400으로 거절하고 아무것도 바꾸지 않는다', { timeout: 20000 }, async t => {
  const before = snapshot();
  const rows = [
    ['null', ['/api/plan', '/api/hq/log', '/api/dispatch', '/api/debate/plan', '/api/rooms', '/api/tag', '/api/aliases', '/api/projects/move', '/api/projects/remove', '/api/commander', '/api/manager', '/api/sessions', `/api/rooms/${R}/message`, `/api/rooms/${R}/join`, `/api/rooms/${R}/switch`]],
    ['[1,2]', ['/api/plan', '/api/hq/log', '/api/dispatch', '/api/debate/plan', '/api/tag', '/api/aliases', '/api/projects/remove', '/api/archive/delete', `/api/rooms/${R}/message`, `/api/rooms/${R}/join`, `/api/rooms/${R}/switch`]],
    ['{"text": "끊긴 본문', ['/api/plan', '/api/hq/log', '/api/dispatch', '/api/debate/plan', '/api/tag', '/api/aliases', '/api/projects/remove', '/api/archive/delete', `/api/rooms/${R}/message`, `/api/rooms/${R}/join`, `/api/rooms/${R}/switch`]],
  ];
  for (const [body, paths] of rows) for (const p of paths) await t.test(`${p} ← ${body}`, async () => {
    const res = await ask('POST', p, { body });
    assert.equal(res.status, 400); assert.equal(typeof res.json?.error, 'string');
  });
  assert.equal((await ask('GET', '/api/trash')).status, 200);
  assert.deepEqual(snapshot(), before);
});

// [L3·Neg] README: 서버는 이 컴퓨터(127.0.0.1)에서만 열린다
test('같은 네트워크의 다른 기기가 쓰는 주소로는 접속되지 않는다', { timeout: 10000 }, async t => {
  const lan = Object.values(networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address;
  if (!lan) return t.skip('바깥으로 난 네트워크 주소가 없다');
  const result = await new Promise(r => { const c = net.connect({ port, host: lan, timeout: 1500 }); c.on('connect', () => { c.destroy(); r('connected'); }); c.on('timeout', () => { c.destroy(); r('timeout'); }); c.on('error', e => r(e.code)); });
  assert.notEqual(result, 'connected', `${lan}:${port}`);
});

// [L1·EP] 첫 화면: 다른 페이지가 투명하게 깔아 놓고 누르게 하지 못한다
test('첫 화면은 HTML이고 다른 페이지 안에 넣지 못하게 하는 헤더가 붙는다', { timeout: 10000 }, async () => {
  const res = await ask('GET', '/');
  assert.equal(res.status, 200); assert.match(res.headers['content-type'], /^text\/html/);
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(res.text, /<html/i);
});

// [L3·Neg] README: 지난 대화 저장은 기본이 꺼짐. 화면이 상태를 물어도 켜지거나 DB가 생기지 않는다
test('아무것도 안 건드린 서버에서 지난 대화는 꺼짐이고, 목록을 물어도 DB를 만들지 않는다', { timeout: 10000 }, async () => {
  const list = await ask('GET', '/api/archive');
  assert.equal(list.status, 200); assert.equal(list.json.on, false); assert.deepEqual(list.json.sessions, []); assert.equal(list.json.total, 0);
  assert.equal((await ask('GET', '/api/archive/turns?id=s1')).status, 404);
  assert.deepEqual(readdirSync(root).filter(f => f.startsWith('archive')), []);
});

// [회귀] 주소를 가르는 정규식에 vsc가 빠져 /vsc가 404였다. 가짜 open·code를 PATH 앞에 두어 진짜 VS Code는 켜지지 않는다
test('/vsc는 서버를 거쳐 그 채팅의 작업 폴더로 편집기를 부른다', { timeout: 10000 }, async () => {
  const said = join(home, 'opened');
  for (const n of ['open', 'code']) writeFileSync(join(home, 'bin', n), `#!/bin/sh\necho "$PWD" > '${said}'\n`, { mode: 0o755 });
  const res = await ask('POST', `/api/rooms/${R}/vsc`, { headers: { origin: `http://localhost:${port}`, 'content-type': 'application/json' }, body: {} });
  assert.equal(res.status, 200, res.text);
  assert.ok(readFileSync(said, 'utf8').trim().endsWith(join('root', R)));
});
