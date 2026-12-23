// Rot 지수 (lib/rot.mjs): 점수, 단계, 까닭.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { score, signsOf, rotOf, isFail } from '../lib/rot.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dgl-rot-')); test.after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0; const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${++n}`, name, input }] } });
const done = (text, is_error = true) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${++n}`, is_error, content: text }] } });
const compact = { type: 'system', subtype: 'compact_boundary' }, put = (f, l) => { const p = join(tmp, f); writeFileSync(p, l.map(x => JSON.stringify(x)).join('\n') + '\n'); return p; };

test('점수: 찬 정도와 압축을 더해 55까지, 실패 25까지, 다시 읽기 15까지. 까닭은 큰 것부터', () => {
  assert.deepEqual(score({ pct: 40 }), { score: 0, level: 'ok', why: [] });
  assert.equal(score({ pct: 100 }).score, 40); assert.equal(score({ compacts: 9 }).score, 35); assert.equal(score({ pct: 100, compacts: 9 }).score, 55);
  const all = score({ pct: 100, compacts: 9, fails: 20, tries: 30, reads: 9, file: 'a.js' });
  assert.deepEqual([all.score, all.level, all.why.map(w => w.k)], [95, 'bad', ['compact', 'fail', 'full', 'reread']]);
  assert.deepEqual(score({ fails: 4, tries: 30 }).why, []); // 15%까지는 보통이다
  assert.deepEqual(score({ fails: 3, tries: 4 }).why, []); assert.equal(score({ fails: 3, tries: 4, row: 3 }).score, 15); // 몇 번 안 했으면 비율은 보지 않는다
});
test('단계의 경계: 30 초기, 50 주의, 75 심각', () => {
  const at = o => score(o).level; assert.deepEqual([at({ pct: 84 }), at({ pct: 85 })], ['ok', 'early']);
  assert.deepEqual([at({ pct: 61, compacts: 5 }), at({ pct: 63, compacts: 5 })], ['early', 'warn']); assert.deepEqual([at({ pct: 100, compacts: 5, reads: 5 }), at({ pct: 100, compacts: 5, row: 4 })], ['warn', 'bad']);
});
test('종료 코드 1과 사용자가 끊은 것은 실패가 아니다', () => {
  const f = (content, is_error = true) => isFail({ content, is_error });
  assert.deepEqual([f('Exit code 1'), f('Exit code 1\n없음'), f("The user doesn't want to proceed"), f('Exit code 127\nnot found'), f('Exit code 12'), f([{ type: 'text', text: '<tool_use_error>no' }]), f('Exit code 2', false)], [false, false, false, true, true, true, false]);
});
test('기록 읽기: 압축이나 고침 뒤의 다시 읽기, 다른 곳 읽기, 하위 에이전트, 두 번 적힌 줄은 세지 않는다', async () => {
  const r = (f, more) => use('Read', { file_path: `/w/${f}`, ...more }), twice = r('a.js'), bad = done('Exit code 2');
  const p = put('s.jsonl', [r('a.js'), r('a.js'), r('a.js'), compact, twice, twice, r('a.js', { offset: 100 }), r('b.js'), r('b.js'), use('Edit', { file_path: '/w/b.js' }), r('b.js'), r('a.js'), { ...r('a.js'), isSidechain: true }, done('ok', false), bad, bad, done('Exit code 2')]);
  assert.deepEqual(await signsOf(p), { compacts: 1, fails: 2, tries: 3, row: 2, reads: 2, file: 'a.js' });
  assert.deepEqual(await signsOf(put('e.jsonl', [])), { compacts: 0, fails: 0, tries: 0, row: 0, reads: 0, file: null });
});
test('기록이 바뀌면 다시 읽고, 없으면 null. Codex는 압축과 찬 정도만 본다', async () => {
  const p = put('g.jsonl', [compact]); assert.equal((await rotOf(p, 100)).score, 47); appendFileSync(p, JSON.stringify(compact) + '\n'); assert.equal((await rotOf(p, 100)).score, 54);
  assert.equal(await rotOf(join(tmp, 'none.jsonl'), 50), null); assert.equal(await rotOf(null, 50), null); assert.equal((await rotOf(p, NaN)).score, 14);
  assert.deepEqual((await rotOf(put('rollout-1.jsonl', [{ timestamp: 't', type: 'compacted', payload: {} }, { type: 'event_msg', payload: { type: 'x', text: '"type":"compacted"' } }]), 0)).why, [{ k: 'compact', n: 1 }]);
});
