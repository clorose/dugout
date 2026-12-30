// lycao가 맡은 테스트를 돌릴지 정하고, 돌리고, 결과를 추린다 (lib/test-run.mjs)
// 기대값의 근거: 2026-12-30에 사용자와 정한 것. 관련된 것만 돌리고, 통과한 뒤 글만 바뀌었으면 건너뛰고, 전체는 시켰을 때 한 번 돌린다. 켜는 것은 설정이다
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, outcome, readyRunner, runTest, testOrdered } from '../lib/test-run.mjs';
import { createRoom, postToInbox } from '../lib/room.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-tg-'))), R = join(tmp, 'app'); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f, t, mode) => { mkdirSync(dirname(join(R, f)), { recursive: true }); writeFileSync(join(R, f), t, { mode }); }, git = (...a) => assert.equal(spawnSync('git', ['-C', R, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).status, 0, a.join(' '));
put('package.json', JSON.stringify({ scripts: { test: 'node --test test/*.test.mjs', 'test:e2e': 'playwright test', unit: 'tsc && vitest run', dev: 'vite' } }));
put('e2e-run.sh', '#!/bin/bash\nmkdir -p out\nnpx playwright test "$@"\n', 0o755); put('build.sh', '#!/bin/bash\nvite build\n', 0o755); put('run.mjs', "import { spawn } from 'node:child_process'; spawn('npx', ['playwright', 'test']);"); put('src/a.js', '1'); put('README.md', 'a'); put('locales/ko.json', '{}'); put('locales/prompts/a.md', 'a'); put('test/a.test.mjs', '');
git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'a');


const verdict = c => { const r = decide(c, R); return r.no?.replace('test.', '') ?? null; };
const each = (l, want) => { for (const c of l) assert.equal(verdict(c), want, c); };
const user = (ts, text) => ({ kind: 'user', ts, text }), ai = text => ({ kind: 'ai', ts: 1, text });

test('전체 실행은 어떻게 불러도 돌리지 않는다', () => each(['pnpm test', 'npm t', 'npm run test:e2e', 'pnpm -C . test', 'yarn unit', 'npx playwright test', 'pnpm exec playwright test --project=chromium', 'vitest run', 'CI=1 timeout 600 pnpm test 2>&1 | tail -5', 'node --test', 'node --test test/*.test.mjs', 'node --test test/', 'pnpm test test/a.test.mjs', './e2e-run.sh', 'bash e2e-run.sh', 'node run.mjs', 'pytest -q', 'python3 -m pytest', 'go test ./...', 'cargo test', "/bin/zsh -lc 'pnpm test'", 'cd "$(git rev-parse --show-toplevel)" && pnpm test > /tmp/x.log 2>&1; tail /tmp/x.log'], 'full'));
test('골라 돌리는 것과 테스트가 아닌 것은 두고 본다', () => each(['node --test test/a.test.mjs', 'node --test test/i18n*.test.mjs', 'pnpm test:e2e e2e/a.spec.mjs', './e2e-run.sh e2e/a.spec.mjs', 'npx playwright test -g "로그인"', 'npx playwright test --last-failed', 'vitest run src/a.test.ts -t x', 'pytest tests/test_a.py::test_b', 'go test ./... -run TestA', 'cargo test parse', 'npx playwright install', 'vitest --version', 'pnpm dev', './build.sh', 'git commit -m "pnpm test"', 'echo "pnpm test"', 'grep -rn "vitest" src', 'cat e2e-run.sh', 'pnpm install && pnpm dev'], null));
test('다른 일에 붙인 테스트는 골랐어도 막는다', () => {
  each(["sed -i '' 's/a/b/' src/a.js && node --test test/a.test.mjs", 'python3 fix.py; node --test test/a.test.mjs', "cat > src/a.js <<'E'\n1\nE\nnode --test test/a.test.mjs", 'node --test test/a.test.mjs && git commit -am x', `bash -lc "rm src/a.js; node --test test/a.test.mjs"`], 'mix');
  each(["cd test && node --test a.test.mjs 2>&1 | grep -E 'fail|pass'", 'git status --short; node --test test/a.test.mjs; echo "끝 $?"', 'for f in a b; do node --test test/$f.test.mjs; done', "sed -n '1,5p' src/a.js; node --test test/a.test.mjs"], null);
});
test('사용자가 시킨 말인지 본다', () => {
  const ok = (h, said, o) => assert.ok(testOrdered(h, said, o), said), no = (h, said, o) => assert.equal(testOrdered(h, said, o), null, said);
  ok([user(5, '좋아. 전체 테스트 돌려')], '전체 테스트 돌려'); ok([user(5, '"전체" 테스트 돌려!')], '전체 테스트 돌려'); ok([user(5, 'run all tests')], 'Run all tests'); ok([ai('전체 테스트를 돌릴까요?'), user(5, 'ㅇㅇ')], 'ㅇㅇ'); ok([user(5, '테스트 돌려')], '테스트 돌려', { whole: false });
  ok([user(5, '이제 배포해')], '이제 배포해'); no([user(5, '버그 고쳐')], '전체 테스트 돌려'); no([user(5, '내가 전체 테스트 시키면 어떻게 돼')], '전체 테스트'); no([user(5, '전체 테스트 돌리지 마')], '전체 테스트 돌리지 마'); no([user(4, '전체 테스트 돌려'), user(5, '아니 테스트 하지 마')], '전체 테스트 돌려'); no([user(5, '테스트 돌려')], '테스트 돌려'); no([user(5, '전체 테스트 돌려')], '전체 테스트 돌려', { after: 5 }); no([user(5, '[lycao] 전체 테스트 돌려')], '[lycao] 전체 테스트 돌려'); no([ai('머지할까요?'), user(5, 'ㅇㅇ')], 'ㅇㅇ'); no([user(5, '> 전체 테스트 돌려\n왜')], '전체 테스트 돌려');
});

test('테스트가 낸 글을 읽는다', () => { for (const [t, o] of [['ℹ pass 3\nℹ fail 0', 'pass'], ['ℹ pass 2\nℹ fail 1', 'fail'], ['  7 passed (30.2s)', 'pass'], ['  1 failed\n  6 passed (1.5m)', 'fail'], ['==== 3 passed in 0.12s ====', 'pass'], ['ok  \tapp/x\t0.2s', 'pass'], ['Killed', null]]) assert.equal(outcome(t), o, t); });

// 진짜로 돌린다. ran = 테스트가 돌 때마다 한 줄씩 적는 파일
const RAN = join(tmp, 'ran'), times = () => existsSync(RAN) ? readFileSync(RAN, 'utf8').length : 0, T = 'node --test test/a.test.mjs';
const room = join(tmp, 'room'); mkdirSync(join(room, 'visuals'), { recursive: true });
const say = (...l) => writeFileSync(join(room, 'history.jsonl'), l.map(e => JSON.stringify(e)).join('\n') + '\n');
const go = async (command, o = {}) => { const was = times(), env = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT; let out = ''; const code = await runTest(room, command, { cwd: R, out: s => { out += s; }, ...o }); if (env) process.env.NODE_TEST_CONTEXT = env; return { code, ran: times() - was, out }; };
const file = bad => put('test/a.test.mjs', `import t from 'node:test'; import a from 'node:assert'; import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(RAN)}, '.'); t('이름표', () => a.ok(${!bad}, '까닭표'));`);
test('통과한 뒤 글만 바뀌었으면 건너뛴다. 코드가 바뀌었거나 실패했으면 돌린다', async () => {
  file(true); let r = await go(T); assert.notEqual(r.code, 0); assert.equal(r.ran, 1); assert.match(r.out, /까닭표/, '실패한 까닭을 보여 준다'); assert.equal((await go(T)).ran, 1, '실패한 것은 또 돌린다');
  file(false); r = await go(T); assert.deepEqual([r.code, r.ran], [0, 1]); assert.doesNotMatch(r.out, /이름표/, '통과하면 개수만'); assert.deepEqual([(await go(T)).ran, (await go(T)).code], [0, 3]);
  put('README.md', 'b'); put('new.css', 'x'); assert.equal((await go(T)).ran, 0); git('add', '-A'); git('commit', '-qm', 'b'); assert.equal((await go(T)).ran, 0, '커밋만 했다');
  put('locales/prompts/a.md', 'b'); assert.equal((await go(T)).ran, 1, '프로그램이 읽는 글'); put('src/a.js', '2'); assert.equal((await go(T)).ran, 1); put('src/new.js', '1'); assert.equal((await go(T)).ran, 1, '새 파일'); rmSync(join(R, 'src/new.js')); assert.equal((await go(T)).ran, 0, '통과했던 내용으로 되돌아왔다'); rmSync(join(R, 'build.sh')); assert.equal((await go(T)).ran, 1, '지웠다');
});
test('전체는 시킨 말로 한 번 돈다. 켜지지도 못했으면 그 말을 다시 쓴다', async () => {
  const A = 'node --test', said = '전체 테스트 돌려'; say(user(5, said)); assert.equal((await go(A)).ran, 0); assert.equal((await go(A, { said: '다 돌려' })).ran, 0);
  await go('node --test --no-such-option', { said }); assert.equal((await go(A, { said })).ran, 1); assert.equal((await go(A, { said })).ran, 0); say(user(5, said), user(9, '배포해')); assert.equal((await go(A, { said: '배포해' })).ran, 1, '바뀐 것이 없어도 시켰으면 돌린다');
});
test('방에 둔 파일로 부르면 돌고, 종료 코드를 그대로 준다', () => {
  put('src/a.js', '9'); const was = times(), run = (...a) => spawnSync(readyRunner(room), a, { cwd: R, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  assert.equal(run(T).status, 0); assert.equal(run('node', '--test').status, 3); assert.equal(times() - was, 1); assert.equal(run().status, 2);
});

// 방을 진짜로 돌려 AI가 받은 글을 본다
test('설정을 켠 채팅에만 맡기는 법을 한 번 알리고, 끄면 그만하라고 한 번 알린다', async () => {
  const root = join(tmp, 'root'), dir = join(root, 'r'), bins = join(root, 'bin'), log = join(root, 'log'); mkdirSync(bins, { recursive: true });
  writeFileSync(join(bins, 'claude'), `#!/usr/bin/env node
require(${JSON.stringify(fileURLToPath(new URL('_live-cli.cjs', import.meta.url)))})(process.argv.slice(2), async ({ prompt }) => { require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(prompt) + '\\n'); return '네'; }) || process.exit(1);
`, { mode: 0o755 });
  createRoom(dir, { title: '시험', cwd: R, with: 'claude', mode: 'solo', timeout: 20 }); const set = test => writeFileSync(join(root, 'tags.json'), JSON.stringify({ times: { test } }));
  const talk = text => new Promise(done => { postToInbox(dir, text); spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env: { ...process.env, LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LIVE_IDLE: '0', PATH: `${bins}:${process.env.PATH}` }, stdio: 'ignore' }).on('close', () => done(readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).at(-1))); });
  const told = async text => (await talk(text)).includes('lycao-test'), got = []; got.push(await told('하나')); set(1); got.push(await told('둘'), await told('셋')); set(0); got.push(await told('넷'), await told('다섯'));
  assert.deepEqual(got, [false, true, false, true, false]);
});
