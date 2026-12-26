// 방의 폴더 이름 (lib/room.mjs의 newRoomId)   node --test
// 근거: 사용자가 정한 것: 폴더 이름의 시각은 이 컴퓨터의 시각이다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'duggle-id-')); Object.assign(process.env, { TZ: 'Asia/Seoul', DUGGLE_ROOT: root, DUGOUT_ROOT: root });
const { newRoomId } = await import('../lib/room.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('폴더 이름에 세계 표준시가 아니라 이 컴퓨터의 시각을 적는다. 날짜가 바뀌는 때도 맞다', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T05:39:00Z') }); assert.equal(newRoomId('amber-otter'), '2026-12-23-14-39-amber-otter');
  t.mock.timers.setTime(Date.parse('2026-12-31T15:05:00Z')); assert.equal(newRoomId(''), '2027-01-01-00-05-room');
});
