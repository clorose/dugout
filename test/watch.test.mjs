// 지켜보기: 지켜보던 세션이 일하다 다 쉬면 지켜보는 세션에 마지막 답을 보낸다 (lib/watch.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ko, koRe } from './_ko.mjs';

const ROOT = mkdtempSync(join(tmpdir(), 'dugw-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT;
const { addWatch, removeWatch, watchesOf, hasWatches, checkWatches, busyOf, moveWatches, watchedRooms, roomAnswer, tellRoom, watchedBy } = await import('../lib/watch.mjs');
test.after(() => rmSync(ROOT, { recursive: true, force: true }));

const FILE = join(ROOT, 'watches.json');
const B = { id: 'pty:bbbbbbbb', status: 'idle', state: 'idle', title: '마작' };
const A = st => ({ id: 'orca:a', title: 'earshot 설치', ...st });
// 테스트마다 감시 목록을 비우고 보낸 기록을 새로 만든다 (앞 테스트가 남긴 감시에 기대지 않게)
const fresh = (text = '다 깔렸어.') => { rmSync(FILE, { force: true }); const sent = [], asked = []; return { sent, asked, deps: { detail: async id => { asked.push(id); return { text }; }, say: async (id, t) => { sent.push([id, t]); } } }; };
const stored = () => JSON.parse(readFileSync(FILE, 'utf8'));

// ---------- busyOf ----------
// [L1·EP] README: 일을 다 마칠 때(백그라운드 작업까지 끝날 때) 알린다 → 백그라운드 셸만 돌아도 일하는 중이다
test('백그라운드 셸만 도는 것도 일하는 중으로 본다', () => {
  assert.equal(busyOf({ status: 'idle', state: 'shell' }), true);
  assert.equal(busyOf({ status: 'idle', state: 'done', shell: true }), true);
  assert.equal(busyOf({ status: 'idle', state: 'done' }), false);
});

// [DT] 차례를 도는 중, 허락을 기다리는 중(blocked·waiting)도 아직 끝난 것이 아니다
test('차례를 도는 중과 허락을 기다리는 중은 일하는 중이고, 그냥 쉬는 것은 아니다', () => {
  for (const [s, want] of [[{ status: 'working', state: 'busy' }, true], [{ status: 'idle', state: 'blocked' }, true], [{ status: 'idle', state: 'waiting' }, true], [{ status: 'idle', state: 'idle' }, false], [{ status: 'idle', state: null }, false]]) assert.equal(busyOf(s), want, JSON.stringify(s));
});

// ---------- addWatch · removeWatch · watchesOf · hasWatches ----------
// [L1·EP] 지켜보기를 걸면 그 세션의 목록에 나온다 (다른 세션이 건 것은 안 나온다)
test('지켜보기를 걸면 건 세션의 목록에만 나온다', () => {
  fresh();
  assert.equal(hasWatches(), false); assert.deepEqual(watchesOf(B.id), []);
  addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
  addWatch('tmux:%7', 'orca:z');
  assert.equal(hasWatches(), true);
  const list = watchesOf(B.id);
  assert.equal(list.length, 1);
  assert.match(list[0].id, /^[0-9a-f]{12}$/);
  assert.deepEqual(list, [{ id: list[0].id, subject: 'orca:a', title: 'earshot 설치', once: true, busy: false }]);
  assert.deepEqual(watchesOf('tmux:%7').map(w => [w.subject, w.title, w.once]), [['orca:z', null, true]]);
  assert.deepEqual(watchesOf('orca:a'), [], '지켜봄을 당하는 세션의 목록에는 안 나온다');
});

// [L2·EP·invalid] 걸 수 없는 까닭마다 따로. 거절하면 파일을 만들지 않는다
for (const [name, watcher, subject, why] of [
  ['지켜볼 세션이 비었다', B.id, '', koRe('err.watchPick')], ['지켜보는 세션이 비었다', '', 'orca:a', koRe('err.watchPick')],
  ['세션 ID가 글자가 아니다', B.id, { id: 'orca:a' }, koRe('err.watchPick')], ['자기 자신이다', B.id, B.id, koRe('err.watchSelf')],
]) {
  test(`지켜보기를 걸 수 없다: ${name}`, () => {
    fresh();
    assert.throws(() => addWatch(watcher, subject), why);
    assert.equal(existsSync(FILE), false);
    assert.equal(hasWatches(), false);
  });
}

// [L3·Neg] 같은 세션을 다시 지켜보면 하나만 남고 처음부터 다시 본다
test('같은 세션을 다시 지켜보면 하나만 남고, 일하는 것을 본 기억은 지워진다', async () => {
  const { deps } = fresh();
  addWatch(B.id, 'orca:a');
  await checkWatches([B, A({ status: 'working' })], deps);
  assert.equal(watchesOf(B.id)[0].busy, true);
  addWatch(B.id, 'orca:a', { title: '다시 걸기' });
  assert.deepEqual(watchesOf(B.id).map(w => [w.subject, w.title, w.busy]), [['orca:a', '다시 걸기', false]]);
});

// [L2·BV] 제목은 200자까지만 둔다
test('지켜보는 세션의 제목은 200자까지만 둔다', () => {
  fresh();
  addWatch(B.id, 'orca:200', { title: '가'.repeat(200) }); addWatch(B.id, 'orca:201', { title: '나'.repeat(201) });
  assert.deepEqual(watchesOf(B.id).map(w => w.title), ['가'.repeat(200), '나'.repeat(200)]);
});

// [L3·Neg] 그만 보기는 건 세션만 할 수 있다 (다른 세션 화면에서 온 요청으로 지워지지 않는다)
test('그만 보기는 그 지켜보기를 건 세션의 것만 지운다', () => {
  fresh();
  addWatch(B.id, 'orca:a'); addWatch('tmux:%7', 'orca:a');
  const mine = watchesOf(B.id)[0].id;
  removeWatch('tmux:%7', mine);
  assert.equal(watchesOf(B.id).length, 1, '남의 것은 못 지운다');
  removeWatch(B.id, '없는-id');
  assert.equal(watchesOf(B.id).length, 1);
  removeWatch(B.id, mine);
  assert.deepEqual([watchesOf(B.id).length, watchesOf('tmux:%7').length], [0, 1]);
});

// [L2·EP·invalid] 깨진 파일은 감시가 없는 것으로 읽는다. [Assumption] 파일은 나만 읽게(0600) 쓴다 (구현의 값)
test('감시 파일이 깨졌으면 감시가 없는 것으로 보고, 새로 쓰는 파일은 나만 읽을 수 있다', () => {
  fresh(); mkdirSync(ROOT, { recursive: true });
  writeFileSync(FILE, '[{"id":'); assert.equal(hasWatches(), false);
  writeFileSync(FILE, JSON.stringify({ not: 'a list' })); assert.deepEqual(watchesOf(B.id), []);
  rmSync(FILE); addWatch(B.id, 'orca:a');
  assert.equal(statSync(FILE).mode & 0o777, 0o600);
});

// ---------- checkWatches ----------
// [ST] README: 그 세션이 일을 다 마칠 때 마지막 답을 이 세션에 넣는다. 한 번 알리면 그만 본다
test('일하던 세션이 다 쉬면 한 번 알리고 그만 본다', async () => {
  const { sent, asked, deps } = fresh();
  addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
  assert.throws(() => addWatch(B.id, B.id), koRe('err.watchSelf'));
  await checkWatches([B, A({ status: 'idle', state: 'done' })], deps); // 처음부터 쉬고 있으면 기다린다
  assert.equal(sent.length, 0);
  await checkWatches([B, A({ status: 'idle', state: 'done', shell: true })], deps); // 셸이 돈다
  assert.equal(sent.length, 0);
  await checkWatches([B, A({ status: 'working', state: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle', state: 'done' })], deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], B.id);
  assert.match(sent[0][1], /earshot 설치/); assert.match(sent[0][1], /다 깔렸어/);
  assert.deepEqual(watchesOf(B.id), []);
  assert.deepEqual(asked, ['orca:a'], '마지막 답은 끝났을 때 한 번만 읽는다');
  await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps);
  assert.equal(sent.length, 1, '한 번 알린 뒤에는 다시 알리지 않는다');
});

// [ST] 끝날 때마다 보기(once: false), 닫히면 알리고 그만, 그만 보기
test('끝날 때마다 보기, 닫히면 알리고 그만, 그만 보기', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a', { once: false });
  await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps);
  await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps);
  assert.equal(sent.length, 2);
  await checkWatches([B], deps); // 지켜보던 세션이 닫혔다
  assert.equal(sent.length, 3);
  assert.match(sent.at(-1)[1], koRe('watch.closedMsg'));
  assert.equal(watchesOf(B.id).length, 0);
  addWatch(B.id, 'orca:a'); removeWatch(B.id, watchesOf(B.id)[0].id);
  assert.equal(watchesOf(B.id).length, 0);
});

// [L3·Neg] 끝날 때마다 보기여도, 쉬는 채로 있는 동안에는 다시 알리지 않는다
test('끝날 때마다 보기여도 쉬는 채로 있으면 다시 알리지 않는다', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a', { once: false });
  await checkWatches([B, A({ status: 'working' })], deps);
  for (let i = 0; i < 3; i++) await checkWatches([B, A({ status: 'idle' })], deps);
  assert.equal(sent.length, 1);
  assert.deepEqual(watchesOf(B.id).map(w => [w.once, w.busy]), [[false, false]]);
});

// [L3·Neg] README: 일을 "다" 마칠 때 알린다 → 허락을 기다리며 멈춘 것은 끝난 것이 아니다
test('지켜보던 세션이 허락을 기다리며 멈춘 동안에는 끝났다고 알리지 않는다', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a');
  await checkWatches([B, A({ status: 'working', state: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle', state: 'blocked' })], deps);
  await checkWatches([B, A({ status: 'idle', state: 'waiting' })], deps);
  assert.deepEqual([sent.length, watchesOf(B.id).length], [0, 1]);
  await checkWatches([B, A({ status: 'idle', state: 'done' })], deps);
  assert.equal(sent.length, 1);
});

// [L3·Neg] 구현 주석: 지켜보는 쪽(B)이 닫히면 알릴 곳이 없으니 그냥 지운다
test('지켜보는 세션이 닫히면 아무에게도 알리지 않고 지운다', async () => {
  const { sent, asked, deps } = fresh();
  addWatch(B.id, 'orca:a'); addWatch('tmux:%7', 'orca:a');
  await checkWatches([A({ status: 'working' }), { id: 'tmux:%7', status: 'idle' }], deps);
  assert.deepEqual([sent, asked], [[], []]);
  assert.deepEqual(stored().map(w => w.watcher), ['tmux:%7'], '닫힌 세션이 건 것만 지운다');
});

// [L3·Neg] 감시가 없으면 아무것도 읽거나 보내지 않는다
test('지켜보는 것이 없으면 답을 읽지도 보내지도 않는다', async () => {
  const { sent, asked, deps } = fresh();
  await checkWatches([B, A({ status: 'idle' })], deps);
  assert.deepEqual([sent, asked, existsSync(FILE)], [[], [], false]);
});

// [L1·EP] 지켜보던 세션이 일하는 것을 보기 전에 닫혀도 닫혔다고 알린다
test('지켜보던 세션이 일하기 전에 닫혀도 닫혔다고 알리고 그만 본다', async () => {
  const { sent, asked, deps } = fresh();
  addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
  await checkWatches([B], deps);
  assert.deepEqual(sent, [[B.id, ko('watch.closedMsg', { title: 'earshot 설치' })]]);
  assert.deepEqual([asked, watchesOf(B.id)], [[], []], '닫힌 세션의 답은 읽지 않는다');
});

// [Seq] 구현 주석: 못 보내면 다음에 다시 → 보내기가 실패하면 감시가 남고, 다음에 성공하면 그때 그만 본다
test('알림을 못 보내면 감시를 남겨 두었다가 다음에 다시 보낸다', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a');
  await checkWatches([B, A({ status: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle' })], { ...deps, say: async () => { throw new Error('터미널 데몬이 대답하지 않습니다'); } });
  assert.deepEqual([sent.length, watchesOf(B.id).map(w => w.busy)], [0, [true]]);
  await checkWatches([B, A({ status: 'idle' })], deps);
  assert.deepEqual([sent.length, watchesOf(B.id)], [1, []]);
});

// [L2·EP·invalid] 마지막 답을 못 읽거나 답이 없어도 끝났다는 것은 알린다
test('마지막 답을 못 읽으면 답 없이 끝났다고만 알린다', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
  await checkWatches([B, A({ status: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle' })], { ...deps, detail: async () => { throw new Error('기록을 못 읽음'); } });
  assert.deepEqual(sent, [[B.id, ko('watch.doneMsg', { title: 'earshot 설치' })]]);
});
test('마지막 답이 비어 있으면 답 없이 끝났다고만 알린다', async () => {
  for (const d of [{ text: '  \n ' }, { text: null }, null]) {
    const { sent, deps } = fresh();
    addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
    await checkWatches([B, A({ status: 'working' })], deps);
    await checkWatches([B, A({ status: 'idle' })], { ...deps, detail: async () => d });
    assert.deepEqual(sent, [[B.id, ko('watch.doneMsg', { title: 'earshot 설치' })]], JSON.stringify(d));
  }
});

// [L2·BV] 마지막 답은 2000자까지만 넣는다 (받는 세션의 입력에 통째로 들어가므로)
test('마지막 답은 2000자까지 그대로 넣고 2001자부터 줄인다', async () => {
  const body = async text => { const { sent, deps } = fresh(text); addWatch(B.id, 'orca:a'); await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps); return sent[0][1].split(`${ko('watch.lastAnswer')}\n`)[1]; };
  assert.equal(await body('가'.repeat(2000)), '가'.repeat(2000));
  assert.equal(await body('가'.repeat(2001)), '가'.repeat(2000) + '…');
});

// [Prio] 알림에 적는 이름: 걸 때 적은 제목 → 그 세션의 제목 → 세션 ID. 닫혔을 때는 제목 → 세션 ID
test('알림에는 걸 때 적은 제목을, 없으면 그 세션의 제목을, 그것도 없으면 세션 ID를 적는다', async () => {
  const name = async (title, s) => { const { sent, deps } = fresh(); addWatch(B.id, 'orca:a', { title }); await checkWatches([B, { id: 'orca:a', status: 'working' }], deps); await checkWatches(s ? [B, s] : [B], deps); return sent[0][1].match(/: (.*)/)[1]; };
  assert.equal(await name('내가 적은 제목', A({ status: 'idle' })), '내가 적은 제목');
  assert.equal(await name(null, A({ status: 'idle' })), 'earshot 설치');
  assert.equal(await name(null, { id: 'orca:a', status: 'idle' }), 'orca:a');
  assert.equal(await name('내가 적은 제목', null), '내가 적은 제목');
  assert.equal(await name(null, null), 'orca:a');
});

// [Pair] README: 붙은 기기의 세션도 된다. 한 세션을 여럿이 지켜보면 모두에게 알린다
test('한 세션을 두 세션이 지켜보면 둘 다에게 알리고, 붙은 기기의 세션도 똑같이 된다', async () => {
  const { sent, asked, deps } = fresh('배포 끝');
  const far = { id: 'p:win:pty:a1b2c3d4', title: 'WSL 빌드' }, C = { id: 'tmux:%7', status: 'idle' };
  addWatch(B.id, far.id); addWatch(C.id, far.id);
  await checkWatches([B, C, { ...far, status: 'working' }], deps);
  await checkWatches([B, C, { ...far, status: 'idle' }], deps);
  assert.deepEqual(sent.map(x => x[0]), [B.id, C.id]);
  assert.ok(sent.every(x => x[1] === `${ko('watch.doneMsg', { title: 'WSL 빌드' })}\n${ko('watch.lastAnswer')}\n배포 끝`));
  assert.deepEqual(asked, [far.id, far.id]);
  assert.equal(hasWatches(), false);
});

// [Seq] 알림을 보내는 사이에 새로 건 감시는 사라지지 않는다 (보낸 뒤 파일을 통째로 덮어쓰지 않는다)
test('알림을 보내는 사이에 새로 건 지켜보기는 남는다', async () => {
  const { sent, deps } = fresh();
  addWatch(B.id, 'orca:a');
  await checkWatches([B, A({ status: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle' })], { ...deps, say: async (id, t) => { sent.push([id, t]); addWatch(B.id, 'orca:새로-건-것', { title: '도중에 건 것' }); } });
  assert.equal(sent.length, 1);
  assert.deepEqual(watchesOf(B.id).map(w => [w.subject, w.title]), [['orca:새로-건-것', '도중에 건 것']]);
});

// ---------- lycao 채널 ----------
test('채널도 지켜보고 지켜볼 수 있다: 일하는 중과 뒤에서 도는 명령을 구분해 알려 주고, 채널에는 받은 함으로 넣는다', async () => {
  const { createRoom, saveState, loadState, appendHistory, listInbox } = await import('../lib/room.mjs');
  fresh(); const mk = id => { const dir = join(ROOT, id); createRoom(dir, { title: id, cwd: ROOT, mode: 'solo', with: 'claude' }); return dir; };
  const a = mk('room-a'), b = mk('room-b'); appendHistory(a, [], { kind: 'ai', id: 'claude', text: '마지막 답' });
  addWatch('room-b', 'room-a'); addWatch('room-b', '../밖'); addWatch('room-b', 'pty:1');
  const st = o => { saveState(a, { ...loadState(a), ...o }); return watchedRooms().find(r => r.id === 'room-a'); };
  assert.deepEqual(watchedRooms().map(r => r.id).sort(), ['room-a', 'room-b'], '채널이 아닌 것과 폴더 밖은 뺀다');
  removeWatch('room-b', watchesOf('room-b').find(w => w.subject === '../밖').id); // 남겨 두면 닫힌 대화로 보고 바로 알린다
  writeFileSync(join(a, 'room.lock'), String(process.pid));
  assert.equal(st({ status: 'running' }).status, 'working'); assert.deepEqual([st({ status: 'idle', tasks: [{ what: '빌드' }] }).status, busyOf(watchedRooms().find(r => r.id === 'room-a'))], ['idle', true]);
  const ran = [], check = () => checkWatches([...watchedRooms(), { id: 'pty:1', status: 'idle' }], { detail: async id => roomAnswer(id), say: async (id, t) => tellRoom(id, t, d => ran.push(d)) });
  await check(); assert.deepEqual(ran, []); st({ tasks: [] }); await check();
  assert.deepEqual(ran, [b]); assert.match(listInbox(b)[0].text, /room-a[\s\S]*마지막 답/); assert.equal(roomAnswer('../밖'), null); assert.equal(tellRoom('..', 'x'), false);
});
test('대화를 옮기면 걸어 둔 것과 걸려 있던 것이 따라가고, 자기를 지켜보게 된 것은 버린다', () => {
  fresh(); addWatch('orca:a', 'orca:b'); addWatch('orca:c', 'orca:a'); addWatch('orca:a', 'room-new'); moveWatches('orca:a', 'room-new');
  assert.deepEqual(stored().map(w => [w.watcher, w.subject]), [['room-new', 'orca:b'], ['orca:c', 'room-new']]);
});

// ---------- watchedBy ----------
// [L1·EP][L3·Neg] 이 채팅이 끝나기를 기다리는 대화가 한 줄씩, 할 일과 함께 나온다. 이 채팅이 기다리는 것은 안 나온다
test('보는 중: 기다리는 대화마다 한 줄이고 할 일이 함께 나온다', () => {
  fresh();
  const room = (id, st) => { mkdirSync(join(ROOT, id), { recursive: true }); writeFileSync(join(ROOT, id, 'state.json'), JSON.stringify({ version: 2, mode: 'solo', cwd: ROOT, members: [{ id: 'codex', cli: 'codex', label: 'Codex' }], ...st })); writeFileSync(join(ROOT, id, 'history.jsonl'), ''); };
  room('seen-me', { title: '로그인 API' }); room('seen-ui', { title: '로그인 화면' }); room('seen-coach', { title: '코치', coach: 'alpha' });
  assert.deepEqual(watchedBy('seen-me'), []);
  addWatch('seen-ui', 'seen-me', { task: '화면에 연결하기' }); addWatch('seen-ui', 'seen-me', { task: '커밋하기', check: { push: false } });
  addWatch('seen-coach', 'seen-me', { task: '머지하기', check: { push: false } }); addWatch('tmux:%7', 'seen-me'); addWatch('seen-me', 'orca:z', { task: '내가 기다리는 것' });
  assert.deepEqual(watchedBy('seen-me'), [
    { id: 'seen-ui', tasks: ['화면에 연결하기', '커밋하기'], title: '로그인 화면', cli: 'codex', label: 'Codex' },
    { id: 'seen-coach', tasks: ['머지하기'], title: '코치', cli: 'codex', label: 'Codex', coach: true },
    { id: 'tmux:%7', tasks: [] },
  ]);
  assert.deepEqual(watchedBy('seen-ui'), []); fresh();
});

// ---------- 턴 수 ----------
// [Reg] 1턴만 보라고 했는데 백그라운드 작업이 도는 동안 끝나지 않던 버그
test('턴 수를 정하면 답이 그만큼 끝났을 때 백그라운드 작업이 남아 있어도 알리고 끝낸다', async () => {
  const { createRoom, saveState, loadState, loadHistory, appendHistory } = await import('../lib/room.mjs');
  for (const turns of [1, 2]) {
    const { sent, deps } = fresh(), id = `turn-a${turns}`, me = `turn-b${turns}`, mk = x => { const dir = join(ROOT, x); createRoom(dir, { title: x, cwd: ROOT, mode: 'solo', with: 'claude' }); return dir; }, a = mk(id); mk(me);
    const ai = text => appendHistory(a, loadHistory(a), { kind: 'ai', id: 'claude', text }), check = () => checkWatches(watchedRooms(), { ...deps, ask: async () => ({ text: '깨움', stay: false, open: false }) });
    ai('지켜보기 전의 답'); await new Promise(r => setTimeout(r, 5)); addWatch(me, id, { task: '', turns }); await new Promise(r => setTimeout(r, 5));
    writeFileSync(join(a, 'room.lock'), String(process.pid)); saveState(a, { ...loadState(a), status: 'running', tasks: [{ what: '시험' }] });
    await check(); assert.deepEqual([sent.length, watchesOf(me)[0].done], [0, 0], '지켜보기 전의 답은 세지 않는다');
    for (let i = 1; i <= turns; i++) { assert.equal(sent.length, 0); ai(`답 ${i}`); await check(); if (i < turns) assert.deepEqual(watchesOf(me).map(w => [w.done, w.turns]), [[i, turns]]); }
    assert.deepEqual(sent, [[me, '깨움']]); assert.deepEqual(watchesOf(me), []); await check(); assert.equal(sent.length, 1);
  }
});
// [Fault] 답 없이 오류로 끝난 턴도 센다. 답 뒤에 오는 끝 표시는 같은 턴이다
test('답 없이 끝난 턴도 한 턴으로, 답과 끝 표시는 합쳐 한 턴으로 센다', async () => {
  const { createRoom, loadHistory, appendHistory } = await import('../lib/room.mjs');
  const { sent, deps } = fresh(), a = join(ROOT, 'turn-e'), add = e => appendHistory(a, loadHistory(a), e); for (const x of ['turn-e', 'turn-f']) createRoom(join(ROOT, x), { title: x, cwd: ROOT, mode: 'solo', with: 'claude' });
  addWatch('turn-f', 'turn-e', { task: '', turns: 2 }); await new Promise(r => setTimeout(r, 5)); const check = () => checkWatches(watchedRooms(), { ...deps, ask: async () => ({ text: '깨움' }) });
  add({ kind: 'user', text: '해 줘' }); add({ kind: 'ai', id: 'claude', text: '답' }); add({ kind: 'end', status: 'error', text: '오류' }); await check(); assert.deepEqual([sent.length, watchesOf('turn-f')[0].done], [0, 1]);
  add({ kind: 'user', text: '또' }); add({ kind: 'end', status: 'aborted', text: '중단' }); await check(); assert.equal(sent.length, 1);
});
// [ST] 열린 세션: 일하는 중이나 허락을 기다리는 중에는 세지 않고, 같은 답을 두 번 세지 않는다
test('열린 세션도 답이 바뀔 때마다 한 턴으로 세고, 셸이 돌아도 끝낸다', async () => {
  const { sent, deps } = fresh(), t = Date.now(), at = (ts, st = {}) => checkWatches([B, A({ status: 'idle', state: 'done', reply: { ts }, ...st })], deps); addWatch(B.id, 'orca:a', { turns: 2 });
  await at(t - 1000); await at(t + 1000, { status: 'working' }); await at(t + 1000, { state: 'blocked' }); assert.equal(watchesOf(B.id)[0].done, 0);
  await at(t + 2000, { shell: true }); await at(t + 2000, { shell: true }); assert.deepEqual([sent.length, watchesOf(B.id)[0].done], [0, 1]); await at(t + 3000, { shell: true }); assert.equal(sent.length, 1); assert.deepEqual(watchesOf(B.id), []);
});
