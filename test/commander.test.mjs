// 감독(Manager): 맡기는 말 알아듣기, 되돌리기 어려운 일은 묻기, 대화가 바뀌면 안 보내기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-cmd-'));
Object.assign(process.env, { DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { risky, assign, settled, jobs, approve, dismiss } = await import('../lib/commander.mjs');
const { dispatch } = await import('../lib/dispatch.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('되돌리기 어려운 일은 사용자가 직접 시켰을 때만 통과한다', () => {
  assert.deepEqual(risky('알아서 답장해줘', '다 했어. 어느 색이 좋아?', '파란색으로 해'), []);
  assert.deepEqual(risky('알아서 답장해줘', '다 했어.\nmain에 머지할까?', '응 그렇게 해'), ['머지'], '답장이 "응"뿐이어도 물은 것을 본다');
  assert.deepEqual(risky('괜찮으면 머지하라고 답장해줘', '머지할까?', '응 머지해'), []);
  assert.deepEqual(risky('머지는 하지 말고 답장해줘', '머지할까?', '응'), ['머지']);
  assert.deepEqual(risky('커밋하라고 답장해줘', '커밋할까?', '커밋하고 푸시해'), ['푸시']);
});

const talk = (o = {}) => ({ turns: [{ role: 'user', text: '해 줘' }, { role: 'ai', text: '파란색과 초록색 중에 뭐로 할까?' }], answer: '파란색과 초록색 중에 뭐로 할까?', cwd: tmp, busy: null, mark: 'm', ...o });
const run = async (id, out, { reads = [talk()], ask = '알아서 답장해줘', by = 'opus' } = {}) => {
  const sent = [], asked = []; let n = 0;
  const j = assign({ project: 'app', target: { kind: 'session', id, title: '색' }, ask, by }, { ai: async (...a) => { asked.push(a); return typeof out === 'string' || out.usage ? out : JSON.stringify(out); }, read: async () => reads[Math.min(n++, reads.length - 1)], send: async (t, x) => { sent.push(x); } });
  await settled(j.id); return { sent, asked, job: jobs().find(x => x.id === j.id) };
};

test('읽고, 대신 답하고, 보고한다', async () => {
  const { sent, asked, job } = await run('a', { hold: false, reply: '파란색으로 해', report: '색을 물어서 파란색으로 하라고 했어.' });
  assert.deepEqual(sent, ['[사용자가 맡긴 감독(Opus)의 답]\n파란색으로 해']);
  assert.equal(asked[0][0], 'opus'); assert.match(asked[0][1], /<사용자의 말>\n알아서 답장해줘/); assert.equal(asked[0][2], tmp);
  assert.deepEqual([job.status, job.report, job.mark], ['sent', '색을 물어서 파란색으로 하라고 했어.', undefined]); assert.equal(typeof job.took, 'number');
  const u = { model: 'claude-sonnet-5-5', input: 8000, cached: 0, output: 300 };
  assert.deepEqual((await run('u', { text: JSON.stringify({ how: 'asis', report: 'r' }), usage: u }, { ask: '커밋해' })).job.usage, u, '쓴 토큰을 남긴다');
  assert.equal(statSync(join(tmp, 'root', 'commander.json')).mode & 0o777, 0o600);
  assert.equal((await run('a', { hold: false, reply: '', report: '물은 게 없어.' })).sent.length, 0);
  assert.equal(jobs().filter(j => j.target.id === 'a').length, 1, '같은 대화의 보고는 하나만 남는다');
});

test('사용자의 말은 그대로 보내거나 정리해서 보낸다', async () => {
  // 그대로: AI가 옮겨 적은 글이 아니라 사용자가 쓴 글이 나간다. 일하는 중이어도 대기열로 간다
  const a = await run('s1', { how: 'asis', reply: '커밋하고 푸시해', report: 'r' }, { ask: '커밋해', reads: [talk({ busy: '일하는 중' })] });
  assert.deepEqual(a.sent, ['커밋해']); assert.deepEqual([a.job.status, a.job.how], ['sent', 'asis']);
  const p = await run('s2', { how: 'polish', hold: false, reply: '나는 초록색 쪽이야.', report: 'r' }, { ask: '음 초록이 나은듯 근데 잘 모르겠', by: 'sonnet' });
  assert.deepEqual(p.sent, ['[사용자의 말을 감독(Sonnet)이 정리함]\n나는 초록색 쪽이야.']);
  const x = await run('s3', { how: 'polish', hold: false, reply: '초록색으로 하고 배포해', report: 'r' }, { ask: '초록이 나은듯' });
  assert.deepEqual([x.sent, x.job.status, x.job.risk], [[], 'held', ['배포']], '사용자가 말하지 않은 일을 보태면 보내지 않는다');
  assert.equal((await run('s4', { how: '?', hold: true, reply: '응', report: 'r' })).job.status, 'held', '모르는 how는 지은 답으로 본다');
});

test('보내지 않는 때', async () => {
  const ok = { hold: false, reply: '응', report: 'r' };
  const st = async (...a) => { const r = await run(...a); assert.deepEqual(r.sent, []); return r.job; };
  assert.equal((await st('h1', { ...ok, hold: true })).status, 'held');
  assert.equal((await st('h0', { reply: '응', report: 'r' })).status, 'held', 'hold가 빠진 답은 보내지 않는다');
  assert.deepEqual((await st('h2', ok, { reads: [talk({ answer: '다 했어. 푸시할까?' })] })).risk, ['푸시']);
  assert.match((await st('h3', ok, { reads: [talk(), talk({ mark: 'x' })] })).report, /대화가 바뀌어서/);
  assert.equal((await st('h4', ok, { reads: [talk(), talk({ busy: '일하는 중' })] })).status, 'held');
  assert.match((await st('h5', ok, { reads: [talk({ busy: '허락을 기다리는 중' })] })).report, /허락을 기다리는 중이라 보내지 않았어/);
  assert.equal((await st('h6', '모르겠어')).status, 'failed');
  assert.throws(() => assign({ project: 'a', target: { kind: 'new' }, ask: 'x', by: 'opus' }), /읽을 대화가 없어서/);
  assert.throws(() => assign({ project: 'a', target: { kind: 'session', id: 'z' }, ask: 'x', by: '--x' }), /모르는 감독/);
});

test('보류한 답장은 사용자가 보내고, 한 번만 나간다', async () => {
  const { job } = await run('p', { hold: true, reply: '머지해', report: 'r' }), sent = [], o = { read: async () => talk(), send: async (t, x) => { sent.push(x); } };
  await assert.rejects(approve(job.id, { ...o, read: async () => talk({ mark: 'y' }) }), /바뀌었습니다/);
  const both = await Promise.allSettled([approve(job.id, o), approve(job.id, o)]);
  assert.equal(sent.length, 1); assert.deepEqual(sent, ['머지해']); assert.equal(both.filter(x => x.status === 'fulfilled').length, 1);
  dismiss(job.id); assert.ok(!jobs().some(j => j.id === job.id));
  // 서버가 다시 켜져서 끊긴 일은 일하는 중으로 남지 않는다
  const f = join(tmp, 'root', 'commander.json'); writeFileSync(f, JSON.stringify([...JSON.parse(readFileSync(f)), { id: 'dead', target: { id: 'q' }, status: 'working', at: Date.now() }]));
  assert.equal(jobs().find(j => j.id === 'dead').status, 'failed');
});

test('맡긴 것은 감독에게, 나머지는 그대로 간다', async () => {
  const got = [], sent = [], t = id => ({ kind: 'session', id, title: id });
  const { results } = await dispatch([{ path: tmp, text: '답장해줘', by: 'haiku', target: t('a1') }, { path: tmp, text: '커밋해', by: null, target: t('a2') }], { sendSession: async (id, x) => { sent.push([id, x]); }, commander: j => { got.push(j); return j; } });
  assert.deepEqual(results.map(r => r.ok), [true, true]); assert.deepEqual(sent, [['a2', '커밋해']]); assert.deepEqual([got[0].by, got[0].target.id, got[0].ask], ['haiku', 'a1', '답장해줘']);
});
