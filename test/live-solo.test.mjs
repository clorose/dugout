// 1:1 작업에서 켜 둔 Claude (lib/claude-live.mjs, debate.mjs). 진짜 CLI 대신 stream-json을 흉내 내는 가짜를 쓴다
// 흉내의 근거: 2026-12-22에 실제 claude로 주고받은 줄 (말의 되돌림, 제어 신호의 답, can_use_tool, hook_callback, 스스로 한 말)
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe, promptRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-live-'))), bin = join(tmp, 'bin'), root = join(tmp, 'rooms');
for (const d of [bin, root]) mkdirSync(d, { recursive: true });
process.env.LYCAO_ROOT = root; process.env.LOG = join(tmp, 'calls.jsonl'); process.env.LYCAO_LANG = 'ko';
process.env.PATH = `${bin}:${process.env.PATH}`; // 중단한 뒤 이어서 보낼 때는 lib/runner.mjs가 띄운다. 여기에 없으면 진짜 claude가 켜진다
const runners = [];
test.after(() => { for (const p of runners) p.kill('SIGTERM'); });
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// 말에 든 낱말대로 움직인다: 도구:<이름> = 훅을 거쳐 쓰고, 막히지 않으면 허락도 묻는다. #멈춤 = 끊을 때까지 답하지 않는다. #먼저 = 답하기 전에, #스스로 = 답한 뒤 혼자 한 번 더 말한다. #죽음 = 꺼진다. #얌전 = 끄라고 하면 빈 답으로 끝낸다 (Antigravity가 그런다). #일 = 말하고 명령을 실행한 뒤 답한다 (그 뒤 #멈춤이면 거기서 멈춘다)
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), args = process.argv.slice(2), out = o => console.log(JSON.stringify(o)), wait = {}; let n = 0, stop = null;
const log = o => fs.appendFileSync(process.env.LOG, JSON.stringify({ pid: process.pid, ...o }) + '\\n'); log({ start: args });
const ask = request => new Promise(r => { const id = 'c' + (++n); wait[id] = r; out({ type: 'control_request', request_id: id, request }); });
const say = (result, more = {}) => out({ type: 'result', subtype: 'success', result, session_id: sid, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 }, ...more });
if (process.env.OLD && args.includes('--thinking-display')) { console.error("error: unknown option '--thinking-display'"); process.exit(1); }
if (args.includes('GONE')) { console.error('No conversation found'); say(undefined, { subtype: 'error_during_execution', is_error: true, errors: ['No conversation found'] }); process.exit(1); }
if (args[args.indexOf('--output-format') + 1] === 'json') { const p = fs.readFileSync(0, 'utf8'); log({ sum: p, args }); if (process.env.NOSUM) process.exit(1); console.log(JSON.stringify({ result: '줄인 것', session_id: 'SUM', usage: { input_tokens: 70, output_tokens: 7 } })); process.exit(0); } // 앞 대화 요약 (lib/handoff.mjs)
let sid = 'S1'; // /clear를 받으면 새 세션이 된다 (2026-12-24에 실제 claude로 확인)
let busy = null; // #일 중이면 새 말은 도구를 마칠 때 읽는다 (2026-12-23에 실제 claude로 확인)
async function turn(e) {
  const p = e.message.content[0].text; log({ say: p });
  if (busy) return busy.push(e);
  if (p === '/clear') { if (!process.env.STUCK) sid = 'S2'; out({ type: 'system', subtype: 'init', session_id: sid }); out({ ...e, isReplay: true }); return say(''); }
  if (p === '/compact' && process.env.SHORT) { out({ ...e, isReplay: true }); return say('Not enough messages to compact.'); }
  if (p === '/compact') { out({ type: 'system', subtype: 'status', status: 'compacting' }); await new Promise(r => setTimeout(r, 700)); out({ type: 'system', subtype: 'status', status: null }); out({ type: 'system', subtype: 'init', session_id: 'S1' }); out({ ...e, isReplay: true }); out({ type: 'system', subtype: 'compact_boundary', session_id: 'S1', compact_metadata: { trigger: 'manual', pre_tokens: 333000 } }); return say(''); }
  if (p.includes('#먼저')) say('혼잣말');
  out({ type: 'system', subtype: 'init', session_id: 'S1' }); out({ ...e, isReplay: true });
  if (p.includes('#죽음')) process.exit(3);
  if (p.includes('#일')) {
    busy = []; const tool2 = p.includes('#두번');
    const ev = event => out({ type: 'stream_event', event }), done = (type, content, more) => out({ type, message: { model: 'claude-fake-1', content }, ...more });
    ev({ type: 'content_block_start', content_block: { type: 'text' } }); for (const text of ['먼저 ', '봅니다']) ev({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
    done('assistant', [{ type: 'text', text: '먼저 봅니다' }]); done('assistant', [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'cat /private' + process.cwd() + '/없음' } }]);
    done('assistant', [{ type: 'tool_use', id: 'sub', name: 'Bash', input: { command: '하위 에이전트' } }], { parent_tool_use_id: 'x' });
    await new Promise(r => setTimeout(r, 600));
    done('user', [{ type: 'tool_result', tool_use_id: 'u1', is_error: true, content: '없는 파일' }]);
    if (tool2) { done('assistant', [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'ls' } }]); await new Promise(r => setTimeout(r, 1500)); done('user', [{ type: 'tool_result', tool_use_id: 'u2', content: '' }]); }
    const got = busy; busy = null; for (const m of got) out({ ...m, isReplay: true });
    if (tool2) return say('답 ' + got.map(m => m.message.content[0].text).join('+'));
    if (!p.includes('#멈춤')) done('assistant', [{ type: 'text', text: '답 ' }]);
  }
  if (p.includes('#맡김')) return say('기다리겠습니다.\\n\\n[[wait: 모델 방 | 게임에 넣기]]\\n[[tell: 모델 방 | 커밋하고 합쳐 줘]]');
  if (p.includes('#머지') || p.includes('b.txt')) return say('끝냈습니다.\\n\\n[[merge: feat: b]]');
  if (p.includes('#이름')) return say('바꿨습니다.\\n\\n[[title: 하소연 방]]');
  if (p.includes('#늦게')) { // 답을 쓰는 중에 온 말은 그 답을 마친 뒤에 읽고 이어서 답한다 (2026-12-23에 실제 claude로 확인)
    busy = []; out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '첫 답' }] } }); await new Promise(r => setTimeout(r, 1200)); say('첫 답');
    const got = busy; busy = null; if (!got.length) return; if (p.includes('#꺼짐')) process.exit(3);
    for (const m of got) out({ ...m, isReplay: true }); return say('둘째 답');
  }
  if (p.includes('#생각')) { // --thinking-display summarized를 준 실제 claude의 줄 (2026-12-23)
    const ev = event => out({ type: 'stream_event', event }), think = '먼저 셈한다';
    ev({ type: 'content_block_start', content_block: { type: 'thinking', thinking: '' } }); for (const t of ['', '먼저 ', '셈한다']) ev({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: t } });
    out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'thinking', thinking: think }] } });
    ev({ type: 'content_block_start', content_block: { type: 'text' } }); ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: '답' } });
    out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '답' }] } }); return say('답');
  }
  if (p.includes('#훅')) { // 2026-12-23에 실제 claude로 확인한 줄
    out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '진짜 답' }] } });
    out({ type: 'user', isSynthetic: true, hook_feedback: { event: 'Stop', text_at: 20 }, message: { role: 'user', content: [{ type: 'text', text: 'Stop hook feedback:\\n다시 봐' }] } });
    await new Promise(r => setTimeout(r, 400));
    out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '이상 없습니다.' }] } }); return say('이상 없습니다.');
  }
  if (p.includes('#뒤에서')) { // 뒤에서 명령을 돌려 놓고 답한 뒤, 끝나면 스스로 깨어 말한다 (2026-12-23에 실제 claude로 확인한 줄)
    const tasks = l => out({ type: 'system', subtype: 'background_tasks_changed', tasks: l }); tasks([{ task_id: 'b1', task_type: 'local_bash', description: '빌드', start_time: 5 }]); say('돌려 뒀습니다');
    setTimeout(async () => {
      tasks([]); out({ type: 'system', subtype: 'init', session_id: 'S1' }); busy = [];
      out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'cat 결과' } }] } });
      await new Promise(r => { stop = r; setTimeout(r, 1800); }); out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: '' }] } });
      const got = busy; busy = null; for (const m of got) out({ ...m, isReplay: true }); say('끝났습니다' + got.map(m => ' ' + m.message.content[0].text).join(''));
    }, 2500); return;
  }
  if (p.includes('#서버')) { out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b7', task_type: 'local_bash', description: '개발 서버', start_time: 5 }] }); return say('켰습니다'); }
  if (p.includes('#얌전')) { process.on('SIGTERM', () => { say(''); setTimeout(() => process.exit(0), 100); }); return; }
  if (p.includes('#멈춤')) { await new Promise(r => { stop = r; }); return say(undefined, { subtype: 'error_during_execution', is_error: true }); }
  const tool = (p.match(/도구:(\\w+)/) || [])[1]; let how = '';
  if (tool) {
    const h = await ask({ subtype: 'hook_callback', callback_id: 'perm', input: { tool_name: tool } });
    if (h.hookSpecificOutput) how = '훅이 막음'; else {
      const Q = { questions: [{ question: '계절은?', header: '계절', options: [{ label: '봄', description: '따뜻함' }, { label: '여름', description: '' }] }, { question: '과일은?', multiSelect: true, options: [{ label: '사과' }, { label: '배' }] }] };
      const r = await ask({ subtype: 'can_use_tool', tool_name: tool, ...(p.includes('#까닭') && { decision_reason: '지어낸 까닭: 원격 브랜치를 덮어씁니다' }), input: tool === 'AskUserQuestion' ? Q : tool === 'ExitPlanMode' ? { plan: '## 할 일' } : { command: 'x' } }); how = r.behavior;
      if (['AskUserQuestion', 'ExitPlanMode'].includes(tool)) how += ' ' + JSON.stringify(r.updatedInput?.answers ?? r.updatedPermissions ?? r.message);
    }
  }
  out({ type: 'assistant', message: { model: 'claude-fake-1', content: [] } });
  say('답 ' + how); if (p.includes('#스스로')) setTimeout(() => say('끝났습니다'), 50);
}
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const e = JSON.parse(l); if (e.type === 'user') return turn(e);
  if (e.type === 'control_response') return wait[e.response.request_id](e.response.response);
  log({ control: e.request }); const bad = e.request.model === 'nope';
  out({ type: 'control_response', response: { subtype: bad ? 'error' : 'success', request_id: e.request_id, error: bad ? '모르는 모델' : undefined, ...(e.request.subtype === 'get_context_usage' && { response: { totalTokens: 20000 } }) } });
  if (e.request.subtype === 'interrupt' && stop) stop();
  if (e.request.subtype === 'stop_task') out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });

const { openClaude } = await import('../lib/claude-live.mjs');
const { createRoom, loadState, loadHistory, appendHistory, postToInbox, listInbox, groupInbox, nowInbox, postControl, postTask, hasTask, answerAsk, stopTask, isBusy, releaseIdle, lockHolder } = await import('../lib/room.mjs');
const { roomCommand } = await import('../lib/engine.mjs');
const { setWhen } = await import('../lib/queue.mjs');
const { stepLog, bareCommand } = await import('../lib/steps.mjs');
const { render } = await import('../discord/format.mjs');
const open = o => openClaude({ bin: join(bin, 'claude'), cwd: tmp, ...o });
const calls = () => existsSync(process.env.LOG) ? readFileSync(process.env.LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
const until = async (ok, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };

test('읽기만: 읽기 도구만 통과하고, 고치는 도구와 모르는 도구는 사용자에게 묻지도 않고 막는다', async () => {
  const asks = [], s = open({ perm: 'read', onAsk: q => asks.push(q) });
  for (const t of ['Bash', 'Write', 'mcp__db__drop']) assert.equal((await s.turn(`도구:${t}`, 5000)).text, '답 훅이 막음', t);
  assert.equal((await s.turn('도구:Read', 5000)).text, '답 deny'); assert.deepEqual(asks, []);
  await s.close(); assert.equal(s.alive, false);
});

test('승인 요청: 기다리는 동안은 시간을 재지 않고, 전체 액세스로 바꾸면 기다리던 것도 허락한다', async () => {
  const s = open({ perm: 'ask', onAsk: q => setTimeout(() => s.answer(q.id, true), 700) });
  assert.equal((await s.turn('도구:Bash', 400)).text, '답 allow'); assert.equal(s.answer('없는 것', true), false); await s.close();
  const gone = [], w = open({ perm: 'ask', onAsk: () => w.set({ perm: 'full' }), onAskGone: id => gone.push(id) });
  assert.equal((await w.turn('도구:Bash', 5000)).text, '답 allow'); assert.equal(gone.length, 1); await w.close();
});

test('스스로 한 말은 시킨 말의 답과 섞이지 않는다', async () => {
  const self = [], s = open({ onTurn: r => self.push(r.text) });
  const r = await s.turn('#먼저 #스스로', 5000);
  assert.deepEqual([r.text, r.sessionId, r.usage.model, r.usage.input], ['답', 'S1', 'claude-fake-1', 15]);
  await until(() => self.length === 2, '스스로 한 말'); assert.deepEqual(self, ['혼잣말', '끝났습니다']); await s.close();
});

test('시간이 다 되면 끊고 timeout으로 알린다. 켜 둔 AI는 그대로 이어 쓴다', async () => {
  const s = open({});
  await assert.rejects(s.turn('#멈춤', 200), e => e.timeout === true);
  assert.equal((await s.turn('다시', 5000)).text, '답'); await s.close();
});

test('바꾸기가 거절되면 오류를 던지고 지금 값은 그대로다. 세션이 없거나 도중에 꺼지면 이유를 알린다', async () => {
  const s = open({ model: 'opus@high' });
  await assert.rejects(s.set({ model: 'nope' }), /모르는 모델/); assert.deepEqual([s.now.model, s.now.effort], ['opus', 'high']);
  await assert.rejects(s.turn('#죽음', 5000)); assert.equal(s.alive, false); await assert.rejects(s.turn('또', 5000));
  await assert.rejects(open({ sessionId: 'GONE' }).turn('안녕', 5000), /No conversation found/);
});

// ---------- 방 ----------
let k = 0;
function room({ idle = 60_000, perm = null } = {}) {
  const dir = join(root, `room-${++k}`), st = createRoom(dir, { title: '시험', cwd: tmp, with: 'claude', mode: 'solo', timeout: 20 });
  if (perm) { st.members[0].perm = perm; writeFileSync(join(dir, 'state.json'), JSON.stringify(st)); }
  const env = { ...process.env, LYCAO_LIVE_IDLE: String(idle) };
  const start = () => { const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env, stdio: 'ignore' }); runners.push(p); return p; };
  const ais = () => loadHistory(dir).filter(e => e.kind === 'ai').map(e => e.text), idleNow = () => lockHolder(dir) && !isBusy(dir);
  const from = calls().length, mine = () => calls().slice(from);
  return { dir, start, ais, idleNow, mine };
}

test('방: 다음 말까지 켜 두고, 모델·노력 수준·권한은 새로 띄우지 않고 바꾼다. 쉬는 동안은 일하는 중이 아니고, 끝내면 잠금이 풀린다', async () => {
  const { dir, start, ais, idleNow, mine } = room();
  postToInbox(dir, '하나'); const p = start();
  await until(() => ais().length === 1 && idleNow(), '첫 답');
  postControl(dir, 'model', 'claude', 'opus@low'); postControl(dir, 'perm', 'claude', null, { perm: 'read' });
  await until(() => mine().some(c => c.control?.subtype === 'set_permission_mode'), '신호');
  assert.deepEqual(mine().map(c => c.control).filter(c => c && c.subtype !== 'initialize').map(c => c.model ?? c.settings?.effortLevel ?? c.mode ?? c.subtype).slice(0, 3), ['opus', 'low', 'default']);
  postToInbox(dir, '둘'); await until(() => ais().length === 2 && idleNow(), '둘째 답');
  assert.equal(mine().filter(c => c.start).length, 1);
  assert.deepEqual(await roomCommand(dir, { name: '중단', args: '' }), { text: ko('eng.noTaskRunning') });
  assert.equal(await releaseIdle(dir), true); assert.equal(lockHolder(dir), null); assert.equal(loadState(dir).status, 'idle');
  await until(() => p.exitCode != null || p.signalCode, '끝'); assert.ok(!loadHistory(dir).some(e => e.kind === 'end'), '쉬다가 끝난 것은 중단이 아니다');
});

test('방: 받아 주지 않는 모델이면 원래 모델로 돌리고 알린다', async () => {
  const { dir, start, ais, idleNow } = room();
  postToInbox(dir, '하나'); start(); await until(() => ais().length === 1 && idleNow(), '첫 답');
  postControl(dir, 'model', 'claude', 'nope');
  await until(() => loadHistory(dir).some(e => e.event === 'live-fail'), '알림'); assert.equal(loadState(dir).members[0].model, null);
  await releaseIdle(dir);
});

test('방: 허락 요청은 기록과 state에 남고, 답은 그 AI에게만 간다. 끝난 요청에는 답할 수 없다', async () => {
  const { dir, start, ais, idleNow } = room({ perm: 'ask' });
  postToInbox(dir, '도구:Bash'); start();
  const [a] = await until(() => loadState(dir)?.asking?.length && loadState(dir).asking, '요청');
  assert.deepEqual([a.who, a.tool, a.what, isBusy(dir)], ['claude', ko('ask.run'), 'x', true]);
  assert.equal(await releaseIdle(dir), false, '일하는 중이면 끝내지 않는다');
  assert.throws(() => answerAsk(dir, '다른 요청', true)); assert.deepEqual(await roomCommand(dir, { name: '거절', args: '' }), { ack: true });
  await until(() => ais().length === 1 && idleNow(), '답'); assert.deepEqual(ais(), ['답 deny']); assert.deepEqual(loadState(dir).asking, []);
  assert.throws(() => answerAsk(dir, a.id, true)); assert.equal((await roomCommand(dir, { name: '허락', args: '' })).text, ko('eng.noAsk'));
  await releaseIdle(dir);
});

test('방: 대신 승인인데 Claude가 물으면 사유 분류와 AI 원문이 함께 들어가고, 적지 않았으면 모른다고 적는다', async () => {
  // [L1·EP] [L2·EP] 요구사항 '대신 승인'의 허락 까닭. can_use_tool의 decision_reason → history와 state.asking의 why·whyKinds·whyRaw
  const { dir, start, ais, idleNow } = room({ perm: 'auto' }), got = [];
  postToInbox(dir, '도구:Bash #까닭'); start();
  for (const n of [1, 2]) {
    const [a] = await until(() => loadState(dir)?.asking?.length && loadState(dir).asking, '요청'), e = loadHistory(dir).findLast(x => x.event === 'ask');
    assert.equal(a.why, e.why); got.push({ why: e.why, kinds: e.whyKinds, raw: e.whyRaw }); answerAsk(dir, a.id, true); await until(() => ais().length === n && idleNow(), '답');
    if (n === 1) postToInbox(dir, '도구:Bash');
  }
  assert.deepEqual(got[0].kinds, ['delete', 'push']);
  assert.equal(got[0].raw, '지어낸 까닭: 원격 브랜치를 덮어씁니다');
  assert.match(got[0].why, koRe('ask.risk.delete'));
  assert.doesNotMatch(got[1].why, /지어낸 까닭|위험할 수 있다고 봐/); assert.match(got[1].why, koRe('ask.why.risk'));
  await releaseIdle(dir);
});

test('방: 선택지로 물으면 어떤 권한이든 사용자에게 오고, 고른 것이 그대로 간다. 다 고르지 않으면 보내지 않는다', async () => {
  for (const perm of ['full', 'read']) {
    const { dir, start, ais, idleNow } = room({ perm }); postToInbox(dir, '도구:AskUserQuestion'); start();
    const [a] = await until(() => loadState(dir)?.asking?.length && loadState(dir).asking, '물음'); assert.deepEqual([a.kind, a.qs], ['choice', ['계절은?', '과일은?']]);
    const e = loadHistory(dir).find(x => x.event === 'ask'); assert.deepEqual([e.form, e.qs[0].opts, e.qs[1].multi], ['choice', [{ t: '봄', d: '따뜻함' }, { t: '여름', d: '' }], true]);
    assert.match(render(e, 'me').map(x => x.content).join(''), /1\. 봄 - 따뜻함/); assert.match((await roomCommand(dir, { name: '허락', args: '' })).text, koRe('eng.askPick'));
    assert.throws(() => answerAsk(dir, a.id, true, { '계절은?': '봄' }), koRe('err.askPick')); assert.throws(() => answerAsk(dir, a.id, false, { '계절은?': '봄', '과일은?': '배' }));
    answerAsk(dir, a.id, true, { '계절은?': '봄', '과일은?': '사과, 배', '없는 질문': 'x' }); await until(() => ais().length === 1 && idleNow(), '답');
    assert.deepEqual(ais(), ['답 allow {"계절은?":"봄","과일은?":"사과, 배"}']); assert.deepEqual(loadHistory(dir).find(x => x.event === 'answer').picks, [['계절은?', '봄'], ['과일은?', '사과, 배']]);
    await releaseIdle(dir);
  }
});
test('방: 선택지 대신 말로 답하면 그 말이 답이 되고, 대기열에 남지 않는다', async () => {
  const { dir, start, ais, idleNow } = room({ perm: 'full' }); postToInbox(dir, '도구:AskUserQuestion'); start(); await until(() => loadState(dir)?.asking?.length, '물음');
  postToInbox(dir, '둘 다 싫어'); await until(() => ais().length === 1 && idleNow(), '답'); assert.match(ais()[0], /^답 deny .*둘 다 싫어/); assert.deepEqual([listInbox(dir), loadState(dir).asking], [[], []]);
  assert.deepEqual(loadHistory(dir).filter(e => e.kind === 'user').map(e => e.text), ['도구:AskUserQuestion', '둘 다 싫어']); await releaseIdle(dir);
});
test('방: 도구를 써도 되는지 묻는 동안 온 말은 답으로 치지 않는다', async () => {
  const { dir, start, ais, idleNow } = room({ perm: 'ask' }); postToInbox(dir, '도구:Bash'); start(); await until(() => loadState(dir)?.asking?.length, '요청');
  postToInbox(dir, '다음 일'); await new Promise(r => setTimeout(r, 1300)); assert.deepEqual([loadState(dir).asking.length, listInbox(dir).length], [1, 1]);
  await roomCommand(dir, { name: '허락', args: '' }); await until(() => ais().length === 2 && idleNow(), '답'); assert.equal(ais()[0], '답 allow'); await releaseIdle(dir);
});
test('방: 계획 먼저로 바꾸면 계획을 보여 주고, 승인하면 바꾸기 전 권한으로 시작한다. 읽기만에서는 계획을 내밀지 못한다', async () => {
  const { dir, start, ais, idleNow } = room({ perm: 'full' }); postControl(dir, 'perm', 'claude', null, { perm: 'plan' }); postToInbox(dir, '도구:ExitPlanMode'); start();
  const [a] = await until(() => loadState(dir)?.asking?.length && loadState(dir).asking, '계획'); assert.deepEqual([a.kind, a.what, loadState(dir).members[0].perm], ['plan', '## 할 일', 'plan']);
  await roomCommand(dir, { name: '허락', args: '' }); await until(() => ais().length === 1 && idleNow(), '답');
  assert.deepEqual(ais(), ['답 allow [{"type":"setMode","mode":"bypassPermissions","destination":"session"}]']); assert.deepEqual([loadState(dir).members[0].perm, loadState(dir).members[0].permWas], ['full', undefined]);
  postToInbox(dir, '도구:ExitPlanMode 또'); await until(() => loadState(dir)?.asking?.length, '둘째 계획'); await roomCommand(dir, { name: '거절', args: '' }); await until(() => ais().length === 2 && idleNow(), '둘째 답');
  assert.match(ais()[1], /^답 deny /); assert.match(ais()[1], koRe('sys.planDeniedAi')); assert.equal(loadState(dir).members[0].perm, 'full'); await releaseIdle(dir);
  const r = room({ perm: 'read' }); postToInbox(r.dir, '도구:ExitPlanMode'); r.start(); await until(() => r.ais().length === 1 && r.idleNow(), '답'); assert.deepEqual(r.ais(), ['답 훅이 막음']); await releaseIdle(r.dir);
});

test('방: 답하는 동안의 말과 일은 progress.json에 보이고, 끝나거나 중단하면 기록으로 옮긴다. Discord에는 올리지 않는다', async () => {
  const { dir, start, ais, idleNow } = room(), now = () => { try { return JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')); } catch { return null; } };
  const said = { text: '먼저 봅니다' }, did = { tool: 'run', what: 'cat 없음' }; // 작업 폴더 경로는 짧게, 하위 에이전트의 일은 뺀다
  postToInbox(dir, '#일'); start();
  const p = await until(() => now()?.steps.length === 2 && now(), '진행 상황'); assert.deepEqual([p.turn, p.who, p.steps], [1, 'claude', [said, did]]);
  await until(() => ais().length === 1 && idleNow(), '답');
  const e = loadHistory(dir).find(x => x.kind === 'ai'); assert.deepEqual(e.steps, [said, { ...did, failed: true }], '답과 같은 마지막 말은 빼고 남긴다'); assert.equal(now(), null);
  assert.deepEqual(render(e, 'me').map(x => x.content), ['답']);
  postToInbox(dir, '#일 #멈춤'); await until(() => now()?.steps.length === 2 && now().steps[1].done, '둘째 진행 상황');
  await roomCommand(dir, { name: '중단', args: '' }); await until(() => !lockHolder(dir), '중단');
  const end = loadHistory(dir).at(-1); assert.deepEqual([end.status, end.steps?.length, now()], ['aborted', 2, null]); assert.ok(!render(end, 'me').some(x => x.content.includes('cat')));
});

test('진행 상황: 오래된 것부터 버리고 몇 개를 버렸는지 남긴다', () => {
  const l = stepLog(); for (let i = 0; i < 100; i++) l.put({ id: `u${i}`, tool: 'Read', input: { file_path: `${i}.js` }, done: true }); l.put({ id: 't', text: '끝' });
  const r = l.take('끝'); assert.deepEqual([r.steps.length, r.stepsCut, r.steps[0]], [80, 20, { tool: 'read', what: '20.js' }]); assert.deepEqual(l.take(), {});
});

test('방: 첫 답을 하다가 중단해도 다음 말은 그 대화에 이어서 한다', async () => {
  const { dir, start, ais, mine } = room();
  postToInbox(dir, '#일 #멈춤'); start(); await until(() => existsSync(join(dir, 'progress.json')) && mine().some(c => c.say), '첫 말');
  await roomCommand(dir, { name: '중단', args: '' }); await until(() => !lockHolder(dir), '중단'); assert.equal(loadState(dir).members[0].sessionId, 'S1');
  writeFileSync(join(dir, 'history.jsonl'), readFileSync(join(dir, 'history.jsonl'), 'utf8').replace('#일 #멈춤', '앞의 부탁'));
  postToInbox(dir, '몇까지 했어?'); start(); await until(() => ais().length === 1, '이어서 한 답');
  const args = mine().filter(c => c.start)[1].start; assert.equal(args[args.indexOf('--resume') + 1], 'S1'); assert.ok(!args.includes('--fork-session'));
  const said = mine().filter(c => c.say)[1].say; assert.ok(said.includes('앞의 부탁') && said.includes('몇까지 했어?') && !koRe('dbt.toSolo').test(said), said);
  // 사용자가 중단했다고 그다음 말 바로 앞에서 한 번만 알린다
  assert.equal(said.split(ko('dbt.cut')).length, 2); assert.ok(said.indexOf('앞의 부탁') < said.indexOf(ko('dbt.cut')) && said.indexOf(ko('dbt.cut')) < said.indexOf('몇까지 했어?'), said); postToInbox(dir, '그다음 말'); await until(() => ais().length === 2, '그다음 답'); assert.doesNotMatch(mine().filter(c => c.say).at(-1).say, koRe('dbt.cut'));
  await releaseIdle(dir);
});

test('방: 중단하라는 말에 빈 답으로 끝내는 CLI여도 중단으로 남긴다', async () => {
  const { dir, start, ais } = room(); postToInbox(dir, '#일 #얌전'); start();
  await until(() => { try { return JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')).steps[1]?.done; } catch {} }, '진행 상황'); await new Promise(r => setTimeout(r, 200));
  await roomCommand(dir, { name: '중단', args: '' }); await until(() => !lockHolder(dir), '중단'); assert.deepEqual([ais(), loadHistory(dir).at(-1).status], [[], 'aborted']);
});

test('방: 켜 두는 시간이 없으면(터미널에서 바로 부름) 답하고 끝난다', async () => {
  const { dir, start, ais } = room({ idle: 0 });
  postToInbox(dir, '하나'); const p = start();
  assert.equal(await new Promise(r => p.on('close', r)), 0); assert.deepEqual([ais(), lockHolder(dir)], [['답'], null]);
});

// [ST] 일하는 중에 온 말: 작업 중간에 = 도구 하나를 마치면 넣는다. 작업이 끝나면 = 다음 차례에. 2번 묶음은 앞 묶음을 끝낸 뒤에
test('1:1 작업: 일하는 중에 보낸 말을 작업 중간에 넣고, 2번 묶음과 "작업이 끝나면"은 끝난 뒤에 보낸다', async () => {
  const { dir, start, ais, mine } = room(), said = () => mine().filter(c => c.say).map(c => c.say);
  postToInbox(dir, '#일 #두번'); start(); await until(() => mine().some(c => c.say), '첫 말');
  postToInbox(dir, '중간에'); postToInbox(dir, '다음에'); groupInbox(dir, listInbox(dir).find(x => x.text === '다음에').id, 2);
  await until(() => ais().length === 2, '두 답');
  assert.match(ais()[0], /중간에/); assert.doesNotMatch(ais()[0], /다음에/); assert.match(said()[2], /다음에/);
  assert.deepEqual(loadHistory(dir).filter(e => ['user', 'ai'].includes(e.kind)).map(e => e.kind), ['user', 'user', 'ai', 'user', 'ai']);
  writeFileSync(join(root, 'queue.json'), JSON.stringify({ '*': { when: 'end' } }));
  postToInbox(dir, '#일 #두번'); await until(() => said().length === 4, '셋째 말'); postToInbox(dir, '끝나고');
  await until(() => ais().length === 4, '네 답'); assert.doesNotMatch(ais()[2], /끝나고/); assert.match(said()[4], /끝나고/);
  // 지금 보내기는 "작업이 끝나면"이어도 바로 넣는다
  postToInbox(dir, '#일 #두번'); await until(() => said().length === 6, '여섯째 말'); postToInbox(dir, '지금'); nowInbox(dir, listInbox(dir)[0].id);
  await until(() => ais().length === 5, '다섯째 답'); assert.match(ais()[4], /지금/);
  rmSync(join(root, 'queue.json'));
});

// [ST] 사용자 요구 2026-12-23: 새 말을 읽기 전에 한 답과 일은 그 말의 위에 있어야 한다
const talkOf = dir => loadHistory(dir).filter(e => ['user', 'ai'].includes(e.kind) || e.event === 'did').map(e => e.event ? e.steps.map(s => s.text ?? s.what) : e.text);
test('1:1 작업: 일하는 중에 온 말은 AI가 읽은 때에 대화에 오른다. 그 전에 한 답은 위에 남고, 읽기 전까지는 보냄으로 있다', async () => {
  const { dir, start, ais, idleNow } = room(); postToInbox(dir, '#늦게'); start(); await until(() => isBusy(dir) && existsSync(join(dir, 'progress.json')), '시작');
  postToInbox(dir, '끼어든 말'); nowInbox(dir, listInbox(dir)[0].id); await until(() => loadState(dir).sent?.length, '보냄');
  assert.deepEqual([loadState(dir).sent.map(x => x.text), talkOf(dir), listInbox(dir)], [['끼어든 말'], ['#늦게'], []]);
  await until(() => ais().length === 2 && idleNow(), '두 답'); assert.deepEqual(talkOf(dir), ['#늦게', '첫 답', '끼어든 말', '둘째 답']); assert.deepEqual(loadState(dir).sent, []);
});
test('1:1 작업: 도구를 마치고 읽은 말의 위에는 그때까지 한 말과 일이 남고, Discord와 AI에게는 넘기지 않는다', async () => {
  const { dir, start, ais, idleNow, mine } = room(); postToInbox(dir, '#일 #두번'); start(); await until(() => mine().some(c => c.say), '첫 말');
  postToInbox(dir, '끼어든 말'); await until(() => ais().length === 1 && idleNow(), '답');
  assert.deepEqual(talkOf(dir), ['#일 #두번', ['먼저 봅니다', 'cat 없음', 'ls'], '끼어든 말', `답 ${ko('tag.user')}\n끼어든 말`]); assert.ok(!loadHistory(dir).at(-1).steps, '위에 남긴 일을 답에 또 붙이지 않는다');
  assert.deepEqual(render(loadHistory(dir).find(e => e.event === 'did'), 'me'), []);
  postToInbox(dir, '다음'); await until(() => ais().length === 2 && idleNow(), '다음 답'); assert.equal(mine().filter(c => c.say).at(-1).say, `${ko('tag.user')}\n다음`);
});
test('1:1 작업: 읽기 전에 AI가 꺼지면 넣은 말을 잃지 않고 다시 보내고, 사용자가 멈췄어도 이어서 보낸다', async () => {
  const { dir, start, ais, mine } = room(); postToInbox(dir, '#늦게 #꺼짐'); start(); await until(() => mine().some(c => c.say), '첫 말');
  postToInbox(dir, '잃으면 안 되는 말'); nowInbox(dir, listInbox(dir)[0].id); await until(() => loadState(dir).sent?.length, '보냄');
  await until(() => !loadState(dir).sent.length && listInbox(dir).length === 1, '되돌림'); await roomCommand(dir, { name: '중단', args: '' }); await until(() => !lockHolder(dir), '중단'); assert.equal(listInbox(dir)[0].text, '잃으면 안 되는 말');
  const b = room(); postToInbox(b.dir, '#늦게'); b.start(); await until(() => b.mine().some(c => c.say), '첫 말'); postToInbox(b.dir, '멈추기 전 말'); nowInbox(b.dir, listInbox(b.dir)[0].id); await until(() => loadState(b.dir).sent?.length, '보냄');
  await roomCommand(b.dir, { name: '중단', args: '' }); await until(() => b.mine().filter(c => c.say).at(-1).say.includes('멈추기 전 말') && b.ais().length && b.idleNow(), '이어서 보냄'); assert.deepEqual([talkOf(b.dir).filter(t => t === '멈추기 전 말').length, listInbox(b.dir), loadState(b.dir).sent], [1, [], []]); await releaseIdle(b.dir);
});
test('1:1 작업: 고치려고 꺼낸 2번은 1번이 먼저 떠났어도 그 일이 끝난 뒤에 보낸다', async () => {
  const { dir, start, ais, idleNow, mine } = room(); postToInbox(dir, '#일 #두번'); start(); await until(() => mine().some(c => c.say), '첫 말');
  const slot = { ahead: ['떠난 말'], mates: [], behind: [], next: null }; postToInbox(dir, '고친 말', slot); await until(() => ais().length === 2 && idleNow(), '두 답');
  assert.doesNotMatch(ais()[0], /고친 말/); assert.equal(talkOf(dir).at(-2), '고친 말');
});

test('1:1 작업: /명령은 앞에 아무것도 붙이지 않고 하나씩 보내고, 경로로 시작하는 말은 보통 말로 보낸다', async () => {
  const { dir, start, ais, idleNow, mine } = room(), said = () => mine().filter(c => c.say).map(c => c.say);
  postToInbox(dir, '하나'); start(); await until(() => ais().length === 1 && idleNow(), '첫 답');
  postToInbox(dir, '/compact 짧게'); postToInbox(dir, '둘'); postToInbox(dir, '/Users/가/나 봐줘');
  await until(() => ais().length >= 3 && idleNow(), '나머지 답');
  assert.equal(said()[1], '/compact 짧게'); assert.equal(said()[2], `${ko('tag.user')}\n둘`); assert.equal(said()[3], `${ko('tag.user')}\n/Users/가/나 봐줘`);
});

// [ST] /clear: 켜 둔 채 비운다 / 꺼져 있을 때 비운다 / 세션이 안 바뀌면 실패로 알리고 이어 간다. 비운 뒤 첫 말에는 앞 대화가 없고 규칙이 다시 간다
test('1:1 작업: /clear 뒤의 말에는 앞 대화가 없다. 켜 둔 AI는 끄지 않고, 목록에는 새 대화로 남는다', async () => {
  const { dir, start, ais, idleNow, mine } = room(), said = () => mine().filter(c => c.say).map(c => c.say), cleared = () => loadHistory(dir).filter(e => e.event === 'cleared');
  postToInbox(dir, '비밀은 파랑'); start(); await until(() => ais().length === 1 && idleNow(), '첫 답');
  postToInbox(dir, '/clear'); await until(() => cleared().length === 1 && idleNow(), '비움');
  assert.equal(said().at(-1), '/clear'); assert.equal(loadState(dir).members[0].sessionId, null);
  // 채널에는 앞 대화가 한 글자도 안 남고, 따로 새 파일로 있다
  assert.deepEqual(loadHistory(dir).map(e => e.event), ['cleared']); for (const f of ['history.jsonl', 'transcript.md']) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /파랑/);
  const { listPast, pastTurns } = await import('../lib/past.mjs'), old = () => listPast().filter(x => x.id.startsWith(`past:${basename(dir)}-`)), [was] = old(); assert.deepEqual([old().length, was.room, was.title, was.n], [1, '시험', '비밀은 파랑', 2]); assert.deepEqual(pastTurns(was.id).items.map(x => x.text), ['비밀은 파랑', '답']);
  const { roomInfo } = await import('../lib/dashboard.mjs'), r = roomInfo(basename(dir)); assert.deepEqual([r.status, r.unseen, r.title, r.reply.text], ['waiting', false, '시험', cleared()[0].text]);
  postToInbox(dir, '새 말'); await until(() => ais().length === 1 && idleNow(), '새 답');
  assert.match(said().at(-1), /새 말/); assert.doesNotMatch(said().at(-1), /파랑/); assert.match(said().at(-1), koRe('dbt.soFar'));
  assert.equal(new Set(mine().map(c => c.pid)).size, 1); assert.equal(loadState(dir).members[0].sessionId, 'S2');
});
test('1:1 작업: AI는 지금 제목을 알고, 바꾸자고 하면 바꾼다. 사용자가 바꾸면 다음 말에 한 번만 알린다', async () => {
  const { loadTitles, setTitle } = await import('../lib/titles.mjs'), { dir, start, ais, idleNow, mine } = room(), id = basename(dir), said = () => mine().filter(c => c.say).at(-1).say;
  const talk = async (t, n) => { postToInbox(dir, t); await until(() => ais().length === n && idleNow(), t); };
  postToInbox(dir, '하나'); start(); await until(() => ais().length === 1 && idleNow(), '첫 답'); assert.match(said(), promptRe('title', null, { title: '시험' })); assert.match(said(), /\[\[title: /);
  await talk('둘', 2); assert.doesNotMatch(said(), promptRe('title')); // 그대로면 다시 알리지 않는다
  setTitle(id, '오은영 선생님 상담방'); await talk('셋', 3); assert.match(said(), promptRe('title', null, { title: '오은영 선생님 상담방' })); assert.match(said(), /\[\[title: /); // 바꾸는 법도 같이 알린다. 새 제목만 알리면 못 바꾼다고 답했다
  await talk('#이름', 4); await until(() => loadTitles()[id]?.title === '하소연 방', '제목'); assert.equal(ais().at(-1), '바꿨습니다.'); assert.ok(loadHistory(dir).some(e => e.event === 'titled' && e.text.includes('하소연 방')));
  assert.equal(loadState(dir).title, '시험'); await talk('다섯', 5); assert.doesNotMatch(said(), promptRe('title')); // 스스로 바꾼 것은 이미 안다
});
test('임시 제목이면 AI가 한 번 짓는다: 지을 때까지 말마다 부탁하고, 지었거나 사용자가 바꿨으면 부탁하지 않는다', async () => {
  const { loadTitles, setTitle } = await import('../lib/titles.mjs'), ASK = promptRe('title', 'first'), auto = () => { const r = room(); writeFileSync(join(r.dir, 'state.json'), JSON.stringify({ ...loadState(r.dir), title: 'amber-otter', autoTitle: true })); return r; };
  const go = async (r, text, n) => { postToInbox(r.dir, text); if (n === 1) r.start(); await until(() => r.ais().length === n && r.idleNow(), text); return r.mine().filter(c => c.say).at(-1).say; };
  const a = auto(), id = basename(a.dir); assert.match(await go(a, '안녕', 1), ASK); assert.match(await go(a, '#이름 고쳐 줘', 2), ASK);
  await until(() => loadTitles()[id]?.title === '하소연 방', '제목'); assert.doesNotMatch(await go(a, '셋', 3), promptRe('title'));
  const b = auto(); setTitle(basename(b.dir), '내가 지은 이름'); const said = await go(b, '하나', 1); assert.doesNotMatch(said, ASK); assert.match(said, promptRe('title', 'asked'));
});
test('1:1 작업: 다른 대화를 기다리거나 시키는 줄은 떼어서 맡기고, 사용자 말 없이 열 번 주고받으면 멈춘다', async () => {
  const { dir, start, ais, idleNow, mine } = room(), box = join(root, 'relays'), left = () => existsSync(box) ? readdirSync(box).sort().map(f => JSON.parse(readFileSync(join(box, f), 'utf8'))) : [];
  const says = () => mine().filter(c => c.say).map(c => c.say); postToInbox(dir, '#맡김'); start(); await until(() => ais().length === 1 && idleNow(), '첫 답');
  assert.equal(ais()[0], '기다리겠습니다.'); assert.deepEqual(left(), [{ from: basename(dir), op: 'wait', to: '모델 방', text: '게임에 넣기' }, { from: basename(dir), op: 'tell', to: '모델 방', text: '커밋하고 합쳐 줘' }]);
  assert.match(says()[0], /\[\[wait: /);
  for (let i = 0; i < 10; i++) { postToInbox(dir, `[lycao] ${i} #맡김`); await until(() => ais().length === i + 2 && idleNow(), `주고받기 ${i}`); }
  assert.doesNotMatch(says().at(-1), /이어 일하기/); assert.equal(left().length, 20); assert.ok(loadHistory(dir).some(e => e.event === 'relay-stopped'));
  postToInbox(dir, '계속해 #맡김'); await until(() => ais().length === 12 && idleNow(), '사용자 말'); assert.equal(left().length, 22); rmSync(box, { recursive: true, force: true });
});
test('1:1 작업: 작업 폴더가 없어지면 다시 만들어 이어 가고, 만들 수 없으면 폴더가 없다고 알린다. 앞 대화와의 연결은 지우지 않는다', async () => {
  const W = await import('../lib/worktree.mjs'), { saveState } = await import('../lib/room.mjs'), { execFileSync } = await import('node:child_process'), src = join(tmp, 'folder-gone'); mkdirSync(src);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim(); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git(src, 'add', '-A'); git(src, 'commit', '-qm', 'i');
  const { dir, start, ais, idleNow, mine } = room(), wt = W.makeWorktree(src, basename(dir)); saveState(dir, { ...loadState(dir), cwd: wt.path, worktree: wt }); const evs = k => loadHistory(dir).filter(e => e.event === k), talk = async (t, n) => { postToInbox(dir, t); await until(() => ais().length === n && idleNow(), t); };
  start(); await talk('하나', 1); writeFileSync(join(wt.path, 'b.txt'), 'b'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-qm', 'b'); rmSync(wt.path, { recursive: true });
  await talk('둘', 2); assert.equal(readFileSync(join(wt.path, 'b.txt'), 'utf8'), 'b'); assert.equal(loadState(dir).worktree.branch, wt.branch); // 커밋한 것은 남는다
  assert.match(evs('reopened')[0].text, koRe('sys.reopenedKept')); const starts = mine().filter(c => c.start); assert.equal(starts.length, 2); assert.ok(starts[1].start.includes('S1')); assert.deepEqual([evs('retry').length, evs('session-reset').length], [0, 0]);
  // 브랜치도 없으면 원래 폴더의 지금 커밋에서 새 브랜치로. /clear로 와도 만든다
  rmSync(wt.path, { recursive: true }); git(src, 'worktree', 'prune'); git(src, 'branch', '-D', wt.branch); writeFileSync(join(src, 'c.txt'), 'c'); git(src, 'add', '-A'); git(src, 'commit', '-qm', 'c');
  postToInbox(dir, '/clear'); await until(() => evs('cleared').length === 1 && !lockHolder(dir), '비움'); assert.ok(existsSync(join(wt.path, 'c.txt'))); // 켜 둔 AI가 없으면 프로세스는 끝나고, 다음 말에 다시 뜬다
  const now = loadState(dir).worktree; assert.deepEqual([W.changes(now), W.commitsOf(now)], [[], 0]); assert.equal(git(wt.path, 'branch', '--show-current'), now.branch);
  start(); await talk('셋', 1); rmSync(wt.path, { recursive: true }); rmSync(src, { recursive: true });
  postToInbox(dir, '넷'); await until(() => loadHistory(dir).at(-1).kind === 'end' && !lockHolder(dir), '실패'); assert.match(loadHistory(dir).at(-1).text, koRe('err.cwdMissing')); assert.deepEqual([evs('retry').length, evs('session-reset').length, loadState(dir).members[0].sessionId], [0, 0, 'S1']);
});
test('1:1 작업: 커밋하지 않고 머지하자고 하면 버튼을 띄우지 않고 먼저 커밋하게 한다. 한 번만 돌려보내고, 또 그러면 까닭을 적고, 다 커밋했으면 바로 띄운다', async () => {
  const W = await import('../lib/worktree.mjs'), { saveState } = await import('../lib/room.mjs'), { execFileSync } = await import('node:child_process'), src = join(tmp, 'commit-first'); mkdirSync(src);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim(); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git(src, 'add', '-A'); git(src, 'commit', '-qm', 'i');
  writeFileSync(join(src, '하던것.txt'), '사용자'); // 가져온 그대로인 것은 세지 않는다
  const { dir, start, ais, idleNow, mine } = room(), wt = W.makeWorktree(src, basename(dir)); saveState(dir, { ...loadState(dir), cwd: wt.path, worktree: wt });
  const asks = () => loadHistory(dir).filter(e => e.kind === 'ai').map(e => e.merge?.title ?? null), told = () => loadHistory(dir).filter(e => e.kind === 'user' && e.text.startsWith('[lycao]')).map(e => e.text);
  writeFileSync(join(wt.path, 'b.txt'), 'b'); start(); postToInbox(dir, '하나 #머지');
  await until(() => ais().length === 2 && idleNow(), '돌려보냄'); assert.deepEqual(asks(), [null, null]); assert.equal(told().length, 1); assert.equal(loadHistory(dir).filter(e => e.event === 'merge-failed').length, 1);
  assert.match(told()[0], koRe('uncommitted.first', { n: 1 })); assert.match(told()[0], /b\.txt/); assert.doesNotMatch(told()[0], /하던것/);
  git(wt.path, 'add', 'b.txt'); git(wt.path, 'commit', '-qm', 'b'); postToInbox(dir, '둘 #머지');
  await until(() => ais().length === 3 && idleNow(), '커밋함'); assert.deepEqual([asks().at(-1), told().length], ['feat: b', 1]);
  assert.equal(mine().filter(c => c.say?.includes(ko('uncommitted.firstHow'))).length, 1);
});
// 새 요구 R7·R8: 끝난 표시(done)가 있고 작업 폴더가 없는 채널. branch = 같은 이름의 옛 브랜치(옛 커밋 b.txt)를 남긴다. 원래 폴더는 그 뒤에 c.txt를 커밋했다
async function doneRoom(name, done, { branch = false } = {}) {
  const W = await import('../lib/worktree.mjs'), { saveState } = await import('../lib/room.mjs'), { execFileSync } = await import('node:child_process'), src = join(tmp, name); mkdirSync(src);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  const commit = (cwd, f) => { writeFileSync(join(cwd, f), f); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', f); };
  git(src, 'init', '-q', '-b', 'main'); commit(src, 'a.txt');
  const r = room(), wt = W.makeWorktree(src, basename(r.dir)); commit(wt.path, 'b.txt');
  git(src, 'worktree', 'remove', '--force', wt.path); if (!branch) git(src, 'branch', '-D', wt.branch); commit(src, 'c.txt');
  const st = loadState(r.dir); st.members[0].sessionId = 'S1'; saveState(r.dir, { ...st, cwd: wt.path, worktree: { ...wt, done } });
  return { ...r, src, wt, git, evs: k => loadHistory(r.dir).filter(e => e.event === k) };
}
for (const [done, branch] of [['merged', false], ['merged', true], ['discarded', true]])
  test(`1:1 작업: ${done}로 끝난 채널(옛 브랜치 ${branch ? '있음' : '없음'})에 말을 걸면 원래 폴더의 지금 커밋으로 작업 폴더를 만들어 답하고, 다시 합칠 수 있다`, async () => {
    const r = await doneRoom(`done-${done}-${branch}`, done, { branch });
    postToInbox(r.dir, '이어서'); r.start(); await until(() => loadHistory(r.dir).some(e => e.kind === 'ai' || e.kind === 'end') && !isBusy(r.dir), '답');
    assert.deepEqual([r.ais(), r.evs('reopened').length], [['답'], 1], loadHistory(r.dir).at(-1).text);
    assert.doesNotMatch(r.evs('reopened')[0].text, /남아 있지 않/);
    const st = loadState(r.dir);
    assert.deepEqual([st.cwd, st.worktree.path, st.worktree.done, st.members[0].sessionId], [r.wt.path, r.wt.path, undefined, 'S1']);
    assert.equal(r.git(r.wt.path, 'rev-parse', 'HEAD'), r.git(r.src, 'rev-parse', 'HEAD'));
    assert.deepEqual([existsSync(join(r.wt.path, 'c.txt')), existsSync(join(r.wt.path, 'b.txt'))], [true, false]);
    assert.equal(r.git(r.wt.path, 'branch', '--show-current'), st.worktree.branch);
    const args = r.mine().find(c => c.start).start; assert.equal(args[args.indexOf('--resume') + 1], 'S1');
    assert.deepEqual([r.evs('retry').length, r.evs('session-reset').length], [0, 0]);
    writeFileSync(join(r.wt.path, 'd.txt'), 'd');
    const merged = await roomCommand(r.dir, { name: '머지', args: '', one: true, title: 'fix: d' });
    assert.deepEqual([merged.done, merged.closed], [true, undefined], merged.text);
    assert.deepEqual([existsSync(join(r.src, 'd.txt')), existsSync(join(r.src, 'b.txt'))], [true, false]);
    await releaseIdle(r.dir);
  });
test('1:1 작업: 끝난 채널에 /clear로 말을 걸어도 작업 폴더를 만든다', async () => {
  const r = await doneRoom('done-clear', 'merged');
  postToInbox(r.dir, '/clear'); r.start(); await until(() => r.evs('cleared').length === 1 && !isBusy(r.dir), '비움');
  assert.ok(existsSync(join(r.wt.path, 'c.txt'))); assert.equal(loadState(r.dir).worktree.done, undefined); assert.equal(loadHistory(r.dir).some(e => e.kind === 'end'), false);
  await releaseIdle(r.dir);
});
for (const [name, done, gone] of [['다른 채널이 이어받은(moved)', 'moved', false], ['원래 저장소가 없어진', 'merged', true]])
  test(`1:1 작업: ${name} 채널은 작업 폴더를 만들지 않고 없다고 알린다`, async () => {
    const r = await doneRoom(`done-no-${done}`, done);
    if (gone) rmSync(r.src, { recursive: true });
    postToInbox(r.dir, '이어서'); r.start(); await until(() => loadHistory(r.dir).some(e => e.kind === 'end') && !lockHolder(r.dir), '실패');
    assert.match(loadHistory(r.dir).at(-1).text, koRe('err.cwdMissing'));
    assert.deepEqual([existsSync(r.wt.path), r.ais(), r.evs('reopened').length, loadState(r.dir).worktree.done], [false, [], 0, done]);
  });
// 0.7: 2026-12-23 전에 옮겨 온 채널은 하던 폴더에서 바로 일하고 있었다
test('1:1 작업: 예전에 옮겨 온 채널은 다음 말에 자기 작업 폴더로 옮겨 이어 간다. 채널끼리 넘긴 것과 저장소가 아닌 것은 그대로 둔다', async () => {
  const { saveState } = await import('../lib/room.mjs'), { execFileSync } = await import('node:child_process'), src = join(tmp, 'moved-old'); mkdirSync(src);
  const git = (...a) => execFileSync('git', ['-C', src, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim(); git('init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git('add', '-A'); git('commit', '-qm', 'i'); writeFileSync(join(src, '하던것.txt'), 'x');
  const go = async (from, cwd, texts) => { const r = room(), st = loadState(r.dir); st.members[0].sessionId = 'S-old'; saveState(r.dir, { ...st, cwd, from }); let n = 0; for (const t of texts) { postToInbox(r.dir, t); if (!n) r.start(); await until(() => r.ais().length === n + 1 && r.idleNow(), t); n++; } return { ...r, st: loadState(r.dir), moved: loadHistory(r.dir).filter(e => e.event === 'adopted') }; };
  const a = await go({ chat: 'claude:x', file: '/x/S-old.jsonl' }, src, ['하나', '둘']);
  assert.equal(a.moved.length, 1); assert.equal(a.st.worktree.from, src); assert.equal(a.st.cwd, a.st.worktree.path); assert.ok(existsSync(join(a.st.cwd, '하던것.txt'))); assert.ok(existsSync(join(src, '하던것.txt')), '하던 폴더는 그대로');
  const start = a.mine().filter(c => c.start).at(-1).start; assert.ok(start.includes('S-old') && start.includes('--fork-session')); assert.equal(a.mine().filter(c => c.start).length, 1, '둘째 말에는 다시 옮기지 않는다'); assert.match(a.mine().find(c => c.say).say, new RegExp(`${src}[^]*${src}`));
  const b = await go({ chat: 'other-room', fresh: true, file: '/x/history.jsonl', start: 0 }, src, ['하나']); assert.deepEqual([b.moved.length, b.st.cwd, b.st.worktree ?? null], [0, src, null]);
  const plain = join(tmp, 'moved-plain'); mkdirSync(plain); const c = await go({ chat: 'claude:y' }, plain, ['하나']); assert.deepEqual([c.moved.length, c.st.cwd, c.st.from.stay], [0, plain, true]);
});
test('1:1 작업: AI가 꺼져 있을 때의 /clear도 비우고, 다음 말은 앞 세션을 잇지 않는다', async () => {
  const { dir, start, ais, mine } = room({ idle: 0 }), run = () => new Promise(r => start().on('close', r));
  postToInbox(dir, '비밀은 파랑'); await run(); postToInbox(dir, '/clear'); await run(); assert.equal(mine().filter(c => c.start).length, 1);
  postToInbox(dir, '새 말'); await run(); const last = mine().filter(c => c.start).at(-1).start; assert.equal(ais().length, 1); assert.ok(!last.includes('--resume')); assert.doesNotMatch(mine().at(-1).say ?? mine().findLast(c => c.say).say, /파랑/);
});
test('1:1 작업: 세션이 바뀌지 않으면 비웠다고 하지 않고 실패로 알린다', async () => {
  process.env.STUCK = '1'; const { dir, start, ais, idleNow } = room();
  postToInbox(dir, '하나'); start(); delete process.env.STUCK; await until(() => ais().length === 1 && idleNow(), '첫 답');
  postToInbox(dir, '/clear'); await until(() => loadHistory(dir).some(e => e.event === 'clear-failed') && idleNow(), '실패 알림');
  assert.equal(loadHistory(dir).some(e => e.event === 'cleared'), false); assert.equal(loadState(dir).members[0].sessionId, 'S1');
});
test('1:1 작업: 일하는 중의 /clear는 끼워 넣지 않고 그 일을 마친 뒤에 한다', async () => {
  const { dir, start, ais, idleNow } = room(); postToInbox(dir, '#일 #두번'); start(); await until(() => existsSync(join(dir, 'progress.json')), '일하는 중');
  postToInbox(dir, '/clear'); nowInbox(dir, listInbox(dir)[0].id); await until(() => loadHistory(dir).some(e => e.event === 'cleared') && idleNow(), '비움');
  assert.deepEqual(loadHistory(dir).map(e => e.event ?? e.kind).filter(k => ['user', 'ai', 'cleared'].includes(k)), ['cleared']); assert.equal(ais().length, 0);
  const { listPast } = await import('../lib/past.mjs'); assert.equal(listPast().find(x => x.id.startsWith(`past:${basename(dir)}-`)).n, 2); // 하던 일의 답까지 마친 뒤에 옮긴다
});

test('1:1 작업: Stop Hook이 답을 돌려보내도 앞의 답이 답으로 남고, Hook과 그다음 답이 차례로 나온다', async () => {
  const { dir, start, idleNow } = room(); postToInbox(dir, '#훅'); start();
  const seen = () => loadHistory(dir).filter(e => e.kind === 'ai' || e.event === 'hook');
  await until(() => seen().length === 3 && idleNow(), '두 답');
  assert.deepEqual(seen().map(e => e.why ?? e.text), ['진짜 답', '다시 봐', '이상 없습니다.']);
  assert.ok(seen().every(e => !e.steps), '답이 "한 일"에 접히지 않는다'); assert.notEqual(seen()[0].turn, seen()[2].turn);
});

test('1:1 작업: 뒤에서 도는 명령 하나를 끈다. AI는 켜 둔 채고, 이미 끝난 것은 끌 수 없다고 알린다', async () => {
  const { dir, start, idleNow, mine } = room(); postToInbox(dir, '#서버'); start(); await until(() => loadState(dir).tasks?.length === 1 && idleNow(), '뒤에서 도는 것');
  assert.throws(() => stopTask(dir, '없는 것')); stopTask(dir, 'b7'); await until(() => !loadState(dir).tasks.length, '꺼짐');
  assert.deepEqual(mine().filter(c => c.control?.subtype === 'stop_task').map(c => c.control.task_id), ['b7']); assert.throws(() => stopTask(dir, 'b7'), koRe('err.taskGone')); assert.ok(lockHolder(dir)); assert.equal(loadHistory(dir).some(e => e.event === 'task-failed'), false);
});

test('1:1 작업: 뒤에서 도는 명령이 있으면 켜 두는 시간이 지나도 끄지 않고, 스스로 깨어 일하는 동안 일하는 중으로 보이며 말도 끼워 넣는다', async () => {
  const { dir, start, idleNow } = room({ idle: 1000 }); postToInbox(dir, '#뒤에서'); start();
  const said = () => loadHistory(dir).filter(e => e.kind === 'ai').map(e => [e.turn, e.text]);
  await until(() => said().length === 1 && idleNow() && loadState(dir).tasks.length === 1, '뒤에서 도는 것'); assert.deepEqual(loadState(dir).tasks, [{ id: 'b1', what: '빌드', at: 5 }]); assert.ok(!isBusy(dir));
  await until(() => isBusy(dir) && existsSync(join(dir, 'progress.json')), '스스로 깸'); assert.equal(JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')).turn, 2);
  await until(() => JSON.parse(readFileSync(join(dir, 'progress.json'), 'utf8')).steps.length, '한 일');
  postToInbox(dir, '하나 더'); nowInbox(dir, listInbox(dir)[0].id);
  await until(() => said().length === 2 && !isBusy(dir), '스스로 한 답');
  assert.equal(said()[1][0], 2); assert.match(said()[1][1], /끝났습니다.*하나 더/s); assert.equal(loadHistory(dir).findLast(e => e.kind === 'ai').took, 2); // 1.8초 걸리는 일이다 assert.equal(loadState(dir).turn, 2); assert.deepEqual(loadState(dir).tasks, []);
  await until(() => !lockHolder(dir), '켜 두는 시간이 지나면 꺼진다');
});

test('생각: 요약을 받아 한 일과 함께 남기고 답에는 섞지 않는다. 그 옵션을 모르는 예전 CLI면 다음부터 빼고 켠다', async () => {
  const steps = [], s = open({ onStep: x => steps.push(x) }); assert.equal((await s.turn('#생각', 5000)).text, '답'); await s.close();
  assert.deepEqual(steps.filter(x => x.think).at(-1), { id: 't1', think: '먼저 셈한다' }); assert.deepEqual(steps.at(-1), { id: 't2', text: '답' });
  const log = stepLog(); for (const x of steps) log.put(x); assert.deepEqual(log.take('답'), { steps: [{ think: '먼저 셈한다' }] });
  await assert.rejects(open({ env: { OLD: '1' } }).turn('안녕', 5000), /unknown option/);
  const old = open({ env: { OLD: '1' } }); assert.match((await old.turn('안녕', 5000)).text, /답/); await old.close();
});

test('한 일: 말과 생각은 길어도 자르지 않고, 명령은 맨 앞의 cd 폴더를 뺀다', () => {
  const long = '가'.repeat(5000), l = stepLog(); l.put({ id: 'a', text: long }); l.put({ id: 'b', think: long }); l.put({ id: 'c', tool: 'Bash', input: { command: `cd ${'/긴폴더'.repeat(80)} && pnpm test` }, done: true });
  assert.deepEqual(l.take('답').steps, [{ text: long }, { think: long }, { tool: 'run', what: 'pnpm test' }]);
  for (const [t, want] of [['cd "/a b/c"; ls', 'ls'], ["cd '/a b' && ls", 'ls'], ['cd /a\\ b && ls', 'ls'], ['cd ~/x\nls -a', 'ls -a'], ['cd /a && cd b && ls', 'cd b && ls'],
    ['cd /a', 'cd /a'], ['cd /a || ls', 'cd /a || ls'], ['cdk deploy && ls', 'cdk deploy && ls'], ['ls && cd /a && ls', 'ls && cd /a && ls'], ['cd $(git root) && ls', 'cd $(git root) && ls']]) assert.equal(bareCommand(t), want, t);
});
test('1:1 작업: 멈추면 기다리던 말이 바로 나가고, AI에게 넣었지만 아직 읽지 않은 말도 사라지지 않고 답을 받는다', async () => {
  const { dir, start, ais, mine } = room(); postToInbox(dir, '#늦게'); start(); await until(() => isBusy(dir) && existsSync(join(dir, 'progress.json')), '시작');
  setWhen('end'); postToInbox(dir, '기다리던 말'); const r = await roomCommand(dir, { name: '중단', args: '' }); setWhen('gap'); assert.match(r.text, koRe('eng.stopNext', { n: 1 }));
  await until(() => ais().length === 1, '이어서 온 답'); assert.match(mine().filter(c => c.say).at(-1).say, /기다리던 말/); assert.deepEqual(listInbox(dir), []); assert.equal(loadHistory(dir).filter(e => e.status === 'aborted').length, 1);
  postToInbox(dir, '#늦게'); await until(() => isBusy(dir) && existsSync(join(dir, 'progress.json')) && mine().filter(c => c.say?.includes('#늦게')).length === 2, '다시 시작');
  postToInbox(dir, '안 읽은 말'); nowInbox(dir, listInbox(dir)[0].id); await until(() => loadState(dir).sent?.length || loadHistory(dir).some(e => e.text === '안 읽은 말'), '넣음'); await roomCommand(dir, { name: '중단', args: '' });
  await until(() => ais().length === 2, '안 읽은 말의 답'); const h = loadHistory(dir), at = h.findLastIndex(e => e.text === '안 읽은 말'); assert.ok(at > h.findLastIndex(e => e.status === 'aborted'), '멈춘 뒤에 나갔다'); assert.equal(h.filter(e => e.text === '안 읽은 말').length, 1);
  await releaseIdle(dir);
});

test('1:1 작업: 답하는 중에 /clear를 지금 보내면 답을 기다리지 않고 멈춘 뒤 바로 비운다', async () => {
  const { sendNow } = await import('../lib/runner.mjs'), { dir, start, mine } = room(); postToInbox(dir, '#멈춤'); start(); await until(() => isBusy(dir) && mine().some(c => c.say), '시작');
  postToInbox(dir, '/clear'); sendNow(dir, listInbox(dir)[0].id); await until(() => loadHistory(dir).some(e => e.event === 'cleared') && !isBusy(dir), '비움');
  assert.deepEqual([listInbox(dir), loadHistory(dir).map(e => e.event)], [[], ['cleared']]); await releaseIdle(dir);
});

test('압축: 직접 친 /compact는 명령을 실행했다는 답 대신 압축 완료 줄로 남고, 목록에서는 답이 끝난 대화다', async () => {
  const { dir, start, idleNow } = room(); postToInbox(dir, '하나'); start(); await until(() => idleNow() && loadHistory(dir).some(e => e.kind === 'ai'), '첫 답');
  postToInbox(dir, '/compact'); assert.ok(await until(() => loadState(dir).packing, '압축하는 중')); const got = await until(() => loadHistory(dir).find(e => e.event === 'compacted'), '압축'); assert.equal(loadState(dir).packing, null); await until(idleNow, '쉼');
  assert.deepEqual([got.from, got.to, got.asked, got.auto, got.text], [333000, 20000, true, undefined, `${ko('sys.packDone')} 333k → 20k`]); assert.equal(loadHistory(dir).filter(e => e.kind === 'ai').length, 1);
  const { roomInfo } = await import('../lib/dashboard.mjs'); assert.equal(roomInfo(basename(dir)).status, 'waiting'); await releaseIdle(dir);
});
test('압축: 쉬는 동안 맡긴 것은 자동으로 적고, 끝나면 AI를 끄고, 같은 답에 두 번 하지 않는다', async () => {
  const { dir, start, idleNow, mine } = room(); postToInbox(dir, '하나'); start(); await until(() => idleNow() && loadHistory(dir).some(e => e.kind === 'ai'), '첫 답');
  postTask(dir, { op: 'compact', at: 7 }); const got = await until(() => loadHistory(dir).find(e => e.event === 'compacted'), '압축'); assert.deepEqual([got.auto, got.idle, got.text], [true, 54, `${ko('sys.packAuto')} 333k → 20k`]);
  await until(() => !lockHolder(dir), '꺼짐'); const st = loadState(dir); assert.deepEqual([st.idleTried, st.compacting, st.status, loadHistory(dir).some(e => e.kind === 'user' && e.text === '/compact')], [7, false, 'idle', false]);
  const n = mine().length; postTask(dir, { op: 'compact', at: 7 }); start(); await until(() => !hasTask(dir) && !lockHolder(dir), '넘김'); assert.equal(mine().length, n);
});
test('압축: 줄일 것이 없다는 답은 직접 쳤을 때만 보인다', async () => {
  process.env.SHORT = '1';
  try {
    const { dir, start, idleNow } = room(); postToInbox(dir, '/compact'); start(); await until(() => idleNow() && loadHistory(dir).some(e => e.kind === 'ai'), '답'); assert.match(loadHistory(dir).findLast(e => e.kind === 'ai').text, /Not enough/);
    const n = loadHistory(dir).length; postTask(dir, { op: 'compact', at: 7 }); await until(() => !lockHolder(dir), '꺼짐'); assert.deepEqual([loadHistory(dir).length, loadState(dir).idleTried], [n, 7]);
  } finally { delete process.env.SHORT; }
});

// 새 세션에 앞 대화를 넘긴다. 근거: 사용자 요구(2026-12-26) "압축할 때처럼 요약본을 보낸다. 다 보내지 않는다"
const longTalk = dir => { const h = loadHistory(dir); for (let i = 1; i <= 30; i++) { appendHistory(dir, h, { kind: 'user', text: `물음${i}끝 ${'가'.repeat(300)}` }); appendHistory(dir, h, { kind: 'ai', id: 'claude', label: 'Claude', text: `대답${i}끝 ${'나'.repeat(300)}` }); } };
test('1:1 작업: 새 세션에는 앞 대화의 요약과 마지막에 주고받은 말만 준다. 요약은 한 번만 만들고, 못 만들어도 다 보내지 않는다', async () => {
  const says = r => r.mine().filter(c => c.say).map(c => c.say), sums = r => calls().filter(c => c.sum?.includes('물음1끝'));
  const a = room(); longTalk(a.dir); const before = sums().length; postToInbox(a.dir, '이어서 해'); a.start(); await until(() => a.ais().length === 31 && a.idleNow(), '요약 받고 답');
  const first = says(a)[0]; for (const w of ['줄인 것', '물음30끝', '대답30끝', '이어서 해', join(a.dir, 'history.jsonl')]) assert.ok(first.includes(w), w); for (const w of ['물음1끝', '대답29끝']) assert.ok(!first.includes(w), w);
  assert.equal(sums().length, before + 1); const e = loadHistory(a.dir).filter(x => x.event === 'summary'); assert.deepEqual([e.length, e[0].summary, e[0].usage.input], [1, '줄인 것', 70]); assert.equal(loadState(a.dir).packing, null);
  postToInbox(a.dir, '둘째 말'); await until(() => a.ais().length === 32 && a.idleNow(), '둘째 답'); assert.ok(!says(a)[1].includes('줄인 것') && !says(a)[1].includes('물음30끝')); assert.equal(sums().length, before + 1);
  process.env.NOSUM = '1'; const b = room(); longTalk(b.dir); postToInbox(b.dir, '이어서 해'); b.start(); delete process.env.NOSUM; await until(() => b.ais().length === 31 && b.idleNow(), '요약 없이 답');
  assert.ok(says(b)[0].includes('물음30끝') && says(b)[0].includes('이어서 해') && !says(b)[0].includes('물음1끝')); assert.ok(Buffer.byteLength(says(b)[0]) < 40_000); assert.equal(loadHistory(b.dir).filter(x => x.event === 'summary-fail').length, 1);
});
