// 격리(🔒): 참가자를 전용 빈 폴더에 가두고 홈·작업 폴더·방 기록을 못 읽게 한다 (가짜 홈, 실제 sandbox-exec).   node --test
// 기대값의 근거: README "격리된 참가자(🔒)"·"작업 모드", ARCHITECTURE "lib/sandbox.mjs". 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// 샌드박스는 링크를 따라간 실제 경로로 막는다. 홈이 /var → /private/var 링크를 지나면 홈 안팎 판정이 달라지므로 실제 경로로 잡는다
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'duggle-sb-')));
const HOME = join(tmp, 'home'), ROOT = join(tmp, 'rooms'), TMP = join(tmp, 'tmp'), SHOP = join(tmp, 'work/shop');
// 실제 홈·데이터 폴더를 읽지 않고, 격리 폴더(<임시 폴더>/dugout-isolated)도 실제 임시 폴더가 아니라 여기에 만든다
Object.assign(process.env, { HOME, DUGGLE_ROOT: ROOT, DUGOUT_ROOT: ROOT, TMPDIR: TMP });
for (const k of ['AI_DEBATE_ROOT', 'DUGOUT_PROJECTS', 'AI_DEBATE_PROJECTS']) delete process.env[k];
const put = (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
mkdirSync(TMP, { recursive: true });
put(join(HOME, '20_Dev/blog/secret.txt'), '블로그 프로젝트의 비밀\n');   // 홈의 번호 폴더 안 프로젝트
put(join(HOME, 'notes.txt'), '홈 바로 아래 개인 메모\n');
put(join(HOME, '.ssh/id_ed25519'), '개인 키\n');
put(join(HOME, '.claude/settings.json'), '{"claude":true}\n');            // Claude가 실행에 쓰는 자기 폴더
put(join(HOME, '.claude.json'), '{"login":"claude"}\n');
put(join(HOME, 'Library/Keychains/login.keychain-db'), '키체인\n');
put(join(HOME, '.codex/auth.json'), '{"codex":true}\n');                  // Codex가 실행에 쓰는 자기 폴더
put(join(SHOP, 'app.js'), 'const tax = 0.1;\n');                          // 홈 밖에 있는 작업 폴더
put(join(SHOP, '.git/HEAD'), 'ref: refs/heads/main\n');
put(join(ROOT, 'room-1/history.jsonl'), '{"kind":"user","text":"방 기록"}\n');
const { isolation, canIsolate } = await import('../lib/sandbox.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const BASE = join(TMP, 'dugout-isolated');
const mac = process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec');
const onMac = mac ? {} : { skip: '실제로 막히는지는 macOS의 sandbox-exec로만 본다 (Linux bwrap은 인자 조립만 확인)' };
// 격리된 채로 명령 하나를 돌린다 (참가자 CLI가 도는 자리)
const inside = (iso, ...argv) => spawnSync(iso.sandbox[0], [...iso.sandbox.slice(1), ...argv], { cwd: iso.cwd, encoding: 'utf8' });
const reads = (iso, p) => { const r = inside(iso, '/bin/cat', p); return r.status === 0 && r.stdout === readFileSync(p, 'utf8'); };
const writes = (iso, p) => inside(iso, '/bin/sh', '-c', 'printf "격리 안에서 씀" > "$1"', 'sh', p).status === 0 && existsSync(p);
// 막혔다 = 샌드박스가 거절했다. 프로파일이 깨져서 아무것도 못 돌린 것과 구분하려고 거절 문구까지 본다
const assertDenied = (r, what) => { assert.notEqual(r.status, 0, `${what}: 막혀야 한다`); assert.match(r.stderr, /Operation not permitted/, `${what}: 샌드박스가 거절한 것이어야 한다`); };
const cannotRead = (iso, p) => assertDenied(inside(iso, '/bin/cat', p), `읽기 ${p.replace(tmp, '')}`);
const cannotWrite = (iso, p) => { assertDenied(inside(iso, '/bin/sh', '-c', 'printf x > "$1"', 'sh', p), `쓰기 ${p.replace(tmp, '')}`); assert.ok(!existsSync(p), `${p.replace(tmp, '')}: 파일이 생기면 안 된다`); };

// [L1·EP] README: macOS는 sandbox-exec로 막는다
test('macOS에서는 격리할 수 있다고 답한다', onMac, () => assert.equal(canIsolate(), true));

// [L1·EP] README: 격리된 참가자는 자기 전용 빈 폴더에서 실행된다
test('격리된 참가자는 자기 전용 빈 폴더에서 실행된다', onMac, () => {
  const iso = isolation('room-1-claude', SHOP, 'claude');
  assert.equal(dirname(iso.cwd), BASE);
  assert.deepEqual(readdirSync(iso.cwd), []);
  const r = inside(iso, '/bin/pwd');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), iso.cwd);
});

// [L3·Neg] README: 격리된 참가자는 홈 폴더 전체를 못 본다 (프로젝트, 개인 파일, 키)
for (const [what, p] of [['홈의 프로젝트 파일', '20_Dev/blog/secret.txt'], ['홈 바로 아래 개인 파일', 'notes.txt'], ['SSH 키', '.ssh/id_ed25519']])
  test(`격리된 참가자는 ${what}을 못 읽는다`, onMac, () => cannotRead(isolation('room-1-claude', SHOP, 'claude'), join(HOME, p)));

// [L3·Neg] 읽기만이 아니라 쓰기도 막는다 (홈에 파일을 만들 수 없다)
test('격리된 참가자는 홈에 파일을 만들 수 없다', onMac, () => cannotWrite(isolation('room-1-claude', SHOP, 'claude'), join(HOME, 'made-by-ai.txt')));

// [L1·EP] README: 그 AI가 실행에 쓰는 자기 폴더(로그인 정보, 세션 기록. 예: Claude는 ~/.claude)만 다시 열어 준다
test('Claude는 자기 폴더 ~/.claude와 ~/.claude.json을 읽고 쓴다', onMac, () => {
  const iso = isolation('room-1-claude', SHOP, 'claude');
  assert.ok(reads(iso, join(HOME, '.claude/settings.json')));
  assert.ok(writes(iso, join(HOME, '.claude/session.jsonl')));
  assert.ok(reads(iso, join(HOME, '.claude.json')));
  // [Assumption] 설정 파일을 원자적으로 바꾸느라 옆에 만드는 임시 파일(~/.claude.json.tmp.*)도 쓸 수 있다
  assert.ok(writes(iso, join(HOME, '.claude.json.tmp.4821')));
});

// [L3·Neg] README: 화이트리스트 방식. 열어 주는 것은 "그 AI"의 폴더뿐이라 다른 AI의 로그인 정보는 못 읽는다
test('다른 AI의 폴더는 열어 주지 않는다 (Claude는 ~/.codex를, Codex는 ~/.claude를 못 읽는다)', onMac, () => {
  cannotRead(isolation('room-1-claude', SHOP, 'claude'), join(HOME, '.codex/auth.json'));
  const codex = isolation('room-1-codex', SHOP, 'codex');
  assert.ok(reads(codex, join(HOME, '.codex/auth.json')), 'Codex는 자기 폴더를 읽는다');
  cannotRead(codex, join(HOME, '.claude/settings.json'));
  cannotRead(codex, join(HOME, '.claude.json'));
});

// [L3·Neg] [Assumption] 맥 Claude의 로그인 정보가 든 키체인 폴더는 읽기만 연다 (lib/sandbox.mjs 주석). 다른 AI에게는 안 연다
test('키체인 폴더는 Claude에게 읽기만 열고, Codex에게는 열지 않는다', onMac, () => {
  const claude = isolation('room-1-claude', SHOP, 'claude');
  assert.ok(reads(claude, join(HOME, 'Library/Keychains/login.keychain-db')));
  cannotWrite(claude, join(HOME, 'Library/Keychains/made-by-ai.keychain-db'));
  cannotRead(isolation('room-1-codex', SHOP, 'codex'), join(HOME, 'Library/Keychains/login.keychain-db'));
});

// [L3·Neg] README: 작업 폴더와 방 기록도 못 본다. ARCHITECTURE: 홈 밖에 있는 작업 폴더와 방 기록도 막는다
test('홈 밖에 있는 작업 폴더와 방 기록도 못 읽는다', onMac, () => {
  const iso = isolation('room-1-claude', SHOP, 'claude');
  cannotRead(iso, join(SHOP, 'app.js'));
  cannotRead(iso, join(ROOT, 'room-1/history.jsonl'));
});

// [L2·EP] 다시 열어 줄 폴더가 하나도 없는 AI(자기 폴더를 아직 안 만든 CLI, 목록에 없는 CLI)여도 홈은 막힌 채로 실행된다
for (const cli of ['agy', 'unknown-cli'])
  test(`열어 줄 폴더가 하나도 없어도(${cli}) 홈은 막힌 채로 실행된다`, onMac, () => {
    const iso = isolation(`room-1-${cli}`, SHOP, cli);
    const r = inside(iso, '/bin/echo', '실행됨');
    assert.equal(r.status, 0, r.stderr);
    cannotRead(iso, join(HOME, 'notes.txt'));
    cannotRead(iso, join(HOME, '.claude/settings.json'));
  });

// [Prio] README: 작업 모드의 격리된 AI는 워크트리와 저장소의 .git만 열고 거기서 실행한다. 원래 폴더의 다른 파일은 못 본다
// (워크트리는 막힌 방 기록 폴더 안에, .git은 막힌 원래 폴더 안에 있다. 막는 규칙보다 여는 규칙이 이겨야 한다)
test('작업 모드: 워크트리와 저장소의 .git만 읽고 쓰며 거기서 실행한다. 원래 폴더의 다른 파일·방 기록·홈은 못 본다', onMac, () => {
  const work = join(ROOT, '.worktrees/room-2'), gitDir = join(SHOP, '.git');
  put(join(work, 'app.js'), 'const tax = 0.1;\n');
  const iso = isolation('room-2-claude', SHOP, 'claude', { work, open: [work, gitDir] });
  assert.equal(iso.cwd, work);
  assert.equal(inside(iso, '/bin/pwd').stdout.trim(), work);
  assert.ok(reads(iso, join(work, 'app.js')) && writes(iso, join(work, 'coupon.js')), '워크트리는 읽고 쓴다');
  assert.ok(reads(iso, join(gitDir, 'HEAD')) && writes(iso, join(gitDir, 'COMMIT_EDITMSG')), '커밋이 저장되는 .git은 읽고 쓴다');
  cannotRead(iso, join(SHOP, 'app.js'));
  cannotRead(iso, join(ROOT, 'room-1/history.jsonl'));
  cannotRead(iso, join(HOME, '20_Dev/blog/secret.txt'));
});

// [L1·EP] [Assumption] 세션을 폴더별로 저장하는 CLI가 있어서 같은 방·참가자는 늘 같은 폴더를 쓴다. 참가자가 다르면 폴더도 다르다
test('같은 방·참가자는 늘 같은 격리 폴더를 쓰고, 참가자가 다르면 폴더도 다르다', () => {
  const a = isolation('room-3-claude', SHOP, 'claude'), again = isolation('room-3-claude', SHOP, 'claude'), b = isolation('room-3-claude-2', SHOP, 'claude');
  assert.equal(again.cwd, a.cwd);
  assert.notEqual(b.cwd, a.cwd);
  assert.ok(existsSync(a.cwd) && existsSync(b.cwd));
});

// [L2·EP] [Assumption] 방 ID에는 한글과 날짜가 들어간다. 키에 /나 공백이 섞여도 격리 폴더 묶음 밖에 폴더를 만들지 않는다
test('키에 /·공백·..이 섞여 있어도 격리 폴더 묶음 바로 아래에 폴더 하나를 만든다', () => {
  const iso = isolation('2026-12-20-결제 리뷰/../../claude 2', SHOP, 'claude');
  assert.equal(dirname(iso.cwd), BASE);
  assert.ok(existsSync(iso.cwd));
  assert.ok(!/[\/\s]/.test(basename(iso.cwd)));
  assert.match(basename(iso.cwd), /결제/, '한글 방 이름은 알아볼 수 있게 남는다');
});

// ---------- Linux·WSL: bwrap 인자 조립만 본다 (실행하지 않는다) ----------
function asLinux(fn) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'linux' });
  try { return fn(); } finally { Object.defineProperty(process, 'platform', real); }
}
// 인자 목록에 이 순서로 붙어 있는 자리 (없으면 -1)
const at = (args, ...seq) => args.findIndex((_, i) => seq.every((s, j) => args[i + j] === s));

// [L1·EP] [Assumption] README: Linux·WSL은 bwrap으로 막는다. ARCHITECTURE: 홈 전체를 막고 CLI 실행에 필요한 폴더만 연다
test('Linux: bwrap에 홈·작업 폴더·방 기록을 가리고 그 AI의 폴더만 다시 보이게 하는 인자를 준다', () => {
  const iso = asLinux(() => isolation('room-4-claude', SHOP, 'claude')), a = iso.sandbox;
  assert.equal(a[0], 'bwrap');
  assert.equal(a.at(-1), '--', '뒤에 참가자 CLI 명령이 붙는다');
  for (const hidden of [HOME, SHOP, ROOT]) assert.ok(at(a, '--tmpfs', hidden) > 0, `${hidden.replace(tmp, '')}를 가린다`);
  const own = join(HOME, '.claude'), keys = join(HOME, 'Library/Keychains');
  assert.ok(at(a, '--bind-try', own, own) > at(a, '--tmpfs', HOME), '홈을 가린 뒤에 자기 폴더를 다시 연다');
  assert.ok(at(a, '--ro-bind-try', keys, keys) > 0, '키체인은 읽기만');
  assert.ok(!a.includes(join(HOME, '.codex')), '다른 AI의 폴더는 열지 않는다');
  assert.ok(at(a, '--chdir', iso.cwd) > 0);
  assert.equal(dirname(iso.cwd), BASE);
  assert.ok(a.includes('--die-with-parent'));
});

// [L1·EP] [Assumption] 작업 모드: 워크트리와 .git을 가린 뒤에 다시 열고 워크트리에서 실행한다
test('Linux 작업 모드: 가린 뒤에 워크트리와 .git을 다시 열고 워크트리에서 실행한다', () => {
  const work = join(ROOT, '.worktrees/room-5'), gitDir = join(SHOP, '.git');
  mkdirSync(work, { recursive: true });
  const iso = asLinux(() => isolation('room-5-codex', SHOP, 'codex', { work, open: [work, gitDir] })), a = iso.sandbox;
  assert.equal(iso.cwd, work);
  assert.ok(at(a, '--bind', work, work) > at(a, '--tmpfs', ROOT), '방 기록 폴더를 가린 뒤에 워크트리를 연다');
  assert.ok(at(a, '--bind', gitDir, gitDir) > at(a, '--tmpfs', SHOP), '원래 폴더를 가린 뒤에 .git을 연다');
  assert.ok(at(a, '--chdir', work) > 0);
});
