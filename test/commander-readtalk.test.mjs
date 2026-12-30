// 감독이 맡은 대화 읽기(readTalk): 대화 내용, 마지막 답, 일하는 중인지, 대화가 바뀌었는지 가리는 지문(mark).   node --test
// 근거: ARCHITECTURE.md `lib/commander.mjs` "대화와 작업 폴더를 읽기만 하고 … 읽는 사이 대화가 바뀌어도 지은 답은 보내지 않는다",
//   AGENTS.md "위험 행위 차단 규칙(risky, 대화 변경 감지 등)을 느슨하게 하지 않는다"
// 열린 세션 쪽(보기 전용, 허락 대기)은 실제 세션이 있어야 해서 여기서는 "없는 세션"만 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-readtalk-')));
Object.assign(process.env, { HOME: tmp, LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_LSOF: '/nonexistent' });
mkdirSync(join(tmp, 'root', '.index'), { recursive: true });
const { ROOT, createRoom, appendHistory, loadHistory, postToInbox, acquireLock, releaseLock } = await import('../lib/room.mjs');
const { readTalk } = await import('../lib/commander.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const PROJ = join(tmp, 'dev', 'shop'); mkdirSync(PROJ, { recursive: true });
const say = (dir, kind, text, more = {}) => appendHistory(dir, loadHistory(dir), kind === 'ai' ? { kind, id: 'claude', label: 'Claude', text, ...more } : { kind, text, ...more });
// 1:1 작업 방 하나. talk = [[kind, text], …]
function room(id, talk, cwd = PROJ) {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd, title: `${id} 작업`, mode: 'solo', with: 'claude' });
  for (const [kind, text] of talk) say(dir, kind, text);
  return dir;
}
const BASIC = [['user', '결제 테스트 고쳐줘'], ['ai', '고쳤습니다. 커밋할까요?']];

test('작업 방의 대화를 순서대로 읽고, 마지막 AI 답과 작업 폴더를 같이 준다', async () => {
  // [L1·EP]
  room('basic', [['user', '결제 테스트 고쳐줘'], ['ai', '원인을 찾았습니다.'], ['user', '그럼 고쳐'], ['ai', '고쳤습니다. 커밋할까요?']]);
  const t = await readTalk({ kind: 'room', id: 'basic' });
  assert.deepEqual(t.turns, [{ role: 'user', text: '결제 테스트 고쳐줘' }, { role: 'ai', text: '원인을 찾았습니다.' }, { role: 'user', text: '그럼 고쳐' }, { role: 'ai', text: '고쳤습니다. 커밋할까요?' }]);
  assert.equal(t.answer, '고쳤습니다. 커밋할까요?');
  assert.equal(t.cwd, PROJ);
  assert.equal(t.busy, null);
  assert.match(t.mark, /^[0-9a-f]{16}$/);
});

test('사용자 말과 AI 답이 아닌 기록(알림, 머지 기록)은 대화로 넘기지 않는다', async () => {
  // [L3·Neg] 감독이 판단할 자료는 사용자와 AI가 한 말뿐이다
  const dir = room('notes', BASIC);
  say(dir, 'system', '🔀 main 브랜치에 합쳤습니다', { event: 'merge' });
  const t = await readTalk({ kind: 'room', id: 'notes' });
  assert.deepEqual(t.turns.map(x => x.role), ['user', 'ai']);
  assert.equal(t.answer, '고쳤습니다. 커밋할까요?');
});

test('AI가 아직 답하지 않은 방은 마지막 답이 빈 글이다', async () => {
  // [L2·EP]
  room('no-answer', [['user', '결제 테스트 고쳐줘']]);
  const t = await readTalk({ kind: 'room', id: 'no-answer' });
  assert.deepEqual([t.turns.length, t.answer], [1, '']);
});

test('방 id가 데이터 폴더 밖을 가리키면 읽지 않는다', async t => {
  // [L3·Neg] 웹에서 받은 id로 다른 폴더의 기록을 읽으면 안 된다
  room('safe', BASIC);
  for (const id of ['../root/safe', '..', 'safe/../safe', '/etc', 'safe/', '']) await t.test(JSON.stringify(id), async () => assert.rejects(readTalk({ kind: 'room', id }), koRe('err.noWorkRoom')));
});

test('없는 방은 읽지 못했다고 알린다', async () => {
  // [L2·EP·invalid] 실패 원인이 "이상한 id"와 달라 따로 본다
  await assert.rejects(readTalk({ kind: 'room', id: 'no-such-room' }), koRe('err.noWorkRoom'));
});

test('없는 세션은 찾지 못했다고 알린다', async () => {
  // [L2·EP·invalid]
  await assert.rejects(readTalk({ kind: 'session', id: 'cc:no-such-session' }), koRe('err.talkGone'));
});

test('작업 폴더가 없어졌으면 감독은 데이터 폴더에서 돈다', async () => {
  // [Assumption] 없는 폴더에서 CLI를 띄우지 않는다
  const gone = join(tmp, 'dev', 'removed'); mkdirSync(gone);
  room('gone-cwd', BASIC, gone); rmSync(gone, { recursive: true });
  assert.equal((await readTalk({ kind: 'room', id: 'gone-cwd' })).cwd, ROOT);
});

test('대화가 그대로면 지문(mark)이 같고, 누가 말을 보태면 달라진다', async t => {
  // [ST] 대화 변경 감지의 재료
  const dir = room('mark', BASIC);
  const read = async () => (await readTalk({ kind: 'room', id: 'mark' })).mark;
  const first = await read();
  await t.test('다시 읽어도 같다', async () => assert.equal(await read(), first));
  await t.test('사용자가 말을 보태면 달라진다', async () => { say(dir, 'user', '아니 커밋은 잠깐 기다려'); assert.notEqual(await read(), first); });
  await t.test('AI가 답을 보태면 또 달라진다', async () => { const before = await read(); say(dir, 'ai', '알겠습니다. 기다리겠습니다.'); assert.notEqual(await read(), before); });
});

test('아직 AI가 읽지 않은 말이 대기 중이면 일하는 중으로 본다', async () => {
  // [L3·Neg] 일하는 중인 대화에는 지은 답을 보내지 않는다
  const dir = room('queued', BASIC);
  assert.equal((await readTalk({ kind: 'room', id: 'queued' })).busy, null);
  postToInbox(dir, '테스트도 돌려');
  assert.equal((await readTalk({ kind: 'room', id: 'queued' })).busy, '일하는 중');
});

test('방에서 AI가 돌고 있으면(room.lock + running) 일하는 중으로 본다. 켜 둔 채 다음 말을 기다리는 것은 아니다', async () => {
  // [L3·Neg] README "한 방에서 토론을 돌리는 프로세스는 하나다(room.lock)". 1:1 작업은 답한 뒤에도 잠금을 쥐고 기다린다 (lib/room.mjs isBusy)
  const dir = room('locked', BASIC), file = join(dir, 'state.json'), status = v => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), status: v }));
  assert.equal(acquireLock(dir), true);
  try {
    status('running'); assert.equal((await readTalk({ kind: 'room', id: 'locked' })).busy, '일하는 중');
    status('idle'); assert.equal((await readTalk({ kind: 'room', id: 'locked' })).busy, null);
  }
  finally { releaseLock(dir); }
  assert.equal((await readTalk({ kind: 'room', id: 'locked' })).busy, null, '끝나면 풀린다');
});
