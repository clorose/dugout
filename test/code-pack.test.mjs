// 맥 앱의 코드 갈아 끼우기 (lib/code-pack.mjs, lib/desktop.mjs, desktop/gather.mjs).   node --test
// 임시 폴더, 빈 포트, 여기서 만든 열쇠와 가짜 서버만 쓴다
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'lycao-code-')); process.env.LYCAO_ROOT = join(home, 'root'); mkdirSync(process.env.LYCAO_ROOT); after(() => rmSync(home, { recursive: true, force: true }));
const { PLAT, PUBKEY, buildOf, cleanCode, noteBad, pickCode, signed, takeNext } = await import('../lib/code-pack.mjs'), { host } = await import('../lib/desktop.mjs'), { shellOf } = await import('../desktop/gather.mjs');

const { publicKey, privateKey } = generateKeyPairSync('ed25519'), id = Buffer.from('12345678'), pub = Buffer.concat([Buffer.from('Ed'), id, publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)]).toString('base64');
const sigOf = buf => Buffer.from(`untrusted comment: x\n${Buffer.concat([Buffer.from('ED'), id, sign(null, createHash('blake2b512').update(buf).digest(), privateKey)]).toString('base64')}\ntrusted comment: x\nx\n`).toString('base64');
const GOOD = `import http from 'node:http'; import { readFileSync } from 'node:fs'; const b = readFileSync(new URL('../build.json', import.meta.url), 'utf8'), port = Number(process.argv[3]);
let slow = false; http.createServer((q, r) => { if (q.url === '/slow') { slow = true; setTimeout(() => { slow = false; r.end('done'); }, 1500); } else r.end(b); }).listen(port, '127.0.0.1');
process.on('SIGUSR2', () => setInterval(() => { if (!slow) process.exit(0); }, 50));`;
const make = (dir, at, name, { server = GOOD, plat = PLAT } = {}) => { mkdirSync(join(dir, 'ui'), { recursive: true }); writeFileSync(join(dir, 'ui/server.mjs'), server); writeFileSync(join(dir, 'build.json'), JSON.stringify({ version: '0.1.0', id: name, at, shell: 's', plat })); return dir; };
// 받아 둔 것처럼 놓는다
let k = 0; const put = (root, at, name, { bad = false, ...o } = {}) => {
  const d = make(join(home, `src${++k}`), at, name, o), code = join(root, 'app-code'), tar = join(code, 'next.tar.gz'); mkdirSync(code, { recursive: true });
  execFileSync('/usr/bin/tar', ['-czf', tar, '-C', d, '.']); const buf = readFileSync(tar); writeFileSync(join(code, 'next.sig'), sigOf(bad ? Buffer.concat([buf, Buffer.from('x')]) : buf));
};
const state = root => JSON.parse(readFileSync(join(root, 'app-code/state.json'), 'utf8')), nameOf = d => buildOf(d).id;

test('서명: 맞는 열쇠의 것만, 한 글자라도 바뀌면 안 된다. 공개 키는 앱의 것과 같다', () => {
  const buf = Buffer.from('묶음'); assert.ok(signed(buf, sigOf(buf), pub)); assert.ok(!signed(Buffer.from('묶음!'), sigOf(buf), pub)); assert.ok(!signed(buf, sigOf(buf))); for (const t of ['', 'x', Buffer.from('a\nb').toString('base64')]) assert.ok(!signed(buf, t, pub));
  const conf = JSON.parse(readFileSync(new URL('../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')).plugins.updater.pubkey; assert.equal(Buffer.from(conf, 'base64').toString().split('\n')[1], PUBKEY);
});
test('껍데기 해시: 창 코드가 바뀌면 달라지고, 다시 세면 같다', () => { const r = new URL('..', import.meta.url).pathname; assert.match(shellOf(decodeURIComponent(r)), /^[0-9a-f]{16}$/); assert.equal(shellOf(decodeURIComponent(r)), shellOf(decodeURIComponent(r))); });

test('받기: 새것만 쓰고, 서명이 틀리거나 오래됐거나 다른 기기의 것은 쓰지 않는다. 못 쓰는 코드는 그 앞으로 돌아간다', () => {
  const root = join(home, 'r1'), bundle = make(join(home, 'b1'), 100, 'base'), take = () => takeNext(root, bundle, { pub }), now = () => nameOf(pickCode(root, bundle));
  assert.equal(take(), false); assert.equal(now(), 'base');
  put(root, 200, 'evil', { bad: true }); assert.equal(take(), false); assert.equal(now(), 'base'); assert.equal(state(root).failed.why, 'signature'); assert.ok(!existsSync(join(root, 'app-code/next.tar.gz')));
  put(root, 90, 'past'); assert.equal(take(), false); assert.equal(state(root).failed.why, 'old');
  put(root, 200, 'other', { plat: 'win32-x64' }); assert.equal(take(), false); assert.equal(now(), 'base');
  put(root, 200, 'one'); assert.equal(take(), true); assert.equal(now(), 'one'); assert.equal(state(root).failed, undefined);
  put(root, 300, 'two'); assert.equal(take(), true); assert.equal(now(), 'two');
  noteBad(root, pickCode(root, bundle), 'start'); assert.equal(now(), 'one'); noteBad(root, pickCode(root, bundle), 'start'); assert.equal(now(), 'base');
  // 더 새로운 앱을 통째로 깔면 앱에 든 것이 이긴다
  put(root, 400, 'three'); take(); assert.equal(now(), 'three'); make(bundle, 500, 'newapp'); assert.equal(now(), 'newapp');
});
test('치우기: 쓰는 것과 바로 앞의 것, 아직 도는 프로세스의 것은 둔다', () => {
  const root = join(home, 'r2'), bundle = make(join(home, 'b2'), 1, 'base'); for (const n of [2, 3, 4, 5]) { put(root, n, `c${n}`); takeNext(root, bundle, { pub }); }
  cleanCode(root, `node ${root}/app-code/2-c2/lib/ptyd.mjs\n`); assert.deepEqual([2, 3, 4, 5].map(n => existsSync(join(root, `app-code/${n}-c${n}`))), [true, false, true, true]);
});

// GitHub 릴리스의 안내(code.json)를 읽는 쪽. 앱에 든 것처럼 build.json이 있는 폴더에서 불러온다. 네트워크는 쓰지 않는다
test('릴리스: 새 버전이면 코드만, 껍데기가 다르거나 묶음이 없으면 앱 전체. 정한 주소가 아니면 받지 않는다', async () => {
  const dir = make(join(home, 'rel'), 100, 'base'); mkdirSync(join(dir, 'lib')); for (const f of ['update', 'code-pack', 'branch', 'root']) copyFileSync(new URL(`../lib/${f}.mjs`, import.meta.url), join(dir, `lib/${f}.mjs`));
  process.env.LYCAO_APP_SHELL = 's'; const m = await import(join(dir, 'lib/update.mjs')); assert.equal(process.env.LYCAO_APP_SHELL, undefined); assert.equal(m.updateInfo().how, 'code');
  const REL = 'https://github.com/clorose/lycao/releases/', code = join(process.env.LYCAO_ROOT, 'app-code'), feed = x => async () => ({ ok: true, status: 200, json: async () => x }), look = async (x, get = feed(x)) => { const { latest, app, error } = await m.checkUpdate({ force: true, get }); return { latest, app, error }; };
  const x = { version: '0.1.1', id: 'n', at: 200, shell: 's', files: { [PLAT]: { url: `${REL}download/lycao-v0.1.1/c.tar.gz`, sig: 'SIG' } } }, none = { latest: undefined, app: undefined, error: undefined };
  assert.deepEqual(await look({ ...x, version: '0.1.0' }), none); assert.deepEqual(await look({ ...x, shell: 'other' }), { ...none, app: true }); assert.deepEqual(await look({ ...x, files: {} }), { ...none, app: true });
  assert.deepEqual(await look(null, async () => ({ ok: false, status: 404 })), { ...none, app: true }); assert.equal((await look(null, async () => { throw new Error('끊김'); })).error, '끊김');
  const got = []; const get = async u => { got.push(u); return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('묶음') }; };
  await look({ ...x, files: { [PLAT]: { url: 'https://example.com/c.tar.gz', sig: 'SIG' } } }); assert.equal((await m.fetchCode({ get })).error, 'bad url'); assert.equal(got.length, 0); assert.ok(!existsSync(join(code, 'next.sig')));
  assert.equal((await look(x)).latest, '0.1.1'); assert.equal((await m.fetchCode({ get })).ok, true); assert.deepEqual(got, [x.files[PLAT].url]); assert.equal(readFileSync(join(code, 'next.sig'), 'utf8'), 'SIG'); assert.equal(readFileSync(join(code, 'next.tar.gz'), 'utf8'), '묶음');
  for (const f of ['next.sig', 'next.tar.gz']) rmSync(join(code, f));
});

test('앱을 켜 둔 채 새 코드로 바뀌고, 하던 일은 마치며, 켜지지 않는 코드는 되돌린다', { timeout: 60000 }, async t => {
  const root = process.env.LYCAO_ROOT, bundle = make(join(home, 'b3'), 100, 'base'), s = net.createServer(), port = await new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port))); await new Promise(r => s.close(r));
  const h = host({ port, every: 200, say() {}, bundle, pub }); t.after(() => h.stop());
  const who = () => fetch(`http://127.0.0.1:${port}/`).then(r => r.json()).then(b => b.id, () => null), until = async (f, ms = 30000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (await f()) return; assert.fail('시간 안에 안 됨'); };
  await until(async () => await who() === 'base');
  const slow = fetch(`http://127.0.0.1:${port}/slow`).then(r => r.text()); await new Promise(r => setTimeout(r, 100));
  put(root, 200, 'next'); assert.equal(await slow, 'done'); await until(async () => await who() === 'next'); assert.equal(nameOf(h.code), 'next');
  put(root, 300, 'broken', { server: 'throw new Error("x")' }); await until(() => existsSync(join(root, 'app-code/state.json')) && state(root).failed?.id === 'broken'); await until(async () => await who() === 'next');
});
