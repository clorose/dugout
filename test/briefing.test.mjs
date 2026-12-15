// 브리핑: 안 본 답 모으기, 정리 결과 잇기, 답장 보내기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-brief-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
process.env.DUGOUT_ORCA = process.env.DUGOUT_TMUX = '/nonexistent';
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const { ROOT, createRoom, appendHistory, loadHistory, loadState, saveState, markSeen } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { roomInfo } = await import('../lib/dashboard.mjs');
const { briefing, reply, parseReplies, parseTime, isDue } = await import('../lib/briefing.mjs');
const { setTag } = await import('../lib/tags.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const never = () => assert.fail('AI를 부르면 안 된다');
function room(id, cwd, text) {
  mkdirSync(cwd, { recursive: true });
  const dir = join(ROOT, id);
  createRoom(dir, { cwd, title: `${id} 제목`, mode: 'solo', with: 'claude' });
  appendHistory(dir, [], { kind: 'user', text: '해 줘' });
  appendHistory(dir, loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text });
  return dir;
}

test('안 본 답이 없으면 AI를 부르지 않는다', async () => {
  assert.deepEqual(await briefing({ ai: never, sessions: [] }), { items: [], todos: [], more: 0 });
});

test('입력 대기인 방과 세션만 모아(보관한 것은 빼고), 물어보는 것부터 돌려준다', async () => {
  const app = join(tmp, 'app'), api = join(tmp, 'api');
  room('r1', app, '다 고쳤어.\n' + '가'.repeat(5000) + '\n끝에서 묻기');
  room('r2', api, '본 답'); setTag('r2', 'gray');
  writeFileSync(join(app, 'TODO.md'), '- 문서 쓰기');
  const s = (id, unseen, canReply = true) => ({ id, unseen, canReply, title: id, status: 'idle', since: 1, projectName: 'api', reply: { text: `${id} 답`, ts: 1 } });
  let asked = '';
  const ai = async p => { asked = p; return '```json\n' + JSON.stringify({ items: [{ n: 1, line: '고침', ask: false, draft: '머지해' }, { n: 2, line: 'DB를 물어봄', ask: true, draft: 'SQLite로 해' }], todos: [{ n: 1, line: '문서 쓰기' }] }) + '\n```'; };
  const sessions = [s('cc:a', true, false), { ...s('cc:b', false), status: 'working' }, { ...s('cc:c', true), reply: { text: 'c 답', ts: 0 } }];
  const b = await briefing({ ai, sessions, todo: true });
  assert.deepEqual(b.items.map(x => [x.id, x.line, x.ask, x.draft]), [['cc:a', 'DB를 물어봄', true, ''], ['r1', '고침', false, '머지해'], ['cc:c', 'c 답', false, '']]);
  assert.match(asked, /끝에서 묻기/); assert.match(asked, /가운데 생략/); assert.doesNotMatch(asked, /본 답|cc:b/);
  assert.match(b.items[1].text, /^다 고쳤어/);
  assert.deepEqual(b.todos, [{ projectName: 'app', line: '문서 쓰기' }]);
  assert.equal(roomInfo('r1').status, 'waiting', '정리만으로는 본 것이 되지 않는다');
  await assert.rejects(briefing({ ai: async () => '모르겠어', sessions }), /정리하지 못했습니다/);
});

test('넘치는 답은 수로 알린다', async () => {
  const sessions = Array.from({ length: 23 }, (_, i) => ({ id: `cc:${i}`, unseen: true, title: 't', since: i + 1, reply: { text: 'x', ts: i + 1 } }));
  const b = await briefing({ ai: async () => '{}', rooms: [], sessions });
  assert.deepEqual([b.items.length, b.more, b.items[0].id], [20, 3, 'cc:22']);
});

test('답장은 그 방·세션으로, "머지해"는 바로 머지', async () => {
  const sent = [], opt = { send: (d, t) => sent.push([d, t]), sendSession: async (i, t) => sent.push([i, t]) };
  await reply({ kind: 'room', id: 'r1' }, ' 응 ', opt); await reply({ kind: 'session', id: 'tmux:%1' }, '고', opt);
  assert.deepEqual(sent, [[join(ROOT, 'r1'), '응'], ['tmux:%1', '고']]);
  assert.equal(roomInfo('r1').unseen, false, '답하면 본 것이다');
  for (const id of ['../r1', '없음', '..']) await assert.rejects(reply({ kind: 'room', id }, '응', opt), /방이 없습니다/);
  await assert.rejects(reply({ kind: 'room', id: 'r1' }, ' ', opt), /보낼 글/);

  const repo = join(tmp, 'repo'); mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  for (const k of ['AUTHOR', 'COMMITTER']) { process.env[`GIT_${k}_NAME`] = 't'; process.env[`GIT_${k}_EMAIL`] = 't@t'; }
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'init');
  const dir = room('w1', repo, '끝'), st = loadState(dir);
  st.worktree = makeWorktree(repo, 'w1'); st.cwd = st.worktree.path; saveState(dir, st);
  writeFileSync(join(st.cwd, 'b.txt'), 'x');
  assert.match(await reply({ kind: 'room', id: 'w1' }, '머지해줘', opt), /합쳤습니다/);
  assert.ok(existsSync(join(repo, 'b.txt'))); assert.equal(sent.length, 2);
});

test('번호 답장과 시각 읽기', () => {
  assert.deepEqual(parseReplies('1/ 응 커밋해 3/테스트 1/2만\n4. 그래', 5), [{ n: 1, text: '응 커밋해' }, { n: 3, text: '테스트 1/2만' }, { n: 4, text: '그래' }]);
  assert.deepEqual(parseReplies('응 그렇게 해', 1), [{ n: 1, text: '응 그렇게 해' }]);
  for (const t of ['응 그렇게 해', '9/ 응', '일단 1/ 응', '']) assert.deepEqual(parseReplies(t, 3), []);
  assert.deepEqual(['9', '9시', '09:30', '9시 반', '21시 5분', '25시', '아침', '9:70'].map(parseTime), ['09:00', '09:00', '09:30', '09:30', '21:05', null, null, null]);
  const at = h => new Date(2026, 0, 2, h);
  assert.deepEqual([isDue({ time: '09:00' }, at(8)), isDue({ time: '09:00', last: '2026-01-01' }, at(11)), isDue({ time: '09:00', last: '2026-01-02' }, at(11)), isDue({}, at(11)), isDue(null, at(11))], [false, true, false, false, false]);
});
