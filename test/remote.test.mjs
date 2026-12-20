// 다른 기기의 세션: SSH 출력 읽기, 이름표, 기록 끝부분으로 마지막 말 찾기.   node --test
//   SSH 접속은 넘겨준 가짜 함수(run)로 대신한다. 혹시 ssh가 불려도 진짜가 아니게 PATH 앞에 가짜 ssh(불린 것을 적고 실패)를 둔다
//   가짜 ssh로 접속부터 끝까지 도는 것은 test/remote-ssh.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync, existsSync, readdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-remote-'));
// DUGGLE_ROOT가 먼저 읽힌다 (lib/room.mjs). 둘 다 넣어야 진짜 hosts.json을 읽지 않는다
process.env.DUGGLE_ROOT = tmp;
process.env.DUGOUT_ROOT = tmp;
const bin = mkdtempSync(join(tmpdir(), 'dugout-remote-bin-')), SSH_LOG = join(bin, 'ssh.log');
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\necho "$@" >> "${SSH_LOG}"\nexit 255\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const { parse, hostSessions, loadHosts, remoteSessions } = await import('../lib/remote.mjs');
test.after(() => { rmSync(tmp, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); });

const line = o => JSON.stringify(o);
const tail = [line({ type: 'user', message: { role: 'user', content: '서버 켜 줘' }, timestamp: '2026-12-15T01:00:00Z' }), line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '켰어. 포트는 25565야.' }] }, timestamp: '2026-12-15T01:00:05Z' })].join('\n') + '\n';
const info = (o = {}) => line({ pid: 11, sessionId: 'abc-1', cwd: '/home/u/minecraft', kind: 'interactive', name: '마크서버', status: 'idle', statusUpdatedAt: 5, ...o });
const out = ['@@host DESKTOP-X wsl', '@@session', info(), '@@tail abc-1', Buffer.from(tail).toString('base64'), '@@session', info({ sessionId: 'p-2', kind: 'print' }), '@@session', '{깨진'].join('\n');
const b64 = s => Buffer.from(s).toString('base64');
const mode = p => statSync(p).mode & 0o777;
const hostsFile = v => writeFileSync(join(tmp, 'hosts.json'), typeof v === 'string' ? v : JSON.stringify(v));

test('SSH 출력을 읽는다', () => {
  const r = parse(out);
  assert.deepEqual([r.hostname, r.os, r.sessions.length, Object.keys(r.tails)], ['DESKTOP-X', 'wsl', 2, ['abc-1']]);
});

test('이름표는 "이름-OS", 대화형만, 보기만', async () => {
  const [s, ...rest] = await hostSessions({ ssh: 'win' }, { run: async () => out });
  assert.equal(rest.length, 0, '헤드리스 호출은 뺀다');
  assert.deepEqual([s.id, s.host, s.title, s.projectName, s.status, s.canReply], ['r:win:abc-1', 'DESKTOP-X-wsl', '마크서버', 'minecraft', 'idle', false]);
  assert.equal(s.reply.text, '켰어. 포트는 25565야.');
  assert.equal(statSync(join(tmp, 'remote', 'win', 'abc-1.jsonl')).mode & 0o777, 0o600);
  assert.equal((await hostSessions({ ssh: 'win', name: 'win' }, { run: async () => out }))[0].host, 'win-wsl', '이름을 정하면 그것을 쓴다');
});

test('설정이 없으면 아무 데도 접속하지 않는다', async () => {
  // [L3·Neg] README: 파일이 없으면 아무 데도 접속하지 않는다
  rmSync(join(tmp, 'hosts.json'), { force: true });
  assert.deepEqual(loadHosts(), []); assert.deepEqual(await remoteSessions(), []);
  assert.equal(existsSync(SSH_LOG), false, 'ssh를 한 번도 부르지 않았다');
});

test('ssh 옵션처럼 보이는 이름은 쓰지 않는다', () => {
  // [L3·Neg] ARCHITECTURE: ssh 이름은 -로 시작할 수 없다
  hostsFile([{ ssh: 'win' }, { ssh: '-oProxyCommand=x' }, { ssh: 'a b' }, { ssh: '-v' }]);
  assert.deepEqual(loadHosts().map(h => h.ssh), ['win'], 'ssh 옵션처럼 보이는 이름은 쓰지 않는다');
});

test('셸이 달리 읽을 글자나 경로가 든 이름은 쓰지 않고, user@host와 점 든 이름은 쓴다', () => {
  // [L3·Neg] [L1·EP] 이름은 ssh 인자와 저장 폴더 이름으로 그대로 쓰인다
  hostsFile([{ ssh: 'gohan@build.local' }, { ssh: 'a;b' }, { ssh: '$(id)' }, { ssh: 'a/b' }, { ssh: '../up' }, { ssh: 'x`y`' }, { ssh: '' }, { ssh: 'mini-2' }]);
  assert.deepEqual(loadHosts().map(h => h.ssh), ['gohan@build.local', 'mini-2']);
});

for (const [name, body] of [['깨진 JSON', '[{ "ssh": "win" '], ['배열이 아닌 값', '{ "ssh": "win" }'], ['ssh가 글이 아닌 줄뿐', '[{ "ssh": 5 }, { "name": "win" }, null, "win"]']]) test(`hosts.json이 ${name}이면 접속할 기기가 없는 것으로 본다`, async () => {
  // [L2·EP·invalid]
  hostsFile(body);
  assert.deepEqual(loadHosts(), []);
  assert.deepEqual(await remoteSessions(), []);
  assert.equal(existsSync(SSH_LOG), false, 'ssh를 부르지 않았다');
});

test('빈 SSH 출력은 세션 없음으로 읽는다', () => {
  // [L2·BV] 빈 출력
  assert.deepEqual(parse(''), { hostname: null, os: null, sessions: [], tails: {} });
});

test('기록 끝부분의 세션 ID에 경로 글자가 들어 있으면 그 기록은 버린다', () => {
  // [L3·Neg] 그 기기가 보낸 ID가 이 기기의 파일 이름이 된다
  const r = parse(['@@host box linux', '@@session', info(), '@@tail ../../evil', b64('밖에 쓰면 안 되는 글'), '@@tail abc-1', b64(tail)].join('\n'));
  assert.deepEqual(Object.keys(r.tails), ['abc-1']);
  assert.equal(r.tails['abc-1'], tail);
});

test('일하는 중인 세션은 working이고, 마지막 답 대신 내가 한 지시를 보여 준다', async () => {
  // [DT] 상태 busy/idle × 보여 줄 말 (idle은 위의 "이름표는…" 시험)
  const [s] = await hostSessions({ ssh: 'busy-box' }, { run: async () => ['@@host box linux', '@@session', info({ status: 'busy' }), '@@tail abc-1', b64(tail)].join('\n') });
  assert.deepEqual([s.status, s.state, s.reply.label, s.reply.text, s.canReply], ['working', 'busy', '지시', '서버 켜 줘', false]);
});

test('기록이 안 온 세션은 목록에는 나오되 마지막 말이 없고 파일도 만들지 않는다', async () => {
  // [L2·EP] @@tail 없음
  const [s] = await hostSessions({ ssh: 'no-tail' }, { run: async () => ['@@host box linux', '@@session', info()].join('\n') });
  assert.deepEqual([s.id, s.reply, s.canReply], ['r:no-tail:abc-1', null, false]);
  assert.deepEqual(readdirSync(join(tmp, 'remote', 'no-tail')), []);
});

test('이름표 앞쪽은 정한 이름, 없으면 그 기기 호스트명, 그것도 없으면 ssh 이름이다', async () => {
  // [Prio] name > hostname > ssh. ARCHITECTURE: 이름표는 <name 또는 호스트명>-<os>
  const withHost = async () => ['@@host DESKTOP-X wsl', '@@session', info()].join('\n'), noHost = async () => ['@@session', info()].join('\n');
  assert.equal((await hostSessions({ ssh: 'prio-1', name: 'win' }, { run: withHost }))[0].host, 'win-wsl');
  assert.equal((await hostSessions({ ssh: 'prio-2' }, { run: withHost }))[0].host, 'DESKTOP-X-wsl');
  // [Assumption] 호스트 줄이 안 오면 ssh 이름과 linux를 쓴다
  assert.equal((await hostSessions({ ssh: 'prio-3' }, { run: noHost }))[0].host, 'prio-3-linux');
  assert.equal((await hostSessions({ ssh: 'prio-4', name: 'win' }, { run: noHost }))[0].where, 'win-linux');
});

test('작업 폴더가 없거나 세션 ID에 경로 글자가 든 세션은 목록에도 파일에도 남기지 않는다', async () => {
  // [L3·Neg] 그 기기가 보낸 세션 ID로 이 기기에 파일을 쓴다. 폴더 밖으로 나가면 안 된다
  const evil = info({ sessionId: '../../evil' });
  const r = await hostSessions({ ssh: 'strict' }, { run: async () => ['@@host box linux', '@@session', info({ cwd: undefined }), '@@session', evil, '@@session', info({ sessionId: 'a/b' }), '@@session', info({ sessionId: undefined })].join('\n') });
  assert.deepEqual(r, []);
  assert.deepEqual(readdirSync(join(tmp, 'remote', 'strict')), []);
  assert.equal(existsSync(join(tmp, 'evil.jsonl')), false);
  assert.equal(existsSync(join(tmp, '..', 'evil.jsonl')), false);
});

test('가져온 기록을 두는 폴더는 0700이다. 이미 느슨한 권한으로 있어도 다시 조인다', async () => {
  // [L3·Neg] ARCHITECTURE: <ROOT>/remote/<ssh>/(0700, 파일 0600)
  await hostSessions({ ssh: 'fresh-dir' }, { run: async () => out });
  assert.equal(mode(join(tmp, 'remote', 'fresh-dir')), 0o700);
  assert.equal(mode(join(tmp, 'remote', 'fresh-dir', 'abc-1.jsonl')), 0o600);
  mkdirSync(join(tmp, 'remote', 'loose-dir'), { recursive: true }); chmodSync(join(tmp, 'remote', 'loose-dir'), 0o755);
  await hostSessions({ ssh: 'loose-dir' }, { run: async () => out });
  assert.equal(mode(join(tmp, 'remote', 'loose-dir')), 0o700);
});

test('이미 느슨한 권한으로 있던 기록 파일도 가져온 뒤에는 0600이다', { todo: '불일치: lib/remote.mjs:63의 writeFileSync mode는 새로 만들 때만 적용돼 이미 있는 파일의 권한을 0600으로 되돌리지 않는다' }, async () => {
  // [L3·Neg] ARCHITECTURE: 파일 0600
  const dir = join(tmp, 'remote', 'loose-file'), f = join(dir, 'abc-1.jsonl');
  mkdirSync(dir, { recursive: true }); writeFileSync(f, '옛 기록'); chmodSync(f, 0o644);
  await hostSessions({ ssh: 'loose-file' }, { run: async () => out });
  assert.equal(mode(f), 0o600);
});

test('다른 기기의 세션은 어떤 상태여도 답장할 수 없다고 나온다', async () => {
  // [Inv] README: 지금은 보기만 되고 답장은 안 된다
  const list = await hostSessions({ ssh: 'view-only' }, { run: async () => ['@@host box mac', ...['idle', 'busy', 'waiting', undefined].flatMap((status, i) => ['@@session', info({ sessionId: `s-${i}`, status })])].join('\n') });
  assert.equal(list.length, 4);
  for (const s of list) assert.deepEqual([s.canReply, s.source, s.host], [false, 'remote', 'box-mac'], s.id);
});
