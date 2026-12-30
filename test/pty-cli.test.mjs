// lycao run / attach / ls (lib/pty-cli.mjs): 터미널에서 lycao 터미널을 띄우고, 붙고, 떼어 낸다.   node --test
//   `node debate.mjs run|attach|ls …`를 자식 프로세스로 돌린다 (그 밖의 인자는 토론을 시작하므로 넘기지 않는다)
//   시험마다 데이터 폴더를 따로 써서 데몬도 따로 뜬다. 끝나면 그 폴더의 pty.pid로 띄운 데몬만 끈다. 세션은 sh (AI는 부르지 않는다)
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dg-ptyc-')));
const HOME = join(tmp, 'home'), proj = join(HOME, 'proj'); mkdirSync(proj, { recursive: true });
const self = join(tmp, 'self'); // 이 프로세스가 lib/pty-cli.mjs를 직접 부를 때 쓰는 폴더
process.env.LYCAO_ROOT = self; process.env.DUGOUT_ROOT = self;
const CLI = fileURLToPath(new URL('../debate.mjs', import.meta.url));
const { ptyCli } = await import('../lib/pty-cli.mjs');
const { ptyProblem } = await import('../lib/pty.mjs');
const skip = ptyProblem() ? 'node-pty를 읽지 못했다' : false;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };

const roots = [self], kids = [];
let n = 0;
const newRoot = () => { const r = join(tmp, `r${++n}`); roots.push(r); return r; };
// lycao <run|attach|ls> … 을 띄운다 → { out(), err(), write(), done: 종료 코드 }
function start(root, args) {
  assert.ok(['run', 'attach', 'ls'].includes(args[0]), '터미널 명령만 돌린다');
  const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env: { ...process.env, LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), HOME, SHELL: '/bin/sh' }, stdio: ['pipe', 'pipe', 'pipe'] });
  kids.push(child);
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', d => { out += d; }); child.stderr.setEncoding('utf8').on('data', d => { err += d; });
  return { out: () => out, err: () => err, write: x => child.stdin.write(x), done: new Promise(r => child.on('close', code => r(code))) };
}
// 입력 없이 끝까지 돌린다 → { code, out, err }
async function lycao(root, args) { const p = start(root, args); const code = await p.done; return { code, out: p.out(), err: p.err() }; }
const daemonUp = root => existsSync(join(root, 'pty.pid')) || existsSync(join(root, 'pty.sock'));
const run = async (root, script) => { const r = await lycao(root, ['run', '--', 'sh', '-c', script]); assert.equal(r.code, 0, r.err); return r.out.trim(); };

after(() => {
  for (const k of kids) if (k.exitCode === null && k.signalCode === null) k.kill('SIGKILL');
  for (const r of roots) try { process.kill(Number(readFileSync(join(r, 'pty.pid'), 'utf8'))); } catch {}
  rmSync(tmp, { recursive: true, force: true });
});

describe('lycao run / attach / ls', { concurrency: true, skip }, () => {
  test('떠 있는 세션이 없을 때 lycao ls는 없다고만 하고 데몬을 띄우지 않는다', async () => {
    // [L3·Neg] 목록을 보려고 데몬을 켜지 않는다
    const root = newRoot();
    const r = await lycao(root, ['ls']);
    assert.deepEqual([r.code, r.out, r.err], [0, `${ko('pty.noSessions')}\n`, '']);
    assert.equal(daemonUp(root), false);
  });

  for (const args of [['run'], ['run', '--']]) test(`띄울 명령 없이 lycao ${args.join(' ')}만 치면 사용법을 보이고 2로 끝난다`, async () => {
    // [L2·EP·invalid]
    const root = newRoot();
    const r = await lycao(root, args);
    assert.equal(r.code, 2);
    assert.match(r.err, koRe('pty.help'));
    assert.equal(r.out, '');
    assert.equal(daemonUp(root), false, '띄우지 않았으니 데몬도 안 뜬다');
  });

  for (const flag of ['-h', '--help']) test(`lycao run ${flag}는 사용법을 보이고 0으로 끝난다`, async () => {
    // [L1·EP]
    const root = newRoot();
    const r = await lycao(root, ['run', flag]);
    assert.equal(r.code, 0);
    assert.match(r.out, /lycao attach \[ID\]/);
    assert.match(r.out, /Ctrl\+\]/);
    assert.equal(daemonUp(root), false);
  });

  test('터미널이 아닌 곳에서 lycao run -- <명령>을 하면 띄우기만 하고 ID를 알려 준다. lycao ls에 명령과 폴더가 나온다', async () => {
    // [L1·EP] README: lycao run <명령>, lycao ls는 떠 있는 세션 목록
    const root = newRoot();
    const id = await run(root, 'read _');
    assert.match(id, /^[0-9a-f]{8}$/);
    const ls = await lycao(root, ['ls']);
    assert.equal(ls.code, 0);
    // [Assumption] 줄 모양(ID  명령  폴더)은 문서에 없다. 폴더는 run을 친 폴더이고 홈은 ~로 줄인다
    assert.equal(ls.out, `${id}  sh -c read _  ~/proj\n`);
  });

  test('lycao run은 -- 없이 써도 뒤의 것을 명령과 인자로 띄운다', async () => {
    // [L1·EP] 사용법: lycao run [--] <명령> [인자…]
    const root = newRoot();
    const r = await lycao(root, ['run', 'sh', '-c', 'read _']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^[0-9a-f]{8}\n$/);
    assert.match((await lycao(root, ['ls'])).out, new RegExp(`^${r.out.trim()}  sh -c read _  `));
  });

  test('세션이 없을 때 ID 없이 lycao attach를 하면 없다고 하고 1로 끝난다', async () => {
    // [L2·BV] 세션 0개
    const root = newRoot();
    const r = await lycao(root, ['attach']);
    assert.deepEqual([r.code, r.err, r.out], [1, `${ko('pty.noSessions')}\n`, '']);
  });

  test('세션이 둘일 때 ID 없이 lycao attach를 하면 고르라고 하고 1로 끝난다', async () => {
    // [L2·BV] 세션 2개 (하나뿐일 때만 ID를 안 써도 된다)
    const root = newRoot();
    const a = await run(root, 'read _'), b = await run(root, 'read _');
    assert.notEqual(a, b);
    const r = await lycao(root, ['attach']);
    assert.equal(r.code, 1);
    assert.match(r.err, koRe('pty.pickOne', { n: '2' }));
    assert.match((await lycao(root, ['ls'])).out, new RegExp(`${a}[\\s\\S]*${b}|${b}[\\s\\S]*${a}`), '두 세션은 그대로 있다');
  });

  test('없는 ID로 lycao attach를 하면 그 터미널이 없다고 하고 1로 끝난다', async () => {
    // [L2·EP·invalid]
    const root = newRoot();
    await run(root, 'read _');
    const r = await lycao(root, ['attach', '0000dead']);
    assert.equal(r.code, 1);
    assert.match(r.err, koRe('err.ptyGone'));
  });

  test('하나뿐인 세션에 ID 없이 붙어 글을 치고, Ctrl+]로 떼어 내도 세션은 계속 돌아서 다시 붙을 수 있다', async () => {
    // [L1·EP] [Seq] 붙기 → 치기 → 떼기 → 다시 붙기. README: Ctrl+]를 누르면 터미널에서 떼어 낸다. AI는 계속 돌고, lycao attach [ID]로 다시 붙는다
    const root = newRoot();
    const id = await run(root, 'echo ready; read x; echo "got:$x"; read _');
    const a = start(root, ['attach']);
    assert.ok(await until(() => a.out().includes('ready')), '지금 화면이 보인다');
    a.write('hello\r');
    assert.ok(await until(() => a.out().includes('got:hello')), '친 글이 세션에 들어가고 출력이 돌아온다');
    a.write('\x1d');
    assert.equal(await a.done, 0);
    assert.match(a.out(), koRe('pty.detached'));
    assert.ok(a.out().includes(`lycao attach ${id}`), '다시 붙는 명령을 알려 준다');
    assert.match((await lycao(root, ['ls'])).out, new RegExp(`^${id}  `), '떼어 낸 뒤에도 세션이 떠 있다');
    const b = start(root, ['attach', id]);
    assert.ok(await until(() => b.out().includes('got:hello')), '다시 붙으면 그동안의 화면이 보인다');
    b.write('\x1d');
    assert.equal(await b.done, 0);
  });

  test('붙어 있는 동안 세션이 끝나면 종료 코드를 알리고 lycao attach도 끝난다', async () => {
    // [ST] 붙음 → 세션 끝 → 명령 끝
    const root = newRoot();
    const id = await run(root, 'echo ready; read x; exit 4');
    const a = start(root, ['attach', id]);
    assert.ok(await until(() => a.out().includes('ready')));
    a.write('\r');
    // [Assumption] 세션이 스스로 끝났을 때 attach의 종료 코드는 0이다
    assert.equal(await a.done, 0);
    assert.ok(a.out().includes(ko('pty.ended', { code: 4 }).trim()), a.out());
    assert.ok(await until(async () => (await lycao(root, ['ls'])).out === `${ko('pty.noSessions')}\n`), '끝난 세션은 목록에서 빠진다');
  });

  test('run·attach·ls가 아닌 명령은 사용법을 보이고 2로 끝난다', async t => {
    // [L2·EP·invalid] [Assumption] debate.mjs는 이 셋만 넘기므로 lib/pty-cli.mjs를 직접 부른다
    const err = t.mock.method(console, 'error', () => {});
    assert.equal(await ptyCli(['frobnicate', 'x']), 2);
    assert.match(err.mock.calls[0].arguments[0], koRe('pty.help'));
    assert.equal(daemonUp(self), false);
  });
});
