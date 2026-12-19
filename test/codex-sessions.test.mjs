// Codex 대화 기록(~/.codex/sessions/**/rollout-*.jsonl) 읽기 테스트.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-codex-'));
process.env.DUGOUT_CODEX_DIR = tmp;
const { codexTurnOf, readCodexTurns, codexUsageOf, codexStatusOf, findCodexTranscript } = await import('../lib/codex-sessions.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const sessDir = join(tmp, 'sessions', '2026', '12', '19');
mkdirSync(sessDir, { recursive: true });
const proj = join(tmp, 'my-app');
mkdirSync(proj, { recursive: true });

function writeRollout(name, lines) {
  const f = join(sessDir, name);
  writeFileSync(f, lines.map(x => JSON.stringify(x)).join('\n') + '\n');
  return f;
}

test('commentary는 생각으로, final_answer는 답으로, 시스템 주입 블록은 뺀다', () => {
  const mk = (role, content, phase) => ({ type: 'response_item', timestamp: '2026-12-19T01:00:00Z', payload: { type: 'message', role, content, ...(phase && { phase }) } });
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '<environment_context>...</environment_context>' }])), null);
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '# AGENTS.md instructions for /x' }])), null);
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '로그인 고쳐줘' }])).text, '로그인 고쳐줘');
  assert.equal(codexTurnOf(mk('assistant', [{ type: 'output_text', text: '먼저 파일을 읽어보겠습니다' }], 'commentary'), false), null);
  assert.deepEqual(codexTurnOf(mk('assistant', [{ type: 'output_text', text: '먼저 파일을 읽어보겠습니다' }], 'commentary'), true).role, 'think');
  assert.deepEqual([codexTurnOf(mk('assistant', [{ type: 'output_text', text: '고쳤습니다' }], 'final_answer')).role, codexTurnOf(mk('assistant', [{ type: 'output_text', text: '고쳤습니다' }], 'final_answer')).text], ['ai', '고쳤습니다']);
});

test('rollout 파일 찾기, 페이지네이션, 토큰·컨텍스트, 작업 상태 읽기', () => {
  const f = writeRollout('rollout-2026-12-19T01-00-00-abc.jsonl', [
    { type: 'session_meta', timestamp: '2026-12-19T01:00:00Z', payload: { id: 'abc', cwd: proj } },
    { type: 'turn_context', timestamp: '2026-12-19T01:00:01Z', payload: { cwd: proj, model: 'gpt-5.4' } },
    { type: 'event_msg', timestamp: '2026-12-19T01:00:02Z', payload: { type: 'task_started' } },
    { type: 'response_item', timestamp: '2026-12-19T01:00:02Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '테스트 고쳐줘' }] } },
    { type: 'response_item', timestamp: '2026-12-19T01:00:03Z', payload: { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: '확인 중' }] } },
    { type: 'event_msg', timestamp: '2026-12-19T01:00:04Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 12000, cached_input_tokens: 8000, output_tokens: 400, reasoning_output_tokens: 100 }, last_token_usage: { input_tokens: 5500, cached_input_tokens: 4000, output_tokens: 200 } } } },
    { type: 'response_item', timestamp: '2026-12-19T01:00:05Z', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: '모두 통과시켰습니다.' }] } },
    { type: 'event_msg', timestamp: '2026-12-19T01:00:06Z', payload: { type: 'task_complete' } },
  ]);

  assert.equal(findCodexTranscript(proj), f);
  assert.equal(findCodexTranscript(join(tmp, 'other')), null);

  const turns = readCodexTurns(f, { think: true });
  assert.deepEqual(turns.items.map(x => [x.role, x.text]), [['user', '테스트 고쳐줘'], ['think', '확인 중'], ['ai', '모두 통과시켰습니다.']]);
  assert.equal(turns.start, 0);

  assert.deepEqual(codexUsageOf(f), { input: 12000, cached: 8000, output: 500, context: 5500, model: 'gpt-5.4' });

  const st = codexStatusOf(f);
  assert.equal(st.working, false);
  assert.equal(st.reply.text, '모두 통과시켰습니다.');
});
