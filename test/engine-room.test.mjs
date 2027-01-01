// 엔진의 방 안 명령: 토론 방의 참가자·순서·초대·내보내기·중단, 토론 ↔ 작업 바꾸기, 작업 방의 머지·버리기 (AI를 부르지 않는다)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-engine-room-')), root = join(tmp, 'root'), work = join(tmp, 'work');
for (const d of [root, work, join(tmp, 'home')]) mkdirSync(d, { recursive: true });
// 진짜 데이터 폴더·홈·git 설정을 읽지 않게 한다
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, HOME: join(tmp, 'home'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', PATH: '/usr/bin:/bin' }); // 커밋 제목을 지으려고 진짜 AI를 부르지 않게 한다
const E = await import('../lib/engine.mjs');
const R = await import('../lib/room.mjs');
const { adapters } = await import('../adapters/index.mjs');
const { canIsolate } = await import('../lib/sandbox.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

let seq = 0;
const key = () => `channel-${++seq}`;
const SEATS = { duo: [{ cli: 'claude', model: null }, { cli: 'codex', model: null }], trio: [{ cli: 'claude', model: null }, { cli: 'codex', model: null }, { cli: 'glm', model: null }] };
const open = (opts = {}) => E.openRoom({ key: key(), cwd: work, seats: SEATS.duo, title: `방 ${++seq}`, ...opts });
const run = (dir, text, more) => E.roomCommand(dir, { ...E.parseCommand(text), ...more });
const ids = dir => R.loadState(dir).members.map(m => m.id);
const texts = dir => R.loadHistory(dir).map(e => e.text);
const pending = dir => readdirSync(join(dir, 'control'));
const stateFile = dir => readFileSync(join(dir, 'state.json'), 'utf8');
function fakeModels(t) {
  const list = { claude: [{ id: 'opus', name: 'Opus' }], codex: [], glm: [], agy: [] };
  for (const cli of Object.keys(list)) t.mock.method(adapters[cli], 'models', async () => list[cli]);
}
const git = (cwd, ...args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const made = dir => git(dir, 'branch', '--format=%(refname:short)').split('\n').filter(b => b !== 'main'); // lycao가 만든 브랜치
function repo() {
  const dir = realpathSync(mkdtempSync(join(tmp, 'repo-')));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'pay.ts'), 'export const fee = 100;\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
// 토론·작업 프로세스 대신 세워 두는 내 자식. 이 pid만 room.lock에 쓴다. SIGINT를 받으면 42로 끝난다
async function standIn(t, dir) {
  const c = spawn(process.execPath, ['-e', "process.on('SIGINT', () => process.exit(42)); setInterval(() => {}, 1000); console.log('ready')"], { stdio: ['ignore', 'pipe', 'ignore'] });
  await once(c.stdout, 'data');
  t.after(async () => { if (c.exitCode === null && c.signalCode === null) { c.kill('SIGKILL'); await once(c, 'exit'); } });
  writeFileSync(join(dir, 'room.lock'), String(c.pid));
  return c;
}

// ---------- 토론 방: 보기 ----------
test('토론 방의 !참가자: 지금 참가자와 먼저 말할 참가자(⭐)를 보여 준다', async () => {
  // [L1·EP] README "참가자 보기: `!참가자`", "먼저 말할 참가자 (⭐)"
  const { dir } = open();
  assert.match((await run(dir, '!참가자')).text, koRe('eng.membersNow', { list: 'Claude ⭐, Codex' }));
});

test('먼저 말하던 참가자가 나가도 남은 참가자 중 먼저 말할 사람에게 ⭐가 붙는다', async () => {
  // [Inv] README "먼저 말할 참가자 (⭐)", "초대한 순서대로 말하고". 먼저 말할 참가자는 늘 지금 참가자 중 하나여야 한다
  const { dir } = open({ seats: SEATS.trio });
  assert.deepEqual(await run(dir, '!내보내기 클로드'), { ack: true });
  assert.deepEqual(ids(dir), ['codex', 'glm']);
  const st = R.loadState(dir);
  assert.ok(st.members.some(m => m.id === st.first), `먼저 말할 참가자가 방에 없다: ${st.first}`);
  assert.match((await run(dir, '!참가자')).text, koRe('eng.membersNow', { list: 'Codex ⭐, GLM' }));
});

test('토론 방의 !폴더: 작업 폴더를 보여 주고, 폴더 없이 하는 토론은 없다고 한다', async () => {
  // [DT] README "작업 폴더 보기·정하기: `!폴더`", "`#토론`은 작업 폴더 없이 토론한다"
  assert.match((await run(open().dir, '!폴더')).text, koRe('eng.debateFolder', { path: work }));
  assert.match((await run(open({ cwd: null }).dir, '!폴더')).text, koRe('eng.debateFolder', { path: ko('fmt.off') }));
});

// ---------- 토론 방: 순서 ----------
test('토론 방의 !순서: 다음 토론부터 그 참가자가 먼저 말하고 기록에 남는다', async () => {
  // [L1·EP] README "토론 스레드에서 `!순서`를 쓰면 다음 토론부터 그 참가자가 먼저 말한다"
  const { dir } = open();
  assert.deepEqual(await run(dir, '!순서 코덱스'), { ack: true });
  assert.equal(R.loadState(dir).first, 'codex');
  assert.deepEqual(texts(dir), [ko('sys.firstSet', { name: 'Codex' })]);
  assert.match((await run(dir, '!참가자')).text, /\*\*Claude, Codex ⭐\*\*/);
  assert.deepEqual(pending(dir), []);
});

test('토론 방의 !순서: 방에 없는 참가자면 알리고 아무것도 바꾸지 않는다', async () => {
  // [L2·EP·invalid] · [L3·Neg] 요청 파일도 남기지 않는다
  const { dir } = open(), before = stateFile(dir);
  assert.equal((await run(dir, '!순서 GLM')).text, ko('err.memberNotHere', { name: 'GLM' }));
  assert.equal(stateFile(dir), before);
  assert.deepEqual([texts(dir), pending(dir)], [[], []]);
});

// ---------- 토론 방: 초대·내보내기 ----------
test('토론 방의 !초대: 쉬는 방에는 바로 들어오고 알림이 기록에 남는다', async t => {
  // [L1·EP] README "초대·내보내기: `!초대 이름`", "스레드에 쓰면 그 토론에만 적용된다"
  fakeModels(t);
  const k = key(), { dir } = open({ key: k });
  assert.deepEqual(await run(dir, '!초대 GLM 클로드:opus'), { ack: true });
  assert.deepEqual(R.loadState(dir).members.map(m => [m.id, m.label, m.model, m.base]), [['claude', 'Claude 1', null, true], ['codex', 'Codex', null, true], ['glm', 'GLM', null, false], ['claude-2', 'Claude 2', 'opus', false]]);
  assert.deepEqual(texts(dir), [ko('sys.joined', { name: 'GLM' }), ko('sys.joined', { name: 'Claude 2' })]);
  assert.equal(E.hasSeats(k), false, '채널의 기본 참가자는 그대로다');
});

test('토론 방의 !초대: 모르는 이름이 섞여 있으면 아무도 들이지 않는다', async t => {
  // [L2·EP·invalid] · [L3·Neg] 앞의 이름만 들어오면 안 된다
  fakeModels(t);
  const { dir } = open(), before = stateFile(dir);
  assert.match((await run(dir, '!초대 GLM 바드')).text, koRe('err.memberUnknown', { name: '바드' }));
  assert.equal(stateFile(dir), before);
  assert.deepEqual([texts(dir), pending(dir)], [[], []]);
});

test('토론 방의 !내보내기: 셋에서 하나는 나가고, 둘만 남으면 나갈 수 없다', async () => {
  // [L2·BV] 3명 / 2명. README "토론은 둘 이상이 남아 있어야 해서 둘일 때는 내보낼 수 없다"
  const { dir } = open({ seats: SEATS.trio });
  assert.deepEqual(await run(dir, '!내보내기 코덱스'), { ack: true });
  assert.deepEqual(ids(dir), ['claude', 'glm']);
  assert.deepEqual(texts(dir), [ko('sys.left', { name: 'Codex' })]);
  const before = stateFile(dir);
  assert.equal((await run(dir, '!내보내기 GLM')).text, ko('eng.needTwo'));
  assert.equal(stateFile(dir), before);
  assert.deepEqual([texts(dir).length, pending(dir)], [1, []]);
});

test('토론 방의 !내보내기: 한꺼번에 여럿을 적어 둘 미만이 되면 한 명도 내보내지 않는다', async () => {
  // [L3·Neg] 앞의 한 명만 나가고 멈추면 사용자가 뜻한 것과 다른 방이 된다
  const { dir } = open({ seats: SEATS.trio }), before = stateFile(dir);
  assert.match((await run(dir, '!내보내기 코덱스 GLM')).text, koRe('eng.needTwo'));
  assert.equal(stateFile(dir), before);
  assert.deepEqual([texts(dir), pending(dir)], [[], []]);
});

test('토론이 도는 중이면 초대·순서 요청은 쌓아만 두고 방 상태를 직접 고치지 않는다', async t => {
  // [L3·Neg] README "한 방에서 토론을 돌리는 프로세스는 하나다(room.lock)", "토론 중에도 참여하고 나갈 수 있다" → 토론 프로세스가 다음 차례 전에 반영한다
  fakeModels(t);
  const { dir } = open(), before = stateFile(dir);
  const runner = await standIn(t, dir);
  assert.deepEqual(await run(dir, '!초대 GLM'), { ack: true });
  assert.deepEqual(await run(dir, '!순서 코덱스'), { ack: true });
  assert.equal(stateFile(dir), before);
  assert.deepEqual(texts(dir), []);
  assert.deepEqual(pending(dir).map(f => f.replace(/^\d+-\d+-/, '')), ['join-glm.json', 'first-codex.json']);
  assert.equal(readFileSync(join(dir, 'room.lock'), 'utf8'), String(runner.pid), '남의 잠금을 풀지 않는다');
});

test('토론 방의 !격리: 그 참가자만 격리되고 새 세션으로 시작한다', { skip: !canIsolate() && '이 기기는 격리(sandbox-exec·bwrap)를 못 쓴다' }, async () => {
  // [L1·EP] README "격리하거나 풀면 그 참가자는 새 세션으로 대화 기록을 다시 받는다"
  const { dir } = open();
  const st = R.loadState(dir); st.members[0].sessionId = 's-claude'; st.members[1].sessionId = 's-codex'; R.saveState(dir, st);
  assert.deepEqual(await run(dir, '!격리 GPT'), { ack: true });
  assert.deepEqual(R.loadState(dir).members.map(m => [m.id, !!m.isolated, m.sessionId]), [['claude', false, 's-claude'], ['codex', true, null]]);
  assert.match((await run(dir, '!참가자')).text, /\*\*Claude ⭐, Codex 🔒\*\*/);
  assert.deepEqual(await run(dir, '!격리해제 GPT'), { ack: true });
  assert.equal(!!R.loadState(dir).members[1].isolated, false);
});

// ---------- 멈추기 ----------
test('!중단: 방을 돌리는 프로세스에 멈추라는 신호(SIGINT)를 보낸다', async t => {
  // [L1·EP] README "멈추기: 스레드에 `!중단`". 신호를 받는 것은 이 테스트가 띄운 자식뿐이다
  const { dir } = open();
  const runner = await standIn(t, dir);
  assert.deepEqual(await run(dir, '!중단'), {});
  const [code] = await once(runner, 'exit');
  assert.equal(code, 42, '자식이 SIGINT를 받고 스스로 끝났다');
});

test('!중단: 도는 것이 없으면 없다고 알린다', async t => {
  // [L2·EP] 토론 방과 작업 방 · [L3·Neg] 죽은 프로세스가 남긴 잠금을 보고 신호를 보내지 않는다
  await t.test('토론 방', async () => assert.deepEqual(await run(open().dir, '!중단'), { text: ko('eng.noDebateRunning') }));
  await t.test('작업 방', async () => assert.deepEqual(await run(open({ task: true, seats: [SEATS.duo[0]], cwd: mkdtempSync(join(tmp, 'plain-')) }).dir, '!중단'), { text: ko('eng.noTaskRunning') }));
  await t.test('끝난 프로세스의 잠금이 남은 방', async () => {
    const { dir } = open(), c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    await once(c, 'exit');
    writeFileSync(join(dir, 'room.lock'), String(c.pid));
    assert.deepEqual(await run(dir, '!중단'), { text: ko('eng.noDebateRunning') });
  });
});

// ---------- 고른 파일을 복사해 놓고 하는 토론 ----------
test('토론이 도는 중에는 복사한 파일을 가져오거나 버리지 않는다', async t => {
  // [L3·Neg] README "끝나면 … [가져오기]를 눌러야 원래 폴더로 옮기고". 참가자가 고치는 중인 파일을 옮기거나 지우면 안 된다
  const src = mkdtempSync(join(tmp, 'src-'));
  writeFileSync(join(src, 'pay.ts'), 'export const fee = 100;\n');
  const { dir } = open({ cwd: src, files: ['pay.ts'] });
  writeFileSync(join(dir, 'files', 'pay.ts'), 'export const fee = 200;\n'); // 토론 중에 참가자가 고친 것
  await standIn(t, dir);
  for (const text of ['!가져오기', '!버리기']) assert.match((await run(dir, text)).text, koRe('eng.stillDebating'), text);
  assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), 'export const fee = 100;\n');
  assert.equal(readFileSync(join(dir, 'files', 'pay.ts'), 'utf8'), 'export const fee = 200;\n');
  assert.ok(!R.loadState(dir).workspace.done);
});

test('복사한 파일을 정리하기 전에는 작업으로 바꾸지 않는다', async () => {
  // [L3·Neg] README "[가져오기]를 눌러야 원래 폴더로 옮기고 폴더를 치운다. [버리기]는 그냥 치운다" → 먼저 정해야 한다
  const src = mkdtempSync(join(tmp, 'src-'));
  writeFileSync(join(src, 'pay.ts'), 'export const fee = 100;\n');
  const { dir } = open({ cwd: src, files: ['pay.ts'] }), before = stateFile(dir);
  assert.match((await run(dir, '!작업 고쳐 줘')).text, koRe('eng.takeFirst'));
  assert.equal(stateFile(dir), before);
});

// ---------- 토론 → 작업 ----------
// 저장소에서 한 토론. 세션이 있고 codex가 결론을 제안한 상태
function debated(more = {}) {
  const src = repo(), o = open({ cwd: src, ...more });
  const st = R.loadState(o.dir);
  st.members.forEach(m => { m.sessionId = `s-${m.id}`; });
  st.proposal = { id: 1, name: '제안', by: 'codex', text: '수수료는 200원으로 한다' };
  R.saveState(o.dir, st);
  return { ...o, src };
}

test('토론 방의 !작업: 이름을 빼면 결론을 제안한 AI가 새 브랜치에서 맡고, 토론하던 참가자는 기억해 둔다', async () => {
  // [L1·EP] README "토론 스레드에서 `!작업`을 쓰면 그 스레드가 작업으로 바뀐다. 이름을 빼면 결론을 제안한 AI가 맡고, 위 토론 기록을 받아 결론대로 일한다"
  //         "바꿀 때마다 AI들은 새 세션으로 앞 기록을 다시 받는다"
  const { dir, src } = debated(), id = dir.split('/').pop();
  assert.deepEqual(await run(dir, '!작업'), { send: '위 토론의 결론대로 작업해 줘.' });
  const st = R.loadState(dir);
  assert.equal(st.mode, 'solo');
  assert.deepEqual(st.members.map(m => [m.id, m.label, m.sessionId]), [['codex', 'Codex', null]]);
  assert.deepEqual(st.debaters.map(m => [m.id, m.sessionId]), [['claude', null], ['codex', null]]);
  assert.deepEqual([git(st.cwd, 'branch', '--show-current'), st.worktree.repo], [st.worktree.branch, src]);
  assert.equal(realpathSync(st.cwd), realpathSync(join(root, 'worktrees', basename(st.worktree.repo), st.worktree.branch)));
  assert.equal(git(src, 'branch', '--show-current'), 'main', '원래 폴더는 그대로다');
  const last = R.loadHistory(dir).at(-1);
  assert.equal(last.event, 'mode');
  assert.ok(koRe('eng.toTask', { name: 'Codex' }).test(last.text) && last.text.includes(st.worktree.branch), last.text);
});

test('토론 방의 !작업: 첫 단어가 참가자 이름이면 그 AI가 맡고 나머지가 할 일이다', async t => {
  // [DT] README "토론 ↔ 작업 바꾸기: 토론 스레드에 `!작업 [이름] [할 말]`"
  fakeModels(t);
  await t.test('방에 있는 참가자', async () => {
    const { dir } = debated();
    assert.deepEqual(await run(dir, '!작업 클로드 환불부터 고쳐'), { send: '환불부터 고쳐' });
    assert.deepEqual(ids(dir), ['claude']);
  });
  await t.test('방에 없는 AI', async () => {
    const { dir } = debated();
    assert.deepEqual(await run(dir, '!작업 GLM 환불부터 고쳐'), { send: '환불부터 고쳐' });
    const st = R.loadState(dir);
    assert.deepEqual([st.members.map(m => [m.id, m.label]), st.debaters.map(m => m.id)], [[['glm', 'GLM']], ['claude', 'codex']]);
  });
  await t.test('이름이 아닌 첫 단어는 할 일에 남는다', async () => {
    const { dir } = debated();
    assert.deepEqual(await run(dir, '!작업 환불부터 고쳐'), { send: '환불부터 고쳐' });
    assert.deepEqual(ids(dir), ['codex']);
  });
});

test('토론 방의 !작업: 작업 폴더 없이 한 토론은 작업으로 바꿀 수 없다', async () => {
  // [L2·EP·invalid] README "1:1 작업은 작업 폴더가 있어야 한다" · [L3·Neg] 방은 토론 그대로다
  const { dir } = open({ cwd: null }), before = stateFile(dir);
  assert.match((await run(dir, '!작업 고쳐 줘')).text, koRe('eng.noFolderNoTask'));
  assert.equal(stateFile(dir), before);
  assert.deepEqual(texts(dir), []);
});

test('토론이 도는 중에는 작업으로 바꾸지 않는다', async t => {
  // [L3·Neg] 토론 프로세스가 쓰는 상태를 밖에서 바꾸면 안 된다. 워크트리도 만들지 않는다
  const { dir, src } = debated(), before = stateFile(dir);
  await standIn(t, dir);
  assert.match((await run(dir, '!작업')).text, koRe('eng.busyDebate'));
  assert.equal(stateFile(dir), before);
  assert.deepEqual(made(src), []);
});

// ---------- 작업 → 토론 ----------
test('작업 방의 !토론: 채널의 참가자들이 새 세션으로 작업을 리뷰하고, 제안과 표는 비운다', async () => {
  // [L1·EP] README "작업 스레드에서 `!토론`을 쓰면 다시 토론으로 바뀌어 다른 AI들이 작업을 리뷰한다"
  const k = key(), { dir } = open({ key: k, task: true, seats: [SEATS.duo[0]], cwd: mkdtempSync(join(tmp, 'plain-')) });
  const was = R.loadState(dir); was.members[0].sessionId = 's-worker'; was.votes = { claude: 'agree' }; R.saveState(dir, was);
  assert.deepEqual(await run(dir, '!토론'), { send: ko('dbt.review') });
  const st = R.loadState(dir);
  assert.equal(st.mode, 'debate');
  assert.deepEqual(st.members.map(m => m.cli), ['claude', 'codex']);
  assert.deepEqual(st.members.map(m => m.sessionId), [null, null]);
  assert.deepEqual([st.proposal, st.votes, st.first], [null, {}, st.members[0].id]);
  assert.equal(new Set(st.members.map(m => m.id)).size, 2);
  const last = R.loadHistory(dir).at(-1);
  assert.equal(last.event, 'mode');
  assert.match(last.text, koRe('eng.toDebate'));
});

test('작업 방의 !토론: 워크트리에서 바뀐 내용(diff)을 리뷰할 AI들에게 넘긴다', async () => {
  // [L1·EP] README "이때 봇이 바뀐 내용(diff)을 뽑아 AI들에게 넘긴다", ARCHITECTURE "리뷰하는 AI에게 diff를 프롬프트에 바로 넣는다"
  const src = repo(), { dir, state } = open({ task: true, seats: [SEATS.duo[1]], cwd: src });
  writeFileSync(join(state.cwd, 'pay.ts'), 'export const fee = 200;\n'); // AI가 고친 것
  assert.deepEqual(await run(dir, '!토론 수수료 바꾼 것 봐 줘'), { send: '수수료 바꾼 것 봐 줘' });
  const last = R.loadHistory(dir).at(-1);
  assert.match(last.diff, /-export const fee = 100;\n\+export const fee = 200;/);
  assert.match(last.text, koRe('eng.changedFiles', { n: 1 }));
  assert.match(R.fmtEntry(last), /```diff\n[\s\S]*\+export const fee = 200;/);
  assert.equal(R.loadState(dir).worktree.branch, state.worktree.branch, '워크트리는 그대로 둔다');
});

test('작업 방의 !토론: 채널 참가자가 하나뿐이면 토론으로 바꾸지 않는다', async () => {
  // [L2·BV] 1명 / 2명. README "토론은 둘 이상"
  const k = key();
  E.saveSeats(k, [{ cli: 'claude', model: null }]);
  const { dir } = open({ key: k, task: true, seats: [SEATS.duo[0]], cwd: mkdtempSync(join(tmp, 'plain-')) }), before = stateFile(dir);
  assert.match((await run(dir, '!토론')).text, koRe('eng.needTwoInvite'));
  assert.equal(stateFile(dir), before);
});

test('토론 → 작업 → 토론 → 작업: 원래 참가자로 돌아오고 워크트리는 하나를 끝까지 쓴다', async () => {
  // [Seq] README "워크트리는 `!머지`·`!버리기`까지 유지되고, 바꿀 때마다 AI들은 새 세션으로 앞 기록을 다시 받는다"
  const { dir, src } = debated();
  await run(dir, '!작업');
  const branch = R.loadState(dir).worktree.branch;
  assert.deepEqual(await run(dir, '!토론 고친 것 리뷰해'), { send: '고친 것 리뷰해' });
  const back = R.loadState(dir);
  assert.deepEqual([back.mode, back.debaters], ['debate', null]);
  assert.deepEqual(back.members.map(m => [m.id, m.sessionId]), [['claude', null], ['codex', null]]);
  assert.deepEqual([back.proposal, back.votes], [null, {}]);
  assert.equal(back.worktree.branch, branch);
  await run(dir, '!작업 클로드 마저 고쳐');
  const again = R.loadState(dir);
  assert.deepEqual([again.mode, again.members.map(m => m.id), again.worktree.branch], ['solo', ['claude'], branch]);
  assert.deepEqual(made(src), [branch]);
});

test('!코드리뷰: 토론에서 넘겨받아 작업한 AI가 변호하고 나머지가 검사한다', async () => {
  // [L1·EP] README "작업 스레드의 `!코드리뷰`는 그 작업을 한 AI가 변호한다" (토론 → 작업 → 코드리뷰)
  const { dir } = debated();
  await run(dir, '!작업'); // 결론을 제안한 codex가 맡는다
  assert.deepEqual(await run(dir, '!코드리뷰 꼼꼼히 봐'), { send: '꼼꼼히 봐' });
  assert.deepEqual(R.loadState(dir).members.map(m => [m.id, m.role.name]), [['claude', '검사'], ['codex', '변호']]);
});

test('!코드리뷰: 처음부터 작업으로 연 방에서도 그 작업을 한 AI가 변호한다', async () => {
  // [L1·EP] README "작업 스레드의 `!코드리뷰`는 그 작업을 한 AI가 변호한다" (`!작업 코덱스 할 일` → `!코드리뷰`)
  const k = key(), p = await E.prepareRoom({ key: k, text: '코덱스 환불 버그 고쳐', task: true });
  const { dir } = open({ key: k, task: true, seats: p.seats, cwd: mkdtempSync(join(tmp, 'plain-')) });
  assert.deepEqual(R.loadState(dir).members.map(m => m.cli), ['codex']);
  await run(dir, '!코드리뷰');
  const defenders = R.loadState(dir).members.filter(m => m.role?.name === '변호');
  assert.deepEqual(defenders.map(m => m.cli), ['codex']);
});

// ---------- 작업 방: 머지·버리기 ----------
const task = (more = {}) => { const src = repo(), o = open({ task: true, seats: [SEATS.duo[0]], cwd: src, title: `환불 고치기 ${++seq}`, ...more }); return { ...o, src }; };

test('작업 방의 !머지: 바뀐 파일을 커밋해 원래 폴더의 지금 브랜치에 합치고 채팅과 워크트리는 남긴다', async () => {
  // [L1·EP] 새 요구 R1: 합쳐도 지우지 않고 채팅이 끝나지 않는다
  const { dir, src, state } = task();
  writeFileSync(join(state.cwd, 'pay.ts'), 'export const fee = 200;\n');
  writeFileSync(join(state.cwd, 'refund.ts'), 'export const refund = true;\n');
  const no = await run(dir, '!머지'); assert.deepEqual([no.done, no.uncommitted.files.sort()], [undefined, ['pay.ts', 'refund.ts']]); assert.equal(git(state.cwd, 'rev-parse', 'HEAD'), git(src, 'rev-parse', 'HEAD')); // 시키지 않으면 묶지 않는다
  const r = await run(dir, '!머지', { one: true });
  assert.deepEqual([r.done, r.closed], [true, undefined]);
  assert.deepEqual([r.git.into, r.git.n], ['main', 1]);
  assert.match(r.text, koRe('eng.merged', { into: 'main', n: '1' }));
  assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), 'export const fee = 200;\n');
  assert.equal(readFileSync(join(src, 'refund.ts'), 'utf8'), 'export const refund = true;\n');
  assert.equal(git(src, 'log', '-1', '--format=%s'), ko('merge.titleMany', { file: 'pay.ts', n: '1' })); // 대화 제목이 아니다. AI가 없으면 파일 이름을 쓴다
  assert.equal(git(src, 'status', '--porcelain'), '');
  assert.deepEqual(made(src), [state.worktree.branch]);
  assert.equal(git(state.cwd, 'rev-parse', 'HEAD'), git(src, 'rev-parse', 'HEAD'));
  assert.equal(git(state.cwd, 'status', '--porcelain'), '');
  const st = R.loadState(dir);
  assert.deepEqual([st.cwd, st.worktree.path, st.worktree.done], [state.cwd, state.worktree.path, undefined]);
});

test('작업 방의 !버리기: 워크트리와 브랜치를 지우고 원래 폴더는 그대로 둔다', async () => {
  // [L1·EP] README "`!버리기`: 워크트리와 브랜치를 지운다", "원래 폴더는 `!머지` 전까지 그대로다"
  const { dir, src, state } = task();
  writeFileSync(join(state.cwd, 'pay.ts'), 'export const fee = 999;\n');
  const head = git(src, 'rev-parse', 'HEAD');
  const r = await run(dir, '!버리기');
  assert.equal(r.closed, true);
  assert.match(r.text, koRe('eng.taskDiscarded'));
  assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), 'export const fee = 100;\n');
  assert.deepEqual([git(src, 'rev-parse', 'HEAD'), git(src, 'status', '--porcelain'), made(src).join()], [head, '', '']);
  assert.ok(!existsSync(state.worktree.path));
  assert.equal(R.loadState(dir).worktree.done, 'discarded');
});

test('작업 방의 !머지: 바뀐 것이 없으면 합칠 것이 없다고 알리고 채팅과 워크트리를 그대로 둔다', async () => {
  // [L2·BV] 바뀐 파일 0개. 새 요구 R3
  const { dir, src, state } = task(), head = git(src, 'rev-parse', 'HEAD');
  const r = await run(dir, '!머지', { one: true });
  assert.equal(r.closed, undefined);
  assert.doesNotMatch(r.text, /닫았|끝났/);
  assert.deepEqual([git(src, 'rev-parse', 'HEAD'), made(src)], [head, [state.worktree.branch]]);
  assert.ok(existsSync(state.cwd));
  assert.equal(R.loadState(dir).worktree.done, undefined);
});

test('머지한 작업 방은 이어서 고쳐 또 합치고 토론으로도 바꾼다', async () => {
  // [Seq] 새 요구 R1·R2: 머지 → 수정 → 머지 → 토론. "이미 끝난 작업"이 되지 않는다
  const { dir, src, state } = task();
  for (const [fee, n] of [[200, 1], [300, 2]]) {
    writeFileSync(join(state.cwd, 'pay.ts'), `export const fee = ${fee};\n`);
    const r = await run(dir, '!머지', { one: true });
    assert.deepEqual([r.done, r.closed, r.git?.n], [true, undefined, 1], r.text);
    assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), `export const fee = ${fee};\n`);
    assert.equal(git(src, 'rev-list', '--count', 'HEAD'), String(n + 1));
  }
  assert.doesNotMatch((await run(dir, '!토론')).text ?? '', koRe('eng.taskDone'));
  assert.equal(R.loadState(dir).mode, 'debate');
});

test('끝난 작업에는 머지·버리기·토론을 다시 할 수 없다', async () => {
  // [ST] 진행 → 끝남(버리기, 또는 예전 버전의 머지) → 머지·버리기·토론은 금지 전이. 새로 합치거나 지우면 안 된다
  // [Assumption] 예전에 합쳐 끝난 채팅도 명령만으로는 다시 열지 않는다 (R7은 말을 걸 때)
  for (const done of ['discarded', 'merged']) {
    const { dir, src } = task();
    await run(dir, '!버리기');
    const st = R.loadState(dir); R.saveState(dir, { ...st, worktree: { ...st.worktree, done } });
    const head = git(src, 'rev-parse', 'HEAD'), before = stateFile(dir);
    for (const text of ['!머지', '!버리기']) assert.deepEqual(await run(dir, text), { text: ko('eng.taskDone') }, `${done} ${text}`);
    assert.match((await run(dir, '!토론')).text, koRe('eng.taskDoneNew'));
    assert.equal(git(src, 'rev-parse', 'HEAD'), head);
    assert.equal(stateFile(dir), before);
  }
});

test('AI가 일하는 중에는 머지도 버리기도 하지 않는다', async t => {
  // [L3·Neg] 고치는 중인 워크트리를 합치거나 지우면 안 된다
  const { dir, src, state } = task();
  writeFileSync(join(state.cwd, 'pay.ts'), 'export const fee = 200;\n');
  await standIn(t, dir); R.saveState(dir, { ...R.loadState(dir), status: 'running' });
  for (const text of ['!머지', '!버리기']) assert.match((await run(dir, text)).text, koRe('eng.aiStillWorking'), text);
  assert.ok(existsSync(join(state.cwd, 'pay.ts')));
  assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), 'export const fee = 100;\n');
  assert.equal(made(src).join(), state.worktree.branch);
  assert.equal(R.loadState(dir).worktree.done, undefined);
});

test('git 저장소가 아닌 작업 방에는 합치거나 버릴 것이 없다', async () => {
  // [L2·EP] README "git 저장소가 아니면 작업 폴더를 바로 고친다"
  const plain = mkdtempSync(join(tmp, 'plain-'));
  writeFileSync(join(plain, 'note.md'), '고친 글\n');
  const { dir } = open({ task: true, seats: [SEATS.duo[0]], cwd: plain });
  for (const text of ['!머지', '!버리기']) {
    const r = await run(dir, text);
    assert.match(r.text, koRe('eng.noBranch'), text);
    assert.equal(r.closed, undefined);
  }
  assert.equal(readFileSync(join(plain, 'note.md'), 'utf8'), '고친 글\n', '바로 고친 파일을 지우지 않는다');
});

// [L1·EP] [L2·BV] R3: AI가 작업 폴더에 `git init`으로 만든 저장소는 합쳐지지 않으므로 머지 결과 글에 폴더 이름을 알린다
for (const [name, commit, other, committed] of [
  ['다른 변경과 함께', true, true, false], ['그 폴더뿐', true, false, false], ['커밋 없는 그 폴더뿐', false, false, false], ['AI가 이미 커밋함', true, true, true],
]) test(`작업 방의 !머지: 안쪽 저장소(${name})의 폴더 이름을 결과에 알린다`, async () => {
  const { dir, src, state } = task(), app = join(state.cwd, 'newapp');
  mkdirSync(app); writeFileSync(join(app, 'index.js'), 'x\n'); git(app, 'init', '-q');
  if (commit) { git(app, 'add', '-A'); git(app, 'commit', '-q', '-m', 'inner'); }
  if (other) writeFileSync(join(state.cwd, 'pay.ts'), 'export const fee = 200;\n');
  if (committed) { git(state.cwd, 'add', '-A'); git(state.cwd, 'commit', '-q', '-m', 'ai'); }
  const r = await run(dir, '!머지', { one: true });
  assert.equal(r.done, true, r.text); // 실패 오류 글에도 폴더 이름이 들어가므로 성공했는지 먼저 본다
  assert.match(r.text, /newapp/);
  assert.equal(readFileSync(join(src, 'pay.ts'), 'utf8'), `export const fee = ${other ? 200 : 100};\n`);
  assert.ok(existsSync(join(state.cwd, 'newapp', 'index.js')));
  if (!committed) assert.doesNotMatch(git(src, 'ls-tree', '-r', 'HEAD'), /^160000/m);
});
