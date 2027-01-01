// AI 어댑터 테스트: 가짜 실행 파일로 인자 조립, 출력 해석, 실패·빈 답·시간 초과 처리를 본다.   node --test
// 실제 CLI는 부르지 않는다. PATH는 가짜 폴더와 /usr/bin:/bin만, HOME·TMPDIR·데이터 폴더는 임시 폴더다.
// 기대값의 근거: README.md "참가자"·"방식"·"참가자 추가"·"Discord"(격리), ARCHITECTURE.md "환경 변수". 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-adapters-')));
const BIN = join(TMP, 'bin'), HOME = join(TMP, 'home'), ROOT = join(TMP, 'root'), TEMP = join(TMP, 'tmp'), WORK = join(TMP, 'work');
const LOG = join(TMP, 'calls.jsonl'), PLAN = join(TMP, 'plan.json');
for (const p of [BIN, HOME, ROOT, TEMP, WORK]) mkdirSync(p, { recursive: true });
// 어댑터를 불러오기 전에 바꾼다 (lib/room.mjs가 불러올 때 데이터 폴더를 정한다)
for (const k of Object.keys(process.env)) if (/^(LYCAO|DUGOUT|AI_DEBATE)_/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME, TMPDIR: TEMP, LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, PATH: `${BIN}:/usr/bin:/bin`, FAKE_LOG: LOG, FAKE_PLAN: PLAN });
test.after(() => rmSync(TMP, { recursive: true, force: true }));

// 가짜 CLI: 받은 인자·stdin·폴더를 적고, plan.json에 적힌 대로 답한다. plan의 키는 "이름 첫인자"(예: "opencode models")나 "이름"
const FAKE = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]), argv = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(process.env.FAKE_PLAN, 'utf8'));
const p = plan[name + ' ' + argv[0]] ?? plan[name] ?? {};
let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, argv, stdin, cwd: process.cwd(), PWD: process.env.PWD, mark: process.env.FAKE_MARK ?? null, pid: process.pid }) + '\\n');
const o = argv.indexOf('-o'); if (o >= 0 && p.last != null) fs.writeFileSync(argv[o + 1], p.last);
setTimeout(() => { process.stdout.write(p.out ?? ''); process.stderr.write(p.err ?? ''); process.exitCode = p.exit ?? 0; }, p.sleep ?? 0);
`;
for (const n of ['claude', 'codex', 'agy', 'opencode', 'wrap']) writeFileSync(join(BIN, n), FAKE, { mode: 0o755 });

const { run } = await import('../adapters/_spawn.mjs');
const { adapters, BASE, getAdapter } = await import('../adapters/index.mjs');
const { claude, codex, agy, opencode, glm } = adapters;

// 가짜가 할 일을 정하고 호출 기록을 비운다
const plan = p => { writeFileSync(PLAN, JSON.stringify(p)); rmSync(LOG, { force: true }); };
const calls = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const last = () => calls().at(-1);
const after = (argv, flag) => { const i = argv.indexOf(flag); return i < 0 ? undefined : argv[i + 1]; }; // 옵션 바로 뒤의 값
const lines = (...l) => l.map(x => JSON.stringify(x)).join('\n') + '\n';
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const SANDBOX = ['wrap', '--profile', 'x', '--']; // 격리 참가자를 감싸는 명령 자리 (lib/sandbox.mjs). 여기서는 가짜가 받는다

// ---------- 공통 실행기 ----------
test('run: 표준 출력·표준 오류·종료 코드를 모아 준다', async () => {
  // [L1·EP]
  plan({ claude: { out: '답', err: '경고', exit: 0 } });
  assert.deepEqual(await run('claude', ['-p']), { code: 0, out: '답', err: '경고' });
  assert.deepEqual(last().argv, ['-p']);
});

test('run: 0이 아닌 종료 코드는 던지지 않고 그대로 준다 (해석은 어댑터가 한다)', async () => {
  // [L2·EP·invalid] [Assumption] 어댑터들이 exit 코드를 오류 문구에 넣는 것에서 추론
  plan({ claude: { out: '', err: '로그인이 필요합니다', exit: 3 } });
  assert.deepEqual(await run('claude', []), { code: 3, out: '', err: '로그인이 필요합니다' });
});

test('run: 프롬프트는 stdin으로 그대로 넘어간다 (줄바꿈·한글 포함)', async () => {
  // [L1·EP]
  plan({});
  const prompt = '첫 줄\n둘째 줄 "따옴표" $HOME\n';
  await run('claude', [], { stdin: prompt });
  assert.equal(last().stdin, prompt);
});

test('run: 작업 폴더에서 실행하고 PWD도 그 폴더로 맞춘다', async () => {
  // [L1·EP] [Assumption] _spawn.mjs 주석: 물려받은 PWD로 다시 이동하는 CLI가 있다
  plan({});
  await run('claude', [], { cwd: WORK });
  assert.deepEqual([last().cwd, last().PWD], [WORK, WORK]);
});

test('run: env로 준 값이 물려받은 환경 변수를 덮어쓰고, 안 주면 물려받는다', async t => {
  // [Prio]
  process.env.FAKE_MARK = '물려받음'; t.after(() => delete process.env.FAKE_MARK);
  plan({});
  await run('claude', []); assert.equal(last().mark, '물려받음');
  await run('claude', [], { env: { FAKE_MARK: '덮어씀' } }); assert.equal(last().mark, '덮어씀');
});

test('run: sandbox를 주면 감싸는 명령을 실행하고, 원래 명령과 인자는 그 뒤에 순서대로 붙는다', async () => {
  // [L1·EP] 근거: README "격리된 참가자(🔒)는 … sandbox-exec, bwrap으로 막는다"
  plan({ wrap: { out: '감쌈' } });
  const r = await run('claude', ['-p', '--model', 'opus'], { sandbox: SANDBOX });
  assert.equal(r.out, '감쌈');
  assert.deepEqual([last().name, last().argv], ['wrap', ['--profile', 'x', '--', 'claude', '-p', '--model', 'opus']]);
});

test('run: 시간 초과면 timeout 표시가 붙은 오류로 끝나고 자식 프로세스가 남지 않는다', async () => {
  // [L2·EP·invalid] [L3·Neg] 근거: README "시간 초과는 다시 부르지 않는다" → 다른 실패와 구분돼야 한다
  plan({ claude: { sleep: 10000, out: '늦은 답' } });
  const started = Date.now();
  const e = await run('claude', [], { timeoutMs: 300 }).then(() => null, e => e);
  assert.equal(e?.timeout, true);
  assert.match(e.message, koRe('err.aiTimeout'));
  assert.ok(Date.now() - started < 5000, '가짜가 끝나기 전에 돌아온다');
  assert.equal(alive(last().pid), false, '자식 프로세스가 끝났다');
});

test('run: 없는 실행 파일이면 오류로 끝난다 (시간 초과 표시 없음)', async () => {
  // [L2·EP·invalid]
  const e = await run('lycao-no-such-cli', []).then(() => null, e => e);
  assert.equal(e?.code, 'ENOENT');
  assert.notEqual(e.timeout, true);
});

test('run: 지금 실행 중인 자식을 run.current에 둔다', async () => {
  // [Assumption] 토론을 멈출 때 쓰는 손잡이
  plan({});
  await run('claude', []);
  assert.equal(run.current.pid, last().pid);
});

// ---------- 등록부 ----------
test('등록부: README 참가자 표의 CLI 이름과 등록된 어댑터가 같다', () => {
  // [Inv] 근거: README.md "## Participants" 및 README-ko.md "## 참가자" 표 첫 칸
  for (const [file, heading] of [['../README.md', '\n## Participants\n'], ['../README-ko.md', '\n## 참가자\n']]) {
    const readme = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
    const table = readme.split(heading)[1].trim().split('\n\n')[0];
    const names = table.split('\n').slice(2).map(l => l.split('|')[1].trim().replaceAll('`', ''));
    assert.ok(names.length >= 5, `${file} 표를 읽었다: ${names}`);
    assert.deepEqual(Object.keys(adapters).sort(), [...names].sort());
  }
});

test('등록부: 기본 참가자는 claude와 codex다', () => {
  // [L1·EP] 근거: README "기본 참가자는 Claude Code(claude)와 Codex(codex)다"
  assert.deepEqual(BASE, ['claude', 'codex']);
});

test('등록부: 이름으로 어댑터를 찾는다', () => {
  // [L1·EP]
  for (const n of ['claude', 'codex', 'glm', 'agy', 'opencode']) assert.equal(getAdapter(n), adapters[n], n);
});

test('등록부: 모르는 이름이면 쓸 수 있는 이름을 알려 주며 실패한다', () => {
  // [L2·EP·invalid]
  assert.throws(() => getAdapter('gemini'), e => e.message.includes('gemini') && ['claude', 'codex', 'glm', 'agy', 'opencode'].every(n => e.message.includes(n)));
  assert.throws(() => getAdapter(''), koRe('err.adapterUnknown'));
});

for (const n of ['toString', 'constructor']) test(`등록부: 객체에 원래 있는 이름 "${n}"도 모르는 참가자다`, () => {
  // [L2·EP·invalid] 등록하지 않은 이름은 모두 실패해야 한다
  assert.throws(() => getAdapter(n), koRe('err.adapterUnknown'));
});

test('등록부: 어댑터마다 이름·표시 이름·실행 파일·turn이 있고, 이름은 등록한 키와 같다', () => {
  // [Inv] 근거: README "참가자 추가", "Discord에는 Antigravity로 보인다". cursor는 검증 전이라 뺀다(AGENTS.md)
  const labels = { claude: 'Claude', codex: 'Codex', glm: 'GLM', agy: 'Antigravity', opencode: 'OpenCode' };
  const bins = { claude: 'claude', codex: 'codex', glm: 'opencode', agy: 'agy', opencode: 'opencode' };
  for (const [key, label] of Object.entries(labels)) {
    const a = adapters[key];
    assert.deepEqual([a.name, a.label, a.bin, typeof a.turn, typeof a.models], [key, label, bins[key], 'function', 'function'], key);
  }
});

// ---------- Claude ----------
const claudeOut = (more = {}) => JSON.stringify({ result: '답', session_id: 'sess-1', usage: {}, ...more });
const toolsOf = argv => argv.slice(argv.indexOf('--tools') + 1);

test('claude: 토론은 -p 헤드리스로 부르고 프롬프트는 stdin으로, 읽기 도구만 준다', async () => {
  // [L1·EP] [L3·Neg] 근거: README 참가자 표 "claude -p", 방식 "토론: 파일은 읽기만 한다"
  plan({ claude: { out: claudeOut() } });
  const prompt = '세션 저장소로 redis와 memcached 중 무엇이 나은가';
  const r = await claude.turn({ prompt, cwd: WORK, timeoutMs: 5000 });
  const { argv, stdin, cwd } = last();
  assert.ok(argv.includes('-p'));
  assert.equal(after(argv, '--output-format'), 'json');
  assert.equal(stdin, prompt);
  assert.ok(!argv.includes(prompt), '프롬프트를 인자로 넘기지 않는다');
  assert.equal(cwd, WORK);
  assert.deepEqual(toolsOf(argv), ['Read', 'Grep', 'Glob']);
  for (const no of ['Edit', 'Write', 'Bash', 'acceptEdits', '--permission-mode', '--allowedTools', '--settings', '--resume', '--fork-session', '--model']) assert.ok(!argv.includes(no), `${no} 없음`);
  assert.equal(after(argv, '--add-dir'), join(ROOT, 'uploads')); // 붙여넣은 그림을 읽게 한다 (README "그림 붙여넣기")
  assert.deepEqual([r.text, r.sessionId], ['답', 'sess-1']);
});

// [DT] 세션·가르기·모델·쓰기·격리 조합마다 한 칸
const CLAUDE_ARGS = [
  ['세션 이어가기', { sessionId: 'S1' }, a => assert.equal(after(a, '--resume'), 'S1') || assert.ok(!a.includes('--fork-session'))],
  ['세션을 갈라서 이어가기', { sessionId: 'S1', fork: true }, a => assert.deepEqual(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 3), ['--resume', 'S1', '--fork-session'])],
  ['세션 없이 fork만', { fork: true }, a => assert.ok(!a.includes('--resume') && !a.includes('--fork-session'))],
  ['모델 지정', { model: 'opus' }, a => assert.equal(after(a, '--model'), 'opus')],
  ['1:1 작업(격리 안 함)', { write: true }, a => {
    assert.equal(after(a, '--permission-mode'), 'acceptEdits');
    // 근거: README "격리 안 한 Claude는 Claude Code 자체 샌드박스를 켜서 셸 명령이 작업 폴더와 임시 폴더에만 쓸 수 있다"
    const s = JSON.parse(after(a, '--settings')).sandbox;
    assert.deepEqual([s.enabled, s.allowUnsandboxedCommands], [true, false]);
    assert.ok(!a.includes('--allowedTools'));
    assert.deepEqual(toolsOf(a), ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash']);
  }],
  ['1:1 작업(격리함)', { write: true, sandbox: SANDBOX }, a => {
    assert.equal(after(a, '--permission-mode'), 'acceptEdits');
    assert.ok(!a.includes('--settings'), '샌드박스 안에서 샌드박스를 또 켜지 않는다');
    assert.equal(after(a, '--allowedTools'), 'Bash');
    assert.deepEqual(toolsOf(a), ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash']);
  }],
  ['토론(격리함)', { sandbox: SANDBOX }, a => assert.deepEqual(toolsOf(a), ['Read', 'Grep', 'Glob']) || assert.ok(!a.includes('--permission-mode') && !a.includes('--settings'))],
];
for (const [name, opt, check] of CLAUDE_ARGS) test(`claude 인자: ${name}`, async () => {
  // [DT] [Inv] 어느 칸에서도 --tools 묶음이 맨 끝이고 프롬프트는 stdin이다
  plan({ claude: { out: claudeOut() }, wrap: { out: claudeOut() } });
  await claude.turn({ prompt: '정렬 고쳐줘', cwd: WORK, timeoutMs: 5000, ...opt });
  const { name: ran, argv, stdin } = last();
  const a = opt.sandbox ? argv.slice(argv.indexOf('claude') + 1) : argv;
  assert.equal(ran, opt.sandbox ? 'wrap' : 'claude');
  check(a);
  assert.ok(toolsOf(a).every(x => /^[A-Z][a-z]+$/.test(x)), `--tools 뒤에는 도구 이름만: ${toolsOf(a)}`);
  assert.equal(stdin, '정렬 고쳐줘');
});

test('claude: 토큰은 입력에 캐시 쓰기·읽기를 더하고, 캐시 읽기는 따로도 센다', async () => {
  // [L1·EP] 근거: README "AI가 말할 때마다 모델과 토큰(입력·캐시·출력)을 기록한다". 10 + 5 + 100 = 115
  plan({ claude: { out: claudeOut({ result: '  답 본문\n\n', usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 } }) } });
  const r = await claude.turn({ prompt: 'p' });
  assert.equal(r.text, '답 본문');
  assert.deepEqual(r.usage, { model: null, input: 115, cached: 100, output: 7 });
});

// [DT] 이번 차례 모델 고르기
const CLAUDE_MODEL = [
  ['이번에 쓴 모델(canonicalModel) 중 출력이 가장 많은 것', { 'claude-haiku': { outputTokens: 900 }, 'claude-opus': { outputTokens: 50, canonicalModel: 'o' }, 'claude-sonnet': { outputTokens: 20, canonicalModel: 's' } }, 'sonnet', 'claude-opus'],
  ['표시가 없으면 전체에서 출력이 가장 많은 것', { 'claude-haiku': { outputTokens: 3 }, 'claude-opus': { outputTokens: 50 } }, 'sonnet', 'claude-opus'],
  ['모델 사용 기록이 없으면 시킨 모델', undefined, 'sonnet', 'sonnet'],
  ['둘 다 없으면 비워 둔다', undefined, undefined, null],
];
for (const [name, modelUsage, model, want] of CLAUDE_MODEL) test(`claude 모델 기록: ${name}`, async () => {
  // [DT] [Assumption] claude.mjs 주석(modelUsage는 세션 누적)에서 추론
  plan({ claude: { out: claudeOut({ modelUsage }) } });
  assert.equal((await claude.turn({ prompt: 'p', model })).usage.model, want);
});

test('claude: 출력이 JSON이 아니면 종료 코드와 표준 오류를 담아 실패한다', async () => {
  // [L2·EP·invalid]
  plan({ claude: { out: 'Not logged in', err: '로그인이 필요합니다', exit: 2 } });
  await assert.rejects(claude.turn({ prompt: 'p' }), e => /exit 2/.test(e.message) && e.message.includes('로그인이 필요합니다') && !e.timeout);
});

test('claude: is_error면 그 내용으로 실패한다', async () => {
  // [L2·EP·invalid]
  plan({ claude: { out: claudeOut({ is_error: true, result: '사용 한도를 넘었습니다' }) } });
  await assert.rejects(claude.turn({ prompt: 'p' }), /사용 한도를 넘었습니다/);
});

test('claude: 빈 답은 실패가 아니라 빈 글로 돌려준다', async () => {
  // [L2·BV] 근거: README "빈 답: 참가자의 답이 비면 같은 세션에 한 번 더 묻는다" → 어댑터가 던지면 그 길로 못 간다
  plan({ claude: { out: claudeOut({ result: '  \n' }) } });
  const r = await claude.turn({ prompt: 'p' });
  assert.deepEqual([r.text, r.sessionId], ['', 'sess-1']);
});

test('claude: 시간 초과는 timeout 표시가 붙은 채 올라온다', async () => {
  // [L2·EP·invalid] 근거: README "시간 초과는 다시 부르지 않는다"
  plan({ claude: { sleep: 10000, out: claudeOut() } });
  await assert.rejects(claude.turn({ prompt: 'p', timeoutMs: 300 }), e => e.timeout === true);
});

// ---------- Codex ----------
const codexOut = (text = '답', more = []) => lines({ type: 'thread.started', thread_id: 'th-new' }, { type: 'item.completed', item: { type: 'agent_message', text } }, ...more);

test('codex: 토론은 codex exec를 read-only 샌드박스로 부르고 프롬프트는 stdin("-")으로 넘긴다', async () => {
  // [L1·EP] [L3·Neg] 근거: README 참가자 표 "codex exec · 토론은 read-only 샌드박스"
  plan({ codex: { out: codexOut(), last: '답' } });
  const prompt = '환불 처리에 빠진 경우가 있는가';
  const r = await codex.turn({ prompt, cwd: WORK, timeoutMs: 5000 });
  const { argv, stdin, cwd } = last();
  assert.equal(argv[0], 'exec');
  assert.equal(after(argv, '-s'), 'read-only');
  assert.ok(argv.includes('--json'));
  assert.equal(argv.at(-1), '-');
  assert.equal(stdin, prompt);
  assert.equal(cwd, WORK);
  for (const no of ['resume', 'workspace-write', '-m', prompt]) assert.ok(!argv.includes(no), `${no} 없음`);
  assert.deepEqual([r.text, r.sessionId], ['답', 'th-new']);
});

// [DT] 세션·쓰기·모델
const CODEX_ARGS = [
  ['1:1 작업은 작업 폴더 안 쓰기 샌드박스', { write: true }, a => assert.equal(after(a, '-s'), 'workspace-write')],
  ['이어 가기(토론)', { sessionId: 'T1' }, a => {
    assert.deepEqual(a.slice(0, 3), ['exec', 'resume', 'T1']);
    assert.ok(!a.includes('-s'), 'resume는 -s를 받지 않는다');
    assert.equal(after(a, '-c'), 'sandbox_mode="read-only"');
  }],
  ['이어 가기(1:1 작업)', { sessionId: 'T1', write: true }, a => assert.deepEqual(a.slice(0, 3), ['exec', 'resume', 'T1']) || assert.equal(after(a, '-c'), 'sandbox_mode="workspace-write"')],
  ['모델 지정(새 세션)', { model: 'gpt-5.1' }, a => assert.equal(after(a, '-m'), 'gpt-5.1')],
  ['모델 지정(이어 가기)', { sessionId: 'T1', model: 'gpt-5.1' }, a => assert.equal(after(a, '-m'), 'gpt-5.1')],
];
for (const [name, opt, check] of CODEX_ARGS) test(`codex 인자: ${name}`, async () => {
  // [DT] 근거: README 방식 "Codex는 작업 폴더 안 쓰기 샌드박스". [Inv] 어느 칸에서도 프롬프트는 stdin("-")
  plan({ codex: { out: codexOut(), last: '답' } });
  await codex.turn({ prompt: '정렬 고쳐줘', cwd: WORK, timeoutMs: 5000, ...opt });
  const { argv, stdin } = last();
  check(argv);
  assert.deepEqual([argv.at(-1), stdin], ['-', '정렬 고쳐줘']);
});

test('codex: -o 파일에 쓴 마지막 답을 쓴다', async () => {
  // [Assumption] codex.mjs: -o 파일이 있으면 그것을, 없으면 JSONL에서 뽑은 값
  plan({ codex: { out: codexOut('도중에 한 말'), last: '  파일에 쓴 최종 답\n' } });
  assert.equal((await codex.turn({ prompt: 'p' })).text, '파일에 쓴 최종 답');
});

test('codex: -o 파일이 없으면 JSONL의 마지막 agent_message를 쓰고, JSON이 아닌 줄은 건너뛴다', async () => {
  // [L2·EP·invalid] [Assumption]
  plan({ codex: { out: '경고: 설정을 읽는 중\n' + lines({ type: 'item.completed', item: { type: 'agent_message', text: '첫 말' } }, { type: 'item.completed', item: { type: 'reasoning', text: '생각' } }, { type: 'item.completed', item: { type: 'agent_message', text: '마지막 말' } }) } });
  assert.equal((await codex.turn({ prompt: 'p' })).text, '마지막 말');
});

test('codex: 세션 ID는 thread.started에서 받고, 없으면 이어 가던 ID를 지킨다', async () => {
  // [L1·EP] [L2·EP]
  plan({ codex: { out: codexOut(), last: '답' } });
  assert.equal((await codex.turn({ prompt: 'p', sessionId: 'T-old' })).sessionId, 'th-new');
  plan({ codex: { out: lines({ type: 'item.completed', item: { type: 'agent_message', text: '답' } }), last: '답' } });
  assert.equal((await codex.turn({ prompt: 'p', sessionId: 'T-old' })).sessionId, 'T-old');
});

test('codex: 토큰은 turn.completed마다 더한다', async () => {
  // [L1·EP] 100 + 20 = 120, 60 + 5 = 65, 7 + 3 = 10
  plan({ codex: { last: '답', out: codexOut('답', [{ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 } }, { type: 'turn.completed', usage: { input_tokens: 20, cached_input_tokens: 5, output_tokens: 3 } }, { type: 'turn.completed' }]) } });
  const { usage } = await codex.turn({ prompt: 'p', model: 'gpt-5.1' });
  assert.deepEqual(usage, { model: 'gpt-5.1', input: 120, cached: 65, output: 10 });
});

test('codex: 모델을 안 정했으면 홈의 Codex 설정에 적힌 기본 모델을, 그것도 없으면 비워 둔다', async t => {
  // [Prio] [Assumption] 응답에 모델 이름이 없어서 설정 파일에서 읽는다. 홈은 임시 폴더다
  plan({ codex: { out: codexOut(), last: '답' } });
  assert.equal((await codex.turn({ prompt: 'p' })).usage.model, null);
  mkdirSync(join(HOME, '.codex'), { recursive: true }); t.after(() => rmSync(join(HOME, '.codex'), { recursive: true, force: true }));
  writeFileSync(join(HOME, '.codex', 'config.toml'), 'approval_policy = "never"\nmodel = "gpt-home-default"\n');
  assert.equal((await codex.turn({ prompt: 'p' })).usage.model, 'gpt-home-default');
  assert.equal((await codex.turn({ prompt: 'p', model: 'gpt-5.1' })).usage.model, 'gpt-5.1');
});

test('codex: error 이벤트가 오면 그 내용으로 실패한다', async () => {
  // [L2·EP·invalid]
  plan({ codex: { out: lines({ type: 'thread.started', thread_id: 't' }, { type: 'error', message: '사용 한도에 닿았습니다' }), exit: 1 } });
  await assert.rejects(codex.turn({ prompt: 'p' }), e => e.message.includes('사용 한도에 닿았습니다') && !e.timeout);
});

test('codex: 아무 출력 없이 죽으면 종료 코드와 표준 오류를 담아 실패한다', async () => {
  // [L2·EP·invalid] 근거: README "응답이 실패하면 10초, 30초 뒤 다시 부른다" → 실패로 올라와야 한다
  plan({ codex: { err: 'Not logged in. Run codex login', exit: 1 } });
  await assert.rejects(codex.turn({ prompt: 'p' }), e => /exit 1/.test(e.message) && e.message.includes('Not logged in'));
});

test('codex: 성공하든 실패하든 임시 폴더를 남기지 않는다', async () => {
  // [Inv] 부작용: TMPDIR에 debate-codex-* 가 남지 않는다
  const left = () => readdirSync(TEMP).filter(n => n.startsWith('debate-codex-'));
  plan({ codex: { out: codexOut(), last: '답' } });
  await codex.turn({ prompt: 'p' });
  assert.ok(after(last().argv, '-o').startsWith(TEMP), '임시 폴더 안에 답 파일을 둔다');
  assert.deepEqual(left(), []);
  plan({ codex: { out: lines({ type: 'error', message: '실패' }) } });
  await assert.rejects(codex.turn({ prompt: 'p' }));
  plan({ codex: { sleep: 10000 } });
  await assert.rejects(codex.turn({ prompt: 'p', timeoutMs: 300 }), e => e.timeout === true);
  assert.deepEqual(left(), []);
});

test('codex 모델 목록: 받아 둔 목록에서 화면에 보이는 것만, 없으면 빈 목록', async t => {
  // [L1·EP] [L2·EP·invalid] [Assumption]
  assert.deepEqual(await codex.models(), []);
  mkdirSync(join(HOME, '.codex'), { recursive: true }); t.after(() => rmSync(join(HOME, '.codex'), { recursive: true, force: true }));
  writeFileSync(join(HOME, '.codex', 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-5.1', display_name: 'GPT-5.1', visibility: 'list' }, { slug: 'gpt-internal', visibility: 'hide' }, { slug: 'gpt-mini', visibility: 'list' }] }));
  assert.deepEqual(await codex.models(), [{ id: 'gpt-5.1', name: 'GPT-5.1' }, { id: 'gpt-mini', name: 'gpt-mini' }]);
  writeFileSync(join(HOME, '.codex', 'models_cache.json'), '{깨짐');
  assert.deepEqual(await codex.models(), []);
});

// 불일치 2: ARCHITECTURE.md "DUGOUT_CODEX_DIR: Codex 데이터 폴더(기본 ~/.codex)" ↔ adapters/codex.mjs:9,19 는 홈의 .codex만 읽는다
const codexDir = t => {
  const dir = join(TMP, 'codex-data'); mkdirSync(dir, { recursive: true }); mkdirSync(join(HOME, '.codex'), { recursive: true });
  process.env.DUGOUT_CODEX_DIR = dir;
  t.after(() => { delete process.env.DUGOUT_CODEX_DIR; rmSync(dir, { recursive: true, force: true }); rmSync(join(HOME, '.codex'), { recursive: true, force: true }); });
  return dir;
};
test('codex: DUGOUT_CODEX_DIR를 정하면 기본 모델을 그 폴더의 설정에서 읽는다', async t => {
  // [Prio] 근거: ARCHITECTURE.md 환경 변수
  const dir = codexDir(t);
  writeFileSync(join(dir, 'config.toml'), 'model = "gpt-from-env-dir"\n');
  writeFileSync(join(HOME, '.codex', 'config.toml'), 'model = "gpt-from-home"\n');
  plan({ codex: { out: codexOut(), last: '답' } });
  assert.equal((await codex.turn({ prompt: 'p' })).usage.model, 'gpt-from-env-dir');
});
test('codex 모델 목록: DUGOUT_CODEX_DIR를 정하면 그 폴더의 목록을 읽는다', async t => {
  // [Prio] 근거: ARCHITECTURE.md 환경 변수
  const dir = codexDir(t);
  writeFileSync(join(dir, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-from-env-dir', visibility: 'list' }] }));
  writeFileSync(join(HOME, '.codex', 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-from-home', visibility: 'list' }] }));
  assert.deepEqual((await codex.models()).map(m => m.id), ['gpt-from-env-dir']);
});

// ---------- Antigravity ----------
const agyOut = (more = {}) => JSON.stringify({ status: 'SUCCESS', response: '답', conversation_id: 'conv-1', usage: {}, ...more });

test('agy: 토론은 plan 모드로 부르고 프롬프트는 -p 인자로 넘긴다 (stdin은 비운다)', async () => {
  // [L1·EP] [L3·Neg] 근거: README 참가자 표 "agy -p · 토론은 plan 모드"
  plan({ agy: { out: agyOut() } });
  const prompt = '결제 흐름에서\n빠진 경우를 찾아줘';
  const r = await agy.turn({ prompt, cwd: WORK, timeoutMs: 5000 });
  const { argv, stdin, cwd } = last();
  assert.equal(after(argv, '--mode'), 'plan');
  assert.equal(after(argv, '--output-format'), 'json');
  assert.deepEqual(argv.slice(-2), ['-p', prompt]);
  assert.equal(stdin, '');
  assert.equal(cwd, WORK);
  for (const no of ['accept-edits', '--conversation', '--model']) assert.ok(!argv.includes(no), `${no} 없음`);
  assert.deepEqual([r.text, r.sessionId], ['답', 'conv-1']);
});

const AGY_ARGS = [
  ['1:1 작업은 accept-edits', { write: true }, a => assert.equal(after(a, '--mode'), 'accept-edits')],
  ['이어 가기', { sessionId: 'C1' }, a => assert.equal(after(a, '--conversation'), 'C1')],
  ['모델 지정', { model: 'gemini-3-pro' }, a => assert.equal(after(a, '--model'), 'gemini-3-pro')],
];
for (const [name, opt, check] of AGY_ARGS) test(`agy 인자: ${name}`, async () => {
  // [DT] 근거: README 방식 "Antigravity는 accept-edits". [Inv] 프롬프트는 늘 맨 끝의 -p
  plan({ agy: { out: agyOut() } });
  await agy.turn({ prompt: '정렬 고쳐줘', timeoutMs: 5000, ...opt });
  check(last().argv);
  assert.deepEqual(last().argv.slice(-2), ['-p', '정렬 고쳐줘']);
});

test('agy: 응답 글 안에 날것으로 든 줄바꿈·탭을 살려서 읽는다', async () => {
  // [L2·EP] [Assumption] agy.mjs 주석: agy는 응답 문자열 안의 줄바꿈을 이스케이프하지 않는다
  plan({ agy: { out: '{"status":"SUCCESS","response":"첫 줄\n둘째 줄\t탭 뒤","conversation_id":"conv-9"}\n' } });
  const r = await agy.turn({ prompt: 'p' });
  assert.deepEqual([r.text, r.sessionId], ['첫 줄\n둘째 줄\t탭 뒤', 'conv-9']);
});

test('agy: 출력 토큰에 생각 토큰을 더하고, 모델은 시킨 것만 적는다 (안 시켰으면 비움)', async () => {
  // [L1·EP] 근거: README "Antigravity는 모델 이름을 알려 주지 않아 비어 있다". 30 + 12 = 42
  plan({ agy: { out: agyOut({ usage: { input_tokens: 200, cache_read_tokens: 150, output_tokens: 30, thinking_tokens: 12 } }) } });
  assert.deepEqual((await agy.turn({ prompt: 'p' })).usage, { model: null, input: 200, cached: 150, output: 42 });
  assert.equal((await agy.turn({ prompt: 'p', model: 'gemini-3-pro' })).usage.model, 'gemini-3-pro');
});

test('agy: 세션 ID가 응답에 없으면 이어 가던 ID를 지킨다', async () => {
  // [L2·EP]
  plan({ agy: { out: JSON.stringify({ status: 'SUCCESS', response: '답' }) } });
  assert.equal((await agy.turn({ prompt: 'p', sessionId: 'C-old' })).sessionId, 'C-old');
});

test('agy: status가 SUCCESS가 아니면 그 상태를 담아 실패한다', async () => {
  // [L2·EP·invalid]
  plan({ agy: { out: agyOut({ status: 'RATE_LIMITED', response: '잠시 뒤 다시' }) } });
  await assert.rejects(agy.turn({ prompt: 'p' }), e => e.message.includes('RATE_LIMITED') && e.message.includes('잠시 뒤 다시'));
});

test('agy: 출력이 JSON이 아니면 종료 코드와 표준 오류를 담아 실패한다', async () => {
  // [L2·EP·invalid]
  plan({ agy: { out: '', err: 'agy: not authenticated', exit: 1 } });
  await assert.rejects(agy.turn({ prompt: 'p' }), e => /exit 1/.test(e.message) && e.message.includes('not authenticated'));
});

test('agy: 빈 답이면 빈 글과 함께 원래 출력을 넘기고(2만 자까지), 답이 있으면 넘기지 않는다', async () => {
  // [L2·BV] [L3·Neg] 근거: README "빈 답 … 어댑터가 원래 출력을 주면 방 폴더에 empty-<차례>-<참가자>.txt로 남긴다"
  const empty = agyOut({ response: '' });
  plan({ agy: { out: empty } });
  const r = await agy.turn({ prompt: 'p' });
  assert.deepEqual([r.text, r.raw], ['', empty]);
  const long = agyOut({ response: ' ', note: 'x'.repeat(30000) });
  plan({ agy: { out: long } });
  assert.equal((await agy.turn({ prompt: 'p' })).raw, long.slice(0, 20000));
  plan({ agy: { out: agyOut() } });
  assert.ok(!('raw' in await agy.turn({ prompt: 'p' })));
});

test('agy 모델 목록: 탭으로 나뉜 줄만 ID와 이름으로 읽는다', async () => {
  // [L1·EP] [Assumption]
  plan({ 'agy models': { out: 'Available models\ngemini-3-pro\tGemini 3 Pro\n claude-x \t Claude X \n\n' } });
  assert.deepEqual(await agy.models(), [{ id: 'gemini-3-pro', name: 'Gemini 3 Pro' }, { id: 'claude-x', name: 'Claude X' }]);
  assert.deepEqual(last().argv, ['models']);
});

// ---------- OpenCode · GLM ----------
const ocOut = (text = '답', more = []) => lines({ type: 'step_start', sessionID: 'ses-1' }, { type: 'text', sessionID: 'ses-1', part: { messageID: 'm1', text } }, ...more);
const MODELS = ['zai-coding-plan/glm-4.6', 'zai-coding-plan/glm-5.9', 'zai-coding-plan/glm-5.10', 'zai-coding-plan/glm-5-air', 'zai-coding-plan/glm-4.5v', 'openai/gpt-9', 'opencode/big-pickle'].join('\n') + '\n';

test('opencode: 토론은 opencode run을 plan 에이전트로 부르고 프롬프트는 stdin으로, 모델은 정하지 않는다', async () => {
  // [L1·EP] [L3·Neg] 근거: README 참가자 표 "opencode run · opencode 기본 모델", 방식 "토론: 파일은 읽기만"
  plan({ opencode: { out: ocOut() } });
  const prompt = '캐시 만료를 어떻게 할까';
  const r = await opencode.turn({ prompt, cwd: WORK, timeoutMs: 5000 });
  const all = calls(), { argv, stdin, cwd } = all.at(-1);
  assert.equal(all.length, 1, '모델 목록을 묻지 않는다');
  assert.equal(argv[0], 'run');
  assert.equal(after(argv, '--agent'), 'plan');
  assert.equal(after(argv, '--format'), 'json');
  assert.equal(stdin, prompt);
  assert.equal(cwd, WORK);
  for (const no of ['build', '--standalone', '-s', '-m', prompt]) assert.ok(!argv.includes(no), `${no} 없음`);
  assert.deepEqual([r.text, r.sessionId, r.usage.model], ['답', 'ses-1', null]);
});

test('opencode·glm: 답하는 동안 한 일과 생각을 받는 대로 알린다. 시키지 않으면 생각을 달라고 하지 않는다', async () => {
  // 0.7. 줄 모양은 2026-12-26에 opencode 2.4.1로 확인
  const more = [{ type: 'reasoning', sessionID: 'ses-1', part: { id: 'r1', text: '파일부터' } }, { type: 'tool_use', sessionID: 'ses-1', part: { callID: 'c1', tool: 'read', state: { status: 'completed', input: { filePath: '/w/a.js' } } } }, { type: 'tool_use', sessionID: 'ses-1', part: { callID: 'c2', tool: 'shell', state: { status: 'error', input: { command: 'pnpm test' } } } }];
  for (const [ai, name] of [[opencode, 'opencode'], [glm, 'glm']]) {
    plan({ opencode: { out: ocOut('답', more) } }); const got = [];
    assert.equal((await ai.turn({ prompt: 'p', model: 'zai-coding-plan/glm-5.4', timeoutMs: 5000, onStep: s => got.push(s) })).text, '답', name); assert.ok(last().argv.includes('--thinking'));
    assert.deepEqual(got.slice(1).map(s => [s.think ?? s.tool, s.input?.file_path ?? s.input?.command, s.failed]), [['파일부터', undefined, undefined], ['Read', '/w/a.js', false], ['Bash', 'pnpm test', true]], name);
  }
  plan({ opencode: { out: ocOut() } }); await opencode.turn({ prompt: 'p', timeoutMs: 5000 }); assert.ok(!last().argv.includes('--thinking'));
});

const OC_ARGS = [
  ['1:1 작업은 build 에이전트', { write: true }, a => assert.equal(after(a, '--agent'), 'build')],
  ['격리하면 --standalone으로 이 프로세스 안에서 돌린다', { sandbox: SANDBOX }, a => assert.ok(a.includes('--standalone')) || assert.equal(after(a, '--agent'), 'plan')],
  ['이어 가기', { sessionId: 'ses-old' }, a => assert.equal(after(a, '-s'), 'ses-old')],
  ['모델 지정', { model: 'anthropic/claude-x' }, a => assert.equal(after(a, '-m'), 'anthropic/claude-x')],
];
for (const [name, opt, check] of OC_ARGS) test(`opencode 인자: ${name}`, async () => {
  // [DT] 근거: README 방식 "OpenCode·GLM은 build 에이전트", Discord "OpenCode(GLM)는 격리할 때 --standalone으로 불러"
  plan({ opencode: { out: ocOut() }, wrap: { out: ocOut() } });
  await opencode.turn({ prompt: '정렬 고쳐줘', timeoutMs: 5000, ...opt });
  const { name: ran, argv, stdin } = last();
  assert.equal(ran, opt.sandbox ? 'wrap' : 'opencode');
  check(opt.sandbox ? argv.slice(argv.indexOf('opencode') + 1) : argv);
  assert.equal(stdin, '정렬 고쳐줘');
});

test('glm: 모델을 안 정하면 실행할 때 가장 높은 GLM 버전을 고르고(5.10 > 5.9), 한 번 고른 뒤에는 다시 묻지 않는다', async () => {
  // [L2·BV] [Seq] 근거: README 참가자 표 "glm · 실행 시 최신 GLM 모델 자동 선택". 이 파일에서 glm 기본 모델을 쓰는 테스트는 이것 하나다
  plan({ 'opencode models': { out: MODELS }, opencode: { out: ocOut() } });
  const r = await glm.turn({ prompt: 'p', timeoutMs: 5000 });
  assert.deepEqual(calls().map(c => c.argv[0]), ['models', 'run']);
  assert.equal(after(last().argv, '-m'), 'zai-coding-plan/glm-5.10');
  assert.equal(r.usage.model, 'glm-5.10', '기록에는 프로바이더를 뗀 이름');
  // [Assumption] 같은 프로세스에서는 고른 것을 기억한다
  plan({ 'opencode models': { out: 'zai-coding-plan/glm-9.9\n' }, opencode: { out: ocOut() } });
  await glm.turn({ prompt: 'p', timeoutMs: 5000 });
  assert.deepEqual(calls().map(c => c.argv[0]), ['run']);
  assert.equal(after(last().argv, '-m'), 'zai-coding-plan/glm-5.10');
});

test('glm: 모델을 정하면 그 모델로 부르고 모델 목록을 묻지 않는다', async () => {
  // [L3·Neg]
  plan({ 'opencode models': { out: MODELS }, opencode: { out: ocOut() } });
  const r = await glm.turn({ prompt: 'p', model: 'zai-coding-plan/glm-4.6', timeoutMs: 5000 });
  assert.deepEqual(calls().map(c => c.argv[0]), ['run']);
  assert.deepEqual([after(last().argv, '-m'), r.usage.model], ['zai-coding-plan/glm-4.6', 'glm-4.6']);
});

test('최신 모델 고르기: 숫자 버전만 견주고, 맞는 모델이 없으면 로그인·플랜을 확인하라며 실패한다', async () => {
  // [L2·BV] [L2·EP·invalid] 모듈을 새로 불러와 기억해 둔 것 없이 본다
  const fresh = await import('../adapters/opencode.mjs?fresh=1');
  plan({ 'opencode models': { out: 'acme/m-2\nacme/m-10\nacme/m-10.0.1\nacme/m-9.99\nacme/m-11-preview\nacme/other-99\n' } });
  assert.equal(await fresh.resolveModel('latest:acme/m-'), 'acme/m-10.0.1');
  plan({ 'opencode models': { out: 'openai/gpt-9\n' } });
  await assert.rejects(fresh.resolveModel('latest:zai-coding-plan/glm-'), /zai-coding-plan\/glm-/);
  // 실패는 기억하지 않는다: 목록에 생기면 다음에는 고른다
  plan({ 'opencode models': { out: 'zai-coding-plan/glm-5.2\n' } });
  assert.equal(await fresh.resolveModel('latest:zai-coding-plan/glm-'), 'zai-coding-plan/glm-5.2');
});

test('최신 모델 고르기: "latest:"가 아니면 그대로 돌려주고 CLI를 부르지 않는다', async () => {
  // [L3·Neg]
  const fresh = await import('../adapters/opencode.mjs?fresh=2');
  plan({});
  assert.equal(await fresh.resolveModel('anthropic/claude-x'), 'anthropic/claude-x');
  assert.equal(await fresh.resolveModel(undefined), undefined);
  assert.deepEqual(calls(), []);
});

test('opencode: 답은 마지막 메시지의 글 조각을 이어 붙인 것이고, 세션 ID는 출력에서 받는다', async () => {
  // [L1·EP] [Assumption] 도중 메시지(도구 쓰기 전 말)는 답이 아니다
  plan({ opencode: { out: lines({ type: 'text', sessionID: 'ses-9', part: { messageID: 'm1', text: '파일을 읽어 보겠습니다' } }, { type: 'tool_use', sessionID: 'ses-9', part: {} }, { type: 'text', sessionID: 'ses-9', part: { messageID: 'm2', text: '결론은 ' } }, { type: 'text', sessionID: 'ses-9', part: { messageID: 'm2', text: 'redis입니다\n' } }) } });
  const r = await opencode.turn({ prompt: 'p', sessionId: 'ses-old' });
  assert.deepEqual([r.text, r.sessionId], ['결론은 redis입니다', 'ses-9']);
});

test('opencode: 토큰은 단계마다 더하고, 입력에는 캐시 읽기·쓰기를, 출력에는 추론 토큰을 더한다', async () => {
  // [L1·EP] 입력 (10+100+5)+(1+0+0)=116, 캐시 100, 출력 (3+2)+(4+0)=9
  plan({ opencode: { out: ocOut('답', [{ type: 'step_finish', part: { tokens: { input: 10, output: 3, reasoning: 2, cache: { read: 100, write: 5 } } } }, { type: 'step_finish', part: { tokens: { input: 1, output: 4 } } }, { type: 'step_finish', part: {} }]) } });
  assert.deepEqual((await opencode.turn({ prompt: 'p', model: 'anthropic/claude-x' })).usage, { model: 'claude-x', input: 116, cached: 100, output: 9 });
});

// [DT] 오류 원인을 어디서 읽는가
const OC_ERRORS = [
  ['표준 오류 로그의 error="…"', { out: lines({ type: 'error', error: { name: 'APIError', data: { message: '출력 쪽 문구' } } }), err: 'ERROR service=session error="quota exceeded for plan" stack=…\n' }, 'quota exceeded for plan'],
  ['로그에 없으면 error 이벤트의 문구', { out: lines({ type: 'error', error: { name: 'APIError', data: { message: 'model not found' } } }) }, 'model not found'],
];
for (const [name, fake, want] of OC_ERRORS) test(`opencode 오류: ${name}`, async () => {
  // [L2·EP·invalid]
  plan({ opencode: fake });
  await assert.rejects(opencode.turn({ prompt: 'p' }), e => e.message.includes(want) && koRe('err.aiError', { name: 'OpenCode' }).test(e.message));
  await assert.rejects(glm.turn({ prompt: 'p', model: 'zai-coding-plan/glm-4.6' }), e => e.message.includes(want) && koRe('err.aiError', { name: 'GLM' }).test(e.message), '오류에 참가자 이름이 붙는다');
});

test('opencode: 아무 출력 없이 죽으면 종료 코드와 원인을 담아 실패한다', async () => {
  // [L2·EP·invalid] 근거: README "응답이 실패하면 10초, 30초 뒤 다시 부른다"
  plan({ opencode: { err: 'Error: not logged in', exit: 1 } });
  await assert.rejects(opencode.turn({ prompt: 'p' }), e => /exit 1/.test(e.message) && e.message.includes('not logged in') && !e.timeout);
});

test('모델 목록: GLM은 Z.ai 코딩 플랜의 모델만, OpenCode는 전부 보여 준다', async () => {
  // [L1·EP] [L3·Neg] [Assumption]
  plan({ 'opencode models': { out: 'Models\n' + MODELS } });
  assert.deepEqual((await glm.models()).map(m => m.id), ['zai-coding-plan/glm-4.6', 'zai-coding-plan/glm-5.9', 'zai-coding-plan/glm-5.10', 'zai-coding-plan/glm-5-air', 'zai-coding-plan/glm-4.5v']);
  assert.deepEqual((await glm.models())[0], { id: 'zai-coding-plan/glm-4.6', name: 'glm-4.6' });
  assert.deepEqual((await opencode.models()).map(m => m.id), MODELS.trim().split('\n'));
});

// ---------- 큰 프롬프트 ----------
// 따로 띄운 프로세스에서 본다 (어댑터가 죽으면 테스트 프로세스까지 죽지 않게)
test('run: 16만 자 프롬프트도 다 읽는 CLI에는 온전히 넘어간다', { timeout: 10000 }, async () => {
  // [L2·BV] 파이프 버퍼(64KB)를 넘는 크기
  plan({ claude: { out: 'ok' } });
  const script = `import { run } from ${JSON.stringify(fileURLToPath(new URL('../adapters/_spawn.mjs', import.meta.url)))}; const r = await run('claude', [], { stdin: '가'.repeat(160000) }); console.log(r.out);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: process.env });
  let out = ''; child.stdout.on('data', c => out += c);
  const code = await new Promise(r => child.on('exit', r));
  assert.deepEqual([code, out.trim()], [0, 'ok']);
  assert.equal(last().stdin.length, 160000);
});

// ---------- 노력 수준 ----------
test('모델 뒤에 붙은 노력 수준은 떼어서 CLI의 인자로 넘기고, 모델 이름에는 섞지 않는다', async () => {
  // 근거: `claude --help`의 --effort, Codex 설정 model_reasoning_effort
  plan({ claude: { out: JSON.stringify({ result: '답', session_id: 's' }) }, codex: { last: '답', out: '' } });
  assert.equal((await claude.turn({ prompt: 'p', model: 'opus@high' })).usage.effort, 'high');
  assert.deepEqual([after(last().argv, '--model'), after(last().argv, '--effort')], ['opus', 'high']);
  await claude.turn({ prompt: 'p', model: '@max' });
  assert.deepEqual([last().argv.includes('--model'), after(last().argv, '--effort')], [false, 'max']);
  await claude.turn({ prompt: 'p', model: 'opus' });
  assert.ok(!last().argv.includes('--effort'));
  for (const sessionId of [null, 'thread-1']) {
    const r = await codex.turn({ prompt: 'p', sessionId, model: 'gpt-6-sol@xhigh' });
    assert.ok(last().argv.includes('model_reasoning_effort="xhigh"'));
    assert.deepEqual([after(last().argv, '-m'), r.usage.model, r.usage.effort], ['gpt-6-sol', 'gpt-6-sol', 'xhigh']);
  }
});

test('Codex: 모델마다 되는 노력 수준만 낮은 것부터 준다', async () => {
  mkdirSync(join(HOME, '.codex'), { recursive: true });
  const f = join(HOME, '.codex', 'models_cache.json'), was = existsSync(f) ? readFileSync(f, 'utf8') : null;
  writeFileSync(f, JSON.stringify({ models: [{ slug: 'a', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }, { effort: 'low' }, { effort: 'persistent' }] }] }));
  try { assert.deepEqual((await codex.models())[0].efforts, ['low', 'high']); } finally { was == null ? rmSync(f) : writeFileSync(f, was); }
});

// 근거: code.claude.com/docs/en/settings-reference의 modelSettings·effortLevel, model-config의 기본 노력 수준
test('Claude: 고르지 않았을 때의 노력 수준은 모델마다 저장한 값, 없으면 모델의 기본이고, 맨 위 effortLevel은 최신 모델에 쓰지 않는다', async () => {
  const dir = mkdtempSync(join(TMP, 'claude-set-')), was = process.env.DUGOUT_CLAUDE_DIR; process.env.DUGOUT_CLAUDE_DIR = dir;
  const set = s => writeFileSync(join(dir, 'settings.json'), JSON.stringify(s)), of = async () => Object.fromEntries((await claude.models()).map(m => [m.id, m.effort]));
  try {
    assert.deepEqual([claude.usual(), (await of()).opus], [{ model: null, effort: null }, 'medium']); // 설정 파일이 없다
    set({ model: 'opus[1m]', effortLevel: 'high', modelSettings: { 'claude-sonnet-5-6': { effortLevel: 'low' } } });
    assert.deepEqual([claude.usual(), await of()], [{ model: 'opus', effort: 'medium' }, { fable: 'medium', opus: 'medium', sonnet: 'low', haiku: 'medium' }]);
    set({ model: 'claude-opus-4-8', effortLevel: 'high' }); assert.deepEqual(claude.usual(), { model: 'claude-opus-4-8', effort: 'high' });
    set({ model: 'claude-opus-4-8' }); assert.equal(claude.usual().effort, null);
  } finally { if (was == null) delete process.env.DUGOUT_CLAUDE_DIR; else process.env.DUGOUT_CLAUDE_DIR = was; }
});

// ---------- 권한 ----------
test('1:1 작업의 권한을 CLI마다 맞는 인자로 넘기고, 읽기만이면 어떤 권한도 넘기지 않는다', async () => {
  // 근거: 2026-12-21 실제 CLI 호출로 확인한 인자. 토론(write 없음)은 perm이 섞여 와도 읽기 전용이다
  plan({ claude: { out: JSON.stringify({ result: '답', session_id: 's' }) }, codex: { last: '답', out: '' }, agy: { out: JSON.stringify({ response: '답' }) }, opencode: { out: ocOut('답') } });
  const args = async (ad, o) => { await ad.turn({ prompt: 'p', ...o }); return last().argv; };
  const c = {}; for (const perm of ['edit', 'auto', 'full']) c[perm] = await args(claude, { write: true, perm });
  assert.deepEqual([after(c.edit, '--permission-mode'), c.edit.includes('--settings'), c.edit.includes('--tools')], ['acceptEdits', true, true]);
  assert.deepEqual([after(c.auto, '--permission-mode'), c.auto.includes('--settings'), c.auto.includes('--tools'), c.auto.includes('--dangerously-skip-permissions')], ['auto', false, false, false]);
  assert.deepEqual([c.full.includes('--dangerously-skip-permissions'), c.full.includes('--permission-mode'), c.full.includes('--tools')], [true, false, false]);
  for (const sessionId of [null, 'T1']) {
    const box = a => sessionId ? a.find(x => x.startsWith('sandbox_mode=')) : `sandbox_mode="${after(a, '-s')}"`;
    const x = {}; for (const perm of ['edit', 'auto', 'full']) x[perm] = await args(codex, { sessionId, write: true, perm });
    assert.deepEqual(Object.values(x).map(box), ['sandbox_mode="workspace-write"', 'sandbox_mode="workspace-write"', 'sandbox_mode="danger-full-access"']);
    assert.deepEqual(Object.values(x).map(a => a.includes('approvals_reviewer="auto_review"')), [false, true, false]);
  }
  assert.equal(after(await args(agy, { write: true, perm: 'auto' }), '--mode'), 'auto');
  const g = await args(agy, { write: true, perm: 'full' }); assert.deepEqual([g.includes('--dangerously-skip-permissions'), g.includes('--mode'), g.at(-2)], [true, false, '-p']);
  assert.equal(after(await args(opencode, { write: true, perm: 'full' }), '--agent'), 'build');
  // 읽기 전용
  const wide = /skip-permissions|acceptEdits|accept-edits|danger-full|workspace-write|auto_review|^auto$|^build$|^Bash$/;
  for (const ad of [claude, codex, agy, opencode, glm]) assert.ok(!(await args(ad, { perm: 'full', model: 'a/b' })).some(a => wide.test(a)), ad.name);
});
