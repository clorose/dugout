// Codex 대화 기록(~/.codex/sessions/**/rollout-*.jsonl) 읽기 테스트 (lib/codex-sessions.mjs).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-codex-'));
process.env.DUGOUT_CODEX_DIR = tmp;
process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
const { codexTurnOf, readCodexTurns, codexUsageOf, codexStatusOf, findCodexTranscript } = await import('../lib/codex-sessions.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const sessDir = join(tmp, 'sessions', '2026', '12', '19');
mkdirSync(sessDir, { recursive: true });
// 테스트마다 작업 폴더와 rollout 파일을 따로 만든다 (같은 폴더의 다른 기록이 섞이지 않게)
let seq = 0;
const project = name => { const d = join(tmp, 'projects', `${name}-${++seq}`); mkdirSync(d, { recursive: true }); return d; };
function writeRollout(name, lines) {
  const f = join(sessDir, name);
  writeFileSync(f, lines.map(x => JSON.stringify(x)).join('\n') + '\n');
  return f;
}
const T = s => `2026-12-19T01:00:${String(s).padStart(2, '0')}Z`;
const mk = (role, content, phase) => ({ type: 'response_item', timestamp: '2026-12-19T01:00:00Z', payload: { type: 'message', role, content, ...(phase && { phase }) } });
const meta = cwd => ({ type: 'session_meta', timestamp: T(0), payload: { id: 'abc', cwd } });
const event = (type, s, more = {}) => ({ type: 'event_msg', timestamp: T(s), payload: { type, ...more } });
const user = (text, s) => ({ type: 'response_item', timestamp: T(s), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
const answer = (text, s, phase = 'final_answer') => ({ type: 'response_item', timestamp: T(s), payload: { type: 'message', role: 'assistant', phase, content: [{ type: 'output_text', text }] } });
const tokens = (s, total, last) => event('token_count', s, { info: { total_token_usage: total, ...(last && { last_token_usage: last }) } });
// 한 판이 끝난 평범한 기록
const finished = cwd => [
  meta(cwd),
  { type: 'turn_context', timestamp: '2026-12-19T01:00:01Z', payload: { cwd, model: 'gpt-5.4' } },
  { type: 'event_msg', timestamp: '2026-12-19T01:00:02Z', payload: { type: 'task_started' } },
  { type: 'response_item', timestamp: '2026-12-19T01:00:02Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '테스트 고쳐줘' }] } },
  { type: 'response_item', timestamp: '2026-12-19T01:00:03Z', payload: { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: '확인 중' }] } },
  { type: 'event_msg', timestamp: '2026-12-19T01:00:04Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 12000, cached_input_tokens: 8000, output_tokens: 400, reasoning_output_tokens: 100 }, last_token_usage: { input_tokens: 5500, cached_input_tokens: 4000, output_tokens: 200 } } } },
  { type: 'response_item', timestamp: '2026-12-19T01:00:05Z', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: '모두 통과시켰습니다.' }] } },
  { type: 'event_msg', timestamp: '2026-12-19T01:00:06Z', payload: { type: 'task_complete' } },
];

// ---------- codexTurnOf ----------
// [L1·EP] ARCHITECTURE: 도중 발언(phase: commentary)은 생각으로, final_answer는 최종 답으로
test('commentary는 생각으로, final_answer는 답으로, 시스템 주입 블록은 뺀다', () => {
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '<environment_context>...</environment_context>' }])), null);
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '# AGENTS.md instructions for /x' }])), null);
  assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text: '로그인 고쳐줘' }])).text, '로그인 고쳐줘');
  assert.equal(codexTurnOf(mk('assistant', [{ type: 'output_text', text: '먼저 파일을 읽어보겠습니다' }], 'commentary'), false), null);
  assert.deepEqual(codexTurnOf(mk('assistant', [{ type: 'output_text', text: '먼저 파일을 읽어보겠습니다' }], 'commentary'), true).role, 'think');
  assert.deepEqual([codexTurnOf(mk('assistant', [{ type: 'output_text', text: '고쳤습니다' }], 'final_answer')).role, codexTurnOf(mk('assistant', [{ type: 'output_text', text: '고쳤습니다' }], 'final_answer')).text], ['ai', '고쳤습니다']);
});

// [L3·Neg][DT] Codex가 넣는 글(환경·지침·권한·모드·스킬·중단 표시)은 사용자의 말이 아니다. 종류마다 따로 본다
test('Codex가 대화에 넣는 시스템 글은 사용자의 말로 읽지 않는다', () => {
  const rows = ['<environment_context>\n<cwd>/x</cwd>', '<INSTRUCTIONS>항상 한국어로', '<permissions instructions>sandbox: read-only', '<collaboration_mode>plan', '<skill>\n<name>test-design</name>', '<turn_aborted>사용자가 멈춤', '# AGENTS.md instructions for /Users/u/app'];
  for (const text of rows) assert.equal(codexTurnOf(mk('user', [{ type: 'input_text', text }])), null, text.split('\n')[0]);
});

// [L3·Neg] 사용자가 글 중간에 같은 태그를 썼을 뿐이면 사용자의 말이다
test('사용자가 글 중간에 태그 이름을 쓴 말은 그대로 사용자의 말이다', () => {
  const t = codexTurnOf(mk('user', [{ type: 'input_text', text: '설정의 <skill> 칸은 왜 비어 있어?' }]));
  assert.deepEqual([t.role, t.text, t.ts], ['user', '설정의 <skill> 칸은 왜 비어 있어?', Date.parse('2026-12-19T01:00:00Z')]);
});

// [L3·Neg] 말이 아닌 기록(도구 호출·결과·추론), 사용자·AI가 아닌 역할, 빈 답은 대화가 아니다
test('도구 호출·결과, 개발자 지침, 빈 답은 대화에 싣지 않는다', () => {
  const rows = [
    ['도구 호출', { type: 'response_item', timestamp: T(1), payload: { type: 'function_call', name: 'shell', arguments: '{}' } }],
    ['도구 결과', { type: 'response_item', timestamp: T(1), payload: { type: 'function_call_output', output: 'ok' } }],
    ['추론', { type: 'response_item', timestamp: T(1), payload: { type: 'reasoning', summary: [] } }],
    ['이벤트', event('task_started', 1)],
    ['개발자 지침', mk('developer', [{ type: 'input_text', text: '코드 스타일을 지켜라' }])],
    ['빈 답', mk('assistant', [{ type: 'output_text', text: '  ' }], 'final_answer')],
    ['빈 사용자 말', mk('user', [])],
    ['빈 줄', null],
  ];
  for (const [name, e] of rows) assert.equal(codexTurnOf(e, true), null, name);
});

// [L2·EP] 그림: 글 없이 그림만 보내도 말이다. 시스템 글에 그림이 붙었으면 그림만 남긴다
test('그림을 붙인 말은 그림 수를 싣는다', () => {
  const both = codexTurnOf(mk('user', [{ type: 'input_text', text: '이 화면 봐줘' }, { type: 'input_image', image_url: 'data:…' }, { type: 'input_image', image_url: 'data:…' }]));
  assert.deepEqual([both.text, both.images], ['이 화면 봐줘', 2]);
  const only = codexTurnOf(mk('user', [{ type: 'input_image', image_url: 'data:…' }]));
  assert.deepEqual([only.role, only.text, only.images], ['user', '', 1]);
  assert.equal('images' in codexTurnOf(mk('user', [{ type: 'input_text', text: '글만' }])), false);
});

// [L2·EP] 내용이 글자 하나로 오거나 칸이 여럿이면 글만 이어 읽는다
test('내용이 글자 그대로 오거나 여러 칸이어도 글을 읽는다', () => {
  assert.equal(codexTurnOf(mk('user', '  글자 그대로 온 말  ')).text, '글자 그대로 온 말');
  assert.equal(codexTurnOf(mk('assistant', [{ type: 'output_text', text: '첫 문단' }, { type: 'refusal', refusal: 'x' }, { type: 'output_text', text: '둘째 문단' }], 'final_answer')).text, '첫 문단\n둘째 문단');
});

// ---------- findCodexTranscript ----------
// [L1·EP][L3·Neg] 작업 폴더가 같은 기록을 찾는다. 다른 폴더의 기록은 주지 않는다
test('작업 폴더로 그 폴더의 rollout 파일을 찾는다', () => {
  const proj = project('my-app');
  const f = writeRollout('rollout-2026-12-19T01-00-00-find.jsonl', finished(proj));
  assert.equal(findCodexTranscript(proj), f);
  assert.equal(findCodexTranscript(join(tmp, 'other')), null);
});

// [L2·EP·invalid] 폴더를 모르면 찾지 않는다. rollout이 아닌 파일, 첫 줄이 세션 정보가 아닌 파일은 후보가 아니다
test('폴더를 안 주면 찾지 않고, rollout이 아니거나 첫 줄이 세션 정보가 아닌 파일은 고르지 않는다', () => {
  const proj = project('odd');
  assert.equal(findCodexTranscript(null), null); assert.equal(findCodexTranscript(''), null);
  writeRollout('notes-odd.jsonl', finished(proj));
  writeRollout('rollout-odd-no-meta.jsonl', finished(proj).slice(1));
  writeFileSync(join(sessDir, 'rollout-odd-broken.jsonl'), '{"type":"session_meta","payload":{"cwd":"' + proj + '\n');
  assert.equal(findCodexTranscript(proj), null);
});

// [Prio] 같은 폴더의 기록이 여럿이면 가장 최근 것, 최근 대화(hints)를 주면 그 말이 든 기록이 먼저다
test('같은 폴더의 기록이 여럿이면 가장 최근 것을, 최근 대화를 주면 그 대화가 든 것을 고른다', () => {
  const proj = project('twice');
  const older = writeRollout('rollout-twice-older.jsonl', [meta(proj), user('결제 모듈을 고쳐줘', 1), answer('결제 모듈을 고쳤습니다', 2)]);
  const newer = writeRollout('rollout-twice-newer.jsonl', [meta(proj), user('문서를 정리해줘', 1), answer('문서를 정리했습니다', 2)]);
  utimesSync(older, new Date('2026-12-19T01:00:00Z'), new Date('2026-12-19T01:00:00Z'));
  utimesSync(newer, new Date('2026-12-19T02:00:00Z'), new Date('2026-12-19T02:00:00Z'));
  assert.equal(findCodexTranscript(proj), newer);
  assert.equal(findCodexTranscript(proj, ['결제 모듈을 고쳐줘', '결제 모듈을   고쳤습니다']), older);
  assert.equal(findCodexTranscript(proj, ['어느 기록에도 없는 말']), newer, '겹치는 말이 없으면 최근 것');
});

// [L1·EP] ARCHITECTURE: 경로는 realpath로 비교한다 (/var와 /private/var)
test('작업 폴더는 링크를 풀어서 비교한다', () => {
  const proj = project('linked'), link = join(tmp, 'projects', 'linked-alias'); symlinkSync(proj, link);
  const f = writeRollout('rollout-linked.jsonl', finished(link)); // Codex는 링크 경로로 적었다
  assert.equal(findCodexTranscript(realpathSync(proj)), f);
  assert.equal(findCodexTranscript(link), f);
});

// ---------- readCodexTurns ----------
// [L1·EP] 대화 화면은 생각(commentary)도 차례대로 받는다
test('기록을 사용자 말·생각·답 순서대로 읽는다', () => {
  const f = writeRollout('rollout-turns.jsonl', finished(project('turns')));
  const turns = readCodexTurns(f, { think: true });
  assert.deepEqual(turns.items.map(x => [x.role, x.text]), [['user', '테스트 고쳐줘'], ['think', '확인 중'], ['ai', '모두 통과시켰습니다.']]);
  assert.equal(turns.start, 0);
});

// [L3·Neg] 마지막 답·브리핑은 글만 본다 → 생각을 달라고 하지 않으면 commentary는 빠진다
test('생각을 달라고 하지 않으면 도중 발언은 빠진다', () => {
  const f = writeRollout('rollout-nothink.jsonl', finished(project('nothink')));
  assert.deepEqual(readCodexTurns(f).items.map(x => [x.role, x.text]), [['user', '테스트 고쳐줘'], ['ai', '모두 통과시켰습니다.']]);
});

// [Inv] 끝에서부터 한 쪽씩: 빠지거나 겹치는 말 없이 처음까지 이어 읽는다
test('끝에서부터 한 쪽씩, 빠지거나 겹치는 말 없이 처음까지 읽는다', () => {
  const lines = [meta(project('pages'))];
  for (let i = 0; i < 25; i++) { lines.push(i % 2 ? answer(`${i}번째 말`, i) : user(`${i}번째 말`, i)); lines.push({ type: 'response_item', timestamp: T(i), payload: { type: 'function_call_output', output: '출력 '.repeat(200) } }); }
  const f = writeRollout('rollout-pages.jsonl', lines), got = []; let before = null, pages = 0;
  for (;;) { const r = readCodexTurns(f, { before, limit: 4 }); assert.ok(r.items.length <= 4); got.unshift(...r.items); pages++; if (!r.start) break; assert.ok(before === null || r.start < before); before = r.start; }
  assert.deepEqual(got.map(x => parseInt(x.text)), Array.from({ length: 25 }, (_, i) => i));
  assert.equal(pages, 7, '25개를 4개씩 → 7쪽');
  for (let i = 1; i < got.length; i++) assert.ok(got[i].at > got[i - 1].at);
});

// [L2·EP·invalid] 없는 파일은 빈 쪽
test('없는 기록 파일은 빈 쪽이다', () => {
  assert.deepEqual(readCodexTurns(join(tmp, '없는-rollout.jsonl')), { items: [], start: 0 });
});

// ---------- codexUsageOf ----------
test('codexUsageOf: 기록에 적힌 컨텍스트 크기를 준다', () => {
  const f = writeRollout('rollout-usage-window.jsonl', [meta(project('usage-window')), event('token_count', 2, { info: { total_token_usage: { input_tokens: 10, output_tokens: 5 }, last_token_usage: { input_tokens: 10 }, model_context_window: 475000 } })]);
  assert.equal(codexUsageOf(f).window, 475000);
});
// [L1·EP] CHANGELOG 0.2.0: Codex 기록에서 토큰/컨텍스트를 읽는다. 출력 = 출력 + 추론, 컨텍스트 = 마지막 턴의 입력
test('누적 토큰과 마지막 컨텍스트, 모델을 읽는다', () => {
  const f = writeRollout('rollout-usage.jsonl', finished(project('usage')));
  assert.deepEqual(codexUsageOf(f), { input: 12000, cached: 8000, output: 500, context: 5500, model: 'gpt-5.4' });
});

// [L1·EP] 토큰 기록은 누적이라 마지막 것이 지금까지의 합이다. 모델도 마지막으로 쓴 것
test('토큰 기록이 여러 번이면 마지막 것이 합계고, 모델은 마지막 턴의 것이다', () => {
  const proj = project('usage-many');
  const f = writeRollout('rollout-usage-many.jsonl', [meta(proj),
    { type: 'turn_context', timestamp: T(1), payload: { cwd: proj, model: 'gpt-5.1' } },
    tokens(2, { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 50 }, { input_tokens: 1000 }),
    { type: 'turn_context', timestamp: T(3), payload: { cwd: proj, model: 'gpt-5.4' } },
    tokens(4, { input_tokens: 4000, cached_input_tokens: 2500, output_tokens: 300 }, { input_tokens: 3000 }),
  ]);
  assert.deepEqual(codexUsageOf(f), { input: 4000, cached: 2500, output: 300, context: 3000, model: 'gpt-5.4' });
});

// [L2·EP·invalid] 합계가 없는 까닭마다 따로: 토큰 기록이 없음, 파일이 없음
test('토큰 기록이 아직 없으면 합계는 없다', () => {
  const proj = project('usage-none');
  assert.equal(codexUsageOf(writeRollout('rollout-usage-none.jsonl', [meta(proj), user('안녕', 1), event('token_count', 2, { info: null })])), null);
});
test('없는 기록 파일의 합계는 없다', () => {
  assert.equal(codexUsageOf(join(tmp, '없는-rollout.jsonl')), null);
});

// ---------- codexStatusOf ----------
// [L1·EP] ARCHITECTURE: 작업 상태는 task_started / task_complete로 읽는다
test('끝난 기록은 쉬는 중이고 마지막 답을 준다', () => {
  const f = writeRollout('rollout-status-done.jsonl', finished(project('status-done')));
  const st = codexStatusOf(f);
  assert.equal(st.working, false);
  assert.equal(st.reply.text, '모두 통과시켰습니다.');
  assert.deepEqual(st, { working: false, since: Date.parse('2026-12-19T01:00:06Z'), user: { text: '테스트 고쳐줘', ts: Date.parse('2026-12-19T01:00:02Z') }, reply: { text: '모두 통과시켰습니다.', ts: Date.parse('2026-12-19T01:00:05Z') } });
});

// [ST] 시작만 있고 끝이 없으면 일하는 중이다. 끝난 뒤 다시 시작해도 일하는 중이다
test('시작한 뒤 끝났다는 기록이 없으면 일하는 중이고 마지막 지시를 준다', () => {
  const proj = project('status-working');
  const f = writeRollout('rollout-status-working.jsonl', [meta(proj), event('task_started', 2), user('마이그레이션 돌려줘\n자세한 건 README', 2), answer('확인 중', 3, 'commentary')]);
  assert.deepEqual(codexStatusOf(f), { working: true, since: Date.parse(T(2)), user: { text: '마이그레이션 돌려줘', ts: Date.parse(T(2)) }, reply: undefined });
});
test('끝난 뒤 다시 시킨 기록은 일하는 중이고, 다시 끝나면 쉬는 중이다', () => {
  const proj = project('status-again');
  const lines = [meta(proj), event('task_started', 1), user('첫 지시', 1), answer('첫 답', 2), event('task_complete', 3), event('task_started', 10), user('둘째 지시', 10)];
  const f = writeRollout('rollout-status-again.jsonl', lines);
  assert.deepEqual([codexStatusOf(f).working, codexStatusOf(f).since, codexStatusOf(f).user.text, codexStatusOf(f).reply.text], [true, Date.parse(T(10)), '둘째 지시', '첫 답']);
  writeRollout('rollout-status-again.jsonl', [...lines, answer('둘째 답', 12), event('task_complete', 13)]);
  assert.deepEqual([codexStatusOf(f).working, codexStatusOf(f).since, codexStatusOf(f).reply.text], [false, Date.parse(T(13)), '둘째 답']);
});

// [L2·EP·invalid] 아직 한 번도 시키지 않은 기록, 없는 파일
test('아직 시킨 적 없는 기록은 쉬는 중이고, 없는 파일은 상태가 없다', () => {
  const f = writeRollout('rollout-status-fresh.jsonl', [meta(project('status-fresh'))]);
  assert.deepEqual(codexStatusOf(f), { working: false, since: null, user: undefined, reply: undefined });
  assert.equal(codexStatusOf(join(tmp, '없는-rollout.jsonl')), null);
});

// [L2·BV] README: Codex는 대화 기록으로 상태(일하는 중·끝남)를 읽는다 → 시작한 뒤 출력이 많이 쌓인 긴 작업도, 끝났다는 기록이 없으면 일하는 중이어야 한다
test('시작한 뒤 기록이 많이 쌓인 긴 작업도 끝나기 전에는 일하는 중이다', () => {
  const proj = project('status-long');
  const output = { type: 'response_item', timestamp: T(5), payload: { type: 'function_call_output', output: '테스트 로그 '.repeat(1500) } }; // 한 줄 약 25KB
  const f = writeRollout('rollout-status-long.jsonl', [meta(proj), event('task_started', 2), user('전체 테스트 돌려줘', 2), ...Array(16).fill(output)]); // 시작 뒤 약 400KB
  assert.equal(codexStatusOf(f).working, true);
});

test('codexUsageOf: 마지막 턴의 노력 수준을 준다', () => {
  const proj = project('usage-effort');
  const f = writeRollout('rollout-usage-effort.jsonl', [meta(proj), { type: 'turn_context', timestamp: T(1), payload: { cwd: proj, model: 'gpt-6-luna', effort: 'low' } }, tokens(2, { input_tokens: 10, output_tokens: 5 }, { input_tokens: 10 })]);
  assert.equal(codexUsageOf(f).effort, 'low');
});

test('codexUsageOf: 마지막 턴의 권한을 준다', () => {
  const proj = project('usage-perm');
  const at = (name, p) => codexUsageOf(writeRollout(`rollout-perm-${name}.jsonl`, [meta(proj), { type: 'turn_context', timestamp: T(1), payload: { cwd: proj, model: 'gpt-6-luna', ...p } }, tokens(2, { input_tokens: 10, output_tokens: 5 }, { input_tokens: 10 })])).perm;
  const box = type => ({ sandbox_policy: { type } });
  assert.equal(at('full', { ...box('danger-full-access'), approval_policy: 'never' }), 'full');
  assert.equal(at('auto', { ...box('workspace-write'), approval_policy: 'on-request', approvals_reviewer: 'auto_review' }), 'auto');
  assert.equal(at('edit', { ...box('workspace-write'), approval_policy: 'on-request', approvals_reviewer: 'user' }), 'edit');
  assert.equal(at('ask', { ...box('read-only'), approval_policy: 'on-request' }), 'ask');
  assert.equal(at('read', { ...box('read-only'), approval_policy: 'never' }), 'read');
  assert.equal(at('none', {}), undefined);
});

// 0.7: 터미널·Orca 대화에서도 한 일과 걸린 시간이 보인다
test('대화 화면으로 읽으면 Codex가 한 일과 걸린 초를 준다', () => {
  const item = (s, i) => event('item_completed', s, { item: i });
  const f = writeRollout('rollout-did.jsonl', [event('task_started', 1), user('고쳐줘', 1), item(2, { type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'cat a.js'], parsed_cmd: [{ type: 'read', cmd: 'cat a.js' }] }),
    item(3, { type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'pnpm test'], parsed_cmd: [] }), item(4, { type: 'FileChange', changes: { '/w/a.js': {}, '/w/b.js': {} } }), item(4, { type: 'Extension', kind: 'web.search', query: 'node test' }), item(4, { type: 'AgentMessage' }), answer('고쳤어', 5), event('task_complete', 6, { duration_ms: 4400 })]);
  assert.deepEqual(readCodexTurns(f, { think: true }).items.map(x => [x.role, x.tool ?? x.text, x.what ?? x.took]), [['user', '고쳐줘', undefined], ['tool', 'read', 'cat a.js'], ['tool', 'run', 'pnpm test'], ['tool', 'edit', 'a.js b.js'], ['tool', 'web', 'node test'], ['ai', '고쳤어', 4]]);
  assert.deepEqual(readCodexTurns(f).items.map(x => x.role), ['user', 'ai']);
});
