// 의장: 토론자가 말할 때마다 다음 발언자·논점 경고·끝낼지를 정하고, 끝낼 때 결론을 쓴다 (가짜 CLI).   node --test
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe, promptRe } from './_ko.mjs';

const DEBATE = fileURLToPath(new URL('../debate.mjs', import.meta.url));
// 의장 요청이면 CHAIR 환경 변수의 답을 차례대로 낸다 (마지막 답은 반복). 토론자면 받은 프롬프트를 남기고 의견만 낸다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const p = fs.readFileSync(0, 'utf8'), name = path.basename(process.argv[1]), dir = process.env.LOG;
let reply;
if (p.includes('${ko('dbt.chairAsk').split('{')[0]}') || p.includes('${ko('dbt.chairLast')}')) {
  const answers = JSON.parse(process.env.CHAIR), f = path.join(dir, 'chair-n');
  const n = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0; fs.writeFileSync(f, String(n + 1));
  fs.writeFileSync(path.join(dir, 'chair-' + n + '.txt'), p);
  // LATE = "몇 번째 의장 호출|글": 의장이 그 판단을 내리는 사이에 사용자가 말을 보낸 것처럼 방의 inbox에 넣는다
  if (process.env.LATE && process.env.LATE.split('|')[0] === String(n)) {
    const rooms = process.env.LYCAO_ROOT, id = fs.readdirSync(rooms).find(f => !f.startsWith('.'));
    fs.writeFileSync(path.join(rooms, id, 'inbox', 'late.txt'), process.env.LATE.split('|')[1]);
  }
  const a = p.includes('${ko('dbt.chairLast')}') ? { end: true, conclusion: '시간이 다 돼서 낸 결론' } : answers[Math.min(n, answers.length - 1)];
  reply = '\\u0060\\u0060\\u0060json\\n' + JSON.stringify(a) + '\\n\\u0060\\u0060\\u0060';
} else {
  fs.appendFileSync(path.join(dir, name + '.txt'), p + '\\n=====\\n');
  // EMPTY에 이름이 있으면 그 참가자는 처음 한 번 빈 답을 낸다. 다시 물으면(빈 답 안내) 답한다. EMPTY_ALWAYS면 계속 빈 답
  const e = path.join(dir, 'empty-' + name);
  if (process.env.EMPTY === name && (process.env.EMPTY_ALWAYS || !fs.existsSync(e))) { fs.writeFileSync(e, '1'); reply = ''; }
  else reply = p.includes('${ko('dbt.emptyAgain')}') ? name + '의 다시 쓴 의견' : name + '의 의견';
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
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LYCAO_ROOT: root, DUGOUT_ROOT: root, LOG: log, CHAIR: JSON.stringify(chairAnswers), ...more };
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
  assert.equal(h[2].text, '⚠️ Claude 님, 질문은 랭킹 기준입니다. 거기로 돌아가세요. ' + ko('chair.nextIs', { name: 'Codex' }));
  assert.equal(h[4].text, ko('chair.ending'));
  assert.equal(h[5].status, 'consensus');
  assert.equal(h[5].proposal.text, '랭킹은 최근 7일 기준으로 한다.');
  assert.equal(s.state().proposal.by, 'codex', '의장이 고른 작업 담당');
  // 토론자는 의장 규칙을 받고 투표 JSON은 요구받지 않는다. 다음 토론자는 의장 경고를 읽는다
  const codex = s.read('codex.txt');
  assert.match(codex, promptRe('debate', 'chair'));
  assert.doesNotMatch(codex, /"proposal": null, "vote": null/);
  assert.ok(codex.includes(`${ko('tag.chair')} ⚠️ Claude 님`));
  // 의장은 처음엔 브리핑과 전체 대화, 두 번째엔 그 뒤 기록만 받는다
  assert.match(s.read('chair-0.txt'), promptRe('debate-chair'));
  assert.doesNotMatch(s.read('chair-1.txt'), promptRe('debate-chair'));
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

test('답이 비면(Claude) 같은 세션에 한 번 더 묻고, 다시 쓴 답을 발언으로 남긴다', { timeout: 30000 }, async t => {
  // [L2·EP] README "참가자의 답이 비면 같은 세션에 '읽은 것만으로 답해 달라'고 한 번 더 묻는다"
  const s = setup([{ next: 'Codex' }, { end: true, conclusion: '끝' }], { EMPTY: 'claude' });
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('주제', '--with', 'claude,codex', '--chair', 'claude');
  const h = s.history(), c = h.find(e => e.kind === 'ai' && e.id === 'claude');
  assert.equal(c.text, 'claude의 다시 쓴 의견');
  assert.ok(!h.some(e => /비어 있어/.test(e.text ?? '')));
  assert.match(s.read('claude.txt'), koRe('dbt.emptyAgain'));
  // 다시 물은 것은 한 번이고, 토론은 결론까지 간다
  assert.equal(s.read('claude.txt').split(ko('dbt.emptyAgain')).length - 1, 1);
  assert.deepEqual([h.at(-1).kind, h.at(-1).status, h.at(-1).proposal.text], ['end', 'consensus', '끝']);
});

test('다시 물어도 답이 비면 그 차례를 건너뛰고, 토론은 나머지 참가자와 끝까지 간다', { timeout: 30000 }, async t => {
  // [L2·EP] README "그래도 비면 그 차례를 건너뛰고" · [L3·Neg] 빈 답은 발언으로 남지 않고, 덜 말한 참가자가 있으니 의장이 일찍 끝내지 못한다
  const z = setup([{ next: 'Codex' }, { end: true, conclusion: '끝' }], { EMPTY: 'claude', EMPTY_ALWAYS: '1' });
  t.after(() => rmSync(z.tmp, { recursive: true, force: true }));
  await z.run('주제', '--with', 'claude,codex', '--chair', 'claude');
  const h = z.history();
  const skips = h.filter(e => e.kind === 'system' && koRe('sys.emptySkip', { name: 'Claude' }).test(e.text)).length;
  assert.ok(skips > 0);
  assert.equal(z.read('claude.txt').split(ko('dbt.emptyAgain')).length - 1, skips, '차례마다 다시 묻는 건 한 번뿐');
  assert.ok(!h.some(e => e.kind === 'ai' && e.id === 'claude'), '빈 답은 발언으로 남기지 않는다');
  assert.ok(h.some(e => e.kind === 'ai' && e.id === 'codex' && e.text === 'codex의 의견'));
  // Claude가 한 번도 말하지 못했으니 의장의 "끝"은 받아들여지지 않고, 최대 라운드에서 결론을 쓰게 한다
  assert.deepEqual([h.at(-1).kind, h.at(-1).status, h.at(-1).proposal.text], ['end', 'consensus', '시간이 다 돼서 낸 결론']);
});

test('의장이 끝내려는 사이에 사용자가 또 말하면 끝내지 않고, 모두가 그 말에 답한 뒤에야 끝낸다', { timeout: 30000 }, async t => {
  // [Seq] README "모든 참가자가 한 번 이상 말했고 새로 들어온 사용자 메시지가 없을 때만 끝낼 수 있다", "토론 중 사용자가 또 말하면 새로 센다"
  const s = setup([
    { next: 'Codex' },
    { end: true, conclusion: '캐시 얘기가 빠진 이른 결론' }, // 이 판단 사이에 사용자 글이 들어온다 (LATE)
    { end: true, conclusion: '캐시 만료까지 반영한 결론' },
  ], { LATE: '1|그럼 캐시 만료는 몇 분으로 할까?' });
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }));
  await s.run('랭킹 기준을 정하자', '--with', 'claude,codex', '--chair', 'claude');
  const h = s.history();
  assert.deepEqual(h.map(e => e.kind), ['user', 'ai', 'chair', 'ai', 'chair', 'user', 'ai', 'chair', 'ai', 'chair', 'end']);
  assert.notEqual(h[4].text, ko('chair.ending'), '새 글이 쌓였는데 끝냈다');
  assert.equal(h[5].text, '그럼 캐시 만료는 몇 분으로 할까?');
  // 새 글 뒤에 한 명만 말했을 때의 "끝"도 받아들이지 않는다 (둘 다 답해야 한다)
  assert.notEqual(h[7].text, ko('chair.ending'));
  assert.deepEqual([h[6].id, h[8].id].sort(), ['claude', 'codex']);
  assert.deepEqual([h[10].status, h[10].proposal.text], ['consensus', '캐시 만료까지 반영한 결론']);
  assert.ok(!h.some(e => e.proposal?.text === '캐시 얘기가 빠진 이른 결론'));
  assert.equal(s.state().status, 'idle');
});
