// lycao 터미널 데몬(lib/ptyd.mjs)의 통로: 소켓에 직접 붙어 한 줄 JSON 요청, attach(날것의 바이트), 데몬 수명을 본다.   node --test
//   데몬은 시험 폴더를 LYCAO_ROOT로 받는 자식 프로세스로 따로 띄우고, 띄운 것만 pid로 끈다 (사용자 데몬은 건드리지 않는다)
//   세션은 진짜 node-pty로 띄운 sh다 (AI는 부르지 않는다). lib/pty.mjs를 거치는 길은 test/pty.test.mjs가 본다
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, statSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-ptyd-')));
const HOME = join(tmp, 'home'); mkdirSync(HOME);
const DAEMON = fileURLToPath(new URL('../lib/ptyd.mjs', import.meta.url));
const ENV = { ...process.env, HOME, SHELL: '/bin/sh' }; // 세션이 물려받을 환경. 로그인 셸이 사용자 홈의 설정을 읽지 않게 HOME을 바꾼다
let noPty = false; try { createRequire(DAEMON)('node-pty'); } catch { noPty = true; }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };

// 한 번 묻고 답 한 줄을 받는다 → { ok, result } | { ok: false, error }
const ask = (sock, m) => new Promise((resolve, reject) => {
  const s = connect(sock); s.setEncoding('utf8');
  let buf = '';
  const t = setTimeout(() => { s.destroy(); reject(new Error(`답이 없습니다: ${m.op}`)); }, 5000);
  s.on('connect', () => s.write(JSON.stringify(m) + '\n'));
  s.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i < 0) return; clearTimeout(t); s.destroy(); resolve(JSON.parse(buf.slice(0, i))); });
  s.on('error', e => { clearTimeout(t); reject(e); });
});
// 연결을 열어 두고 받은 것을 모은다 (여러 줄 요청, attach)
const opened = [];
function open(sock) {
  const s = connect(sock); s.setEncoding('utf8');
  const c = { s, buf: '', closed: false, send: x => s.write(typeof x === 'string' ? x : JSON.stringify(x) + '\n'), head: () => JSON.parse(c.buf.slice(0, c.buf.indexOf('\n'))) };
  s.on('data', d => { c.buf += d; }); s.on('close', () => { c.closed = true; }); s.on('error', () => { c.closed = true; });
  opened.push(s);
  return c;
}

const daemons = [];
async function startDaemon(root) {
  const child = spawn(process.execPath, [DAEMON], { env: { ...process.env, LYCAO_ROOT: root, DUGOUT_ROOT: root, HOME }, stdio: 'ignore' });
  daemons.push(child);
  const sock = join(root, 'pty.sock');
  const up = await until(async () => (await ask(sock, { op: 'ping' }).catch(() => null))?.result?.pid === child.pid);
  assert.ok(up, '데몬이 떠서 자기 pid로 답한다');
  return { child, sock, root };
}
const exited = child => child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, 'exit');

after(async () => {
  for (const s of opened) s.destroy();
  for (const d of daemons) if (d.exitCode === null && d.signalCode === null) d.kill('SIGTERM');
  let timer; await Promise.race([Promise.all(daemons.map(exited)), new Promise(r => { timer = setTimeout(r, 3000); })]); clearTimeout(timer);
  for (const d of daemons) if (d.exitCode === null && d.signalCode === null) d.kill('SIGKILL');
  rmSync(tmp, { recursive: true, force: true });
});

describe('lycao 터미널 데몬에 소켓으로 묻는다', { concurrency: true, skip: noPty && 'node-pty를 읽지 못했다' }, () => {
  let D;
  before(async () => { D = await startDaemon(join(tmp, 'main')); });
  const rq = m => ask(D.sock, m);
  const ok = async m => { const r = await rq(m); assert.equal(r.ok, true, `${m.op}: ${r.error}`); return r.result; };
  const sh = (script, more = {}) => ok({ op: 'spawn', cli: null, cmd: 'sh', args: ['-c', script], cwd: tmp, env: ENV, ...more });
  const screen = async (id, lines) => (await ok({ op: 'screen', id, lines })).screen;
  const seen = (id, re) => until(async () => re.test(await screen(id)));
  const listed = async id => (await ok({ op: 'list' })).find(x => x.id === id);
  const gone = (id, ms) => until(async () => !(await listed(id)), ms);
  const kill = id => rq({ op: 'kill', id });

  // ---------- 띄우기 ----------
  test('띄우면 8자리 id를 받고 목록에 명령·폴더·pid가 실린다', async t => {
    // [L1·EP] ARCHITECTURE: id는 pty:<8자리> (데몬 안에서는 8자리만)
    const s = await sh('read _'); t.after(() => kill(s.id));
    assert.match(s.id, /^[0-9a-f]{8}$/);
    const x = await listed(s.id);
    assert.ok(x, '목록에 나온다');
    assert.deepEqual([x.cmd, x.args, x.cwd, x.cli], ['sh', ['-c', 'read _'], tmp, null]);
    assert.ok(Number.isInteger(x.pid) && x.pid > 0);
    assert.equal(x.pid, s.pid);
  });

  test('터미널의 pid가 띄운 프로그램의 pid다 (셸이 사이에 남지 않는다)', async t => {
    // [L1·EP] ARCHITECTURE: 로그인 셸로 exec해서 띄우므로 터미널 pid = AI pid
    const s = await sh('echo "pid:$$"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /pid:\d+/));
    assert.equal(Number((await screen(s.id)).match(/pid:(\d+)/)[1]), s.pid);
  });

  test('띄운 프로그램은 DUGOUT_PTY로 자기 터미널 id를 안다', async t => {
    // [L1·EP] [Assumption] 문서에 없다. 현재 동작 고정 (lib/ptyd.mjs의 env)
    const s = await sh('echo "id:$DUGOUT_PTY"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, new RegExp(`id:${s.id}`)));
  });

  test('명령 없이 띄우라고 하면 거절한다', async () => {
    // [L2·EP·invalid]
    const r = await rq({ op: 'spawn', cli: null, args: ['-c', 'read _'], cwd: tmp, env: ENV });
    assert.equal(r.ok, false);
    assert.equal(r.error, ko('err.noCommand'));
    assert.equal(r.result, undefined);
  });

  test('SHELL이 fish처럼 "$@"를 못 쓰는 셸이어도 /bin/sh로 띄운다', async t => {
    // [L2·EP] 없는 경로의 fish를 SHELL로 준다. 그대로 쓰면 띄우지 못한다
    const s = await sh('echo "fish-ok"; read _', { env: { ...ENV, SHELL: '/opt/no-such-dir/bin/fish' } }); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /fish-ok/));
  });

  test('목록·화면 응답에 띄울 때 넘긴 환경 변수 값이 실리지 않는다', async t => {
    // [L3·Neg] 환경 변수에는 토큰이 들어 있다. 화면(웹·붙은 기기)으로 나가는 응답에 실리면 안 된다
    const token = 'tok-9f2c-secret-value';
    const s = await sh('echo ready; read _', { env: { ...ENV, LYCAO_TEST_TOKEN: token } }); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    const list = await ok({ op: 'list' }), scr = await ok({ op: 'screen', id: s.id });
    for (const [name, v] of [['spawn', s], ['list', list], ['screen', scr]]) assert.ok(!JSON.stringify(v).includes(token), `${name} 응답에 값이 없다`);
    assert.equal('env' in (await listed(s.id)), false);
  });

  // ---------- 보내기 ----------
  test('enter:false로 보내면 글만 들어가고 제출되지 않는다. Enter 키를 보내야 넘어간다', async t => {
    // [L2·EP] [Seq] 글 → Enter
    const s = await sh('echo ready; read x; echo "got:[$x]"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    assert.deepEqual(await ok({ op: 'write', id: s.id, text: 'draft', enter: false }), { ok: true });
    assert.ok(await seen(s.id, /draft/), '입력칸에 글이 보인다');
    assert.doesNotMatch(await screen(s.id), /got:/);
    assert.deepEqual(await ok({ op: 'key', id: s.id, key: 'Enter' }), { ok: true });
    assert.ok(await seen(s.id, /got:\[draft\]/));
  });

  test('빈 글과 공백뿐인 글은 보내지 않고, 빈 줄이 제출되지도 않는다', async t => {
    // [L2·EP·invalid] [L3·Neg] 빈 Enter는 허락 묻는 창에서 승인이 될 수 있다
    const s = await sh('echo ready; read x; echo "got:[$x]"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    for (const text of ['', '   ', '\n\t ', undefined, null]) {
      const r = await rq({ op: 'write', id: s.id, text });
      assert.equal(r.ok, false, JSON.stringify(text));
      assert.equal(r.error, ko('err.nothingToSay'));
    }
    await ok({ op: 'write', id: s.id, text: 'real' });
    assert.ok(await seen(s.id, /got:\[real\]/), '앞에서 빈 줄이 들어갔다면 got:[]가 먼저 찍힌다');
    assert.doesNotMatch(await screen(s.id), /got:\[\]/);
  });

  test('프로그램이 붙여 넣기 모드를 켰으면 글을 붙여 넣기 표시로 감싸고, 안 켰으면 그대로 보낸다', async t => {
    // [DT] 붙여 넣기 모드 꺼짐/켜짐 (README: 답장 = 붙여 넣기 + Enter)
    const plain = await sh('echo ready; cat -v'); t.after(() => kill(plain.id));
    const paste = await sh('printf "\\033[?2004hready\\n"; cat -v'); t.after(() => kill(paste.id));
    assert.ok(await seen(plain.id, /ready/)); assert.ok(await seen(paste.id, /ready/));
    await ok({ op: 'write', id: plain.id, text: 'plain text' });
    await ok({ op: 'write', id: paste.id, text: 'pasted text' });
    assert.ok(await seen(plain.id, /plain text[\s\S]*plain text/), 'cat이 받은 줄을 다시 찍는다');
    assert.doesNotMatch(await screen(plain.id), /200~|201~/);
    assert.ok(await seen(paste.id, /\^\[\[200~pasted text\^\[\[201~/));
  });

  test('스스로 끝난 세션에 보낸 글은 거절되고 셸 명령으로 실행되지 않는다', async () => {
    // [L3·Neg] [Seq] 끝남 → 보내기. ARCHITECTURE: AI가 끝나면 터미널도 사라져서 끝난 세션에 보낸 글이 셸 명령으로 실행되지 않는다
    const marker = join(tmp, 'ran-as-shell-command');
    const s = await sh('exit 3');
    assert.ok(await gone(s.id), 'AI가 끝나면 목록에서 빠진다');
    const r = await rq({ op: 'write', id: s.id, text: `touch ${marker}` });
    assert.equal(r.ok, false);
    assert.match(r.error, koRe('err.ptyGone'));
    assert.equal(existsSync(marker), false);
  });

  // ---------- 키 ----------
  test('일반 커서 모드에서는 ↑ ↓ Esc Tab Enter가 보통 바이트로 간다', async t => {
    // [DT] 커서 모드 일반 × Up/Down, [L1·EP] Escape·Tab·Enter (README: 선택 창에는 ↑ ↓ Enter Esc 버튼으로 답한다)
    const s = await sh('echo ready; cat -vt'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    for (const key of ['Up', 'Down', 'Escape', 'Tab', 'Enter']) assert.deepEqual(await ok({ op: 'key', id: s.id, key }), { ok: true }, key);
    assert.ok(await seen(s.id, /\^\[\[A\^\[\[B\^\[\^I/), `cat이 받은 바이트: ${await screen(s.id)}`);
    assert.doesNotMatch(await screen(s.id), /\^\[OA|\^\[OB/);
  });

  test('프로그램이 애플리케이션 커서 모드를 켰으면 ↑ ↓가 그 모드의 바이트로 간다', async t => {
    // [DT] 커서 모드 애플리케이션 × Up/Down
    const s = await sh('printf "\\033[?1hready\\n"; cat -v'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    for (const key of ['Up', 'Down', 'Enter']) await ok({ op: 'key', id: s.id, key });
    assert.ok(await seen(s.id, /\^\[OA\^\[OB/), `cat이 받은 바이트: ${await screen(s.id)}`);
    assert.doesNotMatch(await screen(s.id), /\^\[\[A|\^\[\[B/);
  });

  test('정해진 키가 아니면 보내지 않는다', async t => {
    // [L2·EP·invalid] [L3·Neg] 거절한 키는 터미널에 아무것도 남기지 않는다
    const s = await sh('echo ready; read x; echo "got:[$x]"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    for (const key of ['F13', 'Left', 'enter', 'rm -rf /', '', undefined]) {
      const r = await rq({ op: 'key', id: s.id, key });
      assert.equal(r.ok, false, String(key));
      assert.match(r.error, koRe('err.keyNotAllowed'), String(key));
    }
    await ok({ op: 'write', id: s.id, text: 'end' });
    assert.ok(await seen(s.id, /got:\[end\]/), '거절한 키가 들어갔다면 end 앞에 글자가 붙거나 빈 줄이 먼저 제출된다');
  });

  test('constructor처럼 객체가 물려받는 이름도 키로 보내지 않는다', async t => {
    // [L3·Neg] [Assumption] 거절 문구는 문서에 없어 단언하지 않는다 (지금은 "보낼 수 없는 키"가 아닌 내부 에러 문구가 나간다: lib/ptyd.mjs:40)
    const s = await sh('echo ready; read x; echo "got:[$x]"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal((await rq({ op: 'key', id: s.id, key })).ok, false, key);
    assert.equal((await ok({ op: 'ping' })).pid, D.child.pid, '데몬이 그대로 돈다');
    await ok({ op: 'write', id: s.id, text: 'end' });
    assert.ok(await seen(s.id, /got:\[end\]/));
  });

  // ---------- 화면 · 크기 ----------
  test('화면은 마지막 몇 줄만 달라고 할 수 있고, 끝의 빈 줄은 뺀다', async t => {
    // [L2·BV] lines 1, 2, 기본(80)
    const s = await sh('printf "L1\\nL2\\nL3\\nL4\\nL5\\n"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /L5/));
    assert.equal(await screen(s.id, 1), 'L5');
    assert.equal(await screen(s.id, 2), 'L4\nL5');
    assert.ok((await screen(s.id)).endsWith('L1\nL2\nL3\nL4\nL5'), '끝에 빈 줄이 붙지 않는다');
  });

  test('폭을 넘어 접힌 긴 줄은 한 줄로 이어서 준다', async t => {
    // [L2·BV] 40칸 터미널에 90자 한 줄
    const long = 'A'.repeat(30) + 'B'.repeat(30) + 'C'.repeat(30);
    const s = await sh(`echo ${long}; read _`, { cols: 40, rows: 10 }); t.after(() => kill(s.id));
    assert.deepEqual([s.cols, s.rows], [40, 10]);
    assert.ok(await seen(s.id, /C{30}/));
    assert.ok((await screen(s.id)).split('\n').includes(long), await screen(s.id));
  });

  test('크기는 20~500칸, 5~300줄 안으로 맞춘다', async t => {
    // [L2·BV] min-1, min, max, max+1  [Inv] 바꾼 뒤 응답의 cols·rows가 맞춘 값과 같다  [Assumption] 범위 숫자는 문서에 없다
    const s = await sh('read _'); t.after(() => kill(s.id));
    for (const [cols, rows, c, r] of [[19, 4, 20, 5], [20, 5, 20, 5], [80, 24, 80, 24], [500, 300, 500, 300], [501, 301, 500, 300], [undefined, undefined, 20, 5]]) {
      assert.deepEqual(await ok({ op: 'resize', id: s.id, cols, rows }), { ok: true });
      const v = await ok({ op: 'screen', id: s.id });
      assert.deepEqual([v.cols, v.rows], [c, r], `${cols}x${rows}`);
    }
  });

  test('없는 터미널 id로는 화면·보내기·키·크기·끝내기가 모두 거절된다', async () => {
    // [L2·EP·invalid]
    const id = '0000dead';
    assert.equal(await listed(id), undefined);
    for (const m of [{ op: 'screen' }, { op: 'write', text: 'x' }, { op: 'key', key: 'Enter' }, { op: 'resize', cols: 80, rows: 24 }, { op: 'kill' }]) {
      const r = await rq({ ...m, id });
      assert.equal(r.ok, false, m.op);
      assert.match(r.error, koRe('err.ptyGone'), m.op);
    }
  });

  // ---------- 끝내기 ----------
  test('끝내면 목록에서 빠지고, 다시 끝내려 하면 없는 터미널이라고 한다', async () => {
    // [ST] 열림 → 끝남 → (끝남에서 다시 끝내기 = 금지 전이)
    const s = await sh('read _');
    assert.ok(await listed(s.id));
    assert.deepEqual(await ok({ op: 'kill', id: s.id }), { ok: true });
    assert.ok(await gone(s.id));
    const r = await kill(s.id);
    assert.equal(r.ok, false);
    assert.match(r.error, koRe('err.ptyGone'));
  });

  test('터미널 닫힘(SIGHUP)을 무시하는 프로그램은 3초 뒤 SIGTERM으로 끝낸다', async () => {
    // [ST] SIGHUP → (안 끝남) → SIGTERM. 시간에 기대는 시험: 1초 뒤 아직 살아 있고, 6초(SIGKILL 단계) 전에 사라진다
    const s = await sh('trap "" HUP; echo ready; read x; read y');
    assert.ok(await seen(s.id, /ready/));
    const at = Date.now();
    await ok({ op: 'kill', id: s.id });
    await sleep(1000);
    assert.ok(await listed(s.id), 'SIGHUP만으로는 끝나지 않는다');
    assert.ok(await gone(s.id, 4500), 'SIGTERM으로 끝난다');
    const took = Date.now() - at;
    assert.ok(took >= 2500 && took < 5800, `${took}ms`);
  });

  // ---------- 통로 ----------
  test('한 연결로 두 줄을 보내면 답도 두 줄이 차례로 온다', async () => {
    // [L1·EP] ARCHITECTURE: 한 줄에 JSON 하나
    const c = open(D.sock);
    c.send('{"op":"ping"}\n{"op":"list"}\n');
    assert.ok(await until(() => c.buf.split('\n').length >= 3));
    const [a, b] = c.buf.split('\n').slice(0, 2).map(l => JSON.parse(l));
    assert.equal(a.ok, true); assert.equal(a.result.pid, D.child.pid);
    assert.equal(b.ok, true); assert.ok(Array.isArray(b.result));
  });

  test('JSON이 아닌 줄을 보내면 잘못된 요청이라고 답하고 연결을 끊는다', async () => {
    // [L2·EP·invalid]
    const c = open(D.sock);
    c.send('{깨진 요청\n');
    assert.ok(await until(() => c.closed));
    assert.deepEqual(c.head(), { ok: false, error: ko('err.badReq') });
    assert.equal((await ok({ op: 'ping' })).pid, D.child.pid, '데몬은 그대로 돈다');
  });

  test('모르는 요청은 거절하고, 같은 연결로 다음 요청은 받는다', async () => {
    // [L2·EP·invalid]
    const c = open(D.sock);
    c.send({ op: 'exec', cmd: 'touch /tmp/x' });
    assert.ok(await until(() => c.buf.includes('\n')));
    assert.deepEqual(c.head(), { ok: false, error: ko('err.unknownOp', { op: 'exec' }) });
    c.send({ op: 'ping' });
    assert.ok(await until(() => c.buf.split('\n').length >= 3));
    assert.equal(JSON.parse(c.buf.split('\n')[1]).ok, true);
  });

  test('통로(pty.sock)는 나만 읽고 쓴다', () => {
    // [L3·Neg] README: 통로는 ~/.lycao/pty.sock(나만 읽고 쓰게), ARCHITECTURE: 0600
    assert.equal(statSync(D.sock).mode & 0o777, 0o600);
    // [Assumption] 데몬이 데이터 폴더를 새로 만들 때는 0700으로 만든다
    assert.equal(statSync(D.root).mode & 0o777, 0o700);
  });

  // ---------- attach ----------
  test('attach하면 첫 줄로 세션 정보, 이어서 지금 화면이 오고, 그 뒤로 친 글이 세션에 들어가고 출력이 돌아온다', async t => {
    // [L1·EP] ARCHITECTURE: attach 연결은 그 뒤로 날것의 바이트를 잇는다
    const s = await sh('echo ready; read x; echo "got:$x"; read _'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    const c = open(D.sock);
    c.send({ op: 'attach', id: s.id });
    assert.ok(await until(() => c.buf.includes('\n')));
    assert.equal(c.head().ok, true); assert.equal(c.head().result.id, s.id);
    assert.ok(await until(() => c.buf.includes('\x1b[2J\x1b[H') && c.buf.includes('ready')), '지금 화면을 먼저 보여 준다');
    c.send('hello\r');
    assert.ok(await until(() => c.buf.includes('got:hello')));
  });

  test('없는 터미널에 attach하면 에러 한 줄을 받고 연결이 끊긴다', async () => {
    // [L2·EP·invalid]
    const c = open(D.sock);
    c.send({ op: 'attach', id: '0000dead' });
    assert.ok(await until(() => c.closed));
    assert.equal(c.head().ok, false);
    assert.match(c.head().error, koRe('err.ptyGone'));
  });

  test('두 곳에서 붙으면 둘 다 출력을 받고, 한쪽이 떨어져도 세션은 계속 돈다', async t => {
    // [L3·Neg] README: Ctrl+]로 떼어 내도 AI는 계속 돈다  [Inv] 붙은 화면 수와 세션 수명은 무관하다
    const s = await sh('echo ready; while read x; do echo "got:$x"; done'); t.after(() => kill(s.id));
    assert.ok(await seen(s.id, /ready/));
    const a = open(D.sock), b = open(D.sock);
    a.send({ op: 'attach', id: s.id }); b.send({ op: 'attach', id: s.id });
    assert.ok(await until(() => a.buf.includes('ready') && b.buf.includes('ready')));
    await ok({ op: 'write', id: s.id, text: 'one' });
    assert.ok(await until(() => a.buf.includes('got:one') && b.buf.includes('got:one')));
    a.s.destroy();
    assert.ok(await until(() => a.closed));
    await ok({ op: 'write', id: s.id, text: 'two' });
    assert.ok(await until(() => b.buf.includes('got:two')));
    assert.ok(await listed(s.id), '세션이 살아 있다');
    assert.ok(!a.buf.includes('got:two'));
  });

  test('붙어 있는 동안 세션이 끝나면 종료 코드를 알리고 연결을 닫는다', async () => {
    // [ST] 붙음 → 세션 끝 → 닫힘
    const s = await sh('echo ready; read x; exit 7');
    const c = open(D.sock);
    c.send({ op: 'attach', id: s.id });
    assert.ok(await until(() => c.buf.includes('ready')));
    c.send('\r');
    assert.ok(await until(() => c.closed));
    assert.ok(c.buf.includes(ko('pty.ended', { code: 7 }).trim()), c.buf);
    assert.ok(await gone(s.id));
  });

  test('attach할 때 크기를 주면 세션이 그 크기가 된다', async t => {
    // [L1·EP] 붙은 터미널 크기에 맞춘다 (한 번 흔든 뒤 준 크기로)
    const s = await sh('read _'); t.after(() => kill(s.id));
    const c = open(D.sock);
    c.send({ op: 'attach', id: s.id, cols: 100, rows: 30 });
    assert.ok(await until(async () => { const v = await ok({ op: 'screen', id: s.id }); return v.cols === 100 && v.rows === 30; }));
  });
});

describe('lycao 터미널 데몬의 수명', { concurrency: true, skip: noPty && 'node-pty를 읽지 못했다' }, () => {
  test('죽은 데몬이 남긴 소켓 파일이 있어도 새 데몬이 뜬다', async () => {
    // [L2·EP] [Seq] 데몬 강제 종료(소켓 파일이 남는다) → 다시 띄우기
    const root = join(tmp, 'stale');
    const first = await startDaemon(root);
    first.child.kill('SIGKILL'); await exited(first.child);
    assert.equal(existsSync(first.sock), true, '강제로 죽으면 소켓 파일이 남는다');
    await assert.rejects(ask(first.sock, { op: 'ping' }), '남은 소켓은 답하지 않는다');
    const second = await startDaemon(root);
    assert.notEqual(second.child.pid, first.child.pid);
    assert.equal((await ask(second.sock, { op: 'ping' })).result.pid, second.child.pid);
    assert.equal(statSync(second.sock).mode & 0o777, 0o600);
  });

  test('데몬은 SIGHUP에도 계속 돌고, SIGTERM을 받으면 소켓을 지우고 끝난다', async () => {
    // [ST] 도는 중 → (SIGHUP) 도는 중 → (SIGTERM) 끝. 띄운 터미널이 닫혀도 세션을 들고 있어야 한다
    const d = await startDaemon(join(tmp, 'signals'));
    d.child.kill('SIGHUP');
    assert.equal(await until(() => d.child.exitCode !== null || d.child.signalCode !== null, 400), null, 'SIGHUP으로 끝나지 않는다');
    assert.equal((await ask(d.sock, { op: 'ping' })).result.pid, d.child.pid);
    d.child.kill('SIGTERM'); await exited(d.child);
    assert.equal(d.child.exitCode, 0);
    // [Assumption] 끝날 때 소켓 파일을 지운다
    assert.equal(existsSync(d.sock), false);
  });
});
