// 태그와 보관: 입력 대기는 읽음이 아니라 대화 상태로, 2일 지나면 저절로 보관, 회색은 뗄 때까지.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-tags-'));
process.env.DUGOUT_ROOT = join(tmp, 'root'); mkdirSync(join(tmp, 'root', '.index'), { recursive: true });
const { setTag, loadTags, markArchive, sessionWait, AUTO_DAYS } = await import('../lib/tags.mjs');
const { createRoom, appendHistory, markSeen, ROOT } = await import('../lib/room.mjs');
const { roomInfo, dashboard } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const DAY = 864e5, now = Date.now();

test('입력 대기로 2일이 넘으면 저절로 보관되고, AI가 새로 답하면 풀린다', () => {
  const t = { tags: {}, kept: {} };
  assert.equal(markArchive({ id: 'a' }, { wait: true, at: now - DAY }, t, now).archived, null);
  assert.equal(markArchive({ id: 'a' }, { wait: true, at: now - (AUTO_DAYS + 0.1) * DAY }, t, now).archived, 'auto');
  assert.equal(markArchive({ id: 'a' }, { wait: true, at: now - 60_000 }, t, now).archived, null, '새 답이 오면 시각이 바뀌어 풀린다');
  assert.equal(markArchive({ id: 'a' }, { wait: false, at: now - 9 * DAY }, t, now).archived, null, '입력 대기가 아니면 저절로 보관하지 않는다');
});

test('회색은 시간과 상관없이 보관이고, 떼면 그때부터 다시 2일을 센다', () => {
  setTag('r1', 'gray', now);
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now }, loadTags(), now).archived, 'tag');
  setTag('r1', null, now);
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now).archived, null, '저절로 보관된 것을 풀면 바로 다시 보관하지 않는다');
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + 3 * DAY).archived, 'auto');
  setTag('r1', 'blue', now);
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now }, loadTags(), now).tag, 'blue');
  assert.throws(() => setTag('r1', 'pink'));
});

test('세션은 쉬는 중에 마지막 답이 있거나 허락을 기다리면 입력 대기다', () => {
  assert.ok(sessionWait({ status: 'idle', reply: { text: '다 했어' } }));
  assert.ok(sessionWait({ status: 'idle', state: 'blocked' }));
  assert.ok(!sessionWait({ status: 'working', reply: { text: '다 했어' } }));
  assert.ok(!sessionWait({ status: 'idle', reply: null }));
});

test('방은 읽었어도 AI가 마지막이면 입력 대기고, 회색을 달면 손댈 것에서 빠진다', () => {
  const id = 'room-a', dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, title: '저장', mode: 'solo', with: 'claude' });
  const h = []; appendHistory(dir, h, { kind: 'user', text: '만들어 줘' }); appendHistory(dir, h, { kind: 'ai', id: 'claude', label: 'Claude', text: '다 했어' });
  markSeen(dir, Date.now() + 1000);
  const r = roomInfo(id);
  assert.equal(r.status, 'waiting'); assert.equal(r.unseen, false);
  setTag(id, 'gray');
  const d = dashboard([roomInfo(id)], []);
  assert.deepEqual(d.waiting, []); assert.deepEqual(d.archived.map(x => x.id), [id]);
});

test('토론은 AI가 마지막에 말했어도 입력 대기가 아니다', () => {
  const id = 'debate-a', dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, title: '토론', mode: 'debate', with: 'claude,codex' });
  const h = []; appendHistory(dir, h, { kind: 'user', text: '어느 쪽이 나아?' }); appendHistory(dir, h, { kind: 'ai', id: 'claude', label: 'Claude', text: 'A가 나아.' });
  const r = roomInfo(id);
  assert.equal(r.status, 'done'); assert.equal(r.wait, false);
  assert.deepEqual(dashboard([r], []).waiting, []);
});

test('태그 이름은 기본이 색 이름이고, 바꾸거나 비워서 되돌릴 수 있다. 회색(보관)은 못 바꾼다', async () => {
  const { setTagName } = await import('../lib/tags.mjs');
  assert.deepEqual(loadTags().names, {});
  setTagName('red', '  급한   것  ');
  assert.equal(loadTags().names.red, '급한 것');
  setTagName('red', 'x'.repeat(40));
  assert.equal(loadTags().names.red.length, 20);
  setTag('t-name', 'blue'); assert.equal(loadTags().names.red.length, 20); // 태그를 달아도 이름은 남는다
  setTagName('red', '');
  assert.equal(loadTags().names.red, undefined);
  assert.throws(() => setTagName('gray', '버림'), /바꿀 수 없는/);
  assert.throws(() => setTagName('pink', 'a'), /바꿀 수 없는/);
});
