// lycao끼리 통신의 듣는 쪽(lib/peer-server.mjs): 비밀 값 인증, 받는 범위, 설정을 따라 듣기를 켜고 끄기.   node --test
//   듣는 곳은 127.0.0.1의 빈 포트뿐이다 (Tailscale 주소나 모든 주소로는 열지 않는다). 세션은 진짜 node-pty로 띄운 sh (AI는 부르지 않는다)
//   붙은 기기는 127.0.0.1의 가짜 HTTP 서버, SSH 기기는 PATH 앞의 가짜 ssh로 대신한다. 5초 주기는 가짜 시계(mock.timers)로 넘긴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-psrv-')));
const ROOT = join(tmp, 'root'), CLAUDE = join(tmp, 'claude'), bin = join(tmp, 'bin'), work = join(tmp, 'work'), HOME = join(tmp, 'home');
for (const d of [ROOT, bin, work, HOME]) mkdirSync(d);
process.env.LYCAO_ROOT = ROOT; process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_CLAUDE_DIR = CLAUDE; process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex');
process.env.DUGOUT_ORCA = join(tmp, 'no-orca'); process.env.DUGOUT_TMUX = join(tmp, 'no-tmux');
// 가짜 ssh: 불린 것을 적고, 그 기기에 Claude 세션 하나가 있는 것처럼 답한다
const SSH_LOG = join(tmp, 'ssh.log');
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\necho "$@" >> "${SSH_LOG}"\ncat > /dev/null\nprintf '%s\\n' '@@host FARBOX linux' '@@session' '{"pid":1,"sessionId":"far-ssh-1","cwd":"/home/u/app","kind":"interactive","status":"idle"}'\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { peerHandler, watchPeer } = await import('../lib/peer-server.mjs');
const P = await import('../lib/peers.mjs');
const L = await import('../lib/live.mjs');
const pty = await import('../lib/pty.mjs');
const skip = pty.ptyProblem() ? 'node-pty를 읽지 못했다' : false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };

const SECRET = 'a1b2c3d4'.repeat(8), DOWN_SECRET = 'f0e1d2c3'.repeat(8);
const CONF = join(ROOT, 'peer.json'), LIST = join(ROOT, 'peers.json');
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const canConnect = port => new Promise(r => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
// 요청 하나 (연결을 재사용하지 않는다) → { status, json }. token: null이면 인증 헤더 없이, auth를 주면 헤더 값 그대로
function rq(port, method, path, { token = SECRET, auth, body, raw } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {}; if (auth !== undefined) headers.authorization = auth; else if (token) headers.authorization = `Bearer ${token}`;
    const data = raw ?? (body === undefined ? null : JSON.stringify(body)); if (data != null) headers['content-type'] = 'application/json';
    const r = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
      let b = ''; res.setEncoding('utf8'); res.on('data', d => { b += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch {} resolve({ status: res.statusCode, json }); });
    });
    r.on('error', reject); r.end(data ?? undefined);
  });
}

// 붙은 기기 흉내(이 기기가 다시 붙어 있는 다른 기기): 받은 요청을 적는다. 여기로 요청이 넘어가면 안 되는 시험에 쓴다
const down = [];
const downSrv = http.createServer(async (req, res) => {
  let body = ''; for await (const d of req) body += d;
  down.push({ method: req.method, url: req.url, body });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url === '/peer/sessions' ? { os: 'linux', sessions: [{ id: 'pty:9f9f9f9f', source: 'pty', agent: 'claude', status: 'idle', canReply: true }] } : { ok: true }));
});
await new Promise(r => downSrv.listen(0, '127.0.0.1', r));
writeFileSync(LIST, JSON.stringify([{ name: 'far', url: `http://127.0.0.1:${downSrv.address().port}`, secret: DOWN_SECRET }]));
writeFileSync(join(ROOT, 'hosts.json'), JSON.stringify([{ ssh: 'farbox.invalid', name: 'farbox' }]));

// 시험할 듣는 쪽: peerHandler를 127.0.0.1의 빈 포트에 건다
const srv = http.createServer(peerHandler(SECRET));
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
const ask = (method, path, o) => rq(PORT, method, path, o);

test.after(() => {
  srv.closeAllConnections(); srv.close(); downSrv.closeAllConnections(); downSrv.close();
  try { process.kill(Number(readFileSync(join(ROOT, 'pty.pid'), 'utf8'))); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

const ENV = { ...process.env, HOME, SHELL: '/bin/sh' };
const ECHO = 'echo ready; while read x; do echo "받음:[$x]"; done';
async function session(t, { cli = null, script = ECHO } = {}) {
  const s = await pty.request({ op: 'spawn', cli, cmd: 'sh', args: ['-c', script], cwd: work, env: ENV });
  t.after(() => pty.ptyKill(s.id).catch(() => {}));
  assert.ok(await until(async () => /ready/.test(await screen(s.id))), '세션이 준비됐다');
  return { ...s, sid: `pty:${s.id}`, path: `/peer/sessions/${encodeURIComponent(`pty:${s.id}`)}` };
}
const screen = async id => (await pty.ptyScreen(id)).screen;
const alive = async id => (await pty.ptyList()).some(x => x.id === id);
// Claude Code가 남기는 세션 정보와 대화 기록을 그 터미널의 pid로 만들어 둔다 (그 터미널이 Claude 세션으로 보이게)
function asClaude(s, status) {
  const id = `sess-${s.id}`, dir = join(CLAUDE, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(join(CLAUDE, 'sessions'), { recursive: true }); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.jsonl`), [
    { type: 'user', message: { role: 'user', content: '로그인 버그 고쳐 줘' }, timestamp: '2026-12-15T01:00:00Z' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '고쳤어요. 테스트도 통과해요.' }] }, timestamp: '2026-12-15T01:00:05Z' },
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  writeFileSync(join(CLAUDE, 'sessions', `${s.pid}.json`), JSON.stringify({ pid: s.pid, sessionId: id, cwd: work, kind: 'interactive', status, statusUpdatedAt: Date.now() }));
  return { key: id, size: statSync(join(dir, `${id}.jsonl`)).size };
}

// ---------- 인증 ----------
test('비밀 값이 맞으면 이 기기 이름과 OS를 알려 준다', async () => {
  // [L1·EP]
  const r = await ask('GET', '/peer/ping');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['name', 'os']);
  assert.ok(typeof r.json.name === 'string' && r.json.name && !r.json.name.includes('.'), '이름은 호스트명의 첫 마디');
  assert.ok(['mac', 'wsl', 'linux'].includes(r.json.os));
  if (process.platform === 'darwin') assert.equal(r.json.os, 'mac');
});

for (const [name, auth] of [
  ['인증 헤더가 없으면', undefined],
  ['길이가 같은 틀린 비밀 값이면', `Bearer ${'x'.repeat(64)}`],
  ['한 글자만 다른 비밀 값이면', `Bearer ${SECRET.slice(0, 63)}0`],
  ['비밀 값의 앞부분만 보내면', `Bearer ${SECRET.slice(0, 32)}`],
  ['비밀 값 뒤에 글자를 붙이면', `Bearer ${SECRET}a`],
  ['글자 수는 같고 바이트 수가 다른 값이면', `Bearer ${SECRET.slice(0, 63)}é`],
  ['Bearer 없이 비밀 값만 보내면', SECRET],
  ['Basic으로 보내면', `Basic ${SECRET}`],
  ['비밀 값 뒤에 다른 값을 이어 보내면', `Bearer ${SECRET} ${SECRET}`],
  ['빈 Bearer면', 'Bearer '],
]) test(`${name} 401이고 아무것도 알려 주지 않는다`, async () => {
  // [L2·EP·invalid] 실패 원인마다 하나. ARCHITECTURE: Bearer 비밀 값을 비교한다
  const r = await ask('GET', '/peer/sessions', auth === undefined ? { token: null } : { auth });
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { error: ko('err.pairMismatch') });
});

test('비밀 값이 틀리면 있는 길과 없는 길을 가리지 않고 모두 401이다', async () => {
  // [L3·Neg] 인증 전에는 무엇을 받는지도 알려 주지 않는다
  for (const [method, path] of [['GET', '/peer/ping'], ['GET', '/peer/sessions'], ['GET', '/peer/sessions/pty%3A0000dead'], ['POST', '/peer/sessions/pty%3A0000dead/message'], ['GET', '/api/rooms'], ['GET', '/'], ['POST', '/peer/spawn']]) {
    assert.equal((await ask(method, path, { token: 'x'.repeat(64), body: method === 'POST' ? { text: 'x' } : undefined })).status, 401, `${method} ${path}`);
  }
});

test('비밀 값이 틀리면 답장이 세션에 들어가지 않는다', { skip }, async t => {
  // [L3·Neg] README: 짝 코드는 비밀번호와 같다. 그 기기의 AI에 답장할 수 있다
  const s = await session(t);
  for (const o of [{ token: null }, { token: 'x'.repeat(64) }]) {
    const r = await ask('POST', `${s.path}/message`, { ...o, body: { text: '몰래 보낸 글' } });
    assert.equal(r.status, 401);
  }
  assert.equal((await ask('POST', `${s.path}/message`, { body: { text: '주인이 보낸 글' } })).status, 200);
  assert.ok(await until(async () => /받음:\[주인이 보낸 글\]/.test(await screen(s.id))));
  assert.doesNotMatch(await screen(s.id), /몰래 보낸 글/);
});

test('비밀 값이 틀리면 키가 세션에 들어가지 않는다', { skip }, async t => {
  // [L3·Neg] Enter 하나가 허락 묻는 창의 승인이 된다
  const s = await session(t);
  assert.equal((await ask('POST', `${s.path}/keys`, { token: 'x'.repeat(64), body: { key: 'Enter' } })).status, 401);
  assert.equal((await ask('POST', `${s.path}/message`, { body: { text: '표식' } })).status, 200);
  assert.ok(await until(async () => /받음:\[표식\]/.test(await screen(s.id))));
  assert.doesNotMatch(await screen(s.id), /받음:\[\]/, 'Enter가 들어갔다면 빈 줄이 먼저 찍힌다');
});

test('비밀 값이 틀리면 세션을 끝내지 못한다', { skip }, async t => {
  // [L3·Neg]
  const s = await session(t);
  assert.equal((await ask('POST', `${s.path}/close`, { token: 'x'.repeat(64), body: {} })).status, 401);
  assert.equal((await ask('POST', `${s.path}/message`, { body: { text: '아직 살아 있나' } })).status, 200);
  assert.ok(await until(async () => /받음:\[아직 살아 있나\]/.test(await screen(s.id))), '끝내기가 먹혔다면 답이 오지 않는다');
  assert.equal(await alive(s.id), true);
});

// ---------- 받는 것: 목록 · 대화 · 답장 · 키 · 끝내기 ----------
test('목록에는 이 기기의 세션만 싣고, 이 기기가 붙은 기기나 SSH로 읽어 온 기기의 세션은 싣지 않는다', { skip }, async t => {
  // [L3·Neg] ARCHITECTURE: 그쪽 목록에는 이 기기 세션만 싣는다(peer·remote 제외, 순환 방지)
  const s = await session(t);
  const mine = await L.collectSessions();
  assert.ok(mine.some(x => x.id === 'p:far:pty:9f9f9f9f' && x.source === 'peer'), '이 기기 화면에는 붙은 기기 세션이 있다');
  assert.ok(mine.some(x => x.id === 'r:farbox.invalid:far-ssh-1' && x.source === 'remote'), '이 기기 화면에는 SSH 기기 세션이 있다');
  assert.ok(readFileSync(SSH_LOG, 'utf8').includes('farbox.invalid'), '가짜 ssh가 불렸다 (진짜 ssh가 아니다)');
  const r = await ask('GET', '/peer/sessions');
  assert.equal(r.status, 200);
  assert.ok(['mac', 'wsl', 'linux'].includes(r.json.os));
  const x = r.json.sessions.find(v => v.id === s.sid);
  assert.ok(x, '이 기기의 lycao 터미널은 실린다');
  assert.deepEqual([x.source, x.canReply], ['pty', true]);
  for (const v of r.json.sessions) {
    assert.ok(!['peer', 'remote'].includes(v.source), v.id);
    assert.doesNotMatch(v.id, /^(p|r):/);
  }
});

test('세션 하나의 화면과 대화를 준다', { skip }, async t => {
  // [L1·EP] README: 그 기기에서 답장되는 세션이면 화면 보기가 된다
  const s = await session(t);
  const r = await ask('GET', s.path);
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.id, r.json.source, r.json.canReply], [s.sid, 'pty', true]);
  assert.match(r.json.screen, /ready/);
});

test('답장은 세션에 들어가고, 바로 보냈다고 알려 준다', { skip }, async t => {
  // [L1·EP]
  const s = await session(t);
  const r = await ask('POST', `${s.path}/message`, { body: { text: '테스트 돌려 줘' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true, queued: false }]);
  assert.ok(await until(async () => /받음:\[테스트 돌려 줘\]/.test(await screen(s.id))));
});

test('일하는 중인 Claude 세션에 온 답장은 터미널에 치지 않고 대기열에 넣는다', { skip }, async t => {
  // [L1·EP] ARCHITECTURE: 답장은 그쪽 say(대기열 포함)로 간다
  const s = await session(t, { cli: 'claude' });
  asClaude(s, 'busy');
  const r = await ask('POST', `${s.path}/message`, { body: { text: '끝나면 커밋 메시지 써 줘' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true, queued: true }]);
  const q = JSON.parse(readFileSync(join(ROOT, 'queue.json'), 'utf8'));
  assert.deepEqual(q[s.sid].items.map(x => x.text), ['끝나면 커밋 메시지 써 줘']);
  assert.doesNotMatch(await screen(s.id), /커밋 메시지/, '일하는 중에는 터미널에 넣지 않는다');
});

test('세션의 지난 대화는 그 대화의 열쇠가 맞을 때만 준다', { skip }, async t => {
  // [L1·EP] 받는 것: 대화  [L2·EP·invalid] 다른 열쇠
  const s = await session(t, { cli: 'claude' });
  const { key, size } = asClaude(s, 'idle');
  const d = await ask('GET', s.path);
  assert.equal(d.status, 200);
  assert.deepEqual([d.json.agent, d.json.turns.key, d.json.text], ['claude', key, '고쳤어요. 테스트도 통과해요.']);
  // before = 그 앞을 읽을 바이트 위치 (기록의 끝을 주면 전부)
  const h = await ask('GET', `${s.path}/history?key=${key}&before=${size}`);
  assert.equal(h.status, 200);
  assert.deepEqual(h.json.items.map(x => [x.role, x.text]), [['user', '로그인 버그 고쳐 줘'], ['ai', '고쳤어요. 테스트도 통과해요.']]);
  // [L2·BV] 맨 앞(0)보다 앞에는 대화가 없다
  assert.deepEqual((await ask('GET', `${s.path}/history?key=${key}&before=0`)).json.items, []);
  const wrong = await ask('GET', `${s.path}/history?key=sess-other&before=${size}`);
  assert.deepEqual([wrong.status, wrong.json], [404, { error: ko('err.noHistory') }]);
});

test('키는 세션에 들어간다', { skip }, async t => {
  // [L1·EP] README: 답장, 화면 보기, 키, 끝내기
  const s = await session(t);
  const r = await ask('POST', `${s.path}/keys`, { body: { key: 'Enter' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.ok(await until(async () => /받음:\[\]/.test(await screen(s.id))), 'Enter가 빈 줄로 들어갔다');
});

test('정해지지 않은 키는 400이고 세션에 들어가지 않는다', { skip }, async t => {
  // [L2·EP·invalid] [L3·Neg]
  const s = await session(t);
  for (const key of ['F13', 'rm -rf /', undefined]) {
    const r = await ask('POST', `${s.path}/keys`, { body: { key } });
    assert.equal(r.status, 400, String(key));
    assert.match(r.json.error, koRe('err.keyNotAllowed'));
  }
  await ask('POST', `${s.path}/message`, { body: { text: '표식' } });
  assert.ok(await until(async () => /받음:\[표식\]/.test(await screen(s.id))));
  assert.doesNotMatch(await screen(s.id), /받음:\[\]|rm -rf/);
});

test('끝내기를 받으면 그 세션이 끝난다', { skip }, async t => {
  // [L1·EP]
  const s = await session(t);
  const r = await ask('POST', `${s.path}/close`, { body: {} });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.ok(await until(async () => !(await alive(s.id))));
});

test('없는 세션의 화면은 404, 없는 세션에 한 답장·키·끝내기는 400이다', { skip }, async () => {
  // [L2·EP·invalid]
  const path = '/peer/sessions/pty%3A0000dead';
  const d = await ask('GET', path);
  assert.deepEqual([d.status, d.json], [404, { error: ko('err.noSession') }]);
  for (const [act, body] of [['message', { text: '안녕' }], ['keys', { key: 'Enter' }], ['close', {}]]) {
    const r = await ask('POST', `${path}/${act}`, { body });
    assert.equal(r.status, 400, act);
    assert.match(r.json.error, koRe('err.ptyGone'), act);
  }
});

for (const [name, o] of [['빈 글', { body: { text: '   ' } }], ['글이 없는 본문', { body: {} }], ['JSON이 아닌 본문', { raw: 'text=안녕' }], ['본문 없음', {}]]) test(`답장이 ${name}이면 400이고 세션에 아무것도 들어가지 않는다`, { skip }, async t => {
  // [L2·EP·invalid] [L3·Neg] 빈 Enter가 들어가면 안 된다
  const s = await session(t);
  const r = await ask('POST', `${s.path}/message`, o);
  assert.deepEqual([r.status, r.json], [400, { error: ko('err.nothingToSay') }]);
  await ask('POST', `${s.path}/message`, { body: { text: '표식' } });
  assert.ok(await until(async () => /받음:\[표식\]/.test(await screen(s.id))));
  assert.doesNotMatch(await screen(s.id), /받음:\[\]|text=/);
});

test('세션 id 자리의 %글자가 깨져 있으면 400으로 답하고 계속 듣는다', async () => {
  // [L2·EP·invalid]
  const r = await ask('GET', '/peer/sessions/%E0%A4%A');
  assert.equal(r.status, 400);
  assert.equal(typeof r.json.error, 'string');
  assert.equal((await ask('GET', '/peer/ping')).status, 200);
});

// ---------- 받지 않는 것 ----------
test('비밀 값이 맞아도 파일·명령 실행·세션 띄우기와 정해지지 않은 길·방식은 받지 않는다', { skip }, async t => {
  // [L3·Neg] README: 파일·명령 실행·세션 띄우기는 받지 않는다. 1:1 채널은 화면 서버가 함수를 넘겨줄 때만 받는다 (e2e/peer-rooms.spec.mjs)
  const s = await session(t), before = (await pty.ptyList()).length;
  const body = { text: '들어가면 안 되는 글', key: 'Enter', cli: 'claude', cmd: 'sh', args: ['-c', 'echo spawned'], cwd: work };
  for (const [method, path] of [
    ['GET', '/'], ['GET', '/peer'], ['GET', '/api/rooms'], ['GET', '/api/sessions'], ['POST', '/api/dispatch'], ['POST', '/api/sessions'],
    ['GET', '/peer/rooms'], ['GET', '/peer/files'], ['POST', '/peer/exec'], ['POST', '/peer/spawn'], ['POST', '/peer/sessions'], ['POST', '/peer/ping'],
    ['POST', s.path], ['PUT', s.path], ['DELETE', s.path],
    ['GET', `${s.path}/message`], ['GET', `${s.path}/keys`], ['GET', `${s.path}/close`], ['POST', `${s.path}/history`],
    ['POST', `${s.path}/exec`], ['POST', `${s.path}/message/again`], ['PUT', `${s.path}/message`], ['DELETE', `${s.path}/close`],
  ]) {
    const r = await ask(method, path, { body: method === 'GET' ? undefined : body });
    assert.deepEqual([r.status, r.json], [404, { error: 'not found' }], `${method} ${path}`);
  }
  assert.equal((await pty.ptyList()).length, before, '세션이 새로 뜨지 않았다');
  assert.equal(await alive(s.id), true, '세션이 끝나지 않았다');
  assert.doesNotMatch(await screen(s.id), /받음:/, '글도 키도 들어가지 않았다');
});

test('이 기기가 붙은 기기(p:)나 SSH 기기(r:)의 세션은 없다고 답하고, 그 기기로 넘기지 않는다', async () => {
  // [L3·Neg] ARCHITECTURE: peer·remote 제외, 순환 방지. 짝 코드 하나로 그 너머 기기까지 닿으면 안 된다
  assert.ok(P.loadPeers().some(p => p.name === 'far'), '이 기기는 far에 붙어 있다');
  const seen = down.length;
  for (const id of ['p:far:pty:9f9f9f9f', 'r:farbox.invalid:far-ssh-1']) {
    const path = `/peer/sessions/${encodeURIComponent(id)}`;
    for (const [method, tail, body] of [['GET', '', undefined], ['GET', '/history?key=k&before=0', undefined], ['POST', '/message', { text: '너머로 보낸 글' }], ['POST', '/keys', { key: 'Enter' }], ['POST', '/close', {}]]) {
      const r = await ask(method, path + tail, { body });
      assert.deepEqual([r.status, r.json], [404, { error: ko('err.noSessionShort') }], `${method} ${id}${tail}`);
    }
  }
  assert.deepEqual(down.slice(seen), [], '붙은 기기로 나간 요청이 없다');
});

// ---------- 설정을 따라 듣기를 켜고 끈다 ----------
const conf = (port, more = {}) => writeFileSync(CONF, JSON.stringify({ on: true, bind: '127.0.0.1', port, address: '127.0.0.1', secret: SECRET, ...more }));
function watch(t) {
  const logs = [], stop = watchPeer({ log: m => logs.push(m) });
  t.after(stop);
  return { logs, stop, has: re => until(() => logs.some(m => re.test(m))) };
}

test('pair를 한 적이 없으면 듣지 않는다', async t => {
  // [L3·Neg] README: 기본은 꺼짐
  rmSync(CONF, { force: true });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  t.mock.timers.tick(5000); await sleep(50);
  assert.deepEqual(w.logs, [], '듣기 시작했다는 말도, 실패했다는 말도 없다');
});

for (const [name, more] of [['듣기를 꺼 둔 설정(on: false)', { on: false }], ['비밀 값이 31자인 설정', { secret: 'k'.repeat(31) }], ['비밀 값이 없는 설정', { secret: undefined }]]) test(`${name}이면 그 포트로 듣지 않는다`, async t => {
  // [L3·Neg] 꺼져 있거나 비밀 값이 약하면 통로를 열지 않는다
  const port = await freePort(); conf(port, more);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  t.mock.timers.tick(5000); await sleep(50);
  assert.equal(await canConnect(port), false);
  assert.deepEqual(w.logs, []);
});

test('pair로 켠 설정이 있으면 그 주소와 포트에서 듣고, 비밀 값이 맞는 요청만 받는다', async t => {
  // [L1·EP] README: lycao pair를 한 기기만 듣는다
  const port = await freePort(); conf(port);
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listening', { bind: '127.0.0.1', port })), w.logs.join('\n'));
  assert.equal((await rq(port, 'GET', '/peer/ping')).status, 200);
  assert.equal((await rq(port, 'GET', '/peer/ping', { token: null })).status, 401);
  assert.equal((await rq(port, 'GET', '/peer/ping', { token: 'x'.repeat(64) })).status, 401);
});

test('듣는 중에 unpair하면 다음 5초 주기에 닫는다', async t => {
  // [ST] 듣는 중 → (unpair) → 닫힘. README: 듣기 끄기는 lycao unpair
  const port = await freePort(); conf(port);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listening')));
  P.unpairSelf();
  // [Assumption] 설정은 5초마다 읽으므로 그 전까지는 듣고 있다
  assert.equal(await canConnect(port), true);
  t.mock.timers.tick(5000);
  assert.ok(await until(async () => !(await canConnect(port))), '주기가 지나면 닫힌다');
  t.mock.timers.tick(5000); await sleep(50);
  assert.equal(await canConnect(port), false, '꺼진 채로 있다');
});

test('듣는 중에 비밀 값을 바꾸면(--rotate) 다음 주기부터 옛 값은 막히고 새 값만 통한다', async t => {
  // [ST] 듣는 중(옛 값) → (rotate) → 듣는 중(새 값). README: 새 비밀 값은 lycao pair --rotate
  const port = await freePort(); conf(port);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listening')));
  const fresh = P.pair({ bind: '127.0.0.1', port, rotate: true }).conf.secret;
  assert.notEqual(fresh, SECRET);
  t.mock.timers.tick(5000);
  assert.ok(await until(() => w.logs.filter(m => koRe('peer.listening').test(m)).length === 2), w.logs.join('\n'));
  assert.equal((await rq(port, 'GET', '/peer/ping', { token: SECRET })).status, 401, '옛 비밀 값');
  assert.equal((await rq(port, 'GET', '/peer/ping', { token: fresh })).status, 200, '새 비밀 값');
});

test('듣는 포트를 바꾸면 다음 주기에 옛 포트를 닫고 새 포트에서 듣는다', async t => {
  // [ST] 듣는 중(옛 포트) → 듣는 중(새 포트)
  const a = await freePort(), b = await freePort(); conf(a);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listening', { port: a })));
  conf(b);
  t.mock.timers.tick(5000);
  assert.ok(await w.has(koRe('peer.listening', { port: b })), w.logs.join('\n'));
  assert.equal(await canConnect(a), false);
  assert.equal((await rq(b, 'GET', '/peer/ping')).status, 200);
});

test('포트를 다른 프로그램이 쓰고 있으면 못 들었다고 알리고, 포트가 비면 다음 주기에 듣는다', async t => {
  // [L2·EP·invalid] [Seq] 실패 → 다시 시도
  const port = await freePort(); conf(port);
  const other = net.createServer(s => s.destroy());
  await new Promise(r => other.listen(port, '127.0.0.1', r));
  t.after(() => other.close());
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listenFailed', { bind: '127.0.0.1', port })), w.logs.join('\n'));
  await new Promise(r => other.close(r));
  t.mock.timers.tick(5000);
  assert.ok(await w.has(koRe('peer.listening')), w.logs.join('\n'));
  assert.equal((await rq(port, 'GET', '/peer/ping')).status, 200);
});

test('멈추면 닫히고, 설정이 켜져 있어도 다시 열지 않는다', async t => {
  // [ST] 듣는 중 → (멈춤) → 닫힘
  const port = await freePort(); conf(port);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = watch(t);
  assert.ok(await w.has(koRe('peer.listening')));
  w.stop();
  assert.ok(await until(async () => !(await canConnect(port))));
  t.mock.timers.tick(5000); await sleep(50);
  assert.equal(await canConnect(port), false);
  assert.equal(w.logs.filter(m => koRe('peer.listening').test(m)).length, 1);
});

test('짝 기기의 답에 든 영상은 달라는 만큼만 받아 넘기고, 종류는 그쪽 말을 믿지 않는다', async () => {
  const { relayRoom } = await import('../lib/peer-rooms.mjs'), asked = [], was = (() => { try { return readFileSync(LIST, 'utf8'); } catch { return '[]'; } })();
  const far = http.createServer((q, r) => { asked.push([q.url, q.headers.range, q.headers.authorization]); if (q.url.includes('none')) { r.writeHead(404); return r.end(); } r.writeHead(206, { 'content-type': 'text/html', 'content-length': 3, 'content-range': 'bytes 2-4/9', 'set-cookie': 'a=1' }); r.end('cde'); }); await new Promise(r => far.listen(0, '127.0.0.1', r));
  const near = http.createServer((q, r) => relayRoom(q, r, { full: 'p:filmbox:방', act: 'shown', rest: q.url.slice(1) })); await new Promise(r => near.listen(0, '127.0.0.1', r));
  try {
    writeFileSync(LIST, JSON.stringify([{ name: 'filmbox', url: `http://127.0.0.1:${far.address().port}`, secret: 's1' }])); const at = `http://127.0.0.1:${near.address().port}/`;
    const r = await fetch(`${at}0123456789abcdef.mp4`, { headers: { range: 'bytes=2-4' } }); assert.equal(await r.text(), 'cde'); assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('content-range'), r.headers.get('set-cookie')], [206, 'video/mp4', 'bytes 2-4/9', null]);
    assert.deepEqual(asked[0].slice(1), ['bytes=2-4', 'Bearer s1']); assert.equal((await fetch(`${at}none.mp4`)).status, 404);
  } finally { writeFileSync(LIST, was, { mode: 0o600 }); near.close(); far.close(); }
});
