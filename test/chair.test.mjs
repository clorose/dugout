// 의장: 토론자가 말할 때마다 다음 발언자·논점 경고·끝낼지를 정하고, 끝낼 때 결론을 쓴다 (가짜 CLI).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const DEBATE = new URL('../debate.mjs', import.meta.url).pathname;
// 의장 요청이면 CHAIR 환경 변수의 답을 차례대로 낸다 (마지막 답은 반복). 토론자면 받은 프롬프트를 남기고 의견만 낸다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const p = fs.readFileSync(0, 'utf8'), name = path.basename(process.argv[1]), dir = process.env.LOG;
let reply;
if (p.includes('[진행 요청] 다음 진행') || p.includes('반드시 end를')) {
  const answers = JSON.parse(process.env.CHAIR), f = path.join(dir, 'chair-n');
  const n = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0; fs.writeFileSync(f, String(n + 1));
  fs.writeFileSync(path.join(dir, 'chair-' + n + '.txt'), p);
  const a = p.includes('반드시 end를') ? { end: true, conclusion: '시간이 다 돼서 낸 결론' } : answers[Math.min(n, answers.length - 1)];
  reply = '\\u0060\\u0060\\u0060json\\n' + JSON.stringify(a) + '\\n\\u0060\\u0060\\u0060';
} else {
  fs.appendFileSync(path.join(dir, name + '.txt'), p + '\\n=====\\n');
  // EMPTY에 이름이 있으면 그 참가자는 처음 한 번 빈 답을 낸다. 다시 물으면(빈 답 안내) 답한다. EMPTY_ALWAYS면 계속 빈 답
  const e = path.join(dir, 'empty-' + name);
  if (process.env.EMPTY === name && (process.env.EMPTY_ALWAYS || !fs.existsSync(e))) { fs.writeFileSync(e, '1'); reply = ''; }
  else reply = p.includes('답 글이 비어 있었습니다') ? name + '의 다시 쓴 의견' : name + '의 의견';
}
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's-' + name, usage: {} }));
else {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
}
`;

function setup(chairAnswers, more = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'dugout-chair-')), bin = join(tmp, 'bin'), root = join(tmp, 'rooms'), log = join(tmp, 'log'), cwd = join(tmp, 'work');
  for (const d of [bin, root, log, cwd]) mkdirSync(d, { recursive: true });
  for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DUGOUT_ROOT: root, LOG: log, CHAIR: JSON.stringify(chairAnswers), ...more };
  const run = (...args) => new Promise((res, rej) => spawn(process.execPath, [DEBATE, ...args, '--cwd', cwd], { env, stdio: 'ignore' }).on('exit', c => c ? rej(new Error(`exit ${c}`)) : res()));
  const room = () => join(root, readdirSync(root).find(f => !f.startsWith('.')));
  const history = () => readFileSync(join(room(), 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const state = () => JSON.parse(readFileSync(join(room(), 'state.json'), 'utf8'));
  const read = f => readFileSync(join(log, f), 'utf8');
  return { tmp, run, history, state, read };
}

test('의장이 경고하고 다음 발언자를 고르고, 모두 말한 뒤에야 끝내며 결론을 쓴다', { timeout: 30000 }, async t => {
  const s = setup([
    // 첫 판단: 끝내자고 해도 Codex가 아직 안 말했으니 끝나지 않는다
    { warn: 'Claude 님, 질문은 랭킹 기준입니다. 거기로 돌아가세요.', next: 'Codex', end: true, conclusion: '너무 이른 결론' },
    { end: true, conclusion: '랭킹은 최근 7일 기준으로 한다.', worker: 'Codex' },
  ]);
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('랭킹 기준을 정하자', '--with', 'claude,codex', '--chair', 'claude');
  const h = s.history();
  assert.deepEqual(h.map(e => e.kind), ['user', 'ai', 'chair', 'ai', 'chair', 'end']);
  assert.deepEqual([h[1].id, h[3].id], ['claude', 'codex']);
  assert.equal(h[2].text, '⚠️ Claude 님, 질문은 랭킹 기준입니다. 거기로 돌아가세요. 다음은 Codex 님.');
  assert.equal(h[4].text, '쟁점이 정리돼 토론을 마칩니다.');
  assert.equal(h[5].status, 'consensus');
  assert.equal(h[5].proposal.text, '랭킹은 최근 7일 기준으로 한다.');
  assert.equal(s.state().proposal.by, 'codex', '의장이 고른 작업 담당');
  // 토론자는 의장 규칙을 받고 투표 JSON은 요구받지 않는다. 다음 토론자는 의장 경고를 읽는다
  const codex = s.read('codex.txt');
  assert.match(codex, /이 토론은 \[의장\]이 진행합니다/);
  assert.doesNotMatch(codex, /"proposal": null, "vote": null/);
  assert.match(codex, /\[의장\] ⚠️ Claude 님/);
  // 의장은 처음엔 브리핑과 전체 대화, 두 번째엔 그 뒤 기록만 받는다
  assert.match(s.read('chair-0.txt'), /당신은 이 대화방의 "의장"입니다/);
  assert.doesNotMatch(s.read('chair-1.txt'), /당신은 이 대화방의 "의장"입니다/);
  assert.match(s.read('chair-1.txt'), /\[Codex\]\ncodex의 의견/);
});

test('의장이 끝내지 않으면 최대 라운드에서 결론을 쓰게 한다', { timeout: 30000 }, async t => {
  const s = setup([{}]);
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('주제', '--with', 'claude,codex', '--chair', 'claude', '--max-rounds', '1');
  const h = s.history(), end = h.at(-1);
  assert.equal(h.filter(e => e.kind === 'ai').length, 2);
  assert.deepEqual([end.status, end.proposal.text], ['consensus', '시간이 다 돼서 낸 결론']);
});

test('의장 없는 방은 예전처럼 찬반 규칙을 받는다', { timeout: 30000 }, async t => {
  const s = setup([{}]);
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('주제', '--with', 'claude,codex', '--max-rounds', '1');
  assert.match(s.read('claude.txt'), /"proposal": null, "vote": null/);
  assert.equal(s.state().chair, null);
  assert.ok(!s.history().some(e => e.kind === 'chair'));
});

test('답이 비면(Claude) 같은 세션에 한 번 더 묻고, 그래도 비면 건너뛴다', { timeout: 30000 }, async t => {
  const s = setup([{ next: 'Codex' }, { end: true, conclusion: '끝' }], { EMPTY: 'claude' });
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('주제', '--with', 'claude,codex', '--chair', 'claude');
  const h = s.history(), c = h.find(e => e.kind === 'ai' && e.id === 'claude');
  assert.equal(c.text, 'claude의 다시 쓴 의견');
  assert.ok(!h.some(e => /비어 있어/.test(e.text ?? '')));
  assert.match(s.read('claude.txt'), /답 글이 비어 있었습니다/);

  const z = setup([{ next: 'Codex' }, { end: true, conclusion: '끝' }], { EMPTY: 'claude', EMPTY_ALWAYS: '1' });
  t.after(() => rmSync(z.tmp, { recursive: true, force: true }));
  await z.run('주제', '--with', 'claude,codex', '--chair', 'claude');
  const skips = z.history().filter(e => e.kind === 'system' && /Claude 님의 응답이 비어 있어/.test(e.text)).length;
  assert.ok(skips > 0);
  assert.equal(z.read('claude.txt').split('답 글이 비어 있었습니다').length - 1, skips, '차례마다 다시 묻는 건 한 번뿐');
});
