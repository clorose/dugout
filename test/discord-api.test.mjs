// Discord 통신 테스트: REST 요청(인증, 재시도, 오류)과 게이트웨이(접속, 이어받기, 다시 접속, 치명적 오류).   node --test
// 실제 Discord는 부르지 않는다. 가짜 서버 주소를 DISCORD_API로 넘긴다.
// 기대값의 근거: README.md "Discord" 절(처음 한 번: Message Content Intent, 내 메시지만 받는다), Discord 게이트웨이 규약(op·닫는 코드). 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fakeDiscord, until, TOKEN } from './_discord.mjs';
import { ko, koRe } from './_ko.mjs';

// ---------- REST ----------
// 가짜 서버: plan(요청 번호) → { status, body, text }
const seen = []; let plan = () => ({ status: 200, body: {} });
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  seen.push({ method: req.method, path: req.url, headers: req.headers, body: raw });
  const r = plan(seen.length);
  res.writeHead(r.status, { 'content-type': r.text != null ? 'text/plain' : 'application/json' });
  res.end(r.status === 204 ? undefined : r.text ?? JSON.stringify(r.body ?? {}));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
process.env.DISCORD_API = `http://127.0.0.1:${server.address().port}`; // api.mjs를 불러오기 전에 정한다
test.after(() => { server.closeAllConnections(); server.close(); });
const { makeRest, DiscordError } = await import('../discord/api.mjs');
const rest = makeRest(TOKEN);
const HOOK = 'hook' + 'Secret' + '123'; // 지어낸 웹훅 토큰
const reset = p => { seen.length = 0; plan = p; };

test('REST: 봇 토큰을 붙여 보내고, 본문은 JSON으로 싣고, 답을 읽어 준다', async () => {
  // [L1·EP]
  reset(() => ({ status: 200, body: { id: '7' } }));
  assert.deepEqual(await rest('POST', '/channels/10/messages', { content: '안녕' }), { id: '7' });
  const [q] = seen;
  assert.deepEqual([q.method, q.path, q.headers.authorization, q.headers['content-type']], ['POST', '/channels/10/messages', `Bot ${TOKEN}`, 'application/json']);
  assert.deepEqual(JSON.parse(q.body), { content: '안녕' });
});

test('REST: 본문이 없으면 본문도 content-type도 보내지 않는다', async () => {
  // [L2·EP]
  reset(() => ({ status: 200, body: [] }));
  await rest('GET', '/channels/10/webhooks');
  assert.deepEqual([seen[0].body, seen[0].headers['content-type']], ['', undefined]);
});

test('REST: 웹훅 실행(auth: false)에는 봇 토큰을 붙이지 않는다', async () => {
  // [L3·Neg] 웹훅 주소는 그 자체가 권한이라 봇 토큰을 실어 보낼 까닭이 없다
  reset(() => ({ status: 200, body: {} }));
  await rest('POST', `/webhooks/55/${HOOK}`, { content: 'x' }, { auth: false });
  assert.equal(seen[0].headers.authorization, undefined);
});

test('REST: 내용 없는 성공(204)은 null', async () => {
  // [L2·BV]
  reset(() => ({ status: 204 }));
  assert.equal(await rest('PUT', '/channels/10/messages/1/reactions/x/@me'), null);
});

test('REST: 429를 받으면 retry_after만큼 쉬고 다시 보낸다', async () => {
  // [L2·EP] 근거: Discord 요청 한도 규약
  reset(n => n === 1 ? { status: 429, body: { retry_after: 0.01 } } : { status: 200, body: { ok: 1 } });
  assert.deepEqual(await rest('POST', '/channels/10/messages', { content: 'x' }), { ok: 1 });
  assert.equal(seen.length, 2);
  assert.deepEqual(JSON.parse(seen[1].body), { content: 'x' }, '같은 본문으로 다시 보낸다');
});

test('REST: 429가 이어지면 끝없이 보내지 않고 실패한다', async () => {
  // [L2·BV] [Assumption] 다시 보내기는 5번까지 (처음 것까지 6번)
  reset(() => ({ status: 429, body: { retry_after: 0.01, message: 'You are being rate limited.' } }));
  await assert.rejects(rest('GET', '/gateway/bot'), e => e instanceof DiscordError && e.status === 429);
  assert.equal(seen.length, 6);
});

test('REST: 오류는 상태·Discord 오류 코드·문구를 담고, 다시 보내지 않는다', async () => {
  // [L2·EP·invalid]
  reset(() => ({ status: 404, body: { code: 10015, message: 'Unknown Webhook' } }));
  const e = await rest('POST', `/webhooks/55/${HOOK}`, { content: 'x' }, { auth: false }).then(() => null, e => e);
  assert.ok(e instanceof DiscordError);
  assert.deepEqual([e.status, e.code], [404, 10015]);
  assert.match(e.message, /Unknown Webhook/);
  assert.equal(seen.length, 1);
});

test('REST: 오류 문구에 요청 주소(웹훅 토큰)와 봇 토큰이 들어가지 않는다', async () => {
  // [L3·Neg] 오류 문구는 로그와 Discord 메시지로 나간다
  reset(() => ({ status: 403, body: { code: 50013, message: 'Missing Permissions' } }));
  for (const auth of [true, false]) {
    const e = await rest('POST', `/webhooks/55/${HOOK}`, { content: 'x' }, { auth }).then(() => null, e => e);
    assert.ok(!e.message.includes(HOOK) && !e.message.includes(TOKEN) && !e.message.includes('/webhooks/'), e.message);
  }
});

test('REST: 오류 본문이 JSON이 아니어도 상태를 담아 실패한다', async () => {
  // [L2·EP·invalid] 프록시·장애 화면
  reset(() => ({ status: 502, text: '<html>Bad Gateway</html>' }));
  await assert.rejects(rest('GET', '/gateway/bot'), e => e instanceof DiscordError && e.status === 502 && e.code === undefined);
});

// ---------- 게이트웨이 ----------
// connectGateway는 끝내는 길이 없어서 따로 띄운 프로세스에서 돌리고 pid로 끈다. 받은 것은 한 줄에 하나씩 적어 보낸다
const DRIVER = `
import { connectGateway } from ${JSON.stringify(fileURLToPath(new URL('../discord/api.mjs', import.meta.url)))};
const say = o => console.log(JSON.stringify(o));
connectGateway({ token: process.argv[1], url: process.argv[2], onEvent: (t, d) => say({ event: t, d }), onFatal: fatal => say({ fatal }), log: (...a) => say({ log: a.join(' ') }) });
`;
async function gateway(t, setup = () => {}) {
  const d = fakeDiscord(); setup(d); await d.listen();
  const child = spawn(process.execPath, ['--input-type=module', '-e', DRIVER, TOKEN, d.ws], { stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = []; let buf = '';
  child.stdout.on('data', c => { buf += c; const l = buf.split('\n'); buf = l.pop(); for (const x of l) if (x.trim()) lines.push(JSON.parse(x)); });
  t.after(() => { child.kill(); d.close(); });
  await until(() => d.ready, '처음 접속');
  return { d, lines, events: () => lines.filter(l => l.event).map(l => l.event), fatal: () => lines.find(l => l.fatal)?.fatal };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

// 다시 접속하는 데 1~5초씩 걸려서 한꺼번에 돌린다 (테스트마다 가짜 서버와 프로세스가 따로다)
test('게이트웨이', { concurrency: true, timeout: 14000 }, async t => {
  await Promise.all([
    t.test('처음에는 토큰과 받을 것(서버·서버 메시지·DM·메시지 내용)만 적어 Identify를 보내고, 받은 이벤트를 순서대로 넘긴다', async t => {
      // [L1·EP] [L3·Neg] 근거: README "Message Content Intent를 켜고", "내 메시지만 받는다". 1<<0 | 1<<9 | 1<<12 | 1<<15 = 37377
      const g = await gateway(t);
      assert.equal(g.d.identify.length, 1);
      assert.deepEqual([g.d.identify[0].token, g.d.identify[0].intents], [TOKEN, 37377]);
      assert.equal(g.d.identify[0].intents & (1 << 1 | 1 << 8), 0, '멤버 목록·접속 상태는 받지 않는다');
      g.d.user('10', '첫 글'); g.d.user('10', '둘째 글');
      await until(() => g.events().length === 3, '이벤트 전달');
      assert.deepEqual(g.events(), ['READY', 'MESSAGE_CREATE', 'MESSAGE_CREATE']);
      assert.deepEqual(g.lines.filter(l => l.event === 'MESSAGE_CREATE').map(l => l.d.content), ['첫 글', '둘째 글']);
    }),
    t.test('심장 박동에 마지막으로 받은 순번을 싣는다', async t => {
      // [L1·EP] 근거: Discord 게이트웨이 규약 (op 1의 d = 마지막 순번)
      const g = await gateway(t, d => { d.interval = 80; });
      g.d.user('10', '글');
      const last = g.d.seq();
      await until(() => g.d.beats.includes(last), '순번이 실린 박동');
      assert.ok(g.d.beats.every(b => b === null || (b >= 1 && b <= last)));
    }),
    t.test('Discord가 박동을 달라고 하면(op 1) 주기를 기다리지 않고 바로 보낸다', async t => {
      // [L1·EP] 주기를 1분으로 두고도 곧 온다
      const g = await gateway(t, d => { d.interval = 60000; });
      const before = g.d.beats.length;
      g.d.op({ op: 1 });
      await until(() => g.d.beats.length > before, '바로 온 박동', 2000);
    }),
    t.test('연결이 끊기면 같은 세션과 마지막 순번으로 이어받는다 (Identify를 다시 하지 않는다)', async t => {
      // [ST] 근거: README "그사이 AI가 한 말은 봇이 켜지면 마저 올라온다"와 같은 취지 — 끊긴 사이의 이벤트를 놓치지 않는다
      const g = await gateway(t);
      g.d.user('10', '글');
      await until(() => g.events().length === 2, '이벤트');
      const last = g.d.seq();
      g.d.drop();
      await until(() => g.d.resumed.length === 1, '이어받기');
      assert.deepEqual(g.d.resumed[0], { token: TOKEN, session_id: 'S', seq: last });
      assert.equal(g.d.identify.length, 1);
      await until(() => g.events().includes('RESUMED'), 'RESUMED 전달');
    }),
    t.test('Discord가 다시 접속하라고 하면(op 7) 바로 이어받는다', async t => {
      // [ST]
      const g = await gateway(t);
      g.d.op({ op: 7 });
      await until(() => g.d.resumed.length === 1, '이어받기', 3000);
      assert.equal(g.d.identify.length, 1);
    }),
    t.test('세션이 만료됐고 이어받을 수 없다고 하면(op 9, false) 새로 Identify한다', async t => {
      // [ST] 근거: Discord 게이트웨이 규약 (Invalid Session, d=false)
      const g = await gateway(t);
      g.d.op({ op: 9, d: false });
      await until(() => g.d.identify.length === 2, '새 Identify', 8000);
      assert.equal(g.d.resumed.length, 0);
    }),
    t.test('세션이 만료됐지만 이어받을 수 있다고 하면(op 9, true) 이어받는다', async t => {
      // [ST]
      const g = await gateway(t);
      g.d.op({ op: 9, d: true });
      await until(() => g.d.resumed.length === 1, '이어받기', 8000);
      assert.equal(g.d.identify.length, 1);
    }),
    t.test('순번이 틀렸다며 끊기면(4007) 세션을 버리고 새로 Identify한다', async t => {
      // [ST] 근거: Discord 게이트웨이 규약 (4007 Invalid seq, 4009 Session timed out → 새 세션)
      const g = await gateway(t);
      g.d.closeWith(4007);
      await until(() => g.d.identify.length === 2, '새 Identify', 5000);
      assert.equal(g.d.resumed.length, 0);
    }),
    t.test('박동에 답이 없으면 죽은 연결로 보고 다시 접속한다', async t => {
      // [ST] [L2·EP·invalid] 잠자기에서 깬 뒤의 죽은 연결
      const g = await gateway(t, d => { d.interval = 80; });
      const before = g.d.connections;
      g.d.ack = false;
      await until(() => g.d.connections > before, '다시 접속', 5000);
      g.d.ack = true;
      await until(() => g.d.resumed.length >= 1, '이어받기', 5000);
    }),
    ...[[4004, koRe('gw.badToken')], [4014, /Message Content Intent/]].map(([code, want]) => t.test(`고칠 수 없는 오류로 끊기면(${code}) 까닭을 알리고 다시 접속하지 않는다`, async t => {
      // [L2·EP·invalid] [L3·Neg] 근거: README 처음 한 번 "Message Content Intent를 켜고", "토큰을 복사한다". 틀린 토큰으로 계속 접속하면 Discord가 토큰을 무효로 한다
      const g = await gateway(t);
      g.d.closeWith(code);
      await until(() => g.fatal(), '치명적 오류 알림', 3000);
      assert.match(g.fatal(), want);
      await wait(1800); // 보통은 1초 뒤 다시 접속한다
      assert.deepEqual([g.d.connections, g.d.identify.length, g.d.resumed.length], [1, 1, 0]);
    })),
  ]);
});
