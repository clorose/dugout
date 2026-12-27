// 답에 띄우는 그림과 HTML (lib/visuals.mjs): 무엇을 복사하고 무엇을 막는지.   node --test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { visualLines, keepVisuals, plainVisuals, readyVisuals, shownPath, shownHeaders, framed, ownVisuals, moreVisuals } from '../lib/visuals.mjs';
import { stepLog } from '../lib/steps.mjs';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-vis-'))), room = join(base, 'room'), cwd = join(base, 'proj'); mkdirSync(room); mkdirSync(cwd);
after(() => rmSync(base, { recursive: true, force: true }));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const vis = readyVisuals(room), shown = n => readFileSync(join(room, 'shown', n), 'utf8');

test('한 줄을 통째로 차지한 ![제목](파일)만 찾고, 코드블록·글 사이·웹 주소·다른 파일은 뺀다', () => {
  assert.deepEqual(visualLines('앞\n![지연 시간](a.html)\n  ![](</tmp/b c.PNG>)\n글 ![x](c.png) 글\n```\n![y](d.png)\n```\n![w](https://x.io/e.png)\n![z](f.txt)'), [{ title: '지연 시간', path: 'a.html' }, { title: '', path: '/tmp/b c.PNG' }]);
});
test('복사해 둔 것은 원본을 고치거나 지워도 그대로다. 없는 파일·그림이 아닌 파일은 까닭을 적는다', () => {
  writeFileSync(join(vis, 'a.html'), '<p>하나</p>'); writeFileSync(join(cwd, 'shot.png'), PNG); writeFileSync(join(cwd, 'fake.png'), 'not an image');
  const v = keepVisuals(room, '![가](a.html)\n![나](shot.png)\n![다](fake.png)\n![라](none.png)', { cwd });
  assert.match(v['a.html'], /^[0-9a-f]{16}\.html$/); assert.match(v['shot.png'], /\.png$/); assert.deepEqual([v['fake.png'], v['none.png']], [{ no: 'type' }, { no: 'gone' }]);
  writeFileSync(join(vis, 'a.html'), '<p>둘</p>'); rmSync(join(cwd, 'shot.png'));
  assert.equal(shown(v['a.html']), '<p>하나</p>'); assert.ok(shownPath(room, v['shot.png'])); assert.equal(statSync(join(room, 'shown', v['a.html'])).mode & 0o777, 0o600);
  assert.notEqual(keepVisuals(room, '![가](a.html)', { cwd })['a.html'], v['a.html']); assert.equal(keepVisuals(room, '글만', { cwd }), undefined);
  assert.equal(Object.values(keepVisuals(room, Array.from({ length: 10 }, (_, i) => `![](n${i}.png)`).join('\n'), { cwd })).filter(x => x.no === 'many').length, 2);
});
test('HTML 옆에 둔 그림은 글로 바꿔 넣고, 인터넷 주소와 그림이 아닌 것은 그대로 둔다', () => {
  writeFileSync(join(vis, 'p.png'), PNG); writeFileSync(join(vis, 'secret.png'), 'TOKEN'); writeFileSync(join(vis, 'b.html'), `<img alt="x" src="p.png"><img src='secret.png'><img src="https://x.io/a.png"><div style="background:url(p.png)"></div><script src="p.png"></script>`);
  const h = shown(keepVisuals(room, '![](b.html)', { cwd })['b.html']), d = `data:image/png;base64,${PNG.toString('base64')}`;
  assert.ok(h.includes(`src="${d}"`) && h.includes(`url(${d})`) && h.includes("src='secret.png'") && h.includes('https://x.io/a.png') && h.includes('<script src="p.png">')); assert.ok(!h.includes('TOKEN'));
});
test('격리한 참가자는 볼 수 없는 폴더의 파일을 답에 적어도 띄우지 못한다 (링크를 걸어도)', () => {
  const out = mkdtempSync(join(homedir(), '.lycao-vis-test-'));
  try {
    writeFileSync(join(out, 'me.png'), PNG); symlinkSync(join(out, 'me.png'), join(vis, 'link.png')); writeFileSync(join(vis, 'c.html'), `<img src="${join(out, 'me.png')}">`);
    const v = keepVisuals(room, `![](${join(out, 'me.png')})\n![](link.png)\n![](c.html)`, { cwd, only: [cwd] });
    assert.deepEqual([v[join(out, 'me.png')], v['link.png']], [{ no: 'gone' }, { no: 'gone' }]); assert.ok(!shown(v['c.html']).includes('base64'));
    assert.match(keepVisuals(room, `![](${join(out, 'me.png')})`, { cwd })[join(out, 'me.png')], /\.png$/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
test('묻지 않고 쓰게 하는 것은 visuals 바로 안의 보통 파일뿐이다', () => {
  assert.ok(ownVisuals(vis, [join(vis, 'new.html')])); assert.ok(ownVisuals(vis, [join(vis, 'a.html'), join(vis, 'n2.html')]));
  for (const f of [[], [undefined], ['new.html'], [join(cwd, 'x.html')], [join(vis, '..', 'state.json')], [join(vis, 'new.html'), join(cwd, 'x')], [join(vis, 'link.png')]]) assert.ok(!ownVisuals(vis, f), String(f));
  symlinkSync(join(cwd, 'later.txt'), join(vis, 'dangling')); assert.ok(!ownVisuals(vis, [join(vis, 'dangling')])); assert.ok(!ownVisuals(undefined, [join(vis, 'a.html')]));
});
test('내보내는 이름과 머리글: shown 밖은 못 읽고, HTML과 SVG는 가둔 채 인터넷을 막는다', () => {
  for (const n of ['../state.json', 'state.json', '0123456789abcdef.js', 'a.html']) assert.equal(shownPath(room, n), null);
  const h = shownHeaders('0123456789abcdef.html')['content-security-policy']; assert.match(h, /^sandbox allow-scripts; default-src 'none'/); assert.ok(!/allow-same-origin|https?:|connect-src/.test(h));
  assert.match(shownHeaders('0123456789abcdef.svg')['content-security-policy'], /^sandbox; default-src 'none'/);
  const css = readFileSync(new URL('../ui/app.css', import.meta.url), 'utf8'), f = framed('<!doctype html><html><head><title>t</title></head><body>x</body></html>', css);
  assert.ok(f.startsWith('<!doctype html><html><head><meta charset')); assert.match(f, /--text:#17181c/); assert.match(f, /data-theme="dark"\] \{[\s\S]*--text:#ececef/); assert.ok(framed('<p>x', css).startsWith('<!doctype html>'));
});
test('Discord와 목록에는 경로 없이 제목만 나간다', () => {
  assert.equal(plainVisuals('앞\n![표](/Users/me/a.html)\n![](/tmp/b.png)\n```\n![c](d.png)\n```', t => `[${t}]`), '앞\n[표]\n[b.png]\n```\n![c](d.png)\n```'); assert.equal(plainVisuals('그대로'), '그대로');
});

test('답하는 도중에 띄운 그림은 그 말을 할 때의 것을 남긴다. 말이 자라면 새로 적힌 것만 더하고, 없던 파일은 다시 찾는다', () => {
  const l = stepLog(t => t, (t, had) => moreVisuals(room, t, had, { cwd })), put = (id, text) => { l.put({ id, text }); return l.list().find(s => s.text === text).vis; };
  writeFileSync(join(vis, 'm1.png'), PNG); const a = put('a', '첫 장\n![가](m1.png)\n![나](m2.png)'); assert.match(a['m1.png'], /\.png$/); assert.deepEqual(a['m2.png'], { no: 'gone' });
  const two = Buffer.concat([PNG, Buffer.from('2')]); writeFileSync(join(vis, 'm1.png'), two); writeFileSync(join(vis, 'm2.png'), PNG); // 같은 이름으로 다시 그렸다
  const b = put('a', '첫 장\n![가](m1.png)\n![나](m2.png)\n끝'); assert.equal(b['m1.png'], a['m1.png']); assert.equal(b['m2.png'], a['m1.png']);
  l.put({ id: 't', tool: 'Read', input: { file_path: 'x' }, done: true }); const c = put('c', '![다시](m1.png)'); assert.notEqual(c['m1.png'], a['m1.png']);
  const { steps } = l.take('답'); assert.deepEqual(steps.map(s => s.vis), [b, undefined, c]); assert.ok(!('vis' in steps[1])); assert.ok(shownPath(room, c['m1.png']));
  l.put({ id: 'd', text: '그림 없는 말' }); assert.deepEqual(l.take().steps, [{ text: '그림 없는 말' }]);
});
