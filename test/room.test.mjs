// 방 저장소: 데이터 폴더 고르기, 방 만들기, 잠금, 기록, 대기 중인 말, 결론 정리 요청 (AI를 부르지 않는다)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-room-')), root = join(tmp, 'root'), work = join(tmp, 'work');
for (const d of [root, work]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root });
const R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

let seq = 0;
const blank = () => { const dir = join(root, `blank-${++seq}`); mkdirSync(dir); return dir; }; // 빈 방 폴더
const room = (opts = {}) => { const dir = join(root, `room-${++seq}`); R.createRoom(dir, { cwd: work, ...opts }); return dir; };
const at = (t, now) => t.mock.timers.enable({ apis: ['Date'], now });
// 내가 띄운 자식 프로세스만 쓴다. sleeper = 살아 있는 남의 pid, deadPid = 이미 끝난 pid
async function sleeper(t) {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(c, 'spawn');
  t.after(async () => { if (c.exitCode === null && c.signalCode === null) { c.kill('SIGKILL'); await once(c, 'exit'); } });
  return c.pid;
}
async function deadPid() { const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' }); await once(c, 'exit'); return c.pid; }

// ---------- 데이터 폴더 (ROOT) ----------
const ROOM = new URL('../lib/room.mjs', import.meta.url).href;
// 임시 홈에서 lib/room.mjs를 새로 읽어 ROOT를 본다. 진짜 홈은 건드리지 않는다
function rootIn(home, env = {}) {
  const clean = { ...process.env, HOME: home };
  for (const k of ['LYCAO_ROOT', 'DUGOUT_ROOT', 'AI_DEBATE_ROOT']) delete clean[k];
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(ROOM)}); process.stdout.write(m.ROOT)`], { env: { ...clean, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const home = (...dirs) => { const h = mkdtempSync(join(tmp, 'home-')); for (const d of dirs) mkdirSync(join(h, d)); return h; };

test('데이터 폴더: 아무것도 없으면 ~/.lycao고, 읽기만 해서는 폴더를 만들지 않는다', () => {
  // [L1·EP] README "방 기록은 ~/.lycao/에 쌓인다" · [L3·Neg] 읽기만 했는데 홈에 폴더가 생기면 안 된다
  const h = home();
  assert.equal(rootIn(h), join(h, '.lycao'));
  assert.deepEqual(readdirSync(h), []);
});

test('데이터 폴더: 예전 ~/.dugout만 있으면 그 폴더를 그대로 쓴다', () => {
  // [L2·EP] README "이름을 바꾸기 전(dugout)부터 쓰던 ~/.dugout/이 있으면 그 폴더를 그대로 쓴다"
  const h = home('.dugout');
  assert.equal(rootIn(h), join(h, '.dugout'));
  assert.deepEqual(readdirSync(h), ['.dugout']);
});

test('데이터 폴더: ~/.lycao와 ~/.dugout이 둘 다 있으면 ~/.lycao를 쓴다', () => {
  // [DT] ARCHITECTURE "~/.dugout/이 있고 ~/.lycao/이 없으면 ~/.dugout/을 그대로 쓴다" → 둘 다 있으면 새 폴더
  const h = home('.dugout', '.lycao');
  assert.equal(rootIn(h), join(h, '.lycao'));
});

test('데이터 폴더: 환경 변수는 LYCAO_ROOT → DUGOUT_ROOT → AI_DEBATE_ROOT 순으로 따른다', async t => {
  // [Prio] ARCHITECTURE "LYCAO_ROOT (하위 호환: DUGOUT_ROOT, AI_DEBATE_ROOT)". 홈에 예전 폴더가 있어도 환경 변수가 먼저다
  const h = home('.dugout');
  const rows = [
    ['셋 다 있으면 LYCAO_ROOT', { LYCAO_ROOT: '/x/lycao', DUGOUT_ROOT: '/x/dugout', AI_DEBATE_ROOT: '/x/ai' }, '/x/lycao'],
    ['LYCAO_ROOT가 없으면 DUGOUT_ROOT', { DUGOUT_ROOT: '/x/dugout', AI_DEBATE_ROOT: '/x/ai' }, '/x/dugout'],
    ['AI_DEBATE_ROOT만 있으면 그것', { AI_DEBATE_ROOT: '/x/ai' }, '/x/ai'],
  ];
  for (const [name, env, want] of rows) await t.test(name, () => assert.equal(rootIn(h, env), want));
});

test('데이터 폴더: 더 예전 ~/.ai-debate는 ~/.dugout으로 옮기고 옛 경로는 링크로 남긴다', () => {
  // [Assumption] 문서에는 없고 lib/room.mjs 주석에만 있는 이전 절차다. 옮긴 뒤에도 옛 경로로 방 기록이 읽혀야 한다
  const h = home('.ai-debate');
  writeFileSync(join(h, '.ai-debate', 'note.txt'), '옛 방 기록');
  assert.equal(rootIn(h), join(h, '.dugout'));
  assert.equal(readFileSync(join(h, '.dugout', 'note.txt'), 'utf8'), '옛 방 기록');
  assert.ok(lstatSync(join(h, '.ai-debate')).isSymbolicLink());
  assert.equal(readFileSync(join(h, '.ai-debate', 'note.txt'), 'utf8'), '옛 방 기록');
});

// ---------- 최근에 바뀐 방 표시 (.index) ----------
test('방에 무언가 쓰면 .index에 그 방 표시가 남는다', async t => {
  // [Inv] ARCHITECTURE "방에 무언가 쓰면 touchRoom이 <ROOT>/.index/에 표시를 남긴다". 쓰는 함수마다 확인한다
  const writes = {
    saveState: dir => R.saveState(dir, R.loadState(dir)),
    appendHistory: dir => R.appendHistory(dir, [], { kind: 'user', text: '랭킹 기준을 정하자' }),
    postToInbox: dir => R.postToInbox(dir, '캐시 만료는?'),
    postTask: dir => R.postTask(dir, { op: 'doc', writer: 'claude' }),
    markSeen: dir => R.markSeen(dir),
  };
  for (const [name, write] of Object.entries(writes)) await t.test(name, () => {
    const dir = room(), mark = join(R.INDEX, dir.split('/').pop());
    rmSync(mark, { force: true });
    write(dir);
    assert.ok(existsSync(mark), `${name} 뒤에 표시가 없다`);
  });
});

test('데이터 폴더 밖의 폴더에 쓴 것은 .index에 표시하지 않는다', () => {
  // [L3·Neg] 표시는 <ROOT>/<방 ID> 폴더에만 남긴다. 밖의 폴더 이름이 목록에 섞이면 대시보드가 없는 방을 읽는다
  const out = join(tmp, 'outside', 'stray-room'); mkdirSync(out, { recursive: true });
  const before = existsSync(R.INDEX) ? readdirSync(R.INDEX) : [];
  R.appendHistory(out, [], { kind: 'user', text: '밖에서 쓴 글' });
  R.postToInbox(out, '밖에서 보낸 말');
  R.markSeen(out);
  assert.deepEqual(existsSync(R.INDEX) ? readdirSync(R.INDEX) : [], before);
});

test('마지막으로 본 시각: 적은 값을 그대로 읽고, 시각을 안 주면 지금이다', t => {
  // [L1·EP] README 방 폴더 "seen(마지막으로 본 시각)"
  const dir = blank();
  R.markSeen(dir, 1_700_000_000_123);
  assert.equal(R.seenAt(dir), 1_700_000_000_123);
  at(t, 1_800_000_000_000);
  R.markSeen(dir);
  assert.equal(R.seenAt(dir), 1_800_000_000_000);
});

test('마지막으로 본 시각: 본 적 없거나 파일이 깨졌으면 0이다', async t => {
  // [L2·EP] [Assumption] 문서에는 값이 없을 때의 규칙이 없다. 0이면 모든 답이 안 본 것으로 남아 놓치지 않는다
  await t.test('seen 파일 없음', () => assert.equal(R.seenAt(blank()), 0));
  await t.test('숫자가 아닌 글', () => { const dir = blank(); writeFileSync(join(dir, 'seen'), '어제'); assert.equal(R.seenAt(dir), 0); });
});

// ---------- 프로세스와 잠금 ----------
test('살아 있는 프로세스만 살아 있다고 본다', async t => {
  // [DT] 잠금 판정의 바탕. 자식 프로세스는 이 테스트가 띄운 것만 쓴다
  const live = await sleeper(t), dead = await deadPid();
  await t.test('이 테스트 프로세스', () => assert.equal(R.alive(process.pid), true));
  await t.test('내가 띄워 둔 자식', () => assert.equal(R.alive(live), true));
  await t.test('이미 끝난 자식', () => assert.equal(R.alive(dead), false));
  for (const [name, pid] of [['0', 0], ['null', null], ['undefined', undefined], ['NaN', NaN]]) await t.test(`pid가 ${name}`, () => assert.equal(R.alive(pid), false));
});

test('잠금: 잡으면 room.lock에 내 pid가 남고, 풀면 파일이 없어진다', () => {
  // [L1·EP] README "한 방에서 토론을 돌리는 프로세스는 하나다(room.lock)"
  const dir = blank();
  assert.equal(R.lockHolder(dir), null);
  assert.equal(R.acquireLock(dir), true);
  assert.equal(readFileSync(join(dir, 'room.lock'), 'utf8'), String(process.pid));
  assert.equal(R.lockHolder(dir), process.pid);
  R.releaseLock(dir);
  assert.ok(!existsSync(join(dir, 'room.lock')));
  assert.equal(R.lockHolder(dir), null);
});

test('잠금: 살아 있는 다른 프로세스가 쥐고 있으면 못 잡고, 그 잠금을 풀지도 못한다', async t => {
  // [L3·Neg] 한 방에 토론 프로세스가 둘이 되면 같은 기록에 둘이 쓴다
  const dir = blank(), other = await sleeper(t);
  writeFileSync(join(dir, 'room.lock'), String(other));
  assert.equal(R.lockHolder(dir), other);
  assert.equal(R.acquireLock(dir), false);
  R.releaseLock(dir);
  assert.equal(readFileSync(join(dir, 'room.lock'), 'utf8'), String(other), '남의 잠금은 그대로여야 한다');
});

test('잠금: 죽은 프로세스가 남긴 잠금은 넘겨받는다', async () => {
  // [L2·EP] 토론 프로세스가 죽어도 방이 영영 잠기지 않아야 한다
  const dir = blank();
  writeFileSync(join(dir, 'room.lock'), String(await deadPid()));
  assert.equal(R.lockHolder(dir), null);
  assert.equal(R.acquireLock(dir), true);
  assert.equal(readFileSync(join(dir, 'room.lock'), 'utf8'), String(process.pid));
});

test('잠금: 풀고 나면 다시 잡을 수 있다', () => {
  // [ST] 잡기 → 풀기 → 잡기. 방은 대기 상태로 돌아갔다가 다음 메시지에 다시 돈다
  const dir = blank();
  assert.equal(R.acquireLock(dir), true); R.releaseLock(dir);
  assert.equal(R.acquireLock(dir), true);
  assert.equal(R.lockHolder(dir), process.pid);
});

// ---------- 방 ID ----------
test('방 ID: 만든 날짜(이 컴퓨터의 날짜)와 제목으로 짓는다', t => {
  // [L1·EP] 사용자가 정한 것: 시각은 빼고 날짜와 제목만 적는다
  at(t, +new Date(2026, 0, 2, 3, 4, 59));
  assert.equal(R.newRoomId('결제 모듈 리뷰'), '2026-01-02-결제-모듈-리뷰');
  assert.equal(R.newRoomId('redis vs memcached, 세션 저장소'), '2026-01-02-redis-vs-memcached-세션-저장소');
});

test('방 ID: 제목이 없거나 글자가 하나도 없으면 room으로 짓는다', async t => {
  // [L2·EP] README "새 방은 이름·첫 메시지 모두 비워도 된다"
  at(t, +new Date(2026, 0, 3, 0, 0));
  for (const [name, title] of [['undefined', undefined], ['null', null], ['빈 글', ''], ['기호뿐', '!!! ???']]) await t.test(name, () => assert.equal(R.newRoomId(title), '2026-01-03-room'));
});

test('방 ID: 제목은 40자까지만 쓴다', async t => {
  // [L2·BV] 40자 / 41자
  at(t, +new Date(2026, 0, 4, 0, 0));
  await t.test('40자는 그대로', () => assert.equal(R.newRoomId('가'.repeat(40)), `2026-01-04-${'가'.repeat(40)}`));
  await t.test('41자는 40자로 자른다', () => assert.equal(R.newRoomId('나'.repeat(41)), `2026-01-04-${'나'.repeat(40)}`));
});

test('방 ID: 제목에 경로 글자가 있어도 데이터 폴더 바로 아래에 생긴다', async t => {
  // [L3·Neg] 제목은 사용자가 쓴 글이다. ID가 다른 폴더를 가리키면 방이 엉뚱한 곳에 생긴다
  at(t, +new Date(2026, 0, 5, 0, 0));
  for (const title of ['../../etc/passwd', '/tmp/x', '..', 'a/../../b', '.index']) await t.test(title, () => {
    const id = R.newRoomId(title);
    assert.doesNotMatch(id, /[/\\.]/);
    assert.equal(dirname(join(root, id)), root);
  });
});

test('방 ID: 같은 날 같은 제목으로 또 만들면 번호가 붙어 겹치지 않는다', t => {
  // [Inv] 방 = 폴더 하나. 같은 ID가 두 번 나오면 두 방이 한 폴더에 섞인다
  at(t, +new Date(2026, 0, 6, 0, 0));
  const ids = [];
  for (let i = 0; i < 3; i++) { const id = R.newRoomId('캐시 설계'); mkdirSync(join(root, id)); ids.push(id); }
  assert.deepEqual(ids, ['2026-01-06-캐시-설계', '2026-01-06-캐시-설계-2', '2026-01-06-캐시-설계-3']);
  const first = R.newRoomId(''); mkdirSync(join(root, first));
  assert.deepEqual([first, R.newRoomId('')], ['2026-01-06-room', '2026-01-06-room-2']);
});

// ---------- 방 상태 ----------
test('상태 저장: 저장한 것을 그대로 읽고, 실행용 어댑터는 파일에 넣지 않으며 임시 파일을 남기지 않는다', () => {
  // [L1·EP] 왕복 · [L3·Neg] adapter(함수 묶음)는 저장 대상이 아니고, 넘긴 객체는 바뀌지 않아야 토론 프로세스가 계속 쓴다
  const dir = blank(), adapter = { turn() {} };
  const state = { version: 2, title: '랭킹', members: [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'opus', sessionId: 's-1', adapter }], votes: { claude: 'agree' } };
  R.saveState(dir, state);
  assert.deepEqual(R.loadState(dir), { version: 2, title: '랭킹', members: [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'opus', sessionId: 's-1' }], votes: { claude: 'agree' } });
  assert.equal(state.members[0].adapter, adapter);
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('상태 읽기: 파일이 없거나 깨졌으면 null이다', async t => {
  // [L2·EP] [Assumption] 문서에는 없다. 방이 아닌 폴더를 읽어도 던지지 않게 지금 동작을 고정한다
  await t.test('state.json 없음', () => assert.equal(R.loadState(blank()), null));
  await t.test('반쯤 쓴 JSON', () => { const dir = blank(); writeFileSync(join(dir, 'state.json'), '{"title": "랭'); assert.equal(R.loadState(dir), null); });
});

test('방인지: history.jsonl이 있는 폴더만 방이다', () => {
  // [DT] README 방 폴더 "history.jsonl(대화 원본)"
  assert.equal(R.isRoom(room()), true);
  assert.equal(R.isRoom(blank()), false);
  assert.equal(R.isRoom(join(root, '없는-방')), false);
});

// ---------- 참가자 자리 ----------
test('참가자 만들기: "CLI:모델"에서 ID·이름·모델을 정한다', async t => {
  // [L1·EP] README "참가자는 자리 단위다 … 자리마다 모델을 따로 정한다"
  await t.test('모델 있음', () => assert.deepEqual(R.makeMember('claude:opus', true), { id: 'claude', cli: 'claude', label: 'Claude', model: 'opus', base: true, sessionId: null }));
  await t.test('모델 없음', () => assert.deepEqual(R.makeMember('codex', false), { id: 'codex', cli: 'codex', label: 'Codex', model: null, base: false, sessionId: null }));
  // [L2·EP] 모델 이름에 ":"와 "/"가 들어 있어도 첫 ":"에서만 나눈다
  await t.test('모델 이름에 : 와 /', () => assert.equal(R.makeMember('glm:zai-coding-plan/glm-5:free', true).model, 'zai-coding-plan/glm-5:free'));
});

test('참가자 만들기: 같은 CLI가 이미 있으면 -2, -3 번호를 붙이고 쓴 ID를 기억한다', () => {
  // [L1·EP] README "참가자 ID는 claude, claude-2…, 이름은 Claude 1, Claude 2…"
  const taken = new Set(['claude']);
  const second = R.makeMember('claude:sonnet', true, taken), third = R.makeMember('claude', true, taken);
  assert.deepEqual([second.id, second.label, third.id, third.label], ['claude-2', 'Claude 2', 'claude-3', 'Claude 3']);
  assert.deepEqual([...taken], ['claude', 'claude-2', 'claude-3']);
});

test('참가자 만들기: 등록되지 않은 CLI는 오류다', () => {
  // [L2·EP·invalid]
  const taken = new Set();
  assert.throws(() => R.makeMember('bard:pro', true, taken), koRe('err.adapterUnknown', { name: 'bard' }));
  assert.equal(taken.size, 0, '실패한 참가자의 ID를 쓴 것으로 치면 안 된다');
});

test('의장 만들기: 토론자와 다른 자리(chair)로 만들고, 모르는 CLI는 오류다', () => {
  // [L1·EP] README "의장은 토론하지 않고 진행만 하는 자리다 … 세션이 따로" · [L2·EP·invalid]
  assert.deepEqual(R.makeChair('claude:opus'), { id: 'chair', cli: 'claude', label: '의장', model: 'opus', sessionId: null });
  assert.deepEqual(R.makeChair('codex'), { id: 'chair', cli: 'codex', label: '의장', model: null, sessionId: null });
  assert.throws(() => R.makeChair('bard'), koRe('err.adapterUnknown', { name: 'bard' }));
});

test('이름 다시 붙이기: 같은 CLI가 여럿이면 ID의 번호로 부르고, 혼자면 번호를 뗀다', async t => {
  // [DT] README "이름은 Claude 1, Claude 2…". 번호는 자리 순서가 아니라 ID에서 온다 (기록의 이름과 어긋나지 않게)
  const named = ids => { const ms = ids.map(id => ({ id, cli: id.replace(/-\d+$/, '') })); R.relabel(ms); return ms.map(m => m.label); };
  await t.test('Claude 둘과 Codex 하나', () => assert.deepEqual(named(['claude', 'claude-2', 'codex']), ['Claude 1', 'Claude 2', 'Codex']));
  await t.test('claude가 나가고 claude-2만 남음', () => assert.deepEqual(named(['claude-2', 'codex']), ['Claude', 'Codex']));
  await t.test('claude-2와 claude-3이 남음', () => assert.deepEqual(named(['claude-3', 'claude-2']), ['Claude 3', 'Claude 2']));
  await t.test('cli가 없는 예전 방', () => { const ms = [{ id: 'codex' }, { id: 'claude' }]; R.relabel(ms); assert.deepEqual(ms.map(m => m.label), ['Codex', 'Claude']); });
});

// ---------- 방 만들기 ----------
test('방 만들기: 기본은 Claude와 Codex의 토론, 최대 6라운드, 맨 앞이 먼저 말한다', () => {
  // [L1·EP] README "기본 참가자는 Claude Code와 Codex", "--max-rounds … (기본 6)", "방을 만들 때 고른 순서가 말하는 순서"
  const dir = join(root, 'default-room');
  const st = R.createRoom(dir, { cwd: work, title: '랭킹 기준' });
  assert.deepEqual([st.mode, st.maxRounds, st.first, st.chair, st.status, st.proposal, st.lang, st.title, st.cwd], ['debate', 6, 'claude', null, 'idle', null, null, '랭킹 기준', work]);
  assert.deepEqual(st.members.map(m => [m.id, m.label, m.model, m.base]), [['claude', 'Claude', null, true], ['codex', 'Codex', null, true]]);
  assert.deepEqual(st.votes, {});
  // 부작용: README의 방 폴더 구성
  assert.deepEqual(readdirSync(dir).sort(), ['control', 'history.jsonl', 'inbox', 'state.json', 'transcript.md']);
  assert.equal(readFileSync(join(dir, 'history.jsonl'), 'utf8'), '');
  assert.match(readFileSync(join(dir, 'transcript.md'), 'utf8'), koRe('md.head', { title: ': 랭킹 기준', members: 'Claude, Codex' }));
  assert.deepEqual(R.loadState(dir), JSON.parse(JSON.stringify(st)));
  assert.deepEqual(R.loadHistory(dir), []);
});

test('방 만들기: 같은 CLI를 모델을 달리해 여러 명 넣는다', () => {
  // [L1·EP] README `--with claude:opus,claude:sonnet,codex` "같은 CLI 여러 명 (Claude 1, Claude 2)". 쉼표 옆 공백은 무시한다
  const st = R.loadState(room({ with: 'claude:opus, claude:sonnet ,codex' }));
  assert.deepEqual(st.members.map(m => [m.id, m.label, m.model]), [['claude', 'Claude 1', 'opus'], ['claude-2', 'Claude 2', 'sonnet'], ['codex', 'Codex', null]]);
});

test('방 만들기: 먼저 말할 참가자를 정할 수 있다', () => {
  // [L1·EP] README "--first로 바꿀 수 있다"
  assert.equal(R.loadState(room({ first: 'codex' })).first, 'codex');
});

test('방 만들기: 1:1 작업은 AI 하나이고 의장을 두지 않는다', () => {
  // [L1·EP] README "1:1 작업: AI 하나와 일반 대화" · [L3·Neg] 의장은 토론에만 있다. 넘겨도 생기면 안 된다
  const st = R.loadState(room({ mode: 'solo', with: 'codex:gpt-5.1', chair: 'claude' }));
  assert.deepEqual([st.mode, st.chair, st.first], ['solo', null, 'codex']);
  assert.deepEqual(st.members.map(m => [m.id, m.model]), [['codex', 'gpt-5.1']]);
});

test('방 만들기: 토론에 의장을 주면 따로 된 의장 자리가 생긴다', () => {
  // [L1·EP] README "--chair claude:opus"
  const st = R.loadState(room({ chair: 'claude:opus' }));
  assert.deepEqual(st.chair, { id: 'chair', cli: 'claude', label: '의장', model: 'opus', sessionId: null });
  assert.deepEqual(st.members.map(m => m.id), ['claude', 'codex'], '의장은 토론자 목록에 들어가지 않는다');
});

test('방 만들기: 맡은 일은 자리 순서로도, 참가자 ID로도 준다', async t => {
  // [L1·EP] README `--role "claude-2=반대한다…"`, "직접 쓴 할 일은 풀어 쓰지 않고 그대로 들어간다"
  await t.test('자리 순서 (빈 자리는 건너뜀)', () => {
    const st = R.loadState(room({ roles: [null, { name: '', duty: '비용이 얼마나 드는지 따진다' }] }));
    assert.deepEqual(st.members.map(m => m.role), [undefined, { name: '', duty: '비용이 얼마나 드는지 따진다' }]);
  });
  await t.test('참가자 ID', () => {
    const st = R.loadState(room({ with: 'claude,claude,codex', roles: [{ id: 'claude-2', role: { name: '반대', duty: '꼭 해야 하는지 따진다', blind: true } }] }));
    assert.deepEqual(st.members.map(m => m.role), [undefined, { name: '반대', duty: '꼭 해야 하는지 따진다', blind: true }, undefined]);
  });
});

test('방 만들기: 라운드와 제한 시간이 비어 오면 기본값을 쓰고, 글자로 온 숫자는 숫자로 바꾼다', async t => {
  // [L2·EP] README "(기본 6)" · [Assumption] 제한 시간 기본 600초와 빈 값 처리는 문서에 없다 (웹 UI가 빈 값을 보낸다)
  for (const [name, opts, want] of [['빈 글', { maxRounds: '', timeout: '' }, [6, 600]], ['null', { maxRounds: null, timeout: null }, [6, 600]], ['글자 숫자', { maxRounds: '4', timeout: '90' }, [4, 90]]]) {
    await t.test(name, () => { const st = R.loadState(room(opts)); assert.deepEqual([st.maxRounds, st.timeout], want); });
  }
});

test('방 만들기: 최대 라운드와 제한 시간은 1부터 받는다', async t => {
  // [L2·BV] min(1) / min-1(0)
  await t.test('1라운드', () => assert.equal(R.loadState(room({ maxRounds: 1 })).maxRounds, 1));
  await t.test('1초', () => assert.equal(R.loadState(room({ timeout: 1 })).timeout, 1));
});

test('방 만들기: 토론 언어는 en과 compact만 받는다', async t => {
  // [L1·EP] README "--lang en", "--lang compact"
  for (const lang of ['en', 'compact']) await t.test(lang, () => assert.equal(R.loadState(room({ lang })).lang, lang));
});

test('방 만들기: 잘못된 값은 원인마다 다른 오류를 내고 방을 만들지 않는다', async t => {
  // [L2·EP·invalid] 원인이 다르면 따로 본다 · [L3·Neg] 실패한 폴더가 방으로 보이면(history.jsonl) 목록에 빈 방이 뜬다
  const rows = [
    ['모르는 방식', { mode: 'chat' }, koRe('err.unknownMode', { mode: 'chat' })],
    ['토론에 참가자 하나', { with: 'claude' }, koRe('err.debateNeedsTwo')],
    ['1:1 작업에 참가자 둘', { mode: 'solo', with: 'claude,codex' }, koRe('err.soloNeedsOne')],
    ['등록되지 않은 CLI', { with: 'claude,bard' }, koRe('err.adapterUnknown', { name: 'bard' })],
    ['없는 작업 폴더', { cwd: join(tmp, '없는-폴더') }, koRe('err.cwdMissing')],
    ['최대 라운드 0', { maxRounds: 0 }, koRe('err.maxRoundsInt')],
    ['최대 라운드 -1', { maxRounds: -1 }, koRe('err.maxRoundsInt')],
    ['최대 라운드 1.5', { maxRounds: 1.5 }, koRe('err.maxRoundsInt')],
    ['최대 라운드가 글자', { maxRounds: '여섯' }, koRe('err.maxRoundsInt')],
    ['제한 시간 0', { timeout: 0 }, koRe('err.timeoutInt')],
    ['지원하지 않는 언어', { lang: 'ja' }, koRe('err.debateLang', { lang: 'ja' })],
    ['참가자가 아닌 사람이 먼저', { first: 'glm' }, koRe('err.firstNotMember', { first: 'glm' })],
    ['없는 참가자에게 역할', { roles: [{ id: 'glm', role: { name: '', duty: '비용' } }] }, koRe('err.roleNoMember', { id: 'glm' })],
  ];
  for (const [name, opts, why] of rows) await t.test(name, () => {
    const dir = join(root, `bad-${++seq}`);
    assert.throws(() => R.createRoom(dir, { cwd: work, ...opts }), why);
    assert.equal(R.isRoom(dir), false);
    assert.equal(R.loadState(dir), null);
  });
});

// ---------- 대화 기록 ----------
test('기록 쓰기: 시각을 붙여 넘긴 배열과 history.jsonl, transcript.md에 같이 남긴다', t => {
  // [L1·EP] README "history.jsonl(대화 원본), transcript.md(읽기용)" · 부작용 셋(배열, 원본, 읽기용)을 모두 본다
  at(t, 1_765_000_000_000);
  const dir = room(), history = [];
  const e = R.appendHistory(dir, history, { kind: 'user', text: '랭킹은 무슨 기준으로 매길까?' });
  assert.deepEqual(e, { ts: 1_765_000_000_000, kind: 'user', text: '랭킹은 무슨 기준으로 매길까?' });
  assert.deepEqual(history, [e]);
  assert.deepEqual(R.loadHistory(dir), [e]);
  assert.match(readFileSync(join(dir, 'transcript.md'), 'utf8'), new RegExp(`## ${ko('md.user')}\n\n랭킹은 무슨 기준으로 매길까\\?\n$`));
});

test('기록 쓰기: 여러 종류를 섞어 써도 파일에서 읽은 것이 쓴 순서 그대로다', () => {
  // [Inv] 메모리의 기록 = 파일의 기록 (토론 프로세스와 화면이 같은 것을 본다)
  const dir = room(), history = [];
  const entries = [
    { kind: 'user', text: '최근 7일로 하자' },
    { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, text: '7일이면 주말 편차가 큽니다.', proposal: null, vote: null, took: 3 },
    { kind: 'chair', id: 'chair', label: '의장', text: '다음은 Codex 님.' },
    { kind: 'system', event: 'join', who: 'glm', text: 'GLM 님이 들어왔습니다.' },
    { kind: 'end', status: 'consensus', text: '합의', proposal: { id: 1, name: '제안', text: '최근 14일 기준' }, tally: null },
  ];
  for (const e of entries) R.appendHistory(dir, history, e);
  assert.deepEqual(R.loadHistory(dir), history);
  assert.deepEqual(history.map(({ ts, ...e }) => e), entries);
  const md = readFileSync(join(dir, 'transcript.md'), 'utf8');
  for (const s of ['최근 7일로 하자', ko('md.turn', { turn: 1, label: 'Claude' }), '다음은 Codex 님.', 'GLM 님이 들어왔습니다.', '최근 14일 기준']) assert.ok(md.includes(s), s);
});

test('기록 쓰기: 따로 시키지 않으면 화면(stdout)에 찍지 않는다', t => {
  // [L3·Neg] 웹 서버와 봇이 기록을 쓸 때 자기 출력에 대화가 섞이면 안 된다. echo는 터미널 토론만 켠다
  const dir = room(), out = t.mock.method(process.stdout, 'write', () => true);
  R.appendHistory(dir, [], { kind: 'user', text: '조용히 남길 말' });
  const quiet = out.mock.callCount();
  R.appendHistory(dir, [], { kind: 'user', text: '터미널에 보일 말' }, { echo: true });
  const shown = out.mock.calls.map(c => String(c.arguments[0]));
  out.mock.restore();
  assert.equal(quiet, 0);
  assert.equal(shown.length, 1);
  assert.match(shown[0], /터미널에 보일 말/);
});

test('기록 읽기: 파일이 없으면 빈 기록이고, 반쯤 쓰인 줄은 건너뛴다', async t => {
  // [L2·EP] [Assumption] 문서에는 없다. 토론 프로세스가 쓰는 도중에 화면이 읽어도 죽지 않게 지금 동작을 고정한다
  await t.test('history.jsonl 없음', () => assert.deepEqual(R.loadHistory(blank()), []));
  await t.test('마지막 줄이 반쯤 쓰임', () => {
    const dir = room(), history = [];
    R.appendHistory(dir, history, { kind: 'user', text: '온전한 줄' });
    appendFileSync(join(dir, 'history.jsonl'), '{"kind":"ai","text":"쓰다 만');
    assert.deepEqual(R.loadHistory(dir), history);
  });
});

test('프롬프트에 넣는 기록: 종류마다 누가 한 말인지 머리표를 붙인다', async t => {
  // [DT] README "기존 참가자에게는 참여/퇴장이 [알림]으로 전달된다", "다음 토론자도 그 경고를 읽는다"(의장), "이전 결론은 기록에 남아 맥락으로 쓰인다"
  // ARCHITECTURE "리뷰하는 AI에게 diff를 프롬프트에 바로 넣는다" · [Assumption] 줄 모양 자체는 문서에 없다
  const rows = [
    ['사용자', { kind: 'user', text: '랭킹 기준을 정하자' }, `${ko('tag.user')}\n랭킹 기준을 정하자`],
    ['AI 발언', { kind: 'ai', label: 'Claude 2', text: '7일은 짧습니다.' }, '[Claude 2]\n7일은 짧습니다.'],
    ['제안을 낸 발언', { kind: 'ai', label: 'Codex', text: '14일로 하죠.', proposal: { name: '수정안 1', text: '최근 14일 기준' }, vote: '수정안 1 등록' }, `[Codex]\n14일로 하죠.\n(${ko('prop.revision', { n: 1 })}: 최근 14일 기준)`],
    ['표만 낸 발언', { kind: 'ai', label: 'Claude', text: '동의합니다.', proposal: null, vote: '찬성' }, `[Claude]\n동의합니다.\n(${ko('vote.yes')})`],
    ['의장', { kind: 'chair', text: '⚠️ Claude 님, 랭킹 기준으로 돌아가세요.' }, `${ko('tag.chair')} ⚠️ Claude 님, 랭킹 기준으로 돌아가세요.`],
    ['합의로 끝난 토론', { kind: 'end', status: 'consensus', text: '합의', proposal: { text: '최근 14일 기준' } }, `${ko('tag.notice')} ${ko('dbt.ended', { text: '합의' })}\n${ko('md.conclusion')}: 최근 14일 기준`],
    ['합의 없이 끝난 토론', { kind: 'end', status: 'max-rounds', text: '최대 라운드', proposal: { text: '최근 7일 기준' } }, `${ko('tag.notice')} ${ko('dbt.ended', { text: '최대 라운드' })}\n${ko('md.lastProposal')}: 최근 7일 기준`],
    ['제안 없이 끝난 토론', { kind: 'end', status: 'aborted', text: '중단', proposal: null }, `${ko('tag.notice')} ${ko('dbt.ended', { text: '중단' })}`],
    ['참여 알림', { kind: 'system', event: 'join', text: 'GLM 님이 들어왔습니다.' }, `${ko('tag.notice')} GLM 님이 들어왔습니다.`],
    ['리뷰할 diff가 붙은 알림', { kind: 'system', event: 'mode', text: '토론 모드로 바꿨습니다.', diff: '-old\n+new' }, `${ko('tag.notice')} 토론 모드로 바꿨습니다.\n\`\`\`diff\n-old\n+new\n\`\`\``],
  ];
  for (const [name, entry, want] of rows) await t.test(name, () => assert.equal(R.fmtEntry(entry), want));
});

// ---------- 대기 중인 말 (inbox) ----------
test('대기 중인 말: 보낸 순서대로 한 번만 꺼내고, 앞뒤 공백은 뗀다', t => {
  // [L1·EP] README "inbox/(대기 중인 메시지)", "다음 턴 전에 대화 기록에 들어가 참가자 모두가 받는다"
  at(t, 1_765_000_100_000);
  const dir = blank();
  assert.equal(R.hasInbox(dir), false);
  for (const text of ['그럼 캐시 만료는?', '  30분이면 어때\n', '아니 1시간으로']) { R.postToInbox(dir, text); t.mock.timers.tick(1); }
  assert.equal(R.hasInbox(dir), true);
  assert.deepEqual(R.drainInbox(dir), ['그럼 캐시 만료는?', '30분이면 어때', '아니 1시간으로']);
  // 부작용: 꺼낸 것은 지워져 두 번 전달되지 않는다
  assert.deepEqual(readdirSync(join(dir, 'inbox')), []);
  assert.equal(R.hasInbox(dir), false);
  assert.deepEqual(R.drainInbox(dir), []);
});

test('대기 중인 말: 같은 순간에 연달아 보낸 말도 보낸 순서대로 꺼낸다', t => {
  // [Seq] ARCHITECTURE "같은 밀리초에 쓴 기록이 있으므로 순서는 시각이 아니라 기록 순번으로 비교한다"
  at(t, 1_765_000_200_000); // 시계를 세워 모두 같은 ms에 넣는다
  const sent = ['1/ 커밋해', '2/ 테스트 돌려', '3/ 결과 알려줘', '4/ 머지해', '5/ 브랜치 지워'];
  for (let round = 1; round <= 5; round++) {
    const dir = blank();
    for (const text of sent) R.postToInbox(dir, text);
    assert.deepEqual(R.drainInbox(dir), sent, `${round}번째 시도`);
  }
});

test('대기 중인 말: 공백뿐인 말은 전달하지 않고, inbox의 다른 파일은 건드리지 않는다', () => {
  // [L2·EP] 빈 말 · [L3·Neg] .txt가 아닌 파일(옮기는 중인 임시 파일 등)을 말로 읽으면 안 된다
  const dir = blank();
  assert.deepEqual(R.drainInbox(dir), [], 'inbox 폴더가 없어도 빈 목록');
  R.postToInbox(dir, '  \n\t ');
  writeFileSync(join(dir, 'inbox', 'note.md'), '말이 아닌 파일');
  assert.deepEqual(R.listInbox(dir).length, 1);
  assert.deepEqual(R.drainInbox(dir), []);
  assert.deepEqual(readdirSync(join(dir, 'inbox')), ['note.md']);
  assert.equal(R.hasInbox(dir), false);
});

test('대기 중인 말 목록: 아직 안 읽은 말을 보낸 순서대로, 쓴 글 그대로 보여 준다', t => {
  // [L1·EP] README "1:1 방과 토론에서도 AI가 아직 안 읽은 말이 같은 자리에 나온다". 보기만 하고 지우지 않는다
  at(t, 1_765_000_300_000);
  const dir = blank();
  for (const text of ['첫 말', '둘째 말\n']) { R.postToInbox(dir, text); t.mock.timers.tick(1); }
  const list = R.listInbox(dir);
  assert.deepEqual(list.map(x => x.text), ['첫 말', '둘째 말\n']);
  assert.deepEqual(list.map(x => x.id), readdirSync(join(dir, 'inbox')).sort());
  assert.equal(R.listInbox(dir).length, 2, '목록을 봐도 줄지 않는다');
  assert.deepEqual(R.listInbox(blank()), []);
});

test('대기 중인 말 옮기기: 맨 뒤로 보내도 말은 하나도 없어지거나 바뀌지 않는다', t => {
  // [L1·EP] README "손잡이를 끌거나 Alt+↑/↓로 옮기면" · [Inv] 옮긴 뒤 말의 집합과 ID 집합은 그대로다
  at(t, 1_765_000_400_000);
  const dir = blank();
  for (const text of ['가', '나', '다']) { R.postToInbox(dir, text); t.mock.timers.tick(1); }
  const before = R.listInbox(dir);
  R.moveInbox(dir, before[0].id); // 앞에 둘 말을 안 주면 맨 뒤
  const after = R.listInbox(dir);
  assert.deepEqual(after.map(x => x.text), ['나', '다', '가']);
  assert.deepEqual(after.map(x => x.id), [before[1], before[2], before[0]].map(x => x.id), '말마다 ID는 그대로다');
  assert.deepEqual(R.drainInbox(dir), ['나', '다', '가']);
});

test('대기 중인 말 옮기기: 이미 AI가 읽은 말은 옮길 수 없고 남은 말은 그대로다', t => {
  // [L2·EP·invalid] README "아직 안 읽은 말" · [L3·Neg] 실패한 옮기기가 남은 말의 순서를 바꾸면 안 된다
  at(t, 1_765_000_500_000);
  const dir = blank();
  R.postToInbox(dir, '읽힐 말');
  const [gone] = R.listInbox(dir);
  assert.deepEqual(R.drainInbox(dir), ['읽힐 말']);
  for (const text of ['남은 말 1', '남은 말 2']) { t.mock.timers.tick(1); R.postToInbox(dir, text); }
  const left = R.listInbox(dir);
  assert.throws(() => R.moveInbox(dir, gone.id, left[0].id), koRe('err.alreadySent'));
  assert.deepEqual(R.listInbox(dir), left);
});

// ---------- 참여·퇴장 요청 파일 ----------
test('요청 남기기: control 폴더에 README의 모양대로 파일을 쓴다', async t => {
  // [L1·EP] README `{"op":"join","who":"glm"}`, `{"op":"leave","who":"glm-2"}`
  const only = dir => { const [f, ...more] = readdirSync(join(dir, 'control')); assert.deepEqual(more, []); return [f, JSON.parse(readFileSync(join(dir, 'control', f), 'utf8'))]; };
  await t.test('참여 (모델 없음)', () => { const dir = blank(); R.postControl(dir, 'join', 'glm'); const [f, body] = only(dir); assert.match(f, /-join-glm\.json$/); assert.deepEqual(body, { op: 'join', who: 'glm' }); });
  await t.test('참여 (모델 있음)', () => { const dir = blank(); R.postControl(dir, 'join', 'claude', 'opus'); assert.deepEqual(only(dir)[1], { op: 'join', who: 'claude', model: 'opus' }); });
  await t.test('퇴장', () => { const dir = blank(); R.postControl(dir, 'leave', 'glm-2'); const [f, body] = only(dir); assert.match(f, /-leave-glm-2\.json$/); assert.deepEqual(body, { op: 'leave', who: 'glm-2' }); });
  await t.test('맡은 일처럼 덧붙는 값', () => { const dir = blank(); R.postControl(dir, 'role', 'codex', null, { role: { name: '', duty: '비용' } }); assert.deepEqual(only(dir)[1], { op: 'role', who: 'codex', role: { name: '', duty: '비용' } }); });
});

// ---------- 결론 정리 요청 ----------
test('결론 정리 요청: 한 번 남기면 한 번만 꺼낸다', () => {
  // [L1·EP] README "task.json(결론 정리 요청)" · 부작용: 꺼내면 파일이 없어져 문서를 두 번 쓰지 않는다
  const dir = blank(), task = { op: 'doc', writer: 'claude', dest: '/work/docs/debate/2026-01-02-랭킹.md' };
  assert.equal(R.hasTask(dir), false);
  R.postTask(dir, task);
  assert.equal(R.hasTask(dir), true);
  assert.deepEqual(R.takeTask(dir), task);
  assert.equal(R.hasTask(dir), false);
  assert.equal(R.takeTask(dir), null);
});

test('결론 정리 요청: 깨진 요청은 버리고 다시 읽지 않는다', () => {
  // [L2·EP] [Assumption] 문서에는 없다. 깨진 파일이 남으면 서버가 방을 계속 다시 띄운다(hasTask)
  const dir = blank();
  writeFileSync(join(dir, 'task.json'), '{"op":"doc",');
  assert.equal(R.takeTask(dir), null);
  assert.equal(R.hasTask(dir), false);
});

test('정리할 결론: 마지막으로 끝난 토론에 결론이 있고 그 뒤로 새 말도 정리한 문서도 없을 때만 있다', async t => {
  // [DT] README "토론이 끝나면 결론 아래에 '결론을 문서로 정리' 카드가 붙는다"
  const user = { kind: 'user', text: '랭킹 기준?' }, ai = { kind: 'ai', id: 'claude', text: '7일' };
  const end = text => ({ kind: 'end', status: 'consensus', text: '합의', proposal: text ? { id: 1, text } : null });
  const a = end('최근 7일 기준'), b = end('최근 14일 기준');
  const rows = [
    ['빈 기록', [], null],
    ['아직 안 끝난 토론', [user, ai], null],
    ['결론으로 끝남', [user, ai, a], a],
    ['결론 없이 끝남', [user, ai, end(null)], null],
    ['끝난 뒤 알림만 있음', [user, ai, a, { kind: 'system', event: 'model', text: '모델 변경' }], a],
    ['끝난 뒤 사용자가 또 말함', [user, ai, a, { kind: 'user', text: '그럼 캐시는?' }], null],
    ['이미 문서로 정리함', [user, ai, a, { kind: 'doc', text: 'docs/debate/랭킹.md' }], null],
    ['두 번 끝났으면 마지막 결론', [user, a, user, ai, b], b],
    ['마지막 토론이 결론 없이 끝남', [user, a, user, ai, end(null)], null],
  ];
  for (const [name, history, want] of rows) await t.test(name, () => assert.equal(R.docTarget(history), want));
});

test('허락 창에 적는 까닭: AI가 알려 준 것이 먼저이고, 없으면 권한으로 안다', async () => {
  const { askWhy } = await import('../lib/perm.mjs'), w = o => askWhy(o);
  assert.equal(w({ why: 'out', perm: 'edit', tool: 'Edit' }), 'ask.why.out'); assert.equal(w({ why: 'net', perm: 'auto' }), 'ask.why.net');
  assert.equal(w({ perm: 'auto', tool: 'Bash' }), 'ask.why.risk'); assert.equal(w({ perm: 'ask', tool: 'Bash' }), 'ask.why.ask');
  assert.equal(w({ perm: 'edit', tool: 'Bash', cmdAsks: true }), 'ask.why.cmd'); assert.equal(w({ perm: 'edit', tool: 'Bash' }), 'ask.why.edit'); assert.equal(w({ perm: 'plan', tool: 'Bash' }), null, '모르면 지어내지 않는다');
});

test('허락 창에 적는 까닭: 위험 판단이면 AI가 쓴 까닭이 있을 때만 그것을 적고, 다른 까닭은 쓴 말이 있어도 그대로다', async () => {
  // [DT] 요구사항: 판단이 risk(auto의 기본값 또는 why='risk')이고 said가 있으면 ask.why.said, 없으면 ask.why.risk
  const { askWhy } = await import('../lib/perm.mjs'), said = '원격 브랜치를 덮어씁니다';
  for (const [o, want] of [[{ perm: 'auto' }, 'said'], [{ why: 'risk', perm: 'auto' }, 'said'], [{ why: 'risk', perm: 'ask' }, 'said']]) {
    assert.equal(askWhy({ ...o, tool: 'Bash', said }), `ask.why.${want}`); assert.equal(askWhy({ ...o, tool: 'Bash', said: '' }), 'ask.why.risk');
  }
  for (const why of ['out', 'net', 'rule', 'ask', 'cmd', 'edit']) assert.equal(askWhy({ why, perm: 'auto', tool: 'Bash', said }), `ask.why.${why}`, why);
  assert.equal(askWhy({ perm: 'ask', tool: 'Bash', said }), 'ask.why.ask'); assert.equal(askWhy({ perm: 'edit', tool: 'Bash', said }), 'ask.why.edit');
  assert.equal(askWhy({ perm: 'edit', tool: 'Bash', cmdAsks: true, said }), 'ask.why.cmd'); assert.equal(askWhy({ perm: 'plan', tool: 'Bash', said }), null);
});

test('자동 승인 보류 사유 분류: 명령·경로·AI 원문에서 정해진 사유 태그를 뽑고 오탐은 피한다', async () => {
  const { askRiskKinds } = await import('../lib/perm.mjs');
  const cwd = '/Users/gohan/.dugout/.worktrees/2026-12-28-sample';
  assert.deepEqual(
    askRiskKinds({ what: "rsync -av --delete AugmentMahjong/Builds/Windows/ win:/mnt/d/AugmentMahjong_Build/", said: 'The command runs rsync with --delete to a remote machine, which permanently deletes and overwrites files.', cwd }),
    ['remote', 'delete'],
  );
  assert.deepEqual(
    askRiskKinds({ what: 'mkdir -p /Users/gohan/20_Dev/augment_mahjong/local/refs && mv "/Users/gohan/20_Dev/augment_mahjong/a.png" /Users/gohan/20_Dev/augment_mahjong/local/refs/', said: '', cwd }),
    ['outside', 'move'],
  );
  assert.deepEqual(askRiskKinds({ what: 'git push origin main', cwd }), ['push']);
  assert.deepEqual(askRiskKinds({ what: 'curl https://example.com/api', cwd }), ['network']);
  assert.deepEqual(askRiskKinds({ what: 'cat .env.local', cwd }), ['secret']);
  assert.deepEqual(askRiskKinds({ what: 'sudo chmod 777 foo', cwd }), ['system']);
  assert.deepEqual(askRiskKinds({ what: 'echo hi > /tmp/out.txt', cwd }), [], '/tmp 경로는 작업 폴더 밖 오탐을 내지 않는다');
  assert.deepEqual(askRiskKinds({ what: `cat ${cwd}/README.md`, cwd }), [], '작업 폴더 내부 경로는 오탐을 내지 않는다');
});

// [Reg][DT] 끊긴 까닭은 어느 AI에게나 마지막 것 하나만, 사용자의 다음 말 앞에 알린다
test('fmtSince: 중단과 오류를 가려 마지막 것만 제자리에 적고, 합의로 끝난 것은 그대로 둔다', async () => {
  const { fmtSince } = await import('../lib/room.mjs'), say = text => ({ kind: 'user', text }), end = status => ({ kind: 'end', status, text: '끝', proposal: null }), note = k => `${ko('tag.notice')} ${ko(k)}`, me = t => `${ko('tag.user')}\n${t}`;
  assert.deepEqual(fmtSince([say('하나'), end('aborted'), say('둘'), end('error'), say('셋')]), [me('하나'), me('둘'), note('dbt.cutError'), me('셋')]);
  assert.deepEqual(fmtSince([say('하나'), end('error'), end('aborted'), say('둘')]), [me('하나'), note('dbt.cut'), me('둘')]);
  assert.deepEqual(fmtSince([end('consensus'), say('하나')]), [`${ko('tag.notice')} ${ko('dbt.ended', { text: '끝' })}`, me('하나')]);
});
