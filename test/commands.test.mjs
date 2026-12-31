// 입력칸의 / 목록 (lib/commands.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandsOf, isClear, shapeCommands } from '../lib/commands.mjs';
import { ko, koRe } from './_ko.mjs';

test('/clear만 비우기다: 뒤에 글이 붙어도 되고, 비슷한 이름이나 경로는 아니다', () => {
  for (const t of ['/clear', ' /clear ', '/CLEAR', '/clear 새 일']) assert.equal(isClear(t), true, t);
  for (const t of ['/clearall', '/Users/clear', 'clear', '/compact', '', null]) assert.equal(isClear(t), false, String(t));
});
test('목록: /clear가 맨 앞에 하나, 자주 쓰는 것이 다음. 겹치거나 없어진 것은 뺀다', () => {
  const l = shapeCommands([{ name: 'my-skill', description: '내\n 스킬' }, { name: 'clear', description: 'x' }, { name: 'model', description: 'x' }, { name: '__in', description: 'x' }, { name: 'agents', description: '(removed) x' }, { name: 'extra', description: 'Renamed to /y' }, { name: 'compact', description: 'Free up', argumentHint: '<optional>' }, { name: 'my-skill', description: '또' }], 'ko');
  assert.deepEqual(l.map(c => c.name), ['clear', 'vsc', 'compact', 'my-skill']); assert.equal(l[0].run, true); assert.equal(l[2].hint, ko('slash.hint.compact')); assert.equal(l[3].desc, '내 스킬');
  assert.notEqual(l[1].desc, 'Free up'); assert.equal(shapeCommands([], 'en')[0].desc, 'Clear this chat and start a new conversation');
});
test('명령을 알려 주지 않는 AI와 실패한 AI에도 /clear는 있다. 받은 것은 다시 묻지 않고, 실패하면 다음에 다시 묻는다', async () => {
  let n = 0; const good = { name: 'g', commands: async () => { n++; return [{ name: 'compact' }]; } }, bad = { name: 'b', commands: async () => { n++; throw new Error('x'); } }, names = async a => (await commandsOf(a, '/p')).map(c => c.name);
  assert.deepEqual(await names({ name: 'none' }), ['clear', 'vsc']);
  assert.deepEqual([await names(good), await names(good), n], [['clear', 'vsc', 'compact'], ['clear', 'vsc', 'compact'], 1]);
  assert.deepEqual([await names(bad), await names(bad), n], [['clear', 'vsc'], ['clear', 'vsc'], 3]);
});
