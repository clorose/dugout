// 다른 기기의 세션: SSH 출력 읽기, 이름표, 기록 끝부분으로 마지막 말 찾기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-remote-'));
process.env.DUGOUT_ROOT = tmp;
const { parse, hostSessions, loadHosts, remoteSessions } = await import('../lib/remote.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const line = o => JSON.stringify(o);
const tail = [line({ type: 'user', message: { role: 'user', content: '서버 켜 줘' }, timestamp: '2026-12-15T01:00:00Z' }), line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '켰어. 포트는 25565야.' }] }, timestamp: '2026-12-15T01:00:05Z' })].join('\n') + '\n';
const info = (o = {}) => line({ pid: 11, sessionId: 'abc-1', cwd: '/home/u/minecraft', kind: 'interactive', name: '마크서버', status: 'idle', statusUpdatedAt: 5, ...o });
const out = ['@@host DESKTOP-X wsl', '@@session', info(), '@@tail abc-1', Buffer.from(tail).toString('base64'), '@@session', info({ sessionId: 'p-2', kind: 'print' }), '@@session', '{깨진'].join('\n');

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
  assert.deepEqual(loadHosts(), []); assert.deepEqual(await remoteSessions(), []);
  writeFileSync(join(tmp, 'hosts.json'), JSON.stringify([{ ssh: 'win' }, { ssh: '-oProxyCommand=x' }, { ssh: 'a b' }, { ssh: '-v' }]));
  assert.deepEqual(loadHosts().map(h => h.ssh), ['win'], 'ssh 옵션처럼 보이는 이름은 쓰지 않는다');
});
