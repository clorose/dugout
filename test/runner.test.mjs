// 토론 프로세스 띄우기: 방에 말을 보내면 토론 프로세스가 없을 때만 띄운다 (가짜 CLI)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-runner-')), bin = join(tmp, 'bin'), root = join(tmp, 'root'), work = join(tmp, 'work');
for (const d of [bin, root, work]) mkdirSync(d, { recursive: true });
// 토론자는 의견만 내고, 의장은 매번 끝내자고 한다 (모두 말한 뒤에야 받아들여진다)
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), p = fs.readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop();
const reply = p.includes('${ko('dbt.chairAsk').split('{')[0]}') ? '\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ end: true, conclusion: '가짜 결론' }) + '\\n\\u0060\\u0060\\u0060' : name + '의 의견';
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's-' + name, usage: {} }));
else for (const o of [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
`;
for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
// 띄운 토론 프로세스는 이 프로세스의 환경을 물려받는다. 가짜 CLI와 임시 데이터 폴더만 보게 한다
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, PATH: `${bin}:${process.env.PATH}` });
const R = await import('../lib/room.mjs');
const { ensureRunner } = await import('../lib/runner.mjs');
const { sendToRoom } = await import('../lib/engine.mjs');

let seq = 0;
const room = () => { const dir = join(root, `room-${++seq}`); R.createRoom(dir, { cwd: work, chair: 'claude' }); return dir; };
const made = [];
// 토론이 끝나고 프로세스가 물러날 때까지 기다린다
async function settled(dir, ends = 1) {
  for (let i = 0; i < 400; i++) {
    if (!R.lockHolder(dir) && !R.hasInbox(dir) && R.loadHistory(dir).filter(e => e.kind === 'end').length >= ends) return R.loadHistory(dir);
    await sleep(50);
  }
  throw new Error(`토론이 끝나지 않았다: ${JSON.stringify(R.loadHistory(dir).map(e => e.kind))}`);
}
// 내가 띄운 토론 프로세스가 다 물러난 뒤에 임시 폴더를 지운다
test.after(async () => {
  for (const dir of made) for (let i = 0; i < 100 && R.lockHolder(dir); i++) await sleep(50);
  rmSync(tmp, { recursive: true, force: true });
});

test('방에 말을 보내면 토론 프로세스가 떠서 결론까지 돌리고 물러난다', { timeout: 30000 }, async () => {
  // [L1·EP] README "메시지가 오면 서버가 `lycao --room`을 띄워 토론을 돌린다", "대기 중인 방은 파일뿐이라 자원을 쓰지 않는다"
  const dir = room(); made.push(dir);
  sendToRoom(dir, '랭킹 기준을 정하자');
  const h = await settled(dir);
  assert.deepEqual([h[0].kind, h[0].text], ['user', '랭킹 기준을 정하자']);
  assert.deepEqual(h.filter(e => e.kind === 'ai').map(e => [e.id, e.text]), [['claude', 'claude의 의견'], ['codex', 'codex의 의견']]);
  assert.deepEqual([h.at(-1).kind, h.at(-1).status, h.at(-1).proposal.text], ['end', 'consensus', '가짜 결론']);
  // 부작용: 보낸 말은 대기열에서 빠지고, 방은 대기 상태로 돌아가고, 오류 출력 파일이 방에 생긴다
  assert.deepEqual(readdirSync(join(dir, 'inbox')), []);
  const st = R.loadState(dir);
  assert.deepEqual([st.status, st.pid], ['idle', null]);
  assert.equal(R.lockHolder(dir), null);
  assert.ok(existsSync(join(dir, 'stderr.log')));
});

test('이미 토론 프로세스가 도는 방에는 또 띄우지 않는다', { timeout: 30000 }, async t => {
  // [L3·Neg] README "한 방에서 토론을 돌리는 프로세스는 하나다(room.lock)". 보낸 말은 대기열에 남아 도는 프로세스가 다음 턴에 읽는다
  const dir = room();
  const running = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); // 도는 토론 프로세스 대신 세운 내 자식
  await once(running, 'spawn');
  t.after(async () => { running.kill('SIGKILL'); await once(running, 'exit'); });
  writeFileSync(join(dir, 'room.lock'), String(running.pid));
  sendToRoom(dir, '끼어드는 말');
  ensureRunner(dir);
  await sleep(500); // 띄웠다면 그사이 가짜 CLI가 답하고 기록이 생긴다
  assert.ok(!existsSync(join(dir, 'stderr.log')), '프로세스를 띄우지 않았다');
  assert.deepEqual(R.loadHistory(dir), []);
  assert.deepEqual(R.listInbox(dir).map(x => x.text), ['끼어드는 말']);
  assert.equal(R.lockHolder(dir), running.pid);
});

test('연달아 두 번 보내도 말마다 한 번씩만 기록되고 프로세스는 남지 않는다', { timeout: 30000 }, async () => {
  // [Inv] 프로세스를 두 번 띄우려 해도 잠금을 쥔 하나만 돈다. 말이 두 번 전달되거나 빠지면 안 된다
  const dir = room(); made.push(dir);
  sendToRoom(dir, '첫 번째 말');
  sendToRoom(dir, '두 번째 말');
  const h = await settled(dir);
  assert.deepEqual(h.filter(e => e.kind === 'user').map(e => e.text).sort(), ['두 번째 말', '첫 번째 말']);
  assert.ok(h.filter(e => e.kind === 'end').every(e => e.status === 'consensus'));
  assert.equal(h.at(-1).kind, 'end');
  assert.deepEqual(readdirSync(join(dir, 'inbox')), []);
  assert.equal(R.lockHolder(dir), null);
});
