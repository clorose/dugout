// 기다리는 말(대기열).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-q-')); process.env.DUGOUT_ROOT = join(tmp, 'root');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { say, sayNow, take, queueOf, deliver, move, setWhen, setGroup, regroup, passing } = await import('../lib/queue.mjs');
const { waitingIn, lastStep } = await import('../lib/transcript.mjs');
const { postToInbox, listInbox, takeInbox, moveInbox, drainInbox } = await import('../lib/room.mjs');
// 세션 하나와 보낸 기록을 흉내 낸다
const fake = (id, o = {}) => { const s = { id, source: 'orca', kind: 'chat', canReply: true, status: 'working', state: 'working', ...o }, sent = []; return { s, sent, d: { sessions: async () => [s], send: async (i, t, x) => { sent.push(x?.now ? `!${t}` : t); }, step: async () => s.step ?? null }, set: state => { s.state = state; s.status = state === 'working' ? 'working' : 'idle'; } }; };

test('일하는 중에 보낸 말은 기다렸다가, 끝나면 한꺼번에 들어간다', async () => {
  const f = fake('a');
  for (const t of ['하나', '둘', '셋']) assert.equal((await say('a', t, f.d)).queued, true);
  assert.equal(statSync(join(tmp, 'root', 'queue.json')).mode & 0o777, 0o600);
  await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('blocked'); await deliver(f.d); assert.deepEqual(f.sent, [], '권한을 묻는 중에는 보내지 않는다');
  f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['하나\n둘\n셋']); assert.deepEqual(queueOf('a'), []);
  // 방금 보내서 아직 쉬는 것으로 보여도 다음 말은 기다린다
  assert.equal((await say('a', '넷', f.d)).queued, true); await deliver(f.d); assert.equal(f.sent.length, 1);
  f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d); assert.equal(f.sent[1], '넷');
});

test('고치려고 꺼내고, 빼고, 지금 보낸다. 이미 보낸 것은 꺼내지 못한다', async () => {
  const f = fake('b'); for (const t of ['가', '나', '다']) await say('b', t, f.d);
  const [x, y, z] = queueOf('b');
  assert.equal(take('b', x.id), '가'); assert.throws(() => take('b', x.id), /이미 AI에게/);
  await sayNow('b', y.id, f.d); assert.deepEqual(f.sent, ['!나']); assert.deepEqual(queueOf('b').map(q => q.text), ['다']);
  await assert.rejects(sayNow('b', z.id, { send: async () => { throw new Error('끊김'); } }), /끊김/);
  f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d);
  assert.equal(queueOf('b')[0].err, '끊김'); assert.equal(f.sent.length, 1, '실패한 말은 스스로 다시 보내지 않는다');
});

test('명령은 따로 보내고, 쉬는 세션과 상태를 모르는 세션에는 바로 보낸다', async () => {
  const f = fake('c'); for (const t of ['앞', '/compact', '뒤']) await say('c', t, f.d);
  for (let i = 0; i < 3; i++) { f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d); }
  assert.deepEqual(f.sent, ['앞', '/compact', '뒤']);
  const g = fake('d', { status: 'idle', state: 'done' }); assert.equal((await say('d', '바로', g.d)).queued, false); assert.deepEqual(g.sent, ['바로']);
  const h = fake('tmux:%1', { source: 'tmux', kind: 'terminal', claudeId: null, state: null }); assert.equal((await say('tmux:%1', '바로', h.d)).queued, false);
});

test('터미널에서 직접 친 대기 중인 말을 기록에서 읽는다', () => {
  const file = join(tmp, 't.jsonl'), op = (operation, content) => ({ type: 'queue-operation', operation, ...(content && { content }) }), user = text => ({ type: 'user', message: { role: 'user', content: text } }), noti = '<task-notification>\n<task-id>x</task-id></task-notification>';
  const at = (...l) => { writeFileSync(file, l.map(x => JSON.stringify(x)).join('\n')); return waitingIn(file); };
  assert.deepEqual(at(op('enqueue', '이것도 해줘'), op('enqueue', noti)), ['이것도 해줘']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('remove', '가')), ['나']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('popAll', '가\n나')), []);
  assert.deepEqual(at(op('enqueue', '가'), op('dequeue'), user('가')), []);
  assert.deepEqual(at(op('enqueue', noti), op('enqueue', '가'), op('dequeue')), ['가']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('dequeue'), user('가\n나')), []);
  assert.deepEqual(waitingIn(join(tmp, '없음')), []);
});

test('방에서 아직 안 읽은 말도 꺼낸다', () => {
  const dir = join(tmp, 'root', 'room'); mkdirSync(dir, { recursive: true }); postToInbox(dir, '고칠 말');
  const [x] = listInbox(dir); assert.equal(x.text, '고칠 말');
  assert.throws(() => takeInbox(dir, '../state.json'), /이미/);
  assert.equal(takeInbox(dir, x.id), '고칠 말'); assert.deepEqual(drainInbox(dir), []);
  postToInbox(dir, '읽힌 말'); const [y] = listInbox(dir); drainInbox(dir); assert.throws(() => takeInbox(dir, y.id), /이미 AI에게/);
});

test('말마다 번호가 있고, 같은 번호는 한꺼번에, 다음 번호는 앞 묶음을 다 끝낸 뒤에 들어간다', async () => {
  assert.deepEqual(regroup([{ g: 3 }, { g: 1 }, { g: 3 }, {}]).map(x => x.g), [1, 1, 2, 2]);
  const f = fake('e'); for (const t of ['의견', '대답', '잡담']) await say('e', t, f.d);
  const id = t => queueOf('e').find(x => x.text === t).id, view = () => queueOf('e').map(x => `${x.g}${x.text}`);
  assert.deepEqual(view(), ['1의견', '1대답', '1잡담']);
  setGroup('e', id('대답'), 2); assert.deepEqual(view(), ['1의견', '1잡담', '2대답'], '2번은 밑으로 간다');
  setGroup('e', id('의견'), 9); assert.deepEqual(view(), ['1잡담', '2대답', '3의견'], '없는 번호는 맨 끝 다음 번호');
  move('e', id('의견'), id('대답')); assert.deepEqual(view(), ['1잡담', '1의견', '2대답'], '끌어 놓으면 앞 말 번호를 따른다');
  move('e', id('대답'), id('잡담')); assert.deepEqual(view(), ['1대답', '1잡담', '1의견'], '맨 위면 뒤 말 번호');
  setGroup('e', id('의견'), 2); setGroup('e', id('잡담'), 3); assert.deepEqual(view(), ['1대답', '2의견', '3잡담']);
  assert.throws(() => move('e', 'zz'), /이미/); assert.throws(() => setGroup('e', id('대답'), 0), /1 이상/);
  setWhen('gap'); f.s.step = { at: Date.now() + 1000 }; await deliver(f.d); assert.deepEqual(f.sent, ['!대답'], '틈나면은 1번만');
  f.s.step = { at: Date.now() + 2000 }; await deliver(f.d); assert.deepEqual(f.sent, ['!대답'], '1번을 끝내기 전에는 2번을 안 넣는다');
  f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['!대답', '의견']); assert.deepEqual(view(), ['1잡담']);
  f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['!대답', '의견', '잡담']);
  assert.throws(() => setWhen('one'), /모르는/); delete f.s.step;
  const dir = join(tmp, 'root', 'room2'); mkdirSync(dir, { recursive: true }); for (const t of ['가', '나', '다']) { postToInbox(dir, t); await new Promise(r => setTimeout(r, 3)); }
  const l = listInbox(dir); moveInbox(dir, l[2].id, l[0].id); assert.deepEqual(drainInbox(dir), ['다', '가', '나']);
});

test('틈나면: 도구 하나를 마치면 일하는 도중에 모인 말이 한꺼번에 들어간다. 권한을 묻는 중이거나 명령이면 기다린다', async () => {
  const f = fake('g'), later = () => ({ at: Date.now() + 1000, pending: true }); for (const t of ['가', '나', '/compact', '다']) await say('g', t, f.d);
  f.s.step = { at: Date.now() - 5000, pending: true }; await deliver(f.d); assert.deepEqual(f.sent, [], '보내기 전에 끝난 도구는 틈이 아니다');
  f.s.step = later(); f.set('blocked'); await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('working'); await deliver(f.d); await deliver(f.d); assert.deepEqual(f.sent, ['!가\n나'], '명령은 도중에 넣지 않는다');
  assert.deepEqual(passing('g', [], true), ['가\n나']); assert.deepEqual(passing('g', [{ role: 'user', text: '가 나', ts: Date.now() }], true), []);
  const t = fake('tmux:%2', { source: 'tmux', kind: 'terminal', claudeId: 'x', state: 'busy' }); await say(t.s.id, '라', t.d);
  t.s.step = later(); await deliver(t.d); assert.deepEqual(t.sent, [], 'tmux는 도는 도구가 있으면 권한을 묻는 중일 수 있다');
  t.s.step = { ...later(), pending: false }; await deliver(t.d); assert.deepEqual(t.sent, ['!라']);
  const e = fake('h'); setWhen('end'); await say('h', '마', e.d); e.s.step = later(); await deliver(e.d); assert.deepEqual(e.sent, []); setWhen('gap');
});

test('기록에서 마지막으로 도구를 마친 때를 읽는다', () => {
  const file = join(tmp, 's.jsonl'), l = (type, x, ts, o = {}) => JSON.stringify({ type, timestamp: ts, message: { role: type, content: [x] }, ...o }), use = id => ({ type: 'tool_use', id, name: 'Bash' }), res = id => ({ type: 'tool_result', tool_use_id: id });
  const T = s => `2026-12-14T08:00:0${s}Z`;
  writeFileSync(file, [l('assistant', use('1'), T(1)), l('user', res('1'), T(2)), l('assistant', use('s'), T(3), { isSidechain: true })].join('\n')); assert.deepEqual(lastStep(file), { at: Date.parse(T(2)), pending: false });
  writeFileSync(file, [l('assistant', use('1'), T(1)), l('user', res('1'), T(2)), l('assistant', use('2'), T(3))].join('\n')); assert.deepEqual(lastStep(file), { at: Date.parse(T(2)), pending: true });
  assert.equal(lastStep(join(tmp, '없음')), null);
});

test('지휘통제실에서 보낸 말은 허락을 묻는 세션에 바로 들어가지 않는다', async () => {
  const f = fake('perm'); f.set('blocked');
  assert.equal((await say('perm', '커밋해', { ...f.d, hold: true })).queued, true); await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['커밋해']);
});
