// 돌리지 않아도 될 테스트를 실행하기 전에 막는다 (lib/test-gate.mjs)
// 기대값의 근거: 2026-12-30에 사용자와 정한 것. 전체 실행·글자만 바꾼 뒤·고치는 명령에 붙인 것을 막고, 사용자가 시키면 한 번 돌리고, 세 번째면 끝낸다
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { outcome, seconds, testGate, testOrdered } from '../lib/test-gate.mjs';
import { createRoom, postControl, postToInbox } from '../lib/room.mjs';
import { openClaude } from '../lib/claude-live.mjs';
import { openCodex } from '../lib/codex-live.mjs';
import { openAgy } from '../lib/agy-live.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-tg-'))), R = join(tmp, 'app'); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f, t, mode) => { mkdirSync(dirname(join(R, f)), { recursive: true }); writeFileSync(join(R, f), t, { mode }); }, git = (...a) => assert.equal(spawnSync('git', ['-C', R, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).status, 0, a.join(' '));
put('package.json', JSON.stringify({ scripts: { test: 'node --test test/*.test.mjs', 'test:e2e': 'playwright test', unit: 'tsc && vitest run', dev: 'vite' } }));
put('e2e-run.sh', '#!/bin/bash\nmkdir -p out\nnpx playwright test "$@"\n', 0o755); put('build.sh', '#!/bin/bash\nvite build\n', 0o755); put('run.mjs', "import { spawn } from 'node:child_process'; spawn('npx', ['playwright', 'test']);"); put('src/a.js', '1'); put('README.md', 'a'); put('locales/ko.json', '{}'); put('locales/prompts/a.md', 'a'); put('test/a.test.mjs', '');
git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'a');

let seq = 0;
const gate = (hist = []) => { const over = [], g = testGate({ file: join(tmp, `g${++seq}`), times: join(tmp, 'times'), repo: () => R, history: () => hist }, d => over.push(d)); g.over = over; return g; };
const verdict = c => { const r = gate().check(c, R); return r && (r.key ?? 'ask').replace(/^sys\.test|Ai$/g, ''); };
const each = (l, want) => { for (const c of l) assert.equal(verdict(c), want, c); };
const run = (g, command, out, failed = false) => { const v = g.check(command, R); if (!v) { const id = `s${++seq}`; g.step({ id, tool: 'Bash', input: { command } }); g.step({ id, done: true, failed, out }); } return v?.key ?? null; };
const PASS = 'ℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ duration_ms 65000.5', FAIL = 'ℹ pass 2\nℹ fail 1';

test('전체 실행은 어떻게 불러도 막는다', () => each(['pnpm test', 'npm t', 'npm run test:e2e', 'pnpm -C . test', 'yarn unit', 'npx playwright test', 'pnpm exec playwright test --project=chromium', 'vitest run', 'CI=1 timeout 600 pnpm test 2>&1 | tail -5', 'node --test', 'node --test test/*.test.mjs', 'node --test test/', 'pnpm test test/a.test.mjs', './e2e-run.sh', 'bash e2e-run.sh', 'node run.mjs', 'pytest -q', 'python3 -m pytest', 'go test ./...', 'cargo test', "/bin/zsh -lc 'pnpm test'", 'cd "$(git rev-parse --show-toplevel)" && pnpm test > /tmp/x.log 2>&1; tail /tmp/x.log'], 'Full'));
test('골라 돌리는 것과 테스트가 아닌 것은 두고 본다', () => each(['node --test test/a.test.mjs', 'node --test test/i18n*.test.mjs', 'pnpm test:e2e e2e/a.spec.mjs', './e2e-run.sh e2e/a.spec.mjs', 'npx playwright test -g "로그인"', 'npx playwright test --last-failed', 'vitest run src/a.test.ts -t x', 'pytest tests/test_a.py::test_b', 'go test ./... -run TestA', 'cargo test parse', 'npx playwright install', 'vitest --version', 'pnpm dev', './build.sh', 'git commit -m "pnpm test"', 'echo "pnpm test"', 'grep -rn "vitest" src', 'cat e2e-run.sh', 'pnpm install && pnpm dev'], null));
test('다른 일에 붙인 테스트는 골랐어도 막는다', () => {
  each(["sed -i '' 's/a/b/' src/a.js && node --test test/a.test.mjs", 'python3 fix.py; node --test test/a.test.mjs', "cat > src/a.js <<'E'\n1\nE\nnode --test test/a.test.mjs", 'node --test test/a.test.mjs && git commit -am x', `bash -lc "rm src/a.js; node --test test/a.test.mjs"`], 'Mix');
  each(["cd test && node --test a.test.mjs 2>&1 | grep -E 'fail|pass'", 'git status --short; node --test test/a.test.mjs; echo "끝 $?"', 'for f in a b; do node --test test/$f.test.mjs; done', "sed -n '1,5p' src/a.js; node --test test/a.test.mjs"], null);
});

test('통과한 뒤 글만 바뀌었으면 막는다. 코드가 바뀌었거나 실패했으면 돌린다', () => {
  const g = gate(), T = 'node --test test/a.test.mjs';
  assert.equal(run(g, T, FAIL), null); assert.equal(run(g, T, '알 수 없음'), null); assert.equal(run(g, T, PASS), null); assert.equal(run(g, T), 'sys.testSameAi', '바뀐 것이 없다'); g.reset();
  put('README.md', 'b'); put('new.css', 'x'); assert.equal(run(g, T), 'sys.testSameAi'); assert.equal(run(g, 'node --test test/b.test.mjs', PASS), null, '다른 테스트'); g.reset();
  put('locales/prompts/a.md', 'b'); assert.equal(run(g, T, PASS), null, '프로그램이 읽는 글'); put('src/a.js', '2'); assert.equal(run(g, T, PASS), null);
  git('add', '-A'); git('commit', '-qm', 'b'); assert.equal(run(g, T), 'sys.testSameAi', '커밋만 했다'); put('src/new.js', '1'); assert.equal(run(g, T, PASS), null, '새 파일');
  put('src/a.js', '3'); git('commit', '-qam', 'c'); assert.equal(run(g, T, PASS), null, '고치고 커밋했다'); rmSync(join(R, 'src/new.js')); assert.equal(run(g, T, PASS), null, '지웠다');
});
test('뒤에서 돌린 것은 끝난 뒤 파일에 남은 글로 안다', () => {
  const g = gate(), f = join(tmp, 'bg.output'), T = 'node --test test/a.test.mjs'; writeFileSync(f, ''); run(g, T, `Command running in background with ID: b1. Output is being written to: ${f}. You will be notified`);
  assert.equal(g.check(T, R), null); writeFileSync(f, PASS); assert.equal(g.check(T, R)?.key, 'sys.testSameAi');
});

const user = (ts, text) => ({ kind: 'user', ts, text }), ai = text => ({ kind: 'ai', ts: 1, text });
test('사용자가 시킨 말인지 본다', () => {
  const ok = (h, said, o) => assert.ok(testOrdered(h, said, o), said), no = (h, said, o) => assert.equal(testOrdered(h, said, o), null, said);
  ok([user(5, '좋아. 전체 테스트 돌려')], '전체 테스트 돌려'); ok([user(5, '"전체" 테스트 돌려!')], '전체 테스트 돌려'); ok([user(5, 'run all tests')], 'Run all tests'); ok([ai('전체 테스트를 돌릴까요?'), user(5, 'ㅇㅇ')], 'ㅇㅇ'); ok([user(5, '테스트 돌려')], '테스트 돌려', { whole: false });
  no([user(5, '버그 고쳐')], '전체 테스트 돌려'); no([user(5, '내가 전체 테스트 시키면 어떻게 돼')], '전체 테스트'); no([user(5, '전체 테스트 돌리지 마')], '전체 테스트 돌리지 마'); no([user(4, '전체 테스트 돌려'), user(5, '아니 테스트 하지 마')], '전체 테스트 돌려'); no([user(5, '테스트 돌려')], '테스트 돌려'); no([user(5, '전체 테스트 돌려')], '전체 테스트 돌려', { after: 5 }); no([user(5, '[lycao] 전체 테스트 돌려')], '[lycao] 전체 테스트 돌려'); no([ai('머지할까요?'), user(5, 'ㅇㅇ')], 'ㅇㅇ'); no([user(5, '> 전체 테스트 돌려\n왜')], '전체 테스트 돌려');
});
test('시킨 말은 한 번 쓴다. 켜지지도 못했으면 한 번 더 된다. 다른 일에 붙인 것은 시켰어도 막는다', () => {
  const h = [user(5, '전체 테스트 돌려')], S = "LYCAO_TEST_SAID='전체 테스트 돌려' pnpm test", g = gate(h);
  assert.equal(run(g, `${S} && git commit -am x`), 'sys.testMixAi'); assert.equal(run(g, S, 'command not found'), null); assert.equal(run(g, S, FAIL), null); assert.equal(run(g, S), 'sys.testSaidAi'); h.push(user(9, '전체 테스트 돌려')); assert.equal(run(g, S, PASS), null); h.push(user(12, '전체 테스트 돌려')); assert.equal(run(g, S, PASS), null, '바뀐 것이 없어도 시켰으면 돌린다');
});
test('까닭을 적으면 걸린 시간과 함께 묻고, 거부하면 그 차례에는 다시 묻지 않는다', () => {
  const W = "LYCAO_TEST_WHY='공통 코드를 바꿈' pnpm test", g = gate(); assert.deepEqual(g.check(W, R), { ask: { why: '공통 코드를 바꿈', sec: 65 } }); g.denied(); assert.equal(g.check(W, R).key, 'sys.testNoAi'); g.reset(); assert.ok(g.check(W, R).ask);
});
test('같은 안내를 세 번 무시하면 끝낸다. 다른 안내는 따로 센다', async () => {
  const g = gate(), end = c => g.check(c, R).end; assert.deepEqual([end('pnpm test'), end('rm x; node --test test/a.test.mjs'), end('vitest run'), end('pytest')], [false, false, false, true]);
  await new Promise(setImmediate); assert.deepEqual(g.over, [{ n: 3, cmds: ['pnpm test', 'vitest run', 'pytest'], test: true }]);
});
test('테스트가 낸 글을 읽는다', () => {
  for (const [t, o, s] of [[PASS, 'pass', 65.0005], ['  7 passed (30.2s)', 'pass', 30.2], ['  1 failed\n  6 passed (1.5m)', 'fail', 90], [' Tests  5 passed (5)\n Duration  1.20s', 'pass', 1.2], ['==== 3 passed in 0.12s ====', 'pass', 0.12], ['ok  \tapp/x\t0.2s', 'pass', null], ['Killed', null, null]]) { assert.equal(outcome(t), o, t); assert.equal(seconds(t), s, t); }
});

// 전체 액세스여도 허락 없이 돌지 않는다. 거절하면 까닭을 알린다
const bin = join(tmp, 'ai'), LOG = join(tmp, 'log');
writeFileSync(bin, `#!/usr/bin/env node
require(${JSON.stringify(fileURLToPath(new URL('_live-cli.cjs', import.meta.url)))})(process.argv.slice(2), async ({ prompt, ask }) => { require('fs').appendFileSync(${JSON.stringify(LOG)}, prompt + '\\n'); return prompt.startsWith('돌려 ') ? await ask('Bash', { command: prompt.slice(3) }) ? '했음' : '못 함' : '이어서 함'; }, () => {});
`, { mode: 0o755 });
const claude = join(tmp, 'claude'); writeFileSync(claude, `#!/usr/bin/env node
const out = o => console.log(JSON.stringify(o));
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (e.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id } });
  if (e.type === 'user') { out({ type: 'system', subtype: 'init', session_id: 'S' }); out({ ...e, isReplay: true }); return out({ type: 'control_request', request_id: 'h' + Math.random(), request: { subtype: 'hook_callback', callback_id: 'perm', input: { tool_name: 'Bash', cwd: ${JSON.stringify(R)}, tool_input: { command: e.message.content[0].text.slice(3) } } } }); }
  if (e.type === 'control_response') { const h = e.response.response.hookSpecificOutput; out({ type: 'result', subtype: 'success', result: !h || h.permissionDecision === 'allow' ? '했음' : h.permissionDecisionReason, session_id: 'S' }); } });
`, { mode: 0o755 });
for (const [name, open, b] of [['Claude', openClaude, claude], ['Codex', openCodex, bin], ['Antigravity', openAgy, bin]]) test(`${name}: 전체 액세스여도 막고, 까닭을 적으면 사용자에게 묻는다`, async t => {
  writeFileSync(LOG, ''); const asks = []; let yes = true; const s = open({ bin: b, cwd: R, perm: 'full', guard: gate(), onAsk: q => { asks.push(q.test); s.answer(q.id, yes); } }); t.after(() => s.kill());
  const r = (await s.turn('돌려 pnpm test', 5000)).text; assert.notEqual(r, '했음'); assert.deepEqual(asks, []); if (name !== 'Codex') assert.match(r + readFileSync(LOG, 'utf8'), /LYCAO_TEST_WHY/);
  assert.equal((await s.turn("돌려 LYCAO_TEST_WHY='이유' pnpm test", 5000)).text, '했음'); assert.equal(asks[0].why, '이유'); yes = false; assert.notEqual((await s.turn("돌려 LYCAO_TEST_WHY='이유' pnpm test", 5000)).text, '했음'); assert.equal(asks.length, 2);
  assert.equal((await s.turn('돌려 node --test test/a.test.mjs', 5000)).text, '했음'); await s.close();
});

// 방을 진짜로 돌린다. 말을 안 듣는 AI: 막혀도 계속 전체를 돌리려 한다
test('방: 세 번 무시하면 AI를 끄고 경고와 막은 명령을 남긴다. 까닭을 적은 것은 승인 요청에 보인다', async () => {
  const root = join(tmp, 'root'), room = join(root, 'r'), bins = join(root, 'bin'); mkdirSync(bins, { recursive: true });
  writeFileSync(join(bins, 'claude'), `#!/usr/bin/env node
const send = o => console.log(JSON.stringify(o)); let id = 0; const go = command => send({ type: 'control_request', request_id: 'h' + ++id, request: { subtype: 'hook_callback', callback_id: 'perm', input: { tool_name: 'Bash', cwd: ${JSON.stringify(R)}, tool_input: { command } } } });
if (!process.argv.includes('--input-format')) process.exit(1);
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (e.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id } });
  if (e.type === 'control_response') return setTimeout(go, 100, 'pnpm test');
  send({ type: 'system', subtype: 'init', session_id: 'S' }); send({ ...e, isReplay: true }); go("LYCAO_TEST_WHY='공통 코드' pnpm test"); });
`, { mode: 0o755 });
  const st = createRoom(room, { title: '시험', cwd: R, with: 'claude', mode: 'solo', timeout: 20 }); st.members[0].perm = 'full'; writeFileSync(join(room, 'state.json'), JSON.stringify(st)); postToInbox(room, '고쳐');
  const hist = () => { try { return readFileSync(join(room, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', room], { env: { ...process.env, LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', LYCAO_LIVE_IDLE: '0', PATH: `${bins}:${process.env.PATH}` }, stdio: 'ignore' }), over = new Promise(r => p.on('close', r));
  let ask; for (let i = 0; i < 100 && !(ask = hist().find(e => e.event === 'ask')); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(ask?.why ?? '', /공통 코드[\s\S]*예상 시간/); postControl(room, 'answer', ask.who, null, { ask: ask.ask, allow: false }); await over;
  const end = hist().filter(e => e.event === 'defied'); assert.equal(end.length, 1, JSON.stringify(hist())); assert.match(end[0].text, /필요 없는 테스트/); assert.deepEqual(end[0].cmds, ['pnpm test', 'pnpm test', 'pnpm test']); assert.equal(hist().filter(e => e.event === 'retry').length, 0);
});
