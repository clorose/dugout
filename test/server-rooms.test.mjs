// 웹 서버의 방 라우트(POST /api/rooms, /api/rooms/:id/*): 입력 검증, 상태 코드, 경로 탈출, 방 폴더에 남는 것.   node --test
// 근거: README "참가자"(자리·ID·이름, 둘 이상, 1:1 작업 방에 초대하면 그룹 채팅으로 분기), "웹 UI"(새 방은 이름·첫 메시지 모두 비워도 된다,
//       서버는 홈 안의 실제로 있는 폴더만 받는다, 채널 삭제 → 휴지통), "방 폴더"(state.json, history.jsonl, inbox/, control/, seen)
// 토론 프로세스(AI 호출)를 띄우는 성공 경로(메시지 보내기, 결론 정리, 문서로 작업, 전환, 머지)는 보지 않는다.
//   방에 대기 중인 말을 넣지 않으므로 토론 프로세스가 뜨지 않고, PATH도 좁혀 실제 AI CLI가 불리지 않는다
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const UI = fileURLToPath(new URL('../ui/server.mjs', import.meta.url));
const freePort = async () => { for (;;) { const p = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); }); if (p !== 4747 && p !== 4790) return p; } };
let home, root, port, server;
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'lycao-srvrooms-')); root = join(home, 'root'); port = await freePort();
  mkdirSync(root); mkdirSync(join(home, 'bin')); mkdirSync(join(home, 'shop-api', 'docs'), { recursive: true }); // git이 아닌 작업 폴더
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
  const q = http.request({ host: '127.0.0.1', port, method, path, agent: false, headers: { host: `localhost:${port}`, connection: 'close', ...headers } }, res => {
    let b = ''; res.on('data', d => b += d);
    res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch {} r({ status: res.statusCode, text: b, json }); });
  });
  q.on('error', no); q.end(body === undefined || typeof body === 'string' ? body : JSON.stringify(body));
});
const get = path => ask('GET', path), post = (path, body = {}) => ask('POST', path, { body });
const rooms = () => readdirSync(root).filter(n => !n.startsWith('.')).sort();
const state = id => JSON.parse(readFileSync(join(root, id, 'state.json'), 'utf8'));
const history = id => readFileSync(join(root, id, 'history.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const controls = id => existsSync(join(root, id, 'control')) ? readdirSync(join(root, id, 'control')) : []; // 아직 반영 안 된 참여·퇴장·모델 요청
const pending = id => existsSync(join(root, id, 'inbox')) ? readdirSync(join(root, id, 'inbox')) : []; // AI에게 갈 말 (있으면 토론 프로세스가 뜬다)
const doc = (id, qs) => get(`/api/rooms/${encodeURIComponent(id)}/doc${qs}`);
const act = (id, action, body) => post(`/api/rooms/${encodeURIComponent(id)}/${action}`, body);
// 방을 만든다 (첫 메시지 없이 → AI를 부르지 않는다). 제목을 다르게 줘서 테스트끼리 방이 겹치지 않는다
let seq = 0;
async function room(more = {}) {
  const res = await post('/api/rooms', { title: `방 시험 ${++seq}`, ...more });
  assert.equal(res.status, 201, res.text); return res.json.id;
}
const debate = () => room({ seats: [{ cli: 'claude' }, { cli: 'codex' }] });
const solo = () => room({ mode: 'solo', seats: [{ cli: 'claude' }], cwd: '~/shop-api' });

// ---------- 방 만들기 ----------
// [L1·EP] README: 참가자는 자리 단위다. 같은 CLI를 여러 번 넣을 수 있고 ID는 claude, claude-2…, 이름은 Claude 1, Claude 2…
test('고른 순서대로 참가자가 든 토론방을 만들고, 같은 AI에는 번호를 붙인다', { timeout: 15000 }, async () => {
  const res = await post('/api/rooms', { title: '세션 저장소 고르기', seats: [{ cli: 'claude', model: 'opus' }, { cli: 'codex' }, { cli: 'claude' }] });
  assert.equal(res.status, 201);
  const id = res.json.id, st = state(id);
  assert.equal(st.title, '세션 저장소 고르기'); assert.equal(st.mode, 'debate');
  assert.deepEqual(st.members.map(m => [m.id, m.cli, m.label, m.model]), [['claude', 'claude', 'Claude 1', 'opus'], ['codex', 'codex', 'Codex', null], ['claude-2', 'claude', 'Claude 2', null]]);
  assert.equal(st.cwd, join(root, id)); // 작업 폴더를 안 고르면 방 폴더
  assert.equal(existsSync(join(root, id, 'history.jsonl')), true);
  assert.deepEqual(pending(id), []); // 첫 메시지가 없으면 AI를 부르지 않는다
});
// [L2·BV] README: 새 방은 이름·첫 메시지 모두 비워도 된다. 기본 참가자는 Claude Code와 Codex
test('이름·참가자·첫 메시지를 모두 비워도 Claude와 Codex의 토론방이 생긴다', { timeout: 15000 }, async () => {
  const res = await post('/api/rooms', {});
  assert.equal(res.status, 201);
  const st = state(res.json.id);
  assert.deepEqual(st.members.map(m => m.cli), ['claude', 'codex']); assert.equal(st.mode, 'debate');
  assert.deepEqual(pending(res.json.id), []);
});
// [L1·EP] README: 1:1 작업은 작업 폴더가 있어야 한다. git 저장소가 아니면 작업 폴더를 바로 고친다
test('1:1 작업 방은 고른 작업 폴더에서 AI 하나와 시작한다', { timeout: 15000 }, async () => {
  const id = await solo(), st = state(id);
  assert.equal(st.mode, 'solo'); assert.deepEqual(st.members.map(m => m.cli), ['claude']);
  assert.equal(st.cwd, join(home, 'shop-api'));
});
// [L3·Neg] 방 이름은 사용자가 쓴 글이다. 방 폴더는 언제나 데이터 폴더 바로 아래에 생긴다 (경로 탈출)
test('방 이름에 ../ 나 /가 들어 있어도 방 폴더는 데이터 폴더 바로 아래에만 생긴다', { timeout: 15000 }, async t => {
  for (const title of ['../../etc/cron 설계', '/tmp/밖으로', '..', 'a/../../b', '.trash/몰래']) await t.test(title, async () => {
    const outside = readdirSync(home).sort(), hidden = readdirSync(root).filter(n => n.startsWith('.')).sort();
    const res = await post('/api/rooms', { title });
    assert.equal(res.status, 201);
    const id = res.json.id;
    assert.ok(!id.includes('/') && !id.includes('..') && !id.startsWith('.'), id);
    assert.equal(dirname(join(root, id)), root); assert.equal(existsSync(join(root, id, 'state.json')), true);
    assert.deepEqual(readdirSync(home).sort(), outside); // 데이터 폴더 밖에 아무것도 안 생겼다
    assert.deepEqual(readdirSync(root).filter(n => n.startsWith('.') && n !== '.index').sort(), hidden.filter(n => n !== '.index'));
  });
});
// [L2·EP·invalid][L3·Neg] 거절하는 까닭마다 따로 본다. 거절하면 방이 생기지 않는다
test('잘못된 참가자·방식·작업 폴더로는 방을 만들지 않는다', { timeout: 15000 }, async t => {
  const rows = [
    ['모르는 참가자', { seats: [{ cli: 'claude' }, { cli: 'gpt-clone' }] }, koRe('err.unknownMemberNamed', { name: 'gpt-clone' })],
    ['참가자 칸이 비어 있음', { seats: [{ cli: 'claude' }, null] }, /./], // 거절하는 글은 정해진 것이 없다
    ['참가자가 글자로 옴', { seats: ['claude', 'codex'] }, koRe('err.unknownMemberNamed')],
    ['토론인데 혼자', { seats: [{ cli: 'claude' }] }, koRe('err.debateNeedsTwo')], // README: 토론은 둘 이상
    ['1:1 작업인데 작업 폴더 없음', { mode: 'solo', seats: [{ cli: 'claude' }] }, koRe('err.soloNeedsCwd')], // README: 1:1 작업은 작업 폴더가 있어야 한다
    ['1:1 작업인데 둘', { mode: 'solo', seats: [{ cli: 'claude' }, { cli: 'codex' }], cwd: '~/shop-api' }, koRe('err.soloNeedsOne')],
    ['모르는 방식', { mode: 'broadcast', seats: [{ cli: 'claude' }, { cli: 'codex' }] }, koRe('err.unknownMode')],
    ['홈 밖의 작업 폴더', { cwd: '/etc' }, koRe('err.folderOutsideHome')], // README: 서버는 홈 안의 실제로 있는 폴더만 받는다
    ['홈을 벗어나는 작업 폴더', { cwd: '~/shop-api/../../..' }, koRe('err.folderOutsideHome')],
    ['없는 작업 폴더', { cwd: '~/no-such-folder' }, koRe('err.folderMissing')],
    ['1:1 작업에 홈 밖 폴더', { mode: 'solo', seats: [{ cli: 'claude' }], cwd: '/etc' }, koRe('err.folderOutsideHome')],
  ];
  for (const [name, body, why] of rows) await t.test(name, async () => {
    const before = rooms();
    const res = await post('/api/rooms', { title: '만들어지면 안 되는 방', text: '이 말이 AI에게 가면 안 된다', ...body });
    assert.equal(res.status, 400); assert.match(res.json.error, why);
    assert.deepEqual(rooms(), before);
  });
});

// ---------- 방 찾기 ----------
// [L3·Neg] 방 ID 자리에 다른 것을 넣어 방이 아닌 폴더(휴지통, 인덱스, 데이터 폴더 자신, 그 밖)를 건드리지 못한다
test('없는 방이나 방이 아닌 폴더를 가리키는 ID는 404이고 아무것도 건드리지 않는다', { timeout: 20000 }, async t => {
  const live = await debate(), gone = await debate();
  assert.equal((await act(gone, 'delete')).status, 200); // 휴지통에 든 방
  const L = encodeURIComponent(live), G = encodeURIComponent(gone);
  const ids = ['no-such-room', '.trash', '.index', '.', '..', '%2E', '%2E%2E', `..%2F${L}`, `.trash%2F${G}`, `${L}%2F..%2F${L}`, `${L}%00`, '%2Fetc', ''];
  for (const id of ids) for (const action of ['delete', 'seen', 'message', 'join', 'stop', 'events']) await t.test(`/api/rooms/${id}/${action}`, async () => {
    const res = await ask(action === 'events' ? 'GET' : 'POST', `/api/rooms/${id}/${action}`, { body: action === 'events' ? undefined : { text: '가면 안 되는 말', who: 'glm', at: 5 } });
    assert.equal(res.status, 404);
    assert.equal(existsSync(join(root, live, 'state.json')), true); assert.equal(existsSync(join(root, '.trash', gone, 'state.json')), true);
    assert.equal(existsSync(join(root, '.index')), true); assert.deepEqual(pending(live), []);
  });
});

// ---------- 읽음 · 메시지 · 대기열 ----------
// [L2·BV] 본 시각: 미래 시각은 지금으로 깎고, 뒤로는 가지 않는다 (README: 방 폴더의 seen = 마지막으로 본 시각)
test('본 시각은 미래로 적히지 않고, 더 이른 시각을 보내도 뒤로 가지 않는다', { timeout: 15000 }, async () => {
  const id = await debate(), seen = () => Number(readFileSync(join(root, id, 'seen'), 'utf8'));
  const t0 = Date.now();
  assert.equal((await act(id, 'seen', { at: t0 - 60_000 })).status, 200);
  assert.equal(seen(), t0 - 60_000);
  assert.equal((await act(id, 'seen', { at: t0 + 3600_000 })).status, 200); // 한 시간 뒤라고 보냄
  const capped = seen();
  assert.ok(capped >= t0 && capped <= Date.now(), `${capped}`);
  for (const at of [t0 - 120_000, 0, -5, 'abc', null]) { assert.equal((await act(id, 'seen', { at })).status, 200); assert.equal(seen(), capped, JSON.stringify(at)); }
});
// [L2·EP·invalid][L3·Neg] 빈 말은 AI에게 가지 않는다
test('빈 메시지는 400으로 거절하고 AI에게 갈 말로 쌓이지 않는다', { timeout: 15000 }, async t => {
  const id = await debate();
  for (const body of [{}, { text: '' }, { text: '   \n\t ' }, { text: null }, { message: '다른 이름으로 보낸 말' }]) await t.test(JSON.stringify(body), async () => {
    const res = await act(id, 'message', body);
    assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.emptyMessage'));
    assert.deepEqual(pending(id), []);
  });
});
// [L2·EP·invalid] 대기 중인 말: 이미 AI에게 간(없는) 말은 꺼내거나 옮길 수 없다
test('대기 중이 아닌 말을 꺼내거나 옮기려 하면 400이고, 대기 중인 말 목록은 비어 있다', { timeout: 15000 }, async () => {
  const id = await debate();
  for (const body of [{ op: 'take', item: 'no-such.txt' }, { op: 'move', item: 'no-such.txt' }, { op: 'take', item: '../state.json' }]) {
    const res = await act(id, 'queue', body);
    assert.equal(res.status, 400, JSON.stringify(body)); assert.match(res.json.error, koRe('err.alreadySent'));
  }
  assert.deepEqual((await act(id, 'queue', {})).json, { queue: [], held: false, when: 'gap' });
  assert.equal(existsSync(join(root, id, 'state.json')), true);
});

// ---------- 참가자 ----------
// [L1·EP] README: 토론 중에도 참여할 수 있다. who = CLI 이름 (같은 CLI면 glm-2로 들어온다)
test('초대하면 참가자가 늘고, 같은 AI를 또 초대하면 번호가 붙는다', { timeout: 15000 }, async () => {
  const id = await debate();
  assert.deepEqual((await act(id, 'join', { who: 'glm' })).json, { ok: true });
  assert.deepEqual((await act(id, 'join', { who: 'glm', model: 'glm-5' })).json, { ok: true });
  assert.deepEqual(state(id).members.map(m => [m.id, m.cli, m.model]), [['claude', 'claude', null], ['codex', 'codex', null], ['glm', 'glm', null], ['glm-2', 'glm', 'glm-5']]);
  assert.deepEqual(history(id).filter(e => e.event === 'join').map(e => e.who), ['glm', 'glm-2']); // 기존 참가자에게 알림으로 전달된다
  assert.deepEqual(pending(id), []);
});
// [L2·EP·invalid]
test('CLI 이름이 아닌 것은 초대할 수 없다', { timeout: 15000 }, async t => {
  await t.test('모르는 AI', async () => {
    const id = await debate(), before = state(id).members;
    const res = await act(id, 'join', { who: 'gpt-clone' });
    assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.unknownMemberNamed', { name: 'gpt-clone' }));
    assert.deepEqual(state(id).members, before); assert.deepEqual(controls(id), []);
  });
  await t.test('참가자 ID(claude-2)는 CLI 이름이 아니다', async () => { const id = await debate(); assert.equal((await act(id, 'join', { who: 'claude-2' })).status, 400); });
  await t.test('who 없음', async () => { const id = await debate(); assert.equal((await act(id, 'join', {})).status, 400); });
});
// [L1] 그룹 채팅 요구사항 B: 1:1 채팅에서 초대하면 분기한 새 그룹 채팅이 열리고 원래 채팅은 그대로다
test('1:1 작업 방에 초대하면 새 그룹 채팅이 열리고 원래 방은 바뀌지 않는다', { timeout: 15000 }, async () => {
  const id = await solo(), before = [state(id), history(id)];
  const res = await act(id, 'join', { who: 'codex' });
  assert.equal(res.status, 201); assert.notEqual(res.json.id, id);
  assert.deepEqual([state(res.json.id).mode, state(res.json.id).split.room, state(res.json.id).members.map(m => m.cli)], ['group', id, ['claude', 'codex']]);
  assert.deepEqual([state(id), history(id)], before); assert.deepEqual(controls(id), []);
});
// [L2·BV] README: 토론은 둘 이상이 남아 있어야 해서 둘일 때는 내보낼 수 없다
test('셋일 때는 내보낼 수 있고, 둘일 때는 내보낼 수 없다', { timeout: 15000 }, async () => {
  const id = await room({ seats: [{ cli: 'claude' }, { cli: 'codex' }, { cli: 'glm' }] });
  assert.equal((await act(id, 'leave', { who: 'glm' })).status, 200);
  assert.deepEqual(state(id).members.map(m => m.id), ['claude', 'codex']);
  const res = await act(id, 'leave', { who: 'codex' });
  assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.needTwo'));
  assert.deepEqual(state(id).members.map(m => m.id), ['claude', 'codex']);
});
// [L2·EP·invalid] 참가자가 아닌 이름으로는 내보내기·모델 바꾸기·역할 주기를 할 수 없다 (leave의 who는 참가자 ID)
test('참가자가 아닌 이름으로는 내보내기·모델 바꾸기·역할 주기를 거절한다', { timeout: 15000 }, async t => {
  for (const [action, body] of [['leave', { who: 'glm' }], ['leave', {}], ['model', { who: 'glm', model: 'glm-5' }], ['model', { model: 'opus' }], ['role', { who: 'claude-9', role: '비용을 따진다' }], ['role', {}]])
    await t.test(`${action} ${JSON.stringify(body)}`, async () => {
      const id = await room({ seats: [{ cli: 'claude' }, { cli: 'codex' }, { cli: 'claude' }] }), before = state(id);
      const res = await act(id, action, body);
      assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.notMember'));
      assert.deepEqual(state(id), before); assert.deepEqual(controls(id), []);
    });
});
// [L1·EP] README: 참가자의 모델을 바꿀 수 있다
test('참가자의 모델을 바꾸면 그 참가자만 바뀐다', { timeout: 15000 }, async () => {
  const id = await debate();
  assert.deepEqual((await act(id, 'model', { who: 'codex', model: 'gpt-5.1' })).json, { ok: true });
  assert.deepEqual(state(id).members.map(m => [m.id, m.model]), [['claude', null], ['codex', 'gpt-5.1']]);
});
// [L2·EP·invalid] 1:1 작업 방: 맡은 일(역할)도 결론 정리도 없다
test('1:1 작업 방에는 역할을 주거나 결론 정리를 시킬 수 없다', { timeout: 15000 }, async () => {
  const id = await solo(), before = state(id);
  const role = await act(id, 'role', { who: 'claude', role: '비용을 따진다' });
  assert.equal(role.status, 400); assert.match(role.json.error, koRe('err.dutyDebateOnly'));
  const sum = await act(id, 'summary', {});
  assert.equal(sum.status, 400); assert.match(sum.json.error, koRe('err.soloNoConclusion'));
  assert.deepEqual(state(id), before); assert.equal(existsSync(join(root, id, 'task.json')), false);
});

// ---------- 결론 정리 · 문서 ----------
// [L2·EP·invalid][L3·Neg] README: 토론이 끝나면 결론을 문서로 정리할 수 있다 → 결론이 없으면 정리할 것이 없다
test('결론이 없는 토론은 정리 요청을 거절하고 AI에게 일을 맡기지 않는다', { timeout: 15000 }, async () => {
  const id = await debate();
  const res = await act(id, 'summary', { writer: 'claude' });
  assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.noConclusion'));
  assert.equal(existsSync(join(root, id, 'task.json')), false); assert.deepEqual(pending(id), []);
});
// 방 기록에 "정리한 문서" 한 줄을 넣는다 (토론 프로세스가 문서를 쓰고 남기는 기록)
function addDoc(id, ts, file, text) {
  writeFileSync(file, text);
  appendFileSync(join(root, id, 'history.jsonl'), JSON.stringify({ ts, kind: 'doc', id: 'claude', cli: 'claude', title: '세션 저장소', name: file.split('/').pop(), path: file, cwd: join(home, 'shop-api') }) + '\n');
}
// [L1·EP][L3·Neg] 서버 주석: 정리한 문서 보기는 기록에 남은 문서만 (아무 경로나 읽지 않게)
test('정리한 문서는 방 기록에 남은 것만 보여 주고, 주소로 다른 파일을 고를 수 없다', { timeout: 15000 }, async t => {
  const id = await debate(), file = join(home, 'shop-api', 'docs', '2026-12-20-세션-저장소.md');
  addDoc(id, 1797700000000, file, '# 세션 저장소\n\n- [ ] redis로 옮긴다\n');
  writeFileSync(join(home, 'shop-api', '.env'), 'DB_PASSWORD=hunter2222');
  await t.test('기록에 있는 문서', async () => {
    const res = await doc(id, '?ts=1797700000000');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { name: '2026-12-20-세션-저장소.md', path: '~/shop-api/docs/2026-12-20-세션-저장소.md', text: '# 세션 저장소\n\n- [ ] redis로 옮긴다\n' });
  });
  for (const qs of ['?ts=1', '', '?ts=', `?ts=${encodeURIComponent('../../shop-api/.env')}`, `?ts=${encodeURIComponent(join(home, 'shop-api', '.env'))}`, '?path=' + encodeURIComponent(join(home, 'shop-api', '.env'))])
    await t.test(`기록에 없는 것: doc${qs}`, async () => { const res = await doc(id, qs); assert.equal(res.status, 404); assert.ok(!res.text.includes('hunter2222')); });
  await t.test('다른 파일을 덧붙여도 기록의 문서만 준다', async () => {
    const res = await doc(id, `?ts=1797700000000&path=${encodeURIComponent(join(home, 'shop-api', '.env'))}&name=.env`);
    assert.equal(res.status, 200); assert.ok(!res.text.includes('hunter2222')); assert.equal(res.json.name, '2026-12-20-세션-저장소.md');
  });
  await t.test('문서를 지웠으면 404', async () => {
    rmSync(file);
    const res = await doc(id, '?ts=1797700000000');
    assert.equal(res.status, 404); assert.match(res.json.error, koRe('err.fileGone'));
  });
});
// [L2·EP·invalid][L3·Neg] 이 문서로 작업: 문서가 없으면 작업 방을 만들지 않는다
test('없는 문서나 지워진 문서로는 작업 방을 만들지 않는다', { timeout: 15000 }, async t => {
  const id = await debate(), file = join(home, 'shop-api', 'docs', '지워질-문서.md');
  addDoc(id, 1797700000001, file, '# 곧 지워질 문서\n'); rmSync(file);
  for (const [name, body, status, why] of [['기록에 없는 문서', { ts: 42 }, 404, koRe('err.noDoc')], ['ts 없음', {}, 404, koRe('err.noDoc')], ['지워진 문서', { ts: 1797700000001 }, 400, koRe('err.fileGone')]]) await t.test(name, async () => {
    const before = rooms();
    const res = await act(id, 'work', body);
    assert.equal(res.status, status); assert.match(res.json.error, why);
    assert.deepEqual(rooms(), before);
  });
});

// ---------- 전환 · 머지 · 멈추기 · 삭제 ----------
// [L2·EP·invalid]
test('전환할 방식이 없거나 모르는 값이면 400이고 방은 그대로다', { timeout: 15000 }, async t => {
  for (const body of [{}, { to: 'broadcast' }, { to: '' }, { to: 'SOLO' }]) await t.test(JSON.stringify(body), async () => {
    const id = await debate(), before = state(id);
    const res = await act(id, 'switch', body);
    assert.equal(res.status, 400); assert.match(res.json.error, koRe('err.needSwitchMode'));
    assert.deepEqual(state(id), before); assert.deepEqual(pending(id), []);
  });
});
// [L3·Neg] README: 머지·버리기는 작업(워크트리)에 쓰는 것이다. 토론방에서는 아무 일도 하지 않고, 했다는 기록도 남기지 않는다
test('작업이 아닌 토론방에서 머지·버리기를 누르면 400이고 기록에 남지 않는다', { timeout: 15000 }, async t => {
  for (const action of ['merge', 'discard']) await t.test(action, async () => {
    const id = await debate(), before = history(id);
    const res = await act(id, action, {});
    assert.equal(res.status, 400); assert.equal(typeof res.json.error, 'string');
    assert.deepEqual(history(id), before); assert.equal(existsSync(join(root, id, 'state.json')), true);
  });
});
// [ST] 멈추기: 토론 프로세스가 없으면 할 일이 없고, 있으면 그 프로세스에 멈추라고 알린다 (lock에는 이 테스트가 띄운 더미만 쓴다)
test('멈추기는 도는 토론이 없으면 ok: false, 있으면 그 프로세스를 멈춘다', { timeout: 15000 }, async () => {
  const id = await debate();
  assert.deepEqual((await act(id, 'stop')).json, { ok: false });
  const child = spawn(process.execPath, ['-e', "console.log('ready');setInterval(()=>{},1000)"], { stdio: ['ignore', 'pipe', 'ignore'] });
  const gone = new Promise(r => child.once('exit', (code, sig) => r(sig)));
  try {
    await new Promise(r => child.stdout.once('data', r));
    writeFileSync(join(root, id, 'room.lock'), String(child.pid));
    const res = await act(id, 'stop');
    assert.equal(res.status, 200); assert.deepEqual(res.json, { ok: true });
    assert.equal(await gone, 'SIGINT');
  } finally { child.kill('SIGKILL'); await gone; rmSync(join(root, id, 'room.lock'), { force: true }); }
  assert.throws(() => process.kill(child.pid, 0)); // 이 테스트가 띄운 프로세스가 남지 않았다
});
// [Seq] README: [채널 삭제]로 지운 방은 .trash로 옮겨진다. 지운 방에는 더 이상 아무것도 할 수 없다
test('방을 지우면 휴지통으로 옮겨지고, 그 방에 대한 다음 요청은 모두 404다', { timeout: 15000 }, async () => {
  const id = await debate();
  assert.deepEqual((await act(id, 'delete')).json, { ok: true });
  assert.equal(existsSync(join(root, id)), false); assert.equal(existsSync(join(root, '.trash', id, 'state.json')), true);
  assert.equal(existsSync(join(root, '.index', id)), false);
  for (const action of ['delete', 'seen', 'message', 'join', 'summary', 'stop']) assert.equal((await act(id, action, { text: '지운 방에 보낸 말', who: 'glm' })).status, 404, action);
  assert.equal(existsSync(join(root, id)), false); // 요청 때문에 방 폴더가 다시 생기지 않는다
});

// ---------- 방 화면이 받는 내용 (SSE) ----------
// 첫 묶음을 받고 연결은 열어 둔다 → { frame, close }
const openEvents = id => new Promise((ok, no) => {
  const q = http.request({ host: '127.0.0.1', port, method: 'GET', path: `/api/rooms/${encodeURIComponent(id)}/events`, agent: false, headers: { host: `localhost:${port}` } }, res => {
    let b = '';
    res.on('data', d => { b += d; const end = b.indexOf('\n\n'); if (end >= 0 && b.startsWith('data: ')) ok({ status: res.statusCode, type: res.headers['content-type'], frame: JSON.parse(b.slice(6, end)), raw: b, close: () => q.destroy() }); });
    res.on('error', () => {});
  });
  q.on('error', e => no(e)); q.end();
});
// 긴 대화는 기록이 몇 MB다. 말마다 전부 다시 보내면 폰에서는 다음 것이 먼저 온다. 받은 것을 이으면 기록 파일과 같아야 한다
test('방 화면은 처음에 기록을 모두 압축해 받고, 그다음부터는 달라진 곳만 받는다', { timeout: 15000 }, async () => {
  const id = await room({ mode: 'solo', title: '긴 대화', seats: [{ cli: 'claude' }], cwd: '~/shop-api' }), file = join(root, id, 'history.jsonl'), say = (ts, text) => JSON.stringify({ ts, kind: 'user', text }) + '\n';
  writeFileSync(file, say(1, '하나') + say(2, '둘'));
  const c = new AbortController(), res = await fetch(`http://127.0.0.1:${port}/api/rooms/${encodeURIComponent(id)}/events?tail=1`, { signal: c.signal, headers: { host: `localhost:${port}` } }), got = [];
  const reading = (async () => { let b = ''; const dec = new TextDecoder(); try { for await (const x of res.body) { b += dec.decode(x, { stream: true }); for (let i; (i = b.indexOf('\n\n')) >= 0; b = b.slice(i + 2)) if (b.startsWith('data: ')) got.push(JSON.parse(b.slice(6, i))); } } catch {} })();
  const until = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(f(), JSON.stringify(got.map(g => [g.from, g.history.length]))); };
  try {
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    const all = () => got.reduce((h, g) => [...h.slice(0, g.from ?? 0), ...g.history], []).map(e => e.text).join(' '), sent = t => got.filter(g => g.history.some(e => e.text === t)).length;
    await until(() => got.length); assert.equal(got[0].from, undefined); assert.equal(all(), '하나 둘');
    appendFileSync(file, say(3, '셋')); await until(() => all() === '하나 둘 셋'); assert.equal(sent('하나'), 1); // 앞의 말은 다시 오지 않는다
    writeFileSync(file, say(1, '하나') + say(2, '고친 둘')); await until(() => all() === '하나 고친 둘'); assert.equal(sent('하나'), 1); // 앞을 고치면 거기서부터 다시 보낸다
  } finally { c.abort(); await reading; }
});
// 채팅을 바꿀 때마다 전체를 다시 받으면 폰에서 몇 초씩 걸린다. 앞쪽은 줄여 받고, 다시 열 때는 늘어난 것만 받는다. 채운 것은 원래 기록과 같아야 한다
test('방 화면: 앞쪽 말은 긴 값을 빼고 받아 나중에 채우고, 다시 열면 늘어난 것만 받는다', { timeout: 15000 }, async () => {
  const id = await room({ mode: 'solo', title: '더 긴 대화', seats: [{ cli: 'claude' }], cwd: '~/shop-api' }), file = join(root, id, 'history.jsonl');
  const rows = Array.from({ length: 200 }, (_, i) => ({ ts: i + 1, kind: 'ai', id: 'claude', text: `${i} ${'긴 답 '.repeat(100)}`, steps: [{ text: '한 일 '.repeat(100) }], usage: { input: i, output: 1 } })), put = () => writeFileSync(file, rows.map(r => JSON.stringify(r) + '\n').join(''));
  put();
  const get = async q => { const c = new AbortController(), res = await fetch(`http://127.0.0.1:${port}/api/rooms/${encodeURIComponent(id)}/events?tail=1&slim=1${q}`, { signal: c.signal, headers: { host: `localhost:${port}` } }); let b = ''; const dec = new TextDecoder(); try { for await (const x of res.body) { b += dec.decode(x, { stream: true }); if (b.includes('\n\n')) break; } } finally { c.abort(); } return JSON.parse(b.slice(6, b.indexOf('\n\n'))); };
  const a = await get(''); assert.equal(a.history.length, 200); assert.deepEqual(a.history.slice(120), rows.slice(120));
  assert.ok(a.history.slice(0, 120).every((e, i) => e.lite && !e.steps && e.text.length <= 40 && e.ts === i + 1)); assert.deepEqual(a.history.map(e => e.usage), rows.map(e => e.usage)); // 토큰 합계는 그대로다
  const part = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${encodeURIComponent(id)}/part?from=60&to=120`, { headers: { host: `localhost:${port}` } })).json(); assert.deepEqual(part.items, rows.slice(60, 120));
  const same = await get(`&have=${a.mark}`); assert.deepEqual([same.from, same.history], [200, []]);
  rows.push({ ts: 201, kind: 'user', text: '새 말' }); put(); const more = await get(`&have=${a.mark}`); assert.deepEqual([more.from, more.history], [200, rows.slice(200)]);
  rows[3].text = '고친 말'; put(); const all = await get(`&have=${more.mark}`); assert.deepEqual([all.from, all.history.length], [undefined, 201]); // 앞이 달라졌으면 처음부터
  assert.equal((await get('&have=엉뚱한-값')).history.length, 201);
});
// [L1·EP][L3·Neg] 화면에는 방 상태·기록·대기 중인 말이 간다. [Assumption] AI의 세션 ID는 문서에 없지만 화면에 내보내지 않는다
test('방 화면은 방 상태와 기록을 받고, 참가자의 세션 ID는 받지 않는다', { timeout: 15000 }, async () => {
  const id = await room({ title: '세션 저장소 고르기', seats: [{ cli: 'claude' }, { cli: 'codex' }], cwd: '~/shop-api' });
  const st = state(id); st.members[0].sessionId = 'sess-claude-3f2504e0'; st.members[1].sessionId = 'sess-codex-9a0c0305';
  writeFileSync(join(root, id, 'state.json'), JSON.stringify(st));
  appendFileSync(join(root, id, 'history.jsonl'), JSON.stringify({ ts: 1797700000002, kind: 'user', text: 'redis와 memcached 중에 고르자' }) + '\n');
  const ev = await openEvents(id);
  try {
    assert.equal(ev.status, 200); assert.match(ev.type, /^text\/event-stream/);
    const f = ev.frame;
    assert.equal(f.state.title, '세션 저장소 고르기'); assert.deepEqual(f.state.members.map(m => m.id), ['claude', 'codex']);
    assert.ok(f.history.some(e => e.kind === 'user' && e.text === 'redis와 memcached 중에 고르자'));
    assert.equal(f.running, false); assert.deepEqual(f.queue, []); assert.equal(f.pendingTask, false);
    assert.equal(f.cwd, '~/shop-api'); assert.equal(f.noCwd, false);
    assert.ok(!ev.raw.includes('sess-claude-3f2504e0') && !ev.raw.includes('sess-codex-9a0c0305'));
    assert.ok(f.state.members.every(m => !('sessionId' in m)));
  } finally { ev.close(); }
});
// [Seq] 방 화면을 열어 둔 채 그 방을 지워도 서버는 죽지 않는다 (화면을 띄워 둔 기기가 여럿일 수 있다)
test('방 화면을 열어 둔 채 방을 지워도 서버는 계속 답한다', { timeout: 15000 }, async () => {
  const id = await debate(), other = await debate();
  const ev = await openEvents(id);
  try {
    assert.equal(ev.frame.noCwd, true); // 작업 폴더 없이 만든 방
    assert.deepEqual((await act(id, 'delete')).json, { ok: true });
    await new Promise(r => setTimeout(r, 1200)); // 방 파일이 사라진 것을 서버가 알아챌 시간
    assert.equal((await get('/api/trash')).status, 200);
    assert.equal((await act(other, 'seen', { at: 1 })).status, 200);
    assert.equal(server.exitCode, null);
  } finally { ev.close(); }
});
