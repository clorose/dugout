// `lycao`(인자 없이): 웹 서버가 떠 있는지 보고, 없으면 뒤에서 띄운다.   node --test
// 근거: ARCHITECTURE lib/open-ui.mjs("웹 서버가 꺼져 있으면 백그라운드로 띄운 뒤(<ROOT>/ui.log, 0600) 기본 브라우저로 연다"),
//       README "뒤에서 켠 서버의 기록은 ~/.lycao/ui.log"
// 실제 브라우저는 열지 않는다(browser: false). 4747은 쓰지 않고 빈 포트만 쓴다.
// 서버가 실제로 떠서 남는 경로(성공 기동)는 보지 않는다: 떼어 낸 서버의 pid를 돌려주지 않아 끌 방법이 없다
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, existsSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const home = mkdtempSync(join(tmpdir(), 'lycao-openui-')), root = join(home, 'root');
mkdirSync(join(home, 'bin'));
// 실패 경로에서는 진짜 ui/server.mjs가 잠깐 떴다가 스스로 끝난다. 그 서버가 실제 폴더나 AI CLI에 닿지 않게 환경을 먼저 좁힌다
Object.assign(process.env, { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' });
const { openUi } = await import('../lib/open-ui.mjs');
test.after(() => rmSync(home, { recursive: true, force: true }));

const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const capture = (t, name) => { const lines = []; t.mock.method(console, name, (...a) => lines.push(a.join(' '))); return lines; };
const connectable = port => new Promise(r => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });

// [L1·EP][L3·Neg] 이미 떠 있으면 또 띄우지 않고 주소만 알린다
test('웹 서버가 이미 떠 있으면 새로 띄우지 않고 주소를 알려 준다', { timeout: 10000 }, async t => {
  const seen = [], fake = http.createServer((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"tmux":false,"clis":[]}'); });
  const port = await listen(fake); t.after(() => new Promise(r => { fake.closeAllConnections?.(); fake.close(r); }));
  assert.ok(port !== 4747 && port !== 4790);
  const out = capture(t, 'log'), err = capture(t, 'error');
  assert.equal(await openUi({ port, browser: false }), 0);
  assert.deepEqual(out, [ko('ui.openInBrowser', { url: `http://localhost:${port}` })]); assert.deepEqual(err, []);
  assert.ok(seen.length >= 1 && seen.every(s => s.startsWith('GET ')), seen.join(', ')); // 떠 있는지 읽기만 했다
  assert.equal(existsSync(join(root, 'ui.log')), false); // 서버를 띄우지 않았다
});

// [L2·EP·invalid] 다른 프로그램이 그 포트를 쥐고 있으면 서버가 뜨지 못한다 → 실패를 알리고 기록 파일 위치를 알려 준다.
//   기록은 나만 읽는다(0600). 띄우려던 서버는 포트를 못 잡아 스스로 끝난다 (남는 프로세스가 없다)
test('포트를 다른 프로그램이 쥐고 있으면 켜지 못했다고 알리고, 기록은 0600으로 남긴다', { timeout: 14000 }, async t => {
  const holder = net.createServer(sock => sock.destroy()); // HTTP로 답하지 않는 프로그램
  const port = await listen(holder);
  assert.ok(port !== 4747 && port !== 4790);
  const out = capture(t, 'log'), err = capture(t, 'error');
  try {
    assert.equal(await openUi({ port, browser: false }), 1);
    const log = join(root, 'ui.log');
    assert.equal(err.length, 1); assert.match(err[0], koRe('ui.startFailed')); assert.ok(err[0].includes(log));
    assert.deepEqual(out, []); // 켰다고도, 열라고도 하지 않는다
    assert.equal(statSync(log).mode & 0o777, 0o600);
    assert.match(readFileSync(log, 'utf8'), /EADDRINUSE/); // 띄우려던 서버가 포트를 못 잡고 끝났다
  } finally { await new Promise(r => holder.close(r)); }
  assert.equal(await connectable(port), false); // 그 포트에 남은 서버가 없다
});
