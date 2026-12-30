// 대시보드 상태 계산 테스트.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, existsSync, readdirSync, readFileSync, symlinkSync, realpathSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-dash-')));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true }); // 처음 실행이 아닌 상태로 시작
const { ROOT, INDEX, createRoom, loadState, saveState, appendHistory, markSeen, seenAt, postToInbox, postTask } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { dashboard, searchRooms, roomInfo, indexedRooms, touchSeen, canMerge } = await import('../lib/dashboard.mjs');
const { setTag } = await import('../lib/tags.mjs');
const { tilde } = await import('../lib/folders.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
// 테스트마다 방이 하나도 없는 데이터 폴더에서 시작한다
test.beforeEach(() => { for (const n of readdirSync(ROOT)) rmSync(join(ROOT, n), { recursive: true, force: true }); mkdirSync(INDEX, { recursive: true }); });

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
function room(id, opts, events = []) {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, ...opts });
  const h = [];
  for (const e of events) appendHistory(dir, h, e);
  return dir;
}
const ids = list => list.map(r => r.id);
const DAY = 864e5;
const old = (id, days = 8) => { const t = (Date.now() - days * DAY) / 1000; utimesSync(join(INDEX, id), t, t); };
let n = 0;
// 버려도 되는 git 저장소 (작업 폴더)
function repo(name = 'my-app') {
  const app = join(tmp, `apps-${++n}`, name);
  mkdirSync(app, { recursive: true }); writeFileSync(join(app, 'a.txt'), '1\n'); git(app, 'init', '-q'); git(app, 'add', '-A'); git(app, 'commit', '-qm', 'init');
  return app;
}
const ask = { kind: 'user', text: '질문' }, answer = { kind: 'ai', id: 'claude', label: 'Claude', text: '답' };
const solo = { mode: 'solo', with: 'claude' };
// 워크트리에서 도는 작업 방
function taskRoom(id, app, events = [{ kind: 'user', text: '추가해' }, { kind: 'ai', id: 'codex', label: 'Codex', text: '추가했어' }]) {
  const dir = room(id, { title: '작업 방', cwd: app, mode: 'solo', with: 'codex' }, events);
  const wt = makeWorktree(app, id);
  const st = loadState(dir); st.worktree = wt; st.cwd = wt.path; saveState(dir, st);
  return { dir, wt };
}
const running = dir => { const st = loadState(dir); st.status = 'running'; st.speaking = 'claude'; saveState(dir, st); };
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

// ---------- 방 상태 ----------
test('읽었든 안 읽었든 AI가 마지막에 말한 1:1 방은 입력 대기다', () => {
  // [L1·EP] README: 읽었는지와 상관없이 내가 답하거나 보관할 때까지 남는다
  const app = repo();
  room('w1', { title: '안 본 답', cwd: app, ...solo }, [ask, { ...answer, text: '답\n둘째 줄' }]);
  const seen = room('s1', { title: '읽은 방', cwd: app, ...solo }, [ask, answer]);
  markSeen(seen);
  const d = dashboard();
  assert.deepEqual(ids(d.waiting).sort(), ['s1', 'w1']);
  assert.deepEqual([ids(d.working), ids(d.merge), ids(d.recent)], [[], [], []]);
  const w1 = d.waiting.find(r => r.id === 'w1');
  assert.equal(w1.projectName, 'my-app'); assert.equal(w1.unseen, true); assert.equal(d.waiting.find(r => r.id === 's1').unseen, false);
  assert.deepEqual([w1.reply.label, w1.reply.text], ['Claude', '답']);
});
test('내가 이어 말한 방은 손댈 것이 아니라 최근으로 간다', () => {
  // [L3·Neg]
  room('r1', { title: '내가 이어 말함', cwd: repo() }, [answer, { kind: 'user', text: '다음' }]);
  const d = dashboard();
  assert.deepEqual(ids(d.recent), ['r1']);
  assert.deepEqual([ids(d.waiting), ids(d.working), ids(d.merge)], [[], [], []]);
  assert.equal(d.recent[0].status, 'done');
});
test('1:1 방에서 내가 답한 뒤에는 입력 대기에서 빠진다', () => {
  // [ST] 입력 대기 → 내 답 → 입력 대기 아님
  const dir = join(ROOT, 'replied');
  createRoom(dir, { cwd: dir, title: '답함', ...solo });
  const h = []; appendHistory(dir, h, ask); appendHistory(dir, h, answer);
  assert.equal(roomInfo('replied').status, 'waiting');
  appendHistory(dir, h, { kind: 'user', text: '그렇게 해' });
  assert.equal(roomInfo('replied').status, 'done');
  assert.deepEqual(ids(dashboard().waiting), []);
});
test('토론을 돌리는 프로세스가 살아 있는 방은 일하는 중이고 지금 하는 지시가 보인다', () => {
  // [L1·EP]
  const w = room('k1', { title: '일하는 방', cwd: repo() }, [{ kind: 'user', text: '고쳐줘' }]);
  running(w);
  writeFileSync(join(w, 'room.lock'), String(process.pid));
  const d = dashboard();
  assert.deepEqual(ids(d.working), ['k1']);
  assert.deepEqual([d.working[0].speaking, d.working[0].reply.label, d.working[0].reply.text], ['Claude', null, '고쳐줘']);
  assert.equal(d.working[0].since, d.working[0].reply.ts, '일한 시간은 마지막 지시부터 센다');
});
test('작업 브랜치에 바뀐 파일이 남아도 목록에서는 다른 대화와 같다. 합칠 수 있다는 것만 안다', () => {
  // [L1·EP] CHANGELOG "파일이 바뀐 것만으로는 머지를 띄우지 않는다"
  const { dir: t, wt } = taskRoom('m1', repo());
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  markSeen(t);
  const d = dashboard();
  assert.deepEqual(ids(d.merge), []);
  assert.deepEqual(ids(d.waiting), ['m1']);
  assert.deepEqual([d.waiting[0].files, canMerge(d.waiting[0])], [1, true]);
  assert.equal(d.waiting[0].unseen, false);
  assert.equal(d.waiting[0].projectName, 'my-app', '워크트리에서 돌아도 프로젝트는 원래 레포다');
  markSeen(t, 1);
  assert.equal(dashboard().waiting[0].unseen, true);
});
test('바뀐 파일 없이 커밋만 남은 작업 방도 합칠 수 있다', () => {
  // [DT] 파일 0 · 커밋 1
  const { wt } = taskRoom('m2', repo());
  writeFileSync(join(wt.path, 'c.txt'), 'new\n'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-qm', '추가');
  const r = roomInfo('m2');
  assert.deepEqual([r.status, r.commits, canMerge(r)], ['waiting', 1, true]);
});
test('바뀐 것이 없는 작업 방은 합칠 것이 없다', () => {
  // [L3·Neg] 파일 0 · 커밋 0
  taskRoom('m3', repo());
  const r = roomInfo('m3');
  assert.deepEqual([r.status, r.files, r.commits], ['waiting', 0, 0]);
});
test('머지하거나 버려서 끝난 작업 방은 AI가 마지막에 말했어도 손댈 것이 아니다', () => {
  // [L3·Neg] 끝난 작업 방
  const { dir, wt } = taskRoom('closed', repo());
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  const st = loadState(dir); st.worktree = { ...wt, done: true }; saveState(dir, st);
  const r = roomInfo('closed');
  assert.deepEqual([r.status, r.closed, r.files], ['done', true, 0]);
  const d = dashboard();
  assert.deepEqual([ids(d.waiting), ids(d.merge), ids(d.recent)], [[], [], ['closed']]);
});
test('아직 대화가 없는 방은 새 방이고 최근에 나온다', () => {
  // [L2·BV] 기록 0개
  room('fresh', { title: '방금 만든 방' });
  const r = roomInfo('fresh');
  assert.deepEqual([r.status, r.unseen], ['new', false]);
  assert.ok(!r.last && !r.reply, '마지막 말도 미리보기도 없다');
  assert.deepEqual(ids(dashboard().recent), ['fresh']);
});
// [DT] 일하는 중: 돌리는 프로세스 / 아직 안 읽은 내 말 / 결론 정리 요청 중 하나라도 있으면
for (const [name, make] of [
  ['아직 AI가 읽지 않은 내 말이 있는', dir => postToInbox(dir, '이어서 이것도 해 줘')],
  ['결론 정리를 맡겨 둔', dir => postTask(dir, { op: 'doc', writer: 'claude' })],
]) test(`${name} 방은 일하는 중이다`, () => {
  // README: 답장을 보내면 바로 일하는 중으로 옮겨 간다
  const dir = room('busy', { title: '답장함', ...solo }, [ask, answer]);
  assert.equal(roomInfo('busy').status, 'waiting');
  make(dir);
  const r = roomInfo('busy');
  assert.deepEqual([r.status, r.wait, r.unseen], ['working', false, false], '일하는 중에는 입력 대기도 안 본 답도 아니다');
  const d = dashboard();
  assert.deepEqual([ids(d.working), ids(d.waiting)], [['busy'], []]);
});
test('합칠 것이 남은 방에 내가 또 말하면 일하는 중이고, 그동안은 합칠 수 없다', () => {
  // [Prio] 일하는 중 > 입력 대기
  const { dir, wt } = taskRoom('both', repo());
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  assert.equal(canMerge(roomInfo('both')), true);
  postToInbox(dir, '테스트도 붙여 줘');
  const d = dashboard();
  assert.deepEqual([ids(d.working), ids(d.merge), ids(d.waiting)], [['both'], [], []]); assert.equal(canMerge(d.working[0]), false);
});
test('죽은 프로세스의 잠금이 남아 있는 방은 일하는 중이 아니다', () => {
  // [L3·Neg] 토론 프로세스가 죽으면서 잠금 파일과 running 상태만 남은 방
  const dir = room('crashed', { title: '죽은 방', ...solo }, [ask, answer]);
  running(dir);
  writeFileSync(join(dir, 'room.lock'), String(deadPid()));
  const r = roomInfo('crashed');
  assert.deepEqual([r.running, r.status, r.speaking], [false, 'waiting', null]);
});
test('잠금만 있고 토론이 돌고 있지 않은 방은 일하는 중이 아니다', () => {
  // [L3·Neg] [DT] 잠금 있음 · status가 running 아님
  const dir = room('idle-lock', { title: '쉬는 방', ...solo }, [ask, answer]);
  writeFileSync(join(dir, 'room.lock'), String(process.pid));
  assert.deepEqual([roomInfo('idle-lock').running, roomInfo('idle-lock').status], [false, 'waiting']);
});

// ---------- 안 본 답 ----------
test('같은 밀리초에 쌓인 기록은 시각이 아니라 순서로 견준다', () => {
  // [L2·BV] ARCHITECTURE: 같은 밀리초에 쓴 기록이 있으므로 순서는 시각이 아니라 기록 순번으로 비교한다
  const ts = Date.now() - 1000;
  room('ai-last', { title: '답이 뒤', ...solo }, [{ ...ask, ts }, { ...answer, ts }]);
  room('me-last', { title: '내 말이 뒤', ...solo }, [{ ...answer, ts }, { ...ask, ts }]);
  assert.deepEqual([roomInfo('ai-last').status, roomInfo('ai-last').unseen], ['waiting', true]);
  assert.deepEqual([roomInfo('me-last').status, roomInfo('me-last').unseen], ['done', false]);
});
test('방을 열어 보면 안 본 답 표시만 사라지고 입력 대기에는 그대로 남는다', () => {
  // [L1·EP] [L3·Neg] README: 표시만 할 뿐 개수나 목록에는 영향이 없다
  const dir = room('peek', { title: '열어 봄', ...solo }, [ask, answer]);
  assert.equal(roomInfo('peek').unseen, true);
  const before = Date.now();
  touchSeen('peek');
  assert.ok(seenAt(dir) >= before, '본 시각을 적는다');
  const r = roomInfo('peek');
  assert.deepEqual([r.unseen, r.status], [false, 'waiting']);
  assert.deepEqual(ids(dashboard().waiting), ['peek']);
});
test('본 뒤에 AI가 또 답하면 다시 안 본 답이다', () => {
  // [ST] 안 봄 → 봄 → 새 답 → 안 봄
  const dir = join(ROOT, 'again');
  createRoom(dir, { cwd: dir, title: '또 답함', ...solo });
  const h = [], t = Date.now();
  appendHistory(dir, h, { ...ask, ts: t - 3000 }); appendHistory(dir, h, { ...answer, ts: t - 2000 });
  markSeen(dir, t - 1000);
  assert.equal(roomInfo('again').unseen, false);
  appendHistory(dir, h, { ...answer, text: '하나 더 고쳤어', ts: t });
  assert.equal(roomInfo('again').unseen, true);
});

// ---------- 미리보기 · 제목 · 프로젝트 ----------
test('미리보기는 답의 첫 줄만 굵게·코드·제목 표시를 떼고 보여 준다', () => {
  // [L1·EP]
  room('md', { title: '마크다운 답', ...solo }, [ask, { ...answer, text: '\n\n## **완료** `pnpm test` 통과\n둘째 줄은 안 보인다' }]);
  const r = roomInfo('md');
  assert.equal(r.reply.text, '완료 pnpm test 통과');
  assert.equal(r.last.text, '\n\n## **완료** `pnpm test` 통과\n둘째 줄은 안 보인다', '마지막 말 전문은 그대로 준다');
});
// [L2·BV] [Assumption] 미리보기 한 줄은 140자까지, 넘으면 140자 + …
for (const [len, want] of [[140, '가'.repeat(140)], [141, '가'.repeat(140) + '…']]) test(`미리보기 첫 줄이 ${len}자면 ${len > 140 ? '140자에서 줄인다' : '그대로 보인다'}`, () => {
  room('long', { title: '긴 답', ...solo }, [ask, { ...answer, text: '가'.repeat(len) }]);
  assert.equal(roomInfo('long').reply.text, want);
});
test('끝난 토론의 미리보기는 끝난 까닭과 결론을 함께 보여 준다', () => {
  // [L1·EP] [Assumption]
  room('ended', { title: '토론' }, [ask, { kind: 'ai', id: 'claude', label: 'Claude', text: 'A가 낫다' }, { kind: 'end', text: '합의로 끝남', status: 'consensus', proposal: { id: 1, name: '결론', text: 'A안으로 간다' } }]);
  const r = roomInfo('ended');
  assert.deepEqual([r.status, r.reply.label, r.reply.text], ['done', null, '합의로 끝남 · A안으로 간다']);
});
// [DT] [Assumption] 제목: 붙인 제목 > 첫 사용자 말 30자 > '새 대화방'
for (const [name, opts, events, want] of [
  ['붙인 제목이 있으면 그 제목', { title: '결제 오류 고치기' }, [ask], '결제 오류 고치기'],
  ['제목이 없으면 내 첫 말의 앞 30자', {}, [{ kind: 'user', text: '가나다라마바사아자차'.repeat(4) }], '가나다라마바사아자차'.repeat(3)],
  ['제목도 대화도 없으면 새 대화방', {}, [], ko('common.newRoom')],
]) test(`방 제목: ${name}`, () => {
  room('titled', opts, events);
  assert.equal(roomInfo('titled').title, want);
});
test('작업 폴더 없이 만든 방은 프로젝트가 없다', () => {
  // [L3·Neg] 방 폴더가 cwd인 방
  room('no-project', { title: '폴더 없이', ...solo }, [ask, answer]);
  const r = roomInfo('no-project');
  assert.deepEqual([r.project, r.projectName], [null, null]);
});
test('레포의 하위 폴더에서 연 작업 방은 그 하위 폴더가 프로젝트다', () => {
  // [L1·EP] 워크트리 경로가 아니라 원래 폴더
  const app = repo('mono');
  mkdirSync(join(app, 'packages', 'web'), { recursive: true }); writeFileSync(join(app, 'packages', 'web', 'index.js'), ''); git(app, 'add', '-A'); git(app, 'commit', '-qm', 'web');
  const dir = room('sub', { title: '하위 폴더 작업', cwd: join(app, 'packages', 'web'), mode: 'solo', with: 'codex' }, [ask, answer]);
  const wt = makeWorktree(join(app, 'packages', 'web'), 'sub');
  const st = loadState(dir); st.worktree = wt; st.cwd = join(wt.path, 'packages', 'web'); saveState(dir, st);
  const r = roomInfo('sub');
  assert.deepEqual([r.project, r.projectName], [tilde(join(app, 'packages', 'web')), 'web']);
});
test('같은 폴더를 링크 경로로 연 방도 실제 경로의 프로젝트로 묶인다', () => {
  // [Inv] ARCHITECTURE: 경로는 realpath로 비교한다
  const app = repo('linked-app'), link = join(tmp, `link-${++n}`);
  symlinkSync(app, link);
  room('via-real', { title: '실제 경로', cwd: app, ...solo }, [ask, answer]);
  room('via-link', { title: '링크 경로', cwd: link, ...solo }, [ask, answer]);
  assert.equal(roomInfo('via-link').project, roomInfo('via-real').project);
  assert.equal(roomInfo('via-link').projectName, 'linked-app');
});

// ---------- 묶기 ----------
test('목록은 마지막 대화가 최근인 방부터 나온다', () => {
  // [L1·EP]
  const t = Date.now();
  for (const [id, ago] of [['mid', 2], ['newest', 1], ['oldest', 3]]) room(id, { title: id, ...solo }, [{ ...ask, ts: t - ago * 3600e3 - 1 }, { ...answer, ts: t - ago * 3600e3 }]);
  assert.deepEqual(ids(dashboard().waiting), ['newest', 'mid', 'oldest']);
});
// [L2·BV] [Assumption] 최근 목록은 12개까지
for (const count of [12, 13]) test(`손댈 것 아닌 방이 ${count}개면 최근에는 ${Math.min(count, 12)}개가 최근 순으로 나온다`, () => {
  const t = Date.now();
  for (let i = 1; i <= count; i++) room(`done-${String(i).padStart(2, '0')}`, { title: `끝난 토론 ${i}` }, [{ ...answer, ts: t - i * 60_000 - 1 }, { ...ask, ts: t - i * 60_000 }]);
  assert.deepEqual(ids(dashboard().recent), Array.from({ length: Math.min(count, 12) }, (_, i) => `done-${String(i + 1).padStart(2, '0')}`));
});
test('답을 읽고 2일을 넘기면 저절로 보관으로 가고, AI가 새로 답하면 입력 대기로 돌아온다. 안 읽은 답은 1년이 지나도 그대로다', t => {
  // [L2·BV] [ST] 읽고 2일 넘게 두면 저절로 보관된다. AI가 새로 답하면 풀린다
  const t0 = Math.floor(Date.now() / 1000) * 1000;
  t.mock.timers.enable({ apis: ['Date'], now: t0 });
  const dir = join(ROOT, 'stale');
  createRoom(dir, { cwd: dir, title: '묵은 답', ...solo });
  const h = []; appendHistory(dir, h, { ...ask, ts: t0 - 1 }); appendHistory(dir, h, answer);
  const at = ms => { t.mock.timers.setTime(t0 + ms); const d = dashboard(); return [ids(d.waiting), ids(d.archived), d.archived[0]?.archived ?? null]; };
  const read = ms => { markSeen(dir, t0 + ms); utimesSync(join(dir, 'seen'), (t0 + ms) / 1000, (t0 + ms) / 1000); }; // 읽은 때는 파일 시각이다
  assert.deepEqual(at(365 * DAY), [['stale'], [], null], '안 읽은 답');
  read(0);
  assert.deepEqual(at(2 * DAY), [['stale'], [], null], '정확히 2일');
  assert.deepEqual(at(2 * DAY + 1), [[], ['stale'], 'auto'], '2일 + 1ms');
  appendHistory(dir, h, { ...answer, text: '다시 확인했어' }); // 2일 + 1ms 시각에 새 답
  assert.deepEqual(at(2 * DAY + 1), [['stale'], [], null], '새 답이 오면 풀린다');
  assert.deepEqual(at(9 * DAY), [['stale'], [], null], '새 답을 안 읽었으면 그대로');
  read(3 * DAY);
  assert.deepEqual(at(5 * DAY), [['stale'], [], null], '읽은 때부터 정확히 2일');
  assert.deepEqual(at(5 * DAY + 1), [[], ['stale'], 'auto']);
});
test('보관한 방은 손댈 것과 최근 어디에도 나오지 않고 보관한 방에만 나온다', () => {
  // [L3·Neg] README: 회색은 보관이다. 입력 대기·허들에서 빠지고 "보관됨"으로 간다
  room('kept-waiting', { title: '보관한 입력 대기', ...solo }, [ask, answer]);
  room('kept-done', { title: '보관한 끝난 방' }, [answer, ask]);
  setTag('kept-waiting', 'gray'); setTag('kept-done', 'gray');
  const d = dashboard();
  assert.deepEqual([ids(d.waiting), ids(d.merge), ids(d.working), ids(d.recent)], [[], [], [], []]);
  assert.deepEqual(ids(d.archived).sort(), ['kept-done', 'kept-waiting']);
  assert.deepEqual(d.archived.map(r => r.archived), ['tag', 'tag']);
});
test('색 태그를 단 방은 태그만 붙고 제자리에 나온다', () => {
  // [L3·Neg] README: 빨강·주황·노랑·초록·파랑·보라는 표시용
  room('tagged', { title: '파랑', ...solo }, [ask, answer]);
  setTag('tagged', 'blue');
  const d = dashboard();
  assert.deepEqual([ids(d.waiting), ids(d.archived), d.waiting[0].tag], [['tagged'], [], 'blue']);
});
test('열린 세션에도 태그와 입력 대기, 보관을 붙여 돌려준다', () => {
  // [L1·EP]
  setTag('sess-1', 'gray');
  const d = dashboard([], [{ id: 'sess-1', status: 'idle', reply: { text: '끝', ts: Date.now() } }, { id: 'sess-2', status: 'idle', state: 'blocked', since: Date.now() }]);
  assert.deepEqual(d.sessions.map(s => [s.id, s.tag, s.wait, s.archived]), [['sess-1', 'gray', true, 'tag'], ['sess-2', null, true, null]]);
});

// ---------- 최근에 바뀐 방 표시 ----------
test('오래 조용한 표시는 지우되 손댈 것은 남긴다', () => {
  // [L1·EP] [L3·Neg] 8일 조용한 방: 끝난 방의 표시는 지우고, 입력 대기와 합칠 것이 남은 방은 남긴다
  const app = repo();
  room('w1', { title: '안 본 답', cwd: app, ...solo }, [ask, answer]);
  room('r1', { title: '내가 이어 말함', cwd: app }, [answer, { kind: 'user', text: '다음' }]);
  const { wt } = taskRoom('m1', app);
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  for (const id of ['r1', 'm1', 'w1']) old(id);
  const d = dashboard();
  assert.ok(!existsSync(join(INDEX, 'r1')), '손댈 것 없이 오래 조용한 방은 표시를 지운다');
  assert.ok(!ids(d.recent).includes('r1'));
  assert.ok(['m1', 'w1'].every(id => ids(d.waiting).includes(id)));
  assert.ok(existsSync(join(INDEX, 'm1')) && existsSync(join(INDEX, 'w1')), '손댈 것의 표시는 남는다');
  // 지운 방도 검색으로는 찾는다
  assert.deepEqual(ids(searchRooms('내가 이어 말함').rooms), ['r1']);
});
test('끝난 방의 표시는 7일까지 남고 7일을 넘기면 지운다', t => {
  // [L2·BV] 표시 파일의 시각은 초 단위로만 믿을 수 있어 경계를 ±1분으로 본다 (7일 - 1분: 남음, 7일 + 1분: 지움)
  const t0 = Date.now();
  room('quiet', { title: '조용한 방' }, [answer, ask]);
  t.mock.timers.enable({ apis: ['Date'], now: t0 + 7 * DAY - 60_000 });
  assert.deepEqual(ids(dashboard().recent), ['quiet']);
  assert.ok(existsSync(join(INDEX, 'quiet')));
  t.mock.timers.setTime(t0 + 7 * DAY + 60_000);
  assert.deepEqual(ids(dashboard().recent), []);
  assert.ok(!existsSync(join(INDEX, 'quiet')));
  assert.ok(existsSync(join(ROOT, 'quiet', 'history.jsonl')), '방 자체는 지우지 않는다');
});
test('지운 방의 표시는 없애고 목록에 내지 않는다', () => {
  // [L3·Neg] [Inv] 방 폴더가 없어진 표시
  const dir = room('deleted', { title: '지운 방', ...solo }, [ask, answer]);
  room('alive', { title: '남은 방', ...solo }, [ask, answer]);
  rmSync(dir, { recursive: true });
  assert.deepEqual(ids(indexedRooms()), ['alive']);
  assert.deepEqual(readdirSync(INDEX), ['alive']);
});
test('회색을 단 방은 7일 넘게 조용해도 보관한 방에 남는다', () => {
  // [L3·Neg] README: 회색은 보관이다 … "보관됨"으로 간다. 직접 단 회색은 뗄 때까지 남는다
  room('kept', { title: '보관해 둔 방', ...solo }, [ask, answer]);
  setTag('kept', 'gray');
  old('kept');
  assert.deepEqual(ids(dashboard().archived), ['kept']);
});

// ---------- 검색 ----------
// 제목과 프로젝트가 다른 방 다섯 개. 기록 파일의 시각으로 최근 순서를 정한다 (숫자가 작을수록 최근)
function library() {
  const shop = repo('shop-api'), blog = repo('Blog');
  const list = [['pay', { title: '결제 오류 고치기', cwd: shop, ...solo }], ['cart', { title: '장바구니 결제 흐름 토론', cwd: shop }], ['post', { title: '글 목록 느림', cwd: blog, ...solo }], ['rss', { title: 'RSS 피드 추가', cwd: blog }], ['misc', { title: '폴더 없는 잡담' }]];
  list.forEach(([id, opts], i) => { const dir = room(id, opts, [ask, answer]); const t = Date.now() / 1000 - (i + 1) * 3600; utimesSync(join(dir, 'history.jsonl'), t, t); });
  return { shop, blog };
}
// [DT] README: 위쪽 찾기로 지난 방을 제목·프로젝트 이름으로 찾는다
for (const [name, q, opts, want] of [
  ['제목의 낱말로', '결제', {}, ['pay', 'cart']],
  ['프로젝트 이름으로', 'shop-api', {}, ['pay', 'cart']],
  ['여러 낱말은 모두 들어 있는 방만', '결제 토론', {}, ['cart']],
  ['제목의 낱말과 프로젝트 이름을 섞어서', '느림 blog', {}, ['post']],
  ['대소문자를 가리지 않고', 'rss BLOG', {}, ['rss']],
  ['없는 낱말이면 아무것도 없음', '환불', {}, []],
  ['빈 검색어면 전체를 최근 순으로', '', {}, ['pay', 'cart', 'post', 'rss', 'misc']],
  ['검색어가 null이어도 전체', null, {}, ['pay', 'cart', 'post', 'rss', 'misc']],
  ['토론만', '', { mode: 'debate' }, ['cart', 'rss', 'misc']],
  ['1:1 작업만', '', { mode: 'solo' }, ['pay', 'post']],
  ['방식과 낱말을 함께', '결제', { mode: 'solo' }, ['pay']],
]) test(`검색: ${name}`, () => {
  library();
  const s = searchRooms(q, opts);
  assert.deepEqual(ids(s.rooms), want);
  assert.equal(s.total, want.length);
});
// [L2·BV] 끊어서 주기: total은 전체 개수, rooms는 offset부터 limit개
for (const [name, opts, want] of [
  ['처음 2개', { offset: 0, limit: 2 }, ['pay', 'cart']],
  ['다음 2개', { offset: 2, limit: 2 }, ['post', 'rss']],
  ['마지막 하나 (offset = total - 1)', { offset: 4, limit: 2 }, ['misc']],
  ['끝을 넘긴 자리 (offset = total)', { offset: 5, limit: 2 }, []],
]) test(`검색 결과 끊어 주기: ${name}`, () => {
  library();
  const s = searchRooms('', opts);
  assert.deepEqual(ids(s.rooms), want);
  assert.equal(s.total, 5, 'total은 끊기 전 전체 개수');
});
test('검색 결과는 한 번에 30개까지 준다', () => {
  // [L2·BV] README: 30개씩. 31개 중 30개 + 나머지 1개
  for (let i = 0; i < 31; i++) room(`bulk-${i}`, { title: `묶음 방 ${i}` }, [ask]);
  const first = searchRooms('묶음'), rest = searchRooms('묶음', { offset: 30 });
  assert.deepEqual([first.total, first.rooms.length, rest.rooms.length], [31, 30, 1]);
  assert.equal(new Set([...ids(first.rooms), ...ids(rest.rooms)]).size, 31, '겹치거나 빠진 방이 없다');
});
test('작업 방은 워크트리 폴더 이름이 아니라 원래 레포 이름으로 찾는다', () => {
  // [L1·EP]
  taskRoom('wt-room', repo('ledger'));
  assert.deepEqual(ids(searchRooms('ledger').rooms), ['wt-room']);
});
test('휴지통의 방과 방이 아닌 폴더는 검색에 나오지 않는다', () => {
  // [L3·Neg] README: 삭제한 방은 ~/.lycao/.trash/로 옮겨진다
  room('alive', { title: '찾을 방' }, [ask]);
  const trashed = join(ROOT, '.trash', 'gone');
  mkdirSync(trashed, { recursive: true });
  writeFileSync(join(trashed, 'state.json'), readFileSync(join(ROOT, 'alive', 'state.json')));
  writeFileSync(join(trashed, 'history.jsonl'), readFileSync(join(ROOT, 'alive', 'history.jsonl')));
  mkdirSync(join(ROOT, 'uploads')); writeFileSync(join(ROOT, 'tags.json'), '{}');
  const s = searchRooms('');
  assert.deepEqual([ids(s.rooms), s.total], [['alive'], 1]);
});
test('검색은 최근에 바뀐 방 표시를 늘리지 않는다', () => {
  // [Inv] 검색으로 훑은 방이 대시보드에 딸려 들어오지 않는다
  room('shown', { title: '보이는 방', ...solo }, [ask, answer]);
  const hidden = join(ROOT, 'archived-long-ago');
  mkdirSync(hidden);
  writeFileSync(join(hidden, 'state.json'), JSON.stringify({ version: 2, mode: 'debate', title: '오래전 방', cwd: hidden, members: [] }));
  writeFileSync(join(hidden, 'history.jsonl'), JSON.stringify({ ts: 1, kind: 'ai', id: 'claude', label: 'Claude', text: '옛 답' }) + '\n');
  assert.deepEqual(ids(searchRooms('오래전').rooms), ['archived-long-ago']);
  assert.deepEqual(readdirSync(INDEX), ['shown']);
  assert.deepEqual(ids(indexedRooms()), ['shown']);
});

test('이미 있는 워크트리에서 바로 하는 대화는 원래 저장소의 프로젝트에 묶이고, 브랜치와 폴더는 워크트리의 것이다', () => {
  const shop = realpathSync(repo()), wt = join(dirname(shop), 'elsewhere-wt'); git(shop, 'worktree', 'add', '-q', '-b', 'feat/x', wt);
  room('wt-direct', { title: '이어서', mode: 'solo', with: 'claude', cwd: wt }, [{ kind: 'user', ts: 1, text: '해줘' }]);
  const r = roomInfo('wt-direct'); assert.deepEqual([r.project, r.projectName, r.branch, r.at], [tilde(shop), basename(shop), 'feat/x', tilde(wt)]);
  assert.equal(searchRooms(basename(shop)).total, 1);
});
