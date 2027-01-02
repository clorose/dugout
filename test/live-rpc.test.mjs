// 켜 둔 Codex(app-server)와 Antigravity(acp): 권한이 그 CLI의 값으로 바뀌는지, 묻는 것을 누가 정하는지 (lib/codex-live.mjs, lib/agy-live.mjs)
// 기대값의 근거: README "1:1 작업"의 권한 표, 2026-12-22에 실제 CLI로 확인한 것
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyDb, stepOf } from './_agy-db.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-rpc-'))), bin = join(tmp, 'ai'), LOG = join(tmp, 'log');
process.env.LYCAO_ROOT = join(tmp, 'root'); // 켠 대화를 적는 폴더 (lib/own.mjs)
const { ko, koRe } = await import('./_ko.mjs'), { openCodex } = await import('../lib/codex-live.mjs'), { openAgy } = await import('../lib/agy-live.mjs'), { openClaude } = await import('../lib/claude-live.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const AGY = process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); // 진짜 Antigravity 대화를 읽지 않는다
// "실행"이 든 말이면 명령을 돌려도 되는지 묻고 결과를 답한다
writeFileSync(bin, `#!/usr/bin/env node
require(${JSON.stringify(fileURLToPath(new URL('_live-cli.cjs', import.meta.url)))})(process.argv.slice(2), async ({ prompt, ask }) => /^(두고 )?호출 /.test(prompt) ? (require('fs').appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ askedAt: Date.now() }) + '\\n'), prompt.startsWith('두고 ') ? (ask('Bash', { command: 'rm x', callId: prompt.split(' ')[2] }), await new Promise(r => setTimeout(r, 200)), '그만둠') : await ask('Bash', { command: 'rm x', callId: prompt.split(' ')[1] }) ? '했음' : '못 함') : prompt === '물어봐' ? await ask('AskUserQuestion', { questions: [{ question: '점심?', options: ['밥', '빵'] }, { question: '토핑?', multiSelect: true, options: ['치즈', '파', '김'] }] }) : prompt.startsWith('쓰기 ') ? (await ask('Write', { path: prompt.slice(3), file_path: prompt.slice(3) }) ? '했음' : '못 함') : prompt.includes('실행') ? (await ask('Bash', { command: 'rm x' }) ? '했음' : '못 함') : '답',
  n => require('fs').appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(n) + '\\n'));
`, { mode: 0o755 });
const notes = () => readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const start = () => writeFileSync(LOG, '');

test('Codex: 권한과 모델을 차례마다 넘기고, 기본 모델로 돌아가면 설정의 모델을 넘긴다. 이어 연 스레드의 사용량은 이번 차례 것만 센다', async () => {
  start();
  const s = openCodex({ bin, cwd: tmp, sessionId: 'T9', perm: 'read', model: 'gpt-x@high', defaults: () => ({ model: 'gpt-base', effort: 'low' }) }), rows = [];
  const r = await s.turn('안녕', 5000); assert.deepEqual([r.text, r.sessionId, r.usage], ['답', 'T9', { model: 'gpt-x', input: 900, cached: 0, output: 60, effort: 'high' }]);
  for (const perm of ['ask', 'edit', 'auto', 'full']) { await s.set({ perm, model: null }); assert.equal((await s.turn('안녕', 5000)).usage.input, 900); }
  for (const n of notes().filter(n => n.method === 'turn/start')) rows.push([n.model, n.effort, n.approvalPolicy, n.approvalsReviewer, n.sandboxPolicy.type]);
  assert.deepEqual(rows, [['gpt-x', 'high', 'never', 'user', 'readOnly'], ['gpt-base', 'low', 'on-request', 'user', 'readOnly'], ['gpt-base', 'low', 'on-request', 'user', 'workspaceWrite'], ['gpt-base', 'low', 'on-request', 'auto_review', 'workspaceWrite'], ['gpt-base', 'low', 'never', 'user', 'dangerFullAccess']]);
  assert.deepEqual(notes().filter(n => /^thread/.test(n.method)).map(n => n.method), ['thread/resume'], '스레드는 하나'); await s.close();
});

test('Codex: 명령 직전의 훅이 걸리지 않으면 lycao를 거치지 않고 실행되는 권한을 쓰지 않는다', async () => {
  start(); const s = openCodex({ bin, cwd: tmp, perm: 'auto', env: { LYCAO_FAKE_NO_HOOK: '1' } }); await s.turn('안녕', 5000); await s.set({ perm: 'full' }); await s.turn('안녕', 5000);
  assert.deepEqual(notes().filter(n => n.method === 'turn/start').map(n => [n.approvalPolicy, n.approvalsReviewer]), [['on-request', 'user'], ['untrusted', 'user']]); await s.close();
});

// 근거: 2026-12-24·26에 agy 1.6.3과 주고받은 줄. 일하는 중에 말을 하나 더 보내면 앞의 것이 거기서 끝나고 뒤의 것이 이어받는다
test('Antigravity: 생각이 한 일에 오고, 일하는 중에 넣은 말을 읽고 답한다. 쓴 양은 둘을 더한다', async () => {
  const agy = join(tmp, 'agy-push'); writeFileSync(agy, `#!/usr/bin/env node
const out = o => console.log(JSON.stringify({ jsonrpc: '2.0', ...o })), up = (sessionUpdate, text) => out({ method: 'session/update', params: { sessionId: 'S', update: { sessionUpdate, content: { type: 'text', text } } } }); let first = null;
const end = id => out({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10 } } });
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (e.method === 'session/new') return out({ id: e.id, result: { sessionId: 'S', configOptions: [{ id: 'model', currentValue: 'g' }] } });
  if (e.method !== 'session/prompt') return e.id != null && out({ id: e.id, result: {} });
  if (first == null) { first = e.id; up('agent_thought_chunk', '먼저 '); up('agent_thought_chunk', '셈한다'); return up('agent_message_chunk', '세는 중'); }
  end(first); up('agent_message_chunk', '들었다: ' + e.params.prompt[0].text); end(e.id); });
`, { mode: 0o755 });
  const steps = []; let read = 0, go; const s = openAgy({ bin: agy, cwd: tmp, perm: 'read', onStep: x => { steps.push(x); if (x.text) go?.(); } });
  const begun = new Promise(r => { go = r; }), turn = s.turn('세어 줘', 5000); await begun; await s.push('바나나도', () => read++);
  const r = await turn; assert.deepEqual([r.text, r.usage.input, r.usage.output, read], ['들었다: 바나나도', 200, 20, 1]);
  assert.equal(steps.findLast(x => x.think)?.think, '먼저 셈한다'); await s.close();
});

test('Antigravity: 모드와 모델을 신호로 바꾸고, 기본 모델로 돌아가면 처음 모델을 넘긴다', async () => {
  start();
  const s = openAgy({ bin, cwd: tmp, perm: 'read', model: 'gemini-x' });
  assert.equal((await s.turn('안녕', 5000)).usage.model, 'gemini-x');
  for (const perm of ['ask', 'edit', 'auto', 'full']) await s.set({ perm });
  await s.set({ model: null }); assert.equal((await s.turn('안녕', 5000)).usage.model, 'gemini-fake');
  assert.deepEqual(notes().filter(n => n.modeId || n.configId).map(n => n.modeId ?? n.value), ['gemini-x', 'plan', 'default', 'accept-edits', 'auto', 'gemini-fake']);
  assert.equal(notes().filter(n => n.method === 'session/new').length, 1); await s.close();
});

for (const [name, open] of [['Codex', openCodex], ['Antigravity', openAgy]]) test(`${name}: 읽기만은 묻지 않고 거절, 전체 액세스는 묻지 않고 허락, 나머지는 사용자가 정한다`, async () => {
  const asks = []; let yes = true; const s = open({ bin, cwd: tmp, perm: 'read', onAsk: q => { asks.push([q.tool, q.input.command]); setTimeout(() => s.answer(q.id, yes), 500); } });
  assert.equal((await s.turn('실행', 5000)).text, '못 함'); await s.set({ perm: 'full' }); assert.equal((await s.turn('실행', 5000)).text, '했음'); assert.deepEqual(asks, []);
  await s.set({ perm: 'edit' }); assert.equal((await s.turn('실행', 300)).text, '했음', '기다리는 시간은 세지 않는다'); yes = false; assert.equal((await s.turn('실행', 5000)).text, '못 함');
  assert.deepEqual(asks, [['Bash', 'rm x'], ['Bash', 'rm x']]); await s.close(); assert.equal(s.alive, false); await assert.rejects(s.turn('또', 1000));
});

for (const [name, open] of [['Claude', openClaude], ['Codex', openCodex], ['Antigravity', openAgy]]) test(`${name}: 승인 요청에서 답에 띄울 폴더(visuals)에 쓰는 것만 묻지 않는다. 읽기만이면 거기도 쓰지 못한다`, async () => {
  const visuals = join(tmp, `vis-${name}`); mkdirSync(visuals); const asks = [], s = open({ bin, cwd: tmp, perm: 'ask', visuals, onAsk: q => { asks.push(q.tool); s.answer(q.id, false); } });
  assert.equal((await s.turn(`쓰기 ${join(visuals, 'a.html')}`, 5000)).text, '했음'); assert.deepEqual(asks, []);
  for (const f of [join(tmp, 'b.html'), join(visuals, '..', 'c.html')]) assert.equal((await s.turn(`쓰기 ${f}`, 5000)).text, '못 함'); assert.equal((await s.turn('실행', 5000)).text, '못 함'); assert.equal(asks.length, 3);
  await s.set({ perm: 'read' }); assert.equal((await s.turn(`쓰기 ${join(visuals, 'a.html')}`, 5000)).text, '못 함'); assert.equal(asks.length, 3); await s.close();
});

for (const [name, open, picked, said, none] of [
  ['Codex', openCodex, '점심? → 빵\n토핑? → 치즈, 김', '둘 다 싫어', null],
  ['Antigravity', openAgy, '{"action":"accept","content":{"q1":"2","q2":["1","3"]}}', '{"action":"accept","content":{"q1_other":"둘 다 싫어","q2_other":"둘 다 싫어"}}', '{"action":"decline"}'],
]) test(`${name}: 선택지로 물으면 어떤 권한이든 사용자에게 오고, 고른 것이나 쓴 말이 그대로 간다. 기다리는 중에 권한을 바꿔도 대신 답하지 않는다`, async () => {
  let how; const asks = [], s = open({ bin, cwd: tmp, perm: 'read', onAsk: q => { asks.push(q); setTimeout(async () => { await s.set({ perm: 'full' }); assert.equal(s.answer(q.id, ...how), true); }, 50); } });
  how = [true, { answers: { '점심?': '빵', '토핑?': '치즈, 김' } }]; assert.equal((await s.turn('물어봐', 5000)).text, picked);
  assert.equal(asks[0].tool, 'AskUserQuestion'); assert.deepEqual(asks[0].input.questions.map(q => [q.question, q.options.map(o => o.label)]), [['점심?', ['밥', '빵']], ['토핑?', ['치즈', '파', '김']]]);
  await s.set({ perm: 'edit' }); how = [false, { text: '둘 다 싫어' }]; assert.equal((await s.turn('물어봐', 5000)).text, said);
  if (none) { how = [false]; assert.equal((await s.turn('물어봐', 5000)).text, none); }
  await s.close();
});

// 근거: 2026-12-26에 실제 CLI로 확인. 물은 뒤에 권한을 바꿔도 AI는 그 물음을 다시 판단하지 않고, Codex와 agy는 다음 말부터 새 권한을 쓴다
test('Claude: 허락을 기다리는 중에 대신 승인으로 바꾸면 창을 거두고, 다시 하라고 돌려보낸다', async () => {
  start(); const gone = [], s = openClaude({ bin, cwd: tmp, perm: 'ask', onAsk: async q => { await s.set({ perm: 'auto' }); assert.equal(s.answer(q.id, true), false, '이미 거뒀다'); }, onAskGone: id => gone.push(id) });
  await s.turn('실행', 5000); assert.equal(gone.length, 1); const a = notes().find(n => n.answered).answered;
  assert.equal(a.behavior, 'deny', '허락도 대신 하지 않는다'); assert.match(a.message, koRe('sys.askAgainAi')); await s.close();
});

for (const [name, open, kind] of [['Codex', openCodex, 'codex'], ['Antigravity', openAgy, 'agy']]) test(`${name}: 일하는 중에 대신 승인으로 바꾸면 묻던 것을 거두고 새 권한으로 이어서 하게 한다. 사용자에게 다시 묻지 않는다`, async () => {
  const f = join(tmp, `again-${kind}`); writeFileSync(f, `#!/usr/bin/env node
const out = o => console.log(JSON.stringify({ jsonrpc: '2.0', ...o })), log = o => require('fs').appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(o) + '\\n'); let open = null, n = 0, mode = null;
const T = { threadId: 'T' }, cx = (method, p) => out({ method, params: { ...T, ...p } }), ask = id => ${JSON.stringify(kind)} === 'codex' ? out({ id, method: 'item/commandExecution/requestApproval', params: { ...T, command: 'x' } }) : out({ id, method: 'session/request_permission', params: { toolCall: { kind: 'execute', rawInput: { CommandLine: 'x' } }, options: [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] } });
const use = () => cx('thread/tokenUsage/updated', { turnId: 'u' + n, tokenUsage: { total: { inputTokens: 100 * n, cachedInputTokens: 0, outputTokens: 10 * n }, last: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 } } });
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l); if (!e.method || e.id == null) return; const ok = result => out({ id: e.id, result });
  if (e.method === 'thread/start') return ok({ thread: { id: 'T' }, sandbox: { type: 'workspaceWrite', writableRoots: [] } });
  if (e.method === 'hooks/list') return ok({ data: [{ hooks: [{ key: '/<session-flags>/config.toml:pre_tool_use:0:0', command: JSON.parse(process.argv.find(a => a.startsWith('hooks.PreToolUse=')).match(/command=("[^"]*")/)[1]), enabled: true, trustStatus: 'trusted' }] }] });
  if (e.method === 'session/new') return ok({ sessionId: 'S', configOptions: [] });
  if (e.method === 'session/set_mode') mode = e.params.modeId;
  if (e.method === 'turn/interrupt') { ok({}); use(); return cx('turn/completed', { turn: { id: 'u' + n, status: 'interrupted' } }); }
  if (e.method === 'turn/start') { ok({}); n++; log({ text: e.params.input[0].text, mode: e.params.approvalsReviewer }); cx('turn/started', { turn: { id: 'u' + n } }); if (n === 1) { ask('a1'); return ask('a2'); } cx('item/completed', { item: { type: 'agentMessage', id: 'm', phase: 'final_answer', text: '이어서 했음' } }); use(); return cx('turn/completed', { turn: { id: 'u' + n, status: 'completed' } }); }
  if (e.method === 'session/prompt') { n++; log({ text: e.params.prompt[0].text, mode }); if (n === 1) { open = e.id; ask('a1'); return ask('a2'); } out({ method: 'session/update', params: { sessionId: 'S', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '이어서 했음' } } } }); return ok({ usage: { inputTokens: 100, outputTokens: 10 } }); }
  ok({}); }).on('line', l => { const e = JSON.parse(l); if (e.method === 'session/cancel' && open != null) { out({ id: open, result: { stopReason: 'cancelled', usage: { inputTokens: 100, outputTokens: 10 } } }); open = null; } });
`, { mode: 0o755 });
  start(); const gone = [], asks = []; let set = false; const s = open({ bin: f, cwd: tmp, perm: 'edit', onAsk: q => { asks.push(q.id); if (!set) { set = true; s.set({ perm: 'auto' }); } }, onAskGone: id => gone.push(id) });
  const r = await s.turn('처음 시킨 일', 5000); assert.deepEqual([r.text, r.usage.input, r.usage.output], ['이어서 했음', 200, 20], '끊은 것까지 쓴 양에 넣는다');
  const l = notes(); assert.deepEqual([l.length, l[0].text], [2, '처음 시킨 일']); assert.match(l[1].text, koRe('sys.askAgainAi')); assert.equal(l[1].mode, kind === 'codex' ? 'auto_review' : 'auto');
  assert.ok(asks.every(id => gone.includes(id)), '떠 있던 창은 모두 사라진다'); await s.close();
});

// 근거: 요구사항 '대신 승인'의 허락 까닭. agy의 요청에는 까닭이 없어 대화 DB에서 toolCallId로 찾는다
const askedAt = () => existsSync(LOG) ? +(readFileSync(LOG, 'utf8').match(/"askedAt":(\d+)/)?.[1] ?? 0) : 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const judged = (sessionId, ...steps) => { const d = agyDb(AGY, sessionId); d.add(...steps); d.db.close(); };

test('Antigravity: 대신 승인에서 물으면 대화 DB의 까닭을 said로 넘기고, 못 찾아도 허락 요청은 사용자에게 온다', async t => {
  // [L1·EP] [L2·EP]
  judged('why-auto', stepOf('call-7', [['ask', '작업 폴더의 파일을 지웁니다']]));
  const asks = [], s = openAgy({ bin, cwd: tmp, sessionId: 'why-auto', perm: 'auto', onAsk: q => { asks.push(q); s.answer(q.id, true); } }); t.after(() => s.kill());
  assert.equal((await s.turn('호출 call-7', 5000)).text, '했음'); assert.equal((await s.turn('호출 call-unknown', 5000)).text, '했음');
  assert.deepEqual(asks.map(q => [q.tool, q.input.command, q.said || null]), [['Bash', 'rm x', '작업 폴더의 파일을 지웁니다'], ['Bash', 'rm x', null]]); await s.close();
});

test('Antigravity: 대신 승인이 아니면 대화 DB를 보지 않고 바로 묻는다', async t => {
  // [L3·Neg] 까닭이 적혀 있어도 넘기지 않고, 적혀 있지 않아도 다시 보느라(100ms x 10) 늦어지지 않는다
  judged('why-manual', stepOf('call-7', [['ask', '보면 안 되는 까닭']]));
  for (const perm of ['ask', 'edit']) for (const call of ['call-7', 'call-unknown']) {
    start(); const asks = [], s = openAgy({ bin, cwd: tmp, sessionId: 'why-manual', perm, onAsk: q => { asks.push([q.said ?? null, Date.now() - askedAt() < 600]); s.answer(q.id, true); } }); t.after(() => s.kill());
    assert.equal((await s.turn(`호출 ${call}`, 5000)).text, '했음'); assert.deepEqual(asks, [[null, true]], `${perm} ${call}`); await s.close();
  }
});

test('Antigravity: 까닭을 찾는 사이에 전체 액세스로 바꾸거나 차례가 끝나면 사용자에게 묻지 않는다', async t => {
  // [ST] [Seq] 까닭이 없는 호출이라 찾는 데 1초쯤 걸린다
  judged('why-gone', stepOf('call-7', [['ask', '다른 호출의 까닭']])); start(); const asks = [], s = openAgy({ bin, cwd: tmp, sessionId: 'why-gone', perm: 'auto', onAsk: q => asks.push(q) }); t.after(() => s.kill());
  const full = s.turn('호출 call-unknown', 5000); while (!askedAt()) await sleep(20);
  await sleep(150); await s.set({ perm: 'full' }); assert.equal((await full).text, '했음'); await sleep(1300); assert.deepEqual(asks, [], '전체 액세스');
  await s.set({ perm: 'auto' }); assert.equal((await s.turn('두고 호출 call-unknown', 5000)).text, '그만둠'); await sleep(1300); assert.deepEqual(asks, [], '끝난 차례'); await s.close();
});

test('Antigravity: 프로세스가 재시작되어 같은 JSON-RPC rid가 와도 권한 요청 ID는 서로 겹치지 않는다', async t => {
  const ids = [];
  for (let n = 0; n < 2; n++) {
    const s = openAgy({ bin, cwd: tmp, perm: 'ask', onAsk: q => { ids.push(q.id); s.answer(q.id, true); } }); t.after(() => s.kill());
    assert.equal((await s.turn('호출 call-7', 5000)).text, '했음'); await s.close();
  }
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

// 근거: 2026-12-31에 codex 0.179.0, agy 1.6.6이 /compact에 보낸 줄
for (const [name, open, kind] of [['Codex', openCodex, 'codex'], ['Antigravity', openAgy, 'agy']]) test(`${name}: /compact를 하면 압축하는 중과 압축했다는 것, 압축 전 크기를 알린다. 실패하면 압축했다고 하지 않는다`, async () => {
  const f = join(tmp, `pack-${kind}`); writeFileSync(f, `#!/usr/bin/env node
const out = o => console.log(JSON.stringify({ jsonrpc: '2.0', ...o })), cx = (method, p) => out({ method, params: { threadId: 'T', ...p } }), up = update => out({ method: 'session/update', params: { sessionId: 'S', update } }); let n = 0, packs = 0;
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l); if (!e.method || e.id == null) return; const ok = result => out({ id: e.id, result }), begin = () => { ok({}); n++; cx('turn/started', { turn: { id: 'u' + n } }); }, end = status => cx('turn/completed', { turn: { id: 'u' + n, status, error: status === 'failed' ? { message: 'x' } : null } });
  if (e.method === 'thread/start') return ok({ thread: { id: 'T' }, sandbox: { type: 'workspaceWrite', writableRoots: [] } });
  if (e.method === 'session/new') return ok({ sessionId: 'S', configOptions: [] });
  if (e.method === 'turn/start') { begin(); cx('item/completed', { item: { type: 'agentMessage', id: 'm', phase: 'final_answer', text: '답' } }); cx('thread/tokenUsage/updated', { turnId: 'u' + n, tokenUsage: { total: { inputTokens: 210000 }, last: { inputTokens: 210000 } } }); return end('completed'); }
  if (e.method === 'thread/compact/start') { begin(); cx('item/started', { item: { type: 'contextCompaction', id: 'c' } }); if (++packs > 1) return end('failed'); cx('item/completed', { item: { type: 'contextCompaction', id: 'c' } }); return end('completed'); }
  if (e.method === 'session/prompt') { const pack = e.params.prompt[0].text === '/compact'; if (pack && ++packs > 1) return out({ id: e.id, error: { code: 1, message: 'x' } }); if (!pack) up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '답' } }); up({ sessionUpdate: 'usage_update', used: pack ? 212000 : 210000 }); return ok({ stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } }); }
  ok({}); });
`, { mode: 0o755 });
  const got = [], s = open({ bin: f, cwd: tmp, perm: 'read', onPacking: on => got.at(-1) !== on && got.push(on), onCompact: x => got.push(x) });
  await s.turn('안녕', 5000); got.length = 0; await s.turn('/compact', 5000); assert.deepEqual(got.filter(x => typeof x === 'object'), [{ from: 210000, to: null }]); assert.deepEqual([got[0], got.findLast(x => typeof x === 'boolean')], [true, false]);
  await s.turn('안녕', 5000); got.length = 0; await assert.rejects(s.turn('/compact', 5000)); assert.deepEqual(got, [true, false]); await s.close();
});

// 근거: 2026-12-31에 codex 0.179.0으로 확인. never면 명령을 묻지 않아 직접 하는 푸시를 막지 못하고, untrusted면 명령·파일·MCP 도구를 모두 묻는다
test('Codex 전체 액세스: 직접 하는 머지·푸시만 거절하고, 하위 에이전트와 MCP 도구를 포함한 나머지는 사용자에게 묻지 않고 허락한다', async () => {
  const cli = join(tmp, 'codex-full'), out = join(tmp, 'codex-full.log'); writeFileSync(out, '');
  writeFileSync(cli, `#!/usr/bin/env node
const put = o => console.log(JSON.stringify(o)), log = o => require('fs').appendFileSync(${JSON.stringify(out)}, JSON.stringify(o) + '\\n'); let left = 5;
const cmd = (id, threadId, command) => put({ id, method: 'item/commandExecution/requestApproval', params: { threadId, turnId: 'u', itemId: id, command, cwd: ${JSON.stringify(tmp)} } });
const mcp = (id, _meta) => put({ id, method: 'mcpServer/elicitation/request', params: { threadId: 'T', turnId: 'u', serverName: 'toy', mode: 'form', _meta, message: '?', requestedSchema: { type: 'object', properties: {} } } });
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (!e.method) { log([e.id, e.result?.decision ?? e.result?.action ?? 'error']); if (!--left) put({ method: 'turn/completed', params: { threadId: 'T', turn: { id: 'u', status: 'completed' } } }); return; }
  if (e.id == null) return; put({ id: e.id, result: e.method === 'thread/start' ? { thread: { id: 'T' }, sandbox: { type: 'workspaceWrite', writableRoots: [] } } : {} });
  if (e.method !== 'turn/start') return; log(['policy', e.params.approvalPolicy]); put({ method: 'turn/started', params: { threadId: 'T', turn: { id: 'u' } } });
  cmd('main', 'T', 'touch a'); cmd('push', 'T', 'git push origin main'); cmd('kid', 'K', 'touch b'); cmd('kidpush', 'K', 'git push origin main'); mcp('tool', { codex_approval_kind: 'mcp_tool_call' }); });
`, { mode: 0o755 });
  const asks = [], s = openCodex({ bin: cli, cwd: tmp, perm: 'full', guard: { check: c => c.includes('git push') ? { end: false } : null }, onAsk: q => asks.push(q) });
  await s.turn('해 줘', 5000); await s.close();
  assert.deepEqual(readFileSync(out, 'utf8').trim().split('\n').map(l => JSON.parse(l)), [['policy', 'untrusted'], ['main', 'accept'], ['push', 'decline'], ['kid', 'accept'], ['kidpush', 'decline'], ['tool', 'accept']]); assert.deepEqual(asks, []);
});

// 근거: 사용자가 정한 것: MCP 도구는 전체 액세스면 묻지 않고 허락, 읽기 전용이면 거절, 나머지는 사용자에게 묻는다. 하위 에이전트의 것은 전체 액세스에서만 허락한다
const PARAMS = { title: '새 일정', when: { day: '2027-01-02', hours: [9, 18] }, memo: '첫 줄\n둘째 줄', force: false };
const mcpCli = join(tmp, 'codex-mcp'); writeFileSync(mcpCli, `#!/usr/bin/env node
const put = o => console.log(JSON.stringify(o)), log = o => require('fs').appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(o) + '\\n'), T = { threadId: 'T' };
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (!e.method) { log({ result: e.result ?? null, error: !!e.error }); put({ method: 'item/completed', params: { ...T, item: { type: 'agentMessage', id: 'm', phase: 'final_answer', text: '답' } } }); return put({ method: 'turn/completed', params: { ...T, turn: { id: 'u', status: 'completed' } } }); }
  if (e.id == null) return; put({ id: e.id, result: e.method === 'thread/start' ? { thread: { id: 'T' }, sandbox: { type: 'workspaceWrite', writableRoots: [] } } : {} });
  if (e.method !== 'turn/start') return; put({ method: 'turn/started', params: { ...T, turn: { id: 'u' } } }); const how = e.params.input[0].text;
  put({ id: 'q1', method: 'mcpServer/elicitation/request', params: { threadId: how === 'kid' ? 'K' : 'T', turnId: 'u', serverName: 'calendar', mode: 'form', message: '써도 될까요?', requestedSchema: { type: 'object', properties: {} }, _meta: how === 'own' ? null : { codex_approval_kind: 'mcp_tool_call', tool_name: 'add_event', tool_params: ${JSON.stringify(PARAMS)} } } }); });
`, { mode: 0o755 });
// → { got: Codex가 받은 답, asks: 사용자에게 온 물음 }
const mcpTurn = async (t, perm, how, act) => { start(); const asks = [], s = openCodex({ bin: mcpCli, cwd: tmp, perm, onAsk: q => { asks.push(q); act?.(s, q); } }); t.after(() => s.kill()); await s.turn(how, 5000); await s.close(); return { got: notes()[0], asks }; };
const answers = yes => (s, q) => s.answer(q.id, yes);

for (const [perm, action] of [['full', 'accept'], ['read', 'decline']]) test(`Codex MCP 도구: ${perm}이면 묻지 않고 ${action}`, async t => {
  const { got, asks } = await mcpTurn(t, perm, 'main', answers(perm === 'read')); assert.equal(got.result.action, action); assert.deepEqual(asks, []); // [DT]
});
for (const perm of ['ask', 'edit', 'auto']) test(`Codex MCP 도구: ${perm}이면 도구 이름과 넘기는 값을 모두 보이며 묻고, 답한 대로 돌려준다`, async t => {
  for (const yes of [true, false]) { const { got, asks } = await mcpTurn(t, perm, 'main', answers(yes)); assert.equal(got.result.action, yes ? 'accept' : 'decline'); assert.equal(asks.length, 1); for (const x of ['calendar', 'add_event']) assert.ok(asks[0].tool.includes(x), x); assert.deepEqual(JSON.parse(asks[0].input.command), PARAMS); } // [DT]
});
for (const perm of ['read', 'ask', 'edit', 'auto', 'full']) test(`Codex MCP 도구: 하위 에이전트의 것은 묻지 않고 전체 액세스에서만 허락한다 (${perm})`, async t => {
  const { got, asks } = await mcpTurn(t, perm, 'kid', answers(true)); assert.equal(got.result.action, perm === 'full' ? 'accept' : 'decline'); assert.deepEqual(asks, []); // [DT] [L3·Neg]
});
test('Codex MCP 도구: 묻는 중에 권한을 바꾸면 전체 액세스는 허락, 읽기 전용은 거절로 답한다', async t => {
  for (const [perm, action] of [['full', 'accept'], ['read', 'decline']]) { const { got } = await mcpTurn(t, 'ask', 'main', s => s.set({ perm })); assert.equal(got.result.action, action); } // [ST]
});
test('Codex MCP 도구: MCP 서버가 스스로 묻는 것은 전체 액세스여도 도구 승인으로 치지 않는다', async t => {
  const { got, asks } = await mcpTurn(t, 'full', 'own'); assert.notEqual(got.result?.action, 'accept'); assert.deepEqual(asks, []); // [L3·Neg]
});
