// 지켜보기: 지켜보던 세션이 일하다 다 쉬면 지켜보는 세션에 마지막 답을 보낸다 (lib/watch.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DUGOUT_ROOT = mkdtempSync(join(tmpdir(), 'dugw-'));
const { addWatch, removeWatch, watchesOf, checkWatches, busyOf } = await import('../lib/watch.mjs');

const B = { id: 'pty:bbbbbbbb', status: 'idle', state: 'idle', title: '마작' };
const A = st => ({ id: 'orca:a', title: 'earshot 설치', ...st });
const sent = [];
const deps = { detail: async () => ({ text: '다 깔렸어.' }), say: async (id, text) => sent.push([id, text]) };

test('백그라운드 셸만 도는 것도 일하는 중으로 본다', () => {
  assert.equal(busyOf({ status: 'idle', state: 'shell' }), true);
  assert.equal(busyOf({ status: 'idle', state: 'done', shell: true }), true);
  assert.equal(busyOf({ status: 'idle', state: 'done' }), false);
});

test('일하던 세션이 다 쉬면 한 번 알리고 그만 본다', async () => {
  sent.length = 0;
  addWatch(B.id, 'orca:a', { title: 'earshot 설치' });
  assert.throws(() => addWatch(B.id, B.id), /자기 자신/);
  await checkWatches([B, A({ status: 'idle', state: 'done' })], deps); // 처음부터 쉬고 있으면 기다린다
  assert.equal(sent.length, 0);
  await checkWatches([B, A({ status: 'idle', state: 'done', shell: true })], deps); // 셸이 돈다
  assert.equal(sent.length, 0);
  await checkWatches([B, A({ status: 'working', state: 'working' })], deps);
  await checkWatches([B, A({ status: 'idle', state: 'done' })], deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], B.id);
  assert.match(sent[0][1], /earshot 설치/); assert.match(sent[0][1], /다 깔렸어/);
  assert.deepEqual(watchesOf(B.id), []);
});

test('끝날 때마다 보기, 닫히면 알리고 그만, 그만 보기', async () => {
  sent.length = 0;
  addWatch(B.id, 'orca:a', { once: false });
  await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps);
  await checkWatches([B, A({ status: 'working' })], deps); await checkWatches([B, A({ status: 'idle' })], deps);
  assert.equal(sent.length, 2);
  await checkWatches([B], deps); // 지켜보던 세션이 닫혔다
  assert.equal(sent.length, 3);
  assert.match(sent.at(-1)[1], /닫혔습니다/);
  assert.equal(watchesOf(B.id).length, 0);
  addWatch(B.id, 'orca:a'); removeWatch(B.id, watchesOf(B.id)[0].id);
  assert.equal(watchesOf(B.id).length, 0);
});
