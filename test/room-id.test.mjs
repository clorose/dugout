// 방의 폴더 이름 (lib/room.mjs의 newRoomId)   node --test
// 근거: 사용자가 정한 것: 폴더 이름은 날짜와 제목이다. 시각은 적지 않는다. 날짜는 이 컴퓨터의 날짜다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'duggle-id-')); Object.assign(process.env, { TZ: 'Asia/Seoul', DUGGLE_ROOT: root, DUGOUT_ROOT: root });
const { newRoomId } = await import('../lib/room.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('폴더 이름은 이 컴퓨터의 날짜와 제목이다. 세계 표준시로는 아직 전날이어도 맞다', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T05:39:00Z') }); assert.equal(newRoomId('amber-otter'), '2026-12-23-amber-otter'); assert.equal(newRoomId('이전 인수인계서봤어?'), '2026-12-23-이전-인수인계서봤어');
  t.mock.timers.setTime(Date.parse('2026-12-31T15:05:00Z')); assert.equal(newRoomId(''), '2027-01-01-room');
});

test('겹치면 번호를 붙인다. 휴지통에 있거나, 작업 폴더가 남았거나, 지운 뒤에 제목이 남은 방의 이름도 다시 쓰지 않는다', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T05:39:00Z') }); const id = '2026-12-23-게임', next = () => newRoomId('게임');
  assert.equal(next(), id); mkdirSync(join(root, id)); assert.equal(next(), `${id}-2`);
  mkdirSync(join(root, '.trash', `${id}-2`), { recursive: true }); assert.equal(next(), `${id}-3`); mkdirSync(join(root, '.worktrees', `${id}-3`), { recursive: true }); assert.equal(next(), `${id}-4`);
  writeFileSync(join(root, 'titles.json'), JSON.stringify({ [`${id}-4`]: { title: '지운 방' } })); assert.equal(next(), `${id}-5`); assert.equal(newRoomId('게'), '2026-12-23-게');
});
