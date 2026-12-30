// 터미널 명령(lycao "메시지" …)의 옵션과 오류 처리 (가짜 CLI).   node --test
// 기대값의 근거: README "사용"·"참가자"·"방식", lycao --help의 사용법. 문서에 없는 것은 [Assumption]
// --style·--files·--role의 정상 흐름은 test/workspace.test.mjs와 test/roles.test.mjs에 있다
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe, promptRe } from './_ko.mjs';

const DEBATE = fileURLToPath(new URL('../debate.mjs', import.meta.url));
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-cli-')));
const bin = join(tmp, 'bin'), home = join(tmp, 'home'), scratch = join(tmp, 'tmp');
for (const d of [bin, home, scratch]) mkdirSync(d, { recursive: true });
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 받은 인자·프롬프트·실행 폴더를 남긴다. 의장이면 바로 끝내자고 하고, 토론자는 제안이 없으면 제안하고 있으면 찬성한다(세 번 만에 합의).
// SILENT면 찬반 없이 의견만 낸다(최대 라운드까지 간다). 프롬프트에 "천천히"가 있으면 오래 걸린다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]);
function answer(p) {
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, pid: process.pid, args: process.argv.slice(2), cwd: process.cwd(), p }) + '\\n');
const block = o => '\\u0060\\u0060\\u0060json\\n' + JSON.stringify(o) + '\\n\\u0060\\u0060\\u0060';
const reply = (p.includes('${ko('dbt.chairAsk').split('{')[0]}') || p.includes('${ko('dbt.chairLast')}')) ? block({ end: true, conclusion: '의장이 낸 결론' })
  : process.env.SILENT ? name + '의 의견'
  : name + '의 의견\\n' + block(p.includes('${ko('dbt.noProposal').split('\n').at(-1)}') ? { proposal: '세금은 10%로 둔다', vote: null } : { proposal: null, vote: '찬성' });
return reply;
}
function done(reply) {
  if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 'sess-claude', usage: {} }));
  else for (const o of [{ type: 'thread.started', thread_id: 'thread-codex' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
}
const slow = p => new Promise(r => setTimeout(r, p.includes('천천히') ? 30000 : 0));
// 1:1 작업은 켜 둔 채 말을 받는다
if (!require('./_live-cli.cjs')(process.argv.slice(2), async ({ prompt }) => { const r = answer(prompt); await slow(prompt); return r; })) { const p = fs.readFileSync(0, 'utf8'), r = answer(p); slow(p).then(() => done(r)); }
`;
for (const name of ['claude', 'codex']) writeFileSync(join(bin, name), FAKE, { mode: 0o755 });
copyFileSync(new URL('_live-cli.cjs', import.meta.url), join(bin, '_live-cli.cjs'));

// 인자 없는 lycao는 웹 서버(4747)를 켜고, 아래 첫 단어들은 터미널 세션·짝 짓기로 간다. 테스트에서는 절대 그 길로 보내지 않는다
const NOT_HERE = ['run', 'attach', 'ls', 'claude', 'codex', 'agy', 'opencode', 'pair', 'join', 'peers', 'unpair'];
let n = 0;
// 테스트마다 따로 쓰는 데이터 폴더(rooms)·작업 폴더(shop)·호출 기록
function setup(more = {}) {
  const base = join(tmp, `case-${++n}`), root = join(base, 'rooms'), log = join(base, 'calls.jsonl'), work = join(base, 'shop');
  for (const d of [root, work]) mkdirSync(d, { recursive: true });
  writeFileSync(join(work, 'pay.js'), 'const tax = 0.1;\n');
  const env = { ...process.env, HOME: home, TMPDIR: scratch, PATH: `${bin}:${process.env.PATH}`, LYCAO_ROOT: root, DUGOUT_ROOT: root, LOG: log, ...more };
  for (const k of ['AI_DEBATE_ROOT', 'LYCAO_LIVE_IDLE', ...(more.SILENT ? [] : ['SILENT'])]) delete env[k];
  const start = args => {
    if (!args.length || NOT_HERE.includes(args[0])) throw new Error(`테스트에서 실행하면 안 되는 명령: lycao ${args.join(' ')}`);
    return spawn(process.execPath, [DEBATE, ...args], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const cli = (...args) => new Promise(res => { let out = '', err = ''; const c = start(args); c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => res({ code, out, err, all: out + err })); });
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  // 방 = state.json이 있는 폴더 (.index 같은 표시 폴더는 뺀다)
  const rooms = () => readdirSync(root).filter(f => existsSync(join(root, f, 'state.json')));
  const state = id => JSON.parse(readFileSync(join(root, id, 'state.json'), 'utf8'));
  const history = id => readFileSync(join(root, id, 'history.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const only = () => { assert.equal(rooms().length, 1, '방은 하나만 생긴다'); return rooms()[0]; };
  return { root, work, env, start, cli, calls, rooms, state, history, only };
}
const until = async (ok, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const flag = (args, name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;

// ---------- 도움말 ----------

// [L1·EP] README: 옵션과 참가 가능한 CLI는 lycao --help에 있다. 도움말은 토론을 시작하지 않는다
for (const opt of ['--help', '-h'])
  test(`${opt}: 사용법(옵션, 참가 가능한 CLI, 방 폴더)을 보여 주고 0으로 끝난다. 방도 AI 호출도 없다`, async () => {
    const s = setup(), r = await s.cli(opt);
    assert.equal(r.code, 0, r.all);
    for (const word of ['--with', '--solo', '--chair', '--role', '--style', '--files', '--first', '--max-rounds', '--cwd', '--timeout', '--title', '--lang', '--room', '--take', '--discard'])
      assert.ok(r.all.includes(word), `사용법에 ${word}`);
    assert.match(r.all, koRe('cli.usage', { root: s.root })); assert.match(r.all, /claude.*codex/);
    assert.deepEqual(s.rooms(), []);
    assert.equal(s.calls().length, 0);
  });

// ---------- 틀린 인자 ----------

// [L2·EP] 원인마다 한 줄. 모두 2로 끝나고 이유를 알리며, 방을 만들지도 AI를 부르지도 않는다
// (README: lycao 명령은 묻지 않고 바로 AI 호출을 시작한다. 되돌릴 수 없으니 틀린 명령은 시작 전에 걸러야 한다)
const ERRORS = [
  ['모르는 옵션', ['세금 정하자', '--bogus'], koRe('cli.unknownOpt', { opt: '--bogus' })],
  ['메시지도 방도 없이 옵션만', ['--solo'], koRe('cli.usage')],
  ['값이 필요한 옵션이 맨 끝에 옴', ['세금 정하자', '--with'], koRe('cli.needValue', { opt: '--with' })],
  // [Assumption] 값 자리에 다른 옵션이 오면 값을 빠뜨린 것으로 본다
  ['값 자리에 다른 옵션이 옴', ['세금 정하자', '--title', '--solo'], koRe('cli.needValue', { opt: '--title' })],
  // [L2·BV] --max-rounds는 1 이상의 정수 (README: 메시지 하나당 최대 라운드). 0은 경계 바로 아래
  ['--max-rounds 0', ['세금 정하자', '--max-rounds', '0'], koRe('cli.needInt', { opt: '--max-rounds' })],
  ['--max-rounds 음수', ['세금 정하자', '--max-rounds', '-1'], koRe('cli.needInt', { opt: '--max-rounds' })],
  ['--max-rounds 소수', ['세금 정하자', '--max-rounds', '1.5'], koRe('cli.needInt', { opt: '--max-rounds' })],
  ['--max-rounds 글자', ['세금 정하자', '--max-rounds', '많이'], koRe('cli.needInt', { opt: '--max-rounds' })],
  ['--timeout 0', ['세금 정하자', '--timeout', '0'], koRe('cli.needInt', { opt: '--timeout' })],
  ['--timeout 글자', ['세금 정하자', '--timeout', '오래'], koRe('cli.needInt', { opt: '--timeout' })],
  ['--with에 없는 CLI', ['세금 정하자', '--with', 'nope,claude'], koRe('err.adapterUnknown', { name: 'nope' })],
  // README: 토론은 둘 이상이 남아 있어야 한다
  ['토론인데 참가자가 하나', ['세금 정하자', '--with', 'claude'], koRe('err.debateNeedsTwo')],
  // 사용법: --solo는 --with에 하나만
  ['--solo인데 참가자가 둘', ['세금 정하자', '--solo', '--with', 'claude,codex'], koRe('err.soloNeedsOne')],
  ['--cwd가 없는 폴더', s => ['세금 정하자', '--cwd', join(s.work, '없는-폴더')], koRe('err.cwdMissing')],
  ['--first가 참가자가 아님', ['세금 정하자', '--first', 'glm'], koRe('err.firstNotMember', { first: 'glm' })],
  // 사용법: --lang en | compact
  ['--lang이 en·compact가 아님', ['세금 정하자', '--lang', 'fr'], koRe('err.debateLang', { lang: 'fr' })],
  ['--chair가 없는 CLI', ['세금 정하자', '--chair', 'nope'], koRe('err.adapterUnknown', { name: 'nope' })],
  ['--role 형식이 "ID=할 일"이 아님', ['세금 정하자', '--role', '반대한다'], koRe('cli.badRole')],
  ['--role의 참가자가 없음', ['세금 정하자', '--role', 'glm=공격'], koRe('err.roleNoMember', { id: 'glm' })],
  ['--style과 --role의 참가자가 없음', ['세금 정하자', '--style', '레드팀', '--role', 'glm=공격'], koRe('err.roleNoMember')],
  ['--style이 모르는 종류', ['세금 정하자', '--style', '아무거나'], koRe('cli.badStyle')],
  ['--files에 없는 파일', ['세금 정하자', '--files', 'none.js'], koRe('ws.whyMissing')],
  // 사용법: --style과 --files는 새 토론을 시작할 때만
  ['--solo에 --style', ['세금 정하자', '--solo', '--style', '레드팀'], koRe('cli.styleNewOnly')],
  ['--solo에 --files', ['세금 정하자', '--solo', '--files', 'pay.js'], koRe('cli.styleNewOnly')],
  ['--room에 --files', ['--room', '없는-방', '더 얘기하자', '--files', 'pay.js'], koRe('cli.styleNewOnly')],
  // 사용법: --room ID --take. 방 없이, 또는 메시지와 함께는 쓸 수 없다
  ['--take에 방이 없음', ['--take'], /--room/],
  ['새 방 메시지에 --discard', ['세금 정하자', '--discard'], /--room/],
  ['--take에 메시지를 같이 줌', ['--room', '없는-방', '더 얘기하자', '--take'], koRe('cli.endNeedsRoom')],
  ['--room이 없는 방', ['--room', '없는-방', '더 얘기하자'], koRe('cli.noRoom', { room: '없는-방' })],
];
test('틀린 인자는 2로 끝나고 이유를 알리며, 방을 만들지도 AI를 부르지도 않는다', { concurrency: 6, timeout: 20000 }, async t => {
  await Promise.all(ERRORS.map(([name, args, why]) => t.test(name, async () => {
    const s = setup(), r = await s.cli(...(typeof args === 'function' ? args(s) : args));
    assert.equal(r.code, 2, r.all);
    assert.match(r.err, why);
    assert.deepEqual(s.rooms(), [], '방이 생기면 안 된다');
    assert.equal(s.calls().length, 0, 'AI를 부르면 안 된다');
  })));
});

// ---------- 새 방 ----------

test('옵션 없이 메시지만 주면 claude와 codex가 기본값으로, 실행한 폴더를 읽기만 하며 토론한다', { timeout: 20000 }, async t => {
  const s = setup(), r = await s.cli('세금을 몇 %로 둘까');
  assert.equal(r.code, 0, r.all);
  const id = s.only(), st = s.state(id), h = s.history(id), calls = s.calls();

  // [L1·EP] 사용법: --with 기본 claude,codex / --max-rounds 기본 6 / --timeout 기본 600 / --cwd 기본 현재 폴더 / 의장은 없으면 찬반 투표
  await t.test('참가자 claude·codex, 6라운드, 600초, 실행한 폴더, 의장 없음, 맨 앞이 먼저 말한다', () => {
    assert.deepEqual(st.members.map(m => [m.id, m.label, m.model]), [['claude', 'Claude', null], ['codex', 'Codex', null]]);
    assert.deepEqual({ mode: st.mode, maxRounds: st.maxRounds, timeout: st.timeout, cwd: st.cwd, first: st.first, chair: st.chair, lang: st.lang },
      { mode: 'debate', maxRounds: 6, timeout: 600, cwd: s.work, first: 'claude', chair: null, lang: null });
    assert.equal(calls[0].name, 'claude');
    assert.ok(calls.every(c => c.cwd === s.work), 'AI는 작업 폴더에서 실행된다');
  });
  // [L1·EP] README: 방 폴더 = state.json, history.jsonl, transcript.md, inbox/, control/
  await t.test('방 폴더에 state.json·history.jsonl·transcript.md·inbox·control이 생기고 어디인지 알려 준다', () => {
    for (const f of ['state.json', 'history.jsonl', 'transcript.md', 'inbox', 'control']) assert.ok(existsSync(join(s.root, id, f)), f);
    assert.ok(r.out.includes(ko('cli.room', { dir: join(s.root, id) })));
    assert.ok(r.out.includes(`lycao --room ${id}`), '이어서 말하는 방법을 알려 준다');
    assert.match(readFileSync(join(s.root, id, 'transcript.md'), 'utf8'), /세금을 몇 %로 둘까/);
  });
  // [L1·EP] README: 방을 만들고 메시지를 보내면 AI들이 토론해서 결론을 낸다
  await t.test('메시지가 첫 사용자 말로 들어가고 합의한 결론으로 끝난다', () => {
    assert.deepEqual(h.map(e => e.kind), ['user', 'ai', 'ai', 'ai', 'end']);
    assert.equal(h[0].text, '세금을 몇 %로 둘까');
    assert.deepEqual([h.at(-1).status, h.at(-1).proposal.text], ['consensus', '세금은 10%로 둔다']);
  });
  // [L3·Neg] README: 토론은 파일을 읽기만 한다 (Codex는 read-only 샌드박스). 고칠 수 있는 모드로 부르면 안 된다
  await t.test('토론에서는 AI를 읽기 전용으로 부른다', () => {
    for (const c of calls.filter(c => c.name === 'claude')) assert.ok(!c.args.includes('acceptEdits') && !c.args.includes('Edit') && !c.args.includes('Bash'), c.args.join(' '));
    for (const c of calls.filter(c => c.name === 'codex')) assert.ok(c.args.join(' ').includes('read-only') && !c.args.join(' ').includes('workspace-write'), c.args.join(' '));
  });
  // [L1·EP] 사용법: 기본은 사용자 언어로 토론
  await t.test('언어를 안 정하면 사용자 언어로 토론하라고 안내한다', () => {
    assert.match(calls[0].p, promptRe('debate', 'follow'));
    for (const part of ['compact', 'enChair', 'enVote']) assert.doesNotMatch(calls[0].p, promptRe('debate', part));
  });
  // [Inv] README: 한 방에서 토론을 돌리는 프로세스는 하나(room.lock). 끝나면 방은 대기 상태로 남는다
  await t.test('끝나면 잠금이 풀리고 방은 대기 상태다', () => {
    assert.ok(!existsSync(join(s.root, id, 'room.lock')));
    assert.deepEqual({ status: st.status, pid: st.pid, speaking: st.speaking }, { status: 'idle', pid: null, speaking: null });
  });
});

// [L1·EP] README: 같은 CLI를 여러 번 넣을 수 있고 자리마다 모델을 따로 정한다. 참가자 ID는 claude, claude-2…, 이름은 Claude 1, Claude 2…
test('--with: 모델을 자리마다 정하고, 같은 CLI를 여러 번 넣으면 claude·claude-2와 Claude 1·Claude 2가 된다', { timeout: 20000 }, async () => {
  const s = setup({ SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', '--with', 'claude:opus,claude:sonnet,codex:gpt-5.1', '--max-rounds', '1');
  assert.equal(r.code, 0, r.all);
  assert.deepEqual(s.state(s.only()).members.map(m => [m.id, m.label, m.model]), [['claude', 'Claude 1', 'opus'], ['claude-2', 'Claude 2', 'sonnet'], ['codex', 'Codex', 'gpt-5.1']]);
  // 정한 모델이 실제 호출에도 간다
  assert.deepEqual(s.calls().map(c => [c.name, flag(c.args, c.name === 'claude' ? '--model' : '-m')]), [['claude', 'opus'], ['claude', 'sonnet'], ['codex', 'gpt-5.1']]);
});

// [L1·EP] README: 방을 만들 때 고른 순서가 말하는 순서다(--first로 바꿀 수 있다)
test('--first: 적은 참가자가 먼저 말한다', { timeout: 20000 }, async () => {
  const s = setup({ SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', '--first', 'codex', '--max-rounds', '1');
  assert.equal(r.code, 0, r.all);
  assert.equal(s.state(s.only()).first, 'codex');
  assert.deepEqual(s.calls().map(c => c.name), ['codex', 'claude']);
  assert.deepEqual(s.history(s.only()).filter(e => e.kind === 'ai').map(e => e.id), ['codex', 'claude']);
});

// [L2·BV] --max-rounds 1은 받는 값 중 가장 작다. README: 1라운드 = 모두가 한 번씩 말하기, 닿으면 합의 없이 멈춘다
test('--max-rounds 1과 --timeout: 방에 저장되고, 모두 한 번씩만 말한 뒤 합의 없이 멈춘다', { timeout: 20000 }, async () => {
  const s = setup({ SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', '--max-rounds', '1', '--timeout', '45');
  assert.equal(r.code, 0, r.all);
  const id = s.only();
  assert.deepEqual([s.state(id).maxRounds, s.state(id).timeout], [1, 45]);
  assert.equal(s.calls().length, 2);
  assert.equal(s.history(id).at(-1).status, 'max-rounds');
});

// [L1·EP] 사용법: --title 방 이름 (기본: 첫 메시지 앞부분)
test('--title: 적은 이름이 방 이름이 된다', { timeout: 20000 }, async () => {
  const s = setup({ SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', '--title', '세금 회의', '--max-rounds', '1');
  assert.equal(r.code, 0, r.all);
  assert.equal(s.state(s.only()).title, '세금 회의');
});

// [L2·BV] [Assumption] "앞부분" = 첫 줄의 앞 30자. 31자짜리 첫 줄은 마지막 한 자가 잘린다
test('--title이 없으면 첫 메시지 첫 줄의 앞 30자가 방 이름이고, 메시지는 줄이지 않고 그대로 간다', { timeout: 20000 }, async () => {
  const first = '가나다라마바사아자차카타파하'.repeat(3).slice(0, 31), text = `${first}\n둘째 줄은 이름에 안 들어간다`;
  assert.equal(first.length, 31);
  const s = setup({ SILENT: '1' }), r = await s.cli(text, '--max-rounds', '1');
  assert.equal(r.code, 0, r.all);
  const id = s.only();
  assert.equal(s.state(id).title, first.slice(0, 30));
  assert.equal(s.history(id)[0].text, text, 'README: 주제 전문은 줄이지 않고 그대로');
});

// [L1·EP] 사용법: --lang en = 토론은 영어로, 제안 문안만 사용자 언어로 / compact = 압축 메모(영어), 제안 문안만 온전한 문장으로
for (const [lang, rules] of [['en', ['enVote']], ['compact', ['compact', 'compactVote']]])
  test(`--lang ${lang}: 방에 저장되고 참가자에게 그 언어 규칙이 간다`, { timeout: 20000 }, async () => {
    const s = setup({ SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', '--lang', lang, '--max-rounds', '1');
    assert.equal(r.code, 0, r.all);
    assert.equal(s.state(s.only()).lang, lang);
    for (const c of s.calls()) for (const rule of rules) assert.match(c.p, promptRe('debate', rule));
  });

// [L1·EP] README 1:1 작업(--solo): AI 하나와 일반 대화. 찬반·JSON 블록 없이 사용자 메시지마다 답하고 작업 폴더의 파일을 고친다
// Claude는 파일을 고칠 수 있는 모드로, Codex는 작업 폴더 안 쓰기 샌드박스로 부른다
for (const [who, withArgs, writable] of [['claude(기본)', [], c => c.args.includes('acceptEdits') && c.args.includes('--input-format')], ['codex', ['--with', 'codex'], c => c.args[0] === 'app-server']])
  test(`--solo ${who}: AI 하나가 고칠 수 있는 모드로 한 번 답하고, 찬반 규칙은 받지 않는다`, { timeout: 20000 }, async () => {
    const s = setup(), r = await s.cli('pay.js의 세금을 0.2로 고쳐줘', '--solo', ...withArgs);
    assert.equal(r.code, 0, r.all);
    const id = s.only(), st = s.state(id), calls = s.calls(), cliName = who.split('(')[0];
    assert.equal(st.mode, 'solo');
    assert.deepEqual(st.members.map(m => m.id), [cliName]);
    assert.deepEqual(calls.map(c => c.name), [cliName], '한 번만 부른다');
    assert.ok(writable(calls[0]), calls[0].args.join(' '));
    assert.equal(calls[0].cwd, s.work);
    assert.ok(!calls[0].p.includes('"proposal"') && !calls[0].p.includes('찬성'), '찬반 규칙을 주지 않는다');
    assert.deepEqual(s.history(id).map(e => e.kind), ['user', 'ai'], '토론 종료 기록 없이 답만 남는다');
    assert.ok(!existsSync(join(s.root, id, 'room.lock')));
  });

// [L3·Neg] [Assumption] 의장은 토론을 진행하는 자리다. 1:1 작업에는 --chair를 줘도 의장을 두지 않고 부르지도 않는다
test('--solo에 --chair를 줘도 의장은 없다', { timeout: 20000 }, async () => {
  const s = setup(), r = await s.cli('pay.js의 세금을 0.2로 고쳐줘', '--solo', '--chair', 'codex');
  assert.equal(r.code, 0, r.all);
  assert.equal(s.state(s.only()).chair, null);
  assert.deepEqual(s.calls().map(c => c.name), ['claude']);
});

// [DT] 의장: --chair와 --files의 조합. 사용법: --chair CLI(예: claude:opus), --style이나 --files를 쓰면 의장은 기본 claude(빼려면 --chair none)
// (옵션이 하나도 없으면 의장 없음은 위 "옵션 없이" 테스트에 있다)
for (const [name, args, want] of [
  ['--chair claude:opus → 의장 claude, 모델 opus', ['--chair', 'claude:opus'], { cli: 'claude', model: 'opus', files: false }],
  ['--files만 → 의장은 기본 claude', ['--files', 'pay.js'], { cli: 'claude', model: null, files: true }],
  ['--files에 --chair codex → 의장 codex', ['--files', 'pay.js', '--chair', 'codex'], { cli: 'codex', model: null, files: true }],
  ['--files에 --chair none → 의장 없음', ['--files', 'pay.js', '--chair', 'none'], { cli: null, files: true }],
])
  test(`의장: ${name}`, { timeout: 20000 }, async () => {
    const s = setup(want.cli ? {} : { SILENT: '1' }), r = await s.cli('세금을 몇 %로 둘까', ...args, '--max-rounds', '1');
    assert.equal(r.code, 0, r.all);
    const id = s.only(), st = s.state(id), chairCalls = s.calls().filter(c => c.p.includes(ko('dbt.chairAsk').split('{')[0]));
    assert.equal(!!st.workspace, want.files);
    if (!want.cli) {
      assert.equal(st.chair, null);
      assert.equal(chairCalls.length, 0, '의장을 부르지 않는다');
      assert.equal(s.history(id).at(-1).status, 'max-rounds', '의장이 없으면 찬반으로 끝낸다');
      return;
    }
    assert.deepEqual([st.chair.cli, st.chair.model], [want.cli, want.model]);
    assert.ok(chairCalls.length > 0 && chairCalls.every(c => c.name === want.cli), '의장은 그 CLI로 부른다');
    if (want.model) assert.ok(chairCalls.every(c => flag(c.args, '--model') === want.model));
    assert.equal(s.history(id).at(-1).proposal.text, '의장이 낸 결론', 'README: 끝낼 때 의장이 결론을 쓴다');
  });

// ---------- 기존 방 (--room) ----------

test('--room: 기존 방에 이어 말하기, 쌓인 메시지 처리, 토론 중인 방', { timeout: 20000 }, async t => {
  const s = setup({ SILENT: '1' });
  assert.equal((await s.cli('세금을 몇 %로 둘까', '--max-rounds', '1')).code, 0);
  const id = s.only(), dir = join(s.root, id), users = () => s.history(id).filter(e => e.kind === 'user').map(e => e.text);

  // [L1·EP] README: lycao --room <방 ID> "…" 기존 방에 이어서. 참가자들이 이전 대화를 기억한 채 이어서 토론한다
  await t.test('방 ID로 이어 말하면 새 방을 만들지 않고, 참가자는 앞 세션을 이어 간다', async () => {
    const before = s.calls().length, r = await s.cli('--room', id, '그럼 배송비는?');
    assert.equal(r.code, 0, r.all);
    assert.deepEqual(users(), ['세금을 몇 %로 둘까', '그럼 배송비는?']);
    assert.equal(s.rooms().length, 1);
    const now = s.calls().slice(before);
    assert.equal(flag(now.find(c => c.name === 'claude').args, '--resume'), 'sess-claude');
    assert.ok(now.find(c => c.name === 'codex').args.join(' ').includes('resume thread-codex'));
    assert.ok(now.every(c => !c.p.includes('세금을 몇 %로 둘까')), '이미 아는 앞 대화를 다시 보내지 않는다');
  });
  // [L1·EP] 사용법: --room ID. 방 폴더 경로로 줘도 같은 방이다 (방을 만들 때 "방: <폴더>"로 알려 준 값)
  await t.test('방 폴더 경로로도 이어 말한다', async () => {
    const r = await s.cli('--room', dir, '포장비는?');
    assert.equal(r.code, 0, r.all);
    assert.equal(users().at(-1), '포장비는?');
    assert.equal(s.rooms().length, 1);
  });
  // [L3·Neg] 메시지 없이 --room만 쓰면 쌓인 메시지만 처리한다. 쌓인 것이 없으면 AI를 부를 일이 없다
  await t.test('메시지 없이 --room만 쓰고 쌓인 말이 없으면 AI를 부르지 않고 끝난다', async () => {
    const calls = s.calls().length, lines = s.history(id).length, r = await s.cli('--room', id);
    assert.equal(r.code, 0, r.all);
    assert.equal(s.calls().length, calls);
    assert.equal(s.history(id).length, lines);
  });
  // [L1·EP] README: inbox/ = 대기 중인 메시지 (웹 UI가 쓴다). --room만 쓰면 그것을 처리한다
  await t.test('방 inbox에 쌓여 있던 말은 --room만 써도 처리한다', async () => {
    writeFileSync(join(dir, 'inbox', '0001-web.txt'), '웹에서 미리 쓴 말');
    const calls = s.calls().length, r = await s.cli('--room', id);
    assert.equal(r.code, 0, r.all);
    assert.equal(users().at(-1), '웹에서 미리 쓴 말');
    assert.ok(s.calls().length > calls);
    assert.deepEqual(readdirSync(join(dir, 'inbox')), []);
  });
  // [L3·Neg] README: 한 방에서 토론을 돌리는 프로세스는 하나(room.lock). 토론 중 끼어들기는 다음 턴 전에 들어간다
  await t.test('이미 토론 중인 방에 보내면 메시지만 대기열에 넣고, 토론을 또 돌리지 않는다', async t2 => {
    const lock = join(dir, 'room.lock');
    writeFileSync(lock, String(process.pid)); // 살아 있는 다른 프로세스(이 테스트)가 토론 중인 것처럼
    t2.after(() => rmSync(lock, { force: true }));
    const calls = s.calls().length, lines = s.history(id).length, r = await s.cli('--room', id, '끼어들기');
    assert.equal(r.code, 0, r.all);
    assert.match(r.out, koRe('cli.alreadyRunning'));
    assert.equal(s.calls().length, calls, 'AI를 부르지 않는다');
    assert.equal(s.history(id).length, lines, '기록은 토론 중인 프로세스가 쓴다');
    assert.deepEqual(readdirSync(join(dir, 'inbox')).map(f => readFileSync(join(dir, 'inbox', f), 'utf8')), ['끼어들기']);
    assert.equal(readFileSync(lock, 'utf8'), String(process.pid), '남의 잠금을 건드리지 않는다');
    rmSync(join(dir, 'inbox'), { recursive: true }); mkdirSync(join(dir, 'inbox'));
  });
  // [L2·EP] 사용법: --take는 "토론에서 고른 파일"을 옮긴다. 파일을 복사해 놓고 한 토론이 아니면 옮길 것이 없다
  await t.test('파일을 복사하지 않은 토론에 --take를 쓰면 가져올 것이 없다고 하고 1로 끝난다', async () => {
    const r = await s.cli('--room', id, '--take');
    assert.equal(r.code, 1, r.all);
    assert.match(r.out, koRe('eng.nothingToTake'));
    assert.equal(readFileSync(join(s.work, 'pay.js'), 'utf8'), 'const tax = 0.1;\n');
  });
});

// [ST] 파일을 복사해 놓고 한 토론: 열림 → (가져오기 | 버리기) → 닫힘. 닫힌 뒤에는 어느 쪽도 다시 할 수 없다
// README: lycao --room <방 ID> --take로 옮기거나 --discard로 버린다. [가져오기]를 눌러야 원래 폴더로 옮기고 폴더를 치운다
for (const [first, then] of [['--discard', '--take'], ['--take', '--discard'], ['--discard', '--discard']])
  test(`상태: ${first} 뒤에 ${then}는 할 수 없고(1로 끝남) 원래 폴더는 처음 한 대로 남는다`, { timeout: 20000 }, async () => {
    const s = setup({ SILENT: '1' });
    assert.equal((await s.cli('결제를 고치자', '--files', 'pay.js', '--chair', 'none', '--max-rounds', '1')).code, 0);
    const id = s.only(), dir = join(s.root, id), original = join(s.work, 'pay.js');
    writeFileSync(join(dir, 'files', 'pay.js'), 'const tax = 0.2;\n'); // 토론자가 복사본을 고쳤다
    const a = await s.cli('--room', id, first);
    assert.equal(a.code, 0, a.all);
    const after = first === '--take' ? 'const tax = 0.2;\n' : 'const tax = 0.1;\n';
    assert.equal(readFileSync(original, 'utf8'), after);
    assert.ok(!existsSync(join(dir, 'files')) && !existsSync(join(dir, 'files.base')), '복사 폴더를 치운다');
    assert.equal(s.history(id).at(-1).event, first === '--take' ? 'merge' : 'discard');
    assert.equal(s.state(id).cwd, s.work, 'ARCHITECTURE: 끝나면 방은 원래 폴더로 돌아간다');
    const lines = s.history(id).length, b = await s.cli('--room', id, then);
    assert.equal(b.code, 1, b.all);
    assert.equal(readFileSync(original, 'utf8'), after);
    assert.equal(s.history(id).length, lines, '안 된 일은 기록에 남기지 않는다');
    assert.equal(s.calls().length, 2, '--take와 --discard는 AI를 부르지 않는다');
  });

// ---------- 멈추기 ----------

// [Inv] 어떻게 끝나도 잠금은 풀리고 방은 대기 상태로 돌아간다. 멈출 때는 부르던 AI 프로세스도 같이 끝낸다
// [Assumption] 멈춘 토론은 기록에 end·aborted로 남는다 (README에는 "멈추기"만 있다)
test('토론 도중에 멈추면(SIGTERM) 중단으로 기록하고, 잠금을 풀고, 부르던 AI도 끝낸다', { timeout: 20000 }, async t => {
  const s = setup(), child = s.start(['천천히 생각해서 세금을 정하자']);
  const exited = new Promise(res => child.on('exit', res));
  t.after(() => { for (const pid of [child.pid, ...s.calls().map(c => c.pid)]) if (alive(pid)) process.kill(pid, 'SIGKILL'); });
  await until(() => s.calls().length === 1, '첫 AI 호출');
  const ai = s.calls()[0].pid;
  assert.ok(alive(ai), 'AI가 답을 쓰는 중이다');
  child.kill('SIGTERM');
  await exited;
  const id = s.only(), st = s.state(id), end = s.history(id).at(-1);
  assert.deepEqual([end.kind, end.status], ['end', 'aborted']);
  assert.ok(!existsSync(join(s.root, id, 'room.lock')));
  assert.deepEqual({ status: st.status, pid: st.pid, speaking: st.speaking }, { status: 'idle', pid: null, speaking: null });
  await until(() => !alive(ai), '부르던 AI 프로세스 종료', 3000);
  assert.equal(s.calls().length, 1, '멈춘 뒤 다음 참가자를 부르지 않는다');
});
