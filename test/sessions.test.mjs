// 열려 있는 Claude Code 세션 읽기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-cc-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const { openSessions } = await import('../lib/sessions.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const sdir = join(tmp, 'claude', 'sessions');
mkdirSync(sdir, { recursive: true });
const session = (pid, o) => writeFileSync(join(sdir, `${pid}.json`), JSON.stringify({ pid, kind: 'interactive', entrypoint: 'cli', status: 'idle', statusUpdatedAt: 1000, ...o }));
const line = (type, content, extra = {}) => JSON.stringify({ type, timestamp: '2026-12-10T08:00:00Z', message: { role: type, content }, ...extra });

test('살아 있는 대화형 세션만, 끝부분에서 마지막 지시와 답을 읽는다', () => {
  const cwd = '/tmp/proj/my_app', pdir = join(tmp, 'claude', 'projects', '-tmp-proj-my-app');
  mkdirSync(pdir, { recursive: true });
  // 앞부분을 크게 채워서 끝부분만 읽는지 본다 (첫 지시는 읽는 범위 밖)
  writeFileSync(join(pdir, 's1.jsonl'), [
    line('user', '아주 옛날 지시'), 'x'.repeat(300 * 1024),
    line('user', '테스트 고쳐줘'),
    line('assistant', [{ type: 'thinking', thinking: '...' }]),
    line('assistant', [{ type: 'text', text: '하위 에이전트 말' }], { isSidechain: true }),
    line('user', [{ type: 'tool_result', content: 'ok' }]),
    line('assistant', [{ type: 'text', text: '고쳤어.\n둘째 줄' }]),
    line('user', '<command-name>/clear</command-name>'),
  ].join('\n') + '\n');
  session(process.pid, { sessionId: 's1', cwd, entrypoint: 'orca' });
  session(process.pid + 1e6, { sessionId: 'dead', cwd }); // 끝난 프로세스
  session(process.ppid, { sessionId: 's2', cwd: '/tmp/other', kind: 'print' }); // 헤드리스 호출

  const [s, ...rest] = openSessions();
  assert.equal(rest.length, 0);
  assert.deepEqual([s.projectName, s.where, s.status], ['my_app', 'Orca', 'idle']);
  assert.deepEqual([s.reply.label, s.reply.text], ['Claude', '고쳤어.']);

  session(process.pid, { sessionId: 's1', cwd, status: 'busy' });
  assert.deepEqual([openSessions()[0].status, openSessions()[0].reply.text], ['working', '테스트 고쳐줘']);
});
