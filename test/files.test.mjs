// 답 속 링크로 여는 파일 (lib/files.mjs): 그 대화의 폴더 밖과 비밀값 파일은 열지 않는지.   node --test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findFile, readFile, rootsOf, isSecret } from '../lib/files.mjs';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-files-'))), repo = join(base, 'repo'), wt = join(base, 'wt'), out = join(base, 'repo-other');
after(() => rmSync(base, { recursive: true, force: true }));
const put = (f, s = 'x') => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, s); return f; };
const css = put(join(repo, 'ui/app.css'), 'a{}\n'), doc = put(join(repo, 'docs/규칙 (초안).md'), '# 규칙'); put(join(repo, 'docs/b.md')); put(join(out, 'x.txt'), 'SECRET');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = { cwd: repo };

test('절대 경로, file://, 상대 경로, %로 적은 이름, 뒤에 #제목이 붙은 것을 찾는다', () => {
  for (const p of [css, `file://${css}`, 'ui/app.css', './ui/app.css', 'ui/app.css#top']) assert.equal(findFile(p, at).full, css, p);
  for (const p of [doc, pathToFileURL(doc).href, `file://${doc}`, 'docs/%EA%B7%9C%EC%B9%99%20(%EC%B4%88%EC%95%88).md']) assert.equal(findFile(p, at).full, doc, p);
  assert.equal(findFile('b.md', { ...at, from: doc }).path, join('docs', 'b.md')); assert.equal(findFile('b.md', at).no, 'gone');
});
test('폴더 밖의 것은 열지 않고, 있는지 없는지도 알리지 않는다', () => {
  symlinkSync(join(out, 'x.txt'), join(repo, 'link.txt')); symlinkSync(out, join(repo, 'dir'));
  for (const p of [join(out, 'x.txt'), join(out, 'none.txt'), '../repo-other/x.txt', '..%2Frepo-other%2Fx.txt', `file://${out}/x.txt`, 'link.txt', 'dir/x.txt', '/etc/passwd', '~/.zshrc']) assert.deepEqual([findFile(p, at).no, readFile(p, at).text], ['outside', undefined], p);
});
test('홈 폴더나 그 위에서 연 대화는 아무것도 열지 않는다', () => {
  assert.deepEqual(rootsOf({ cwd: homedir() }), []); assert.deepEqual(rootsOf({ cwd: '/' }), []); assert.equal(findFile('/etc/hosts', { cwd: '/' }).no, 'outside');
});
test('비밀값이 드는 파일은 이름을 바꿔 링크해도 열지 않는다. 예시 파일은 연다', () => {
  for (const f of ['.env', '.env.local', 'prod.env', '.git/config', 'certs/a.pem', 'id_ed25519', '.npmrc', 'credentials.json', '.ssh/config']) assert.equal(findFile(put(join(repo, f)), at).no, 'secret', f);
  symlinkSync(join(repo, '.env'), join(repo, 'plain.txt')); assert.equal(findFile('plain.txt', at).no, 'secret');
  for (const f of ['.env.example', 'src/credentials.mjs', '.gitignore', 'keys.md']) assert.equal(isSecret(f), false, f);
});
test('지워진 워크트리의 경로는 원래 저장소의 같은 자리에서 찾는다. 워크트리가 있으면 그쪽이 먼저다', () => {
  const where = { cwd: wt, worktree: { path: wt, repo } }, p = join(wt, 'ui/app.css');
  assert.equal(findFile(p, where).full, css); assert.equal(findFile('ui/app.css', where).full, css); assert.equal(findFile(join(wt, 'none.css'), where).no, 'gone');
  put(p, 'new'); assert.equal(readFile(p, where).text, 'new'); assert.equal(readFile('ui/app.css', where).text, 'new');
});
test('종류를 가리고, 폴더·너무 큰 것·글이 아닌 것은 까닭을 알린다', () => {
  put(join(repo, 'a.html'), '<p>'); writeFileSync(join(repo, 'pic.txt'), PNG); put(join(repo, 'big.log'), 'a'.repeat((1 << 20) + 1)); writeFileSync(join(repo, 'x.bin'), Buffer.from([1, 0, 2]));
  assert.deepEqual(['ui/app.css', 'docs/b.md', 'a.html', 'pic.txt'].map(p => readFile(p, at).kind), ['text', 'md', 'html', 'image']);
  assert.deepEqual(['ui', 'big.log', 'x.bin', '', 'none.md'].map(p => readFile(p, at).no), ['dir', 'big', 'type', 'gone', 'gone']);
});
