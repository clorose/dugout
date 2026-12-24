// 지금 도는 서브에이전트 (lib/subagents.mjs). 줄과 meta의 모양은 Claude Code 2.1.355가 실제로 남긴 것 (2026-12-25)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withAgents } from '../lib/subagents.mjs';
import { tasksOf, usageOf } from '../lib/transcript.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dg-sub-')); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const T = s => `2026-12-20T03:00:${String(s).padStart(2, '0')}Z`, at = s => Date.parse(T(s));
const usage = (context, output) => ({ input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: context - 2, output_tokens: output });
let n = 0;
const call = (id, name, input, s, more) => ({ type: 'assistant', timestamp: T(s), message: { id: `m${++n}`, role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'tool_use', id, name, input }], usage: usage(1000, 10) }, ...more });
const result = (id, s, toolUseResult, more) => ({ type: 'user', timestamp: T(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, ...(toolUseResult && { toolUseResult }), ...more });
const said = (text, s) => ({ type: 'user', timestamp: T(s), message: { role: 'user', content: text } });
const done = (id, s) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: T(s), content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` });
const side = { isSidechain: true };
function chat(name, lines) {
  const file = join(tmp, `${name}.jsonl`), dir = join(tmp, name, 'subagents'), put = l => l.map(x => JSON.stringify(x) + '\n').join('');
  mkdirSync(dir, { recursive: true }); writeFileSync(file, put(lines));
  return { file, add: (...l) => appendFileSync(file, put(l)), agent: (id, callId, what, l = []) => { writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'general-purpose', description: what, toolUseId: callId, model: 'haiku' })); writeFileSync(join(dir, `agent-${id}.jsonl`), put(l.map(x => ({ ...x, ...side })))); }, agentAdd: (id, ...l) => appendFileSync(join(dir, `agent-${id}.jsonl`), put(l.map(x => ({ ...x, ...side })))) };
}
const list = (c, busy = true) => withAgents(c.file, tasksOf(c.file), busy);

test('백그라운드 서브에이전트에 모델, 마지막에 한 일, 토큰을 붙인다. 명령에는 붙이지 않는다', () => {
  const c = chat('bg', [said('해 줘', 0), call('t1', 'Agent', { description: '시안 만들기', prompt: 'x' }, 1), result('t1', 2, { isAsync: true, agentId: 'a1', description: '시안 만들기' }), call('t2', 'Bash', { command: 'make', description: '빌드' }, 3), result('t2', 4, { backgroundTaskId: 'b1' })]);
  c.agent('a1', 't1', '시안 만들기', [said('x', 2), call('s1', 'Read', { file_path: '/Users/x/긴/길/index.html' }, 3)]);
  assert.deepEqual(list(c, false), [{ id: 'a1', what: '시안 만들기', at: at(2), agent: { model: 'claude-opus-5-6', step: { tool: 'read', what: 'index.html' }, tokens: 1010 } }, { id: 'b1', what: '빌드', at: at(4) }]);
  c.agentAdd('a1', result('s1', 5), call('s2', 'Bash', { command: 'cd /a && pnpm test' }, 6)); // 일이 나아가면 따라 바뀐다. 쓴 양은 답마다 더한다
  assert.deepEqual(list(c, false)[0].agent, { model: 'claude-opus-5-6', step: { tool: 'run', what: 'pnpm test' }, tokens: 1020 });
  assert.equal(usageOf(c.file).context, 1000); // 서브에이전트의 토큰은 대화의 것과 섞이지 않는다
  c.add(done('a1', 7)); assert.deepEqual(list(c).map(t => t.id), ['b1']);
});

test('끝나기를 기다리는 서브에이전트도 보인다. 끄는 ID는 없고, 결과가 오거나 답이 끝나면 사라진다', () => {
  const c = chat('fg', [said('해 줘', 0), call('t1', 'Agent', { description: '조사 하나' }, 1), call('t2', 'Agent', { description: '조사 둘' }, 1)]);
  c.agent('a1', 't1', '조사 하나'); c.agent('a2', 't2', '조사 둘', [call('s1', 'WebSearch', { query: '야구' }, 3)]);
  assert.deepEqual(list(c), [{ what: '조사 하나', at: at(1), agent: {} }, { what: '조사 둘', at: at(1), agent: { model: 'claude-opus-5-6', step: { tool: 'web', what: '야구' }, tokens: 1010 } }]);
  assert.deepEqual(list(c, false), []);
  c.add(result('t1', 5)); assert.deepEqual(list(c).map(t => t.what), ['조사 둘']);
});

test('중단했거나 꺼지면서 결과 없이 남은 서브에이전트는 돌고 있지 않다', () => {
  const cut = chat('cut', [said('해 줘', 0), call('t1', 'Agent', { description: '끊은 것' }, 1), result('t1', 2, 'User rejected tool use')]); cut.agent('a1', 't1', '끊은 것');
  assert.deepEqual(list(cut), []);
  const dead = chat('dead', [said('해 줘', 0), call('t1', 'Agent', { description: '꺼진 것' }, 1), said('다시 해 줘', 9)]); dead.agent('a1', 't1', '꺼진 것');
  assert.deepEqual(list(dead), []);
});

test('끝난 서브에이전트에게 말을 보내 다시 깨우면 같은 이름으로 다시 보인다', () => {
  const c = chat('wake', [said('해 줘', 0), call('t1', 'Agent', { description: '시안' }, 1), result('t1', 2, { isAsync: true, agentId: 'a1' }), done('a1', 3)]); c.agent('a1', 't1', '시안');
  assert.deepEqual(list(c), []);
  c.add(call('t2', 'SendMessage', { to: 'a1', message: '고쳐', description: '다른 말' }, 5), result('t2', 6, { success: true, resumedAgentId: 'a1' }));
  assert.deepEqual(list(c).map(t => [t.id, t.what, t.at]), [['a1', '시안', at(6)]]);
});

test('서브에이전트가 또 띄운 것도 보인다. 이미 있는 것은 두 번 나오지 않는다', () => {
  const c = chat('deep', [said('해 줘', 0), call('t1', 'Agent', { description: '부모' }, 1), result('t1', 2, { isAsync: true, agentId: 'p1' })]);
  c.agent('p1', 't1', '부모', [said('x', 2), call('s1', 'Agent', { description: '자식' }, 3), call('s2', 'Agent', { description: '뒤 자식' }, 3), result('s2', 4, { isAsync: true, agentId: 'k2' })]); c.agent('k1', 's1', '자식'); c.agent('k2', 's2', '뒤 자식');
  assert.deepEqual(list(c, false).map(t => [t.id, t.what]), [['p1', '부모'], [undefined, '자식'], [undefined, '뒤 자식']]);
  assert.deepEqual(withAgents(c.file, [...tasksOf(c.file), { id: 'k2', what: '뒤 자식', at: 1 }], false).map(t => t.what), ['부모', '뒤 자식', '자식']); // 1:1 채널은 Claude가 손자까지 알려 줄 수 있다
  c.agentAdd('p1', result('s1', 6)); assert.deepEqual(list(c, false).map(t => t.what), ['부모', '뒤 자식']);
});

test('서브에이전트를 쓴 적이 없거나 기록이 없으면 받은 것을 그대로 준다', () => {
  const l = [{ id: 'b', what: '빌드', at: 1 }]; assert.equal(withAgents(null, l, true), l); assert.equal(withAgents(join(tmp, '없음.jsonl'), l, true), l);
});
