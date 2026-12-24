import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animalName, FIRSTS, ANIMALS } from '../lib/animal-name.mjs';

test('브랜치 이름: 동물 이름 두 단어이고, 목록에서 잘리지 않게 짧다', () => {
  for (const w of [...FIRSTS, ...ANIMALS]) assert.match(w, /^[a-z]{3,8}$/);
  for (let i = 0; i < 200; i++) assert.match(animalName(), /^[a-z]+-[a-z]+$/);
});
test('브랜치 이름: 이미 있는 이름은 다시 뽑고, 계속 겹치면 숫자를 붙인다', () => {
  const seq = [0, 0, 0.999, 0.999]; let i = 0;
  const first = `${FIRSTS[0]}-${ANIMALS[0]}`, last = `${FIRSTS.at(-1)}-${ANIMALS.at(-1)}`;
  assert.equal(animalName([first], () => seq[i++]), last);
  assert.equal(animalName([first, `${first}-2`], () => 0), `${first}-3`);
});
