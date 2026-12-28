// 켜 둔 Antigravity가 뒤에서 돌린 명령이 끝난 뒤 스스로 이어서 하는 말 (lib/agy-live.mjs, debate.mjs). 진짜 agy 대신 acp를 흉내 내는 가짜를 쓴다
// 흉내의 근거: agy 1.6.4가 보낸 줄. 차례의 답(session/prompt 응답)이 먼저 오고, 그 뒤의 일은 끝났다는 신호 없이 usage_update로 멎는다
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-agy-self-'))), bin = join(tmp, 'bin'), root = join(tmp, 'rooms'), gates = join(tmp, 'gates');
for (const d of [bin, root, gates]) mkdirSync(d, { recursive: true });
const REST = 300;
Object.assign(process.env, {
  HOME: tmp, XDG_CONFIG_HOME: join(tmp, 'config'), LYCAO_ROOT: root, LYCAO_LANG: 'ko', LYCAO_AGY_REST: String(REST), GATES: gates,
  DUGOUT_AGY_DIR: join(tmp, 'agy'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent',
});
const runners = [];
test.after(() => { for (const p of runners) p.kill('SIGTERM'); });
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// 말에 든 #낱말대로 움직인다. @이름 = 시험이 문을 열 때까지(gate) 기다리는 곳의 앞 이름
writeFileSync(join(bin, 'agy'), `#!/usr/bin/env node
const fs = require('fs'), out = o => console.log(JSON.stringify({ jsonrpc: '2.0', ...o })), sleep = ms => new Promise(r => setTimeout(r, ms));
if (process.argv[2] !== 'acp') process.exit(0);
const up = u => out({ method: 'session/update', params: { sessionId: 'S', update: u } });
const say = text => up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const usage = () => up({ sessionUpdate: 'usage_update', used: 1, size: 100 });
const run = (id, cmd, more, summary) => up({ sessionUpdate: 'tool_call', toolCallId: id, name: 'run_command', status: 'in_progress', kind: 'execute', title: cmd, rawInput: { CommandLine: cmd, ...more, ...(summary && { toolSummary: summary }) } });
const daemon = (id, cmd, summary) => run(id, cmd, { IsDaemon: true, WaitMsBeforeAsync: 100 }, summary);
const over = (id, status = 'completed') => up({ sessionUpdate: 'tool_call_update', toolCallId: id, status });
const end = id => out({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10, cachedReadTokens: 0 } } });
const waits = {}; let pushed = null;
const ask = (rid, id) => new Promise(r => { waits[rid] = r; out({ id: rid, method: 'session/request_permission', params: { sessionId: 'S', toolCall: { toolCallId: id, kind: 'execute', title: 'rm build', rawInput: { CommandLine: 'rm build' } }, options: [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] } }); });
async function turn(e) {
  const p = e.params.prompt[0].text, name = (p.match(/@([a-z0-9]+)/) || [])[1];
  const gate = async k => { while (!fs.existsSync(process.env.GATES + '/' + name + '-' + k)) await sleep(20); };
  if (pushed) return pushed(e);
  if (p.includes('#그냥')) { say('그냥 답'); return end(e.id); }
  if (p.includes('#여럿')) {
    run('c0', 'ls', {}, '목록'); over('c0');
    daemon('quick', 'true', '금방 끝남'); over('quick');
    daemon('d1', 'pnpm build', '빌드'); daemon('d2', 'pnpm dev'); daemon('no', 'rm build', '지우기'); await ask(900, 'no');
    say('돌려 뒀습니다'); usage(); end(e.id);
    await gate('a'); over('d1'); await gate('b'); over('d2', 'failed'); return;
  }
  usage(); daemon('c1', 'sleep 20; echo built', 'Background sleep and echo'); await sleep(30); say('started'); usage(); end(e.id);
  if (p.includes('#뒤에서')) await sleep(2500); else await gate('wake');
  over('c1'); await sleep(100);
  say('명령이 끝나서 다음 것을 합니다'); await sleep(30); usage(); await sleep(50);
  if (p.includes('#허락')) {
    run('c2', 'rm build', {}); await sleep(30); usage(); // [Assumption] 물음 앞에 도구 줄이 온다. usage_update를 끼워 끝났다고 보는 시간이 도는 채로 묻는다
    const r = await ask(901, 'c2'); if (r.outcome.optionId !== 'y') return;
    over('c2'); say('허락받고 했습니다'); return usage();
  }
  if (p.includes('#새일')) { daemon('c3', 'pnpm dev', '개발 서버'); await sleep(30); say('서버를 켰습니다'); return usage(); }
  run('c2', 'ls', {});
  if (p.includes('#말넣기')) {
    pushed = async q => { pushed = null; over('c2'); await sleep(30); say('들었다: ' + (q.params.prompt[0].text.match(/바나나도/) || ['?'])[0]); usage(); await sleep(1000); end(q.id); };
    return;
  }
  if (p.includes('#죽음')) { await gate('die'); process.exit(3); }
  if (p.includes('#긴도구')) await sleep(1200); else await sleep(30);
  over('c2'); await sleep(30); say('다 했습니다'); await sleep(30); usage();
}
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const e = JSON.parse(l);
  if (!e.method) return waits[e.id]?.(e.result);
  if (e.id == null) return;
  if (e.method === 'session/new') return out({ id: e.id, result: { sessionId: 'S', configOptions: [{ id: 'model', currentValue: 'gemini-fake' }] } });
  if (e.method !== 'session/prompt') return out({ id: e.id, result: {} });
  turn(e);
}).on('close', () => process.exit(0));
`, { mode: 0o755 });

const { openAgy } = await import('../lib/agy-live.mjs');
const { createRoom, loadState, loadHistory, postToInbox, listInbox, nowInbox, isBusy, lockHolder } = await import('../lib/room.mjs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (ok, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await sleep(20); } throw new Error(`기다리다 지침: ${what}`); };
const openGate = (name, k) => writeFileSync(join(gates, `${name}-${k}`), '');
// seen = 일어난 순서. turns = 스스로 한 답
function open(t, more = {}) {
  const seen = [], turns = [], steps = [], lists = [], asks = []; let s;
  s = openAgy({ bin: join(bin, 'agy'), cwd: tmp, perm: 'ask', ...more,
    onSelf: on => seen.push(on ? 'self:true' : 'self:false'), onTurn: r => { seen.push('turn'); turns.push(r); },
    onTasks: () => lists.push(s.tasks.map(x => x.what)), onStep: x => steps.push(x), onAsk: q => asks.push(q) });
  t.after(() => s.kill());
  return { s, seen, turns, steps, lists, asks };
}
const ended = x => until(() => x.seen.includes('self:false'), '스스로 한 일의 끝');

test('R1·R2: 차례가 끝난 뒤 스스로 한 말은 마지막 말이 onTurn으로 한 번 오고, 시킨 말의 답과 섞이지 않는다', async t => {
  // [L1] [Reg] [Seq]
  const x = open(t), r = await x.s.turn('#기본 @r1', 5000);
  assert.equal(r.text, 'started'); assert.equal(x.s.self, false); assert.deepEqual(x.seen, []);
  openGate('r1', 'wake'); await until(() => x.s.self, '스스로 깸'); assert.deepEqual(x.seen, ['self:true']);
  await ended(x); assert.equal(x.s.self, false);
  assert.deepEqual(x.seen, ['self:true', 'turn', 'self:false']);
  assert.equal(x.turns[0].text, '다 했습니다'); assert.ok('usage' in x.turns[0]);
  assert.ok(x.steps.some(s => s.text === '명령이 끝나서 다음 것을 합니다'), '중간 말은 한 일');
  await sleep(REST * 3); assert.equal(x.turns.length, 1, '한 번만');
  assert.equal((await x.s.turn('#그냥', 5000)).text, '그냥 답'); assert.equal(x.turns.length, 1); await x.s.close();
});

test('R2: 스스로 쓰는 도구가 끝났다고 보는 시간보다 오래 걸려도 끝난 것이 아니다', async t => {
  // [BV] [Neg] usage_update 뒤에 바로 도구가 이어진다
  const x = open(t); await x.s.turn('#긴도구 @r2', 5000); openGate('r2', 'wake');
  await until(() => x.steps.some(s => s.id === 'c2'), '도구'); await sleep(REST * 2.5);
  assert.equal(x.s.self, true); assert.deepEqual(x.seen, ['self:true']);
  await ended(x); assert.deepEqual([x.turns.length, x.turns[0].text], [1, '다 했습니다']); await x.s.close();
});

test('R3: 뒤에서 도는 명령만 차례가 끝난 뒤 tasks에 {what, at}로 남고, 하나 끝날 때마다 빠지며 onTasks가 불린다', async t => {
  // [EP] [ST] 보통 명령, 차례 안에 끝난 것, 거절한 것은 들어가지 않는다. 실패로 끝나도 빠진다
  const x = open(t), before = Date.now(), turn = x.s.turn('#여럿 @r3', 5000);
  await until(() => x.asks.length, '허락 요청'); assert.deepEqual(x.s.tasks, [], '차례 중'); x.s.answer(x.asks[0].id, false); await turn;
  assert.deepEqual(x.s.tasks.map(k => k.what), ['빌드', 'pnpm dev']);
  for (const k of x.s.tasks) { assert.deepEqual(Object.keys(k).sort(), ['at', 'what']); assert.ok(k.at >= before && k.at <= Date.now()); }
  assert.deepEqual(x.lists, [['빌드', 'pnpm dev']]);
  openGate('r3', 'a'); await until(() => x.lists.length === 2, '하나 끝남'); assert.deepEqual(x.lists[1], ['pnpm dev']);
  openGate('r3', 'b'); await until(() => x.lists.length === 3, '둘 다 끝남'); assert.deepEqual([x.lists[2], x.s.tasks], [[], []]);
  await x.s.close();
});

test('R3: 스스로 일하다가 뒤에서 돌린 명령도 일이 끝난 뒤 tasks에 남는다', async t => {
  // [Seq]
  const x = open(t); await x.s.turn('#새일 @r3b', 5000); assert.deepEqual(x.s.tasks.map(k => k.what), ['Background sleep and echo']);
  openGate('r3b', 'wake'); await ended(x);
  assert.deepEqual(x.s.tasks.map(k => k.what), ['개발 서버']); assert.deepEqual(x.lists, [['Background sleep and echo'], [], ['개발 서버']]); await x.s.close();
});

test('R4: 스스로 일하다가 허락을 물으면 답할 때까지 끝난 것으로 보지 않고, 답하면 이어진다', async t => {
  // [ST] 묻기 바로 앞이 usage_update라 끝났다고 보는 시간이 돌고 있다
  const x = open(t); await x.s.turn('#허락 @r4', 5000); openGate('r4', 'wake');
  await until(() => x.asks.length, '허락 요청'); await sleep(REST * 4);
  assert.equal(x.s.self, true); assert.deepEqual([x.seen, x.asks[0].tool, x.asks[0].input.command], [['self:true'], 'Bash', 'rm build']);
  assert.equal(x.s.answer(x.asks[0].id, true), true);
  await ended(x); assert.deepEqual(x.seen, ['self:true', 'turn', 'self:false']); assert.equal(x.turns[0].text, '허락받고 했습니다'); await x.s.close();
});

test('R4: 거부하고 아무 말 없이 끝나면 곧 일하는 중이 꺼지고, 묻는 중에 꺼지면 물은 것도 거둔다', async t => {
  // [Neg] [Reg]
  const x = open(t); await x.s.turn('#허락 @r4n', 5000); openGate('r4n', 'wake'); await until(() => x.asks.length, '허락 요청');
  x.s.answer(x.asks[0].id, false); await ended(x); assert.equal(x.s.self, false); await x.s.close();
  const gone = [], y = open(t, { onAskGone: id => gone.push(id) }); await y.s.turn('#허락 @r4k', 5000); openGate('r4k', 'wake'); await until(() => y.asks.length, '허락 요청');
  y.s.kill(); await until(() => !y.s.alive, '꺼짐'); assert.deepEqual(gone, [y.asks[0].id]);
});

test('R5: 스스로 일하는 중에 말을 넣으면 그 말까지 답한 뒤에 끝난다. 쉬는 중에는 거절한다', async t => {
  // [ST] [Neg]
  const x = open(t); let read = 0;
  await assert.rejects(x.s.push('켜기 전'), '켜기 전');
  await x.s.turn('#말넣기 @r5', 5000); await assert.rejects(x.s.push('쉬는 중'), '차례가 끝나고 깨기 전');
  openGate('r5', 'wake'); await until(() => x.steps.some(s => s.id === 'c2'), '도구');
  await x.s.push('바나나도', () => read++);
  await sleep(REST * 2.5); assert.equal(x.s.self, true, '응답이 오기 전'); assert.deepEqual(x.seen, ['self:true']);
  await ended(x); assert.deepEqual(x.seen, ['self:true', 'turn', 'self:false']);
  assert.deepEqual([x.turns[0].text, x.turns[0].usage.input, x.turns[0].usage.output, read], ['들었다: 바나나도', 100, 10, 1]);
  await assert.rejects(x.s.push('끝난 뒤'), '끝난 뒤'); await x.s.close();
});

test('R6: 스스로 일하다가 꺼지면 하다 만 말은 오지 않고 onSelf(false)만 온다. tasks는 빈다', async t => {
  // [Neg]
  const x = open(t); await x.s.turn('#죽음 @r6', 5000); openGate('r6', 'wake');
  await until(() => x.steps.some(s => s.id === 'c2'), '도구'); openGate('r6', 'die');
  await ended(x); assert.deepEqual(x.seen, ['self:true', 'self:false']); assert.deepEqual([x.turns, x.s.tasks, x.s.self, x.s.alive], [[], [], false, false]);
});

test('R6: 뒤에서 명령이 도는 채로 꺼져도 tasks가 비고 onTasks가 불린다', async t => {
  // [ST]
  const x = open(t, { perm: 'read' }); await x.s.turn('#여럿 @r6b', 5000); assert.equal(x.s.tasks.length, 2);
  x.s.kill(); await until(() => !x.s.alive, '꺼짐'); assert.deepEqual([x.s.tasks, x.lists.at(-1), x.seen], [[], [], []]);
});

// R7: debate.mjs의 1:1 채팅
let k = 0;
function room({ idle = 1000 } = {}) {
  const dir = join(root, `room-${++k}`); createRoom(dir, { title: '시험', cwd: tmp, with: 'agy', mode: 'solo', timeout: 20 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LYCAO_LIVE_IDLE: String(idle) };
  runners.push(spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env, stdio: 'ignore' }));
  const said = () => loadHistory(dir).filter(e => e.kind === 'ai').map(e => [e.turn, e.text]);
  return { dir, said, idleNow: () => lockHolder(dir) && !isBusy(dir), progress: () => { try { return JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')); } catch { return null; } } };
}

test('R7: 뒤에서 도는 명령이 있으면 켜 두는 시간이 지나도 끄지 않고, 스스로 한 답이 새 차례의 답으로 남는다', async () => {
  // [Reg] [Seq] 명령(2.5초)이 켜 두는 시간(1초)보다 길다
  const { dir, said, idleNow, progress } = room(); postToInbox(dir, '#뒤에서 #긴도구 @r7');
  await until(() => said().length === 1 && idleNow() && loadState(dir).tasks?.length === 1, '뒤에서 도는 것');
  assert.deepEqual(said(), [[1, 'started']]); assert.deepEqual(loadState(dir).tasks.map(x => [x.what, 'id' in x]), [['Background sleep and echo', false]]);
  const pid = lockHolder(dir); await sleep(1600); assert.equal(lockHolder(dir), pid, '켜 두는 시간이 지나도 켜 둔다'); assert.ok(!isBusy(dir));
  await until(() => isBusy(dir) && progress(), '스스로 깸'); assert.equal(progress().turn, 2);
  await sleep(REST * 2); assert.ok(isBusy(dir), '도구를 쓰는 동안'); assert.equal(said().length, 1);
  await until(() => said().length === 2 && !isBusy(dir), '스스로 한 답'); assert.deepEqual(said()[1], [2, '다 했습니다']);
  const last = loadHistory(dir).findLast(e => e.kind === 'ai'); assert.ok(last.steps.some(s => s.text === '명령이 끝나서 다음 것을 합니다'), '중간 말은 한 일');
  const st = loadState(dir); assert.deepEqual([st.turn, st.tasks, st.status, progress()], [2, [], 'idle', null]);
  await until(() => !lockHolder(dir), '할 일이 없으면 꺼진다');
});

test('R7: 스스로 일하는 중에 넣은 말은 대화에 오르고, 그 답은 말 뒤에 한 번만 남는다', async () => {
  // [Seq] 근거: 말은 AI가 읽은 때에 대화에 오르고 답은 그 말 뒤에 온다. 답이 물음 위의 한 일에도 남으면 안 된다
  const { dir, said, idleNow, progress } = room(); postToInbox(dir, '#뒤에서 #말넣기 @r7b');
  await until(() => progress()?.turn === 2 && progress().steps.some(s => s.tool), '스스로 일하는 중');
  postToInbox(dir, '바나나도'); nowInbox(dir, listInbox(dir)[0].id);
  await until(() => said().length === 2 && idleNow(), '넣은 말의 답');
  assert.deepEqual(said()[1], [2, '들었다: 바나나도']);
  const h = loadHistory(dir), at = h.findIndex(e => e.kind === 'user' && e.text === '바나나도');
  assert.ok(at > 0 && at < h.findLastIndex(e => e.kind === 'ai'), '넣은 말이 그 답보다 앞');
  assert.deepEqual(h.slice(0, at).filter(e => e.steps?.some(s => s.text === '들었다: 바나나도')).map(e => e.event ?? e.kind), [], '답이 물음보다 위에 있다');
});
