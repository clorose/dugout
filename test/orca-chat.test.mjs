// 열린 Orca 채팅의 모델·노력 수준, 중단, AI가 물은 것과 띄운 HTML. 가짜 Orca 소켓으로 확인한다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync('/tmp/dgl-oc-'); // 소켓 경로는 짧아야 한다
const dir = join(tmp, 'orca'); mkdirSync(dir, { mode: 0o700 });
const FILE = join(dir, 'orca-runtime.json'), SOCK = join(dir, 'o.sock'), TOKEN = 'fake-token-for-test';
process.env.DUGOUT_ORCA_RUNTIME = FILE; process.env.LYCAO_ROOT = join(tmp, 'root');
const write = (o = {}) => writeFileSync(FILE, JSON.stringify({ authToken: TOKEN, transports: [{ kind: 'websocket', endpoint: 'ws://x' }, { kind: 'unix', endpoint: SOCK }], ...o }), { mode: 0o600 });
const eff = (...l) => l.map(value => ({ value, label: value }));
const MODELS = [
  { id: 'claude-opus-5-6', resolvedModel: 'claude-opus-5-6', label: 'Opus 5.6', efforts: eff('low', 'high', 'persistent') },
  { id: 'claude-haiku-4-5', resolvedModel: 'claude-haiku-4-5', label: 'Haiku 4.5', efforts: [] },
  { id: 'opus', resolvedModel: 'claude-opus-5-6', label: 'Opus', efforts: eff('low', 'high') },
];
let got, cur, refuse, known, pages;
const reset = () => { got = []; cur = { model: 'opus', effort: 'high', permissionMode: 'ask' }; refuse = null; known = true; write(); setOrcaLink(true); };
const srv = createServer(s => {
  let buf = ''; s.on('error', () => {});
  s.on('data', d => {
    buf += d; const i = buf.indexOf('\n'); if (i < 0) return;
    const q = JSON.parse(buf.slice(0, i)); got.push(q);
    const say = o => s.write(`${JSON.stringify({ _keepalive: true })}\n${JSON.stringify({ id: q.id, ...o })}\n`);
    if (q.authToken !== TOKEN) return say({ ok: false, error: { message: 'forbidden' } });
    if (q.params.sessionId === 'gone') return say({ ok: false, error: { message: 'no session' } });
    if (q.method === 'agentSession.options') return say({ ok: true, result: known ? { models: MODELS, current: cur } : { models: [{ id: cur.model, label: cur.model, efforts: [] }], modelsKnown: false, current: cur } });
    if (q.method === 'agentSession.modelCatalog') return say({ ok: true, result: { origin: 'probe', models: MODELS } });
    if (q.method === 'agentSession.currentRequests') { const v = pages.version; return say({ ok: true, result: q.params.version !== v ? { marker: { version: v }, json: '', nextCursor: 0, restart: true } : { marker: { version: v }, json: pages.parts[q.params.cursor ?? 0], nextCursor: (q.params.cursor ?? 0) + 1 < pages.parts.length ? (q.params.cursor ?? 0) + 1 : null } }); }
    if (q.method === 'agentSession.readVisual') return say({ ok: true, result: q.params.file === 'a-1.html' ? { ok: true, html: '<p>표</p>', path: '/s/1/a-1.html' } : { ok: false, error: 'not_found' } });
    if (refuse) return say({ ok: true, result: { ok: false, refusal: { message: refuse } } });
    if (q.method === 'agentSession.cancel') return say({ ok: true, result: { ok: true, value: { cancelled: q.params.envelope.sessionId === 'busy' } } });
    cur = { ...cur, [q.params.key]: q.params.value }; say({ ok: true, result: { ok: true } });
  });
});
test.before(() => new Promise(r => srv.listen(SOCK, r)));
test.after(() => { srv.close(); rmSync(tmp, { recursive: true, force: true }); });
test.beforeEach(reset);
const { chatOptions, setChatOptions, stopChat, stopChatTask, setOrcaLink, orcaLinkOn, chatAsks, chatVisual } = await import('../lib/orca-chat.mjs');
const sets = () => got.filter(q => q.method === 'agentSession.setOption').map(q => [q.params.key, q.params.value]);

test('읽기: 별칭은 가리키는 모델 하나로 합치고, 모르는 노력 수준은 빼고, 권한은 lycao 이름으로 준다', async () => {
  assert.deepEqual(await chatOptions('c1', 'claude'), {
    model: 'claude-opus-5-6', effort: 'high', perm: 'ask',
    models: [{ id: 'claude-opus-5-6', name: 'Opus 5.6', efforts: ['low', 'high'] }, { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [] }],
  });
});

test('막 연 채팅이라 목록을 모르면 Orca가 그 AI에 대해 아는 목록을 받는다', async () => {
  known = false; cur.model = 'claude-haiku-4-5';
  assert.deepEqual((await chatOptions('c1', 'agy')).models.map(m => m.id), ['claude-opus-5-6', 'claude-haiku-4-5']);
  assert.deepEqual(got.at(-1).params, { agent: 'antigravity', sessionId: 'c1' });
});

test('바꾸기: 준 것만 요청하고 채팅에 글을 보내지 않는다. 요청의 지문은 Orca가 셈하는 것과 같다', async () => {
  const r = await setChatOptions('c1', 'claude', { model: 'claude-haiku-4-5', perm: 'full' });
  assert.deepEqual(sets(), [['model', 'claude-haiku-4-5']]); // 권한은 Orca가 자기 앱에서만 받아서 요청하지 않는다
  assert.deepEqual([r.model, r.perm], ['claude-haiku-4-5', 'ask']);
  assert.deepEqual([...new Set(got.map(q => q.method))], ['agentSession.options', 'agentSession.setOption']);
  const { envelope: e } = got.find(q => q.params.key === 'model').params;
  assert.match(e.clientOperationId, /^\d{13}-[0-9a-f]{32}$/);
  assert.equal(e.payloadFingerprint, createHash('sha256').update('{"fields":{"key":"model","value":"claude-haiku-4-5"},"method":"agentSession.setOption","sessionId":"c1"}').digest('hex'));
});

test('목록에 없는 모델·노력 수준은 하나도 요청하지 않는다', async () => {
  for (const [agent, o] of [['claude', { model: 'gpt-x' }], ['claude', { effort: 'persistent' }], ['claude', { model: 'claude-haiku-4-5', effort: 'persistent' }]]) await assert.rejects(setChatOptions('c1', agent, o));
  assert.deepEqual(sets(), []);
});

test('물은 것: 나뉘어 온 목록을 이어 붙이고, 기다리는 것만 준다', async () => {
  const opt = (label, description) => ({ id: label, label, description }), wait = { state: 'pending' };
  const all = JSON.stringify([
    { itemId: 'q', body: { kind: 'question', question: '둘 다', options: [], questions: [{ question: '점심?', multiSelect: false, options: [opt('밥', '한식')] }, { question: '토핑?', multiSelect: true, options: [opt('치즈')] }], resolution: wait } },
    { itemId: 'p', body: { kind: 'approval', title: 'Allow Bash?', detail: 'rm a', options: [], resolution: wait } },
    { itemId: 'old', body: { kind: 'question', question: '끝난 것', options: [], resolution: { state: 'resolved' } } },
  ]);
  pages = { version: 'v2', parts: [all.slice(0, 40), all.slice(40, 90), all.slice(90)] };
  assert.deepEqual(await chatAsks('c1'), [
    { id: 'q', kind: 'question', text: '', what: '', qs: [{ q: '점심?', multi: false, opts: [{ t: '밥', d: '한식' }] }, { q: '토핑?', multi: true, opts: [{ t: '치즈', d: '' }] }] },
    { id: 'p', kind: 'approval', text: 'Allow Bash?', what: 'rm a', qs: [] },
  ]);
  setOrcaLink(false); got = []; assert.deepEqual(await chatAsks('c1'), []); assert.deepEqual(got, []); // 꺼 두면 묻지도 않는다
});

test('띄운 HTML: 파일 이름만 받고, 경로나 없는 파일은 null', async () => {
  assert.deepEqual(await chatVisual('c1', 'a-1.html'), { html: '<p>표</p>', dir: '/s/1' });
  got = []; for (const f of ['../a.html', 'a/b.html', 'a.txt', '.html']) assert.equal(await chatVisual('c1', f), null);
  assert.deepEqual(got, []);
  assert.equal(await chatVisual('c1', 'none.html'), null);
});

test('Orca가 거절하면 그 까닭을 준다', async () => { refuse = '지금은 안 됩니다'; await assert.rejects(setChatOptions('c1', 'claude', { effort: 'low' }), /지금은 안 됩니다/); });

test('닿지 않으면 읽기는 null, 바꾸기는 오류다. 오류 글에 토큰이 없다', async () => {
  const fails = async () => { assert.equal(await chatOptions('c1', 'claude'), null); await assert.rejects(setChatOptions('c1', 'claude', { effort: 'low' }), e => !e.message.includes(TOKEN)); assert.deepEqual(sets(), []); };
  assert.equal(await chatOptions('gone', 'claude'), null);
  assert.equal(await chatOptions('../x', 'claude'), null);
  write({ authToken: 'old-token' }); await fails();
  write({ transports: [] }); await fails();
  rmSync(FILE); await fails();
});

test('남이 쓸 수 있는 폴더의 소켓에는 토큰을 보내지 않는다', async () => {
  chmodSync(dir, 0o777);
  try { assert.equal(await chatOptions('c1', 'claude'), null); assert.deepEqual(got, []); } finally { chmodSync(dir, 0o700); }
});

test('DUGOUT_ORCA만 바꾼 곳(시험, 임시 서버)에서는 진짜 Orca에 붙지 않는다', async () => {
  delete process.env.DUGOUT_ORCA_RUNTIME; process.env.DUGOUT_ORCA = '/nonexistent';
  try { assert.equal(await chatOptions('c1', 'claude'), null); assert.deepEqual(got, []); } finally { process.env.DUGOUT_ORCA_RUNTIME = FILE; delete process.env.DUGOUT_ORCA; }
});

test('멈추기: 그 채팅에만 요청하고, 일하는 중이 아니었으면 false다', async () => {
  assert.deepEqual(await stopChat('busy'), { stopped: true });
  assert.deepEqual([got.length, got[0].method, Object.keys(got[0].params)], [1, 'agentSession.cancel', ['envelope']]);
  assert.equal(got[0].params.envelope.payloadFingerprint, createHash('sha256').update('{"fields":{},"method":"agentSession.cancel","sessionId":"busy"}').digest('hex'));
  assert.deepEqual(await stopChat('c1'), { stopped: false });
  refuse = '지금은 안 됩니다'; await assert.rejects(stopChat('busy'), /지금은 안 됩니다/);
  got = []; await assert.rejects(stopChat('../x')); assert.deepEqual(got, []);
});

test('허락하기 전에는, 설정을 못 읽을 때도, Orca에 아무것도 보내지 않는다', async () => {
  const link = join(tmp, 'root', 'orca-chat.json');
  assert.equal(statSync(link).mode & 0o777, 0o600);
  const off = async () => {
    assert.equal(orcaLinkOn(), false); assert.equal(await chatOptions('c1', 'claude'), null);
    await assert.rejects(setChatOptions('c1', 'claude', { effort: 'low' }), koRe('err.orcaLinkOff')); await assert.rejects(stopChat('busy'), koRe('err.orcaLinkOff'));
    assert.deepEqual(got, []);
  };
  rmSync(link); await off();
  for (const x of ['', '{', '{"on":"yes"}', 'null']) { writeFileSync(link, x); await off(); }
  for (const x of [false, 'true', 1, undefined]) { setOrcaLink(x); await off(); }
});

test('백그라운드 명령 멈추기: 그 하나만 가리킨다. ID가 없으면 모두 멈추라는 뜻이 되므로 요청하지 않는다', async () => {
  assert.deepEqual(await stopChatTask('busy', 'b1'), { stopped: true });
  const { envelope, ...fields } = got[0].params; assert.deepEqual([got.length, got[0].method, fields], [1, 'agentSession.cancel', { turnId: 'background-tasks', scope: 'background-tasks', taskId: 'b1' }]);
  assert.equal(envelope.payloadFingerprint, createHash('sha256').update('{"fields":{"scope":"background-tasks","taskId":"b1","turnId":"background-tasks"},"method":"agentSession.cancel","sessionId":"busy"}').digest('hex'));
  got = []; for (const t of [undefined, null, '', '../x']) await assert.rejects(stopChatTask('busy', t)); assert.deepEqual(got, []);
});
