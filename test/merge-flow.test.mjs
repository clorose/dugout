// 채팅의 머지: AI가 머지를 요청하는 답부터 기본 브랜치에 들어갈 때까지 (debate.mjs, lib/conflict.mjs, lib/relay.mjs, lib/worktree.mjs).   node --test
// 근거: 머지 요구사항 1~11. 주석의 '요구 n'은 그 번호다. 진짜 AI 대신 시킨 명령을 실행하고 시킨 말로 답하는 가짜 claude를 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ko, koRe, promptRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-mflow-'))), root = join(tmp, 'root'), bin = join(tmp, 'bin'), home = join(tmp, 'home'), plans = join(tmp, 'plans'), LOG = join(tmp, 'heard.jsonl');
for (const d of [root, bin, home, plans]) mkdirSync(d);
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: home, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'no-claude'), DUGOUT_CODEX_DIR: join(tmp, 'no-codex'), LYCAO_LIVE_IDLE: '60000', PATH: `${bin}:${process.env.PATH}`,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
// 가짜 AI: 차례마다 PLANS/<작업 폴더 이름>.json 의 첫 줄 { run: 명령, say: 답, wait: 답하기 전에 쉴 ms, hang: 끊을 때까지 답하지 않는다 } 대로 움직인다. 줄이 없으면 '네'
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), { join, basename } = require('path'), { execFileSync } = require('child_process'), out = o => console.log(JSON.stringify(o)), file = join(${JSON.stringify(plans)}, basename(process.cwd()) + '.json'); let stop = null;
const say = (result, more) => out({ type: 'result', subtype: 'success', result, session_id: 'S1', usage: { input_tokens: 1, output_tokens: 1 }, ...more });
async function turn(e) {
  const c = e.message.content, text = typeof c === 'string' ? c : c.map(x => x.text ?? '').join(''); fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ at: basename(process.cwd()), text }) + '\\n');
  out({ type: 'system', subtype: 'init', session_id: 'S1' }); out({ ...e, isReplay: true });
  let list = []; try { list = JSON.parse(fs.readFileSync(file)); } catch {} const p = list.shift() ?? { say: '네' }; fs.writeFileSync(file, JSON.stringify(list));
  if (p.run) execFileSync('bash', ['-ec', p.run], { cwd: process.cwd(), stdio: 'ignore' });
  if (p.hang) { await new Promise(r => { stop = r; }); stop = null; return say(undefined, { subtype: 'error_during_execution', is_error: true }); }
  if (p.wait) await new Promise(r => setTimeout(r, p.wait));
  out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: p.say }] } }); say(p.say);
}
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const e = JSON.parse(l); if (e.type === 'user') return turn(e); if (e.type !== 'control_request') return;
  out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, ...(e.request.subtype === 'get_context_usage' && { response: { totalTokens: 1000 } }) } });
  if (e.request.subtype === 'interrupt' && stop) stop();
}).on('close', () => process.exit(0));
`, { mode: 0o755 });

const { mergeOrAsk, settleMerges, pendingMerge, commitFirst } = await import('../lib/conflict.mjs');
const { hasWork, mergeView } = await import('../lib/merge.mjs'), { postRelay, runRelays, hasRelays } = await import('../lib/relay.mjs');
const E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs'), W = await import('../lib/worktree.mjs');
const running = [];
test.after(() => { for (const p of running) p.kill('SIGTERM'); });
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout.trim(); };
const put = (d, f, text) => writeFileSync(join(d, f), text), read = (d, f) => readFileSync(join(d, f), 'utf8');
const until = async (ok, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
const LINES = Array.from({ length: 12 }, (_, i) => `줄 ${i + 1}`), page = (...edits) => LINES.map((l, i) => edits.find(([n]) => n === i + 1)?.[1] ?? l).join('\n') + '\n'; // 위와 아래를 따로 고쳐도 충돌하지 않는 길이
const MERGE = '끝냈습니다.\n\n[[merge: feat: 결제]]', commitAll = f => `git add ${f} && git commit -qm "feat: ${f}"`;
let n = 0, clock = 0;
// 사용자가 커밋하지 않은 변경(mine)을 둔 채 연 채팅
function chat({ mine = {}, title = '결제', src = null, more = null } = {}) {
  if (!src) { src = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(src, 'init', '-q', '-b', 'main'); put(src, 'a.txt', 'a\n'); put(src, 'page.txt', page()); git(src, 'add', '-A'); git(src, 'commit', '-qm', '처음'); }
  for (const [f, t] of Object.entries(mine)) put(src, f, t);
  const { dir } = E.openRoom({ key: `k${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title, task: true }), cwd = R.loadState(dir).cwd, said = [], send = (d, t) => said.push(t);
  if (more) { const st = R.loadState(dir); Object.assign(st.members[0], more); R.saveState(dir, st); }
  const hist = () => R.loadHistory(dir), ais = () => hist().filter(e => e.kind === 'ai'), wt = () => R.loadState(dir).worktree;
  return { src, dir, id: basename(dir), cwd, said, send, hist, ais, wt,
    add: e => { clock = Math.max(clock + 1, Date.now()); R.appendHistory(dir, hist(), { ts: clock, ...e }); }, tick: () => settleMerges({ send }),
    log: () => git(src, 'log', '--no-merges', '--format=%s').split('\n'),
    asked: () => ais().map(e => e.merge?.title ?? null), told: () => hist().filter(e => e.kind === 'user' && e.text.startsWith('[lycao]')).map(e => e.text),
    press(more) { const skip = mergeView(dir, R.loadState(dir)).files.filter(f => f.kept).map(f => f.file); return mergeOrAsk(dir, { title: 'feat: 결제', skip, ...more }, { send }); }, // 머지 화면은 가져온 그대로인 파일을 빼고 보낸다 (ui/app/merge.js)
    plan: (...l) => writeFileSync(join(plans, `${basename(cwd)}.json`), JSON.stringify(l)),
    say(text) { R.postToInbox(dir, text); if (!R.lockHolder(dir)) running.push(spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env: process.env, stdio: 'ignore' })); },
    answers: k => until(() => ais().length >= k && R.lockHolder(dir) && !R.isBusy(dir) && !R.hasInbox(dir), `답 ${k}개: ${JSON.stringify(ais().map(e => e.text))}`),
    heard: () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.at === basename(cwd)).map(x => x.text) : [] };
}
const noRelays = () => rmSync(join(root, 'relays'), { recursive: true, force: true }); // 앞 테스트의 가짜 AI가 적은 것
const talk = (c, title) => ({ id: c.id, title, project: 'shop', cwd: c.cwd, ai: 'Claude', working: false, canTell: true });
const relays = async talks => { const back = [], said = []; await runRelays({ talks: async () => talks, back: async (id, t) => back.push([id, t]), say: async (id, t) => said.push([id, t]) }); return { back, said }; };

// ---------- 답에서 버튼까지 (debate.mjs) ----------

// [L1·EP][Seq] 요구 1·2·3·4·6: 커밋을 잊은 머지 요청 → 커밋 → 버튼 → 머지. 커밋은 AI가 나눈 그대로 들어가고 사용자의 것은 섞이지 않는다
test('커밋을 잊고 머지를 요청해도 한 번 커밋하고 나면 버튼이 뜨고, 누르면 AI의 커밋만 그대로 들어가며 사용자가 하던 것은 남는다', async () => {
  const c = chat({ mine: { '메모 장.txt': '사용자\n', 'a.txt': '사용자가 고침\n' } }), before = git(c.src, 'status', '--porcelain');
  c.plan({ run: 'echo 1 > pay.js; echo 2 > refund.js', say: MERGE }, { run: `${commitAll('pay.js')}; ${commitAll('refund.js')}`, say: MERGE });
  c.say('결제 만들어'); await c.answers(2);
  assert.deepEqual(c.asked(), [null, 'feat: 결제']); assert.equal(c.told().length, 1); assert.ok(c.ais().every(e => !e.text.includes('[[')));
  for (const f of ['pay.js', 'refund.js']) assert.ok(c.told()[0].includes(f), f); for (const f of ['메모', 'a.txt']) assert.ok(!c.told()[0].includes(f), f);
  const r = await c.press(); assert.deepEqual([r.ok, r.asked], [true, undefined], r.error); assert.deepEqual(c.said, []);
  assert.deepEqual(c.log(), ['feat: refund.js', 'feat: pay.js', '처음']); assert.equal(git(c.src, 'status', '--porcelain'), before); assert.equal(read(c.src, 'a.txt'), '사용자가 고침\n');
});

// [L3·Neg] 요구 1·6: 머지할 것이 없으면(없음 / 사용자의 것만) 묻지도, 커밋하라고 하지도 않는다
for (const [name, mine] of [['아무것도 없으면', {}], ['사용자가 하던 것만 있으면', { 'memo.txt': '사용자\n', 'a.txt': '고침\n' }]])
  test(`머지를 요청했어도 ${name} 묻지 않고 커밋하라고 하지도 않는다`, async () => {
    const c = chat({ mine }); c.plan({ say: MERGE }); c.say('봐 줘'); await c.answers(1); assert.deepEqual([c.asked(), c.told()], [[null], []]);
  });

// [L2·EP·invalid][Inv] 요구 4: 커밋하지 않은 채로는 버튼이 없다. 커밋하게 했는데 AI가 듣지 않은 때
test('커밋하라고 했는데도 커밋하지 않고 또 머지를 요청하면, 눌러도 안 되는 버튼을 보여 주지 않는다', async () => {
  const c = chat(); c.plan({ run: 'echo 1 > pay.js', say: MERGE }, { say: MERGE }); c.say('만들어'); await c.answers(2);
  assert.ok(c.told().length <= 3); assert.deepEqual(W.uncommitted(c.wt()), ['pay.js']); assert.equal(c.asked().at(-1), null);
});

// [Pair][Inv] 요구 4·8: 묻지 않고 머지하는 것은 tell과 push뿐이다. 다른 줄과 같이 쓴 머지 요청은 버튼이 되므로 커밋을 먼저 시킨다
for (const [op, line] of [['ask', '[[ask: 게임 방 | 단위가 뭐야?]]'], ['wait', '[[wait: 게임 방 | 이어서 하기]]'], ['done', '[[done: 게임 방]]']])
  test(`머지 요청에 [[${op}]]를 같이 써도, 커밋하지 않은 파일이 있으면 버튼을 보여 주지 않는다`, async () => {
    const c = chat(); c.plan({ run: 'echo 1 > pay.js', say: `${MERGE}\n${line}` }); c.say('만들어'); await until(() => c.ais().length >= 1, '첫 답');
    assert.deepEqual(W.uncommitted(c.wt()), ['pay.js']); assert.equal(c.asked()[0], null);
  });

// [Seq][ST] 요구 4·11: 커밋하던 것을 사용자가 중단한 뒤의 새 요청도 처음처럼 본다
test('커밋하는 중에 중단하고 다시 일을 시켰을 때도, 커밋하지 않은 머지 요청은 버튼이 되지 않는다', async () => {
  const c = chat(); c.plan({ run: 'echo 1 > pay.js', say: MERGE }, { hang: true }, { run: 'echo 2 > refund.js', say: MERGE }, { say: '커밋해도 될까요?' });
  c.say('만들어'); await until(() => c.heard().length === 2, '커밋 부탁'); await E.roomCommand(c.dir, { name: '중단', args: '' }); await until(() => !R.lockHolder(c.dir), '멈춤');
  c.say('환불도 만들어'); await until(() => c.ais().length >= 2, '새 답'); assert.equal(c.asked()[1], null); assert.deepEqual(W.uncommitted(c.wt()), ['pay.js', 'refund.js']);
});

// [Seq] 요구 4·11: 답하는 동안 사용자가 새 메시지를 보낸 때
test('답하는 동안 사용자가 새 메시지를 보냈어도, 커밋하지 않은 머지 요청은 버튼이 되지 않는다', async () => {
  const { setWhen } = await import('../lib/queue.mjs'); setWhen('end'); // 일이 끝나면 보낸다
  const c = chat(); c.plan({ run: 'echo 1 > pay.js', wait: 900, say: MERGE }, { say: '네, 그렇습니다.' });
  c.say('만들어'); await until(() => c.heard().length === 1, '시작'); c.say('근데 이거 맞아?'); await c.answers(2);
  assert.deepEqual(W.uncommitted(c.wt()), ['pay.js']); assert.deepEqual(c.asked().filter(Boolean), []);
});

// [L1·EP][DT] 요구 3·10: 커밋부터 하라는 안내는 새 채팅과 하던 채팅에 한 번씩만, 읽기 전용에는 가지 않는다
for (const [name, more, times] of [['새 채팅', null, 1], ['예전 안내를 받은 채팅', { sessionId: 'S1', mergeTold: true }, 1], ['읽기 전용 채팅', { perm: 'read' }, 0]])
  test(`모두 커밋한 뒤 머지를 요청하라는 안내: ${name}에는 ${times}번 간다`, async () => {
    const c = chat({ more }); if (more?.sessionId) c.add({ kind: 'ai', id: 'claude', text: '전에 한 답' }); const had = c.ais().length;
    c.say('하나'); await c.answers(had + 1); c.say('둘'); await c.answers(had + 2);
    assert.equal(c.heard().filter(t => promptRe('merge-ask', 'commit').test(t)).length, times);
  });

// ---------- 누른 뒤 (lib/conflict.mjs) ----------

// [Seq] 요구 5: 두 번째 부탁에 커밋하고 [[merge]]를 잊은 때
test('두 번째 부탁에 커밋을 마치면, 머지 요청을 다시 적지 않아도 이어서 머지한다', async () => {
  const c = chat({ mine: { 'memo.txt': '사용자\n' } }); put(c.cwd, 'pay.js', '1\n'); put(c.cwd, 'refund.js', '2\n'); assert.equal((await c.press()).asked, true);
  git(c.cwd, 'add', 'pay.js'); git(c.cwd, 'commit', '-qm', 'feat: pay.js'); c.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: '끝' } }); await c.tick();
  assert.equal(c.said.length, 2); assert.match(c.said[1], koRe('uncommitted.ask', { n: 1 })); assert.deepEqual(c.log(), ['처음']);
  git(c.cwd, 'add', 'refund.js'); git(c.cwd, 'commit', '-qm', 'feat: refund.js'); c.add({ kind: 'ai', id: 'claude', text: '다 했습니다' }); await c.tick();
  assert.deepEqual(c.log(), ['feat: refund.js', 'feat: pay.js', '처음']); assert.equal(pendingMerge(c.dir), null); assert.equal(read(c.src, 'memo.txt'), '사용자\n'); assert.equal(git(c.src, 'ls-files', 'memo.txt'), '');
});

// [Seq] 요구 5·11: 앱이 다시 켜진 뒤에도 기다리던 머지를 잇는다
test('커밋을 기다리는 사이 앱이 다시 시작돼도, 커밋이 끝나면 이어서 한 번만 머지한다', async () => {
  const c = chat(); put(c.cwd, 'pay.js', '1\n'); await c.press(); git(c.cwd, 'add', '-A'); git(c.cwd, 'commit', '-qm', 'feat: pay.js'); c.add({ kind: 'ai', id: 'claude', text: '커밋했습니다' });
  for (let i = 0; i < 2; i++) { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(new URL('../lib/conflict.mjs', import.meta.url).href)}); await m.settleMerges({ send() { throw new Error('부탁하지 않는다'); } });`], { env: process.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }
  assert.deepEqual(c.log(), ['feat: pay.js', '처음']); assert.equal(c.hist().filter(e => e.event === 'merge').length, 1);
});

// [Seq][Inv] 요구 11: 중단하면 예약한 머지도 거둔다. 뒤의 머지 요청은 다시 사용자에게 묻는다
test('머지를 누른 뒤 커밋하는 중에 중단 명령을 내리면, 나중에 한 일이 묻지 않고 머지되지 않는다', async () => {
  const c = chat(); put(c.cwd, 'pay.js', '1\n'); c.plan({ hang: true }, { run: 'git add -A && git commit -qm "feat: 나중 일"', say: MERGE });
  await mergeOrAsk(c.dir, {}, { send: (d, t) => c.say(t) }); await until(() => c.heard().length === 1, '커밋 부탁'); await E.roomCommand(c.dir, { name: '중단', args: '' }); await until(() => !R.lockHolder(c.dir), '멈춤');
  c.say('다른 것부터 해'); await c.answers(1); assert.deepEqual(c.asked(), ['feat: 결제']); await c.tick(); assert.deepEqual(c.log(), ['처음']);
});

// [L3·Neg][DT] 요구 11: 머지하지 말라고 했으면 예약을 거둔다. 커밋해도 되냐는 물음에 답한 것이면 이어 간다
for (const [say, goes] of [['아직 머지하지 마', false], ["don't merge it yet", false], ['ㅇㅇ 그렇게 커밋해', true]])
  test(`커밋을 기다리는 사이 사용자가 "${say}"라고 하면 ${goes ? '이어서 머지한다' : '나중에도 묻지 않고 머지하지 않는다'}`, async () => {
    const c = chat(); put(c.cwd, 'pay.js', '1\n'); await c.press(); c.add({ kind: 'ai', id: 'claude', text: '이렇게 커밋할까요?' }); await c.tick(); c.add({ kind: 'user', text: say });
    git(c.cwd, 'add', '-A'); git(c.cwd, 'commit', '-qm', 'feat: pay.js'); c.add({ kind: 'ai', id: 'claude', text: '커밋했습니다', merge: { title: 'feat: pay.js' } }); await c.tick(); assert.deepEqual(c.log(), goes ? ['feat: pay.js', '처음'] : ['처음']);
  });

// [L3·Neg] 요구 10: 할 수 없는 일을 시키지 않고, 이유를 알리고, 기다리는 상태로 남지 않는다
test('읽기 전용인 AI에게는 커밋을 부탁하지 않고 이유를 알리며, 커밋 하나로 묶기를 고르면 머지한다', async () => {
  const c = chat({ more: { perm: 'read' } }); put(c.cwd, 'pay.js', '1\n'); const r = await c.press();
  assert.deepEqual([r.ok, r.error, c.said, pendingMerge(c.dir)], [undefined, ko('merge.uncommitted', { n: 1 }), [], null]); assert.equal(read(c.cwd, 'pay.js'), '1\n');
  assert.equal((await c.press({ one: true })).ok, true); assert.deepEqual(c.log(), ['feat: 결제', '처음']);
});

// [L3·Neg] 요구 9: 클라우드의 AI는 커밋하지 않는다. 가져온 파일이 커밋 안 된 채 작업 폴더에 있다
test('클라우드의 AI가 고쳐 온 파일이 있을 때 머지를 누르면, 커밋하지 않는 그 AI에게 커밋을 부탁하지 않는다', async () => {
  const c = chat({ more: { cloud: { skip: [] } } }); put(c.cwd, 'pay.js', '1\n'); await c.press(); assert.deepEqual(c.said, []);
});

// [L1·EP] 요구 2·9: 사용자가 커밋 하나로 묶기를 직접 고른 길은 된다
test('클라우드의 AI가 고쳐 온 파일은, 사용자가 커밋 하나로 묶기를 고르면 머지된다', async () => {
  const c = chat({ more: { cloud: { skip: [] } } }); put(c.cwd, 'pay.js', '1\n'); assert.equal((await c.press({ one: true })).ok, true); assert.deepEqual(c.log(), ['feat: 결제', '처음']); assert.equal(read(c.src, 'pay.js'), '1\n');
});

// [Pair] 요구 8·9: 푸시를 시킨 클라우드 채팅도 같다
test('클라우드의 AI가 푸시와 머지를 함께 요청하면, 커밋하라고 돌려보내지 않는다', async () => {
  const c = chat({ more: { cloud: { skip: [] } } }); put(c.cwd, 'pay.js', '1\n'); c.add({ kind: 'user', text: '푸시 ㄱㄱ' }); c.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: 'feat: 결제' } });
  noRelays(); postRelay(c.id, { op: 'push', to: '', text: '푸시 ㄱㄱ' }); const { back } = await relays([talk(c, '결제')]); assert.ok(!back.some(([, t]) => koRe('push.uncommitted').test(t)), back[0]?.[1]);
});

// ---------- 사용자가 하던 변경 (요구 6) ----------

// [Inv][Pair] 채팅을 연 뒤 원래 폴더에서 사용자가 그 파일을 어떻게 했든, 채팅에 남은 것은 여전히 사용자의 것이다
for (const [name, act, want] of [['그대로 두면', () => {}, '하던 것\n'], ['이어서 더 고치면', s => put(s, 'memo.txt', '하던 것\n더\n'), '하던 것\n더\n'], ['커밋하면', s => { git(s, 'add', 'memo.txt'); git(s, 'commit', '-qm', '사용자 커밋'); }, '하던 것\n'], ['지우면', s => rmSync(join(s, 'memo.txt')), null]])
  test(`가져온 파일을 사용자가 원래 폴더에서 ${name}, AI에게 커밋하라고 하지 않고 머지하며 원래 폴더의 것은 그대로다`, async () => {
    const c = chat({ mine: { 'memo.txt': '하던 것\n' } }); put(c.cwd, 'pay.js', '1\n'); git(c.cwd, 'add', 'pay.js'); git(c.cwd, 'commit', '-qm', 'feat: pay.js'); act(c.src);
    assert.equal(commitFirst(c.dir, c.wt()), null); const r = await c.press(); assert.deepEqual([c.said, r.ok], [[], true], r.error);
    assert.equal(read(c.src, 'pay.js'), '1\n'); assert.equal(existsSync(join(c.src, 'memo.txt')) ? read(c.src, 'memo.txt') : null, want);
  });

// [Inv][Fault] 사용자가 고치던 파일을 AI도 고쳤는데, AI가 자기 줄만 커밋하고 사용자의 줄은 작업 폴더에서 치운 때
test('사용자가 고치던 파일에 AI가 자기 줄만 커밋해 머지해도, 원래 폴더에 있던 사용자의 줄은 사라지지 않는다', async () => {
  const c = chat({ mine: { 'page.txt': page([1, '사용자의 줄']) } }); put(c.cwd, 'page.txt', page([12, 'AI의 줄'])); git(c.cwd, 'commit', '-qam', 'feat: 아래 줄'); assert.deepEqual(W.uncommitted(c.wt()), []);
  await c.press(); assert.match(read(c.src, 'page.txt'), /사용자의 줄/); // 머지하든 멈추든 하던 것은 남아야 한다
});

// [Inv] 위와 같되 사용자의 줄을 작업 폴더에 그대로 둔 때 (git add -p). 남은 것은 모두 사용자의 것이다
test('사용자가 고치던 파일에 AI가 자기 줄만 골라 커밋했으면, 남은 사용자의 줄을 커밋하라고 하지 않는다', async () => {
  const c = chat({ mine: { 'page.txt': page([1, '사용자의 줄']) } }); put(c.cwd, 'page.txt', page([12, 'AI의 줄'])); git(c.cwd, 'commit', '-qam', 'feat: 아래 줄'); put(c.cwd, 'page.txt', page([1, '사용자의 줄'], [12, 'AI의 줄']));
  assert.equal(commitFirst(c.dir, c.wt()), null); await c.press(); assert.deepEqual(c.said, []); assert.match(read(c.src, 'page.txt'), /사용자의 줄/);
});

// [Pair][Fault] 사용자의 줄과 AI의 줄이 붙어 있고, 그사이 원래 폴더에 다른 커밋이 들어온 때
test('사용자의 줄과 AI의 줄이 붙어 있어도, AI의 줄만 머지되고 사용자의 줄은 커밋하지 않은 채 남는다', async () => {
  const both = page([6, '줄 6\n사용자의 줄\nAI의 줄']), c = chat({ mine: { 'page.txt': page([6, '줄 6\n사용자의 줄']) } }); put(c.cwd, 'page.txt', page([6, '줄 6\nAI의 줄'])); git(c.cwd, 'commit', '-qam', 'feat: AI'); put(c.cwd, 'page.txt', both);
  const r = await c.press(); assert.deepEqual([r.ok, r.asked, c.said], [true, undefined, []], r.error); assert.equal(read(c.src, 'page.txt'), both); assert.equal(git(c.src, 'show', 'HEAD:page.txt'), page([6, '줄 6\nAI의 줄']).trim()); assert.equal(git(c.src, 'stash', 'list'), '');
  put(c.cwd, 'pay.js', '1\n'); git(c.cwd, 'add', 'pay.js'); git(c.cwd, 'commit', '-qm', 'feat: pay.js'); assert.equal((await c.press()).ok, true); assert.equal(read(c.src, 'page.txt'), both); // 이어서 한 번 더
});

// [Inv][Fault] 되돌려 얹을 수 없는 때: 머지하지 않은 것으로 되돌리고 사용자의 것을 모두 그대로 둔다
test('사용자의 줄을 머지한 파일에 얹을 수 없으면, 머지하지 않고 이유를 알리며 원래 폴더를 그대로 둔다', async () => {
  const c = chat({ mine: { 'page.txt': page([1, '사용자의 줄']), 'memo.txt': '메모\n', 'a.txt': '고침\n' } }); git(c.src, 'add', 'memo.txt', 'a.txt'); const before = git(c.src, 'status', '--porcelain'), head = git(c.src, 'rev-parse', 'HEAD');
  put(c.cwd, 'page.txt', page([1, 'AI의 줄'])); git(c.cwd, 'commit', '-qam', 'feat: AI'); put(c.cwd, 'page.txt', page([1, '사용자도 AI도 아닌 줄'])); const r = await c.press({ skip: ['page.txt', 'memo.txt', 'a.txt'] });
  assert.ok(r.error?.includes('page.txt'), JSON.stringify(r)); assert.deepEqual([git(c.src, 'rev-parse', 'HEAD'), git(c.src, 'status', '--porcelain'), git(c.src, 'stash', 'list')], [head, before, '']); assert.equal(read(c.src, 'page.txt'), page([1, '사용자의 줄']));
});

// [L3·Neg] 요구 1·6: 다른 채팅이 머지한 것을 AI가 받아 오기만 한 때 (relay 안내가 시키는 git merge)
test('기본 브랜치를 받아 오기만 했고 사용자가 하던 것만 남았으면, 머지할 것이 없는 것으로 본다', () => {
  const c = chat({ mine: { 'memo.txt': '사용자\n' } }); assert.equal(hasWork(c.wt()), false); put(c.src, 'other.js', '1\n'); git(c.src, 'add', 'other.js'); git(c.src, 'commit', '-qm', '다른 채팅'); git(c.cwd, 'merge', '-q', '--ff-only', 'main');
  assert.equal(hasWork(c.wt()), false);
});

// [Pair] 요구 2·6: 커밋 하나로 묶을 때도 사용자의 것은 빠진다
test('커밋 하나로 묶어 머지해도 가져온 사용자의 변경은 그 커밋에 들어가지 않고 원래 폴더에 남는다', async () => {
  const c = chat({ mine: { 'memo.txt': '사용자\n', 'a.txt': '고침\n' } }), before = git(c.src, 'status', '--porcelain'); put(c.cwd, 'pay.js', '1\n'); put(c.cwd, 'refund.js', '2\n');
  assert.equal((await c.press({ one: true })).ok, true); assert.deepEqual(c.log(), ['feat: 결제', '처음']); assert.deepEqual(git(c.src, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['pay.js', 'refund.js']); assert.equal(git(c.src, 'status', '--porcelain'), before);
});

// ---------- 충돌 (요구 7) ----------

// [Pair][Seq] 충돌 × 사용자의 변경
test('충돌을 해결해 머지해도 양쪽 커밋이 모두 들어가고, 가져온 사용자의 변경은 섞이지 않고 남는다', async () => {
  const c = chat({ mine: { 'memo.txt': '사용자\n', 'a.txt': '고침\n' } }); put(c.cwd, 'page.txt', page([1, '채팅'])); git(c.cwd, 'commit', '-qm', 'feat: 채팅', '--', 'page.txt'); put(c.src, 'page.txt', page([1, '메인'])); git(c.src, 'commit', '-qm', '메인', '--', 'page.txt'); const before = git(c.src, 'status', '--porcelain');
  assert.equal((await c.press()).asked, true); assert.ok(c.said[0].includes('page.txt')); assert.equal(git(c.src, 'status', '--porcelain'), before); assert.equal(git(c.src, 'stash', 'list'), '');
  assert.notEqual(spawnSync('git', ['-C', c.cwd, 'merge', 'main']).status, 0); put(c.cwd, 'page.txt', page([1, '메인과 채팅'])); git(c.cwd, 'add', 'page.txt'); git(c.cwd, 'commit', '-qm', '충돌 해결'); c.add({ kind: 'ai', id: 'claude', text: '해결했습니다' }); await c.tick();
  assert.equal(read(c.src, 'page.txt'), page([1, '메인과 채팅'])); assert.deepEqual(c.log().sort(), ['feat: 채팅', '메인', '처음'].sort()); assert.equal(git(c.src, 'status', '--porcelain'), before); assert.equal(c.said.length, 1);
});

// [ST][Inv] 요구 3·4: 충돌을 다 풀고 커밋만 잊은 것도 커밋하지 않은 것이다
test('AI가 기본 브랜치를 받다 난 충돌을 풀고 커밋하지 않은 채 머지를 요청하면, 버튼 전에 커밋하게 한다', () => {
  const c = chat(); put(c.cwd, 'page.txt', page([1, '채팅'])); git(c.cwd, 'commit', '-qam', 'feat: 채팅'); put(c.src, 'page.txt', page([1, '메인'])); git(c.src, 'commit', '-qam', '메인');
  spawnSync('git', ['-C', c.cwd, 'merge', 'main']); put(c.cwd, 'page.txt', page([1, '둘 다'])); git(c.cwd, 'add', 'page.txt'); assert.notEqual(commitFirst(c.dir, c.wt()), null);
});

// ---------- 일을 넘기며 머지 (요구 8) ----------

// [Seq][Inv] 머지가 되기 전에는 보내지 않는다. 커밋하면 머지한 뒤 보낸다
test('일을 넘기며 머지를 요청했는데 커밋하지 않았으면 머지도 보내기도 하지 않고 그 AI에게 알리고, 커밋한 뒤에는 둘 다 한다', async () => {
  const a = chat({ mine: { 'memo.txt': '사용자\n' } }), b = chat({ src: a.src, title: '게임' }), all = [talk(a, '결제'), talk(b, '게임')], tell = async () => { a.add({ kind: 'ai', id: 'claude', text: '넘깁니다', merge: { title: 'feat: 결제' } }); postRelay(a.id, { op: 'tell', to: '게임', text: '문서를 읽고 이어서 해 줘' }); const r = await relays(all); assert.equal(hasRelays(), false); return r; };
  noRelays(); a.add({ kind: 'user', text: '끝나면 게임 방에 시켜' }); put(a.cwd, 'pay.js', '1\n'); const no = await tell();
  assert.deepEqual([no.said, no.back.length, no.back[0]?.[0]], [[], 1, a.id]); assert.ok(no.back[0][1].includes(ko('merge.uncommitted', { n: 1 })), no.back[0][1]); assert.deepEqual(a.log(), ['처음']);
  git(a.cwd, 'add', 'pay.js'); git(a.cwd, 'commit', '-qm', 'feat: pay.js'); const ok = await tell();
  assert.deepEqual([ok.back, ok.said.map(x => x[0])], [[], [b.id]]); assert.deepEqual(a.log(), ['feat: pay.js', '처음']); assert.equal(git(a.src, 'ls-files', 'memo.txt'), ''); assert.equal(read(a.src, 'memo.txt'), '사용자\n');
  assert.equal(git(b.cwd, 'log', '-1', '--format=%s'), '처음'); // 받는 채팅의 폴더는 건드리지 않는다
});
