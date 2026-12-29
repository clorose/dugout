// 답에 띄우는 그림과 HTML (lib/visuals.mjs): 무엇을 복사하고 무엇을 막는지.   node --test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, lstatSync, mkdtempSync, mkdirSync, truncateSync, writeFileSync, readFileSync, rmSync, symlinkSync, statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { visualLines, keepVisuals, plainVisuals, readyVisuals, shownPath, shownHeaders, framed, ownVisuals, moreVisuals, mediaKind, sendMedia } from '../lib/visuals.mjs';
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

// ---------- 음성·영상 ----------
const MP3 = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0', 'latin1'), Buffer.alloc(200, 1)]), MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom\0\0\0\0isommp42', 'latin1'), Buffer.alloc(200, 2)]);
const ask = async (file, range) => { const s = http.createServer((q, r) => { if (!sendMedia(q, r, file)) { r.writeHead(404); r.end(); } }); await new Promise(r => s.listen(0, '127.0.0.1', r)); try { const r = await fetch(`http://127.0.0.1:${s.address().port}`, { headers: range ? { range } : {} }), b = Buffer.from(await r.arrayBuffer()); return { code: r.status, b, h: r.headers }; } finally { s.close(); } };
test('음성·영상은 이름이 아니라 내용으로 가린다. 사진(HEIC)과 다른 파일은 재생기로 띄우지 않는다', () => {
  const kind = (n, b) => { writeFileSync(join(cwd, n), b); return mediaKind(join(cwd, n)); }, ftyp = b => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${b}`, 'latin1')]);
  assert.deepEqual([kind('a', MP3), kind('b', MP4), kind('c', ftyp('M4A ')), kind('d', ftyp('qt  ')), kind('e', ftyp('heic')), kind('f', Buffer.from([0xff, 0xfb, 0x90, 0])), kind('g', Buffer.from([0xff, 0xf1, 0x50, 0x80])), kind('h', PNG), kind('i', Buffer.from([0xff, 0xd8, 0xff, 0xe0])), kind('j', ''), mediaKind(join(cwd, '없음'))], ['mp3', 'mp4', 'm4a', 'mov', null, 'mp3', 'aac', null, null, null, null]);
  writeFileSync(join(cwd, 'fake.mp4'), 'TOKEN=abc'); assert.deepEqual(keepVisuals(room, '![](fake.mp4)', { cwd })['fake.mp4'], { no: 'type' });
});
test('10MB까지는 복사해 원본을 지워도 재생되고, 더 크면 링크만 두어 원본이 없어지면 찾을 수 없다. 비운 대화로 옮겨도 링크로 남는다', async () => {
  writeFileSync(join(cwd, 's.mp3'), MP3); const big = join(cwd, 'big.mp4'); writeFileSync(big, MP4); truncateSync(big, 11 << 20);
  const v = keepVisuals(room, '![짧은](s.mp3)\n![긴](big.mp4)', { cwd }); assert.match(v['s.mp3'], /^[0-9a-f]{16}\.mp3$/); assert.match(v['big.mp4'], /^[0-9a-f]{16}\.mp4$/);
  assert.ok(lstatSync(join(room, 'shown', v['big.mp4'])).isSymbolicLink()); assert.ok(!lstatSync(join(room, 'shown', v['s.mp3'])).isSymbolicLink()); assert.deepEqual(keepVisuals(room, '![긴](big.mp4)', { cwd }), { 'big.mp4': v['big.mp4'] });
  const to = join(base, 'moved.mp4'); cpSync(join(room, 'shown', v['big.mp4']), to); assert.ok(lstatSync(to).isSymbolicLink());
  rmSync(join(cwd, 's.mp3')); assert.ok(shownPath(room, v['s.mp3'])); assert.equal((await ask(shownPath(room, v['big.mp4']))).code, 200);
  writeFileSync(big, 'TOKEN=abc'); assert.equal((await ask(shownPath(room, v['big.mp4']))).code, 404); // 링크가 가리키던 자리에 다른 파일이 들어섰다
  rmSync(big); assert.equal(shownPath(room, v['big.mp4']), null);
});
test('달라는 만큼만 나눠 보낸다', async () => {
  const f = join(cwd, 'r.mp4'); writeFileSync(f, MP4); const n = MP4.length;
  for (const [range, a, z] of [['bytes=0-1', 0, 1], ['bytes=10-', 10, n - 1], ['bytes=-5', n - 5, n - 1], [`bytes=20-${n + 99}`, 20, n - 1]]) { const r = await ask(f, range); assert.equal(r.code, 206); assert.equal(r.h.get('content-range'), `bytes ${a}-${z}/${n}`); assert.ok(r.b.equals(MP4.subarray(a, z + 1))); }
  const all = await ask(f); assert.equal(all.code, 200); assert.ok(all.b.equals(MP4)); assert.equal(all.h.get('accept-ranges'), 'bytes'); assert.equal((await ask(f, `bytes=${n}-`)).code, 416);
});
