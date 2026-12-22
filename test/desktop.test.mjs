// 데스크톱 앱의 서버 지킴이(lib/desktop.mjs, desktop/host.mjs)와 터미널 환경 읽기(lib/shell-env.mjs).   node --test
// 실제 4747·홈·AI CLI에 닿지 않게 임시 폴더와 빈 포트만 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv, mergeEnv } from '../lib/shell-env.mjs';

const home = mkdtempSync(join(tmpdir(), 'duggle-desktop-')), HOST = fileURLToPath(new URL('../desktop/host.mjs', import.meta.url));
test.after(() => rmSync(home, { recursive: true, force: true }));
// 가짜 로그인 셸: 터미널에서만 잡히는 PATH와, 설정 파일이 찍는 잡다한 글을 흉내 낸다
const shell = join(home, 'sh'); mkdirSync(join(home, 'root'));
writeFileSync(shell, `#!/bin/sh\necho "환영합니다"\nexport PATH="${home}/tools:$PATH"\nexec /bin/sh -c "$2"\n`, { mode: 0o755 });

const listen = (srv, port = 0) => new Promise(r => srv.listen(port, '127.0.0.1', () => r(srv.address().port)));
const free = async () => { const s = net.createServer(); const p = await listen(s); await new Promise(r => s.close(r)); return p; };
const isUp = url => fetch(url + '/api/sessions/clis', { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false);
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } assert.fail('시간 안에 안 됨'); };
function run(t, port) {
  const p = spawn(process.execPath, [HOST], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: '/usr/bin:/bin', HOME: home, SHELL: shell, DUGGLE_PORT: String(port), DUGGLE_ROOT: join(home, 'root'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' } });
  const said = []; let buf = '';
  p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); said.push(...l.map(x => JSON.parse(x))); });
  const gone = new Promise(r => p.on('exit', r));
  t.after(() => { p.stdin.end(); return gone; });
  return { p, said, gone };
}

test('서버가 없으면 켜고, 앱이 꺼져 입력이 닫히면 그 서버도 끈다', { timeout: 40000 }, async t => {
  const port = await free(), h = run(t, port), url = `http://localhost:${port}`;
  const m = await until(() => h.said[0]);
  assert.equal(m.state, 'ready'); assert.equal(m.url, url); assert.ok(m.labels.show && m.labels.quit);
  assert.ok(await isUp(url));
  h.p.stdin.end(); await h.gone;
  await until(async () => !(await isUp(url)));
});

test('강제로 끝낸 앱도 입력이 닫혀 서버가 남지 않는다', { timeout: 40000 }, async t => {
  const port = await free(), url = `http://localhost:${port}`;
  // 앱 노릇을 하는 부모가 지킴이를 켜고, 부모를 SIGKILL로 죽인다
  const env = { PATH: '/usr/bin:/bin', HOME: home, SHELL: shell, DUGGLE_PORT: String(port), DUGGLE_ROOT: join(home, 'root'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' };
  const app = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath,[${JSON.stringify(HOST)}],{stdio:['pipe','ignore','ignore']});setInterval(()=>{},1e3)`], { env, stdio: 'ignore' });
  t.after(() => { try { app.kill('SIGKILL'); } catch {} });
  await until(() => isUp(url));
  app.kill('SIGKILL');
  await until(async () => !(await isUp(url)));
});

test('이미 켜진 duggle에 붙고 앱을 꺼도 그 서버는 두며, 그 서버가 꺼지면 이어서 켠다', { timeout: 60000 }, async t => {
  const mine = http.createServer((q, r) => r.end('{}')), port = await listen(mine), url = `http://localhost:${port}`;
  t.after(() => { mine.closeAllConnections(); mine.close(); });
  const a = run(t, port);
  assert.equal((await until(() => a.said[0])).url, url);
  a.p.stdin.end(); await a.gone;
  assert.ok(await isUp(url));
  const b = run(t, port); await until(() => b.said[0]);
  mine.closeAllConnections(); await new Promise(r => mine.close(r));
  await until(() => isUp(url), 30000);
});

test('다른 프로그램이 포트를 쥐고 있으면 다음 번호로 켠다', { timeout: 40000 }, async t => {
  const other = net.createServer(s => s.destroy()), port = await listen(other); t.after(() => other.close());
  const h = run(t, port), r = await until(() => h.said[0]);
  assert.equal(r.state, 'ready'); assert.notEqual(r.url, `http://localhost:${port}`); assert.ok(await isUp(r.url));
});

test('로그인 셸 환경: 잡다한 글은 버리고, 이미 정한 값이 이기고, PATH는 합친다', () => {
  const M = '__DUGGLE_ENV__';
  const got = parseEnv(`환영합니다\n${M}PATH=/opt/a:/usr/bin\0KEY=a=b\nc\0PWD=/x\0${M}끝`);
  assert.deepEqual(got, { PATH: '/opt/a:/usr/bin', KEY: 'a=b\nc', PWD: '/x' });
  assert.equal(parseEnv('아무것도 없음'), null); assert.equal(parseEnv(`${M}KEY=1\0${M}`), null);
  assert.deepEqual(mergeEnv({ PATH: '/usr/bin:/bin', DUGGLE_ROOT: '/r' }, { ...got, DUGGLE_ROOT: '/other' }), { PATH: '/opt/a:/usr/bin:/bin', KEY: 'a=b\nc', DUGGLE_ROOT: '/r' });
  assert.deepEqual(mergeEnv({ PATH: '/bin' }, null), { PATH: '/bin' });
});

test('lib·adapters·ui/app의 파일은 모두 package.json files에 있다 (빠지면 npm 꾸러미와 앱에서만 서버가 안 켜진다)', () => {
  const root = new URL('../', import.meta.url), { files } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const all = ['lib', 'adapters', 'ui/app'].flatMap(d => readdirSync(new URL(d, root)).filter(f => /\.m?js$/.test(f)).map(f => `${d}/${f}`));
  assert.deepEqual(all.filter(f => !files.includes(f)), []);
});
