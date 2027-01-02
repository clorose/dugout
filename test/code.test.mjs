// 코드 탭의 파일 읽기·저장·합치기: 폴더 밖은 열지 않고, AI가 바꾼 것을 덮어쓰지 않는다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-cd-'))), ROOT = join(tmp, 'rooms');
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
for (const d of [process.env.HOME, ROOT]) mkdirSync(d, { recursive: true });
const { codeFolders, codeFolder, codeList, codeChanges, codeRead, codeSave, codeFind, merge3 } = await import('../lib/code.mjs'), { setTimes } = await import('../lib/tags.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), write = (d, f, t = 'x\n') => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
let n = 0;
async function repo() {
  const home = join(tmp, `repo-${++n}`), wt = join(tmp, `wt-${n}`); mkdirSync(home); git(home, 'init', '-q', '-b', 'main');
  write(home, '.gitignore', 'node_modules/\n.env\n'); write(home, 'src/한글.js', '1\n2\n3\n4\n5\n'); write(home, 'old.js'); git(home, 'add', '.'); git(home, 'commit', '-qm', 'x'); write(home, '.env', 'A=1\n'); write(home, 'node_modules/p/i.js');
  git(home, 'worktree', 'add', '-q', '-b', 'fern', wt); return { home, wt, H: await codeFolder(home, home), W: await codeFolder(home, wt) };
}

test('폴더와 파일 목록: 무시하는 폴더만 숨기고, 무시하는 파일은 보인다', async () => {
  const r = await repo(); write(r.wt, 'new.js'); write(r.wt, 'src/한글.js', 'y'); rmSync(join(r.wt, 'old.js'));
  assert.deepEqual((await codeFolders(r.wt)).map(f => [f.branch, !!f.home]), [['main', true], ['fern', false]]);
  assert.deepEqual(await codeList(r.H), { dirs: ['src'], files: ['.env', '.gitignore', 'old.js'], ignored: ['.env'], more: false }); assert.deepEqual((await codeList(r.W, 'src')).files, ['한글.js']);
  assert.deepEqual(await codeChanges(r.W), { state: { 'new.js': 'new', 'src/한글.js': 'edit' }, more: false }); git(r.wt, 'add', '-f', write(r.wt, 'node_modules/keep.js') ?? 'node_modules/keep.js'); assert.deepEqual((await codeList(r.W, 'node_modules')).ignored, []);
  await assert.rejects(codeFolder(r.home, tmp), koRe('err.treeGone'));
});

const find = async (w, q, o) => { const out = { names: [], files: [] }; await codeFind(w, q, x => { if (x.name) out.names.push(x.name); else if (x.text) out.files.push(x.text); else Object.assign(out, x.namesDone ? { moreNames: x.more } : { more: x.more }); }, o); return out; };
test('내용 검색: 목록에 보이는 파일만, 대소문자 없이 찾는다. 많으면 줄이고, 그만두면 멈춘다', async () => {
  const r = await repo(), names = async (w, q, o) => (await find(w, q, o)).files.map(f => f.file); write(r.wt, 'new.js', 'a\n  const Fern = 1;\n'); write(r.wt, '.env', 'FERN=1\n'); write(r.wt, 'node_modules/p/i.js', 'fern\n'); write(r.wt, 'src/한글.js', '화분에 물\n'); write(r.wt, 'a [1].js', '-e fern\n'); symlinkSync(join(r.home, '.env'), join(r.wt, 'link'));
  assert.deepEqual((await names(r.W, 'fErN')).sort(), ['.env', 'a [1].js', 'new.js']); assert.deepEqual(await names(r.W, '화분'), ['src/한글.js']); assert.deepEqual(await names(r.W, '-e fern'), ['a [1].js']); assert.deepEqual(await names(r.W, 'f.rn'), []); assert.deepEqual(await names(r.W, 'a\nb'), []);
  assert.deepEqual((await find(r.W, 'fern =')).files[0].lines, [{ n: 2, pre: 'const ', hit: 'Fern =', post: ' 1;' }]);
  assert.deepEqual(await names(r.W, 'x', { only: true }), []); assert.deepEqual(await names(r.W, 'x'), ['old.js']); assert.deepEqual((await names(r.W, 'fern', { only: true })).sort(), ['a [1].js', 'new.js']);
  for (let i = 0; i < 40; i++) write(r.wt, `m/${i}.js`, 'moss\n'.repeat(25)); const m = await find(r.W, 'moss'); assert.deepEqual([m.more, m.files.length, m.files[0].lines.length, m.files[0].rest], [true, 15, 20, 1]); assert.deepEqual(await names(r.W, 'moss', { signal: AbortSignal.abort() }), []);
  assert.deepEqual((await find(r.W, '한글')).names, ['src/한글.js']); assert.deepEqual((await find(r.W, 'A [1]')).names, ['a [1].js']); assert.deepEqual((await find(r.W, '.ENV')).names, ['.env']); rmSync(join(r.wt, 'old.js')); assert.deepEqual((await find(r.W, 'old')).names, []);
  const plain = join(tmp, 'plain'); write(plain, 'b.txt', 'fern'); write(plain, 'node_modules/x.js', 'fern'); assert.deepEqual(await names(await codeFolder(plain, plain), 'fern'), ['b.txt']);
});

test('폴더 밖, .git, 밖을 가리키는 링크는 열지도 저장하지도 않는다', async () => {
  const r = await repo(); write(tmp, 'secret.txt'); symlinkSync(join(tmp, 'secret.txt'), join(r.wt, 'link.txt')); symlinkSync(tmp, join(r.wt, 'dir'));
  for (const p of ['../secret.txt', join(tmp, 'secret.txt'), 'link.txt', 'dir/secret.txt', '.git', 'src/../.git']) { await assert.rejects(codeRead(r.W, p), koRe('err.codeOutside'), p); await assert.rejects(codeList(r.W, p), koRe('err.codeOutside'), p); await assert.rejects(codeSave(r.W, p, { text: 'z', base: 'x\n', hash: '0' }), koRe('err.codeOutside'), p); }
  await assert.rejects(codeRead(r.H, '.git/config'), koRe('err.codeOutside')); assert.equal(readFileSync(join(tmp, 'secret.txt'), 'utf8'), 'x\n');
});

test('원래 폴더는 보기만 하고, 무시하는 파일은 거기서도 저장한다. 설정을 끄면 열지 않는다', async () => {
  const r = await repo(), a = await codeRead(r.H, 'src/한글.js'), e = await codeRead(r.H, '.env');
  assert.deepEqual([a.readOnly, e.readOnly], ['home', undefined]); await assert.rejects(codeSave(r.H, 'src/한글.js', { ...a, base: a.text, text: 'z' }), koRe('err.codeHome'));
  await codeSave(r.H, '.env', { text: 'A=2\n', base: e.text, hash: e.hash }); assert.equal(readFileSync(join(r.home, '.env'), 'utf8'), 'A=2\n');
  setTimes({ code: 0 }); await assert.rejects(codeFolder(r.home, r.home), koRe('err.codeOff')); setTimes({ code: 1 });
});

test('저장: 줄바꿈과 실행 권한을 지키고, 글이 아닌 파일은 거절한다', async () => {
  const r = await repo(); write(r.wt, 'run.sh', 'a\r\nb\r\n'); chmodSync(join(r.wt, 'run.sh'), 0o755); write(r.wt, 'mix.txt', 'a\r\nb\n'); write(r.wt, 'bin', Buffer.from([0xff, 0xfe, 0x41]));
  const a = await codeRead(r.W, 'run.sh'); assert.equal(a.text, 'a\nb\n'); assert.deepEqual(await codeRead(r.W, 'run.sh', a.hash), { same: true });
  await codeSave(r.W, 'run.sh', { text: 'a\nc\n', base: a.text, hash: a.hash }); assert.equal(readFileSync(join(r.wt, 'run.sh'), 'utf8'), 'a\r\nc\r\n'); assert.equal(statSync(join(r.wt, 'run.sh')).mode & 0o777, 0o755);
  assert.equal((await codeRead(r.W, 'mix.txt')).readOnly, 'mixed'); await assert.rejects(codeRead(r.W, 'bin'), koRe('file.no.type'));
});

test('연 뒤에 AI가 바꾼 파일: 겹치지 않으면 합치고, 겹치면 파일을 건드리지 않고 겹친 곳을 준다', async () => {
  const r = await repo(), f = join(r.wt, 'src/한글.js'), a = await codeRead(r.W, 'src/한글.js'), save = text => codeSave(r.W, 'src/한글.js', { text, base: a.text, hash: a.hash });
  writeFileSync(f, '1\n2\n3\n4\nAI\n'); const x = await save('나\n2\n3\n4\n5\n'); assert.deepEqual([x.merged, x.text, readFileSync(f, 'utf8')], [true, '나\n2\n3\n4\nAI\n', '나\n2\n3\n4\nAI\n']);
  writeFileSync(f, '1\n2\nAI\nAI\n4\n5\n'); const y = await save('0\n1\n2\n나\n4\n5\n');
  assert.deepEqual(y.parts, [{ t: 'mine', lines: ['0'], at: 1 }, { t: 'same', lines: ['1', '2'], at: 2 }, { t: 'both', mine: ['나'], ai: ['AI', 'AI'], mineAt: 4, aiAt: 3 }, { t: 'same', lines: ['4', '5', ''], at: 5 }]);
  assert.equal(readFileSync(f, 'utf8'), '1\n2\nAI\nAI\n4\n5\n');
  const z = await codeSave(r.W, 'src/한글.js', { text: '정함\n', base: y.text, hash: y.hash }); assert.deepEqual([z.merged, readFileSync(f, 'utf8')], [undefined, '정함\n']);
});

test('merge3: 똑같이 바꾼 곳은 겹치지 않고, 어느 경우에도 한쪽만 바꿨으면 그쪽 글이 그대로 나온다', async () => {
  const flat = p => p.flatMap(x => x.lines).join('\n'); assert.deepEqual((await merge3('a\nb', 'a\nc', 'a\nc')).map(p => p.t), ['same', 'same']);
  const pool = ['a', 'b', '', 'c'], rnd = (s => () => (s = s * 48271 % 2147483647) / 2147483647)(7), some = () => Array.from({ length: Math.floor(rnd() * 7) }, () => pool[Math.floor(rnd() * 4)]).join('\n');
  for (let i = 0; i < 25; i++) { const b = some(), m = some(), a = some(); assert.equal(flat(await merge3(b, m, b)), m); assert.equal(flat(await merge3(b, b, a)), a);
    const p = await merge3(b, m, a), take = k => p.flatMap(x => x.t === 'both' ? x[k] : x.lines); assert.ok(p.every(x => x.t !== 'both' || x.mine.join() !== x.ai.join() || x.mine.length !== x.ai.length)); if (!p.some(x => x.t === 'ai')) assert.equal(take('mine').join('\n'), m); if (!p.some(x => x.t === 'mine')) assert.equal(take('ai').join('\n'), a); }
});
