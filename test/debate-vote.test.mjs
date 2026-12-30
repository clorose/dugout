// 의장 없는 토론의 찬반 투표: 제안·수정안, 찬반 초기화, 합의, 최대 라운드, 참여·퇴장, 시간 초과 (대본대로 답하는 가짜 CLI).   node --test
// 기대값의 근거: README "의장이 없을 때 (찬반 투표)"·"참가자". 문서에 없는 것은 [Assumption]
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe, promptRe } from './_ko.mjs';

const DEBATE = fileURLToPath(new URL('../debate.mjs', import.meta.url));
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-vote-')));
const bin = join(tmp, 'bin'), home = join(tmp, 'home'), scratch = join(tmp, 'tmp');
for (const d of [bin, home, scratch]) mkdirSync(d, { recursive: true });
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 참가자마다 대본(SCRIPT)의 다음 줄대로 답한다 (대본이 끝나면 마지막 줄을 되풀이).
//   { say, proposal, vote } → 본문 + JSON 블록 / { raw } → 그 글 그대로 / inbox: 답하기 전에 사용자 메시지가 들어온다
//   control: 답하기 전에 참여·퇴장 요청이 들어온다 / sleep: 그만큼 늦게 답한다
// 누구인지는 첫 차례의 브리핑("당신은 "Claude 1"입니다")에서 알고, 그 이름을 세션 ID에 넣어 다음 차례에도 안다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const p = fs.readFileSync(0, 'utf8'), name = path.basename(process.argv[1]), args = process.argv.slice(2);
const resumed = name === 'claude' ? (args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null) : (args[1] === 'resume' ? args[2] : null);
const who = resumed ? resumed.replace(/^sess-/, '').replace(/_/g, ' ') : (p.match(/당신은 "([^"]+)"입니다|You are "([^"]+)"\\.|あなたは「([^」]+)」です|你是“([^”]+)”/) || []).slice(1).find(Boolean);
const session = 'sess-' + who.replace(/ /g, '_');
const counter = path.join(process.env.LOGDIR, 'n-' + session), n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
fs.writeFileSync(counter, String(n + 1));
fs.appendFileSync(path.join(process.env.LOGDIR, 'calls.jsonl'), JSON.stringify({ who, n, pid: process.pid, resumed: !!resumed, p }) + '\\n');
const steps = JSON.parse(process.env.SCRIPT)[who] || [{}], step = steps[Math.min(n, steps.length - 1)];
const root = process.env.LYCAO_ROOT, room = path.join(root, fs.readdirSync(root).find(f => fs.existsSync(path.join(root, f, 'state.json'))));
if (step.inbox) fs.writeFileSync(path.join(room, 'inbox', Date.now() + '-user.txt'), step.inbox);
if (step.control) fs.writeFileSync(path.join(room, 'control', Date.now() + '-' + step.control.op + '.json'), JSON.stringify(step.control));
const reply = step.raw != null ? step.raw : (step.say || who + '의 의견') + '\\n\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ proposal: step.proposal || null, vote: step.vote || null }) + '\\n\\u0060\\u0060\\u0060';
function done() {
  if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: session, usage: {} }));
  else for (const o of [{ type: 'thread.started', thread_id: session }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
}
if (step.sleep) setTimeout(done, step.sleep); else done();
`;
for (const name of ['claude', 'codex']) writeFileSync(join(bin, name), FAKE, { mode: 0o755 });

let n = 0;
function setup(script, lang) {
  const base = join(tmp, `case-${++n}`), root = join(base, 'rooms'), logdir = join(base, 'log'), work = join(base, 'shop');
  for (const d of [root, logdir, work]) mkdirSync(d, { recursive: true });
  const env = { ...process.env, HOME: home, TMPDIR: scratch, PATH: `${bin}:${process.env.PATH}`, LYCAO_ROOT: root, DUGOUT_ROOT: root, LOGDIR: logdir, SCRIPT: JSON.stringify(script) };
  delete env.AI_DEBATE_ROOT; delete env.LYCAO_LANG; if (lang) env.LYCAO_LANG = lang;
  // 첫 인자는 늘 메시지나 --room이다 (인자 없는 lycao는 웹 서버를 켜므로 부르지 않는다)
  const lycao = (first, ...rest) => new Promise(res => { let out = ''; const c = spawn(process.execPath, [DEBATE, first, ...rest], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => res({ code, out })); });
  const calls = () => existsSync(join(logdir, 'calls.jsonl')) ? readFileSync(join(logdir, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  const id = () => readdirSync(root).find(f => existsSync(join(root, f, 'state.json')));
  const state = () => JSON.parse(readFileSync(join(root, id(), 'state.json'), 'utf8'));
  const history = () => readFileSync(join(root, id(), 'history.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { root, lycao, calls, id, state, history };
}
const ai = h => h.filter(e => e.kind === 'ai');
const ends = h => h.filter(e => e.kind === 'end');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok, what, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
const TAX = '세금은 10%로 둔다', TAX2 = '세금은 10%, 배송비는 3000원으로 둔다';

// [L1·EP] README: proposal이 있으면 제안이 된다(첫 제안은 "제안"). 현재 참가자 전원이 현재 제안에 찬성하면 합의, 그 문안이 결론으로 기록된다
// [L3·Neg] README: 제안자도 자동 찬성이 아니다. 자기 차례에 직접 찬성해야 한다 → 제안자가 찬성한 세 번째 발언에서야 끝난다
test('제안이 나오고 다른 참가자와 제안자가 차례로 찬성하면 합의로 끝나고, 그 문안이 결론이 된다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ vote: '찬성' }] });
  const r = await s.lycao('세금을 몇 %로 둘까');
  assert.equal(r.code, 0, r.out);
  const h = s.history();
  assert.deepEqual(h.map(e => e.kind), ['user', 'ai', 'ai', 'ai', 'end']);
  assert.deepEqual(ai(h).map(e => [e.id, e.vote]), [['claude', '제안 등록'], ['codex', '찬성'], ['claude', '찬성']]);
  assert.deepEqual(ai(h)[0].proposal, { name: '제안', text: TAX });
  assert.equal(ai(h)[0].text, 'Claude의 의견', '발언에서 JSON 블록은 떼고 남긴다');
  assert.deepEqual([h.at(-1).status, h.at(-1).proposal.name, h.at(-1).proposal.text], ['consensus', '제안', TAX]);
  assert.equal(s.calls().length, 3, '합의하면 더 부르지 않는다');
  assert.equal(s.state().proposal.by, 'claude');
});

// [L1·EP] README: 고쳐 낸 것은 "수정안 1, 2…". 새 제안이 나오면 찬반이 초기화된다
// (Codex는 처음 제안에만 찬성했다. 그 표가 수정안에 남아 있으면 Claude의 찬성(5번째 발언)에서 잘못 끝난다)
test('고쳐 낸 제안은 수정안 1이 되고, 앞 제안에 한 찬성은 수정안으로 넘어가지 않는다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { proposal: TAX2 }, { vote: '찬성' }], Codex: [{ vote: '찬성' }, { vote: null }, { vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까')).code, 0);
  const h = s.history();
  assert.deepEqual(ai(h).map(e => [e.id, e.vote]), [['claude', '제안 등록'], ['codex', '찬성'], ['claude', '수정안 1 등록'], ['codex', null], ['claude', '찬성'], ['codex', '찬성']]);
  assert.deepEqual(ai(h)[2].proposal, { name: '수정안 1', text: TAX2 });
  assert.equal(ends(h).length, 1);
  assert.deepEqual([h.at(-1).status, h.at(-1).proposal.name, h.at(-1).proposal.text], ['consensus', '수정안 1', TAX2]);
  // 다음 참가자는 지금 제안이 무엇인지 현황으로 받는다
  assert.match(s.calls()[3].p, koRe('dbt.proposal', { name: ko('prop.revision', { n: 1 }), by: 'Claude', text: '세금은 10%, 배송비는 3000원으로 둔다' }));
});

// [L2·EP] README: 블록이 없거나 깨졌으면 표를 안 낸 것으로 본다. 잘못 끝나는 일은 없고 토론이 이어진다.
// 본문에 찬성이라고 써도(남의 표시 인용 포함) 집계되지 않는다
for (const [name, raw, noted] of [
  ['JSON 블록 없이 본문에만 찬성이라고 씀', '좋습니다. 저도 찬성합니다. (찬성)', null],
  ['JSON 블록이 깨짐', '찬성합니다.\n```json\n{"proposal": null, "vote": "찬성"\n```', '형식 오류 · 집계 안 됨'],
])
  test(`${name}: 표로 세지 않아서 끝나지 않고, 제대로 찬성한 뒤에야 합의한다`, { timeout: 20000 }, async () => {
    const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ raw }, { vote: '찬성' }] });
    assert.equal((await s.lycao('세금을 몇 %로 둘까')).code, 0);
    const h = s.history();
    // Claude 제안 → Codex(표 없음) → Claude 찬성: 아직 Codex 표가 없다 → Codex 찬성 → 합의
    assert.deepEqual(ai(h).map(e => [e.id, e.vote]), [['claude', '제안 등록'], ['codex', noted], ['claude', '찬성'], ['codex', '찬성']]);
    assert.equal(ends(h).length, 1);
    assert.equal(h.at(-1).status, 'consensus');
    assert.equal(h.findIndex(e => e.kind === 'end'), h.length - 1, 'Codex가 제대로 찬성하기 전에는 끝나지 않는다');
  });

// [L2·BV] README: --max-rounds에 닿으면 합의 없이 멈추고 마지막 제안과 찬반 상태를 남긴다. 1라운드 = 모두가 한 번씩 말하기
test('최대 라운드(2)까지 합의가 안 되면 각자 두 번씩만 말하고 멈추며, 마지막 제안과 찬반을 남긴다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ vote: '반대' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--max-rounds', '2')).code, 0);
  const h = s.history(), end = h.at(-1);
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'claude', 'codex']);
  assert.deepEqual([end.kind, end.status, end.proposal.text], ['end', 'max-rounds', TAX]);
  assert.match(end.tally, koRe('vote.tally', { agree: 'Claude' })); assert.match(end.tally, koRe('vote.tally', { object: 'Codex' }));
  assert.equal(s.calls().length, 4);
});

// [L2·BV] README: 단, 나머지 전원이 찬성하고 제안자 표만 남았으면 제안자에게 한 번 더 차례를 준다
test('최대 라운드에 닿았어도 제안자의 표만 남았으면 제안자에게 한 번 더 차례를 주고, 찬성하면 합의한다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--max-rounds', '1')).code, 0);
  const h = s.history();
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'claude'], '1라운드(둘이 한 번씩) 뒤 제안자만 한 번 더');
  assert.ok(h.some(e => e.event === 'extra'), '한 번 더 준다고 알린다');
  assert.deepEqual([h.at(-1).status, h.at(-1).proposal.text], ['consensus', TAX]);
});

// [L2·BV] README: …한 번 더 차례를 준다(토론마다 한 번). 그 차례에도 찬성하지 않으면 합의 없이 멈춘다
test('한 번 더 받은 차례에도 제안자가 찬성하지 않으면 다시 주지 않고 합의 없이 멈춘다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { vote: null }], Codex: [{ vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--max-rounds', '1')).code, 0);
  const h = s.history(), end = h.at(-1);
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'claude']);
  assert.equal(h.filter(e => e.event === 'extra').length, 1);
  assert.deepEqual([end.status, end.proposal.text], ['max-rounds', TAX]);
  assert.match(end.tally, koRe('vote.tally', { agree: 'Codex' })); assert.match(end.tally, koRe('vote.tally', { pending: 'Claude' }));
});

// [L3·Neg] README: 최대 라운드에서 한 번 더 주는 것은 "제안자 표만 남았을 때"다. 반대가 있으면 주지 않는다 → 위 "최대 라운드(2)" 테스트
// [Seq] README: 사용자 메시지가 들어오면 찬반이 초기화된다. 합의 직전에 들어온 사용자 메시지도 반영하고 나서 끝낸다
test('전원이 찬성한 순간 사용자 메시지가 와 있으면 끝내지 않고, 메시지를 반영해 찬반을 다시 받은 뒤에 끝낸다', { timeout: 20000 }, async () => {
  // Claude가 마지막 찬성을 쓰는 동안 사용자가 말을 보탠다
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성', inbox: '배송비도 같이 정해줘' }, { vote: '찬성' }], Codex: [{ vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까')).code, 0);
  const h = s.history(), kinds = h.map(e => e.event === 'reset' ? 'reset' : e.kind);
  assert.deepEqual(kinds, ['user', 'ai', 'ai', 'ai', 'user', 'reset', 'ai', 'ai', 'end']);
  assert.equal(h[4].text, '배송비도 같이 정해줘');
  assert.equal(ends(h).length, 1, '사용자 메시지를 두고 먼저 끝내지 않는다');
  assert.equal(h.at(-1).status, 'consensus');
  assert.deepEqual(ai(h).slice(3).map(e => [e.id, e.vote]), [['codex', '찬성'], ['claude', '찬성']], '초기화된 뒤 둘 다 다시 찬성해야 한다');
  assert.match(s.calls()[3].p, new RegExp(`${koRe('tag.user').source}\n배송비도 같이 정해줘`), '다음 참가자가 그 메시지를 받는다');
});

// [L1·EP] README: 새 메시지로 시작하는 토론은 제안 없이 시작한다. 이전 결론은 기록에 남아 맥락으로 쓰인다
test('결론이 난 방에 새 메시지를 보내면 제안 없이 새로 시작하고, 이전 결론은 맥락으로 전달된다', { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--max-rounds', '2')).code, 0);
  assert.equal(s.history().at(-1).status, 'consensus');
  const before = s.calls().length;
  // 둘째 토론: 아무도 새 제안을 내지 않고 찬성만 한다
  assert.equal((await s.lycao('--room', s.id(), '그럼 배송비는?')).code, 0);
  const h = s.history(), now = s.calls().slice(before);
  assert.match(now[0].p, koRe('dbt.noProposal'));
  assert.ok(now[0].p.includes(TAX), '이전 결론을 읽고 시작한다');
  assert.deepEqual(ends(h).map(e => [e.status, e.proposal?.text ?? null]), [['consensus', TAX], ['max-rounds', null]], '앞 토론의 제안에 한 찬성으로 끝나지 않는다');
  assert.ok(ai(h).slice(3).every(e => e.vote == null), '제안이 없을 때의 찬성은 세지 않는다');
});

// [L1·EP] README: 토론 중에도 참여할 수 있다(control/에 {"op":"join","who":CLI 이름}, 같은 CLI면 codex-2로 들어온다).
// 들어온 참가자는 브리핑과 지금까지의 대화를 받고 다음 차례부터 발언한다. 기존 참가자에게는 [알림]으로 전달되고 찬반이 초기화된다
test('토론 중에 참가자가 들어오면 찬반을 다시 받고, 들어온 참가자까지 찬성해야 끝난다', { timeout: 20000 }, async () => {
  // Codex가 찬성을 쓰는 동안 Codex 하나가 더 초대된다
  const s = setup({ Claude: [{ proposal: TAX }, { vote: '찬성' }], Codex: [{ vote: '찬성', control: { op: 'join', who: 'codex' } }, { vote: '찬성' }], 'Codex 2': [{ vote: '찬성' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까')).code, 0);
  const h = s.history(), st = s.state();
  assert.deepEqual(st.members.map(m => [m.id, m.label]), [['claude', 'Claude'], ['codex', 'Codex 1'], ['codex-2', 'Codex 2']]);
  const join = h.findIndex(e => e.event === 'join');
  assert.equal(h[join].text, ko('sys.joined', { name: 'Codex 2' }));
  assert.equal(h[join + 1].event, 'reset', 'Codex가 이미 한 찬성은 초기화된다');
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'codex-2', 'claude', 'codex']);
  assert.equal(h.at(-1).status, 'consensus');
  const newcomer = s.calls().find(c => c.who === 'Codex 2');
  assert.match(newcomer.p, promptRe('debate', 'late'));
  assert.ok(newcomer.p.includes(`${ko('tag.user')}\n세금을 몇 %로 둘까`) && newcomer.p.includes(TAX), '지금까지의 대화와 현재 제안을 받는다');
  assert.match(s.calls().filter(c => c.who === 'Claude')[1].p, koRe('tag.notice')); assert.match(s.calls().filter(c => c.who === 'Claude')[1].p, koRe('sys.joined', { name: 'Codex 2' }));
});

// [L1·EP] README: 토론 중에도 나갈 수 있다(control/에 {"op":"leave","who":참가자 ID}). 합의는 "현재 참가자" 전원의 찬성이다
test('토론 중에 참가자가 나가면 더 부르지 않고, 남은 참가자 전원이 찬성하면 끝난다', { timeout: 20000 }, async () => {
  // Claude가 제안을 쓰는 동안 Codex 2를 내보낸다. 둘이 남으면 번호 없이 Codex로 불린다
  const s = setup({ Claude: [{ proposal: TAX, control: { op: 'leave', who: 'codex-2' } }, { vote: '찬성' }], Codex: [{ vote: '찬성' }], 'Codex 2': [{ vote: '반대' }] });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--with', 'claude,codex,codex')).code, 0);
  const h = s.history();
  assert.equal(h.find(e => e.event === 'leave').text, ko('sys.left', { name: 'Codex 2' }));
  assert.deepEqual(s.state().members.map(m => m.id), ['claude', 'codex']);
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'claude']);
  assert.ok(!s.calls().some(c => c.who === 'Codex 2'), '나간 참가자는 부르지 않는다');
  assert.equal(h.at(-1).status, 'consensus');
});

// [L2·EP] README: 시간 초과는 다시 부르지 않는다. 방을 만들 때 고른 참가자의 오류는 그 토론을 끝낸다
// [Inv] 오류로 끝나도 잠금은 풀리고 방은 대기 상태로 돌아간다. 시간이 넘은 AI 프로세스는 끝낸다
test('방을 만들 때 고른 참가자가 제한 시간을 넘기면 다시 부르지 않고 그 토론을 오류로 끝낸다', { timeout: 20000 }, async t => {
  const s = setup({ Claude: [{ sleep: 15000 }], Codex: [{ vote: '찬성' }] });
  t.after(() => { for (const c of s.calls()) if (alive(c.pid)) process.kill(c.pid, 'SIGKILL'); });
  const r = await s.lycao('세금을 몇 %로 둘까', '--timeout', '1');
  const h = s.history(), st = s.state(), end = h.at(-1);
  assert.deepEqual(h.map(e => e.kind), ['user', 'end'], r.out);
  assert.equal(end.status, 'error');
  assert.match(end.text, koRe('end.replyFailed', { name: 'Claude', msg: ko('err.aiTimeout', { cmd: 'claude', sec: 1 }) }));
  assert.ok(!h.some(e => e.event === 'retry'));
  assert.deepEqual(s.calls().map(c => c.who), ['Claude'], '다시 부르지도, 다음 참가자를 부르지도 않는다');
  assert.ok(!existsSync(join(s.root, s.id(), 'room.lock')));
  assert.deepEqual({ status: st.status, pid: st.pid, speaking: st.speaking }, { status: 'idle', pid: null, speaking: null });
  await until(() => !alive(s.calls()[0].pid), '시간이 넘은 AI 프로세스 종료');
});

// [L2·EP] README: 그래도 실패하면 나중에 초대된 참가자는 자동 퇴장 처리되고 토론은 계속된다
test('나중에 초대된 참가자가 제한 시간을 넘기면 그 참가자만 내보내고 토론은 계속된다', { timeout: 20000 }, async t => {
  // Claude가 제안을 쓰는 동안 Codex 하나가 더 초대되는데, 그 Codex 2는 답이 없다
  const s = setup({ Claude: [{ proposal: TAX, control: { op: 'join', who: 'codex' } }, { vote: '찬성' }], 'Codex 1': [{ vote: '찬성' }], 'Codex 2': [{ sleep: 15000 }] });
  t.after(() => { for (const c of s.calls()) if (alive(c.pid)) process.kill(c.pid, 'SIGKILL'); });
  assert.equal((await s.lycao('세금을 몇 %로 둘까', '--timeout', '1')).code, 0);
  const h = s.history(), left = h.find(e => e.event === 'leave');
  assert.equal(left.who, 'codex-2');
  assert.match(left.text, koRe('sys.leftByError', { name: 'Codex 2' }));
  assert.deepEqual(s.state().members.map(m => m.id), ['claude', 'codex']);
  assert.deepEqual(ai(h).map(e => e.id), ['claude', 'codex', 'claude']);
  assert.equal(h.at(-1).status, 'consensus', '남은 둘이 찬성해 끝난다');
  assert.equal(s.calls().filter(c => c.who === 'Codex 2').length, 1, '나간 참가자를 다시 부르지 않는다');
  await until(() => s.calls().every(c => !alive(c.pid)), '시간이 넘은 AI 프로세스 종료');
});

// [L1·EP] TODO "토론 규칙·표결·의장 지침이 한국어로만 나간다": 고른 언어로 주고, 그 언어로 적은 표도 센다. 누가 한 말인지 적는 표시([사용자]·[알림])까지 한글이 하나도 남지 않는다
for (const [lang, yes, no] of [['en', 'agree', 'Object'], ['ja', '賛成', '反対'], ['zh-CN', '赞成', '反对']]) test(`${lang}: 토론 규칙이 그 언어로 나가고 그 언어로 적은 표로 합의한다`, { timeout: 20000 }, async () => {
  const s = setup({ Claude: [{ proposal: 'Tax is 10%', say: 'x' }, { vote: yes, say: 'x' }], Codex: [{ vote: no, say: 'x' }, { vote: yes, say: 'x' }] }, lang);
  assert.equal((await s.lycao('How much tax?', '--role', 'claude=Critic')).code, 0);
  const h = s.history();
  assert.deepEqual(ai(h).map(e => e.vote), ['제안 등록', '반대', '찬성', '찬성']);
  assert.equal(h.at(-1).status, 'consensus');
  for (const c of s.calls()) assert.doesNotMatch(c.p, /[가-힣]/, c.who);
});
