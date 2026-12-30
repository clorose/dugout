// 맥 iTerm2·Terminal.app의 Claude 세션에 답장하기 (lib/macterm.mjs). 진짜 osascript·ps·터미널 앱은 부르지 않는다.   node --test
//   구현이 osascript와 ps를 이름으로 부르므로(lib/macterm.mjs:8, :39) PATH에 가짜 실행 파일 폴더 하나만 둔다.
//   가짜가 없으면 ENOENT로 실패할 뿐 진짜 /usr/bin/osascript에는 닿지 않는다. tty는 이 기기에 없는 지어낸 값(/dev/ttys99x)만 쓴다
//   실제 AppleScript가 맞는 탭에 쓰는지, 자동화 권한 창, 꺼진 앱을 켜지 않는지는 여기서 확인하지 못한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-macterm-'));
const BIN = join(tmp, 'bin'); mkdirSync(BIN);
const OLD_PATH = process.env.PATH;
process.env.PATH = BIN;
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
const LOG = join(tmp, 'calls.jsonl'), SCENARIO = join(tmp, 'scenario.json');
// 가짜 osascript: 받은 인자와 스크립트(stdin)를 기록한다. 인자가 '-'뿐이면 tty 목록을 묻는 것, 더 있으면 쓰기다
writeFileSync(join(BIN, 'osascript'), `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2), script = fs.readFileSync(0, 'utf8');
let sc = {}; try { sc = JSON.parse(fs.readFileSync(${JSON.stringify(SCENARIO)}, 'utf8')); } catch {}
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ bin: 'osascript', args: a, script }) + '\\n');
if (sc.osaFail) { process.stderr.write(sc.osaFail); process.exit(1); }
if (a.length === 1) process.stdout.write(sc.ttys || ''); else console.log(sc.write || 'ok');
`);
writeFileSync(join(BIN, 'ps'), `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
let sc = {}; try { sc = JSON.parse(fs.readFileSync(${JSON.stringify(SCENARIO)}, 'utf8')); } catch {}
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ bin: 'ps', args: a }) + '\\n');
if (sc.psFail) process.exit(1);
process.stdout.write(sc.ps || '');
`);
chmodSync(join(BIN, 'osascript'), 0o755); chmodSync(join(BIN, 'ps'), 0o755);
const { termSend, termKey, termTtys, ttysOf, termOf } = await import('../lib/macterm.mjs');
test.after(() => { process.env.PATH = OLD_PATH; rmSync(tmp, { recursive: true, force: true }); });

const calls = bin => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(c => !bin || c.bin === bin) : [];
const reset = (scenario = {}) => { rmSync(LOG, { force: true }); writeFileSync(SCENARIO, JSON.stringify(scenario)); };
// tty 목록은 구현이 2초 동안 기억한다 → 테스트마다 시계를 10초씩 뒤로 세워 앞 테스트의 기억이 남지 않게 한다
let clockAt = 1_800_000_000_000;
const clock = t => { clockAt += 10_000; t.mock.timers.enable({ apis: ['Date'], now: clockAt }); };
const ESC = '\x1b', ITERM = { tty: '/dev/ttys999', app: 'iterm' }, TERMINAL = { tty: '/dev/ttys998', app: 'terminal' };
const darwin = process.platform === 'darwin';

let fakeOk = false;
test('가짜 실행 파일 확인: PATH에는 가짜 폴더뿐이고 osascript·ps를 이름으로 부르면 가짜가 받는다', async () => {
  assert.equal(process.env.PATH, BIN);
  reset({ write: 'lycao-fake-osascript', ps: 'lycao-fake-ps\n' });
  const run = (cmd, args) => new Promise((resolve, reject) => { const p = execFile(cmd, args, (err, out) => err ? reject(err) : resolve(String(out).trim())); p.stdin.end(''); });
  assert.equal(await run('osascript', ['-', '확인']), 'lycao-fake-osascript');
  assert.equal(await run('ps', ['-o', 'pid=']), 'lycao-fake-ps');
  assert.deepEqual(calls().map(c => [c.bin, c.args]), [['osascript', ['-', '확인']], ['ps', ['-o', 'pid=']]]);
  fakeOk = true;
});
// 위 확인이 실패하면 나머지는 돌리지 않는다 (진짜 osascript에 닿을 수 있다)
const T = (name, opts, fn) => { if (!fn) { fn = opts; opts = {}; } return test(name, opts, t => fakeOk ? fn(t) : t.skip('가짜 실행 파일 확인이 실패했다')); };

// ---------- 보내기 전에 거르는 것 (osascript를 부르지 않는다) ----------
// [L2·EP·invalid] 정해 둔 키만 보낸다
T('모르는 키는 거절하고 osascript를 부르지 않는다', () => {
  reset();
  for (const key of ['C-c', 'enter', '', undefined, 'Left']) assert.throws(() => termKey(ITERM, key), koRe('err.unknownKey'), `termKey(…, ${JSON.stringify(key)})`);
  assert.deepEqual(calls(), []);
});

// [L2·EP·invalid] tty가 /dev/ttysN 꼴이 아니거나 모르는 앱이면 스크립트에 넘기지 않는다 (까닭마다 따로)
for (const [name, term] of [
  ['tty에 다른 글자가 붙었다', { tty: '/dev/ttys999; do shell script "x"', app: 'iterm' }], ['맥의 tty 꼴이 아니다', { tty: '/dev/pts/3', app: 'iterm' }],
  ['tty가 없다', { tty: undefined, app: 'iterm' }], ['모르는 터미널 앱이다', { tty: '/dev/ttys999', app: 'kitty' }],
]) {
  T(`보낼 터미널이 이상하면 osascript를 부르지 않는다: ${name}`, async () => {
    reset();
    await assert.rejects(termSend(term, '커밋해'), koRe('err.termNotFound'));
    await assert.rejects(Promise.resolve().then(() => termKey(term, 'Enter')), koRe('err.termNotFound'));
    assert.deepEqual(calls(), []);
  });
}

// [L3·Neg] README 표·ARCHITECTURE: Terminal.app은 Enter만 되고 ↑ ↓ Esc는 안 된다 (탭에 글을 넣으면 Enter가 늘 따라온다)
T('Terminal.app에는 Enter 말고 다른 키를 보내지 않는다', async () => {
  reset();
  for (const key of ['Up', 'Down', 'Escape', 'Tab']) await assert.rejects(termKey(TERMINAL, key), koRe('err.terminalAppKeys'), key);
  assert.deepEqual(calls(), []);
});

// ---------- iTerm2 ----------
// [L1·EP] ARCHITECTURE: bracketed paste로 감싸 넣고 Enter를 따로 보낸다 (여러 줄이어도 중간에 보내지지 않게)
T('iTerm2에는 붙여 넣기로 감싼 글을 넣고 Enter를 따로 보낸다', async () => {
  reset();
  assert.deepEqual(await termSend(ITERM, '첫 줄\n둘째 줄'), { ok: true });
  const [c, ...rest] = calls();
  assert.equal(rest.length, 0);
  assert.deepEqual(c.args, ['-', '/dev/ttys999', `${ESC}[200~첫 줄\n둘째 줄${ESC}[201~`, '0', '', '1']);
  assert.match(c.script, /tell application "iTerm2"/);
  assert.doesNotMatch(c.script, /tell application "Terminal"/);
  assert.doesNotMatch(c.script, /첫 줄/, '보낼 글은 스크립트에 끼워 넣지 않고 인자로 넘긴다');
});

// [L2·EP] 윈도우식 줄바꿈(\r\n, \r)은 \n으로 바꿔 넣는다 (\r은 터미널에서 Enter다 → 중간에 보내진다)
T('글 속의 \\r은 줄바꿈으로 바꿔서 중간에 보내지지 않게 한다', async () => {
  reset();
  await termSend(ITERM, '첫 줄\r\n둘째 줄\r셋째 줄');
  assert.equal(calls()[0].args[2], `${ESC}[200~첫 줄\n둘째 줄\n셋째 줄${ESC}[201~`);
});

// [DT] README: 선택 창에는 ↑ ↓ Enter Esc 버튼으로 답한다 → iTerm2에는 키마다 정해진 글자를 보낸다
T('iTerm2에는 키마다 정해진 글자를 보낸다', async () => {
  for (const [key, text, enter] of [['Enter', '', '1'], ['Escape', ESC, '0'], ['Up', `${ESC}[A`, '0'], ['Down', `${ESC}[B`, '0'], ['Tab', '\t', '0']]) {
    reset();
    assert.deepEqual(await termKey(ITERM, key), { ok: true }, key);
    assert.deepEqual(calls().map(c => c.args), [['-', '/dev/ttys999', text, enter]], key);
  }
});

// ---------- Terminal.app ----------
// [L1·EP] Terminal.app에는 글(붙여 넣기로 감싼 것) 하나만 넘긴다. Enter는 앱이 붙인다
T('Terminal.app에는 붙여 넣기로 감싼 글 하나를 넘기고, Enter만 보낼 때는 빈 글을 넘긴다', async () => {
  reset();
  assert.deepEqual(await termSend(TERMINAL, '테스트 돌려'), { ok: true });
  assert.deepEqual(await termKey(TERMINAL, 'Enter'), { ok: true });
  const c = calls();
  assert.deepEqual(c.map(x => x.args), [['-', '/dev/ttys998', `${ESC}[200~테스트 돌려${ESC}[201~`], ['-', '/dev/ttys998', '']]);
  assert.ok(c.every(x => /tell application "Terminal"/.test(x.script) && !/iTerm2/.test(x.script)));
});

// ---------- 보내지 못했을 때 ----------
// [L2·EP·invalid] 까닭마다 따로: 그 tty의 창이 없음, 자동화 권한 없음, 그 밖의 실패
T('그 tty의 창이 없으면 닫혔을 수 있다고 알린다', async () => {
  reset({ write: 'none' });
  await assert.rejects(termSend(ITERM, '커밋해'), koRe('err.termWindowGone', { app: 'iTerm2' }));
  await assert.rejects(termSend(TERMINAL, '커밋해'), koRe('err.termWindowGone', { app: 'Terminal' }));
});
T('자동화 권한이 없어서 실패하면 어디서 허용하는지 알린다', async () => {
  reset({ osaFail: 'execution error: Not authorized to send Apple events to iTerm2. (-1743)\n' });
  await assert.rejects(termSend(ITERM, '커밋해'), e => koRe('err.termNoPermission', { app: 'iTerm2' }).test(e.message) && koRe('err.termNoPermission').test(e.message));
});
T('다른 까닭으로 실패하면 보내지 못했다고 알린다', async () => {
  reset({ osaFail: 'execution error: iTerm2 got an error: Connection is invalid. (-609)\n' });
  await assert.rejects(termSend(ITERM, '커밋해'), { message: ko('err.termSendFailed', { app: 'iTerm2' }) });
  await assert.rejects(termKey(TERMINAL, 'Enter'), { message: ko('err.termSendFailed', { app: 'Terminal' }) });
});
// [L3·Neg] [Assumption] 문서에는 없는 기대값이다. 실패한 까닭은 osascript가 알려 준 것으로 가려야 한다. 보내려던 글에 "허용" 같은 낱말이 들어 있다고 권한 문제로 알리면 안 된다
T('보내려던 글에 "허용"이 들어 있어도 다른 까닭의 실패를 권한 문제로 알리지 않는다', async () => {
  reset({ osaFail: 'execution error: iTerm2 got an error: Connection is invalid. (-609)\n' });
  await assert.rejects(termSend(ITERM, '외부 접속을 허용해줘'), koRe('err.termSendFailed', { app: 'iTerm2' }));
});

// ---------- ttysOf · termTtys · termOf ----------
// [L1·EP][L3·Neg] 프로세스의 터미널(tty)을 ps로 읽는다. 물을 pid가 없으면 ps를 띄우지 않는다
T('프로세스의 tty를 읽고, 터미널이 없는 프로세스는 뺀다', async () => {
  reset({ ps: '  4101 ttys999\n  4102 ??\n  4103 ttys997\n' });
  assert.deepEqual([...await ttysOf([4101, 4102, 4103])], [[4101, '/dev/ttys999'], [4103, '/dev/ttys997']]);
  assert.deepEqual(calls('ps').map(c => c.args), [['-o', 'pid=,tty=', '-p', '4101,4102,4103']]);
});
T('물을 프로세스가 없으면 ps를 띄우지 않고, ps가 실패하면 아는 tty가 없는 것으로 본다', async () => {
  reset({ psFail: true });
  assert.deepEqual([...await ttysOf([])], []);
  assert.deepEqual(calls(), []);
  assert.deepEqual([...await ttysOf([4101])], []);
});

// [L1·EP] ARCHITECTURE: 앱이 켜져 있을 때만 묻는다 (tell application은 꺼진 앱을 켜 버린다)
T('열린 iTerm2 세션과 Terminal.app 탭의 tty를 앱별로 읽고, 켜져 있는 앱에만 묻는다', { skip: !darwin && 'macOS에서만 터미널 앱에 묻는다' }, async t => {
  clock(t); reset({ ttys: 'iterm:/dev/ttys997, /dev/ttys996,missing value\nterminal:/dev/ttys998, not a tty\n잡음 줄\n' });
  assert.deepEqual([...await termTtys()], [['/dev/ttys997', 'iterm'], ['/dev/ttys996', 'iterm'], ['/dev/ttys998', 'terminal']]);
  const [c] = calls('osascript');
  assert.deepEqual(c.args, ['-']);
  assert.match(c.script, /if application "iTerm2" is running then\s+tell application "iTerm2"/);
  assert.match(c.script, /if application "Terminal" is running then\s+tell application "Terminal"/);
});

// [L2·BV][Assumption] 화면이 자주 물어서 2초 동안은 지난 결과를 준다 (구현의 값)
T('tty 목록은 2초 동안 다시 묻지 않는다', { skip: !darwin && 'macOS에서만 터미널 앱에 묻는다' }, async t => {
  clock(t); reset({ ttys: 'iterm:/dev/ttys997\n' });
  await termTtys(); t.mock.timers.tick(1_999); await termTtys();
  assert.equal(calls('osascript').length, 1);
  writeFileSync(SCENARIO, JSON.stringify({ ttys: 'terminal:/dev/ttys998\n' }));
  t.mock.timers.tick(1);
  assert.deepEqual([...await termTtys()], [['/dev/ttys998', 'terminal']]);
  assert.equal(calls('osascript').length, 2);
});

// [L2·EP·invalid] 묻다가 실패하면(권한 없음 등) 열린 터미널이 없는 것으로 본다. 던지지 않는다
T('터미널 앱에 묻다가 실패하면 열린 터미널이 없는 것으로 본다', { skip: !darwin && 'macOS에서만 터미널 앱에 묻는다' }, async t => {
  clock(t); reset({ osaFail: 'execution error: Not authorized (-1743)\n' });
  assert.deepEqual([...await termTtys()], []);
});

// [L1·EP][L3·Neg] README: iTerm2·Terminal.app에서 켠 Claude에만 답장된다. 다른 터미널 앱이나 터미널 없이 도는 것은 아니다
T('프로세스가 iTerm2·Terminal.app 탭 안에 있으면 그 tty와 앱을 주고, 아니면 없다', { skip: !darwin && 'macOS에서만 터미널 앱에 묻는다' }, async t => {
  clock(t); reset({ ps: ' 4101 ttys997\n 4102 ttys998\n 4103 ttys995\n 4104 ??\n', ttys: 'iterm:/dev/ttys997\nterminal:/dev/ttys998\n' });
  assert.deepEqual(await termOf(4101), { tty: '/dev/ttys997', app: 'iterm' });
  assert.deepEqual(await termOf(4102), { tty: '/dev/ttys998', app: 'terminal' });
  assert.equal(await termOf(4103), null, '다른 터미널 앱의 tty');
  assert.equal(await termOf(4104), null, '터미널이 없는 프로세스');
});
T('터미널이 없는 프로세스는 터미널 앱에 묻지도 않는다', { skip: !darwin && 'macOS에서만 터미널 앱에 묻는다' }, async t => {
  clock(t); reset({ ps: ' 4104 ??\n', ttys: 'iterm:/dev/ttys997\n' });
  assert.equal(await termOf(4104), null);
  assert.deepEqual(calls('osascript'), []);
});
