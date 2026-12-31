// 다른 기기의 Claude Code 세션을 SSH로 읽어 오기(lib/remote.mjs의 remoteSessions): 접속부터 저장까지.   node --test
//   진짜 ssh 대신 PATH 앞에 둔 가짜 ssh가 불린 인자를 적고, 받은 스크립트를 이 기기의 sh로 가짜 홈에서 돌린다 (어디에도 접속하지 않는다)
//   기기 이름은 풀리지 않는 .invalid로 적는다. 혹시 진짜 ssh가 불려도 접속되지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-rssh-')));
const ROOT = join(tmp, 'root'), bin = join(tmp, 'bin'), FAR = join(tmp, 'far-home');
for (const d of [ROOT, bin, join(FAR, '.claude', 'sessions'), join(FAR, '.claude', 'projects', '-work-app')]) mkdirSync(d, { recursive: true });
process.env.LYCAO_ROOT = ROOT; process.env.DUGOUT_ROOT = ROOT;
const LOG = join(tmp, 'ssh.log'), FAIL = join(tmp, 'ssh-fail'), SLOW = join(tmp, 'ssh-slow');
writeFileSync(join(bin, 'ssh'), `#!/bin/sh
echo "$@" >> "${LOG}"
if [ -f "${FAIL}" ]; then cat > /dev/null; echo "ssh: connect to host: Connection refused" >&2; exit 255; fi
[ -f "${SLOW}" ] && sleep 0.4
case "$*" in *off.invalid*) sleep 1.5 ;; esac
case "$*" in *nolog.invalid*) HOME="${FAR}-nolog" ;; *) HOME="${FAR}" ;; esac
export HOME; exec sh -s
`, { mode: 0o755 });
// 이 기기에서 실제로 켜 둔 AI가 섞이지 않게 프로세스 표도 가짜로 준다. 파일이 없으면 아무것도 없다
const PS = join(tmp, 'ps-list'); writeFileSync(join(bin, 'ps'), `#!/bin/sh\ncase "$*" in *etime*) echo "   10:00" ;; *) [ -f "${PS}" ] && cat "${PS}" ;; esac; exit 0\n`, { mode: 0o755 });
for (const f of ['ssh', 'ps']) spawnSync(join(bin, f), ['-o', 'etime='], { input: '' }); rmSync(LOG, { force: true }); // 맥은 처음 보는 실행 파일을 검사하느라 첫 실행이 느리다
process.env.PATH = `${bin}:${process.env.PATH}`;
const { remoteSessions } = await import('../lib/remote.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
test.beforeEach(() => { rmSync(FAIL, { force: true }); rmSync(SLOW, { force: true }); });

// 그 기기의 홈: 살아 있는 대화형 세션 하나, 살아 있는 헤드리스 호출 하나, 끝난 프로세스의 남은 파일 하나, 읽으면 안 되는 키 파일 하나
const line = o => JSON.stringify(o);
const dead = spawnSync(process.execPath, ['-e', '']).pid;
const S = join(FAR, '.claude', 'sessions');
writeFileSync(join(S, `${process.pid}.json`), line({ pid: process.pid, sessionId: 'sess-live', cwd: '/work/app', kind: 'interactive', name: '마크서버', status: 'idle', statusUpdatedAt: 5 }));
writeFileSync(join(S, `${process.ppid}.json`), line({ pid: process.ppid, sessionId: 'sess-headless', cwd: '/work/app', kind: 'print', status: 'idle' }));
writeFileSync(join(S, `${dead}.json`), line({ pid: dead, sessionId: 'sess-dead', cwd: '/work/app', kind: 'interactive', status: 'idle' }));
writeFileSync(join(S, `${process.pid}.key`), 'KEY-SECRET-VALUE');
// 대화 기록은 500KB쯤. 맨 앞에 표식을 두고 맨 끝에 마지막 지시와 답을 둔다
const filler = line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '중간 답 ' + 'x'.repeat(960) }] }, timestamp: '2026-12-15T00:30:00Z' });
const record = [
  line({ type: 'user', message: { role: 'user', content: 'OLDEST-MARKER 맨 처음 지시' }, timestamp: '2026-12-15T00:00:00Z' }),
  ...Array(500).fill(filler),
  line({ type: 'user', message: { role: 'user', content: '서버 켜 줘' }, timestamp: '2026-12-15T01:00:00Z' }),
  line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '켰어. 포트는 25565야.' }] }, timestamp: '2026-12-15T01:00:05Z' }),
].join('\n') + '\n';
writeFileSync(join(FAR, '.claude', 'projects', '-work-app', 'sess-live.jsonl'), record);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };
const calls = host => existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(l => l.split(' ').includes(host)) : [];
const hostsFile = v => writeFileSync(join(ROOT, 'hosts.json'), JSON.stringify(v));
const OS = process.platform === 'darwin' ? 'mac' : '(linux|wsl)';

test('hosts.json이 없으면 ssh를 한 번도 부르지 않는다', async () => {
  // [L3·Neg] README: 파일이 없으면 아무 데도 접속하지 않는다
  rmSync(join(ROOT, 'hosts.json'), { force: true });
  assert.deepEqual(await remoteSessions(), []);
  assert.equal(existsSync(LOG), false);
  assert.equal(existsSync(join(ROOT, 'remote')), false);
});

test('hosts.json에 적은 기기에 비밀번호를 묻지 않는 SSH로 한 번 접속해, 살아 있는 대화형 세션만 보기 전용으로 가져온다', async () => {
  // [L1·EP] README: hosts.json에 SSH 접속 이름을 적는다(비밀번호 없이 키로 접속되는 곳만). 지금은 보기만 된다
  hostsFile([{ ssh: 'box.invalid', name: 'box' }]);
  const list = await remoteSessions();
  assert.equal(list.length, 1, '끝난 프로세스의 파일과 헤드리스 호출은 뺀다');
  const s = list[0];
  assert.deepEqual([s.id, s.source, s.title, s.cwd, s.projectName, s.status, s.canReply], ['r:box.invalid:sess-live', 'remote', '마크서버', '/work/app', 'app', 'idle', false]);
  assert.match(s.host, new RegExp(`^box-${OS}$`), 'ARCHITECTURE: 이름표는 <name>-<os>');
  assert.deepEqual([s.reply.label, s.reply.text], ['Claude', '켰어. 포트는 25565야.']);
  // 접속 인자
  assert.equal(calls('box.invalid').length, 1);
  const args = calls('box.invalid')[0];
  assert.match(args, /-o BatchMode=yes/, 'ARCHITECTURE: 비밀번호 없는 SSH 키 접속(BatchMode)만 쓴다');
  assert.ok(args.endsWith(' box.invalid sh -s'), args);
  // [L3·Neg] 가져와 둔 것은 그 세션의 기록 하나뿐이고, 나만 읽는다
  const dir = join(ROOT, 'remote', 'box.invalid');
  assert.deepEqual(readdirSync(dir), ['sess-live.jsonl']);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, 'sess-live.jsonl')).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(list).includes('KEY-SECRET-VALUE') && !readFileSync(join(dir, 'sess-live.jsonl'), 'utf8').includes('KEY-SECRET-VALUE'), '키 파일은 읽지 않는다');
});

test('마지막 세션에 아직 대화 기록이 없어도 그 기기의 세션이 사라지지 않는다', async () => {
  // [Inv] 스크립트의 마지막 줄이 "기록 없음"으로 끝나면 접속 실패로 보고 모두 버렸다
  mkdirSync(join(`${FAR}-nolog`, '.claude', 'sessions'), { recursive: true });
  writeFileSync(join(`${FAR}-nolog`, '.claude', 'sessions', `${process.pid}.json`), line({ pid: process.pid, sessionId: 'sess-new', cwd: '/work/new', kind: 'interactive', status: 'idle' }));
  assert.deepEqual((await remoteSessions({ hosts: [{ ssh: 'nolog.invalid' }] })).map(s => [s.id, s.reply]), [['r:nolog.invalid:sess-new', null]]);
});

test('대화 기록은 끝부분 400KB만 가져온다', async () => {
  // [L2·BV] 500KB쯤인 기록 → 400,000바이트 이하. ARCHITECTURE: 기록 끝부분 400KB만 둔다
  assert.ok(Buffer.byteLength(record) > 480_000, '원래 기록은 400KB보다 크다');
  const [s] = await remoteSessions({ hosts: [{ ssh: 'tail.invalid', name: 'box' }] });
  const got = readFileSync(join(ROOT, 'remote', 'tail.invalid', 'sess-live.jsonl'), 'utf8');
  assert.ok(Buffer.byteLength(got) <= 400_000, `${Buffer.byteLength(got)}바이트`);
  assert.ok(Buffer.byteLength(got) > 390_000, '끝부분을 한도까지 가져온다');
  assert.ok(!got.includes('OLDEST-MARKER'), '앞부분은 오지 않는다');
  assert.ok(record.endsWith(got), '가져온 것은 원래 기록의 끝부분 그대로다');
  assert.equal(s.reply.text, '켰어. 포트는 25565야.');
});

test('같은 기기는 15초 안에 다시 물어도 접속하지 않고, 15초가 지나면 지난 목록을 주면서 한 번만 다시 접속한다', async () => {
  // [L2·BV] 14초 / 16초 (접속을 마친 시각을 밖에서 알 수 없어 딱 15초는 재지 못한다)  [Inv] 한 기기에 동시에 두 번 접속하지 않는다
  const hosts = [{ ssh: 'cache.invalid', name: 'box' }];
  assert.equal((await remoteSessions({ hosts })).length, 1);
  assert.equal(calls('cache.invalid').length, 1);
  assert.equal((await remoteSessions({ hosts, now: Date.now() + 14_000 })).length, 1);
  assert.equal(calls('cache.invalid').length, 1, '15초 안에는 다시 접속하지 않는다');
  writeFileSync(SLOW, '');
  const late = Date.now() + 16_000;
  const [a, b] = await Promise.all([remoteSessions({ hosts, now: late }), remoteSessions({ hosts, now: late })]);
  assert.deepEqual([a.length, b.length], [1, 1], '기다리지 않고 지난 목록을 준다');
  assert.ok(await until(() => calls('cache.invalid').length === 2), '뒤에서 다시 접속한다');
  assert.equal((await remoteSessions({ hosts, now: late })).length, 1);
  await sleep(700); // 느린 접속(0.4초)이 끝날 때까지
  assert.equal(calls('cache.invalid').length, 2, '접속 중에 또 접속하지 않는다');
});

test('처음부터 접속이 안 되는 기기는 빈 목록이다', async () => {
  // [L2·EP·invalid]
  writeFileSync(FAIL, '');
  assert.deepEqual(await remoteSessions({ hosts: [{ ssh: 'down.invalid' }] }), []);
  assert.equal(calls('down.invalid').length, 1);
  assert.equal(existsSync(join(ROOT, 'remote', 'down.invalid')), false, '받은 것이 없으면 폴더도 만들지 않는다');
});

test('한 번 읽어 온 뒤 접속이 끊기면 지난 목록을 계속 준다', async () => {
  // [Seq] 닿음 → 안 닿음. ARCHITECTURE: 접속이 안 되는 기기는 지난 결과를 준다
  const hosts = [{ ssh: 'flaky.invalid', name: 'box' }];
  assert.equal((await remoteSessions({ hosts })).length, 1);
  writeFileSync(FAIL, '');
  assert.equal((await remoteSessions({ hosts, now: Date.now() + 16_000 })).length, 1);
  assert.ok(await until(() => calls('flaky.invalid').length === 2), '다시 접속해 본다');
  await sleep(200); // 실패한 접속이 끝날 때까지
  assert.deepEqual((await remoteSessions({ hosts })).map(s => s.id), ['r:flaky.invalid:sess-live']);
});

test('한 기기가 안 닿아도 다른 기기의 세션은 나온다', async () => {
  // [L3·Neg] 기기별로 따로 접속한다
  const up = await remoteSessions({ hosts: [{ ssh: 'up-1.invalid', name: 'one' }] });
  assert.equal(up.length, 1);
  writeFileSync(FAIL, '');
  const list = await remoteSessions({ hosts: [{ ssh: 'never.invalid' }, { ssh: 'up-1.invalid', name: 'one' }] });
  assert.deepEqual(list.map(s => s.id), ['r:up-1.invalid:sess-live']);
});

test('hosts.json의 이름이 -로 시작하면 ssh에 넘기지 않는다', async () => {
  // [L3·Neg] ARCHITECTURE: ssh 이름은 -로 시작할 수 없다 (ssh 옵션으로 읽힌다)
  const before = existsSync(LOG) ? readFileSync(LOG, 'utf8') : '';
  hostsFile([{ ssh: '-oProxyCommand=touch-pwned' }, { ssh: '-v' }, { ssh: '-F/tmp/evil' }]);
  assert.deepEqual(await remoteSessions(), []);
  assert.equal(existsSync(LOG) ? readFileSync(LOG, 'utf8') : '', before, 'ssh를 부르지 않았다');
});

test('처음 접속이 오래 걸려도 0.7초쯤만 기다리고, 늦게 온 세션은 다음 갱신에 나온다', async () => {
  // [Reg] 꺼진 기기를 hosts.json에 적어 두면 서버가 켜진 뒤 첫 채팅 목록이 SSH 접속 시간만큼 늦었다
  const hosts = [{ ssh: 'off.invalid' }], t = Date.now();
  assert.deepEqual(await remoteSessions({ hosts }), []);
  assert.ok(Date.now() - t < 1300, `${Date.now() - t}ms`);
  let got = []; for (let i = 0; i < 40 && !got.length; i++) { await sleep(100); got = await remoteSessions({ hosts }); }
  assert.deepEqual(got.map(s => s.id), ['r:off.invalid:sess-live']);
  assert.equal(calls('off.invalid').length, 1, '기다리는 동안 또 접속하지 않는다');
});

test('다른 기기의 터미널에서 켠 Codex도 보인다: 그 폴더의 기록만 가져오고, 뒤에서 도는 것과 lycao의 기록은 뺀다', async () => {
  const d = join(FAR, '.codex/sessions/2026/12/31'), id = n => `rollout-2026-12-31T00-00-0${n}-01a2cae7-0000-7000-8000-00000000000${n}`, cwd = realpathSync(process.cwd()); mkdirSync(d, { recursive: true });
  const put = (n, meta, text) => writeFileSync(join(d, `${id(n)}.jsonl`), [{ type: 'session_meta', payload: { cwd, originator: 'codex-tui', ...meta } }, { timestamp: '2026-12-31T00:00:00Z', type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text }] } }].map(line).join('\n') + '\n');
  put(1, {}, '맞는 답'); put(2, { originator: 'lycao' }, 'lycao의 답'); put(3, { cwd: '/other' }, '다른 폴더');
  writeFileSync(PS, `${process.pid} 1 ttys001 codex\n${process.ppid} 1 ?? codex app-server\n`); hostsFile([{ ssh: 'codex.invalid', name: 'far' }]);
  const x = await until(async () => (await remoteSessions()).find(s => s.agent === 'codex')); rmSync(PS);
  assert.deepEqual([x.id, x.canReply, x.status, x.reply.text, x.cwd], [`r:codex.invalid:${id(1)}`, false, 'idle', '맞는 답', cwd]);
  assert.deepEqual(readdirSync(join(ROOT, 'remote', 'codex.invalid')).sort(), [`${id(1)}.jsonl`, 'sess-live.jsonl']); assert.equal(statSync(join(ROOT, 'remote', 'codex.invalid', `${id(1)}.jsonl`)).mode & 0o777, 0o600);
});
