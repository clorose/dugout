// Orca 채팅·터미널 읽기와 보내기. 가짜 orca 명령으로 확인한다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-orca-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
const LOG = join(tmp, 'calls.jsonl'), SCENARIO = join(tmp, 'scenario.json'), FAKE = join(tmp, 'orca');
// 받은 인자를 기록하고, 명령마다 정해 둔 JSON을 돌려준다. 시나리오 파일로 목록·응답을 바꾸거나 거절·깨진 응답을 낸다
//   { agents, terminals, entries, limited, repos, fail: { 'agent list': '이유' }, raw: { 'agent list': '글자 그대로' } }
writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(a) + '\\n');
let sc = {}; try { sc = JSON.parse(fs.readFileSync(${JSON.stringify(SCENARIO)}, 'utf8')); } catch {}
const ok = result => console.log(JSON.stringify({ ok: true, result }));
const key = a[0] + ' ' + a[1];
if (sc.raw && sc.raw[key] != null) { process.stdout.write(sc.raw[key]); process.exit(0); }
if (sc.fail && sc.fail[key]) { console.log(JSON.stringify({ ok: false, error: { message: sc.fail[key] } })); process.exit(1); }
if (a[0] === 'agent' && a[1] === 'list') ok({ agents: sc.agents || [
  { orcaSessionId: 'c1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/tmp/p/wizord', repo: 'wizord', workspace: 'main', hostId: 'local', paneKey: 'structured-agent-session-c1:x', title: '정리', lastAssistantMessage: '**끝났어**\\n자세히는…', updatedAt: 100 },
  { orcaSessionId: 'a1', kind: 'chat', agent: 'antigravity', state: 'done', worktreeId: 'r::/tmp/p/wizord', repo: 'wizord', workspace: 'main', hostId: 'local', paneKey: 'structured-agent-session-a1:x', title: '안티', lastAssistantMessage: '완료', updatedAt: 50 },
  { orcaSessionId: 't1', kind: 'terminal', agent: 'claude', state: 'working', worktreeId: 'r::/tmp/p/d100_fantasy', repo: 'd100_fantasy', workspace: 'feat/x', hostId: 'local', paneKey: 'tab1:leaf1', title: '시험판', lastAssistantMessage: '', updatedAt: 200 },
  { orcaSessionId: 'r1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/x', hostId: 'other', paneKey: 'p', title: '원격' },
] });
else if (a[0] === 'terminal' && a[1] === 'list') ok({ terminals: sc.terminals || [{ handle: 'term_A', tabId: 'tab1', leafId: 'leaf1', writable: true }, { handle: 'term_B', tabId: 'tab2', leafId: 'leaf2', writable: true }] });
else if (a[1] === 'read') ok({ entries: sc.entries || [{ kind: 'message', role: 'assistant', text: '예전 답' }, { kind: 'message', role: 'assistant', text: '**끝났어**\\n\\n자세히는… 여기까지가 전문' }, { kind: 'tool', name: 'Bash' }, { kind: 'message', role: 'user', text: '/compact' }], ...(sc.limited && { limited: true }) });
else if (a[0] === 'terminal' && a[1] === 'close') ok({ close: {} });
else if (a[0] === 'repo') ok({ repos: sc.repos || [{ path: '/tmp/p/wizord', displayName: 'w' }, { path: '/tmp/p/d100_fantasy' }] });
else if (a[1] === 'send') ok({ accepted: true });
else { console.log(JSON.stringify({ ok: false, error: { message: 'nope' } })); process.exit(1); }
`);
chmodSync(FAKE, 0o755);
process.env.DUGOUT_ORCA = FAKE;
const { orcaAgents, agentDetail, sendToAgent, closeAgent, orcaRepos, fullAnswer } = await import('../lib/orca.mjs'), { firstLine } = await import('../lib/preview.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const calls = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
// 테스트마다 기록을 비우고 시나리오를 새로 깐다 (앞 테스트가 남긴 것에 기대지 않게)
const reset = (scenario = {}) => { rmSync(LOG, { force: true }); writeFileSync(SCENARIO, JSON.stringify(scenario)); };
// Orca가 깔려 있지 않은 기기를 흉내 낸다. 실패해도 경로를 되돌린다
const withoutOrca = async fn => { process.env.DUGOUT_ORCA = join(tmp, 'missing'); try { return await fn(); } finally { process.env.DUGOUT_ORCA = FAKE; } };
const agent = o => ({ orcaSessionId: 'x1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/tmp/p/blog', repo: 'blog', workspace: 'main', hostId: 'local', paneKey: 'tabX:leafX', title: '블로그', lastAssistantMessage: '끝', updatedAt: 10, ...o });

// ---------- firstLine ----------
// [DT] 미리보기 한 줄: 글자가 있는 첫 줄만, 굵게·코드·제목 표시는 뺀다
test('미리보기 한 줄은 글자가 있는 첫 줄에서 굵게·코드·제목 표시를 뺀 것이다', () => {
  const rows = [
    ['**끝났어**\n자세히는 아래에', '끝났어'],
    ['\n\n   \n## 요약\n본문', '요약'],
    ['`pnpm test`가 통과했습니다', 'pnpm test가 통과했습니다'],
    ['', ''], [null, ''], [undefined, ''],
  ];
  for (const [text, want] of rows) assert.equal(firstLine(text), want, JSON.stringify(text));
});

// [L2·BV] 140자까지는 그대로, 넘으면 줄이고 …를 붙인다
test('미리보기 한 줄은 140자까지 그대로고 141자부터 줄인다', () => {
  assert.equal(firstLine('가'.repeat(140)), '가'.repeat(140));
  assert.equal(firstLine('가'.repeat(141)), '가'.repeat(140) + '…');
  assert.equal(firstLine('테스트 통과', 3), '테스트…');
});

// ---------- orcaAgents ----------
// [L1·EP] 이 맥의 채팅·터미널만, 일하는 중 먼저
test('이 맥의 채팅·터미널만, 일하는 중 먼저 읽는다', async () => {
  reset();
  const list = await orcaAgents();
  assert.deepEqual(list.map(a => [a.id, a.kind, a.agent, a.projectName, a.status]), [['t1', 'terminal', 'claude', 'd100_fantasy', 'working'], ['c1', 'chat', 'claude', 'wizord', 'idle'], ['a1', 'chat', 'agy', 'wizord', 'idle']]);
  assert.equal(list[1].reply.text, '끝났어');
  assert.equal(list[1].text, '**끝났어**\n자세히는…');
  assert.equal(list[2].reply.label, 'Antigravity');
  assert.equal(list[0].reply, null);
  assert.deepEqual(calls(), [['agent', 'list', '--json']]);
});

// [L1·EP] 세션 한 줄에 실리는 것: 프로젝트 경로·브랜치·칸·바뀐 시각·상태
test('Orca가 준 세션 정보를 프로젝트·브랜치·칸·상태로 옮긴다', async () => {
  reset();
  const c1 = (await orcaAgents()).find(a => a.id === 'c1');
  assert.deepEqual(c1, { id: 'c1', kind: 'chat', agent: 'claude', title: '정리', project: '/tmp/p/wizord', projectName: 'wizord', branch: 'main', where: 'Orca', status: 'idle', state: 'done', since: 100, text: '**끝났어**\n자세히는…', reply: { label: 'Claude', text: '끝났어' }, pane: 'structured-agent-session-c1:x' });
});

// [DT] ARCHITECTURE·CHANGELOG 0.2.0: antigravity/gemini는 agy로 정규화한다
test('antigravity와 gemini 세션은 agy로 읽고 Antigravity로 표시한다', async () => {
  reset({ agents: [agent({ orcaSessionId: 'g1', agent: 'gemini', updatedAt: 2 }), agent({ orcaSessionId: 'g2', agent: 'antigravity', updatedAt: 1 })] });
  assert.deepEqual((await orcaAgents()).map(a => [a.id, a.agent, a.reply.label]), [['g1', 'agy', 'Antigravity'], ['g2', 'agy', 'Antigravity']]);
});

// [L2·EP] Orca가 덜 준 값: 작업 폴더가 없으면 프로젝트 없음, 레포 이름이 없으면 폴더 이름, 답이 없으면 미리보기 없음
test('Orca가 작업 폴더·레포 이름·마지막 답을 안 주면 비워 두거나 폴더 이름으로 채운다', async () => {
  reset({ agents: [
    agent({ orcaSessionId: 'n1', worktreeId: undefined, repo: undefined, workspace: undefined, title: undefined, lastAssistantMessage: undefined, updatedAt: undefined, paneKey: undefined }),
    agent({ orcaSessionId: 'n2', repo: undefined, worktreeId: 'r::/tmp/p/api-server' }),
  ] });
  const by = Object.fromEntries((await orcaAgents()).map(a => [a.id, a]));
  assert.deepEqual([by.n1.project, by.n1.projectName, by.n1.branch, by.n1.title, by.n1.since, by.n1.text, by.n1.reply, by.n1.pane], [null, null, null, null, null, '', null, null]);
  assert.deepEqual([by.n2.project, by.n2.projectName], ['/tmp/p/api-server', 'api-server']);
});

// [L1·EP] 허락을 기다리는 상태(blocked)는 쉬는 중으로 치되 상태 이름은 그대로 넘긴다 (대기열이 이 값으로 보내기를 미룬다)
test('일하는 중이 아닌 상태는 쉬는 중으로 읽되 Orca의 상태 이름을 그대로 싣는다', async () => {
  reset({ agents: [agent({ orcaSessionId: 'b1', state: 'blocked', updatedAt: 3 }), agent({ orcaSessionId: 'w1', state: 'working', updatedAt: 2 }), agent({ orcaSessionId: 'd1', state: 'done', updatedAt: 1 })] });
  assert.deepEqual((await orcaAgents()).map(a => [a.id, a.status, a.state]), [['w1', 'working', 'working'], ['b1', 'idle', 'blocked'], ['d1', 'idle', 'done']]);
});

// [L2·EP][Assumption] hostId가 없는 세션은 이 맥의 것으로 본다 (구현의 기본값)
test('어느 기기인지 적히지 않은 세션은 이 맥의 것으로 읽는다', async () => {
  reset({ agents: [agent({ orcaSessionId: 'h1', hostId: undefined }), agent({ orcaSessionId: 'h2', hostId: 'ssh-box' })] });
  assert.deepEqual((await orcaAgents()).map(a => a.id), ['h1']);
});

// [L2·EP·invalid] Orca가 없거나 대답이 이상하면 null (대시보드는 그때 다른 출처만 본다). 원인별로 따로 본다
test('Orca가 없으면 null', async () => {
  reset();
  assert.equal(await withoutOrca(() => orcaAgents()), null);
  assert.deepEqual(calls(), []);
});
test('Orca가 목록을 거절하면 null', async () => {
  reset({ fail: { 'agent list': 'Orca is not running' } });
  assert.equal(await orcaAgents(), null);
});
test('Orca의 대답이 JSON이 아니면 null', async () => {
  reset({ raw: { 'agent list': 'Orca is starting…\n' } });
  assert.equal(await orcaAgents(), null);
});

// ---------- fullAnswer ----------
// [L1·EP] ARCHITECTURE: agent list는 채팅 마지막 답을 200자로 줄이므로 전문은 fullAnswer(agent read)를 쓴다. AGENTS: 답장하는 곳에는 마지막 답 전문
test('채팅의 마지막 답 전문은 대화 기록에서 줄인 글로 시작하는 답을 찾아 준다', async () => {
  const full = `배포 준비가 끝났습니다.\n\n1. 마이그레이션 ${'확인 '.repeat(60)}\n2. 롤백 절차는 docs/deploy.md에 적었습니다.\n\n지금 배포할까요?`;
  const cut = full.replace(/\s+/g, ' ').trim().slice(0, 200); // Orca 목록: 200자로 줄이고 줄바꿈을 없앤다
  reset({ entries: [{ kind: 'message', role: 'user', text: '배포 준비해줘' }, { kind: 'message', role: 'assistant', text: full }] });
  assert.equal(await fullAnswer({ id: 'c1', kind: 'chat', text: cut }), full);
  assert.deepEqual(calls(), [['agent', 'read', 'orca_session_id:c1', '--limit', '50', '--json']]);
});

// [Prio] 같은 말로 시작하는 답이 여럿이면 가장 나중 것이 마지막 답이다. 사용자가 같은 글을 쳤어도 답이 아니다
test('같은 말로 시작하는 답이 여럿이면 가장 나중 답을 고르고, 사용자의 말은 고르지 않는다', async () => {
  reset({ entries: [
    { kind: 'message', role: 'assistant', text: '테스트 통과했습니다. (어제 것)' },
    { kind: 'message', role: 'assistant', text: '테스트 통과했습니다. 이번에는 e2e까지 돌렸습니다.' },
    { kind: 'message', role: 'user', text: '테스트 통과했습니다. 라고만 하지 말고 자세히' },
  ] });
  assert.equal(await fullAnswer({ id: 'c1', kind: 'chat', text: '테스트 통과했습니다.' }), '테스트 통과했습니다. 이번에는 e2e까지 돌렸습니다.');
});

// [L2·EP·invalid] 전문을 못 구하면 줄인 글 그대로. 원인별로 따로 본다
test('대화 기록을 못 읽으면 줄인 글을 그대로 준다', async () => {
  reset({ fail: { 'agent read': 'session not found' } });
  assert.equal(await fullAnswer({ id: 'c1', kind: 'chat', text: '줄인 답' }), '줄인 답');
});
test('대화 기록에 같은 답이 없으면 줄인 글을 그대로 준다', async () => {
  reset({ entries: [{ kind: 'message', role: 'assistant', text: '전혀 다른 답' }] });
  assert.equal(await fullAnswer({ id: 'c1', kind: 'chat', text: '줄인 답' }), '줄인 답');
});

// [L3·Neg] 터미널은 줄이지 않고, 답이 없으면 찾을 것이 없다 → Orca를 부르지 않는다
test('터미널 세션과 답이 없는 채팅은 Orca에 다시 묻지 않는다', async () => {
  reset();
  assert.equal(await fullAnswer({ id: 't1', kind: 'terminal', text: '터미널의 답' }), '터미널의 답');
  assert.equal(await fullAnswer({ id: 'c1', kind: 'chat', text: '' }), '');
  assert.deepEqual(calls(), []);
});

// ---------- agentDetail ----------
// [L1·EP] 채팅 하나를 열면 마지막 답 전문과 최근 대화
test('채팅 하나를 열면 마지막 답 전문을 준다. 없는 채팅은 null', async () => {
  reset();
  const d = await agentDetail('c1');
  assert.deepEqual([d.id, d.title, d.status, d.text], ['c1', '정리', 'idle', '**끝났어**\n\n자세히는… 여기까지가 전문']);
  assert.deepEqual(d.entries.map(e => e.role), ['ai', 'ai', 'user']); // 목록은 줄인 글, 열면 전문
  assert.equal(await agentDetail('r1'), null); // 다른 맥의 채팅
  assert.equal(await agentDetail('없음'), null);
});

// [L1·EP] README: 기록을 찾지 못한 Orca 세션은 Orca가 주는 최근 대화만 → 더 있는지(limited)를 그대로 알린다
test('최근 대화는 사용자와 AI의 말만 싣고, Orca가 더 있다고 하면 그렇게 알린다', async () => {
  reset({ limited: true, entries: [
    { kind: 'message', role: 'user', text: '로그인 고쳐줘' }, { kind: 'tool', name: 'Edit' }, { kind: 'message', role: 'system', text: '시스템 알림' },
    { kind: 'message', role: 'assistant', text: '   ' }, { kind: 'message', role: 'assistant', text: '**끝났어**\n자세히는… 로그인 고쳤어' },
  ] });
  const d = await agentDetail('c1');
  assert.deepEqual(d.entries, [{ role: 'user', text: '로그인 고쳐줘' }, { role: 'ai', text: '**끝났어**\n자세히는… 로그인 고쳤어' }]);
  assert.equal(d.limited, true);
  assert.deepEqual([d.agent, d.project], ['claude', '/tmp/p/wizord']);
  reset();
  assert.equal((await agentDetail('c1')).limited, false);
});

// [L2·EP·invalid] 대화 기록을 못 읽어도 목록의 줄인 답으로 열린다
test('대화 기록을 못 읽으면 줄인 답과 빈 대화로 연다', async () => {
  reset({ fail: { 'agent read': 'timeout' } });
  const d = await agentDetail('c1');
  assert.deepEqual([d.id, d.text, d.entries, d.limited], ['c1', '**끝났어**\n자세히는…', [], false]);
});

// ---------- orcaRepos ----------
// [L1·EP] README: 프로젝트 순서는 처음에 Orca의 레포 순서를 따른다
test('레포 이름은 Orca 순서대로, Orca가 없으면 빈 목록', async () => {
  reset();
  assert.deepEqual(await orcaRepos(), ['wizord', 'd100_fantasy']);
  assert.deepEqual(await withoutOrca(() => orcaRepos()), []);
});

// [L2·EP] 같은 이름은 한 번만, 경로가 없으면 표시 이름으로
test('레포 이름은 겹치면 한 번만 싣고, 경로가 없으면 표시 이름을 쓴다', async () => {
  reset({ repos: [{ path: '/tmp/p/blog' }, { path: '/tmp/work/blog' }, { displayName: 'notes' }, { path: '' }, { path: '/tmp/p/api' }] });
  assert.deepEqual(await orcaRepos(), ['blog', 'notes', 'api']);
});

// [L2·EP·invalid] 구현 주석: Orca가 없으면 [], 대답하지 않으면 null (없는 것과 잠깐 못 읽은 것을 가린다)
test('Orca가 있는데 레포 목록을 못 주면 빈 목록이 아니라 null이다', async () => {
  reset({ fail: { 'repo list': 'busy' } });
  assert.equal(await orcaRepos(), null);
});

// ---------- sendToAgent ----------
// [L1·EP] ARCHITECTURE: 채팅은 orca agent send, 터미널은 orca terminal send --enter
test('채팅은 agent send, 터미널은 그 칸의 터미널에 입력하고 Enter', async () => {
  reset();
  assert.deepEqual(await sendToAgent('c1', ' 커밋해 '), { ok: true });
  assert.deepEqual(await sendToAgent('t1', '테스트 돌려'), { ok: true });
  const sends = calls().filter(a => a[1] === 'send');
  assert.deepEqual(sends[0], ['agent', 'send', 'orca_session_id:c1', '커밋해', '--json']);
  assert.deepEqual(sends[1], ['terminal', 'send', '--terminal', 'term_A', '--text', '테스트 돌려', '--enter', '--json']);
  assert.equal(sends.length, 2);
});

// [DT] README: [지금 보내기]는 틈을 기다리지 않는다 → 채팅은 --now로 끼어든다. 터미널은 붙여 넣기라 따로 표시가 없다
test('지금 보내기는 채팅에만 --now를 붙인다', async () => {
  reset();
  await sendToAgent('c1', '멈추고 이것부터 해줘', { now: true });
  await sendToAgent('t1', '멈추고 이것부터 해줘', { now: true });
  assert.deepEqual(calls().filter(a => a[1] === 'send'), [
    ['agent', 'send', 'orca_session_id:c1', '멈추고 이것부터 해줘', '--now', '--json'],
    ['terminal', 'send', '--terminal', 'term_A', '--text', '멈추고 이것부터 해줘', '--enter', '--json'],
  ]);
});

// [L1·EP] 여러 줄은 한 번에 보낸다 (줄마다 따로 보내지 않는다)
test('여러 줄 글은 줄바꿈을 지킨 채 한 번에 보낸다', async () => {
  reset();
  await sendToAgent('c1', '첫째 줄\n둘째 줄\n\n넷째 줄');
  assert.deepEqual(calls().filter(a => a[1] === 'send'), [['agent', 'send', 'orca_session_id:c1', '첫째 줄\n둘째 줄\n\n넷째 줄', '--json']]);
});

// [L2·EP·invalid] 없는 채팅이나 빈 글은 보내지 않는다
test('없는 채팅이나 빈 글은 보내지 않는다', async () => {
  reset();
  await assert.rejects(sendToAgent('nope', '안녕'), koRe('err.orcaChatGone'));
  await assert.rejects(sendToAgent('c1', '  '), koRe('err.nothingToSay'));
  assert.equal(calls().filter(a => a[1] === 'send').length, 0);
});

// [L2·EP·invalid] 보내지 못하는 까닭마다 따로: 다른 기기의 채팅, Orca 없음, 쓸 수 없는 터미널, 사라진 터미널, Orca의 거절
test('다른 기기의 Orca 채팅에는 보내지 않는다', async () => {
  reset();
  await assert.rejects(sendToAgent('r1', '안녕'), koRe('err.orcaChatGone'));
  assert.equal(calls().filter(a => a[1] === 'send').length, 0);
});
test('Orca가 없으면 보내기는 채팅을 못 찾았다고 알린다', async () => {
  reset();
  await assert.rejects(withoutOrca(() => sendToAgent('c1', '안녕')), koRe('err.orcaChatGone'));
  assert.deepEqual(calls(), []);
});
test('쓸 수 없는 터미널에는 보내지 않는다', async () => {
  reset({ terminals: [{ handle: 'term_A', tabId: 'tab1', leafId: 'leaf1', writable: false }] });
  await assert.rejects(sendToAgent('t1', '테스트 돌려'), koRe('err.orcaTermWrite'));
  assert.equal(calls().filter(a => a[1] === 'send').length, 0);
});
test('칸이 사라진 터미널에는 보내지 않는다 (다른 터미널에 잘못 넣지 않는다)', async () => {
  reset({ terminals: [{ handle: 'term_B', tabId: 'tab2', leafId: 'leaf2', writable: true }, { handle: 'term_C', tabId: 'tab1', leafId: 'leaf9', writable: true }] });
  await assert.rejects(sendToAgent('t1', '테스트 돌려'), koRe('err.orcaTermWrite'));
  assert.equal(calls().filter(a => a[1] === 'send').length, 0);
});
test('Orca가 보내기를 거절하면 Orca의 이유를 그대로 알린다', async () => {
  reset({ fail: { 'agent send': 'Session is archived' } });
  await assert.rejects(sendToAgent('c1', '안녕'), /^Error: Session is archived$/);
});

// ---------- closeAgent ----------
// [L1·EP][L3·Neg] ARCHITECTURE: 터미널만 orca terminal close --terminal로 닫는다. 채팅은 닫기 명령이 없다
test('터미널 세션만 그 칸 하나를 닫는다. 채팅은 거절한다', async () => {
  reset();
  assert.deepEqual(await closeAgent('t1'), { ok: true });
  await assert.rejects(closeAgent('c1'), koRe('err.orcaChatDelete'));
  await assert.rejects(closeAgent('nope'), koRe('err.orcaSessionGone'));
  assert.deepEqual(calls().filter(a => a[1] === 'close'), [['terminal', 'close', '--terminal', 'term_A', '--json']]);
});

// [L2·EP·invalid] 닫지 못하는 까닭마다 따로: Orca가 대답하지 않음, 터미널이 이미 사라짐
test('Orca가 대답하지 않으면 닫지 않고 잠시 뒤 다시 하라고 알린다', async () => {
  reset({ fail: { 'agent list': 'timeout' } });
  await assert.rejects(closeAgent('t1'), koRe('err.orcaSilent'));
  assert.equal(calls().filter(a => a[1] === 'close').length, 0);
});
test('터미널이 이미 사라졌으면 다른 터미널을 닫지 않는다', async () => {
  reset({ terminals: [{ handle: 'term_B', tabId: 'tab2', leafId: 'leaf2', writable: true }] });
  await assert.rejects(closeAgent('t1'), koRe('err.orcaTermGone'));
  assert.equal(calls().filter(a => a[1] === 'close').length, 0);
});

test('목록 한 줄: 붙인 그림의 경로 대신 "그림"과 뒤에 쓴 말을, Orca가 띄운 HTML은 제목을 보인다', () => {
  const img = '[이미지: /Users/a b/.dugout/uploads/20261224-020947-e39164a4.webp]';
  assert.equal(firstLine(`${img} \n\n이건 뭐야?`), `${ko('list.image')} · 이건 뭐야?`);
  assert.equal(firstLine(`${img} ${img}`), ko('list.images', { n: 2 }));
  assert.equal(firstLine('::orca-visual{file="a.html" title="지역별 지연"}\n설명'), '지역별 지연');
  assert.equal(firstLine('[이미지: 설명만] 그대로'), '[이미지: 설명만] 그대로');
  assert.equal(firstLine('[PR 12](https://x.y/a_(b)) 올렸습니다'), 'PR 12 올렸습니다'); assert.equal(firstLine('보세요: [문서](https://x.y/아주-긴-주'), '보세요: 문서', '받을 때 이미 잘린 주소'); assert.equal(firstLine('배열 [1] (둘째)'), '배열 [1] (둘째)');
});
