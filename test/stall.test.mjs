// 글자가 늦게 나온 순간의 기록 (lib/stall.mjs): 숫자만 적고, 마지막 200줄만 남긴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.env.LYCAO_ROOT = mkdtempSync(join(tmpdir(), 'lycao-stall-')), { noteStall } = await import('../lib/stall.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));
test('정해 둔 숫자만 적는다. 글자나 모르는 값은 버리고, 200줄이 넘으면 오래된 것부터 지운다', () => {
  assert.equal(noteStall({ wait: '글자', draw: 1 }), false); assert.equal(noteStall(null), false);
  for (let i = 0; i < 205; i++) assert.equal(noteStall({ wait: 300 + i, draw: 5, key: '비밀', nodes: '비밀' }), true);
  const f = join(root, 'stall.jsonl'), l = readFileSync(f, 'utf8').trim().split('\n').map(x => JSON.parse(x));
  assert.equal(l.length, 200); assert.deepEqual([l[0].wait, l.at(-1).wait], [305, 504]); assert.deepEqual(Object.keys(l[0]), ['at', 'wait', 'draw']); assert.equal(statSync(f).mode & 0o777, 0o600);
});
