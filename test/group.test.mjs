// 그룹 채팅 (lib/group.mjs, debate.mjs, lib/room.mjs). 실제 AI는 부르지 않는다: adapters의 turn을 가짜로 바꾸고, 중단 시험은 PATH의 가짜 claude를 쓴다.   node --test
// 근거: 그룹 채팅 요구사항. 그룹 채팅은 채팅을 합치는 것이 아니라 AI를 초대하는 방이다. A = 새 그룹 채팅, B = 1:1 채팅에서 초대(분기), C = 공통 규칙
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-group-'))), root = join(tmp, 'root'), bin = join(tmp, 'bin'), started = join(tmp, 'started');
for (const d of [root, bin, join(tmp, 'home'), join(tmp, 't')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), TMPDIR: join(tmp, 't'), PATH: `${bin}:/usr/bin:/bin`, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_LSOF: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
// 진짜 AI를 부를 길을 막는다. claude는 부른 것만 적고 끌 때까지 답하지 않는다 (중단 시험)
for (const c of ['codex', 'agy', 'opencode']) writeFileSync(join(bin, c), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(started)}, process.pid + ' ' + process.argv.slice(2).join(' ') + '\\n'); process.stdin.resume(); setTimeout(() => process.exit(1), 15000);
`, { mode: 0o755 });

const { adapters } = await import('../adapters/index.mjs');
const { openGroup, branchGroup, called, runGroup, HOPS } = await import('../lib/group.mjs');
const R = await import('../lib/room.mjs'), D = await import('../lib/dashboard.mjs');
const { situation } = await import('../lib/hq.mjs'), { briefPlan } = await import('../lib/briefing.mjs'), { coachNow, homeTalks } = await import('../lib/coach.mjs');
const runners = [], spawned = () => existsSync(started) ? readFileSync(started, 'utf8').trim().split('\n') : [];
test.after(() => { for (const p of runners) p.kill('SIGKILL'); for (const l of spawned()) try { process.kill(Number(l.split(' ')[0]), 'SIGKILL'); } catch {} rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

// ---------- 가짜 AI ----------
// script(cli, o, i) → 답의 글. calls = 부른 순서. 요약해 달라는 호출(isSum)은 sum()이 답한다. 켜 둔 채 쓰는 통로(live)는 live: true로 적힌다
let calls = [], script = () => '네', sum = () => '요약-결과', sessions = {};
const isSum = c => /요약하세요/.test(c.prompt), sums = () => calls.filter(isSum), said = () => calls.filter(c => !isSum(c)), of = cli => said().findLast(c => c.cli === cli);
const record = c => { const i = calls.push(c) - 1; assert.ok(i < 40, '끝없이 부른다'); return i; };
for (const cli of ['claude', 'codex', 'glm', 'agy']) adapters[cli].turn = async o => { const i = record({ cli, ...o }), text = isSum(o) ? await sum() : await script(cli, o, i); return { text, sessionId: o.sessionId ?? `${cli}-session-${i}`, usage: { input: 5, output: 1 } }; };
// 분기(fork)는 실제 CLI처럼 그때의 원래 세션을 복사한다
for (const cli of ['claude', 'codex']) adapters[cli].live = o => {
  const answers = [];
  return { answer: (id, ok) => answers.push([id, ok]), close: async () => {}, kill: () => {}, turn: async words => {
    const c = { cli, live: true, prompt: words, ...o, answers, memory: o.fork ? [...sessions[o.sessionId] ?? []] : null }, i = record(c), text = await script(cli, c, i);
    return { text, sessionId: o.fork ? `${cli}-fork-${i}` : o.sessionId, usage: { input: 5, output: 1 } };
  } };
};
test.beforeEach(() => { calls = []; script = () => '네'; sum = () => '요약-결과'; sessions = {}; });

// ---------- 방 ----------
let n = 0;
const work = () => mkdtempSync(join(tmp, 'work-'));
const chat = (title, cli = 'claude', { cwd = work(), mode = 'solo', coach = null, session = null, isolated = false } = {}) => {
  const id = `chat-${++n}`, dir = join(root, id), st = R.createRoom(dir, { title, cwd, mode, with: mode === 'debate' ? 'claude,codex' : cli });
  if (coach) st.coach = coach;
  if (session) st.members[0].sessionId = session;
  if (isolated) st.members[0].isolated = true;
  R.saveState(dir, st);
  return { id, dir, title, cwd };
};
const add = (c, e) => R.appendHistory(c.dir, R.loadHistory(c.dir), e);
const talked = (c, ...texts) => texts.forEach((text, i) => add(c, i % 2 ? { kind: 'ai', id: 'claude', label: 'Claude', text } : { kind: 'user', text }));
const long = c => talked(c, `처음-부탁 ${'가'.repeat(4000)}`, `처음-답 ${'나'.repeat(4000)}`, '마지막-부탁', '마지막-답'); // 요약해야 할 만큼 긴 대화
const room = id => ({ id, dir: join(root, id) });
const group = (...clis) => room(openGroup({ seats: clis.map(cli => ({ cli })), cwd: work() }));
const pair = () => group('claude', 'codex');
const branch = (c, cli = 'codex') => room(branchGroup(c.id, { cli }));
const talk = async (g, text) => { if (text) R.postToInbox(g.dir, text); const from = calls.length; await runGroup(g.dir, R.loadState(g.dir)); return calls.slice(from).filter(c => !isSum(c)).map(c => c.cli); };
const control = (g, op, who) => { R.postControl(g.dir, op, who); R.applyControlIfIdle(g.dir); };
const log = g => R.loadHistory(g.dir);
const shape = g => log(g).map(e => e.kind === 'ai' ? e.id : e.kind === 'user' ? 'user' : e.event ?? e.status);
const files = c => ['history.jsonl', 'transcript.md', 'state.json'].map(f => readFileSync(join(c.dir, f), 'utf8'));
const rooms = () => readdirSync(root).filter(x => !x.startsWith('.') && existsSync(join(root, x, 'state.json'))).sort();
const until = async (ok, what, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise(r => setTimeout(r, 10)); } assert.fail(`기다리다 지침: ${what}`); };
const tick = () => new Promise(r => setTimeout(r, 5));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const run = g => { const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', g.dir], { env: process.env, stdio: 'ignore' }); runners.push(p); return p; };

// ---------- A. 새 그룹 채팅 ----------
test('만들기: AI가 2개 이상이고 있는 작업 폴더여야 한다. 못 만들면 방이 생기지 않는다. 같은 AI는 여러 번 넣을 수 있다', () => {
  // [A][BV 1/2][EP·invalid]
  const cwd = work(), two = [{ cli: 'claude' }, { cli: 'codex' }], before = rooms();
  for (const [why, seats] of [['없음', undefined], ['빈 목록', []], ['하나', [{ cli: 'claude' }]]]) assert.throws(() => openGroup({ seats, cwd }), koRe('err.groupTwo'), why);
  assert.throws(() => openGroup({ seats: two }), koRe('err.cwdMissing')); assert.throws(() => openGroup({ seats: two, cwd: join(tmp, '없는-폴더') }), koRe('err.cwdMissing'));
  assert.throws(() => openGroup({ seats: [{ cli: 'claude' }, { cli: '없는-AI' }], cwd }), /없는-AI/);
  assert.deepEqual(rooms(), before);
  const st = R.loadState(room(openGroup({ seats: [{ cli: 'claude', model: 'haiku' }, { cli: 'claude' }, { cli: 'codex' }], cwd })).dir);
  assert.deepEqual([st.mode, st.cwd, st.split], ['group', cwd, undefined]);
  assert.deepEqual(st.members.map(m => [m.id, m.label, m.model, m.sessionId, m.room]), [['claude', 'Claude 1', 'haiku', null, undefined], ['claude-2', 'Claude 2', null, null, undefined], ['codex', 'Codex', null, null, undefined]]);
});

test('새 그룹 채팅은 같은 폴더에 있던 채팅의 대화를 아무에게도 전달하지 않고 요약하지도 않는다', async () => {
  // [A][L3·Neg]
  const cwd = work(), a = chat('모델 방', 'claude', { cwd, session: '원래-세션' }); long(a);
  const g = room(openGroup({ seats: [{ cli: 'claude' }, { cli: 'codex' }], cwd }));
  await talk(g, '안녕');
  assert.equal(calls.length, 2);
  for (const c of calls) { assert.doesNotMatch(c.prompt, /처음-부탁|마지막-답|모델 방/); assert.deepEqual([c.sessionId ?? null, !!c.live, c.write, c.cwd], [null, false, false, cwd]); }
});

// ---------- B. 1:1 채팅에서 초대 (분기) ----------
test('분기: 새 그룹 방이 열리고 어느 채팅에서 왔는지 남는다. 원래 채팅의 기록·상태·세션은 말하고 더 불러도 하나도 바뀌지 않는다', async () => {
  // [B][Inv]
  const a = chat('모델 방', 'claude', { session: '원래-세션' }); long(a); const before = files(a), count = rooms().length;
  const g = branch(a), st = R.loadState(g.dir);
  assert.notEqual(g.id, a.id); assert.equal(rooms().length, count + 1);
  assert.deepEqual([st.mode, st.cwd, st.split.room, st.split.title], ['group', a.cwd, a.id, '모델 방']);
  assert.deepEqual(st.members.map(m => m.cli), ['claude', 'codex']);
  assert.equal(log(g)[0].event, 'branched'); assert.match(log(g)[0].text, /모델 방/); assert.deepEqual(files(a), before);
  await talk(g, '어때?'); control(g, 'join', 'glm'); await talk(g, '@GLM 너는?'); await talk(g, '다들?');
  assert.deepEqual(files(a), before);
  assert.ok(R.loadState(g.dir).members.every(m => m.sessionId !== '원래-세션'), '원래 세션 ID를 계속 쓰지 않는다');
});

test('분기 대상은 1:1 채팅뿐이다: 토론·코치·그룹 채팅, 없는 채팅, 경로는 거절하고 방이 생기지 않는다', () => {
  // [B][L3·Neg][EP·invalid]
  const debate = chat('색 토론', 'claude', { mode: 'debate' }), coach = chat('코치', 'claude', { coach: 'game' }), g = pair(), branched = branch(chat('모델 방')), before = rooms();
  for (const [why, id] of [['토론', debate.id], ['코치', coach.id], ['그룹', g.id], ['분기한 방', branched.id], ['없는 채팅', 'no-such-chat'], ['경로', '../root'], ['점', '..']]) assert.throws(() => branchGroup(id, { cli: 'codex' }), koRe('err.groupChat'), why);
  const a = chat('소리 방'), was = rooms(); assert.throws(() => branchGroup(a.id, { cli: '없는-AI' }), /없는-AI/); assert.deepEqual(rooms(), was);
  assert.deepEqual(was.filter(x => x !== a.id), before);
});

test('원래 AI: 분기를 할 수 있으면 세션을 갈라 대화를 기억한 채 온다(앞 대화를 글로 받지 않는다). 다음부터는 갈라진 세션을 이어 쓴다', async () => {
  // [B][DT][ST]
  for (const cli of ['claude', 'codex']) {
    calls = []; const a = chat(`${cli} 방`, cli, { session: `${cli}-원래` }); talked(a, '원래-부탁', '원래-답');
    const g = branch(a, cli === 'claude' ? 'codex' : 'claude');
    await talk(g, `@${adapters[cli].label} 하나`);
    const first = calls.at(-1);
    assert.deepEqual([first.cli, first.live, first.sessionId, first.fork, first.perm, first.cwd], [cli, true, `${cli}-원래`, true, 'read', a.cwd]);
    assert.doesNotMatch(first.prompt, /원래-부탁|원래-답/); assert.equal(sums().length, 0);
    const forked = R.loadState(g.dir).members[0].sessionId; assert.equal(forked, `${cli}-fork-0`);
    await talk(g, `@${adapters[cli].label} 둘`);
    assert.deepEqual([calls.at(-1).sessionId, !!calls.at(-1).fork, calls.at(-1).perm], [forked, false, 'read']);
    assert.equal(R.loadState(a.dir).members[0].sessionId, `${cli}-원래`);
  }
});

test('원래 AI가 분기를 못 하면(분기 없는 AI · 세션 없음 · 격리) 원래 세션을 건드리지 않고 앞 대화를 글로 받는다', async t => {
  // [B][DT][EP]
  for (const [why, cli, o] of [['분기 없는 AI', 'agy', { session: 'agy-원래' }], ['세션 없음', 'claude', {}], ['격리', 'claude', { session: '격리-원래', isolated: true }]]) await t.test(why, async () => {
    calls = []; const a = chat(why, cli, o); talked(a, '원래-부탁', '원래-답'); const before = files(a);
    const g = branch(a); await talk(g, `@${adapters[cli].label} 봐`);
    assert.deepEqual([calls[0].cli, !!calls[0].live, calls[0].sessionId ?? null, !!calls[0].fork, calls[0].write], [cli, false, null, false, false]);
    assert.match(calls[0].prompt, /원래-부탁/); assert.match(calls[0].prompt, /원래-답/); assert.deepEqual(files(a), before);
  });
});

test('새로 온 AI는 앞 대화를 압축한 것을 받는다. 압축은 한 번만 하고, 나중에 AI를 더 불러도 다시 하지 않는다. 더 부른 AI는 그 방에 들어온다', async () => {
  // [B][Seq][Inv]
  const a = chat('모델 방', 'claude', { session: '원래-세션' }); long(a); const g = branch(a);
  await talk(g, '어때?');
  assert.equal(sums().length, 1); assert.match(of('codex').prompt, /요약-결과/); assert.doesNotMatch(of('codex').prompt, /가{4000}/, '전체를 그대로 보내지 않는다');
  assert.doesNotMatch(of('claude').prompt, /요약-결과/); assert.equal(log(g).filter(e => e.event === 'summary').length, 1);
  const count = rooms().length;
  sum = () => '다시-요약'; control(g, 'join', 'glm'); control(g, 'join', 'claude'); await talk(g, '@GLM @Claude 2 와 봐');
  assert.equal(rooms().length, count); assert.deepEqual(R.loadState(g.dir).members.map(m => m.id), ['claude', 'codex', 'glm', 'claude-2']);
  assert.equal(sums().length, 1); for (const c of said().slice(-2)) assert.match(c.prompt, /요약-결과/);
});

test('압축에 실패해도 AI는 답하고, 다음에 새 AI가 올 때 다시 압축한다', async () => {
  // [B][ST][L2·EP]
  const a = chat('모델 방'); long(a); const g = branch(a);
  sum = () => { throw new Error('한도 초과'); }; await talk(g, '@Codex 봐');
  assert.equal(of('codex').cli, 'codex'); assert.ok(log(g).some(e => e.event === 'summary-fail')); assert.ok(log(g).some(e => e.kind === 'ai')); assert.equal(existsSync(join(g.dir, 'before.md')), false);
  sum = () => '이번-요약'; const had = sums().length; control(g, 'join', 'glm'); await talk(g, '@GLM 봐');
  assert.equal(sums().length, had + 1); assert.match(of('glm').prompt, /이번-요약/);
});

test('분기한 뒤 원래 채팅에 새로 쌓인 말은 요약에도, 새로 온 AI에게도 들어가지 않는다', async t => {
  // [B][Seq] 짧은 대화(그대로 준다)와 긴 대화(요약한다)
  for (const [why, seed] of [['짧은 대화', c => talked(c, '마지막-부탁', '마지막-답')], ['긴 대화', long]]) await t.test(why, async () => {
    calls = []; const a = chat(why); seed(a); const g = branch(a); await tick(); talked(a, '분기-뒤-부탁', '분기-뒤-답');
    await talk(g, '@Codex 봐');
    assert.match(of('codex').prompt, /마지막-답/); for (const c of calls) assert.doesNotMatch(c.prompt, /분기-뒤/);
  });
});

test('분기한 뒤 원래 채팅을 /clear해도 새로 온 AI는 분기할 때의 앞 대화를 받는다', async () => {
  // [B][Seq]
  const a = chat('모델 방'); talked(a, '원래-부탁', '원래-답'); const g = branch(a); await tick();
  R.replaceHistory(a.dir, [{ ts: Date.now(), kind: 'system', event: 'cleared', text: '비움' }]); // debate.mjs의 clearTalk이 남기는 모양
  await talk(g, '@Codex 봐'); assert.match(of('codex').prompt, /원래-답/);
});

test('격리한 원래 채팅이 지워졌으면 그 AI를 격리 없이 켜지 않는다', async () => {
  // [C][L3·Neg]
  const a = chat('지울 격리 방', 'claude', { isolated: true }); talked(a, '원래-부탁', '원래-답'); const g = branch(a); rmSync(a.dir, { recursive: true });
  await talk(g, '@Claude 뭘 기억해?'); assert.equal(calls.filter(c => c.cli === 'claude').length, 0); assert.equal(log(g).at(-1).event, 'group-failed');
});

test('원래 채팅이 지워져도 새로 온 AI는 앞 대화를 받고, 원래 채팅의 폴더는 받지 않는다', async () => {
  // [B][Seq]
  const a = chat('지울 방'); talked(a, '원래-부탁', '원래-답'); const g = branch(a); rmSync(a.dir, { recursive: true });
  await talk(g, '@Codex 봐'); assert.match(of('codex').prompt, /원래-답/); assert.deepEqual(of('codex').dirs, [g.dir]);
});

test('격리한 채팅을 분기해도 압축은 한 번만 한다', async () => {
  // [B][Pair] 격리 × 새로 온 AI
  const a = chat('격리 방', 'claude', { isolated: true }); long(a); const g = branch(a);
  await talk(g, '어때?'); assert.equal(sums().length, 1);
});

test('원래 AI의 세션이 없어졌으면(가를 때·이어 쓸 때) 새 세션으로 시작해 앞 대화를 글로 받고 답한다', async t => {
  // [C][B][L2·EP]
  for (const when of ['가를 때', '이어 쓸 때']) await t.test(when, async () => {
    calls = []; const a = chat(when, 'claude', { session: '사라질-세션' }); talked(a, '원래-부탁', '원래-답'); const g = branch(a);
    if (when === '이어 쓸 때') { script = () => '첫-답'; await talk(g, '@Claude 하나'); calls = []; }
    script = (cli, o) => { if (o.sessionId) throw new Error('No conversation found'); return '새로 답합니다'; };
    await talk(g, '@Claude 또');
    assert.deepEqual(calls.filter(c => !isSum(c)).map(c => [!!c.live, !!c.sessionId]), [[true, true], [false, false]]);
    assert.match(calls.at(-1).prompt, /원래-답/); assert.equal(log(g).at(-1).text, '새로 답합니다');
  });
});

test('작업 폴더(워크트리)가 없어졌으면 원래 폴더에서 열고 세션을 가르지 않고 글로 받는다. 분기한 뒤 없어져도 원래 폴더에서 답하고 그 프로젝트에 남는다', async () => {
  // [B][ST]
  const repo = work(), make = () => { const a = chat('머지할 방', 'claude', { session: '원래-세션' }), st = R.loadState(a.dir); st.worktree = { repo }; R.saveState(a.dir, st); talked(a, '원래-부탁', '원래-답'); return a; };
  const gone = make(); rmSync(gone.cwd, { recursive: true }); const g = branch(gone);
  await talk(g, '@Claude 봐'); assert.deepEqual([!!calls[0].live, calls[0].sessionId ?? null, calls[0].cwd], [false, null, repo]); assert.match(calls[0].prompt, /원래-답/);
  calls = []; const later = make(), h = branch(later); rmSync(later.cwd, { recursive: true });
  await talk(h, '@Claude 봐'); assert.deepEqual([!!calls[0].live, calls[0].cwd], [false, repo]); assert.match(calls[0].prompt, /원래-답/);
  assert.equal(D.projectOf(h.dir, { ...R.loadState(h.dir), cwd: later.cwd }), repo);
});

test('그룹 채팅의 AI는 읽기만 한다: 켜 둔 AI의 허락 요청은 거부하고, 그 밖의 AI는 쓰기 없이 부른다', async () => {
  // [C][L3·Neg]
  const g = branch(chat('모델 방', 'claude', { session: '원래-세션' })); control(g, 'join', 'glm');
  script = (cli, o) => { if (o.live) for (const tool of ['Write', 'Edit', 'Bash']) o.onAsk({ id: tool, tool, input: {} }); return '읽었습니다'; };
  await talk(g, '고쳐 줘');
  assert.deepEqual(calls[0].answers, [['Write', false], ['Edit', false], ['Bash', false]]);
  assert.deepEqual(calls.map(c => c.live ? c.perm : c.write), ['read', false, false]);
});

// ---------- C. 공통 ----------
test('초대와 내보내기: 더 초대하면 번호가 붙는다. 3명에서는 내보내지만 2명에서는 못 내보낸다', () => {
  // [C][ST][BV 2/3]
  const g = pair(), ids = () => R.loadState(g.dir).members.map(m => m.id), labels = () => R.loadState(g.dir).members.map(m => m.label);
  control(g, 'leave', 'claude'); assert.deepEqual(ids(), ['claude', 'codex']);
  control(g, 'join', 'claude'); assert.deepEqual(ids(), ['claude', 'codex', 'claude-2']); assert.equal(log(g).at(-1).event, 'join');
  assert.deepEqual(labels(), ['Claude 1', 'Codex', 'Claude 2']);
  control(g, 'leave', 'codex'); assert.deepEqual(ids(), ['claude', 'claude-2']); assert.equal(log(g).at(-1).event, 'leave');
  control(g, 'leave', 'claude'); assert.deepEqual(ids(), ['claude', 'claude-2']);
});

test('@로 부르기: 조사가 붙어도 되고, 번호까지 적으면 하나만·번호 없이는 둘 다. 메일 주소와 코드 블록 안의 @는 아니다', () => {
  // [C][EP][DT]
  const members = [{ id: 'claude', cli: 'claude', label: 'Claude 1' }, { id: 'claude-2', cli: 'claude', label: 'Claude 2' }, { id: 'codex', cli: 'codex', label: 'Codex' }];
  for (const [text, want] of [['@Claude 2 봐', ['claude-2']], ['@Claude 2가 봐', ['claude-2']], ['@Claude 1만', ['claude']], ['@Claude가 봐', ['claude', 'claude-2']], ['@codex야', ['codex']], ['@Codex, 그리고 @Claude 2', ['codex', 'claude-2']],
    ['문의는 dev@codex.com 으로', []], ['```\n@Codex\n```\n끝', []], ['```js\nx\n```\n@Codex', ['codex']], ['@Codexy', []], ['Codex 어때', []], ['@모두', []]]) assert.deepEqual(called(text, members), want, text);
});

test('그냥 말하면 모두 차례로 읽는다: 뒤 AI는 앞 답을 읽고, [[pass]]는 답이 아니라 pass로 남고, 다음 번은 마지막에 답한 AI의 다음부터다', async () => {
  // [C][Seq]
  const g = group('claude', 'codex', 'glm');
  script = cli => ({ claude: '파일이 낫습니다', codex: '[[pass]]', glm: 'DB가 낫습니다' })[cli];
  assert.deepEqual(await talk(g, '저장은 어디에?'), ['claude', 'codex', 'glm']);
  assert.match(calls[1].prompt, /파일이 낫습니다/); assert.match(calls[2].prompt, /파일이 낫습니다/);
  assert.deepEqual(shape(g), ['user', 'claude', 'pass', 'glm']); assert.doesNotMatch(JSON.stringify(log(g)), /\[\[pass/);
  assert.deepEqual([log(g)[2].kind, log(g)[2].id], ['system', 'codex']);
  script = cli => cli === 'claude' ? '하나 더' : '[[pass]]';
  assert.deepEqual(await talk(g, '더 없어?'), ['claude', 'codex', 'glm']); // glm 다음부터
  assert.deepEqual(await talk(g, '정말?'), ['codex', 'glm', 'claude']); // claude 다음부터. 넘긴 것은 답으로 치지 않는다
});

test('부르면 부른 AI만 답하고, AI가 @로 부르면 그 AI가 이어서 답한다. 자기 자신은 못 부른다', async () => {
  // [C][L3·Neg]
  const g = pair();
  script = cli => cli === 'codex' ? '@Codex 나를 다시, 그리고 @Claude 확인해 줘' : '@Claude 혼잣말';
  assert.deepEqual(await talk(g, '@Codex 확인해'), ['codex', 'claude']);
  assert.match(calls[1].prompt, /Codex이\(가\) 당신을 불렀습니다/);
  assert.deepEqual(shape(g), ['user', 'codex', 'claude']);
});

test(`AI가 AI를 ${10}번 부르면 멈추고 그렇다고 적는다. 사용자가 다시 말하면 처음부터 센다`, async () => {
  // [C][BV 10/11]
  assert.equal(HOPS, 10);
  const g = pair(); script = cli => cli === 'claude' ? '@Codex 어때' : '@Claude 어때';
  for (const round of [1, 2]) {
    assert.equal((await talk(g, '@Claude 시작')).length, 11, `${round}번째: 사용자가 부른 1번 + AI가 부른 10번`);
    assert.equal(log(g).at(-1).event, 'group-stopped', `${round}번째`);
  }
  assert.equal(log(g).filter(e => e.event === 'group-stopped').length, 2);
});

test('셋이 말할 때 둘이 서로 불러 10번을 넘기면, 아직 읽을 AI가 남아 있어도 멈췄다고 적는다', async () => {
  // [C][Pair] 상한 × 차례가 남은 AI. 11번째 부름은 버려지므로 그 사실이 기록에 있어야 한다
  const g = group('claude', 'codex', 'glm');
  script = cli => ({ claude: '@Codex 어때', codex: '@Claude 어때', glm: '저는 좋습니다' })[cli];
  const order = await talk(g, '다들 어때?');
  assert.deepEqual([order.filter(c => c !== 'glm').length, order.at(-1)], [11, 'glm']);
  assert.equal(log(g).filter(e => e.event === 'group-stopped').length, 1);
});

test('한 AI가 실패해도 나머지는 답한다. 이어 가던 세션이 없어졌으면 새 세션으로 한 번만 다시 한다', async () => {
  // [C][L2·EP] 세션 없이 실패 / 이어 가던 세션 분실 / 새 세션도 실패
  const g = pair(); const ses = () => calls.map(c => [c.cli, c.sessionId ?? null]);
  script = cli => { if (cli === 'claude') throw new Error('로그인이 풀렸습니다'); return '저는 됩니다'; };
  await talk(g, '안녕'); assert.deepEqual(ses(), [['claude', null], ['codex', null]]); assert.deepEqual(shape(g), ['user', 'group-failed', 'codex']); assert.match(log(g)[1].text, /로그인이 풀렸/);
  calls = []; script = (cli, o) => { if (o.sessionId) throw new Error('No conversation found'); return '새로 읽었습니다'; };
  await talk(g, '@Codex 다시'); assert.deepEqual(ses(), [['codex', 'codex-session-1'], ['codex', null]]); assert.equal(log(g).at(-1).text, '새로 읽었습니다');
  assert.match(calls[1].prompt, /안녕/, '새 세션은 앞의 그룹 대화를 다시 받는다');
  calls = []; script = () => { throw new Error('No conversation found'); };
  await talk(g, '@Codex 또'); assert.equal(calls.length, 2); assert.equal(log(g).at(-1).event, 'group-failed');
});

test('각 AI는 처음에 그룹에서 오간 말을, 그 뒤에는 새로 오간 말만 받고 자기 세션을 이어 간다', async () => {
  // [C][Seq][Inv]
  const g = pair(); script = cli => `첫답-${cli}`; await talk(g, '그룹-첫말');
  assert.match(calls[1].prompt, /첫답-claude/);
  calls = []; script = cli => `둘째답-${cli}`; await talk(g, '그룹-둘째말');
  const c = of('claude'), x = of('codex');
  assert.deepEqual([c.sessionId, x.sessionId, c.write, x.write], ['claude-session-0', 'codex-session-1', false, false]);
  for (const s of ['그룹-둘째말', '첫답-codex']) assert.ok(c.prompt.includes(s), s);
  for (const s of ['첫답-claude', '그룹-첫말']) assert.ok(!c.prompt.includes(s), `claude가 다시 받음: ${s}`);
  for (const s of ['첫답-codex', '그룹-첫말', '첫답-claude']) assert.ok(!x.prompt.includes(s), `codex가 다시 받음: ${s}`);
});

test('말하는 도중에 온 새 말은 다음 AI부터 읽고, 그 말에서 부른 AI가 먼저다', async () => {
  // [C][Seq]
  const g = group('claude', 'codex', 'glm');
  script = (cli, o, i) => { if (!i) R.postToInbox(g.dir, '@GLM 잠깐, 색은 파랑으로'); return `답-${cli}`; };
  const order = await talk(g, '색을 정하자');
  assert.equal(order[1], 'glm'); assert.match(calls[1].prompt, /색은 파랑으로/); assert.doesNotMatch(calls[0].prompt, /색은 파랑으로/);
  assert.deepEqual(shape(g).slice(0, 4), ['user', 'claude', 'user', 'glm']); assert.deepEqual(R.listInbox(g.dir), []);
});

test('중단하면 end/aborted가 남고 잠금이 풀리며, 다음 AI는 부르지 않는다', async () => {
  // [C][ST] 말하는 중 → 중단. debate.mjs를 띄워 화면의 중단과 같은 stopRoom을 쓴다
  const g = group('claude', 'claude'); R.postToInbox(g.dir, '오래 걸리는 일'); rmSync(started, { force: true });
  const p = run(g);
  await until(() => spawned().length, '첫 AI 시작'); assert.equal(R.isBusy(g.dir), true);
  assert.ok(R.stopRoom(g.dir)); await until(() => p.exitCode !== null || p.signalCode, '끝');
  assert.deepEqual([log(g).at(-1).kind, log(g).at(-1).status], ['end', 'aborted']); assert.equal(spawned().length, 1);
  assert.deepEqual([R.lockHolder(g.dir), existsSync(join(g.dir, 'room.lock')), R.loadState(g.dir).status, R.loadState(g.dir).speaking], [null, false, 'idle', null]);
});

test('중단하면 분기해 켜 둔 AI도 꺼진다', async () => {
  // [C][ST] 켜 둔 채 말하는 중 → 중단
  const g = branch(chat('모델 방', 'claude', { session: '원래-세션' })); R.postToInbox(g.dir, '@Claude 오래 걸리는 일'); rmSync(started, { force: true });
  const p = run(g);
  const [line] = await until(() => spawned().length && spawned(), '켜 둔 AI 시작'), pid = Number(line.split(' ')[0]);
  assert.match(line, /--resume 원래-세션 --fork-session/); assert.equal(alive(pid), true);
  assert.ok(R.stopRoom(g.dir)); await until(() => !alive(pid), '켜 둔 AI 종료'); await until(() => p.exitCode !== null || p.signalCode, '끝');
  assert.deepEqual([log(g).at(-1).status, R.lockHolder(g.dir), spawned().length], ['aborted', null, 1]);
});

test('코치·감독·브리핑·토론 목록은 그룹 채팅(새로 만든 것·분기한 것)을 보지 않고, 진행 중 목록에는 나온다', async () => {
  // [C][L3·Neg]
  const repo = join(tmp, 'game'); mkdirSync(repo); assert.equal(spawnSync('git', ['-C', repo, 'init', '-q', '-b', 'main']).status, 0);
  const a = chat('원래 모델 채팅', 'claude', { cwd: repo });
  const made = room(openGroup({ seats: [{ cli: 'claude' }, { cli: 'codex' }], cwd: repo, title: '셋이서 회의' })), split = branch(a);
  script = () => '좋습니다. 머지할까요?'; await talk(made, '어때?'); await talk(split, '어때?');
  const all = D.indexedRooms(), name = all.find(r => r.id === a.id).projectName, d = D.dashboard(all, []);
  const sit = JSON.stringify(situation({ rooms: all, sessions: [], order: [name], lines: {}, asks: new Map() })), brief = (await briefPlan({ rooms: all, sessions: [] })).items.map(x => x.id);
  const coach = chat('게임 코치', 'claude', { cwd: repo, coach: name }), now = await coachNow(coach.dir), home = (await homeTalks(repo)).map(x => x.id);
  assert.match(now, /원래 모델 채팅/); assert.ok(sit.includes(a.id)); assert.ok(home.includes(a.id)); assert.doesNotMatch(now, /셋이서 회의|· 그룹 채팅/, '코치');
  for (const { id } of [made, split]) {
    assert.equal(all.find(r => r.id === id).projectName, name, '같은 프로젝트에 보인다 (아래 확인이 헛돌지 않게)');
    assert.ok([...d.waiting, ...d.merge, ...d.working, ...d.recent].some(r => r.id === id), '진행 중 목록');
    assert.ok(!sit.includes(id), '감독'); assert.ok(!brief.includes(id), '브리핑'); assert.ok(!home.includes(id), '코치의 원래 폴더 대화');
    assert.ok(!D.searchRooms('', { mode: 'debate', limit: 1000 }).rooms.some(r => r.id === id), '토론 목록');
  }
});
