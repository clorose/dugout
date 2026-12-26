// 대기열을 보내는 때 (lib/queue.mjs deliver). 깨끗한 대기열 파일과 멈춘 시계가 필요한 것만 모았다.   node --test
//   시계는 mock.timers로 고정한다 (7일·10초·2분 경계). 세션 id는 테스트마다 다르게 쓴다 (구현이 방금 보낸 세션을 id로 기억한다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-qd-')), ROOT = join(tmp, 'root');
process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = ROOT;
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { say, sayNow, take, queueOf, deliver, setWhen, whenOf, setGroup, passing } = await import('../lib/queue.mjs');

const FILE = join(ROOT, 'queue.json'), T0 = 1_800_000_000_000, DAY = 864e5;
const saved = () => JSON.parse(readFileSync(FILE, 'utf8'));
// 대기열 파일을 비우고 시계를 T0에 세운다
const fresh = t => { rmSync(FILE, { force: true }); t.mock.timers.enable({ apis: ['Date'], now: T0 }); };
// 세션 하나와 보낸 기록. 기본은 일하는 중인 Orca 채팅
const fake = (id, o = {}) => {
  const s = { id, source: 'orca', kind: 'chat', canReply: true, status: 'working', state: 'working', ...o }, sent = [], calls = { sessions: 0 };
  return { s, sent, calls, d: { sessions: async () => { calls.sessions++; return [s]; }, send: async (i, text, x) => { sent.push(x?.now ? `!${text}` : text); }, step: async () => s.step ?? null }, set: (status, state) => { s.status = status; s.state = state; } };
};
const idOf = (id, text) => queueOf(id).find(x => x.text === text).id;
const view = id => queueOf(id).map(x => `${x.g}${x.text}`);

// [L3·Neg] ARCHITECTURE: 서버는 바뀐 것만 처리한다 → 기다리는 말이 없으면 2초마다 세션 목록을 모으지 않는다
test('기다리는 말이 없으면 세션 목록을 모으지 않는다', async t => {
  fresh(t);
  const f = fake('none');
  await deliver(f.d);
  setWhen('end'); // 때만 적혀 있는 파일도 기다리는 말이 없는 것이다
  try { await deliver(f.d); } finally { rmSync(FILE, { force: true }); }
  assert.deepEqual([f.calls.sessions, f.sent], [0, []]);
});

// [L1·EP][L2·EP·invalid] README: 1번 묶음을 넣을 때의 기본은 [틈나면]. 고른 때는 저장되고 기다리는 말은 그대로다
test('넣을 때의 기본은 틈나면이고, 바꾼 값은 저장되며 기다리는 말은 그대로 둔다', async t => {
  fresh(t);
  assert.equal(whenOf(), 'gap');
  const f = fake('when-keep'); await say('when-keep', '남아 있을 말', f.d);
  setWhen('end');
  assert.equal(whenOf(), 'end'); assert.deepEqual(saved()['*'], { when: 'end' });
  assert.deepEqual(view('when-keep'), ['1남아 있을 말']);
  setWhen('gap'); assert.equal(whenOf(), 'gap');
  writeFileSync(FILE, JSON.stringify({ '*': { when: 'someday' } })); assert.equal(whenOf(), 'gap', '모르는 값이 적혀 있으면 기본으로');
});

// [L2·EP·invalid] 대기열 파일이 깨져도 서버의 2초 점검이 죽지 않는다. 그 뒤에 보낸 말은 다시 쌓인다
test('대기열 파일이 깨졌으면 기다리는 말이 없는 것으로 보고, 다시 쌓을 수 있다', async t => {
  fresh(t); mkdirSync(ROOT, { recursive: true });
  writeFileSync(FILE, '{"a":{"items":[');
  const f = fake('broken');
  await deliver(f.d);
  assert.deepEqual([f.calls.sessions, queueOf('broken'), whenOf()], [0, [], 'gap']);
  assert.equal((await say('broken', '다시 쌓는 말', f.d)).queued, true);
  assert.deepEqual(view('broken'), ['1다시 쌓는 말']);
});

// [L2·BV][Assumption] 닫힌 세션의 말은 7일이 지나야 지운다 (구현의 값). 그 전에는, 한 마디라도 새것이면 지우지 않는다
test('닫힌 세션의 기다리는 말은 7일이 지난 것만 지운다', async t => {
  fresh(t); mkdirSync(ROOT, { recursive: true });
  const item = (text, at) => ({ id: text, text, at, g: 1 });
  writeFileSync(FILE, JSON.stringify({
    'gone-over': { items: [item('7일하고 1ms 전', T0 - 7 * DAY - 1)] },
    'gone-exact': { items: [item('딱 7일 전', T0 - 7 * DAY)] },
    'gone-mixed': { items: [item('오래된 말', T0 - 30 * DAY), item('어제 한 말', T0 - DAY)] },
  }));
  const sent = [];
  await deliver({ sessions: async () => [], send: async (id, text) => { sent.push(text); }, step: async () => null });
  assert.deepEqual(Object.keys(saved()).sort(), ['gone-exact', 'gone-mixed']);
  assert.deepEqual(queueOf('gone-mixed').map(x => x.text), ['오래된 말', '어제 한 말']);
  assert.deepEqual(sent, [], '닫힌 세션에는 보내지 않는다');
});

// [DT] ARCHITECTURE: Claude 세션은 쉬거나(idle) 백그라운드 셸만 돌 때(shell) 넣는다. 허락을 묻는 중(waiting·blocked)에는 스스로 보내지 않는다 (Enter가 승인이 된다)
for (const [state, goes] of [['idle', true], ['shell', true], ['waiting', false], ['blocked', false]]) {
  test(`터미널의 Claude가 일을 멈추고 ${state} 상태면 기다리던 말을 ${goes ? '넣는다' : '넣지 않는다'}`, async t => {
    fresh(t);
    const id = `tmux:%ready-${state}`, f = fake(id, { source: 'tmux', kind: 'terminal', claudeId: `s-${state}`, state: 'busy' });
    assert.equal((await say(id, '커밋해', f.d)).queued, true);
    f.set('idle', state);
    await deliver(f.d); await deliver(f.d);
    assert.deepEqual([f.sent, view(id)], goes ? [['커밋해'], []] : [[], ['1커밋해']]);
  });
}

// [L3·Neg] 앞 점검이 아직 끝나지 않았는데 다음 점검이 겹치면 같은 말을 두 번 보내지 않는다
test('점검이 겹쳐 불려도 기다리던 말은 한 번만 나간다', async t => {
  fresh(t);
  const f = fake('overlap'); await say('overlap', '한 번만', f.d); f.set('idle', 'done');
  let release, collected = 0; const gate = new Promise(r => { release = r; });
  const slow = { ...f.d, sessions: async () => { collected++; await gate; return [f.s]; } };
  const first = deliver(slow), second = deliver(slow);
  // 단언이 실패해도 앞 점검을 풀어 준다 (안 풀면 구현의 "점검 중" 표시가 남아 뒤 테스트가 다른 까닭으로 깨진다)
  try {
    await second; // 겹친 점검은 아무것도 하지 않고 바로 돌아온다
    assert.deepEqual([collected, f.sent], [1, []]);
  } finally { release(); await first; }
  assert.deepEqual([collected, f.sent, queueOf('overlap')], [1, ['한 번만'], []]);
});

// [L2·EP·invalid] README: 대화 기록을 찾지 못하면 틈을 알 수 없어서 일이 끝나면 들어간다 → 기록을 읽다 오류가 나도 마찬가지다
test('틈을 읽다 오류가 나면 도중에 넣지 않고, 일이 끝나면 넣는다', async t => {
  fresh(t);
  const f = fake('step-throws'); await say('step-throws', '끝나면 볼 말', f.d);
  const d = { ...f.d, step: async () => { throw new Error('기록을 못 읽음'); } };
  await deliver(d); assert.deepEqual(f.sent, []);
  f.set('idle', 'done'); await deliver(d);
  assert.deepEqual(f.sent, ['끝나면 볼 말'], '끝난 뒤에는 끼어들기 표시 없이 보낸다');
});

// [ST] README: [다 끝나면]을 고르면 틈이 나도 넣지 않고, AI가 일을 다 끝낸 뒤에 넣는다
test('다 끝나면: 틈에는 넣지 않고 일이 끝난 뒤에 끼어들기 표시 없이 넣는다', async t => {
  fresh(t);
  const f = fake('end-mode'); setWhen('end');
  await say('end-mode', '가', f.d); await say('end-mode', '나', f.d);
  f.s.step = { at: T0 + 1000, pending: false };
  await deliver(f.d); await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('idle', 'done'); await deliver(f.d);
  assert.deepEqual([f.sent, queueOf('end-mode')], [['가\n나'], []]);
});

// [L3·Neg] README: /로 시작하는 명령은 일이 끝난 뒤 따로 들어간다 → 맨 앞이 명령이면 틈이 나도 도중에 넣지 않는다
test('틈나면: 맨 앞이 명령이면 틈이 나도 넣지 않고, 끝난 뒤 명령만 따로 넣는다', async t => {
  fresh(t);
  const f = fake('cmd-first'); await say('cmd-first', '/compact', f.d); await say('cmd-first', '이어서 테스트 돌려', f.d);
  f.s.step = { at: T0 + 1000, pending: false };
  await deliver(f.d); assert.deepEqual(f.sent, []);
  f.set('idle', 'done'); await deliver(f.d);
  assert.deepEqual([f.sent, view('cmd-first')], [['/compact'], ['1이어서 테스트 돌려']]);
});

// [Prio] 명령은 자기 묶음 안에서만 앞뒤를 가른다. 2번 묶음의 명령 때문에 1번 묶음이 쪼개지지 않는다
test('뒤 번호 묶음에 명령이 있어도 앞 번호 묶음은 한꺼번에 들어간다', async t => {
  fresh(t);
  const f = fake('cmd-later'); for (const text of ['가', '나', '/compact']) await say('cmd-later', text, f.d);
  setGroup('cmd-later', idOf('cmd-later', '/compact'), 2);
  f.set('idle', 'done'); await deliver(f.d);
  assert.deepEqual([f.sent, view('cmd-later')], [['가\n나'], ['1/compact']]);
  t.mock.timers.tick(10_000); await deliver(f.d);
  assert.deepEqual([f.sent, queueOf('cmd-later')], [['가\n나', '/compact'], []]);
});

// [Seq] ARCHITECTURE: 보내다 실패한 말은 다시 보내지 않는다 → 실패한 묶음이 까닭과 함께 맨 앞에 남아 뒤의 말을 막고, 사용자가 꺼내야 나머지가 간다
test('보내다 실패한 묶음은 까닭과 함께 맨 앞에 남고, 사용자가 꺼낸 뒤에야 다음 말이 나간다', async t => {
  fresh(t);
  const f = fake('send-fails'); for (const text of ['가', '나', '다']) await say('send-fails', text, f.d);
  setGroup('send-fails', idOf('send-fails', '다'), 2);
  f.set('idle', 'done');
  await deliver({ ...f.d, send: async () => { throw new Error('끊김'); } });
  assert.deepEqual(queueOf('send-fails').map(x => [x.g, x.text, x.err ?? null]), [[1, '가', '끊김'], [1, '나', '끊김'], [2, '다', null]]);
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(10_000); await deliver(f.d); }
  assert.deepEqual(f.sent, [], '실패한 말도, 그 뒤의 말도 스스로 보내지 않는다');
  assert.equal(take('send-fails', idOf('send-fails', '가')), '가');
  t.mock.timers.tick(10_000); await deliver(f.d);
  assert.deepEqual(f.sent, [], '실패한 말이 하나라도 앞에 남아 있으면 기다린다');
  take('send-fails', idOf('send-fails', '나'));
  t.mock.timers.tick(10_000); await deliver(f.d);
  assert.deepEqual([f.sent, queueOf('send-fails')], [['다'], []]);
});

// [L2·BV][Assumption] 방금 보낸 세션은 10초 동안 아직 쉬는 것으로 보여도 다음 말을 넣지 않는다 (구현의 값. 상태가 일하는 중으로 바뀌기까지 몇 초 걸린다)
test('방금 보낸 세션에는 10초가 되기 전까지 다음 말을 넣지 않는다', async t => {
  fresh(t);
  const f = fake('settle', { status: 'idle', state: 'done' });
  assert.equal((await say('settle', '하나', f.d)).queued, false);
  assert.equal((await say('settle', '둘', f.d)).queued, true, '방금 보낸 뒤라 쉬어 보여도 줄 선다');
  t.mock.timers.tick(9_999); await deliver(f.d); assert.deepEqual(f.sent, ['하나']);
  t.mock.timers.tick(1); await deliver(f.d); assert.deepEqual(f.sent, ['하나', '둘']);
});

// 답이 3초 만에 끝났는데도 10초를 채우느라 다음 말이 대기 중에 걸리던 문제
test('답이 끝났으면 10초가 안 됐어도 다음 말을 바로 보낸다', async t => {
  fresh(t);
  const f = fake('answered', { status: 'idle', state: 'done', since: T0 - 5_000 });
  await say('answered', '하나', f.d); t.mock.timers.tick(100);
  assert.equal((await say('answered', '둘', f.d)).queued, true, '쉬는 중이 된 때가 보내기 전이면 아직 답하지 않은 것이다');
  t.mock.timers.tick(2_900); f.s.since = Date.now(); await deliver(f.d); assert.deepEqual(f.sent, ['하나', '둘'], '기다리던 말도 답이 끝나면 나간다');
  t.mock.timers.tick(2_000); f.s.since = Date.now() - 500;
  assert.equal((await say('answered', '셋', f.d)).queued, false, '답이 끝난 뒤에 보낸 말은 줄 서지 않는다');
  Object.assign(f.s, { status: 'idle', state: 'blocked', since: Date.now() + 500 }); t.mock.timers.tick(1_000);
  assert.equal((await say('answered', '넷', f.d)).queued, true, '허락을 묻는 것은 답이 끝난 것이 아니다');
});

// [L2·BV][Assumption] 보냈지만 AI가 아직 안 읽은 말은 대화에 나올 때까지 화면에 남기고, 2분이 지나면 지운다 (구현의 값)
test('보낸 말은 대화에 나올 때까지 아직 안 읽은 말로 남고 2분이 되면 사라진다', async t => {
  fresh(t);
  const f = fake('pass-time'); await say('pass-time', '테스트도 돌려줘', f.d);
  await sayNow('pass-time', idOf('pass-time', '테스트도 돌려줘'), f.d);
  assert.deepEqual(f.sent, ['!테스트도 돌려줘']);
  assert.deepEqual(passing('pass-time', [], true), ['테스트도 돌려줘']);
  t.mock.timers.tick(119_999); assert.deepEqual(passing('pass-time', [], true), ['테스트도 돌려줘']);
  t.mock.timers.tick(1); assert.deepEqual(passing('pass-time', [], true), []);
});

// [L3·Neg] 안 읽은 말에서 빼는 것은 "그 뒤에 사용자가 한 같은 말"이 대화에 나왔을 때와 일이 끝났을 때뿐이다
test('아직 안 읽은 말은 보내기 전의 같은 말이나 AI의 말로는 지워지지 않고, 일이 끝나면 지워진다', async t => {
  fresh(t);
  const f = fake('pass-neg'); await say('pass-neg', '커밋해', f.d);
  await sayNow('pass-neg', idOf('pass-neg', '커밋해'), f.d);
  assert.deepEqual(passing('pass-neg', [{ role: 'user', text: '커밋해', ts: T0 - 60_001 }], true), ['커밋해'], '1분도 더 전에 한 같은 말');
  assert.deepEqual(passing('pass-neg', [{ role: 'ai', text: '커밋해 라고 하셨죠', ts: T0 + 5 }], true), ['커밋해'], 'AI가 따라 한 말');
  assert.deepEqual(passing('pass-neg', [{ role: 'user', text: '다른 말', ts: T0 + 5 }], true), ['커밋해']);
  assert.deepEqual(passing('pass-neg', [], false), [], '일이 끝났다');
  assert.deepEqual(passing('pass-neg', [], true), [], '끝난 뒤에는 다시 나오지 않는다');
  assert.deepEqual(passing('한 번도 안 보낸 세션', [], true), []);
});

// 근거: Claude Code에서 /model, /effort는 답하는 차례를 만들지 않는다 (2026-12-21 실제 채팅에서 확인)
test('모델이나 노력 수준을 바꾼 뒤에 보낸 말은 10초를 기다리지 않는다', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const [cmd, waits] of [['/effort high', false], ['/model opus', false], ['/compact', true]]) {
    const id = `quick-${cmd}`, sent = [], d = { sessions: async () => [{ id, source: 'orca', kind: 'chat', canReply: true, status: 'idle', state: 'done' }], send: async (_, x) => { sent.push(x); } };
    await say(id, cmd, d); t.mock.timers.tick(2000);
    assert.equal((await say(id, '이어서 해줘', d)).queued, waits, cmd);
    assert.deepEqual(sent, waits ? [cmd] : [cmd, '이어서 해줘']);
  }
});
