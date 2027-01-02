// 채팅 안에서 찾기: 줄여 보낸 앞쪽 말과 옮겨 오기 전의 말까지, 보이는 글자로 찾는다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-rf-')); Object.assign(process.env, { HOME: tmp, LYCAO_ROOT: tmp, DUGOUT_ROOT: tmp, DUGOUT_CLAUDE_DIR: join(tmp, 'c'), DUGOUT_CODEX_DIR: join(tmp, 'x') });
const { findInRoom } = await import('../lib/room-find.mjs'); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const room = (id, history, state = {}) => { const d = join(tmp, id); mkdirSync(d); writeFileSync(join(d, 'history.jsonl'), history.map(e => JSON.stringify(e) + '\n').join('')); writeFileSync(join(d, 'state.json'), JSON.stringify({ mode: 'solo', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }], ...state })); return d; };
const say = (ts, text, kind = 'user') => ({ kind, ts, text, ...(kind === 'ai' && { id: 'claude', label: 'Claude' }) });

test('사람의 말과 AI의 답에서, 대소문자와 굵게·코드 표시를 가리지 않고 찾는다', async () => {
  const d = room('a', [say(1, 'Fern 물 주기'), say(2, '**fe**`rn`은 **내일** 줍니다', 'ai'), { kind: 'system', ts: 3, event: 'x', text: 'fern' }, say(4, '다른 말')]), f = q => findInRoom('a', d, q);
  assert.deepEqual(await f('FERN'), { hits: [1, 2], more: false }); assert.deepEqual((await f('내일 줍')).hits, [2]); assert.deepEqual((await f(' ')).hits, []); assert.deepEqual((await f('**')).hits, []);
});
test('옮겨 온 채팅은 옮기기 전의 말도 찾고, 너무 많으면 최근 것만 준다', async () => {
  const old = Array.from({ length: 250 }, (_, i) => say(i + 1, i === 5 ? '이끼' : '말', i % 2 ? 'ai' : 'user')); const o = room('old', old);
  const d = room('new', [say(900, '이끼 이야기')], { from: { chat: 'old', file: join(o, 'history.jsonl'), start: 250 } }); assert.deepEqual(await findInRoom('new', d, '이끼'), { hits: [6, 900], more: false });
  const r = await findInRoom('many', room('many', Array.from({ length: 2100 }, (_, i) => say(i + 1, '풀'))), '풀'); assert.deepEqual([r.hits.length, r.hits.at(-1), r.more], [2000, 2100, true]);
});
