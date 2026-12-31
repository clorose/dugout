// 그냥 터미널에서 켠 Codex·Antigravity 찾기 (lib/term-ai.mjs). 근거: 2026-12-31에 codex 0.179.0, agy 1.6.5를 터미널에서 켜서 본 프로세스와 파일
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-term-'))), CODEX = join(tmp, 'codex'), AGY = join(tmp, 'agy');
Object.assign(process.env, { HOME: tmp, LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'c'), DUGOUT_CODEX_DIR: CODEX, DUGOUT_AGY_DIR: AGY });
const { agyFileIn, codexFilesOf, isTalk, statusOf, talksIn } = await import('../lib/term-ai.mjs'), { mergeSessions } = await import('../lib/live.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const J = JSON.stringify, uuid = n => `01a2cae7-0000-7000-8000-${String(n).padStart(12, '0')}`, T0 = Date.UTC(2026, 11, 31);
function rollout(n, { cwd = tmp, originator = 'codex-tui', source = 'cli', at, lines = [] }) {
  const d = join(CODEX, 'sessions/2026/12/31'), f = join(d, `rollout-2026-12-31T00-00-0${n}-${uuid(n)}.jsonl`); mkdirSync(d, { recursive: true });
  writeFileSync(f, [{ type: 'session_meta', payload: { id: uuid(n), cwd, originator, source } }, ...lines].map(x => J(x)).join('\n') + '\n'); utimesSync(f, at / 1000, at / 1000); return f;
}
const ev = (type, at) => ({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type } });

test('대화 화면만 고른다: 뒤에서 도는 하위 명령과 한 번 묻고 끝나는 것은 아니다', () => {
  for (const a of ['codex', 'codex 버그 고쳐 줘', 'codex -m gpt-x resume --last', '/opt/homebrew/bin/codex --cd /p -c a=b', 'node /x/bin/codex.js', 'codex -p exec 안녕']) assert.equal(isTalk('codex', a), true, a);
  for (const a of ['codex exec 해 줘', 'codex app-server', 'codex -c a=b app-server --listen stdio://', 'codex mcp list', 'codex --version', 'vim codex']) assert.equal(isTalk('codex', a), false, a);
  for (const a of ['agy', 'agy --mode plan -i 안녕', 'agy --conversation x']) assert.equal(isTalk('agy', a), true, a);
  for (const a of ['agy acp', 'agy -p 안녕', 'agy --print=안녕', 'agy models']) assert.equal(isTalk('agy', a), false, a);
});
test('감싸는 프로세스와 안쪽은 하나로 보고, AI가 띄운 AI는 뺀다', () => {
  const t = new Map([[10, { ppid: 1, args: '-zsh' }], [11, { ppid: 10, args: 'node /x/bin/codex.js' }], [12, { ppid: 11, args: '/x/vendor/codex' }], [20, { ppid: 10, args: 'claude' }], [21, { ppid: 20, args: 'zsh -c x' }], [22, { ppid: 21, args: 'agy' }], [30, { ppid: 10, args: 'agy' }]]);
  assert.deepEqual(talksIn(t).map(x => [x.pid, x.agent]), [[11, 'codex'], [30, 'agy']]);
});
test('Codex의 기록: 같은 폴더에서 켠 뒤로 쓴 것을 나중에 켠 것부터 하나씩 갖고, 이어 연 대화는 번호로 찾는다. lycao와 exec의 기록, 켜기 전 기록은 고르지 않는다', () => {
  const a = rollout(1, { at: T0 + 10e3 }), b = rollout(2, { at: T0 + 20e3 }), old = rollout(3, { at: T0 - 9e6 }); rollout(4, { at: T0 + 30e3, originator: 'lycao' }); rollout(5, { at: T0 + 31e3, source: 'exec' }); rollout(6, { at: T0 + 32e3, cwd: '/other' });
  const x = (pid, started, args = 'codex') => ({ pid, started, args, cwd: tmp });
  assert.deepEqual([...codexFilesOf([x(1, T0), x(2, T0 + 15e3)])].sort(), [[1, a], [2, b]]);
  assert.deepEqual([...codexFilesOf([x(3, T0 + 25e3)])], [], '아직 말하지 않았다'); assert.deepEqual([...codexFilesOf([x(4, T0 + 25e3, `codex resume ${uuid(3)}`)])], [[4, old]]);
});
test('일하는 중: 켜기 전에 시킨 일과 중단한 일은 끝난 것이다', () => {
  const run = rollout(7, { at: T0 + 5e3, lines: [ev('task_started', T0 + 5e3)] }), cut = rollout(8, { at: T0 + 6e3, lines: [ev('task_started', T0 + 5e3), ev('turn_aborted', T0 + 6e3)] });
  const on = (f, started) => statusOf({ agent: 'codex', started }, f).working; assert.deepEqual([on(run, T0), on(run, T0 + 60e3), on(cut, T0)], [true, false, false]); assert.equal(statusOf({ agent: 'codex', started: 0 }, null), null);
});
test('Antigravity의 기록은 열고 있는 대화 파일로 찾고, 도구를 부르지 않은 답이 마지막이면 쉬는 중이다', () => {
  const id = uuid(9), d = join(AGY, 'brain', id, '.system_generated/logs'), f = join(d, 'transcript_full.jsonl'), at = new Date().toISOString(); mkdirSync(d, { recursive: true });
  const user = { type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: at, content: '<USER_REQUEST>\n고쳐 줘\n</USER_REQUEST>' }, put = (...l) => writeFileSync(f, l.map(x => J(x)).join('\n') + '\n'), st = () => statusOf({ agent: 'agy', started: Date.now() - 60e3 }, f);
  put(user); assert.equal(agyFileIn(['/x/history.jsonl', `/x/conversations/${id}.db-wal`, `/x/conversations/${id}.db`]), f); assert.equal(agyFileIn([`/x/conversations/${uuid(99)}.db`]), null);
  assert.deepEqual([st().working, st().user.text], [true, '고쳐 줘']); put(user, { type: 'PLANNER_RESPONSE', created_at: at, content: '봅니다', tool_calls: [{ name: 'read_file', args: {} }] }); assert.equal(st().working, true);
  put(user, { type: 'PLANNER_RESPONSE', created_at: at, content: '끝' }); assert.deepEqual([st().working, st().reply.text], [false, '끝']);
  put(user); utimesSync(f, 1, 1); assert.equal(st().working, false, '오래 멈췄다');
});
test('목록: 답장은 iTerm2·Terminal.app 안에 있을 때만 된다', () => {
  const others = [1, 2].map(pid => ({ id: `tty:${pid}-a`, pid, agent: 'codex', cwd: '/p/app', started: 5, file: null, status: null }));
  const l = mergeSessions({ orca: null, panes: [], claude: [], others, table: new Map(), terms: new Map([[1, 'iterm']]) }); assert.deepEqual(l.map(x => [x.id, x.source, x.canReply, x.term, x.projectName, x.status]).sort(), [['tty:1-a', 'term', true, 'iterm', 'app', 'idle'], ['tty:2-a', 'term', false, undefined, 'app', 'idle']]);
});
