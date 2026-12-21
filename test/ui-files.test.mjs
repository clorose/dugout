// 화면 파일(ui/app/*.js)이 index.html과 npm 패키지에 빠짐없이 들어 있는지 본다. 하나라도 빠지면 설치한 사람의 화면이 뜨지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const at = p => new URL(`../${p}`, import.meta.url);
const files = readdirSync(at('ui/app')).filter(f => f.endsWith('.js')).map(f => `app/${f}`).sort();
const html = readFileSync(at('ui/index.html'), 'utf8');

test('ui/app의 스크립트가 index.html에 한 번씩 적혀 있다', () => {
  assert.deepEqual([...html.matchAll(/<script src="\/(app\/[^"]+)"/g)].map(m => m[1]).sort(), files);
});
test('화면 파일이 package.json의 files에 모두 있다', () => {
  const pack = JSON.parse(readFileSync(at('package.json'), 'utf8')).files;
  for (const f of ['index.html', 'app.css', ...files]) assert.ok(pack.includes(`ui/${f}`), `files에 없다: ui/${f}`);
});
