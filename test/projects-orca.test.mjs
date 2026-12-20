// 왼쪽 프로젝트 순서와 Orca의 레포 순서.   node --test
// 가짜 orca 명령이 정해 둔 레포 목록을 돌려준다. 실제 Orca는 부르지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-projects-orca-')));
const HOME = join(tmp, 'home'), ROOT = join(tmp, 'root'), LSOF = join(tmp, 'lsof'), FAKE = join(tmp, 'orca'), STATE = join(tmp, 'orca-state.json'), CALLS = join(tmp, 'orca-calls.log');
mkdirSync(join(HOME, 'dev'), { recursive: true });
writeFileSync(LSOF, '#!/bin/sh\nexit 0\n'); chmodSync(LSOF, 0o755);
// repo list만 답한다. down이면 답하지 못한 것처럼 실패한다
writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(CALLS)}, a.join(' ') + '\\n');
const s = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
if (s.down || a[0] !== 'repo') { console.log(JSON.stringify({ ok: false, error: { message: 'Orca가 꺼져 있습니다' } })); process.exit(1); }
console.log(JSON.stringify({ ok: true, result: { repos: s.repos.map(n => ({ path: '/Users/someone/dev/' + n })) } }));
`);
chmodSync(FAKE, 0o755);
process.env.HOME = HOME; process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_ORCA = FAKE; process.env.DUGOUT_PROJECTS = join(HOME, 'dev'); process.env.DUGOUT_LSOF = LSOF;
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const FILE = join(ROOT, 'project-order.json');
const saved = () => JSON.parse(readFileSync(FILE, 'utf8'));
const orca = repos => writeFileSync(STATE, JSON.stringify(repos ? { repos } : { down: true }));
const calls = () => existsSync(CALLS) ? readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).length : 0;
// lib/projects.mjs는 Orca 목록을 모듈 안에 1분 기억한다. 테스트마다 새 모듈로 읽어 앞 테스트가 기억한 것이 넘어오지 않게 한다
let n = 0;
const load = () => import(`../lib/projects.mjs?case=${++n}`);
test.beforeEach(() => { rmSync(FILE, { force: true }); rmSync(CALLS, { force: true }); });
const T0 = Date.UTC(2026, 11, 20, 3, 0, 0);
const clock = t => { t.mock.timers.enable({ apis: ['Date'], now: T0 }); return ms => t.mock.timers.setTime(T0 + ms); };

test('처음에는 Orca의 레포 순서를 따르고 나머지 프로젝트는 그 뒤에 이름 순으로 붙는다', async () => {
  // [L1·EP] [Prio] README: 처음에는 Orca의 레포 순서를 따르고 새 프로젝트는 맨 끝에 붙는다
  orca(['zeta', 'beta']);
  const { projectOrder } = await load();
  assert.deepEqual(await projectOrder(new Set(['cat', 'alpha', 'beta'])), ['zeta', 'beta', 'alpha', 'cat']);
  assert.deepEqual(saved().order, ['zeta', 'beta', 'alpha', 'cat']);
});
test('Orca에 등록된 레포는 대화가 없어도 왼쪽에 나온다', async () => {
  // [L1·EP] README: 왼쪽에는 … Orca에 등록된 것 …이 나온다
  orca(['zeta', 'beta']);
  const { projectOrder } = await load();
  assert.deepEqual(await projectOrder(new Set()), ['zeta', 'beta']);
});
test('삭제한 프로젝트는 Orca에 등록돼 있어도 나오지 않는다', async () => {
  // [Prio] 삭제 > Orca 등록. README: [프로젝트 삭제]를 누르면 duggle에서만 빠진다
  orca(['zeta', 'beta']);
  const { projectOrder, removeProject } = await load();
  await projectOrder(new Set());
  removeProject('zeta');
  assert.deepEqual(await projectOrder(new Set(['zeta', 'alpha'])), ['beta', 'alpha']);
});
test('순서가 정해진 뒤에는 Orca의 순서가 바뀌어도 자리를 지키고, Orca에 새로 생긴 레포만 끝에 붙는다', async t => {
  // [Seq] README: 사용자가 정한 자리에 고정된다 / 새 프로젝트는 맨 끝에 붙는다
  const at = clock(t);
  orca(['zeta', 'beta']);
  const { projectOrder, moveProject } = await load();
  await projectOrder(new Set(['alpha']));
  moveProject('alpha', 'zeta', ['zeta', 'beta', 'alpha']);
  orca(['gamma', 'beta', 'zeta']); at(61_000); // Orca 목록은 1분 기억하므로 그 뒤에 다시 묻는다
  assert.deepEqual(await projectOrder(new Set(['alpha'])), ['alpha', 'zeta', 'beta', 'gamma']);
});
test('Orca가 대답하지 않는 동안에는 처음 순서를 저장하지 않고, 대답하면 Orca의 순서가 앞에 온다', async t => {
  // [Seq] [L3·Neg] 잠깐 답이 없을 때 본 순서(가나다)가 굳으면 Orca 레포가 전부 뒤로 밀린다
  const at = clock(t);
  orca(null);
  const { projectOrder } = await load();
  assert.deepEqual(await projectOrder(new Set(['cat', 'alpha'])), ['alpha', 'cat'], '그동안에도 대화가 있는 프로젝트는 보인다');
  assert.ok(!existsSync(FILE), '순서 파일을 만들지 않는다');
  orca(['zeta', 'beta']); at(61_000);
  assert.deepEqual(await projectOrder(new Set(['cat', 'alpha'])), ['zeta', 'beta', 'alpha', 'cat']);
  assert.deepEqual(saved().order, ['zeta', 'beta', 'alpha', 'cat']);
});
test('한 번 대답한 Orca가 잠깐 대답하지 않아도 등록된 레포는 계속 나온다', async t => {
  // [ST] [Assumption] 대답함 → 대답 없음: 마지막으로 받은 목록을 쓴다 (왼쪽 메뉴가 깜빡이지 않게)
  const at = clock(t);
  orca(['zeta', 'beta']);
  const { projectOrder } = await load();
  assert.deepEqual(await projectOrder(new Set()), ['zeta', 'beta']);
  orca(null); at(61_000);
  assert.deepEqual(await projectOrder(new Set()), ['zeta', 'beta']);
});
test('Orca 레포 목록은 1분 동안 기억하고 그 뒤에 다시 묻는다', async t => {
  // [L2·BV] [Assumption] 코드 주석의 "1분 동안 기억한다". 정확히 60초까지는 다시 묻지 않고 60초 + 1ms부터 묻는다
  const at = clock(t);
  orca(['zeta']);
  const { projectOrder } = await load();
  await projectOrder(new Set()); await projectOrder(new Set());
  assert.equal(calls(), 1, '연달아 불러도 한 번만 묻는다');
  orca(['zeta', 'newbie']); at(60_000);
  assert.deepEqual(await projectOrder(new Set()), ['zeta']);
  assert.equal(calls(), 1, '60초: 아직 기억한 목록');
  at(60_001);
  assert.deepEqual(await projectOrder(new Set()), ['zeta', 'newbie']);
  assert.equal(calls(), 2, '60초 + 1ms: 다시 묻는다');
});
