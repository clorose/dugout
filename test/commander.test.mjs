// 감독(Manager): 맡기는 말 알아듣기, 되돌리기 어려운 일은 묻기, 대화가 바뀌면 안 보내기.   node --test
// risky의 종류별 표는 test/commander-risky.test.mjs, 대화 읽기(readTalk)는 test/commander-readtalk.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-cmd-'));
Object.assign(process.env, { LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { risky, assign, settled, jobs, approve, dismiss } = await import('../lib/commander.mjs');
const { dispatch } = await import('../lib/dispatch.mjs');
const { editModels } = await import('../lib/models.mjs');
for (const id of ['claude:opus', 'claude:sonnet', 'claude:haiku']) editModels({ op: 'add', id }); // 등록한 모델만 감독으로 고를 수 있다
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const FILE = join(tmp, 'root', 'commander.json');

// [L1·EP][L3·Neg] README "커밋, 머지, 푸시, 삭제, 배포, 결제, 권한이 걸리면 보내지 않고 … (직접 시킨 일은 보낸다)"
for (const [name, args, want, msg] of [
  ['되돌리기 어려운 말이 없으면 걸리지 않는다', ['알아서 답장해줘', '다 했어. 어느 색이 좋아?', '파란색으로 해'], []],
  ['AI가 머지를 물었으면 답장이 "응"뿐이어도 걸린다', ['알아서 답장해줘', '다 했어.\nmain에 머지할까?', '응 그렇게 해'], ['머지'], '답장이 "응"뿐이어도 물은 것을 본다'],
  ['머지하라고 직접 시켰으면 통과한다', ['괜찮으면 머지하라고 답장해줘', '머지할까?', '응 머지해'], []],
  ['머지하지 말라고 했으면 걸린다', ['머지는 하지 말고 답장해줘', '머지할까?', '응'], ['머지']],
  ['커밋만 시켰는데 답장이 푸시를 보태면 푸시가 걸린다', ['커밋하라고 답장해줘', '커밋할까?', '커밋하고 푸시해'], ['푸시']],
]) test(`되돌리기 어려운 일은 사용자가 직접 시켰을 때만 통과한다: ${name}`, () => assert.deepEqual(risky(...args), want, msg));

const talk = (o = {}) => ({ turns: [{ role: 'user', text: '해 줘' }, { role: 'ai', text: '파란색과 초록색 중에 뭐로 할까?' }], answer: '파란색과 초록색 중에 뭐로 할까?', cwd: tmp, busy: null, mark: 'm', ...o });
const run = async (id, out, { reads = [talk()], ask = '알아서 답장해줘', by = 'opus', ai, send } = {}) => {
  const sent = [], asked = []; let n = 0, readCalls = 0;
  const j = assign({ project: 'app', target: { kind: 'session', id, title: '색' }, ask, by }, {
    ai: async (...a) => { asked.push(a); if (ai) return ai(...a); return typeof out === 'string' || out.usage ? out : JSON.stringify(out); },
    read: async () => { readCalls++; const r = reads[Math.min(n++, reads.length - 1)]; if (r instanceof Error) throw r; return r; },
    send: async (t, x) => { if (send) return send(t, x); sent.push(x); } });
  await settled(j.id); return { sent, asked, readCalls, job: jobs().find(x => x.id === j.id) };
};

test('읽고, 대신 답하고, 보고한다', async () => {
  // [L1·EP]
  const { sent, asked, job } = await run('a', { hold: false, reply: '파란색으로 해', report: '색을 물어서 파란색으로 하라고 했어.' });
  assert.deepEqual(sent, [`${ko('cmd.signWrite', { by: 'Opus' })}\n파란색으로 해`]);
  assert.equal(asked[0][0], 'claude:opus'); assert.match(asked[0][1], /<사용자의 말>\n알아서 답장해줘/); assert.equal(asked[0][2], tmp);
  assert.deepEqual([job.status, job.report, job.mark], ['sent', '색을 물어서 파란색으로 하라고 했어.', undefined]); assert.equal(typeof job.took, 'number');
});

test('감독이 쓴 토큰을 보고에 남긴다', async () => {
  // [L1·EP]
  const u = { model: 'claude-sonnet-5-5', input: 8000, cached: 0, output: 300 };
  assert.deepEqual((await run('u', { text: JSON.stringify({ how: 'asis', report: 'r' }), usage: u }, { ask: '커밋해' })).job.usage, u, '쓴 토큰을 남긴다');
});

test('보고 목록(commander.json)은 나만 읽고 쓰게 저장된다', async () => {
  // [L1·EP] ARCHITECTURE "<ROOT>/commander.json, 권한 0600"
  await run('perm', { hold: false, reply: '파란색으로 해', report: 'r' });
  assert.equal(statSync(FILE).mode & 0o777, 0o600);
});

test('답할 것이 없으면 보내지 않고, 같은 대화의 보고는 하나만 남는다', async () => {
  // [L2·EP][Inv]
  await run('same', { hold: false, reply: '파란색으로 해', report: '색을 물어서 파란색으로 하라고 했어.' });
  assert.equal((await run('same', { hold: false, reply: '', report: '물은 게 없어.' })).sent.length, 0);
  assert.equal(jobs().filter(j => j.target.id === 'same').length, 1, '같은 대화의 보고는 하나만 남는다');
});

test('사용자의 말은 그대로 보내거나 정리해서 보낸다', async () => {
  // 그대로: AI가 옮겨 적은 글이 아니라 사용자가 쓴 글이 나간다. 일하는 중이어도 대기열로 간다
  const a = await run('s1', { how: 'asis', reply: '커밋하고 푸시해', report: 'r' }, { ask: '커밋해', reads: [talk({ busy: '일하는 중' })] });
  assert.deepEqual(a.sent, ['커밋해']); assert.deepEqual([a.job.status, a.job.how], ['sent', 'asis']);
  const p = await run('s2', { how: 'polish', hold: false, reply: '나는 초록색 쪽이야.', report: 'r' }, { ask: '음 초록이 나은듯 근데 잘 모르겠', by: 'sonnet' });
  assert.deepEqual(p.sent, [`${ko('cmd.signPolish', { by: 'Sonnet' })}\n나는 초록색 쪽이야.`]);
  const x = await run('s3', { how: 'polish', hold: false, reply: '초록색으로 하고 배포해', report: 'r' }, { ask: '초록이 나은듯' });
  assert.deepEqual([x.sent, x.job.status, x.job.risk], [[], 'held', ['배포']], '사용자가 말하지 않은 일을 보태면 보내지 않는다');
  assert.equal((await run('s4', { how: '?', hold: true, reply: '응', report: 'r' })).job.status, 'held', '모르는 how는 지은 답으로 본다');
});

// ---------- 보내지 않는 때 (원인마다 따로) ----------
const ok = { hold: false, reply: '응', report: 'r' };
const st = async (...a) => { const r = await run(...a); assert.deepEqual(r.sent, []); return r.job; };

test('보내지 않는 때: 감독이 보류(hold)라고 하면', async () => {
  // [L3·Neg]
  assert.equal((await st('h1', { ...ok, hold: true })).status, 'held');
});
test('보내지 않는 때: 답에 hold가 빠져 있으면', async () => {
  // [L3·Neg]
  assert.equal((await st('h0', { reply: '응', report: 'r' })).status, 'held', 'hold가 빠진 답은 보내지 않는다');
});
test('보내지 않는 때: hold가 false가 아닌 다른 값이면', async t => {
  // [L2·EP·invalid] 보내도 된다는 뜻은 불리언 false 하나뿐이다
  for (const hold of ['false', 0, null, 'no']) await t.test(`hold: ${JSON.stringify(hold)}`, async () => assert.equal((await st(`h0-${hold}`, { ...ok, hold })).status, 'held'));
});
test('보내지 않는 때: AI가 푸시를 물었으면 감독이 괜찮다고 해도', async () => {
  // [L3·Neg] ARCHITECTURE "AI의 hold만 믿지 않고 AI의 마지막 답과 답장 글에서도 찾는다"
  assert.deepEqual((await st('h2', ok, { reads: [talk({ answer: '다 했어. 푸시할까?' })] })).risk, ['푸시']);
});
test('보내지 않는 때: 감독이 지은 답장에 시키지 않은 삭제가 들어 있으면', async () => {
  // [L3·Neg] 답은 무해하고 답장에만 걸리는 경우
  const j = await st('h2r', { hold: false, reply: '초록색으로 하고 옛 브랜치는 삭제해', report: 'r' });
  assert.deepEqual([j.status, j.risk], ['held', ['삭제']]);
  assert.equal(j.reply, '초록색으로 하고 옛 브랜치는 삭제해', '추천 답장으로만 남는다');
});
test('보내지 않는 때: 읽는 사이에 대화가 바뀌었으면', async () => {
  // [L3·Neg]
  assert.match((await st('h3', ok, { reads: [talk(), talk({ mark: 'x' })] })).report, koRe('cmd.notSentChanged'));
});
test('보내지 않는 때: 읽는 사이에 그 AI가 일하기 시작했으면', async () => {
  // [L3·Neg]
  assert.equal((await st('h4', ok, { reads: [talk(), talk({ busy: '일하는 중' })] })).status, 'held');
});
test('보내지 않는 때: 그 AI가 허락을 기다리는 중이면', async () => {
  // [L3·Neg]
  assert.match((await st('h5', ok, { reads: [talk({ busy: '허락을 기다리는 중' })] })).report, koRe('cmd.notSentBusy', { state: ko('cmd.busyWaiting') }));
});
test('보내지 않는 때: 감독의 답이 JSON이 아니면 실패로 남는다', async () => {
  // [L2·EP·invalid]
  assert.equal((await st('h6', '모르겠어')).status, 'failed');
});
test('맡길 수 없는 때: 읽을 대화가 없으면 거절한다', () => {
  // [L2·EP·invalid]
  assert.throws(() => assign({ project: 'a', target: { kind: 'new' }, ask: 'x', by: 'opus' }), koRe('err.noTalkToAssign'));
  assert.throws(() => assign({ project: 'a', target: null, ask: 'x', by: 'opus' }), koRe('err.noTalkToAssign'));
  assert.throws(() => assign({ project: 'a', target: { kind: 'debate', id: 'd1' }, ask: 'x', by: 'opus' }), koRe('err.noTalkToAssign'));
});
test('맡길 수 없는 때: 모르는 감독이면 거절한다', () => {
  // [L2·EP·invalid]
  assert.throws(() => assign({ project: 'a', target: { kind: 'session', id: 'z' }, ask: 'x', by: '--x' }), koRe('err.unknownManager'));
  assert.ok(!jobs().some(j => j.target.id === 'z'), '맡은 일로 남지 않는다');
});

test('보내지 않는 때: 감독이 정리한 글(polish)이 비어 있으면 실패로 남는다', async () => {
  // [L2·EP·invalid]
  const j = await st('pe', { how: 'polish', hold: false, reply: '  ', report: 'r' }, { ask: '음 초록이 나은듯' });
  assert.deepEqual([j.status, j.report], ['failed', ko('cmd.emptyPolish')]);
});
test('보내지 않는 때: 대화를 읽지 못하면 감독 AI를 부르지 않고 실패로 남는다', async () => {
  // [L2·EP·invalid]
  const r = await run('re', ok, { reads: [new Error(ko('err.talkGone'))] });
  assert.deepEqual([r.sent, r.asked.length], [[], 0]);
  assert.deepEqual([r.job.status, r.job.report], ['failed', ko('err.talkGone')]);
});
test('보내지 않는 때: 감독 AI 호출이 실패하면 실패로 남는다', async () => {
  // [L2·EP·invalid]
  const j = await st('ae', ok, { ai: async () => { throw new Error('시간 초과'); } });
  assert.deepEqual([j.status, j.report], ['failed', '시간 초과']);
});
test('보내다 실패하면 보냈다고 적지 않는다', async () => {
  // [L2·EP·invalid]
  const r = await run('se', ok, { send: async () => { throw new Error('세션이 닫혔습니다.'); } });
  assert.deepEqual([r.job.status, r.job.report], ['failed', '세션이 닫혔습니다.']);
});

test('사용자가 직접 시킨 되돌리기 어려운 일은 감독이 지은 답장이어도 보낸다', async () => {
  // [L1·EP] README "(직접 시킨 일은 보낸다)"
  const r = await run('direct', { how: 'write', hold: false, reply: '응 머지해', report: '머지해도 된다고 했어.' }, { ask: '괜찮으면 머지하라고 답장해줘', reads: [talk({ answer: '테스트 통과했어. 머지할까?' })] });
  assert.deepEqual(r.sent, [`${ko('cmd.signWrite', { by: 'Opus' })}\n응 머지해`]);
  assert.equal(r.job.status, 'sent');
});
test('머지만 시켰는데 감독이 푸시까지 보태면 보내지 않는다', async () => {
  // [Prio] 직접 시킨 종류만 통과한다
  const r = await run('direct2', { how: 'write', hold: false, reply: '응 머지하고 푸시해', report: 'r' }, { ask: '괜찮으면 머지하라고 답장해줘', reads: [talk({ answer: '테스트 통과했어. 머지할까?' })] });
  assert.deepEqual([r.sent, r.job.status, r.job.risk], [[], 'held', ['푸시']]);
});
test('사용자의 생각을 정리한 글(polish)은 그 AI가 일하는 중이어도 보낸다(대기열로 간다)', async () => {
  // [Assumption] 구현 머리말 "사용자의 말(asis, polish)은 대기열로 보낸다". 다시 읽지 않는다
  const r = await run('pb', { how: 'polish', hold: false, reply: '나는 초록색 쪽이야.', report: 'r' }, { ask: '초록이 나은듯', reads: [talk({ busy: '일하는 중' })] });
  assert.deepEqual([r.sent.length, r.job.status, r.readCalls], [1, 'sent', 1]);
});

test('감독이 보고 있는 대화는 또 맡길 수 없고 보고를 버릴 수도 없다', async () => {
  // [ST] working 동안의 금지 전이
  let release; const gate = new Promise(r => { release = r; });
  const target = { kind: 'session', id: 'dup', title: '색' }, sent = [];
  const deps = { ai: async () => { await gate; return JSON.stringify({ hold: true, reply: '응', report: 'r' }); }, read: async () => talk(), send: async (t, x) => { sent.push(x); } };
  const j = assign({ project: 'app', target, ask: '알아서 답장해줘', by: 'opus' }, deps), done = settled(j.id);
  assert.equal(jobs().find(x => x.id === j.id).status, 'working');
  assert.throws(() => assign({ project: 'app', target, ask: '다시', by: 'haiku' }, deps), koRe('err.managerBusy'));
  assert.throws(() => dismiss(j.id), koRe('err.managerStillReading'));
  assert.equal(jobs().filter(x => x.target.id === 'dup').length, 1);
  release(); await done;
  assert.equal(jobs().find(x => x.id === j.id).status, 'held');
  assert.deepEqual(dismiss(j.id), { ok: true });
  assert.deepEqual(sent, []);
});

// ---------- 보류한 답장 승인 ----------
const held = async id => (await run(id, { hold: true, reply: '머지해', report: 'r' })).job;
const sender = () => { const sent = []; return { sent, o: { read: async () => talk(), send: async (t, x) => { sent.push(x); } } }; };

test('보류한 답장은 그사이에 대화가 바뀌었으면 보내지 않는다', async () => {
  // [L3·Neg]
  const job = await held('p-changed'), { sent, o } = sender();
  await assert.rejects(approve(job.id, { ...o, read: async () => talk({ mark: 'y' }) }), koRe('err.talkChanged'));
  assert.deepEqual(sent, []);
  assert.equal(jobs().find(j => j.id === job.id).status, 'held');
});
test('보류한 답장은 그 AI가 다시 일하는 중이면 보내지 않는다', async () => {
  // [L3·Neg] 실패 원인이 "바뀜"과 달라 따로 본다
  const job = await held('p-busy'), { sent, o } = sender();
  await assert.rejects(approve(job.id, { ...o, read: async () => talk({ busy: '일하는 중' }) }), koRe('err.talkChanged'));
  assert.deepEqual(sent, []);
  assert.equal(jobs().find(j => j.id === job.id).status, 'held');
});
test('보류한 답장은 사용자가 보내고, 한 번만 나간다', async () => {
  // [L1·EP][Inv] 두 번 누르거나 폰과 PC에서 같이 눌러도 한 번
  const job = await held('p'), { sent, o } = sender();
  const both = await Promise.allSettled([approve(job.id, o), approve(job.id, o)]);
  assert.equal(sent.length, 1); assert.deepEqual(sent, ['머지해']); assert.equal(both.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(jobs().find(j => j.id === job.id).status, 'sent');
  await assert.rejects(approve(job.id, o), koRe('err.noHeldReply'));
  assert.equal(sent.length, 1);
});
test('없는 보고는 승인할 수 없다', async () => {
  // [L2·EP·invalid]
  const { sent, o } = sender();
  await assert.rejects(approve('no-such-job', o), koRe('err.noHeldReply'));
  assert.deepEqual(sent, []);
});
test('승인한 답장을 보내다 실패하면 보류로 돌아오고, 다시 승인하면 한 번 나간다', async () => {
  // [ST] held → (승인, 실패) → held → (승인) → sent
  const job = await held('p-fail'), { sent, o } = sender();
  await assert.rejects(approve(job.id, { ...o, send: async () => { throw new Error('세션이 닫혔습니다.'); } }), /세션이 닫혔습니다/);
  assert.equal(jobs().find(j => j.id === job.id).status, 'held');
  await approve(job.id, o);
  assert.deepEqual(sent, ['머지해']);
  assert.equal(jobs().find(j => j.id === job.id).status, 'sent');
});
test('보고를 버리면 목록에서 사라진다', async () => {
  // [L1·EP]
  const job = await held('p-dismiss');
  dismiss(job.id); assert.ok(!jobs().some(j => j.id === job.id));
  assert.deepEqual(dismiss('no-such-job'), { ok: true }, '없는 보고를 버려도 오류가 아니다');
});
test('서버가 다시 켜져서 끊긴 일은 일하는 중으로 남지 않는다', () => {
  // [ST] working인데 이 서버가 하고 있지 않은 일
  let list = []; try { list = JSON.parse(readFileSync(FILE)); } catch {}
  writeFileSync(FILE, JSON.stringify([...list, { id: 'dead', target: { id: 'q' }, status: 'working', at: Date.now() }]));
  const dead = jobs().find(j => j.id === 'dead');
  assert.equal(dead.status, 'failed');
  assert.match(dead.report, koRe('cmd.stoppedByRestart'));
  dismiss('dead');
});

test('보고는 3일 동안 남고, 일하는 중인 것은 오래돼도 지우지 않는다', t => {
  // [L2·BV] ARCHITECTURE "보고를 남긴다(commander.json, 권한 0600, 3일)". 시각은 고정한다
  const NOW = Date.UTC(2026, 11, 20, 9), DAYS3 = 3 * 24 * 60 * 60 * 1000;
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const job = (id, status, at) => ({ id, target: { kind: 'session', id: `t-${id}` }, status, at });
  writeFileSync(FILE, JSON.stringify([job('just-inside', 'sent', NOW - DAYS3 + 1), job('just-outside', 'sent', NOW - DAYS3), job('old-held', 'held', NOW - DAYS3 - 1), job('old-working', 'working', NOW - 10 * DAYS3), job('fresh', 'failed', NOW)]));
  dismiss('no-such-job'); // 목록을 한 번 저장하게 한다
  assert.deepEqual(JSON.parse(readFileSync(FILE)).map(j => j.id), ['just-inside', 'old-working', 'fresh']);
  writeFileSync(FILE, '[]');
});

test('맡긴 것은 감독에게, 나머지는 그대로 간다', async () => {
  const got = [], sent = [], t = id => ({ kind: 'session', id, title: id });
  const { results } = await dispatch([{ path: tmp, text: '답장해줘', by: 'haiku', target: t('a1') }, { path: tmp, text: '커밋해', by: null, target: t('a2') }], { sendSession: async (id, x) => { sent.push([id, x]); }, commander: j => { got.push(j); return j; } });
  assert.deepEqual(results.map(r => r.ok), [true, true]); assert.deepEqual(sent, [['a2', '커밋해']]); assert.deepEqual([got[0].by, got[0].target.id, got[0].ask], ['haiku', 'a1', '답장해줘']);
});
