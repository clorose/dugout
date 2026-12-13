// 다른 웹페이지가 사용자의 브라우저로 dugout에 지시를 보내지 못하는지, 진짜 화면과 Tailscale은 그대로 되는지
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = fileURLToPath(new URL('../ui/server.mjs', import.meta.url));

test('다른 웹페이지에서 온 요청은 막고, dugout 화면과 Tailscale은 통과', { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'dugout-guard-')), port = 20000 + process.pid % 20000;
  const app = join(root, 'app'); mkdirSync(app);
  const s = spawn(process.execPath, [UI, '--port', String(port)], { env: { ...process.env, HOME: root, DUGOUT_ROOT: root, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_HOSTS: 'my-mac' } });
  t.after(() => { s.kill(); rmSync(root, { recursive: true, force: true }); });
  await new Promise((r, no) => { s.stdout.once('data', r); s.once('exit', () => no(new Error('서버가 꺼짐'))); });

  const ask = (method, path, headers = {}, body) => new Promise((r, no) => {
    const q = http.request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, ...headers } }, res => { res.resume(); res.on('end', () => r(res)); });
    q.on('error', no); q.end(body);
  });
  const aliases = () => existsSync(join(root, 'aliases.json')) ? readFileSync(join(root, 'aliases.json'), 'utf8') : '';
  const save = (alias, headers) => ask('POST', '/api/aliases', { 'content-type': 'text/plain', ...headers }, JSON.stringify({ alias, path: app })).then(r => r.statusCode);

  // 막는 것: 남의 사이트, 이 컴퓨터의 다른 서버, 출처를 숨긴 페이지, 주소만 바꾼 공격(DNS rebinding)
  assert.equal(await save('나쁨', { origin: 'https://evil.example' }), 403);
  assert.equal(await save('나쁨', { origin: 'http://localhost:3000' }), 403);
  assert.equal(await save('나쁨', { origin: 'null' }), 403);
  assert.equal(await save('나쁨', { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await save('나쁨', { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }), 403);
  assert.equal((await ask('GET', '/api/dashboard', { host: `evil.example:${port}` })).statusCode, 403);
  assert.equal((await ask('GET', '/api/dashboard', { 'sec-fetch-site': 'cross-site' })).statusCode, 403);
  assert.ok(!aliases().includes('나쁨'));

  // 되는 것: dugout 화면, 127.0.0.1, Tailscale 주소, 직접 허용한 주소, 터미널(curl), 링크로 첫 화면 열기
  assert.equal(await save('화면', { origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin' }), 200);
  assert.ok(aliases().includes('화면'));
  assert.equal(await save('아이피', { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` }), 200);
  assert.equal(await save('폰', { host: 'mac.tail1234.ts.net', origin: 'https://mac.tail1234.ts.net' }), 200);
  assert.equal(await save('허용', { host: 'my-mac', origin: 'http://my-mac' }), 200);
  assert.equal(await save('터미널', {}), 200);
  const home = await ask('GET', '/', { 'sec-fetch-site': 'cross-site' });
  assert.equal(home.statusCode, 200);
  assert.equal(home.headers['x-frame-options'], 'DENY');
});
