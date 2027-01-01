// 고른 파일만 복사해 놓고 토론하고, 의장이 고른 것만 원래 폴더로 가져온다 (가짜 CLI).   node --test
// 기대값의 근거: README "토론 종류와 역할"(쓸 파일·가져오기·버리기), ARCHITECTURE "lib/workspace.mjs". 문서에 없는 것은 [Assumption]
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe, promptRe, promptPart } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-ws-'))), bin = join(tmp, 'bin'), LOG = join(tmp, 'log'), ROOT = join(tmp, 'rooms');
// 실제 홈·데이터 폴더와 사용자의 git 설정(diff 도구 등)을 쓰지 않는다. LYCAO_ROOT가 DUGOUT_ROOT보다 먼저라서 둘 다 넣는다
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
delete process.env.AI_DEBATE_ROOT;
for (const d of [bin, ROOT, process.env.HOME]) mkdirSync(d, { recursive: true });
const { makeDraft, reviseDraft, draftText, openRoom, roomCommand } = await import('../lib/engine.mjs');
const { checkFiles, skippedText, openWorkspace, openOf, wsChanges, wsPicked, wsDiff, takeFiles, dropFiles } = await import('../lib/workspace.mjs');
const { loadState, loadHistory } = await import('../lib/room.mjs');
const { roomInfo } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 토론자는 실행된 폴더에서 pay.js를 고치고 파일 둘을 새로 만든다. 의장은 pay.js와 새 파일 하나, 없는 파일 하나를 고른다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), p = fs.readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop(), args = process.argv.slice(2).join(' ');
const chair = (p.includes('${ko('dbt.chairAsk').split('{')[0]}') || p.includes('${ko('dbt.chairLast')}'));
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, chair, p, args, cwd: process.cwd() }) + '\\n');
if (!chair && !p.includes(${JSON.stringify(promptPart('debate-roles'))}) && name === 'claude') { fs.writeFileSync('pay.js', 'new\\n'); fs.mkdirSync('src', { recursive: true }); fs.writeFileSync('src/added.js', 'a\\n'); fs.writeFileSync('scratch.txt', 'x\\n'); }
const reply = p.includes(${JSON.stringify(promptPart('debate-roles'))}) ? JSON.stringify({ roles: [{ name: '방어', duty: '지킨다' }, { name: '공격', duty: '찾는다' }], files: ['pay.js', '.env'] }) : chair ? '\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ end: true, conclusion: '결론', take: ['pay.js', './src/added.js', 'nope.js'] }) + '\\n\\u0060\\u0060\\u0060' : '발언';
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's' + process.pid, usage: {} }));
else for (const o of [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
`;
for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
const debate = (...args) => new Promise((res, rej) => spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG }, stdio: 'ignore' }).on('exit', c => c ? rej(new Error(`exit ${c}`)) : res()));
const calls = () => readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const seats = [{ cli: 'claude' }, { cli: 'codex' }];
let n = 0;
function project() {
  const cwd = join(tmp, `project${++n}`); mkdirSync(join(cwd, 'lib'), { recursive: true });
  for (const [f, t] of [['pay.js', 'old\n'], ['lib/a.js', 'a\n'], ['other.js', 'o\n'], ['.env', 'K=1\n']]) writeFileSync(join(cwd, f), t);
  return cwd;
}
const cli = (...args) => new Promise(res => { let out = ''; const c = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG } }); c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => res({ code, out })); });
const read = (cwd, f) => readFileSync(join(cwd, f), 'utf8');
const put = (cwd, f, text) => { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), text); };
async function run(cwd, opts = {}) { rmSync(LOG, { force: true }); const r = openRoom({ key: 'k', cwd, seats, title: '결제', files: ['pay.js', 'lib/a.js'], ...opts }); await debate('--room', r.dir, '고쳐 보자'); return r; }
// 폴더 안 모든 파일의 이름과 내용 (원래 폴더가 한 글자도 안 바뀌었는지 볼 때 쓴다)
const tree = dir => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => [relative(dir, join(e.parentPath, e.name)), readFileSync(join(e.parentPath, e.name), 'utf8')]).sort());
const roomCount = () => readdirSync(ROOT).filter(f => existsSync(join(ROOT, f, 'state.json'))).length;
// AI 없이 복사 폴더만 연 방: 토론자 둘과 의장이 세션을 하나씩 갖고 있다
function copied(files = ['pay.js', 'lib/a.js']) {
  const cwd = project(), dir = join(ROOT, `unit-${n}`); mkdirSync(dir, { recursive: true });
  const state = { cwd, members: [{ id: 'claude', sessionId: 'sess-claude' }, { id: 'codex', sessionId: 'thread-codex' }], chair: { id: 'chair', sessionId: 'sess-chair', seen: 4 } };
  return { cwd, dir, state, ws: openWorkspace(dir, state, cwd, files) };
}

// ---------- 고른 파일 확인 (checkFiles) ----------

// [L1·EP] 사용법: --files a,b 이 파일만 복사한다. 폴더도 된다
test('고른 파일 확인: 폴더는 안의 파일로 풀고, 같은 파일은 한 번만, 절대 경로와 ./도 받는다', () => {
  const cwd = project();
  assert.deepEqual(checkFiles(cwd, ['lib', './pay.js', 'pay.js', join(cwd, 'other.js')]), { files: ['lib/a.js', 'pay.js', 'other.js'], skipped: [] });
});

// [L2·EP] 빼는 이유마다 한 줄. 이유 문구는 [Assumption] (README에는 "비밀 파일은 복사하지 않는다"만 있다)
for (const [name, pick, file, why] of [
  ['작업 폴더 위로 올라가는 경로', '../x', '../x', ko('ws.whyOutside')],
  ['작업 폴더 밖의 절대 경로', '/etc/hosts', '/etc/hosts', ko('ws.whyOutside')],
  ['폴더 안을 거쳐 밖으로 나가는 경로', 'lib/../../x', 'lib/../../x', ko('ws.whyOutside')],
  [ko('ws.whyMissing'), 'none.js', 'none.js', ko('ws.whyMissing')],
  ['비밀값 파일 .env', '.env', '.env', ko('ws.whySecret')],
  [ko('ws.whyLinkOutside'), 'link', 'link', ko('ws.whyLinkOutside')],
])
  test(`고른 파일 확인: ${name}는 담지 않고 이유를 알린다`, () => {
    const cwd = project(); symlinkSync('/etc/hosts', join(cwd, 'link'));
    assert.deepEqual(checkFiles(cwd, [pick]), { files: [], skipped: [{ file, why }] });
  });

// [Pair] 담을 것과 뺄 것이 섞여 있어도 고른 순서대로 가른다
test('고른 파일 확인: 폴더는 풀고, 밖·없는 것·비밀값·밖을 가리키는 링크는 뺀다', () => {
  const cwd = project(); symlinkSync('/etc/hosts', join(cwd, 'link'));
  const r = checkFiles(cwd, ['lib', './pay.js', 'pay.js', join(cwd, 'other.js'), '../x', '/etc/hosts', 'none.js', '.env', 'link']);
  assert.deepEqual(r.files, ['lib/a.js', 'pay.js', 'other.js']);
  assert.deepEqual(r.skipped.map(x => x.file), ['../x', '/etc/hosts', 'none.js', '.env', 'link']);
});

// [L2·EP] 쓸 수 없는 파일을 고르면 토론을 시작하지 않는다 (방을 만들지 않는다)
test('없는 파일을 고르면 방을 만들지 않고 이유를 알린다', () => {
  const cwd = project(), before = roomCount();
  assert.throws(() => openRoom({ key: 'k', cwd, seats, title: 't', files: ['none.js'] }), koRe('ws.whyMissing'));
  assert.equal(roomCount(), before);
});

// [L3·Neg] README: .env 같은 비밀 파일은 고르더라도 복사하지 않는다. .env 말고 어떤 이름까지 비밀로 보는지는 [Assumption]
for (const f of ['.env', 'config/.env.production', 'deploy/id_rsa', 'certs/server.pem', 'aws-credentials.json', '.npmrc'])
  test(`비밀값이 있을 파일 ${f}는 고르더라도 담지 않는다`, () => {
    const cwd = project(); put(cwd, f, 'SECRET=1\n');
    assert.deepEqual(checkFiles(cwd, [f]), { files: [], skipped: [{ file: f, why: ko('ws.whySecret') }] });
  });
// [L3·Neg] [Assumption] 이름만 비슷하고 비밀값이 없는 파일(예시 설정, 공개 키)까지 빼지는 않는다
for (const f of ['.env.example', 'deploy/id_rsa.pub', 'environment.js'])
  test(`비밀값 파일이 아닌 ${f}는 담는다`, () => {
    const cwd = project(); put(cwd, f, 'EXAMPLE=1\n');
    assert.deepEqual(checkFiles(cwd, [f]), { files: [f], skipped: [] });
  });

// [L3·Neg] README: 비밀 파일은 복사하지 않는다. 폴더째 골라서 딸려 들어와도 복사 폴더에 생기면 안 된다 (참가자 모두가 읽는 폴더다)
test('작업 폴더를 통째로 골라도 비밀값 파일은 복사 폴더에 들어가지 않는다', () => {
  const cwd = project(), dir = join(ROOT, `unit-${n}`); mkdirSync(dir, { recursive: true });
  const { files, skipped } = checkFiles(cwd, ['.']);
  assert.deepEqual([...files].sort(), ['lib/a.js', 'other.js', 'pay.js']);
  assert.deepEqual(skipped, [{ file: '.env', why: ko('ws.whySecret') }]);
  const ws = openWorkspace(dir, { cwd, members: [] }, cwd, files);
  assert.ok(!existsSync(join(ws.path, '.env')) && !existsSync(join(ws.base, '.env')));
  assert.equal(read(ws.path, 'pay.js'), 'old\n');
});

// [L3·Neg] 밖을 가리키는 것이 파일이 아니라 폴더 링크여도, 그 안의 파일을 작업 폴더 파일인 것처럼 담으면 안 된다
test('작업 폴더 밖을 가리키는 폴더 링크를 골라도 그 안의 파일은 하나도 담지 않는다', () => {
  const cwd = project(), outside = join(tmp, `outside-${n}`);
  put(outside, 'private.txt', '밖에 있는 파일\n'); symlinkSync(outside, join(cwd, 'shared'));
  assert.deepEqual(checkFiles(cwd, ['shared']).files, []);
  assert.deepEqual(checkFiles(cwd, ['.']).files.filter(f => f.startsWith('shared')), []);
});

// [L2·EP] 고른 것이 없으면 담을 것도 뺄 것도 없다 (README: 쓸 파일을 비우면 작업 폴더를 읽기만 하며 토론한다)
for (const [name, list] of [['빈 목록', []], ['빈 문자열과 공백', ['', '  ']], ['목록이 없음', null]])
  test(`고른 파일 확인: ${name}이면 담을 것도 뺄 것도 없다`, () => assert.deepEqual(checkFiles(project(), list), { files: [], skipped: [] }));

// [L2·BV] [Assumption] 한 번에 200개까지 (lib/workspace.mjs). 200개는 다 담고, 201개째부터 뺀다
for (const [count, kept, dropped] of [[200, 200, 0], [201, 200, 1]])
  test(`고른 파일 확인: 파일 ${count}개를 고르면 ${kept}개를 담고 ${dropped}개를 뺀다`, () => {
    const cwd = project();
    for (let i = 0; i < count; i++) put(cwd, `many/f${String(i).padStart(3, '0')}.txt`, 'x');
    const r = checkFiles(cwd, ['many']);
    assert.equal(r.files.length, kept);
    assert.equal(r.skipped.length, dropped);
    for (const x of r.skipped) assert.match(x.why, koRe('ws.whyLimit', { n: 200 }));
  });

// [L2·BV] [Assumption] 한 번에 20MB까지 (lib/workspace.mjs). 꼭 20MB는 담고, 1바이트 넘으면 뺀다. 합쳐서 넘으면 넘긴 파일만 뺀다
const MB20 = 20 * 1024 * 1024;
for (const [name, size, pick, files, skipped] of [
  ['꼭 20MB인 파일은 담는다', MB20, ['big.bin'], ['big.bin'], []],
  ['20MB에서 1바이트 넘는 파일은 뺀다', MB20 + 1, ['big.bin'], [], ['big.bin']],
  ['20MB 파일 뒤에 고른 4바이트 파일은 합계가 넘어서 뺀다', MB20, ['big.bin', 'pay.js'], ['big.bin'], ['pay.js']],
])
  test(`고른 파일 확인: ${name}`, () => {
    const cwd = project(); writeFileSync(join(cwd, 'big.bin'), ''); truncateSync(join(cwd, 'big.bin'), size);
    const r = checkFiles(cwd, pick);
    assert.deepEqual(r.files, files);
    assert.deepEqual(r.skipped.map(x => x.file), skipped);
    for (const x of r.skipped) assert.match(x.why, koRe('ws.whyLimit'));
  });

// [L2·BV] 뺀 파일 안내: 없으면 빈 글, 5개까지는 다 적고 6개부터는 "외 N개". 문구는 [Assumption]
test('뺀 파일 안내: 없으면 빈 글, 5개까지는 모두 적고, 6개면 다섯 개와 "외 1개"', () => {
  const list = k => Array.from({ length: k }, (_, i) => ({ file: `f${i + 1}.js`, why: '없는 파일' }));
  assert.equal(skippedText([]), ''); assert.equal(skippedText(null), '');
  assert.equal(skippedText(list(1)), ko('ws.skipped', { list: 'f1.js (없는 파일)' }));
  assert.equal(skippedText(list(5)), ko('ws.skipped', { list: `${[1, 2, 3, 4, 5].map(i => `f${i}.js (없는 파일)`).join(', ')}` }));
  assert.equal(skippedText(list(6)), ko('ws.skipped', { list: `${[1, 2, 3, 4, 5].map(i => `f${i}.js (없는 파일)`).join(', ')} ${ko('common.andMore', { n: 1 })}` }));
});

// ---------- 복사 폴더 열기 (openWorkspace · openOf) ----------

// [L1·EP] README: 시작하면 그 파일만 새 폴더(<방>/files)에 복사하고, 참가자 모두가 거기서 읽고 고치며 토론한다
test('복사: 고른 파일만 <방>/files에 복사하고 방은 그 폴더에서 시작한다. 고르지 않은 파일은 없다', () => {
  const { cwd, dir, state, ws } = copied();
  assert.equal(ws.path, join(dir, 'files'));
  assert.deepEqual(tree(ws.path), { 'lib/a.js': 'a\n', 'pay.js': 'old\n' });
  assert.deepEqual(tree(ws.base), tree(ws.path), '처음 모습을 비교용으로 따로 남긴다');
  assert.equal(state.cwd, ws.path);
  const saved = loadState(dir);
  assert.deepEqual([saved.cwd, saved.workspace.src, saved.workspace.files, saved.workspace.pick], [ws.path, cwd, ['pay.js', 'lib/a.js'], null]);
  assert.equal(openOf(saved).path, ws.path);
});

// [Inv] README: 원래 폴더는 그대로다
test('복사해도 원래 폴더는 한 글자도 안 바뀐다', () => {
  const cwd = project(), before = tree(cwd), dir = join(ROOT, `unit-${n}`); mkdirSync(dir, { recursive: true });
  openWorkspace(dir, { cwd, members: [] }, cwd, ['pay.js', 'lib/a.js']);
  assert.deepEqual(tree(cwd), before);
});

// [L2·EP] 열린 복사 폴더가 있는 방만 "복사해 놓고 하는 토론"이다. 없거나 이미 닫았으면(가져옴·버림) 아니다
for (const [name, st] of [['방 상태가 없음', null], ['복사한 적 없는 방', { cwd: '/x' }], ['가져와서 닫은 방', { workspace: { done: 'taken' } }], ['버려서 닫은 방', { workspace: { done: 'discarded' } }]])
  test(`openOf: ${name}은 열린 복사 폴더가 없다`, () => assert.equal(openOf(st), null));

// ---------- 바뀐 파일 · 가져갈 파일 · 바뀐 내용 ----------

// [L1·EP] README: 끝나면 바뀐 파일 중 가져갈 것을 고른다 → 고친 것 M, 새로 만든 것 A, 지운 것 D
test('바뀐 파일: 고친 것은 M, 새로 만든 것은 A, 지운 것은 D로 이름순으로 알린다', () => {
  const { ws } = copied();
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'src/added.js', 'a\n'); rmSync(join(ws.path, 'lib/a.js'));
  assert.deepEqual(wsChanges(ws), [{ file: 'lib/a.js', status: 'D' }, { file: 'pay.js', status: 'M' }, { file: 'src/added.js', status: 'A' }]);
});

// [L2·EP] 아무도 안 고쳤으면 바뀐 파일이 없다. 복사 폴더를 이미 치운 방도 같다
test('바뀐 파일: 고친 것이 없거나 복사 폴더가 없으면 빈 목록이다', () => {
  const { dir, state, ws } = copied();
  assert.deepEqual(wsChanges(ws), []);
  dropFiles(dir, state);
  assert.deepEqual(wsChanges(ws), []);
});

// [L3·Neg] 복사 폴더 안의 링크는 폴더 밖을 가리킬 수 있다. 바뀐 파일로 잡히면 가져올 때 원래 폴더에 밖의 내용이 들어온다
test('바뀐 파일: AI가 복사 폴더에 만든 링크는 바뀐 파일로 치지 않고, 가져와도 원래 폴더에 생기지 않는다', () => {
  const { cwd, dir, state, ws } = copied();
  symlinkSync('/etc/hosts', join(ws.path, 'hosts-link')); put(ws.path, 'pay.js', 'new\n');
  assert.deepEqual(wsChanges(ws), [{ file: 'pay.js', status: 'M' }]);
  takeFiles(dir, state);
  assert.ok(!existsSync(join(cwd, 'hosts-link')));
  assert.equal(read(cwd, 'pay.js'), 'new\n');
});

// [DT] README: 가져갈 파일은 의장이 고른다. lib/workspace.mjs: 아직 안 골랐으면(도중에 멈춤 등) 바뀐 것 전부
for (const [name, pick, want] of [
  ['아직 안 골랐으면 바뀐 것 전부', null, ['pay.js', 'src/added.js']],
  ['의장이 가져갈 것이 없다고 했으면 없음', [], []],
  ['의장이 고른 것 중 실제로 바뀐 것만 (안 바뀐 파일과 없는 이름은 뺀다)', ['src/added.js', 'lib/a.js', 'nope.js'], ['src/added.js']],
])
  test(`가져갈 파일: ${name}`, () => {
    const { ws } = copied();
    put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'src/added.js', 'a\n');
    assert.deepEqual(wsPicked({ ...ws, pick }).map(c => c.file), want);
  });

// [L1·EP] README: 가져갈 파일을 바뀐 내용과 함께 보여 준다. 머리 표시(***, +++, ---)는 [Assumption]
test('바뀐 내용: 고친 줄, 새 파일의 내용, 지운 파일의 내용을 파일마다 보여 준다', () => {
  const { ws } = copied();
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'src/added.js', 'added\n'); rmSync(join(ws.path, 'lib/a.js'));
  const [del, mod, add] = wsDiff(ws, wsChanges(ws)).split('\n\n');
  assert.ok(mod.startsWith('*** pay.js\n')); assert.match(mod, /-old\n\+new$/);
  assert.ok(add.startsWith('+++ src/added.js\n')); assert.match(add, /\n\+added$/);
  assert.ok(del.startsWith('--- lib/a.js\n')); assert.match(del, /\n-a$/);
  assert.equal(wsDiff(ws, []), '');
});

// [L2·BV] 길이가 한도와 같으면 그대로, 한 자라도 넘으면 앞부분만 주고 몇 자를 잘랐는지 알린다. 기본 한도 4만 자
test('바뀐 내용: 한도와 길이가 같으면 그대로, 한 자 넘으면 자르고 알린다', () => {
  const { ws } = copied();
  put(ws.path, 'pay.js', Array.from({ length: 900 }, (_, i) => `${i} ${'가격표 '.repeat(12)}\n`).join(''));
  const list = wsChanges(ws), full = wsDiff(ws, list, Infinity);
  assert.ok(full.length > 40_000, '한도보다 긴 내용으로 시험한다');
  assert.equal(wsDiff(ws, list, full.length), full);
  assert.equal(wsDiff(ws, list, full.length - 1), ko('ws.diffCut', { head: full.slice(0, -1), n: 1 }));
  assert.equal(wsDiff(ws, list), ko('ws.diffCut', { head: full.slice(0, 40_000), n: full.length - 40_000 }));
});

// ---------- 가져오기 (takeFiles) ----------

// [L1·EP] README: [가져오기]를 눌러야 원래 폴더로 옮기고 폴더를 치운다
test('가져오기: 고친 파일은 덮어쓰고, 새 파일은 만들고, 지운 파일은 원래 폴더에서도 지운다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'src/added.js', 'a\n'); rmSync(join(ws.path, 'lib/a.js'));
  assert.deepEqual(takeFiles(dir, state), [{ file: 'lib/a.js', status: 'D' }, { file: 'pay.js', status: 'M' }, { file: 'src/added.js', status: 'A' }]);
  assert.deepEqual(tree(cwd), { '.env': 'K=1\n', 'other.js': 'o\n', 'pay.js': 'new\n', 'src/added.js': 'a\n' });
});

// [L1·EP] ARCHITECTURE: 끝나면 state.cwd가 원래 폴더로 돌아간다. 실행 폴더가 바뀌므로 참가자와 의장은 새 세션으로 시작한다
test('가져온 뒤: 복사 폴더를 치우고, 방은 원래 폴더로 돌아가며, 참가자와 의장의 세션을 새로 시작하게 한다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n');
  takeFiles(dir, state);
  assert.ok(!existsSync(ws.path) && !existsSync(ws.base));
  const saved = loadState(dir);
  assert.equal(saved.cwd, cwd);
  assert.equal(saved.workspace.done, 'taken');
  assert.equal(openOf(saved), null, '이제 원래 폴더를 읽기만 하는 토론이다');
  assert.deepEqual(saved.members.map(m => m.sessionId), [null, null]);
  assert.equal(saved.chair.sessionId, null);
  assert.ok(!('seen' in saved.chair), '의장도 대화를 처음부터 다시 받는다');
});

// [Prio] README: 의장이 고른 것만 가져온다. 두고 가는 파일은 원래 폴더에서 바뀌었어도 상관없다 [Assumption]
test('가져오기: 의장이 고르지 않은 파일은 옮기지 않고, 그 파일이 원래 폴더에서 바뀌었어도 고른 것은 가져온다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'lib/a.js', 'AI가 고친 a\n'); put(ws.path, 'scratch.txt', '두고 갈 파일\n');
  state.workspace.pick = ['pay.js'];
  put(cwd, 'lib/a.js', '사용자가 그사이 고친 a\n');
  assert.deepEqual(takeFiles(dir, state), [{ file: 'pay.js', status: 'M' }]);
  assert.deepEqual(tree(cwd), { '.env': 'K=1\n', 'lib/a.js': '사용자가 그사이 고친 a\n', 'other.js': 'o\n', 'pay.js': 'new\n' });
});

// [L2·EP] README: 토론하는 동안 원래 폴더에서 같은 파일이 바뀌었으면 하나도 옮기지 않고 알린다. 지워진 것도 바뀐 것이다
test('가져오기: 토론하는 동안 원래 폴더에서 그 파일이 지워졌으면 하나도 옮기지 않는다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'lib/a.js', 'AI가 고친 a\n');
  rmSync(join(cwd, 'pay.js'));
  const before = tree(cwd);
  assert.throws(() => takeFiles(dir, state), koRe('err.srcEdited', { files: 'pay.js' }));
  assert.deepEqual(tree(cwd), before);
  assert.ok(openOf(loadState(dir)) && existsSync(ws.path), '복사 폴더는 남아 있어서 다시 할 수 있다');
});

// [L3·Neg] [Assumption] 토론에 쓰지 않은(복사하지 않은) 원래 파일을 AI가 같은 이름으로 새로 만들었다고 덮어쓰면 안 된다
test('가져오기: 복사하지 않은 원래 파일과 이름이 같은 새 파일은 원래 파일을 덮어쓰지 않는다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'other.js', 'AI가 새로 쓴 other\n');
  assert.deepEqual(wsChanges(ws), [{ file: 'other.js', status: 'A' }]);
  assert.throws(() => takeFiles(dir, state), /other\.js/);
  assert.equal(read(cwd, 'other.js'), 'o\n');
});

// [L2·EP] 원래 폴더가 통째로 없어졌으면 옮길 곳이 없다. 새로 만들어서 쓰지 않는다
test('가져오기: 원래 폴더가 없어졌으면 가져오지 않고, 폴더를 새로 만들지도 않는다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n');
  rmSync(cwd, { recursive: true });
  assert.throws(() => takeFiles(dir, state), koRe('err.srcMissing'));
  assert.ok(!existsSync(cwd));
  assert.equal(read(ws.path, 'pay.js'), 'new\n', 'AI가 고친 것은 복사 폴더에 남아 있다');
});

// [Seq] 거절 → 원래 폴더에서 되돌림 → 다시 가져오기. 안내문("그 변경을 되돌린 뒤 다시 하거나")대로 하면 되어야 한다
test('순서: 원래 파일이 바뀌어 거절된 뒤, 그 변경을 되돌리고 다시 가져오면 옮겨진다', () => {
  const { cwd, dir, state, ws } = copied();
  put(ws.path, 'pay.js', 'new\n');
  put(cwd, 'pay.js', 'mine\n');
  assert.throws(() => takeFiles(dir, state), koRe('err.srcEdited'));
  put(cwd, 'pay.js', 'old\n');
  assert.deepEqual(takeFiles(dir, state), [{ file: 'pay.js', status: 'M' }]);
  assert.equal(read(cwd, 'pay.js'), 'new\n');
  assert.ok(!existsSync(ws.path));
});

// ---------- 버리기 (dropFiles) ----------

// [L1·EP] [Inv] README: [버리기]는 그냥 치운다. 원래 폴더는 그대로다
test('버리기: 복사 폴더만 치우고, 방은 원래 폴더로 돌아가며, 원래 폴더는 한 글자도 안 바뀐다', () => {
  const { cwd, dir, state, ws } = copied(), before = tree(cwd);
  put(ws.path, 'pay.js', 'new\n'); put(ws.path, 'src/added.js', 'a\n'); rmSync(join(ws.path, 'lib/a.js'));
  dropFiles(dir, state);
  assert.deepEqual(tree(cwd), before);
  assert.ok(!existsSync(ws.path) && !existsSync(ws.base));
  const saved = loadState(dir);
  assert.deepEqual([saved.cwd, saved.workspace.done, openOf(saved)], [cwd, 'discarded', null]);
  assert.deepEqual(saved.members.map(m => m.sessionId), [null, null]);
});

// ---------- 토론까지 이어서 (가짜 CLI) ----------

test('역할을 정하는 AI가 쓸 파일도 고르고, 말로 고칠 수 있다', async () => {
  const cwd = project(), roles = [{ name: '가', duty: 'a' }, { name: '나', duty: 'b' }];
  const d = await makeDraft({ key: 'k', cwd, text: '주제', title: '주제', seats, style: '토론' }, { ai: async () => JSON.stringify({ roles, files: ['pay.js', '.env'] }) });
  assert.deepEqual(d.files, ['pay.js']);
  assert.match(draftText(d), koRe('eng.draftFiles', { n: '1', list: '`pay.js`' })); assert.match(draftText(d), koRe('ws.skipped', { list: '.env' }));
  let asked;
  const d2 = await reviseDraft(d, 'a도 넣어', { ai: async p => { asked = p; return JSON.stringify({ roles, files: ['pay.js', 'lib/a.js'] }); } });
  assert.match(asked, koRe('dbt.filesNow', { files: 'pay.js' })); assert.deepEqual(d2.files, ['pay.js', 'lib/a.js']);
  assert.deepEqual((await reviseDraft(d2, 'x', { ai: async () => '' })).files, d2.files, '실패하면 앞의 안을 둔다');
});

// 한 번의 토론을 단계별로 본다: 토론 중 → 토론 끝(의장이 고름) → 가져오기 → 이어서 토론
test('복사한 폴더에서 고치며 토론하고, 의장이 고른 것만 가져온다', { timeout: 30000 }, async t => {
  const cwd = project(), { dir, header } = await run(cwd);
  const talk = calls().filter(c => !c.chair), chair = calls().filter(c => c.chair), ws = loadState(dir).workspace;

  // [L1·EP] README: 참가자 모두가 복사한 폴더에서 읽고 고치며 토론한다. 원래 폴더는 그대로다
  await t.test('토론 중: 모두 복사한 폴더에서 실행되고 토론자만 고칠 수 있다. 원래 폴더는 그대로다', () => {
    assert.match(header, koRe('eng.whereCopy', { n: '2' }));
    assert.ok(calls().every(c => c.cwd.endsWith('/files')));
    assert.ok(talk[0].args.includes('acceptEdits') && talk[1].args.includes('workspace-write') && !chair[0].args.includes('acceptEdits'), '토론자만 고칠 수 있다');
    assert.ok(promptRe('debate', 'picked').test(talk[0].p) && !promptRe('debate', 'noedit').test(talk[0].p) && chair[0].p.includes('~ pay.js'));
    assert.ok(!existsSync(join(ws.path, 'other.js')));
    assert.equal(read(cwd, 'pay.js'), 'old\n', '가져오기 전에는 그대로');
  });
  // [L1·EP] README: 끝나면 의장이 바뀐 파일 중 가져갈 것을 고르고, 바뀐 내용과 함께 보여 준다
  await t.test('토론 끝: 의장이 고른 파일만 가져갈 파일로 올라오고, 방은 가져오기를 기다린다', async () => {
    const pick = loadHistory(dir).at(-1);
    assert.equal(pick.event, 'pick'); assert.deepEqual(pick.files.map(f => f.file), ['pay.js', 'src/added.js']);
    assert.match(pick.text, koRe('pick.left', { list: 'scratch.txt' })); assert.match(pick.patch, /-old\n\+new/);
    const info = roomInfo(dir.split('/').pop());
    assert.ok(info.status === 'merge' && info.copy && info.files === 2 && info.projectName === `project${n}`);
    assert.match((await roomCommand(dir, { name: '작업', args: '' })).text, koRe('eng.takeFirst'));
  });
  // [L1·EP] README: [가져오기]를 눌러야 원래 폴더로 옮기고 폴더를 치운다
  await t.test('가져오기: 고른 파일만 원래 폴더로 가고, 복사 폴더를 치우고, 방은 원래 폴더로 돌아간다', async () => {
    const r = await roomCommand(dir, { name: '가져오기', args: '' });
    assert.ok(r.done, r.text);
    assert.equal(read(cwd, 'pay.js'), 'new\n'); assert.equal(read(cwd, 'src/added.js'), 'a\n');
    assert.ok(!existsSync(join(cwd, 'scratch.txt')) && !existsSync(ws.path) && !existsSync(ws.base));
    const st = loadState(dir);
    assert.equal(st.cwd, ws.src); assert.ok(st.members.every(m => !m.sessionId));
    assert.equal(st.workspace.done, 'taken'); assert.ok(!st.chair.sessionId, '의장도 새 세션으로 시작한다');
    assert.notEqual(roomInfo(dir.split('/').pop()).status, 'merge');
  });
  // [L3·Neg] README: 파일을 고르지 않은 토론은 작업 폴더를 읽기만 한다. 가져온 뒤의 방도 그렇다
  await t.test('이어서 토론하면 예전처럼 읽기만 한다', async () => {
    rmSync(LOG); await debate('--room', dir, '더 얘기하자');
    assert.ok(calls().every(c => !c.args.includes('acceptEdits') && !c.args.includes('workspace-write')));
  });
});

test('토론하는 동안 원래 파일이 바뀐 방', { timeout: 30000 }, async t => {
  const cwd = project(), { dir } = await run(cwd);
  writeFileSync(join(cwd, 'pay.js'), 'mine\n');

  // [L2·EP] [Inv] README: 토론하는 동안 원래 폴더에서 같은 파일이 바뀌었으면 하나도 옮기지 않고 알린다
  await t.test('그사이 원래 파일이 바뀌었으면 하나도 안 옮기고 어느 파일인지 알린다. 복사 폴더는 남는다', async () => {
    const r = await roomCommand(dir, { name: '머지', args: '', one: true });
    assert.ok(!r.done && /pay\.js/.test(r.text)); assert.ok(read(cwd, 'pay.js') === 'mine\n' && !existsSync(join(cwd, 'src/added.js')));
    assert.ok(existsSync(join(dir, 'files', 'src/added.js')) && openOf(loadState(dir)), 'AI가 고친 것은 남아 있어서 다시 할 수 있다');
  });
  // [L1·EP] README: [버리기]는 그냥 치운다
  await t.test('버리면 원래 폴더는 그대로이고 복사 폴더만 사라진다', async () => {
    assert.ok((await roomCommand(dir, { name: '버리기', args: '' })).done);
    assert.ok(read(cwd, 'pay.js') === 'mine\n' && !existsSync(join(dir, 'files')));
    assert.ok(!existsSync(join(dir, 'files.base')) && !existsSync(join(cwd, 'src/added.js')));
    const st = loadState(dir);
    assert.deepEqual([st.workspace.done, st.cwd], ['discarded', cwd]);
  });
});

// [L3·Neg] 원래 폴더 안의 링크가 밖을 가리키면, 가져올 때 그 링크를 따라 작업 폴더 밖에 쓰면 안 된다
test('원래 폴더의 링크를 따라 밖에 쓰지 않는다', { timeout: 30000 }, async () => {
  const cwd = project(), out = join(tmp, 'outside'); mkdirSync(out);
  const { dir } = await run(cwd);
  symlinkSync(out, join(cwd, 'src'));
  assert.match((await roomCommand(dir, { name: '가져오기', args: '' })).text, koRe('err.pathOutside'));
  assert.ok(!existsSync(join(out, 'added.js')) && read(cwd, 'pay.js') === 'old\n');
  assert.deepEqual(readdirSync(out), [], '밖의 폴더에는 아무것도 생기지 않는다');
  assert.ok(openOf(loadState(dir)) && existsSync(join(dir, 'files', 'pay.js')), '하나도 안 옮기고 복사 폴더는 남는다');
});

test('파일을 고르지 않으면 예전처럼 작업 폴더를 읽기만 한다', { timeout: 30000 }, async () => {
  const cwd = project(), { dir } = await run(cwd, { files: [] });
  assert.ok(!loadState(dir).workspace && calls().every(c => !c.args.includes('acceptEdits')));
});

test('Discord에는 고른 파일과 바뀐 내용을 나눠 보여 주고, 코드 블록이 깨지지 않는다', async () => {
  const { render } = await import('../discord/format.mjs');
  const out = render({ kind: 'system', event: 'pick', files: [{ file: 'a.md', status: 'M' }], text: '의장이 가져갈 파일 1개를 골랐습니다\n~ a.md', patch: '*** a.md\n' + '+```js\n+줄\n'.repeat(900) }, '1').map(p => p.content);
  assert.ok(out.every(c => c.length <= 2000 && (c.match(/^```/gm) ?? []).length % 2 === 0));
  assert.match(out.at(-1), koRe('fmt.pickTake'));
});

test('터미널: 종류만 적으면 역할과 파일을 정해 바로 시작하고, --take로 가져온다', { timeout: 30000 }, async () => {
  const cwd = project(); rmSync(LOG, { force: true });
  const r = await cli('고쳐 보자', '--style', 'redteam', '--cwd', cwd);
  assert.equal(r.code, 0, r.out);
  const id = r.out.match(new RegExp(ko('cli.room', { dir: '(.+)' })))[1].split('/').pop(), st = loadState(join(process.env.DUGOUT_ROOT, id));
  assert.deepEqual(st.members.map(m => m.role.name), ['방어', '공격']); assert.deepEqual(st.workspace.files, ['pay.js']); assert.equal(st.chair.cli, 'claude');
  assert.match(r.out, koRe('ws.skipped', { list: '.env' })); assert.match(r.out, /~ pay\.js, \+ src\/added\.js/); assert.match(r.out, new RegExp(`--room ${id} --take`));
  assert.ok(calls().filter(c => c.p.includes(promptPart('debate-roles'))).every(c => !c.args.includes('acceptEdits')), '역할을 정하는 AI는 읽기만 한다');
  assert.equal(read(cwd, 'pay.js'), 'old\n');
  const t = await cli('--room', id, '--take');
  assert.equal(t.code, 0, t.out); assert.equal(read(cwd, 'pay.js'), 'new\n');
  assert.equal(loadHistory(join(process.env.DUGOUT_ROOT, id)).at(-1).event, 'merge');
  assert.equal((await cli('--room', id, '--take')).code, 1);
});

// 틀린 값(없는 파일, 모르는 종류, 방 없는 --take, 없는 참가자의 역할)은 test/debate-cli.test.mjs의 "틀린 인자" 표에 한 줄씩 있다
test('터미널: 역할과 파일을 다 적으면 역할 정하는 AI를 부르지 않는다', { timeout: 30000 }, async () => {
  const cwd = project(); rmSync(LOG, { force: true });
  const r = await cli('고쳐 보자', '--style', '레드팀', '--files', 'pay.js,lib', '--role', 'claude=방어', '--role', 'codex=공격', '--cwd', cwd);
  assert.equal(r.code, 0, r.out); assert.ok(calls().every(c => !c.p.includes(promptPart('debate-roles')))); assert.match(r.out, koRe('cli.files', { list: 'pay.js, lib/a.js' }));
  const id = r.out.match(new RegExp(ko('cli.room', { dir: '(.+)' })))[1].split('/').pop();
  assert.equal((await cli('--room', id, '--discard')).code, 0); assert.equal(read(cwd, 'pay.js'), 'old\n');
});
