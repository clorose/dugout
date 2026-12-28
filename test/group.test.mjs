// 그룹 채팅 (lib/group.mjs, debate.mjs, lib/room.mjs). 실제 AI는 부르지 않는다: adapters의 turn을 가짜로 바꾸고, 중단 시험은 PATH의 가짜 claude를 쓴다.   node --test
// 근거: 요구사항 "B. 그룹 채팅" 1~8. 시험마다 적은 B1~B8이 그 번호다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-group-'))), root = join(tmp, 'root'), bin = join(tmp, 'bin'), started = join(tmp, 'started');
for (const d of [root, bin, join(tmp, 'home'), join(tmp, 't')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), TMPDIR: join(tmp, 't'), PATH: `${bin}:/usr/bin:/bin`, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_LSOF: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
// 진짜 AI를 부를 길을 막는다. claude는 부른 것만 적고 끌 때까지 답하지 않는다 (중단 시험)
for (const c of ['codex', 'agy', 'opencode']) writeFileSync(join(bin, c), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(started)}, 'x'); process.stdin.resume(); setTimeout(() => process.exit(1), 4000);
`, { mode: 0o755 });

const { adapters } = await import('../adapters/index.mjs');
const { openGroup, inviteTo, called, runGroup, HOPS } = await import('../lib/group.mjs');
const R = await import('../lib/room.mjs'), D = await import('../lib/dashboard.mjs');
const { situation } = await import('../lib/hq.mjs'), { briefPlan } = await import('../lib/briefing.mjs'), { coachNow, homeTalks } = await import('../lib/coach.mjs');
const runners = [];
test.after(() => { for (const p of runners) p.kill('SIGKILL'); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

// ---------- 가짜 AI ----------
// script(cli, o, i) → 답의 글. calls = 부른 순서
let calls = [], script = () => '네';
for (const cli of ['claude', 'codex', 'glm']) adapters[cli].turn = async o => { const i = calls.push({ cli, ...o }) - 1; assert.ok(i < 40, '끝없이 부른다'); const text = await script(cli, o, i); return { text, sessionId: o.sessionId ?? `${cli}-session-${i}`, usage: { input: 5, output: 1 } }; };
test.beforeEach(() => { calls = []; script = () => '네'; });

// ---------- 방 ----------
let n = 0;
const work = () => mkdtempSync(join(tmp, 'work-'));
const chat = (title, cli = 'claude', { cwd = work(), mode = 'solo', coach = null } = {}) => {
  const id = `chat-${++n}`, dir = join(root, id), st = R.createRoom(dir, { title, cwd, mode, with: mode === 'debate' ? 'claude,codex' : cli });
  if (coach) { st.coach = coach; R.saveState(dir, st); }
  return { id, dir, title, cwd };
};
const add = (c, e) => R.appendHistory(c.dir, R.loadHistory(c.dir), e);
const group = (...chats) => { const id = openGroup({ chats: chats.map(c => c.id) }); return { id, dir: join(root, id) }; };
const pair = () => group(chat('모델 방', 'claude'), chat('게임 방', 'codex'));
const talk = async (g, text) => { if (text) R.postToInbox(g.dir, text); const from = calls.length; await runGroup(g.dir, R.loadState(g.dir)); return calls.slice(from).map(c => c.cli); };
const log = g => R.loadHistory(g.dir);
const shape = g => log(g).map(e => e.kind === 'ai' ? e.id : e.kind === 'user' ? 'user' : e.event ?? e.status);
const until = async (ok, what, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise(r => setTimeout(r, 10)); } assert.fail(`기다리다 지침: ${what}`); };
const tick = () => new Promise(r => setTimeout(r, 5));

test('만들기: 있는 1:1 채팅 2개 이상만 된다. 없는 채팅·토론·코치 방·다른 그룹·같은 채팅 두 번은 초대할 수 없다', () => {
  // [B1][BV 1/2][EP·invalid]
  const a = chat('모델 방'), b = chat('게임 방', 'codex'), debate = chat('색 토론', 'claude', { mode: 'debate' }), coach = chat('코치', 'claude', { coach: 'game' }), other = pair();
  for (const [why, ids] of [['하나', [a.id]], ['같은 것 둘', [a.id, a.id]], ['없음', []]]) assert.throws(() => openGroup({ chats: ids }), /2개 이상/, why);
  for (const [why, bad] of [['없는 채팅', 'no-such-chat'], ['경로', '../root'], ['토론', debate.id], ['코치', coach.id], ['그룹', other.id]]) assert.throws(() => openGroup({ chats: [a.id, bad] }), /초대할 수 없/, why);
  const id = openGroup({ chats: [a.id, b.id, a.id] }), st = R.loadState(join(root, id));
  assert.equal(st.mode, 'group'); assert.deepEqual(st.members.map(m => [m.cli, m.room, m.title, m.sessionId]), [['claude', a.id, '모델 방', null], ['codex', b.id, '게임 방', null]]);
});

test('초대와 내보내기: 세 번째를 초대할 수 있고 같은 채팅은 다시 못 들인다. 3명에서는 내보내지만 2명에서는 못 내보낸다', () => {
  // [B1][ST][BV]
  const a = chat('모델 방'), b = chat('게임 방', 'codex'), c = chat('소리 방'), g = group(a, b), rooms = () => R.loadState(g.dir).members.map(m => m.room);
  const out = who => { R.postControl(g.dir, 'leave', who); R.applyControlIfIdle(g.dir); };
  assert.throws(() => inviteTo(g.dir, a.id), /이미/); assert.throws(() => inviteTo(g.dir, g.id), /초대할 수 없/);
  out('claude'); assert.deepEqual(rooms(), [a.id, b.id]);
  inviteTo(g.dir, c.id); assert.deepEqual(rooms(), [a.id, b.id, c.id]); assert.equal(log(g).at(-1).event, 'join');
  assert.deepEqual(R.loadState(g.dir).members.map(m => m.label), ['Claude 1', 'Codex', 'Claude 2']);
  out('codex'); assert.deepEqual(rooms(), [a.id, c.id]); assert.equal(log(g).at(-1).event, 'leave');
  out('claude'); assert.deepEqual(rooms(), [a.id, c.id]);
});

test('@로 부르기: 조사가 붙어도 되고, 번호까지 적으면 하나만·번호 없이는 둘 다. 메일 주소와 코드 블록 안의 @는 아니다', () => {
  // [B3][EP][DT]
  const members = [{ id: 'claude', cli: 'claude', label: 'Claude 1' }, { id: 'claude-2', cli: 'claude', label: 'Claude 2' }, { id: 'codex', cli: 'codex', label: 'Codex' }];
  for (const [text, want] of [['@Claude 2 봐', ['claude-2']], ['@Claude 2가 봐', ['claude-2']], ['@Claude 1만', ['claude']], ['@Claude가 봐', ['claude', 'claude-2']], ['@codex야', ['codex']], ['@Codex, 그리고 @Claude 2', ['codex', 'claude-2']],
    ['문의는 dev@codex.com 으로', []], ['```\n@Codex\n```\n끝', []], ['```js\nx\n```\n@Codex', ['codex']], ['@Codexy', []], ['Codex 어때', []], ['@모두', []]]) assert.deepEqual(called(text, members), want, text);
});

test('그냥 말하면 모두 차례로 읽는다: 뒤 AI는 앞 답을 읽고, [[pass]]는 답이 아니라 pass로 남고, 다음 번은 마지막에 답한 AI의 다음부터다', async () => {
  // [B2][Seq]
  const g = group(chat('모델 방'), chat('게임 방', 'codex'), chat('소리 방', 'glm'));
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
  // [B3][B4][L3·Neg]
  const g = pair();
  script = cli => cli === 'codex' ? '@Codex 나를 다시, 그리고 @Claude 확인해 줘' : '@Claude 혼잣말';
  assert.deepEqual(await talk(g, '@Codex 확인해'), ['codex', 'claude']);
  assert.match(calls[1].prompt, /Codex이\(가\) 당신을 불렀습니다/);
  assert.deepEqual(shape(g), ['user', 'codex', 'claude']);
});

test(`AI가 AI를 ${10}번 부르면 멈추고 그렇다고 적는다. 사용자가 다시 말하면 처음부터 센다`, async () => {
  // [B4][BV 10/11]
  assert.equal(HOPS, 10);
  const g = pair(); script = cli => cli === 'claude' ? '@Codex 어때' : '@Claude 어때';
  for (const round of [1, 2]) {
    assert.equal((await talk(g, '@Claude 시작')).length, 11, `${round}번째: 사용자가 부른 1번 + AI가 부른 10번`);
    assert.equal(log(g).at(-1).event, 'group-stopped', `${round}번째`);
  }
  assert.equal(log(g).filter(e => e.event === 'group-stopped').length, 2);
});

test('셋이 말할 때 둘이 서로 불러 10번을 넘기면, 아직 읽을 AI가 남아 있어도 멈췄다고 적는다', async () => {
  // [B4][Pair] 상한 × 차례가 남은 AI. 11번째 부름은 버려지므로 그 사실이 기록에 있어야 한다
  const g = group(chat('모델 방'), chat('게임 방', 'codex'), chat('소리 방', 'glm'));
  script = cli => ({ claude: '@Codex 어때', codex: '@Claude 어때', glm: '저는 좋습니다' })[cli];
  const order = await talk(g, '다들 어때?');
  assert.deepEqual([order.filter(c => c !== 'glm').length, order.at(-1)], [11, 'glm']);
  assert.equal(log(g).filter(e => e.event === 'group-stopped').length, 1);
});

test('한 AI가 실패해도 나머지는 답한다. 이어 가던 세션이 없어졌으면 새 세션으로 한 번만 다시 한다', async () => {
  // [B5][L2·EP] 세션 없이 실패 / 이어 가던 세션 분실 / 새 세션도 실패
  const g = pair(); const ses = () => calls.map(c => [c.cli, c.sessionId ?? null]);
  script = cli => { if (cli === 'claude') throw new Error('로그인이 풀렸습니다'); return '저는 됩니다'; };
  await talk(g, '안녕'); assert.deepEqual(ses(), [['claude', null], ['codex', null]]); assert.deepEqual(shape(g), ['user', 'group-failed', 'codex']); assert.match(log(g)[1].text, /로그인이 풀렸/);
  calls = []; script = (cli, o) => { if (o.sessionId) throw new Error('No conversation found'); return '새로 읽었습니다'; };
  await talk(g, '@Codex 다시'); assert.deepEqual(ses(), [['codex', 'codex-session-1'], ['codex', null]]); assert.equal(log(g).at(-1).text, '새로 읽었습니다');
  assert.match(calls[1].prompt, /안녕/, '새 세션은 앞의 그룹 대화를 다시 받는다');
  calls = []; script = () => { throw new Error('No conversation found'); };
  await talk(g, '@Codex 또'); assert.equal(calls.length, 2); assert.equal(log(g).at(-1).event, 'group-failed');
});

test('각 AI는 처음에 원래 채팅의 최근 대화를, 그 뒤에는 새로 오간 말만 읽기 전용으로 받는다. 원래 채팅의 기록은 그대로다', async () => {
  // [B6][Inv]
  const a = chat('모델 방'), b = chat('게임 방', 'codex'); add(a, { kind: 'user', text: '원래-모델-처음' }); add(b, { kind: 'ai', id: 'codex', label: 'Codex', text: '원래-게임-처음' });
  const g = group(a, b), files = c => ['history.jsonl', 'transcript.md', 'state.json'].map(f => readFileSync(join(c.dir, f), 'utf8'));
  let before = [files(a), files(b)];
  script = cli => `첫답-${cli}`; await talk(g, '그룹-첫말');
  const [c1, x1] = calls;
  assert.match(c1.prompt, /원래-모델-처음/); assert.doesNotMatch(c1.prompt, /원래-게임-처음/); assert.match(x1.prompt, /원래-게임-처음/); assert.match(x1.prompt, /첫답-claude/);
  assert.deepEqual(calls.map(c => [c.write, c.cwd]), [[false, a.cwd], [false, b.cwd]]);
  assert.deepEqual([files(a), files(b)], before);
  await tick(); add(a, { kind: 'user', text: '원래-모델-나중' }); before = [files(a), files(b)];
  calls = []; script = cli => `둘째답-${cli}`; await talk(g, '그룹-둘째말');
  const c2 = calls.find(c => c.cli === 'claude'), x2 = calls.find(c => c.cli === 'codex');
  assert.deepEqual([c2.sessionId, x2.sessionId, c2.write, x2.write], ['claude-session-0', 'codex-session-1', false, false]);
  for (const s of ['그룹-둘째말', '원래-모델-나중', '첫답-codex']) assert.ok(c2.prompt.includes(s), s);
  for (const s of ['첫답-claude', '그룹-첫말', '원래-모델-처음']) assert.ok(!c2.prompt.includes(s), `claude가 다시 받음: ${s}`);
  for (const s of ['첫답-codex', '그룹-첫말', '첫답-claude', '원래-게임-처음', '원래-모델-나중']) assert.ok(!x2.prompt.includes(s), `codex가 다시 받음: ${s}`);
  assert.deepEqual([files(a), files(b)], before);
});

test('말하는 도중에 온 새 말은 다음 AI부터 읽고, 그 말에서 부른 AI가 먼저다', async () => {
  // [B7][Seq]
  const g = group(chat('모델 방'), chat('게임 방', 'codex'), chat('소리 방', 'glm'));
  script = (cli, o, i) => { if (!i) R.postToInbox(g.dir, '@GLM 잠깐, 색은 파랑으로'); return `답-${cli}`; };
  const order = await talk(g, '색을 정하자');
  assert.equal(order[1], 'glm'); assert.match(calls[1].prompt, /색은 파랑으로/); assert.doesNotMatch(calls[0].prompt, /색은 파랑으로/);
  assert.deepEqual(shape(g).slice(0, 4), ['user', 'claude', 'user', 'glm']); assert.deepEqual(R.listInbox(g.dir), []);
});

test('중단하면 end/aborted가 남고 잠금이 풀리며, 다음 AI는 부르지 않는다', async () => {
  // [B7][ST] 말하는 중 → 중단. debate.mjs를 띄워 화면의 중단과 같은 stopRoom을 쓴다
  const g = group(chat('모델 방'), chat('게임 방')); R.postToInbox(g.dir, '오래 걸리는 일');
  const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', g.dir], { env: process.env, stdio: 'ignore' }); runners.push(p);
  await until(() => existsSync(started), '첫 AI 시작'); assert.equal(R.isBusy(g.dir), true);
  assert.ok(R.stopRoom(g.dir)); await until(() => p.exitCode !== null || p.signalCode, '끝');
  assert.deepEqual([log(g).at(-1).kind, log(g).at(-1).status], ['end', 'aborted']); assert.equal(readFileSync(started, 'utf8'), 'x');
  assert.deepEqual([R.lockHolder(g.dir), existsSync(join(g.dir, 'room.lock')), R.loadState(g.dir).status, R.loadState(g.dir).speaking], [null, false, 'idle', null]);
});

test('코치·감독·브리핑·토론 목록은 그룹 채팅을 보지 않고, 진행 중 목록에는 나온다', async () => {
  // [B8][L3·Neg]
  const repo = join(tmp, 'game'); mkdirSync(repo); assert.equal(spawnSync('git', ['-C', repo, 'init', '-q', '-b', 'main']).status, 0);
  const a = chat('원래 모델 채팅', 'claude', { cwd: repo }), b = chat('원래 게임 채팅', 'codex', { cwd: repo });
  const id = openGroup({ chats: [a.id, b.id], title: '셋이서 회의' }), g = { id, dir: join(root, id) };
  script = () => '좋습니다. 머지할까요?'; await talk(g, '어때?');
  const rooms = D.indexedRooms(), mine = rooms.find(r => r.id === id), name = rooms.find(r => r.id === a.id).projectName;
  assert.equal(mine.projectName, name, '같은 프로젝트의 채팅으로 만든 그룹은 그 프로젝트에 보인다 (아래 확인이 헛돌지 않게)');
  const d = D.dashboard(rooms, []); assert.ok([...d.waiting, ...d.merge, ...d.working, ...d.recent].some(r => r.id === id), '진행 중 목록');
  const sit = JSON.stringify(situation({ rooms, sessions: [], order: [name], lines: {}, asks: new Map() })); assert.ok(sit.includes(a.id)); assert.ok(!sit.includes(id), '감독');
  const brief = (await briefPlan({ rooms, sessions: [] })).items.map(x => x.id); assert.ok(!brief.includes(id), '브리핑');
  const coach = chat('게임 코치', 'claude', { cwd: repo, coach: name }), now = await coachNow(coach.dir); assert.match(now, /원래 모델 채팅/); assert.doesNotMatch(now, /셋이서 회의/, '코치');
  const home = (await homeTalks(repo)).map(x => x.id); assert.ok(home.includes(a.id)); assert.ok(!home.includes(id), '코치의 원래 폴더 대화');
  assert.ok(!D.searchRooms('', { mode: 'debate', limit: 1000 }).rooms.some(r => r.id === id), '토론 목록');
});
