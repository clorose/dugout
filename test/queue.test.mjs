// 기다리는 말(대기열): 넣기·꺼내기·번호·옮기기와 보내는 순서 (lib/queue.mjs).   node --test
//   때(7일·10초·2분)와 빈 대기열처럼 깨끗한 파일이 필요한 것은 test/queue-deliver.test.mjs,
//   기록에서 읽는 waitingIn·lastStep은 test/transcript.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-q-')); process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { say, sayNow, heldOf, stopHeld, take, queueOf, deliver, move, setWhen, setGroup, regroup, passing } = await import('../lib/queue.mjs');
const { slotOf, placed } = await import('../lib/queue-order.mjs');
const { postToInbox, listInbox, slotInbox, takeInbox, moveInbox, drainInbox, nextInbox, groupInbox, nowInbox, hasInbox, isBusy, isHeld, stopRoom, createRoom } = await import('../lib/room.mjs');
// 세션 하나와 보낸 기록을 흉내 낸다. 테스트마다 다른 세션 id를 써서 서로의 대기열·보낸 기억에 기대지 않는다
const fake = (id, o = {}) => { const s = { id, source: 'orca', kind: 'chat', canReply: true, status: 'working', state: 'working', ...o }, sent = []; return { s, sent, d: { sessions: async () => [s], send: async (i, t, x) => { sent.push(x?.now ? `!${t}` : t); }, step: async () => s.step ?? null }, set: state => { s.state = state; s.status = state === 'working' ? 'working' : 'idle'; } }; };
const view = id => queueOf(id).map(x => `${x.g}${x.text}`);
const idOf = (id, text) => queueOf(id).find(x => x.text === text).id;
const saved = () => JSON.parse(readFileSync(join(tmp, 'root', 'queue.json'), 'utf8'));

// ---------- 기존 흐름 ----------
// [ST] README "대기 중인 말": 일하는 동안 보낸 말은 쌓였다가 끝나면 들어간다. 권한을 묻는 중에는 스스로 보내지 않는다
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

// [Seq] 꺼내기 → 지금 보내기 → 보내다 실패. ARCHITECTURE: 보내다 실패한 말은 다시 보내지 않는다
test('고치려고 꺼내고, 빼고, 지금 보낸다. 이미 보낸 것은 꺼내지 못한다', async () => {
  const f = fake('b'); for (const t of ['가', '나', '다']) await say('b', t, f.d);
  const [x, y, z] = queueOf('b');
  assert.equal(take('b', x.id), '가'); assert.throws(() => take('b', x.id), koRe('err.alreadySent'));
  await sayNow('b', y.id, f.d); assert.deepEqual(f.sent, ['!나']); assert.deepEqual(queueOf('b').map(q => q.text), ['다']);
  await assert.rejects(sayNow('b', z.id, { send: async () => { throw new Error('끊김'); } }), /끊김/);
  f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d);
  assert.equal(queueOf('b')[0].err, '끊김'); assert.equal(f.sent.length, 1, '실패한 말은 스스로 다시 보내지 않는다');
});

// [L1·EP] README: /로 시작하는 명령은 일이 끝난 뒤 따로 들어간다
test('명령은 앞뒤 말과 묶지 않고 따로 보낸다', async () => {
  const f = fake('c'); for (const t of ['앞', '/compact', '뒤']) await say('c', t, f.d);
  for (let i = 0; i < 3; i++) { f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d); }
  assert.deepEqual(f.sent, ['앞', '/compact', '뒤']);
});

// [L1·EP] 쉬는 세션에는 기다리지 않고 바로 보낸다
test('쉬는 세션에는 바로 보낸다', async () => {
  const g = fake('d', { status: 'idle', state: 'done' });
  assert.equal((await say('d', '바로', g.d)).queued, false); assert.deepEqual(g.sent, ['바로']);
  assert.deepEqual(queueOf('d'), []);
});

// [L3·Neg] README: Claude가 아닌 tmux 세션은 일하는 중인지 확실히 알 수 없어서 바로 보낸다
test('상태를 확실히 모르는 세션(Claude가 아닌 tmux)에는 일하는 중으로 보여도 바로 보낸다', async () => {
  const h = fake('tmux:%1', { source: 'tmux', kind: 'terminal', claudeId: null, state: null });
  assert.equal((await say('tmux:%1', '바로', h.d)).queued, false);
  assert.deepEqual(h.sent, ['바로']); assert.deepEqual(queueOf('tmux:%1'), []);
});

// (lib/room.mjs의 방 대기열. 원래 이 파일에 있던 확인이라 그대로 둔다)
test('방에서 아직 안 읽은 말도 꺼낸다', () => {
  const dir = join(tmp, 'root', 'room'); mkdirSync(dir, { recursive: true }); postToInbox(dir, '고칠 말');
  const [x] = listInbox(dir); assert.equal(x.text, '고칠 말');
  assert.throws(() => takeInbox(dir, '../state.json'), koRe('err.alreadySent'));
  assert.equal(takeInbox(dir, x.id), '고칠 말'); assert.deepEqual(drainInbox(dir), []);
  postToInbox(dir, '읽힌 말'); const [y] = listInbox(dir); drainInbox(dir); assert.throws(() => takeInbox(dir, y.id), koRe('err.alreadySent'));
});
test('방 대기열의 말을 다른 말 앞으로 옮기면 그 순서로 읽힌다', async () => {
  const dir = join(tmp, 'root', 'room2'); mkdirSync(dir, { recursive: true }); for (const t of ['가', '나', '다']) { postToInbox(dir, t); await new Promise(r => setTimeout(r, 3)); }
  const l = listInbox(dir); moveInbox(dir, l[2].id, l[0].id); assert.deepEqual(drainInbox(dir), ['다', '가', '나']);
});

// ---------- 번호 (regroup · setGroup · move) ----------
// [L1·EP] README: 번호는 늘 1부터 빈틈없이 다시 매긴다. 번호가 없는 말은 1번
test('번호 순으로 놓고 1부터 빈틈없이 다시 매긴다', () => {
  assert.deepEqual(regroup([{ g: 3 }, { g: 1 }, { g: 3 }, {}]).map(x => x.g), [1, 1, 2, 2]);
});

// [L2·BV][Inv] 빈 목록·한 개, 같은 번호 안의 순서는 놓인 그대로, 받은 목록은 고치지 않는다
test('다시 매겨도 같은 번호 안의 순서와 받은 목록은 그대로다', () => {
  assert.deepEqual(regroup([]), []);
  assert.deepEqual(regroup([{ id: 'x', g: 7 }]), [{ id: 'x', g: 1 }]);
  const input = [{ id: 'a', g: 5 }, { id: 'b', g: 2 }, { id: 'c', g: 5 }, { id: 'd', g: 2 }], before = structuredClone(input);
  assert.deepEqual(regroup(input).map(x => `${x.g}${x.id}`), ['1b', '1d', '2a', '2c']);
  assert.deepEqual(input, before);
});

// [Seq] README: 번호를 바꾸면 번호 순으로 다시 놓이고(2번으로 바꾼 말은 1번들 아래로), 끌어 옮기면 놓은 자리의 앞 말 번호를 따른다
test('말마다 번호가 있고, 번호를 바꾸거나 끌어 옮기면 번호 순으로 다시 놓인다', async () => {
  const f = fake('e'); for (const t of ['의견', '대답', '잡담']) await say('e', t, f.d);
  const id = t => idOf('e', t);
  assert.deepEqual(view('e'), ['1의견', '1대답', '1잡담']);
  setGroup('e', id('대답'), 2); assert.deepEqual(view('e'), ['1의견', '1잡담', '2대답'], '2번은 밑으로 간다');
  setGroup('e', id('의견'), 9); assert.deepEqual(view('e'), ['1잡담', '2대답', '3의견'], '없는 번호는 맨 끝 다음 번호');
  move('e', id('의견'), id('대답')); assert.deepEqual(view('e'), ['1잡담', '1의견', '2대답'], '끌어 놓으면 앞 말 번호를 따른다');
  move('e', id('대답'), id('잡담')); assert.deepEqual(view('e'), ['1대답', '1잡담', '1의견'], '맨 위면 뒤 말 번호');
  setGroup('e', id('의견'), 2); setGroup('e', id('잡담'), 3); assert.deepEqual(view('e'), ['1대답', '2의견', '3잡담']);
});

// [L2·EP·invalid] 이미 나간 말은 옮기거나 번호를 바꿀 수 없다. 대기열은 그대로다
test('대기열에 없는 말은 옮기거나 번호를 바꾸지 못한다', async () => {
  const f = fake('e-missing'); await say('e-missing', '남은 말', f.d);
  assert.throws(() => move('e-missing', 'zz'), koRe('err.alreadySent'));
  assert.throws(() => setGroup('e-missing', 'zz', 2), koRe('err.alreadySent'));
  assert.throws(() => move('없는-세션', 'zz'), koRe('err.alreadySent'));
  assert.deepEqual(view('e-missing'), ['1남은 말']);
});

// [L2·BV] 번호는 1 이상. [Assumption] 위쪽 끝 999는 구현의 값이다
test('번호는 1부터 999까지만 받고, 소수는 내려서 받는다', async () => {
  const f = fake('e-bv'); for (const t of ['가', '나', '다']) await say('e-bv', t, f.d);
  for (const g of [0, -1, 1000, 'abc', NaN, undefined, null]) assert.throws(() => setGroup('e-bv', idOf('e-bv', '가'), g), koRe('err.groupMin'), `setGroup(…, ${String(g)})`);
  assert.throws(() => setGroup('e-bv', idOf('e-bv', '가'), 0), koRe('err.groupMin'));
  assert.deepEqual(view('e-bv'), ['1가', '1나', '1다'], '거절한 번호는 대기열을 건드리지 않는다');
  setGroup('e-bv', idOf('e-bv', '가'), 999); assert.deepEqual(view('e-bv'), ['1나', '1다', '2가']);
  setGroup('e-bv', idOf('e-bv', '가'), 1); assert.deepEqual(view('e-bv').slice().sort(), ['1가', '1나', '1다']);
  setGroup('e-bv', idOf('e-bv', '다'), 2.9); setGroup('e-bv', idOf('e-bv', '나'), '3');
  assert.deepEqual(view('e-bv'), ['1가', '2다', '3나'], '2.9는 2번, 글자 3은 3번');
});

// [L1·EP][Assumption] 이미 있는 번호로 바꾸면 그 묶음의 맨 뒤에 놓인다 (구현 주석). README는 "번호 순으로 다시 놓인다"까지만 정한다
test('번호를 이미 있는 묶음으로 바꾸면 그 묶음으로 들어가고 번호는 다시 빈틈없이 매겨진다', async () => {
  const f = fake('e-join'); for (const t of ['가', '나', '다', '라']) await say('e-join', t, f.d);
  setGroup('e-join', idOf('e-join', '다'), 2); setGroup('e-join', idOf('e-join', '라'), 2);
  assert.deepEqual(view('e-join'), ['1가', '1나', '2다', '2라']);
  setGroup('e-join', idOf('e-join', '가'), 2); assert.deepEqual(view('e-join'), ['1나', '2다', '2라', '2가']);
  setGroup('e-join', idOf('e-join', '나'), 2); assert.deepEqual(view('e-join'), ['1다', '1라', '1가', '1나'], '1번이 비면 2번 묶음이 1번이 된다');
  setGroup('e-join', idOf('e-join', '나'), 3); setGroup('e-join', idOf('e-join', '가'), 2);
  setGroup('e-join', idOf('e-join', '나'), 1); assert.deepEqual(view('e-join'), ['1다', '1라', '1나', '2가'], '번호를 내려도 그 묶음으로 들어간다');
});

// [L1·EP] README: 옮기면 놓은 자리의 앞 말 번호를 따른다. 받는 자리를 안 주면 맨 뒤
test('맨 뒤로 옮기면 마지막 말의 번호를 따르고, 묶음 사이에 놓으면 앞 말의 번호를 따른다', async () => {
  const f = fake('e-move'); for (const t of ['가', '나', '다']) await say('e-move', t, f.d);
  setGroup('e-move', idOf('e-move', '나'), 2); setGroup('e-move', idOf('e-move', '다'), 3);
  assert.deepEqual(view('e-move'), ['1가', '2나', '3다']);
  move('e-move', idOf('e-move', '다'), idOf('e-move', '나')); assert.deepEqual(view('e-move'), ['1가', '1다', '2나']);
  move('e-move', idOf('e-move', '가')); assert.deepEqual(view('e-move'), ['1다', '2나', '2가'], '맨 뒤: 마지막 말(나)의 번호');
  move('e-move', idOf('e-move', '가'), null); assert.deepEqual(view('e-move'), ['1다', '2나', '2가'], '이미 맨 뒤면 그대로');
});

// [Inv] README: 번호는 늘 1부터 빈틈없이. 넣기·꺼내기·번호 바꾸기·옮기기를 어떤 순서로 해도 말이 사라지거나 겹치지 않는다
test('어떤 순서로 넣고 꺼내고 번호를 바꾸고 옮겨도 번호는 1부터 빈틈없고 말은 그대로 남는다', async () => {
  const SEED = 20261220; let r = SEED; const rnd = n => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r % n; };
  const f = fake('inv'), model = new Set(); let n = 0;
  const add = async () => { const t = `말${n++}`; await say('inv', t, f.d); model.add(t); };
  for (let i = 0; i < 6; i++) await add();
  for (let step = 0; step < 60; step++) {
    const list = queueOf('inv'), pick = () => list[rnd(list.length)], op = rnd(10);
    if (op < 4) setGroup('inv', pick().id, 1 + rnd(8));
    else if (op < 8) move('inv', pick().id, rnd(4) ? pick().id : null);
    else if (op === 8 && list.length > 2) { const x = pick(); assert.equal(take('inv', x.id), x.text); model.delete(x.text); }
    else await add();
    const now = queueOf('inv'), why = `seed ${SEED}, ${step}번째 연산(${op}) 뒤: ${now.map(x => `${x.g}${x.text}`).join(' ')}`;
    assert.equal(now[0].g, 1, why);
    for (let i = 1; i < now.length; i++) assert.ok(now[i].g === now[i - 1].g || now[i].g === now[i - 1].g + 1, why);
    assert.deepEqual(now.map(x => x.text).sort(), [...model].sort(), why);
    assert.equal(new Set(now.map(x => x.id)).size, now.length, why);
  }
  assert.deepEqual(f.sent, [], '일하는 중에는 아무것도 나가지 않았다');
});

// ---------- 넣기 (say) ----------
// [L2·EP·invalid] 빈 글은 보내지도 쌓지도 않는다
test('빈 글은 보내지 않고 대기열에도 넣지 않는다', async () => {
  const f = fake('say-empty');
  for (const text of ['', '   \n ', null, undefined]) await assert.rejects(say('say-empty', text, f.d), koRe('err.nothingToSay'), JSON.stringify(text));
  assert.deepEqual([f.sent, queueOf('say-empty')], [[], []]);
});

// [L1·EP] README: 새 말은 1번. 이미 2번 묶음이 있어도 1번 묶음의 맨 뒤(2번 앞)에 선다
test('새로 보낸 말은 1번 묶음의 맨 뒤에 선다', async () => {
  const f = fake('say-new'); await say('say-new', '가', f.d); await say('say-new', '나', f.d);
  setGroup('say-new', idOf('say-new', '나'), 2);
  assert.deepEqual(await say('say-new', '  다  ', f.d), { ok: true, queued: true });
  assert.deepEqual(view('say-new'), ['1가', '1다', '2나']);
  const item = queueOf('say-new').find(x => x.text === '다');
  assert.match(item.id, /^[0-9a-f]{12}$/);
  assert.ok(Math.abs(Date.now() - item.at) < 5000);
  assert.deepEqual(f.sent, []);
});

// [L3·Neg] 구현 주석: 쉬는 중이어도 앞에 기다리는 말이 있으면 대기열로 (먼저 보낸 말을 앞지르지 않는다)
test('쉬는 세션이어도 앞에 기다리는 말이 있으면 새 말은 그 뒤에 줄 선다', async () => {
  const f = fake('say-behind'); await say('say-behind', '먼저 보낸 말', f.d);
  f.set('done');
  assert.equal((await say('say-behind', '나중에 보낸 말', f.d)).queued, true);
  assert.deepEqual(f.sent, []);
  assert.deepEqual(view('say-behind'), ['1먼저 보낸 말', '1나중에 보낸 말']);
});

// [DT] ARCHITECTURE: 허들·지시는 say(…, { hold: true })로 보내서 허락을 묻는 중이면 대기열에 넣는다 (Enter가 승인이 되지 않게)
test('허들에서 보낸 말은 허락을 묻는 세션에 바로 들어가지 않는다', async () => {
  const f = fake('perm'); f.set('blocked');
  assert.equal((await say('perm', '커밋해', { ...f.d, hold: true })).queued, true); await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['커밋해']);
});
test('허들에서 보낸 말은 허락을 기다리는 상태(waiting)의 Claude 세션에도 바로 들어가지 않는다', async () => {
  const f = fake('tmux:%perm', { source: 'tmux', kind: 'terminal', claudeId: 's-perm', status: 'idle', state: 'waiting' });
  assert.equal((await say('tmux:%perm', '커밋해', { ...f.d, hold: true })).queued, true);
  assert.deepEqual([f.sent, view('tmux:%perm')], [[], ['1커밋해']]);
});
// [L3·Neg][Assumption] 그 세션 화면에서 직접 보낸 말(hold 없음)은 허락을 묻는 중이어도 바로 간다 (사용자가 그 선택 창을 보고 답하는 것이다. 구현 주석)
test('세션 화면에서 직접 보낸 말은 허락을 묻는 중이어도 바로 들어간다', async () => {
  const f = fake('perm-direct'); f.set('blocked');
  assert.equal((await say('perm-direct', '1번으로 해', f.d)).queued, false);
  assert.deepEqual([f.sent, queueOf('perm-direct')], [['1번으로 해'], []]);
});

// [L3·Neg] README 표: 보기만 되는 세션에는 답장할 수 없다 → 일하는 중이어도 쌓아 두지 않고(영영 못 보낸다) 보내려다 난 오류를 그대로 알린다
test('보기만 되는 세션에 보낸 말은 대기열에 쌓지 않고 오류를 알린다', async () => {
  const f = fake('cc:view-only', { source: 'claude', kind: 'terminal', claudeId: 'view-only', canReply: false, state: 'busy' });
  await assert.rejects(say('cc:view-only', '커밋해', { ...f.d, send: async () => { throw new Error('이 세션은 보기만 됩니다.'); } }), /보기만 됩니다/);
  assert.deepEqual(queueOf('cc:view-only'), []);
});

// [L1·EP] ARCHITECTURE(peers): 붙은 기기의 세션은 그쪽 lycao가 대기열에 넣는다 → 넣었다고 알려 주면 그대로 전한다. 이쪽 대기열에는 안 쌓는다
test('붙은 기기가 대기열에 넣었다고 알려 주면 그대로 전하고 이쪽에는 쌓지 않는다', async () => {
  const s = { id: 'p:win:pty:a1b2c3d4', source: 'peer', canReply: true, status: 'working', state: 'busy', claudeId: null }, got = [];
  const r = await say(s.id, '테스트 돌려', { sessions: async () => [s], send: async (id, text) => { got.push([id, text]); return { ok: true, queued: true }; } });
  assert.deepEqual(r, { ok: true, queued: true });
  assert.deepEqual([got, queueOf(s.id)], [[[s.id, '테스트 돌려']], []]);
});

// ---------- 꺼내기 · 지금 보내기 ----------
// [L1·EP] 마지막 말을 꺼내면 그 세션의 대기열이 파일에서 사라진다 (기다리는 세션 수만큼만 훑게)
test('마지막 말을 꺼내면 그 세션은 대기열 파일에서 빠진다', async () => {
  const f = fake('take-last'); await say('take-last', '가', f.d); await say('take-last', '나', f.d);
  assert.ok('take-last' in saved());
  assert.equal(take('take-last', idOf('take-last', '가')), '가');
  assert.deepEqual(saved()['take-last'].items.map(x => x.text), ['나']);
  assert.equal(take('take-last', idOf('take-last', '나')), '나');
  assert.equal('take-last' in saved(), false);
});

// [Inv] 가운데 번호 묶음이 비면 뒤 번호를 당긴다 (1, 3 → 1, 2)
test('가운데 번호의 말을 꺼내면 뒤 번호가 당겨진다', async () => {
  const f = fake('take-mid'); for (const t of ['가', '나', '다']) await say('take-mid', t, f.d);
  setGroup('take-mid', idOf('take-mid', '나'), 2); setGroup('take-mid', idOf('take-mid', '다'), 3);
  take('take-mid', idOf('take-mid', '나'));
  assert.deepEqual(view('take-mid'), ['1가', '2다']);
  assert.deepEqual(saved()['take-mid'].items.map(x => x.g), [1, 2], '파일에도 다시 매긴 번호가 적힌다');
});

// [L2·EP·invalid] 이미 나간 말을 지금 보내려 하면 아무것도 보내지 않는다
test('대기열에 없는 말은 지금 보내지 못하고, 아무것도 나가지 않는다', async () => {
  const f = fake('now-missing'); await say('now-missing', '남은 말', f.d);
  await assert.rejects(sayNow('now-missing', 'zz', f.d), koRe('err.alreadySent'));
  assert.deepEqual([f.sent, view('now-missing')], [[], ['1남은 말']]);
});

// [Seq][Assumption] 지금 보내다 실패한 말은 맨 앞 묶음으로 돌아오고 나머지는 한 번호씩 밀린다 (구현 주석). 실패한 까닭이 말에 남는다
test('지금 보내다 실패한 말은 까닭과 함께 맨 앞으로 돌아오고 나머지는 뒤로 밀린다', async () => {
  const f = fake('now-fail'); for (const t of ['가', '나', '다']) await say('now-fail', t, f.d);
  setGroup('now-fail', idOf('now-fail', '다'), 2);
  await assert.rejects(sayNow('now-fail', idOf('now-fail', '나'), { send: async () => { throw new Error('Orca가 대답하지 않습니다'); } }), /Orca가 대답하지 않습니다/);
  assert.deepEqual(queueOf('now-fail').map(x => [x.g, x.text, x.err ?? null]), [[1, '나', 'Orca가 대답하지 않습니다'], [2, '가', null], [3, '다', null]]);
});

// ---------- 틈나면 (기존 흐름) ----------
// [Seq] README: 같은 번호는 한꺼번에, 다음 번호는 AI가 앞 묶음을 다 끝낸 뒤에. [틈나면]은 1번 묶음만 일하는 도중에 넣는다
test('같은 번호는 한꺼번에, 다음 번호는 앞 묶음을 다 끝낸 뒤에 들어간다', async () => {
  const f = fake('e2'); for (const t of ['대답', '의견', '잡담']) await say('e2', t, f.d);
  setGroup('e2', idOf('e2', '의견'), 2); setGroup('e2', idOf('e2', '잡담'), 3); assert.deepEqual(view('e2'), ['1대답', '2의견', '3잡담']);
  setWhen('gap'); f.s.step = { at: Date.now() + 1000 }; await deliver(f.d); assert.deepEqual(f.sent, ['!대답'], '틈나면은 1번만');
  f.s.step = { at: Date.now() + 2000 }; await deliver(f.d); assert.deepEqual(f.sent, ['!대답'], '1번을 끝내기 전에는 2번을 안 넣는다');
  f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['!대답', '의견']); assert.deepEqual(view('e2'), ['1잡담']);
  f.set('working'); await deliver(f.d); f.set('done'); await deliver(f.d); assert.deepEqual(f.sent, ['!대답', '의견', '잡담']);
});

// [L2·EP·invalid] 1번 묶음을 넣을 때는 [틈나면]·[다 끝나면] 둘뿐이다
test('모르는 때는 거절한다', () => {
  assert.throws(() => setWhen('one'), koRe('err.unknownWhen'));
  assert.throws(() => setWhen(undefined), koRe('err.unknownWhen'));
});

// [ST] README: [틈나면]은 AI가 하던 일 하나를 마치는 틈에 넣는다. 권한을 묻는 중이거나 명령이면 기다린다
test('틈나면: 도구 하나를 마치면 일하는 도중에 모인 말이 한꺼번에 들어간다. 권한을 묻는 중이거나 명령이면 기다린다', async () => {
  const f = fake('g'), later = () => ({ at: Date.now() + 1000, pending: true }); for (const t of ['가', '나', '/compact', '다']) await say('g', t, f.d);
  f.s.step = { at: Date.now() - 5000, pending: true }; await deliver(f.d); assert.deepEqual(f.sent, [], '보내기 전에 끝난 도구는 틈이 아니다');
  f.s.step = later(); f.set('blocked'); await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('working'); await deliver(f.d); await deliver(f.d); assert.deepEqual(f.sent, ['!가\n나'], '명령은 도중에 넣지 않는다');
  assert.deepEqual(passing('g', [], true), ['가\n나']); assert.deepEqual(passing('g', [{ role: 'user', text: '가 나', ts: Date.now() }], true), []);
});

// [L3·Neg] 구현 주석: tmux는 권한을 묻는 중인지 알 수 없어서, 도는 도구가 없을 때만 틈으로 본다
test('틈나면: tmux의 Claude는 도는 도구가 남아 있으면 넣지 않고, 다 끝난 틈에만 넣는다', async () => {
  const later = () => ({ at: Date.now() + 1000, pending: true });
  const t = fake('tmux:%2', { source: 'tmux', kind: 'terminal', claudeId: 'x', state: 'busy' }); await say(t.s.id, '라', t.d);
  t.s.step = later(); await deliver(t.d); assert.deepEqual(t.sent, [], 'tmux는 도는 도구가 있으면 권한을 묻는 중일 수 있다');
  t.s.step = { ...later(), pending: false }; await deliver(t.d); assert.deepEqual(t.sent, ['!라']);
});

// [L3·Neg] README: [다 끝나면]을 고르면 틈이 나도 넣지 않는다 (끝난 뒤에 넣는 것은 test/queue-deliver.test.mjs)
test('다 끝나면: 도구 하나를 마친 틈에는 넣지 않는다', async () => {
  const later = () => ({ at: Date.now() + 1000, pending: true });
  const e = fake('h'); setWhen('end');
  try { await say('h', '마', e.d); e.s.step = later(); await deliver(e.d); assert.deepEqual(e.sent, []); } finally { setWhen('gap'); }
});

test('채널 대기열: 번호가 같은 말만 한꺼번에 꺼내고, 다음 번호와 /명령은 따로 꺼낸다', () => {
  const dir = join(tmp, 'root', 'room3'); mkdirSync(dir, { recursive: true }); for (const t of ['가', '나', '다', '/compact', '라']) postToInbox(dir, t);
  const ids = () => Object.fromEntries(listInbox(dir).map(x => [x.text, x.id]));
  groupInbox(dir, ids()['나'], 2);
  assert.deepEqual(listInbox(dir).map(x => [x.text, x.g]), [['가', 1], ['다', 1], ['/compact', 1], ['라', 1], ['나', 2]]);
  assert.deepEqual(nextInbox(dir), ['가', '다']); assert.deepEqual(nextInbox(dir), ['/compact']); assert.deepEqual(nextInbox(dir), ['라']);
  nowInbox(dir, ids()['나']); postToInbox(dir, '마'); assert.deepEqual(nextInbox(dir), ['나'], '지금 보내기를 누른 것이 먼저다');
  assert.deepEqual(listInbox(dir).map(x => [x.text, x.g]), [['마', 1]]); assert.throws(() => groupInbox(dir, '없는 것', 2), koRe('err.alreadySent'));
});

// [EP/BV] 사용자 요구 2026-12-23: 꺼내서 고친 말은 원래 번호와 자리로 돌아간다
test('고치려고 꺼낸 말: 원래 번호와 자리로 돌아가고, 그사이 떠난 말이 있어도 앞뒤가 바뀌지 않는다', () => {
  const l = [['가', 1], ['나', 1], ['다', 2], ['라', 3]].map(([id, g]) => ({ id, g })), see = r => r.map(x => `${x.id}${x.g}${x.end ? '!' : ''}`).join(' ');
  const back = (id, gone = []) => see(placed(l.filter(x => x.id !== id && !gone.includes(x.id)), { id }, slotOf(l, id)));
  assert.equal(back('가'), '가1 나1 다2 라3'); assert.equal(back('나'), '가1 나1 다2 라3'); assert.equal(back('다'), '가1 나1 다2 라3'); assert.equal(back('라'), '가1 나1 다2 라3');
  assert.equal(back('다', ['가', '나']), '다1! 라2', '앞 묶음이 떠났으면 그 일이 끝난 뒤에'); assert.equal(back('라', ['가', '나', '다']), '라1!'); assert.equal(back('나', ['가']), '나1 다2 라3');
  assert.equal(see(placed(l, { id: '마' })), '가1 나1 마1 다2 라3', '새 말은 1번'); assert.equal(see(placed(l, { id: '마' }, { mates: 'x', next: 3 })), '가1 나1 마1 다2 라3');
  const dir = join(tmp, 'root', 'room4'); mkdirSync(dir, { recursive: true }); for (const t of ['가', '나', '다']) postToInbox(dir, t);
  const id = t => listInbox(dir).find(x => x.text === t).id; groupInbox(dir, id('나'), 2); groupInbox(dir, id('다'), 3);
  const slot = slotInbox(dir, id('나')); assert.equal(takeInbox(dir, id('나')), '나'); postToInbox(dir, '나 고침', JSON.parse(JSON.stringify(slot)));
  assert.deepEqual(listInbox(dir).map(x => [x.text, x.g]), [['가', 1], ['나 고침', 2], ['다', 3]]);
});

// ---------- 멈추면 대기열도 멈춘다 ----------
test('열린 세션을 멈추면 기다리던 말은 가지 않고, 새 말이나 지금 보내기로 풀린다', async () => {
  const stop = r => async () => { if (r instanceof Error) throw r; return r; };
  const f = fake('held1'); await say('held1', '하나', f.d); await say('held1', '둘', f.d);
  // 멈추지 못했으면(그사이 끝났거나 실패) 하던 대로 보낸다
  await stopHeld('held1', stop({ stopped: false })); assert.equal(heldOf('held1'), false);
  await assert.rejects(stopHeld('held1', stop(new Error('끊김'))), /끊김/); assert.equal(heldOf('held1'), false);
  await stopHeld('held1', stop({ stopped: true })); f.set('done'); await deliver(f.d); assert.deepEqual([f.sent, heldOf('held1')], [[], true]);
  move('held1', idOf('held1', '둘'), idOf('held1', '하나')); setGroup('held1', idOf('held1', '하나'), 2); assert.equal(heldOf('held1'), true, '순서를 바꾸는 것은 보내라는 말이 아니다');
  await say('held1', '다른 대화의 답', { ...f.d, keep: true }); await deliver(f.d); assert.deepEqual([f.sent, heldOf('held1')], [[], true], '사용자가 보낸 말이 아니면 같이 기다린다');
  await sayNow('held1', idOf('held1', '둘'), f.d); assert.deepEqual([f.sent, heldOf('held1')], [['!둘'], false]);
  const g = fake('held2'); await say('held2', '앞', g.d); await stopHeld('held2', stop({ stopped: true })); g.set('done');
  await say('held2', '새 말', g.d); await deliver(g.d); assert.deepEqual([g.sent, heldOf('held2')], [['앞\n새 말'], false]);
  // 다 빼면 멈춤도 사라져서, 다음에 온 말이 붙잡히지 않는다
  const h = fake('held3'); await say('held3', '뺄 말', h.d); await stopHeld('held3', stop({ stopped: true })); take('held3', idOf('held3', '뺄 말')); assert.equal(heldOf('held3'), false);
  await stopHeld('held3', stop({ stopped: true })); assert.equal(heldOf('held3'), false, '기다리는 말이 없으면 붙잡을 것도 없다');
});
test('채널을 멈추면 기다리던 말은 받은 함에 남지만 보낼 말로 치지 않고, 새 말이나 지금 보내기로 풀린다', () => {
  const dir = join(tmp, 'root', 'held-room'); createRoom(dir, { title: '멈춤', cwd: tmp, with: 'claude', mode: 'solo' });
  assert.equal(stopRoom(dir), null, '일하는 중이 아니면 멈출 것이 없다');
  const hold = () => writeFileSync(join(dir, 'inbox', 'held'), ''), state = () => [listInbox(dir).map(x => x.text), hasInbox(dir), isBusy(dir), isHeld(dir)];
  postToInbox(dir, '하나'); hold(); assert.deepEqual(state(), [['하나'], false, false, true]); assert.deepEqual([nextInbox(dir), drainInbox(dir)], [[], []]);
  postToInbox(dir, '다른 대화의 답', null, { keep: true }); assert.deepEqual(state(), [['하나', '다른 대화의 답'], false, false, true]);
  nowInbox(dir, listInbox(dir)[1].id); assert.equal(isHeld(dir), false); assert.deepEqual(nextInbox(dir), ['다른 대화의 답']);
  hold(); postToInbox(dir, '새 말'); assert.deepEqual([isHeld(dir), nextInbox(dir)], [false, ['하나', '새 말']]);
  postToInbox(dir, '뺄 말'); hold(); takeInbox(dir, listInbox(dir)[0].id); assert.equal(isHeld(dir), false);
});
