// 사용자가 바꾼 대화 제목: 방과 열린 세션에 같은 방식으로 입힌다.   node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.DUGGLE_ROOT = mkdtempSync(join(tmpdir(), 'titles-'));
const { setTitle, loadTitles, named, TITLE_MAX } = await import('../lib/titles.mjs');
const { createRoom, appendHistory, ROOT } = await import('../lib/room.mjs');
const { roomInfo, searchRooms } = await import('../lib/dashboard.mjs');

test('방 제목을 바꾸면 목록과 검색에 나오고, 비우면 원래 제목으로 돌아간다. state.json은 건드리지 않는다', () => {
  const dir = join(ROOT, 'r1'), history = []; createRoom(dir, { title: '처음 한 말', with: 'claude', mode: 'solo', cwd: ROOT });
  appendHistory(dir, history, { kind: 'user', text: '처음 한 말' });
  const before = readFileSync(join(dir, 'state.json'), 'utf8');
  assert.equal(setTitle('r1', '  지휘   세션 '), '지휘 세션');
  assert.deepEqual([roomInfo('r1').title, roomInfo('r1').ownTitle], ['지휘 세션', '처음 한 말']);
  for (const q of ['지휘', '처음']) assert.deepEqual(searchRooms(q).rooms.map(r => r.id), ['r1'], '바꾼 제목과 원래 제목 모두로 찾는다');
  assert.equal(readFileSync(join(dir, 'state.json'), 'utf8'), before);
  assert.equal(setTitle('r1', ' '), null);
  assert.deepEqual([roomInfo('r1').title, 'ownTitle' in roomInfo('r1'), loadTitles()], ['처음 한 말', false, {}]);
});

test('tmux 칸 번호를 다른 대화가 다시 쓰면 바꾼 제목을 입히지 않는다', () => {
  const x = { id: 'tmux:%3', source: 'tmux', claudeId: 'a', session: 's', title: '원래' };
  setTitle(x.id, '바꾼 것', x);
  assert.equal(named(x).title, '바꾼 것');
  assert.equal(named({ ...x, claudeId: 'b' }).title, '원래');
  setTitle('orca:1', '오르카', { id: 'orca:1', source: 'orca' });
  assert.equal(named({ id: 'orca:1', source: 'orca', title: null }).title, '오르카');
});

test('긴 제목은 자르고, 글이 아니면 거절하고, 파일이 깨져도 원래 제목으로 보인다', () => {
  assert.equal([...setTitle('r2', '가'.repeat(200))].length, TITLE_MAX);
  assert.throws(() => setTitle('r2', { a: 1 })); assert.throws(() => setTitle('', 'x'));
  writeFileSync(join(ROOT, 'titles.json'), '{깨짐');
  assert.deepEqual(loadTitles(), {});
  assert.equal(named({ id: 'constructor', title: 't' }).title, 't');
});
