// Orca 채팅·터미널 읽기와 보내기. 가짜 orca 명령으로 확인한다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-orca-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
const LOG = join(tmp, 'calls.jsonl'), FAKE = join(tmp, 'orca');
// 받은 인자를 기록하고, 명령마다 정해 둔 JSON을 돌려준다
writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(a) + '\\n');
const ok = result => console.log(JSON.stringify({ ok: true, result }));
if (a[0] === 'agent' && a[1] === 'list') ok({ agents: [
  { orcaSessionId: 'c1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/tmp/p/wizord', repo: 'wizord', workspace: 'main', hostId: 'local', paneKey: 'structured-agent-session-c1:x', title: '정리', lastAssistantMessage: '**끝났어**\\n자세히는…', updatedAt: 100 },
  { orcaSessionId: 'a1', kind: 'chat', agent: 'antigravity', state: 'done', worktreeId: 'r::/tmp/p/wizord', repo: 'wizord', workspace: 'main', hostId: 'local', paneKey: 'structured-agent-session-a1:x', title: '안티', lastAssistantMessage: '완료', updatedAt: 50 },
  { orcaSessionId: 't1', kind: 'terminal', agent: 'claude', state: 'working', worktreeId: 'r::/tmp/p/d100_fantasy', repo: 'd100_fantasy', workspace: 'feat/x', hostId: 'local', paneKey: 'tab1:leaf1', title: '시험판', lastAssistantMessage: '', updatedAt: 200 },
  { orcaSessionId: 'r1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/x', hostId: 'other', paneKey: 'p', title: '원격' },
] });
else if (a[0] === 'terminal' && a[1] === 'list') ok({ terminals: [{ handle: 'term_A', tabId: 'tab1', leafId: 'leaf1', writable: true }, { handle: 'term_B', tabId: 'tab2', leafId: 'leaf2', writable: true }] });
else if (a[1] === 'read') ok({ entries: [{ kind: 'message', role: 'assistant', text: '예전 답' }, { kind: 'message', role: 'assistant', text: '**끝났어**\\n\\n자세히는… 여기까지가 전문' }, { kind: 'tool', name: 'Bash' }, { kind: 'message', role: 'user', text: '/compact' }] });
else if (a[0] === 'terminal' && a[1] === 'close') ok({ close: {} });
else if (a[0] === 'repo') ok({ repos: [{ path: '/tmp/p/wizord', displayName: 'w' }, { path: '/tmp/p/d100_fantasy' }] });
else if (a[1] === 'send') ok({ accepted: true });
else { console.log(JSON.stringify({ ok: false, error: { message: 'nope' } })); process.exit(1); }
`);
chmodSync(FAKE, 0o755);
process.env.DUGOUT_ORCA = FAKE;
const { orcaAgents, agentDetail, sendToAgent, closeAgent, orcaRepos } = await import('../lib/orca.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const calls = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];

test('이 맥의 채팅·터미널만, 일하는 중 먼저 읽는다', async () => {
  const list = await orcaAgents();
  assert.deepEqual(list.map(a => [a.id, a.kind, a.agent, a.projectName, a.status]), [['t1', 'terminal', 'claude', 'd100_fantasy', 'working'], ['c1', 'chat', 'claude', 'wizord', 'idle'], ['a1', 'chat', 'agy', 'wizord', 'idle']]);
  assert.equal(list[1].reply.text, '끝났어');
  assert.equal(list[1].text, '**끝났어**\n자세히는…');
  assert.equal(list[2].reply.label, 'Antigravity');
  assert.equal(list[0].reply, null);
});

test('채팅은 agent send, 터미널은 그 칸의 터미널에 입력하고 Enter', async () => {
  rmSync(LOG, { force: true });
  await sendToAgent('c1', ' 커밋해 ');
  await sendToAgent('t1', '테스트 돌려');
  const sends = calls().filter(a => a[1] === 'send');
  assert.deepEqual(sends[0], ['agent', 'send', 'orca_session_id:c1', '커밋해', '--json']);
  assert.deepEqual(sends[1], ['terminal', 'send', '--terminal', 'term_A', '--text', '테스트 돌려', '--enter', '--json']);
});

test('없는 채팅이나 빈 글은 보내지 않는다', async () => {
  rmSync(LOG, { force: true });
  await assert.rejects(sendToAgent('nope', '안녕'), /찾지 못했습니다/);
  await assert.rejects(sendToAgent('c1', '  '), /보낼 글이 없습니다/);
  assert.equal(calls().filter(a => a[1] === 'send').length, 0);
});

test('Orca가 없으면 null', async () => {
  process.env.DUGOUT_ORCA = join(tmp, 'missing');
  assert.equal(await orcaAgents(), null);
  process.env.DUGOUT_ORCA = FAKE;
});

test('채팅 하나를 열면 마지막 답 전문을 준다. 없는 채팅은 null', async () => {
  const d = await agentDetail('c1');
  assert.deepEqual([d.id, d.title, d.status, d.text], ['c1', '정리', 'idle', '**끝났어**\n\n자세히는… 여기까지가 전문']);
  assert.deepEqual(d.entries.map(e => e.role), ['ai', 'ai', 'user']); // 목록은 줄인 글, 열면 전문
  assert.equal(await agentDetail('r1'), null); // 다른 맥의 채팅
  assert.equal(await agentDetail('없음'), null);
});

test('터미널 세션만 그 칸 하나를 닫는다. 채팅은 거절한다', async () => {
  rmSync(LOG, { force: true });
  await closeAgent('t1');
  await assert.rejects(closeAgent('c1'), /Orca에서 우클릭/);
  await assert.rejects(closeAgent('nope'), /찾지 못했습니다/);
  assert.deepEqual(calls().filter(a => a[1] === 'close'), [['terminal', 'close', '--terminal', 'term_A', '--json']]);
});

test('레포 이름은 Orca 순서대로, Orca가 없으면 빈 목록', async () => {
  assert.deepEqual(await orcaRepos(), ['wizord', 'd100_fantasy']);
  process.env.DUGOUT_ORCA = join(tmp, 'missing');
  assert.deepEqual(await orcaRepos(), []);
  process.env.DUGOUT_ORCA = FAKE;
});
