// 화면 파일(ui/app/*.js)이 index.html과 npm 패키지에 빠짐없이 들어 있는지 본다. 하나라도 빠지면 설치한 사람의 화면이 뜨지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Script } from 'node:vm';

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
// 서버와 AI가 쓰는 파일도 같다. 빠지면 저장소에서는 잘 돌고, 설치한 앱에서만 AI가 답하지 못한다
test('엔진 코드와 AI에게 보내는 글이 package.json의 files에 모두 있다', () => {
  const pack = new Set(JSON.parse(readFileSync(at('package.json'), 'utf8')).files), need = ['lib', 'adapters', 'discord', 'locales'].flatMap(d => readdirSync(at(d), { recursive: true }).filter(f => /\.(mjs|json)$/.test(f) || d === 'locales' && /^prompts.*\.md$/.test(f)).map(f => `${d}/${f}`));
  assert.ok(need.length > 100); assert.deepEqual(need.filter(f => !pack.has(f)), []);
});
// 화면 스크립트는 모두 한 전역을 쓴다. 두 파일이 같은 이름을 const·let으로 만들면 뒤의 파일이 통째로 안 돈다
test('화면 스크립트끼리 이름이 겹치지 않는다', () => {
  const all = [...html.matchAll(/<script src="\/(app\/[^"]+)"/g)].map(m => readFileSync(at(`ui/${m[1]}`), 'utf8')), seen = new Map();
  assert.doesNotThrow(() => new Script(all.join('\n;\n')));
  for (const m of all.join('\n').matchAll(/^(?:async )?function (\w+)/gm)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([k]) => k), []);
});
// 맥 앱과 Safari는 높이를 정하지 않은 창에서 flex:1(바탕 0%)인 내용 칸을 높이 0으로 친다. 창이 머리 줄만 남는다. Playwright의 WebKit에서는 재현되지 않아 스타일로 본다
test('높이를 정하지 않은 창의 내용 칸은 flex:1 1 auto다', () => {
  const css = readFileSync(at('ui/app.css'), 'utf8');
  for (const x of ['#mergeForm', '#tidyForm', '#pullForm', '.m-fsec', '.m-flist', '.ask-b', '#briefForm', '#changelogBody', '#mgrForm']) assert.match(css, new RegExp(`(?:^|[ },])\\s*\\${x}(?:\\s*,[^\\{]*)?\\s*\\{ flex:1 1 auto;`, 'm'), x);
});
test('커밋·푸시 펼침 목록은 접기 버튼이 유지되고 최대 높이 스크롤이 걸린다', () => {
  const css = readFileSync(at('ui/app.css'), 'utf8');
  assert.doesNotMatch(css, /\.gitg details\[open\] summary\s*\{\s*display:\s*none/);
  assert.match(css, /\.gitg details > ol \{[^}]*max-height:\s*\d+px;[^}]*overflow-y:\s*auto;/);
});
