// Claude Code 대화 기록 읽기: 한 줄 풀기, 끝에서부터 한 쪽씩, 도구·대기 중인 말, 기록 찾기, 토큰 (lib/transcript.mjs).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-tr-'));
process.env.DUGOUT_CLAUDE_DIR = tmp;
process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
const { readTurns, findTranscript, turnOf, textOf, transcriptOf, usageOf, tasksOf, packingOf, waitingIn, lastStep } = await import('../lib/transcript.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
mkdirSync(join(tmp, 'projects', '-p-app'), { recursive: true }); mkdirSync(join(tmp, 'projects', '-p-app-sub'), { recursive: true });
const msg = (type, content, more) => ({ type, timestamp: '2026-12-10T08:00:00Z', message: { role: type, content }, ...more });
const save = (id, list, cwd = '/p/app') => { const f = transcriptOf(cwd, id); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, list.map(x => JSON.stringify(x)).join('\n') + '\n'); return f; };
const queued = more => ({ type: 'attachment', timestamp: '2026-12-10T08:00:00Z', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '도중에 한 말', origin: { kind: 'human' }, ...more } });

// ---------- turnOf · textOf ----------
// [L1·EP] 사용자가 쓴 말: 붙여넣기, 숨은 알림, 도중에 보낸 말, 명령, 그림
test('사용자가 쓴 말은 붙여넣기로 시작해도, 일하는 도중에 보내도 나온다', () => {
  const t = (...a) => turnOf(msg(...a));
  assert.equal(t('user', '<pasted_content id="1">\n로그\n</pasted_content id="1">\n이거 뭐야').text, '로그\n\n이거 뭐야');
  assert.equal(t('user', '<system-reminder>숨김</system-reminder>\n진짜 말').text, '진짜 말');
  assert.deepEqual([turnOf(queued()).role, turnOf(queued()).text], ['user', '도중에 한 말']);
  assert.deepEqual(t('user', '<command-name>/effort</command-name>\n<command-args>high</command-args>').text, '/effort high');
  assert.equal(t('user', [{ type: 'image' }]).images, 1);
});

// [L3·Neg] 사용자의 말도 AI의 답도 아닌 줄은 대화에 싣지 않는다 (줄마다 이름을 붙여 어느 것이 깨졌는지 보이게)
test('도구 결과·생각·하위 에이전트·요약·알림·프로그램이 넣은 글은 대화가 아니다', () => {
  const rows = [
    ['작업 알림', msg('user', '<task-notification>끝</task-notification>')],
    ['도구 결과', msg('user', [{ type: 'tool_result', content: 'x' }])],
    ['압축 요약', msg('user', '요약', { isCompactSummary: true })],
    ['메타 줄', msg('user', 'x', { isMeta: true })],
    ['다른 세션이 보낸 말', msg('user', '다른 세션', { origin: { kind: 'peer' } })],
    ['생각만 있는 답(생각을 안 볼 때)', msg('assistant', [{ type: 'thinking', thinking: 'x' }])],
    ['하위 에이전트의 말', msg('assistant', '하위', { isSidechain: true })],
    ['로컬 명령 출력', msg('user', '<local-command-stdout>Compacted</local-command-stdout>')],
    ['셸 입력', msg('user', '<bash-input>ls</bash-input>')],
    ['훅이 넣은 글', msg('user', '<user-prompt-submit-hook>검사 통과</user-prompt-submit-hook>')],
    ['중단 표시', msg('user', '[Request interrupted by user]')],
    ['알림만 있고 글이 없는 말', msg('user', '<system-reminder>숨김</system-reminder>')],
    ['도중에 넣은 것이 명령(prompt가 아님)', queued({ commandMode: 'bash' })],
    ['도중에 넣은 메타 글', queued({ isMeta: true })],
    ['다른 프로그램이 도중에 넣은 말', queued({ origin: { kind: 'task' } })],
    ['다른 종류의 첨부', { type: 'attachment', timestamp: '2026-12-10T08:00:00Z', attachment: { type: 'file', prompt: 'x' } }],
    ['빈 답', msg('assistant', [{ type: 'text', text: '   ' }])],
    ['빈 줄', null],
  ];
  for (const [name, e] of rows) assert.equal(turnOf(e), null, name);
});

// [L1·EP] README: AI의 생각(thinking)은 대화 화면에서만 흐리게 보인다 → think를 켰을 때만 { role: 'think' }
test('생각은 대화 화면이 달라고 할 때만 생각으로 나온다', () => {
  const e = msg('assistant', [{ type: 'thinking', thinking: '파일부터 읽자' }, { type: 'thinking', thinking: '그다음 테스트' }]);
  assert.equal(turnOf(e), null);
  assert.deepEqual(turnOf(e, true), { role: 'think', text: '파일부터 읽자\n그다음 테스트', ts: Date.parse('2026-12-10T08:00:00Z') });
});

// [Prio] 글과 생각이 한 답에 같이 있으면 글이 답이다 (생각을 켜도)
test('답에 글과 생각이 같이 있으면 글만 답으로 나온다', () => {
  const e = msg('assistant', [{ type: 'thinking', thinking: '속으로' }, { type: 'text', text: '고쳤습니다.' }, { type: 'tool_use', id: 't1', name: 'Edit' }, { type: 'text', text: '테스트도 돌렸습니다.' }]);
  assert.deepEqual(turnOf(e, true), { role: 'ai', text: '고쳤습니다.\n테스트도 돌렸습니다.', ts: Date.parse('2026-12-10T08:00:00Z') });
});

// [L1·EP] README: AI가 말할 때마다 토큰(입력·캐시·출력)을 보인다. 입력 = 새 입력 + 캐시에 쓴 것 + 캐시에서 읽은 것
test('답에는 그 턴의 토큰과 모델이 붙는다', () => {
  const e = { type: 'assistant', timestamp: '2026-12-10T08:00:00Z', message: { role: 'assistant', model: 'claude-opus', content: '끝', usage: { input_tokens: 20, cache_creation_input_tokens: 80, cache_read_input_tokens: 200, output_tokens: 30 } } };
  assert.deepEqual(turnOf(e).usage, { input: 300, cached: 200, output: 30, model: 'claude-opus' });
  assert.equal('usage' in turnOf(msg('assistant', '토큰 기록 없는 답')), false);
});

// [L2·EP] 명령은 "/이름 인자"로, 글 속에 명령 태그가 섞인 말은 명령이 아니다
test('명령은 인자가 없어도 명령으로 읽고, 글 중간에 명령 태그가 있는 말은 그냥 말이다', () => {
  assert.deepEqual(turnOf(msg('user', '<command-name>/clear</command-name>')), { role: 'user', text: '/clear', ts: Date.parse('2026-12-10T08:00:00Z'), cmd: true });
  const said = turnOf(msg('user', '기록에 <command-name>/clear</command-name> 가 왜 남아?'));
  assert.deepEqual([said.cmd, said.text], [undefined, '기록에 <command-name>/clear</command-name> 가 왜 남아?']);
});

// [L2·EP] 시각을 못 읽는 줄은 시각 없이, 글과 그림이 같이 오면 둘 다
test('시각이 깨진 줄은 시각 없이 나오고, 글과 그림이 같이 오면 둘 다 싣는다', () => {
  assert.equal(turnOf({ type: 'user', timestamp: '언젠가', message: { role: 'user', content: '안녕' } }).ts, null);
  assert.equal(turnOf({ type: 'user', message: { role: 'user', content: '안녕' } }).ts, null);
  const t = turnOf(msg('user', [{ type: 'text', text: '이 화면 봐줘' }, { type: 'image' }, { type: 'image' }]));
  assert.deepEqual([t.text, t.images], ['이 화면 봐줘', 2]);
});

// [DT] 글 칸만 줄바꿈으로 잇는다
test('내용에서 글 칸만 뽑아 잇는다', () => {
  assert.equal(textOf('그냥 글'), '그냥 글');
  assert.equal(textOf([{ type: 'text', text: '하나' }, { type: 'tool_use', id: 't' }, null, { type: 'text', text: '둘' }]), '하나\n둘');
  for (const c of [undefined, null, 42, { type: 'text', text: 'x' }]) assert.equal(textOf(c), '', JSON.stringify(c));
});

// ---------- readTurns ----------
// [Inv] ARCHITECTURE: 기록은 끝에서부터 한 쪽씩 읽는다. 빠지거나 겹치는 말이 없어야 한다
test('끝에서부터 처음까지, 빠지거나 겹치는 말 없이 읽는다. 아주 긴 줄과 한글이 잘려도 된다', () => {
  const list = []; for (let i = 0; i < 300; i++) { list.push(msg(i % 2 ? 'assistant' : 'user', `${i}번째 말 ${'가'.repeat(i % 7 * 900)}`)); if (i % 90 === 0) list.push(msg('user', [{ type: 'tool_result', content: '나'.repeat(600_000) }])); }
  const file = save('long', list), got = []; let before = null, pages = 0;
  for (;;) { const r = readTurns(file, { before, limit: 40 }); assert.ok(r.items.length <= 40); got.unshift(...r.items); pages++; if (!r.start) break; assert.ok(before === null || r.start < before); before = r.start; }
  assert.deepEqual(got.map(x => parseInt(x.text)), Array.from({ length: 300 }, (_, i) => i)); assert.ok(pages >= 8);
  assert.ok(got.every(x => !x.text.includes('\ufffd')));
  assert.deepEqual(readTurns(join(tmp, '없음')), { items: [], start: 0 });
  // [Inv] ARCHITECTURE: 같은 밀리초에 쓴 기록이 있어서 순서는 시각이 아니라 기록 순번(at)으로 가린다 → 시각이 모두 같아도 at은 늘 커진다
  assert.ok(got.every(x => x.ts === got[0].ts));
  for (let i = 1; i < got.length; i++) assert.ok(got[i].at > got[i - 1].at, `${i}번째 말의 at`);
});

// [L2·BV] limit개만, start는 그 쪽의 첫 말이 시작하는 자리 → 그 자리를 before로 주면 바로 앞 말이 나온다
test('한 쪽에 하나씩 읽어도 바로 앞의 말로 이어진다', () => {
  const file = save('one-by-one', [msg('user', '첫째'), msg('assistant', '둘째'), msg('user', [{ type: 'tool_result', content: 'x' }]), msg('assistant', '셋째')]);
  const a = readTurns(file, { limit: 1 }); assert.deepEqual(a.items.map(x => x.text), ['셋째']); assert.equal(a.start, a.items[0].at);
  const b = readTurns(file, { limit: 1, before: a.start }); assert.deepEqual(b.items.map(x => x.text), ['둘째']);
  const c = readTurns(file, { limit: 1, before: b.start }); assert.deepEqual([c.items.map(x => x.text), c.start], [['첫째'], 0]);
  assert.deepEqual(readTurns(file, { limit: 1, before: 0 }), { items: [], start: 0 });
  assert.deepEqual(readTurns(file, { before: 10 ** 9 }).items.map(x => x.text), ['첫째', '둘째', '셋째'], '파일보다 큰 자리는 끝으로 본다');
});

// [L2·BV] ARCHITECTURE: 세션 기록은 수백 MB일 수 있어 끝부분(512KB)만 읽는다 → 그보다 앞의 말은 읽지 않는다
test('읽을 양을 정하면 그보다 앞에 있는 말은 읽지 않는다', () => {
  const filler = Array.from({ length: 70 }, () => msg('user', [{ type: 'tool_result', content: 'x'.repeat(10_000) }])); // 약 700KB의 도구 결과
  const file = save('tail-only', [msg('user', '아주 옛날 지시'), ...filler, msg('user', '방금 한 지시'), msg('assistant', '방금 한 답')]);
  const tail = readTurns(file, { limit: 40, maxBytes: 512 * 1024 });
  assert.deepEqual(tail.items.map(x => x.text), ['방금 한 지시', '방금 한 답']);
  assert.ok(tail.start > 0, '아직 앞이 남았다고 알린다');
  assert.deepEqual(readTurns(file, { limit: 40 }).items.map(x => x.text), ['아주 옛날 지시', '방금 한 지시', '방금 한 답'], '양을 안 정하면 처음까지 찾는다');
});

// [L2·EP·invalid] 빈 파일, 깨진 줄, 끝에 줄바꿈이 없는 파일
test('빈 파일은 빈 쪽이고, 깨진 줄은 건너뛰며, 마지막 줄에 줄바꿈이 없어도 읽는다', () => {
  const empty = join(tmp, 'empty.jsonl'); writeFileSync(empty, '');
  assert.deepEqual(readTurns(empty), { items: [], start: 0 });
  const broken = join(tmp, 'broken.jsonl');
  writeFileSync(broken, [JSON.stringify(msg('user', '고쳐줘')), '{"type":"assistant","message":{"content":"잘린', '', JSON.stringify(msg('assistant', '고쳤어'))].join('\n'));
  assert.deepEqual(readTurns(broken).items.map(x => [x.role, x.text]), [['user', '고쳐줘'], ['ai', '고쳤어']]);
});

// [L1·EP] 대화 화면은 생각도 차례대로 받는다
test('생각을 달라고 하면 말 사이에 차례대로 끼워 준다', () => {
  const file = save('think', [msg('user', '고쳐줘'), msg('assistant', [{ type: 'thinking', thinking: '원인부터' }]), msg('assistant', '고쳤어')]);
  assert.deepEqual(readTurns(file, { think: true }).items.map(x => [x.role, x.text]), [['user', '고쳐줘'], ['think', '원인부터'], ['ai', '고쳤어']]);
  assert.deepEqual(readTurns(file).items.map(x => x.role), ['user', 'ai']);
});

// ---------- waitingIn · lastStep (test/queue.test.mjs에서 옮겨 왔다) ----------
// [DT] README: 터미널에서 직접 친 대기 중인 말은 보이기만 한다 → 기록의 queue-operation에서 읽는다
test('터미널에서 직접 친 대기 중인 말을 기록에서 읽는다', () => {
  const file = join(tmp, 't.jsonl'), op = (operation, content) => ({ type: 'queue-operation', operation, ...(content && { content }) }), user = text => ({ type: 'user', message: { role: 'user', content: text } }), noti = '<task-notification>\n<task-id>x</task-id></task-notification>';
  const at = (...l) => { writeFileSync(file, l.map(x => JSON.stringify(x)).join('\n')); return waitingIn(file); };
  assert.deepEqual(at(op('enqueue', '이것도 해줘'), op('enqueue', noti)), ['이것도 해줘']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('remove', '가')), ['나']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('popAll', '가\n나')), []);
  assert.deepEqual(at(op('enqueue', '가'), op('dequeue'), user('가')), []);
  assert.deepEqual(at(op('enqueue', noti), op('enqueue', '가'), op('dequeue')), ['가']);
  assert.deepEqual(at(op('enqueue', '가'), op('enqueue', '나'), op('dequeue'), user('가\n나')), []);
  assert.deepEqual(waitingIn(join(tmp, '없음')), []);
});

// [L1·EP] ARCHITECTURE: 대기열은 대화 기록에 도구 결과가 새로 남는 틈(lastStep)에 말을 넣는다. 하위 에이전트의 도구는 뺀다
test('기록에서 마지막으로 도구를 마친 때를 읽는다', () => {
  const file = join(tmp, 's.jsonl'), l = (type, x, ts, o = {}) => JSON.stringify({ type, timestamp: ts, message: { role: type, content: [x] }, ...o }), use = id => ({ type: 'tool_use', id, name: 'Bash' }), res = id => ({ type: 'tool_result', tool_use_id: id });
  const T = s => `2026-12-14T08:00:0${s}Z`;
  writeFileSync(file, [l('assistant', use('1'), T(1)), l('user', res('1'), T(2)), l('assistant', use('s'), T(3), { isSidechain: true })].join('\n')); assert.deepEqual(lastStep(file), { at: Date.parse(T(2)), pending: false });
  writeFileSync(file, [l('assistant', use('1'), T(1)), l('user', res('1'), T(2)), l('assistant', use('2'), T(3))].join('\n')); assert.deepEqual(lastStep(file), { at: Date.parse(T(2)), pending: true });
  assert.equal(lastStep(join(tmp, '없음')), null);
});

// [L2·EP][L3·Neg] 도구를 하나도 안 마쳤으면 틈이 없다. 한꺼번에 부른 도구 중 하나만 끝났으면 아직 도는 도구가 있다
test('마친 도구가 없으면 틈이 없고, 여러 도구 중 일부만 끝났으면 아직 도는 중이다', () => {
  const file = join(tmp, 's2.jsonl'), T = s => `2026-12-14T08:00:0${s}Z`;
  const line = (type, content, ts) => JSON.stringify({ type, timestamp: ts, message: { role: type, content } });
  writeFileSync(file, [line('user', '고쳐줘', T(1)), line('assistant', [{ type: 'text', text: '볼게요' }, { type: 'tool_use', id: 'a', name: 'Read' }], T(2))].join('\n'));
  assert.equal(lastStep(file), null);
  writeFileSync(file, [line('assistant', [{ type: 'tool_use', id: 'a', name: 'Read' }, { type: 'tool_use', id: 'b', name: 'Bash' }], T(2)), line('user', [{ type: 'tool_result', tool_use_id: 'a' }], T(3))].join('\n'));
  assert.deepEqual(lastStep(file), { at: Date.parse(T(3)), pending: true });
  appendFileSync(file, '\n' + line('user', [{ type: 'tool_result', tool_use_id: 'b' }], T(5)));
  assert.deepEqual(lastStep(file), { at: Date.parse(T(5)), pending: false });
});

// ---------- findTranscript ----------
// [L1·EP][L3·Neg] README: 기록을 찾지 못한 Orca 세션은 Orca가 주는 최근 대화만 → 엉뚱한 대화를 보여 주지 않는다
test('Orca가 준 최근 대화로 기록 파일을 찾는다. 다르면 엉뚱한 대화를 보여 주지 않는다', () => {
  save('a', [msg('user', '결제 고쳐줘'), msg('assistant', '고쳤습니다'), msg('user', '고마워요')]);
  const b = save('b', [msg('user', '로그인 봐줘'), msg('assistant', '고쳤습니다'), msg('assistant', '로그인도 됩니다')], '/p/app/sub');
  assert.equal(findTranscript('/p/app', ['로그인 봐줘', '고쳤습니다', '로그인도  됩니다']), b);
  assert.equal(findTranscript('/p/app', ['고쳤습니다', '전혀 다른 말', '또 다른 말']), null);
  assert.equal(findTranscript('/p/none', ['고쳤습니다']), null); assert.equal(findTranscript('/p/app', []), null);
});

// [L2·BV] 구현 주석: 한두 마디만 우연히 같은 다른 대화를 보여 주지 않게 절반 넘게 같아야 한다
test('최근 대화의 절반까지만 같으면 못 찾은 것이고, 절반을 넘으면 그 기록이다', () => {
  const f = save('half', [msg('user', '배포 스크립트 고쳐줘'), msg('assistant', '스크립트를 고쳤습니다'), msg('user', '스테이징에 올려줘'), msg('assistant', '스테이징에 올렸습니다')], '/p/half');
  assert.equal(findTranscript('/p/half', ['배포 스크립트 고쳐줘', '스크립트를 고쳤습니다', '다른 대화의 말 하나', '다른 대화의 말 둘']), null, '4개 중 2개');
  assert.equal(findTranscript('/p/half', ['배포 스크립트 고쳐줘', '스크립트를 고쳤습니다', '스테이징에 올려줘', '다른 대화의 말 둘']), f, '4개 중 3개');
  assert.equal(findTranscript('/p/half', ['네', '응', 'ㅇㅋ']), null, '너무 짧은 말로는 찾지 않는다');
});

// [Prio] 같은 폴더의 기록이 여럿이면 가장 많이 겹치는 것을 고른다
test('같은 폴더의 기록 중 최근 대화와 가장 많이 겹치는 것을 고른다', () => {
  save('few', [msg('user', '캐시 만료를 정해줘'), msg('assistant', '다른 답')], '/p/many');
  const most = save('most', [msg('user', '캐시 만료를 정해줘'), msg('assistant', '30분으로 정했습니다'), msg('user', '테스트도 붙여줘')], '/p/many');
  assert.equal(findTranscript('/p/many', ['캐시 만료를 정해줘', '30분으로 정했습니다', '테스트도 붙여줘']), most);
});

// ---------- usageOf ----------
const ai = (id, usage, more = {}) => ({ type: 'assistant', timestamp: '2026-12-10T08:00:00Z', message: { ...(id && { id }), role: 'assistant', content: '답', usage }, ...more });
// [L1·EP] ARCHITECTURE: 대화별 토큰·컨텍스트 사용량을 증분 집계한다
test('대화 파일의 토큰 합계: 같은 message.id는 마지막 기록만 쓰고, 늘어난 만큼만 이어 읽는다', () => {
  const f = save('u1', [
    { type: 'assistant', timestamp: '2026-12-10T08:00:00Z', message: { id: 'm1', model: 'claude-sonnet', role: 'assistant', content: '하나', usage: { input_tokens: 100, cache_read_input_tokens: 400, output_tokens: 10 } } },
    { type: 'assistant', timestamp: '2026-12-10T08:00:01Z', message: { id: 'm1', model: 'claude-sonnet', role: 'assistant', content: '하나 끝', usage: { input_tokens: 100, cache_read_input_tokens: 400, output_tokens: 50 } } },
    { type: 'assistant', timestamp: '2026-12-10T08:00:02Z', isSidechain: true, message: { id: 'm2', role: 'assistant', content: '하위', usage: { input_tokens: 999, output_tokens: 999 } } },
  ]);
  assert.deepEqual(usageOf(f), { input: 500, cached: 400, output: 50, context: 500, model: 'claude-sonnet' });
  writeFileSync(f, JSON.stringify({ type: 'assistant', timestamp: '2026-12-10T08:00:03Z', message: { id: 'm3', model: 'claude-opus', role: 'assistant', content: '둘', usage: { input_tokens: 20, cache_creation_input_tokens: 80, cache_read_input_tokens: 200, output_tokens: 30 } } }) + '\n', { flag: 'a' });
  assert.deepEqual(usageOf(f), { input: 800, cached: 600, output: 80, context: 300, model: 'claude-opus' });
  assert.equal(usageOf(join(tmp, '없음.jsonl')), null);
});

// [L2·EP·invalid] 파일을 모르거나 토큰 기록이 없으면 합계가 없다
test('파일을 안 주거나 토큰 기록이 한 줄도 없으면 합계는 없다', () => {
  assert.equal(usageOf(null), null); assert.equal(usageOf(undefined), null);
  assert.equal(usageOf(save('u-none', [msg('user', '안녕'), msg('assistant', '토큰 기록 없는 답')])), null);
});

// [L2·EP] message.id가 없는 답은 서로 다른 답으로 센다
test('id가 없는 답은 하나씩 따로 더한다', () => {
  const f = save('u-anon', [ai(null, { input_tokens: 10, output_tokens: 1 }), ai(null, { input_tokens: 20, output_tokens: 2 })]);
  assert.deepEqual(usageOf(f), { input: 30, cached: 0, output: 3, context: 20 });
});

// [ST] 파일이 줄어들었으면(다시 쓰였으면) 앞에서 센 것을 버리고 처음부터 센다
test('기록 파일이 줄어들면 처음부터 다시 센다', () => {
  const f = save('u-shrink', [ai('m1', { input_tokens: 100, output_tokens: 10 }), ai('m2', { input_tokens: 200, output_tokens: 20 })]);
  assert.deepEqual(usageOf(f), { input: 300, cached: 0, output: 30, context: 200 });
  writeFileSync(f, JSON.stringify(ai('m9', { input_tokens: 7, output_tokens: 3 })) + '\n');
  assert.deepEqual(usageOf(f), { input: 7, cached: 0, output: 3, context: 7 });
});

// [Seq] ARCHITECTURE: usageOf는 늘어난 바이트만 이어 읽는다 → 줄이 반만 쓰인 순간에 읽었어도, 나머지가 붙은 뒤의 합계에는 그 답이 들어 있어야 한다
test('줄이 반만 쓰인 순간에 읽었어도 나머지가 붙으면 그 답의 토큰을 센다', () => {
  const f = save('u-half', [ai('m1', { input_tokens: 100, output_tokens: 10 })]);
  const line = JSON.stringify(ai('m2', { input_tokens: 200, output_tokens: 20 })), cut = Math.floor(line.length / 2);
  appendFileSync(f, line.slice(0, cut));
  assert.deepEqual(usageOf(f), { input: 100, cached: 0, output: 10, context: 100 }, '반쪽 줄은 아직 세지 않는다');
  appendFileSync(f, line.slice(cut) + '\n');
  assert.deepEqual(usageOf(f), { input: 300, cached: 0, output: 30, context: 200 });
});

test('대화 중에 모델이나 노력 수준을 바꾸면 다음 답이 나오기 전에도 바꾼 것이 보인다', () => {
  // 근거: Claude Code가 실제로 남긴 줄 (2026-12-21)
  const cmd = content => ({ type: 'system', subtype: 'local_command', content: `<local-command-stdout>${content}</local-command-stdout>` });
  const first = ai('m1', { input_tokens: 10, output_tokens: 1 }, { effort: 'medium' }); first.message.model = 'claude-haiku-5-5';
  const at = (name, ...more) => { const u = usageOf(save(name, [first, ...more])); return [u.model, u.effort]; };
  assert.deepEqual(at('sw0'), ['claude-haiku-5-5', 'medium']);
  assert.deepEqual(at('sw1', cmd('Set model to `Sonnet 5.5` for this session only'), cmd('Set effort level to high (this session only): Comprehensive')), ['claude-sonnet-5-5', 'high']);
  assert.deepEqual(at('sw2', cmd('Set model to `claude-opus-5-5`')), ['claude-opus-5-5', 'medium']);
  assert.deepEqual(at('sw3', { type: 'user', message: { role: 'user', content: 'Set model to `x`라고 나왔어 <local-command-stdout>Set model to y' } }), ['claude-haiku-5-5', 'medium'], '사용자가 쓴 글은 아니다');
});

test('usageOf: 권한은 마지막에 보낸 말에 적힌 것을 쓴다', () => {
  const say = (mode, more = {}) => ({ type: 'user', message: { role: 'user', content: '"permissionMode":"plan"' }, ...(mode && { permissionMode: mode }), ...more });
  const reply = ai('p1', { input_tokens: 10, output_tokens: 1 });
  const at = (name, ...l) => usageOf(save(name, l)).perm;
  assert.equal(at('pm1', say('default'), reply), 'ask');
  assert.equal(at('pm2', say('default'), reply, say('bypassPermissions'), say(null)), 'full'); // 글 속의 같은 모양은 읽지 않는다
  assert.equal(at('pm3', say('acceptEdits'), reply, say('bypassPermissions', { isSidechain: true })), 'edit');
  assert.equal(at('pm4', say('somethingNew'), reply), undefined);
});

// 근거: Claude Code가 실제로 남긴 줄 모양 (2026-12-24)
test('tasksOf: 백그라운드로 도는 것만, 켠 이름과 시각으로 준다. 끝났거나 껐거나 Claude가 켜지기 전에 켠 것은 없다', () => {
  const T = s => `2026-12-20T03:00:${s}Z`;
  const call = (id, input, name = 'Bash') => ({ type: 'assistant', timestamp: T('00'), message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 1, output_tokens: 1 } } });
  const res = (id, s, toolUseResult) => ({ type: 'user', timestamp: T(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult });
  const notice = (id, status) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>x</tool-use-id>\n${status ? `<status>${status}</status>\n` : ''}<summary>S</summary>\n</task-notification>`;
  const f = save('bg', [
    call('t1', { command: 'make', description: '빌드 기다리기', run_in_background: true }), res('t1', '10', { backgroundTaskId: 'b1', stdout: '' }),
    call('t2', { command: 'pnpm dev\nx' }), res('t2', '11', { backgroundTaskId: 'b2', timedOutAfterMs: 5000 }), // 오래 걸려 저절로 넘어간 것. 이름이 없으면 명령
    call('t3', { description: '로그 보기' }, 'Monitor'), res('t3', '12', { taskId: 'b3', timeoutMs: 1000, persistent: false }),
    call('t4', { description: '조사' }, 'Agent'), res('t4', '13', { isAsync: true, agentId: 'a4', description: '조사' }),
    call('t5', { command: 'done' }), res('t5', '14', { backgroundTaskId: 'b5' }), { type: 'queue-operation', operation: 'enqueue', timestamp: T('15'), content: notice('b5', 'completed') },
    call('t6', { command: 'killed' }), res('t6', '14', { backgroundTaskId: 'b6' }), res('t7', '16', { task_id: 'b6', task_type: 'local_bash', message: 'Successfully stopped task: b6' }),
    { type: 'queue-operation', operation: 'enqueue', timestamp: T('17'), content: notice('b3') }, // 지켜보기의 중간 알림은 끝난 것이 아니다
    { type: 'user', timestamp: T('18'), message: { role: 'user', content: `이거 뭐야? ${notice('b1', 'completed')}` } }, // 사용자가 붙여 넣은 글
    res('t8', '19', { taskId: '1', success: true }), // 할 일 목록의 번호
  ]);
  const at = s => Date.parse(T(s));
  assert.deepEqual(tasksOf(f), [{ id: 'b1', what: '빌드 기다리기', at: at('10') }, { id: 'b2', what: 'pnpm dev', at: at('11') }, { id: 'b3', what: '로그 보기', at: at('12') }, { id: 'a4', what: '조사', at: at('13') }]);
  assert.deepEqual(tasksOf(f, at('12')).map(t => t.id), ['b3', 'a4']);
  appendFileSync(f, JSON.stringify({ type: 'user', timestamp: T('20'), origin: { kind: 'task-notification' }, message: { role: 'user', content: notice('b1', 'killed') } }) + '\n');
  assert.deepEqual(tasksOf(f).map(t => t.id), ['b2', 'b3', 'a4']);
  assert.deepEqual(tasksOf(join(tmp, '없음')), []);
});

// 근거: Claude Code 2.1.355가 실제로 남긴 줄의 모양과 차례 (2026-12-25). 압축하는 동안에는 AI를 불렀다는 api-request 줄이 없다
test('packingOf: AI를 부르지 않고 있는 동안만 압축으로 본다. 스스로 하는 압축, 시킨 압축, 끝난 뒤', () => {
  const T = s => new Date(Date.UTC(2026, 11, 20, 3, 0, s)).toISOString(), at = s => Date.parse(T(s));
  const user = (s, text = '물음', more = {}) => ({ parentUuid: 'p', isSidechain: false, type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, timestamp: T(s), ...more });
  const called = s => ({ type: 'api-request', sessionId: 'S', id: 'i', timestamp: T(s) }), queue = (operation, s) => ({ type: 'queue-operation', operation, timestamp: T(s), sessionId: 'S' });
  const said = (s, stop, input = 1000) => ({ parentUuid: 'p', isSidechain: false, message: { id: `m${s}`, role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: '답' }], usage: { input_tokens: input, output_tokens: 1 } }, type: 'assistant', timestamp: T(s) });
  const edge = s => ({ parentUuid: null, isSidechain: false, type: 'system', subtype: 'compact_boundary', timestamp: T(s), compactMetadata: { trigger: 'auto', preTokens: 367000 } });
  const start = [queue('dequeue', 0), user(0), called(0), said(5, 'end_turn', 365_000), queue('enqueue', 60), queue('dequeue', 60)];
  const auto = save('pk1', [...start, user(60)]);
  assert.deepEqual([packingOf(auto, 400_000, at(62)), packingOf(auto, 400_000, at(64)), packingOf(auto, null, at(70)), packingOf(auto, null, at(73))], [null, at(60), null, at(60)], '거의 찼으면 3초, 모르면 12초');
  appendFileSync(auto, [edge(140), user(140, '앞 대화 요약', { isCompactSummary: true })].map(x => JSON.stringify(x) + '\n').join('')); assert.equal(packingOf(auto, 400_000, at(170)), null, '끝나면 바로 빠진다');
  const asked = save('pk2', start); assert.deepEqual([packingOf(asked, null, at(62)), packingOf(asked, null, at(64))], [null, at(60)], '시킨 /compact는 끝날 때까지 말이 적히지 않는다');
  assert.equal(packingOf(save('pk3', [...start, user(60), called(60)]), 400_000, at(300)), null, 'AI를 불렀으면 오래 걸려도 답하는 중이다');
  assert.equal(packingOf(save('pk4', [queue('dequeue', 0), user(0), called(0), said(5, 'tool_use'), user(6, '결과'), called(6), queue('dequeue', 9)]), 400_000, at(60)), null, '일하는 중에 꺼낸 말');
  assert.equal(packingOf(save('pk5', [...start, user(60), user(61, '[Request interrupted by user]')]), 400_000, at(90)), null, '멈췄다');
  assert.equal(packingOf(save('pk6', [user(0), said(5, 'end_turn', 365_000), user(60)]), 400_000, at(90)), null, 'api-request를 남기지 않는 옛 Claude는 모른다');
  assert.equal(packingOf(join(tmp, '없음')), null);
});

// 0.7: 터미널·Orca 대화에서도 한 일과 걸린 시간이 보인다
test('대화 화면으로 읽으면 도구를 쓴 것과 차례에 걸린 초를 준다. 도구가 많아도 대화가 밀려나지 않는다', () => {
  const at = s => new Date(Date.parse('2026-12-10T08:00:00Z') + s * 1000).toISOString(), row = (type, s, content, o = {}, top = {}) => ({ type, timestamp: at(s), message: { role: type, content, ...o }, ...top });
  const use = (s, name, input) => row('assistant', s, [{ type: 'tool_use', id: `t${s}`, name, input }], { stop_reason: 'tool_use' }), end = (s, text) => row('assistant', s, [{ type: 'text', text }], { stop_reason: 'end_turn' });
  const file = save('did', [row('user', 0, '고쳐줘'), use(5, 'Bash', { command: 'cd /w && pnpm test' }), row('user', 6, [{ type: 'tool_result', tool_use_id: 't5', content: 'ok' }]), use(8, 'Edit', { file_path: '/w/a.js' }), end(65, '고쳤어'),
    row('user', 300, '<task-notification>끝</task-notification>', {}, { origin: { kind: 'task-notification' } }), end(310, '백그라운드도 끝났어')]);
  assert.deepEqual(readTurns(file, { think: true }).items.map(x => [x.role, x.tool ?? x.text, x.what ?? x.took]), [['user', '고쳐줘', undefined], ['tool', 'run', 'pnpm test'], ['tool', 'edit', 'a.js'], ['ai', '고쳤어', 65], ['ai', '백그라운드도 끝났어', 10]]);
  assert.deepEqual(readTurns(file).items.map(x => x.role), ['user', 'ai', 'ai'], '대화 화면이 아니면 말만 준다');
  const many = save('did-many', [row('user', 0, '앞'), end(1, '답'), row('user', 2, '뒤'), ...Array.from({ length: 40 }, (_, i) => use(3 + i, 'Read', { file_path: `/w/${i}` })), end(60, '끝')]);
  const { items } = readTurns(many, { think: true, limit: 10 }); assert.equal(items.filter(x => x.role === 'tool').length, 40); assert.equal(items[0].text, '뒤'); assert.equal(items.at(-1).took, 58);
});
