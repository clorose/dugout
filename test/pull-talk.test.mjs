// 1:1 채팅에서 말을 걸 때 기본 브랜치의 새 커밋을 받는다 (debate.mjs). 진짜 CLI 대신 작은 가짜 claude를 쓴다.   node --test
// 기대값의 근거: 기능 요구사항 7~10. 요구사항에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-pulltalk-'))), bin = join(tmp, 'bin'), root = join(tmp, 'rooms');
for (const d of [bin, root, join(tmp, 'home')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, {
  HOME: join(tmp, 'home'), LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', LOG: join(tmp, 'calls.jsonl'),
  DUGOUT_CLAUDE_DIR: join(tmp, 'claude-data'), DUGOUT_CODEX_DIR: join(tmp, 'codex-data'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: '테스트', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: '테스트', GIT_COMMITTER_EMAIL: 'test@example.com',
});
for (const k of ['AI_DEBATE_ROOT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[k];
const runners = [];
test.after(() => { for (const p of runners) p.kill('SIGTERM'); });
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// 받은 말과 그때 작업 폴더의 커밋·파일을 적고 답한다. #서버 = 뒤에서 도는 명령이 생긴다, #끝 = 그 명령이 끝난다
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), { execFileSync } = require('child_process'), args = process.argv.slice(2), out = o => console.log(JSON.stringify(o));
if (args[args.indexOf('--output-format') + 1] === 'json') { fs.readFileSync(0); console.log(JSON.stringify({ result: '줄인 것', session_id: 'SUM', usage: {} })); process.exit(0); }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const e = JSON.parse(l);
  if (e.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id } });
  if (e.type !== 'user') return;
  const p = e.message.content[0].text; let head = null; try { head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
  fs.appendFileSync(process.env.LOG, JSON.stringify({ say: p, head, cwd: process.cwd(), coupon: fs.existsSync('coupon.js') }) + '\\n');
  out({ type: 'system', subtype: 'init', session_id: 'S1' }); out({ ...e, isReplay: true });
  const tasks = list => out({ type: 'system', subtype: 'background_tasks_changed', tasks: list });
  if (p.includes('#서버')) tasks([{ task_id: 'b1', task_type: 'local_bash', description: '개발 서버', start_time: 5 }]);
  if (p.includes('#끝')) tasks([]);
  out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '답' }] } });
  out({ type: 'result', subtype: 'success', result: '답', session_id: 'S1', usage: { input_tokens: 10, output_tokens: 3 } });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });

const { createRoom, loadState, saveState, loadHistory, postToInbox, isBusy, lockHolder } = await import('../lib/room.mjs');
const { makeWorktree, changes, commitsOf } = await import('../lib/worktree.mjs');

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const calls = () => existsSync(process.env.LOG) ? readFileSync(process.env.LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
const until = async (ok, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
let n = 0;
function repo() {
  const dir = join(tmp, `shop-${++n}`); mkdirSync(dir);
  writeFileSync(join(dir, 'app.js'), 'const tax = 0.1;\n');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', '처음');
  return dir;
}
function advance(shop, file, text = 'main\n') { writeFileSync(join(shop, file), text); git(shop, 'add', '--', file); git(shop, 'commit', '-q', '-m', `main ${file}`); return git(shop, 'rev-parse', 'HEAD'); }

// 워크트리에서 일하는 1:1 채팅. say는 말을 걸고 답이 끝날 때까지 기다린 뒤, 이번에 생긴 기록과 AI가 받은 것을 준다
function chat(t, { perm = 'full', worktree = true, cwd } = {}) {
  const shop = repo(), dir = join(root, `room-${++n}`);
  const st = createRoom(dir, { title: '시험', cwd: cwd?.(shop) ?? shop, with: 'claude', mode: 'solo', timeout: 20 });
  st.members[0].perm = perm;
  const wt = worktree ? makeWorktree(shop, basename(dir)) : null;
  saveState(dir, { ...st, ...(wt ? { cwd: wt.path, worktree: wt } : { stay: true }) });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LYCAO_LIVE_IDLE: '60000' };
  const p = spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env, stdio: 'ignore' });
  runners.push(p); t.after(() => p.kill('SIGTERM'));
  const answers = () => loadHistory(dir).filter(e => e.kind === 'ai').length;
  const say = async text => {
    const had = loadHistory(dir).length, sent = calls().length, count = answers();
    postToInbox(dir, text);
    await until(() => answers() === count + 1 && lockHolder(dir) && !isBusy(dir), text);
    const history = loadHistory(dir).slice(had), got = calls().slice(sent);
    assert.equal(got.length, 1, 'AI에게는 한 번만 보낸다');
    return { history, ai: got[0], pulled: history.filter(e => e.event === 'pulled'), stuck: history.filter(e => e.event === 'pull-stuck') };
  };
  return { shop, dir, wt, say, state: () => loadState(dir) };
}
// 알림은 사용자 말보다 앞에 남는다
function before(history, event, text) {
  const note = history.findIndex(e => e.event === event), mine = history.findIndex(e => e.kind !== 'system' && e.kind !== 'ai' && e.text?.includes(text));
  assert.ok(note >= 0 && mine >= 0, JSON.stringify(history.map(e => [e.kind, e.event, e.text])));
  assert.ok(note < mine, '알림이 사용자 말보다 앞');
  assert.equal(history[note].kind, 'system');
}

// [L1·EP] 요구 7
test('채팅: main이 앞서 있으면 답하기 전에 받고, 알림을 사용자 말 앞에 남기고 AI에게도 알린다', async t => {
  const c = chat(t), first = await c.say('하나');
  assert.deepEqual([first.pulled.length, first.stuck.length], [0, 0]);
  const tip = advance(c.shop, 'coupon.js'), r = await c.say('둘');
  assert.deepEqual([r.pulled.length, r.stuck.length], [1, 0]);
  before(r.history, 'pulled', '둘');
  assert.deepEqual([r.ai.head, r.ai.coupon], [tip, true], 'AI가 말을 받을 때 이미 받아져 있다');
  assert.match(r.ai.say, /main/); assert.match(r.ai.say, /둘/);
  const wt = c.state().worktree;
  assert.deepEqual([changes(wt), commitsOf(wt)], [[], 0], 'state.worktree가 next로 바뀐다');
  const again = await c.say('셋');
  assert.deepEqual([again.pulled.length, again.stuck.length], [0, 0]);
  assert.doesNotMatch(again.ai.say, /main/);
});

// [L1·EP] [ST] 요구 8
test('채팅: 못 받으면 한 번만 알리고 AI에게도 전하며, main에 또 커밋이 생기면 다시 알린다', async t => {
  const c = chat(t);
  writeFileSync(join(c.wt.path, 'coupon.js'), 'AI\n');
  const at = git(c.wt.path, 'rev-parse', 'HEAD');
  advance(c.shop, 'coupon.js');
  const one = await c.say('하나');
  assert.deepEqual([one.pulled.length, one.stuck.length], [0, 1]);
  before(one.history, 'pull-stuck', '하나');
  assert.match(one.ai.say, /main/); assert.match(one.ai.say, /coupon\.js/);
  assert.equal(one.ai.head, at);
  const two = await c.say('둘');
  assert.deepEqual([two.pulled.length, two.stuck.length], [0, 0]);
  assert.doesNotMatch(two.ai.say, /main/); // 파일 이름은 '바뀐 파일' 알림에도 나와서 기본 브랜치 이름으로 가린다
  advance(c.shop, 'banner.js');
  const three = await c.say('셋');
  assert.deepEqual([three.pulled.length, three.stuck.length], [0, 1]);
  assert.match(three.ai.say, /main[\s\S]*coupon\.js|coupon\.js[\s\S]*main/);
  assert.equal(readFileSync(join(c.wt.path, 'coupon.js'), 'utf8'), 'AI\n');
  rmSync(join(c.wt.path, 'coupon.js'));
  const four = await c.say('넷');
  assert.deepEqual([four.pulled.length, four.stuck.length], [1, 0], '겹치던 것이 없어지면 받는다');
});

// [L3·Neg] 요구 8: 파일을 고칠 수 없는 권한
for (const perm of ['read', 'plan']) {
  test(`채팅: 권한이 ${perm}이면 못 받아도 알리지 않는다`, async t => {
    const c = chat(t, { perm });
    writeFileSync(join(c.wt.path, 'coupon.js'), 'AI\n');
    advance(c.shop, 'coupon.js');
    const r = await c.say('하나');
    assert.equal(r.stuck.length, 0);
    assert.doesNotMatch(r.ai.say, /main|coupon\.js/);
    assert.equal(readFileSync(join(c.wt.path, 'coupon.js'), 'utf8'), 'AI\n');
  });
}

// [L3·Neg] [Seq] 요구 9: 명령
test('채팅: /로 시작하는 명령에는 받지 않고 다음 말에 받는다', async t => {
  const c = chat(t); await c.say('하나');
  const at = git(c.wt.path, 'rev-parse', 'HEAD');
  advance(c.shop, 'coupon.js');
  const cmd = await c.say('/review');
  assert.deepEqual([cmd.pulled.length, cmd.stuck.length, cmd.ai.head], [0, 0, at]);
  const next = await c.say('둘');
  assert.equal(next.pulled.length, 1);
  before(next.history, 'pulled', '둘');
});

// [L3·Neg] [ST] 요구 9: 뒤에서 도는 명령
test('채팅: 뒤에서 도는 명령이 있으면 받지 않고, 끝난 다음 말에 받는다', async t => {
  const c = chat(t); await c.say('#서버');
  await until(() => c.state().tasks?.length === 1, '뒤에서 도는 것');
  const at = git(c.wt.path, 'rev-parse', 'HEAD');
  advance(c.shop, 'coupon.js');
  const busy = await c.say('둘 #끝');
  assert.deepEqual([busy.pulled.length, busy.stuck.length, busy.ai.head], [0, 0, at]);
  await until(() => c.state().tasks?.length === 0, '끝남');
  const next = await c.say('셋');
  assert.deepEqual([next.pulled.length, next.ai.coupon], [1, true]);
});

// [L3·Neg] 요구 10
test('채팅: 워크트리가 없는 채팅은 폴더가 main보다 뒤처져 있어도 받지 않는다', async t => {
  let side, at;
  const c = chat(t, { worktree: false, cwd: shop => { side = join(tmp, `side-${n}`); git(shop, 'worktree', 'add', '-q', '-b', 'feat/side', side); return side; } });
  at = git(side, 'rev-parse', 'HEAD');
  advance(c.shop, 'coupon.js');
  const r = await c.say('하나');
  assert.deepEqual([r.pulled.length, r.stuck.length, r.ai.head, git(side, 'rev-parse', 'HEAD')], [0, 0, at, at]);
  assert.equal(c.state().worktree ?? null, null);
});
