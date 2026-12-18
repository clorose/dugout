// 대화 기록을 처음까지 한 쪽씩 읽기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-tr-'));
process.env.DUGOUT_CLAUDE_DIR = tmp;
const { readTurns, findTranscript, turnOf, transcriptOf, usageOf } = await import('../lib/transcript.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
mkdirSync(join(tmp, 'projects', '-p-app'), { recursive: true }); mkdirSync(join(tmp, 'projects', '-p-app-sub'), { recursive: true });
const msg = (type, content, more) => ({ type, timestamp: '2026-12-10T08:00:00Z', message: { role: type, content }, ...more });
const save = (id, list, cwd = '/p/app') => { const f = transcriptOf(cwd, id); writeFileSync(f, list.map(x => JSON.stringify(x)).join('\n') + '\n'); return f; };

test('사용자가 쓴 말은 붙여넣기로 시작해도, 일하는 도중에 보내도 나온다', () => {
  const t = (...a) => turnOf(msg(...a));
  assert.equal(t('user', '<pasted_content id="1">\n로그\n</pasted_content id="1">\n이거 뭐야').text, '로그\n\n이거 뭐야');
  assert.equal(t('user', '<system-reminder>숨김</system-reminder>\n진짜 말').text, '진짜 말');
  const queued = { type: 'attachment', timestamp: '2026-12-10T08:00:00Z', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '도중에 한 말', origin: { kind: 'human' } } };
  assert.deepEqual([turnOf(queued).role, turnOf(queued).text], ['user', '도중에 한 말']);
  assert.deepEqual(t('user', '<command-name>/effort</command-name>\n<command-args>high</command-args>').text, '/effort high');
  assert.equal(t('user', [{ type: 'image' }]).images, 1);
  for (const x of [msg('user', '<task-notification>끝</task-notification>'), msg('user', [{ type: 'tool_result', content: 'x' }]), msg('user', '요약', { isCompactSummary: true }), msg('user', 'x', { isMeta: true }), msg('user', '다른 세션', { origin: { kind: 'peer' } }), msg('assistant', [{ type: 'thinking', thinking: 'x' }]), msg('assistant', '하위', { isSidechain: true })]) assert.equal(turnOf(x), null);
});

test('끝에서부터 처음까지, 빠지거나 겹치는 말 없이 읽는다. 아주 긴 줄과 한글이 잘려도 된다', () => {
  const list = []; for (let i = 0; i < 300; i++) { list.push(msg(i % 2 ? 'assistant' : 'user', `${i}번째 말 ${'가'.repeat(i % 7 * 900)}`)); if (i % 90 === 0) list.push(msg('user', [{ type: 'tool_result', content: '나'.repeat(600_000) }])); }
  const file = save('long', list), got = []; let before = null, pages = 0;
  for (;;) { const r = readTurns(file, { before, limit: 40 }); assert.ok(r.items.length <= 40); got.unshift(...r.items); pages++; if (!r.start) break; assert.ok(before === null || r.start < before); before = r.start; }
  assert.deepEqual(got.map(x => parseInt(x.text)), Array.from({ length: 300 }, (_, i) => i)); assert.ok(pages >= 8);
  assert.ok(got.every(x => !x.text.includes('\ufffd')));
  assert.deepEqual(readTurns(join(tmp, '없음')), { items: [], start: 0 });
});

test('Orca가 준 최근 대화로 기록 파일을 찾는다. 다르면 엉뚱한 대화를 보여 주지 않는다', () => {
  save('a', [msg('user', '결제 고쳐줘'), msg('assistant', '고쳤습니다'), msg('user', '고마워요')]);
  const b = save('b', [msg('user', '로그인 봐줘'), msg('assistant', '고쳤습니다'), msg('assistant', '로그인도 됩니다')], '/p/app/sub');
  assert.equal(findTranscript('/p/app', ['로그인 봐줘', '고쳤습니다', '로그인도  됩니다']), b);
  assert.equal(findTranscript('/p/app', ['고쳤습니다', '전혀 다른 말', '또 다른 말']), null);
  assert.equal(findTranscript('/p/none', ['고쳤습니다']), null); assert.equal(findTranscript('/p/app', []), null);
});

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
