// 새 세션에 앞 대화를 요약해서 넘기기 (lib/handoff.mjs). 진짜 AI는 부르지 않는다.   node --test
// 근거: 사용자 요구(2026-12-26) "압축할 때처럼 요약본을 보낸다. 다 보내지 않는다", Antigravity가 192KB에서 뒤를 잘라 마지막 말을 못 본 일
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';
const tmp = mkdtempSync(join(tmpdir(), 'lycao-handoff-')); Object.assign(process.env, { LYCAO_ROOT: tmp, LYCAO_LANG: 'ko' }); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { handoff, RAW, LEAN, READ } = await import('../lib/handoff.mjs');
const U = text => ({ kind: 'user', text }), A = text => ({ kind: 'ai', id: 'agy', label: 'Antigravity', text }), S = (event, text) => ({ kind: 'system', event, text });
const talk = (n, size = 300) => Array.from({ length: n }, (_, i) => [U(`물음${i + 1}끝 ${'가'.repeat(size)}`), A(`대답${i + 1}끝 ${'나'.repeat(size)}`)]).flat();
const fake = () => { const seen = [], ai = async p => { seen.push(p); return { text: `요약본${seen.length}`, usage: { model: 'm', input: 9, cached: 0, output: 1 } }; }; return { seen, ai }; };
const go = (h, ai, more) => handoff(h, { name: 'Antigravity', file: '/방/history.jsonl', by: 'claude:haiku', ai, ...more }), size = s => Buffer.byteLength(s);

test('짧은 대화는 요약하지 않고 그대로 준다', async () => {
  const { seen, ai } = fake(), r = await go([U('하나'), A('둘'), U('셋')], ai); assert.equal(seen.length, 0); assert.equal(r.event, null); for (const w of ['하나', '둘', '셋']) assert.ok(r.text.includes(w));
});
test('긴 대화는 요약, 마지막에 주고받은 말, 아직 답하지 않은 말, 전체 기록의 위치만 준다', async () => {
  const { seen, ai } = fake(), h = [...talk(40), S('adopted', '작업 폴더를 옮겼습니다'), U('다시 올려줘')], r = await go(h, ai);
  for (const w of ['요약본1', '물음40끝', '대답40끝', '작업 폴더를 옮겼습니다', '다시 올려줘', '/방/history.jsonl']) assert.ok(r.text.includes(w), w);
  for (const w of ['물음1끝', '대답39끝']) { assert.ok(!r.text.includes(w), w); assert.ok(seen[0].includes(w), w); }
  assert.ok(!seen[0].includes('다시 올려줘')); assert.deepEqual([r.event.event, r.event.summary, r.event.upto, r.event.usage.input], ['summary', '요약본1', 78, 9]);
});
test('아주 긴 대화도 요약할 AI에게 보내는 양과 새 세션이 받는 양이 한도를 넘지 않고, 마지막 말은 자르지 않는다', async () => {
  const { seen, ai } = fake(), said = `시작 ${'다'.repeat(9000)} 끝말`, r = await go([...talk(400, 5000), U(said)], ai);
  assert.ok(size(seen[0]) < READ + 8000, String(size(seen[0]))); assert.ok(seen[0].includes('대답399끝') && !seen[0].includes('물음1끝')); assert.match(seen[0], koRe('dbt.dropped', { n: '785' }));
  assert.ok(r.text.includes(said)); assert.ok(size(r.text) - size(said) < 40_000, String(size(r.text)));
});
test('허락·권한 변경 같은 알림은 요약할 AI에게 보내지 않는다', async () => {
  const { seen, ai } = fake(); await go([S('perm', '권한알림'), ...talk(20), S('ask', '허락알림'), ...talk(2)], ai); assert.ok(!/권한알림|허락알림/.test(seen[0]));
});
test('다시 넘길 때는 앞의 요약에 그 뒤만 더하고, 뒤가 짧으면 다시 요약하지 않는다', async () => {
  const { seen, ai } = fake(), h = talk(40), one = await go(h, ai); h.push(one.event, U('새 말'));
  const two = await go(h, ai); assert.equal(seen.length, 1); assert.ok(two.text.includes('요약본1') && two.text.includes('새 말') && two.text.includes('대답40끝') && !two.text.includes('대답39끝')); assert.equal(two.event, null);
  h.push(...talk(30).map(e => ({ ...e, text: `둘째 ${e.text}` }))); const three = await go(h, ai);
  assert.equal(seen.length, 2); assert.ok(seen[1].includes('요약본1') && seen[1].includes('둘째 물음1끝') && !seen[1].includes('\n물음1끝')); assert.ok(three.text.includes('요약본2') && !three.text.includes('요약본1'));
});
test('요약하지 못하면(오류, 빈 답, 모델 없음) 최근 말만 조금 준다', async () => {
  for (const [ai, by] of [[async () => { throw new Error('한도'); }, 'claude:haiku'], [async () => ({ text: ' ' }), 'claude:haiku'], [null, null]]) {
    const r = await go([...talk(200), U('마지막 말')], ai, { by }); assert.equal(r.event.event, 'summary-fail'); assert.ok(r.text.includes('마지막 말') && r.text.includes('대답200끝') && !r.text.includes('물음1끝')); assert.ok(size(r.text) < LEAN + 10_000, String(size(r.text)));
  }
  assert.ok(RAW < LEAN);
});
