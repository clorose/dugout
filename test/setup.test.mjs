// AI CLI 설치·로그인 상태 점검 테스트 (lib/setup.mjs, duggle doctor, GET /api/setup).   node --test
// 가짜 CLI를 임시 폴더에 두고 PATH로 넘겨 확인한다. 실제 CLI는 부르지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'duggle-setup-')));
const ROOT = join(TMP, 'root');
mkdirSync(ROOT, { recursive: true });
process.env.DUGGLE_ROOT = ROOT;
process.env.DUGOUT_ROOT = ROOT;
test.after(() => rmSync(TMP, { recursive: true, force: true }));

const { checkSetup, formatDoctor } = await import('../lib/setup.mjs');
const { withLocale } = await import('../lib/i18n.mjs');

// 임시 bin 폴더에 가짜 CLI를 만든다. scripts = { claude: { out, err, exit, sleep }, ... }
function makeFakeBin(scripts) {
  const dir = mkdtempSync(join(TMP, 'bin-'));
  const planFile = join(dir, '_plan.json');
  writeFileSync(planFile, JSON.stringify(scripts));
  const runner = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]);
const plan = JSON.parse(fs.readFileSync(${JSON.stringify(planFile)}, 'utf8'))[name] || {};
const finish = () => {
  if (plan.out) process.stdout.write(plan.out);
  if (plan.err) process.stderr.write(plan.err);
  process.exit(plan.exit ?? 0);
};
if (plan.sleep) setTimeout(finish, plan.sleep);
else finish();
`;
  for (const name of Object.keys(scripts)) {
    writeFileSync(join(dir, name), runner, { mode: 0o755 });
  }
  return dir;
}

const byId = items => Object.fromEntries(items.map(i => [i.id, i]));

test('미설치: 빈 PATH에서는 모든 참가자가 installed: false, login: no이고 Cursor는 제외된다', async () => {
  const emptyDir = mkdtempSync(join(TMP, 'empty-'));
  const items = await checkSetup({ env: { ...process.env, PATH: emptyDir } });
  const ids = items.map(i => i.id);
  assert.ok(!ids.includes('cursor'), 'Cursor는 결과 목록에서 제외된다');
  assert.deepEqual(ids.sort(), ['agy', 'claude', 'codex', 'glm', 'opencode']);
  for (const it of items) {
    assert.deepEqual(Object.keys(it).sort(), ['id', 'install', 'installed', 'installs', 'label', 'login', 'loginCmd']);
    assert.equal(it.installed, false);
    assert.equal(it.login, 'no');
    assert.ok(it.install.length > 0, `${it.id} install 명령`);
    assert.equal(it.install, it.installs.curl, `${it.id}: 추천은 brew나 npm이 없어도 되는 방법`);
    for (const [how, cmd] of Object.entries(it.installs)) assert.ok(cmd.startsWith(`${how} `), `${it.id} ${how}`);
    assert.ok(it.loginCmd.length > 0, `${it.id} loginCmd 명령`);
  }
});

test('로그인됨: 각 CLI 상태 명령 출력에 따라 login: yes를 판정하고 계정 정보는 노출하지 않는다', async () => {
  const SECRET_EMAIL_1 = 'alice-secret@example.com';
  const SECRET_EMAIL_2 = 'bob-secret@example.com';
  const SECRET_ORG = 'TopSecretOrg-999';
  const SECRET_TOK = 'sk-live-secret-token-12345';

  const bin = makeFakeBin({
    claude: { out: JSON.stringify({ loggedIn: true, email: SECRET_EMAIL_1, orgName: SECRET_ORG, token: SECRET_TOK }), exit: 0 },
    codex: { out: `Logged in using ChatGPT (${SECRET_EMAIL_2})\n`, exit: 0 },
    opencode: { out: `Z.AI Coding Plan  API key  stored  ${SECRET_TOK}\n`, exit: 0 },
    agy: { out: `Signed in as ${SECRET_EMAIL_2} (Google OAuth).\n`, exit: 0 },
  });

  const items = await checkSetup({ env: { ...process.env, PATH: bin } });
  const m = byId(items);
  for (const id of ['claude', 'codex', 'opencode', 'glm', 'agy']) {
    assert.equal(m[id].installed, true, `${id} installed`);
    assert.equal(m[id].login, 'yes', `${id} login`);
  }

  // 반환값과 doctor 출력(4개 언어 모두)에 이메일·조직명·토큰이 절대 나오지 않는다
  const raw = JSON.stringify(items);
  for (const secret of [SECRET_EMAIL_1, SECRET_EMAIL_2, SECRET_ORG, SECRET_TOK]) {
    assert.ok(!raw.includes(secret), `반환값에 계정 정보(${secret})가 없어야 한다`);
  }
  for (const locale of ['ko', 'en', 'ja', 'zh-CN']) {
    const text = withLocale(locale, () => formatDoctor(items));
    for (const secret of [SECRET_EMAIL_1, SECRET_EMAIL_2, SECRET_ORG, SECRET_TOK]) {
      assert.ok(!text.includes(secret), `${locale} doctor 출력에 계정 정보(${secret})가 없어야 한다`);
    }
  }
});

test('로그인 안 됨: 각 CLI가 미로그인을 알리면 login: no, OpenCode에 Z.AI가 없으면 glm만 no', async () => {
  const bin = makeFakeBin({
    claude: { out: JSON.stringify({ loggedIn: false }), exit: 0 },
    codex: { out: 'Not logged in\n', exit: 1 },
    opencode: { out: 'OpenAI  API key  stored\n', exit: 0 },
    agy: { err: 'Not signed in.\n', exit: 1 },
  });

  const m = byId(await checkSetup({ env: { ...process.env, PATH: bin } }));
  assert.equal(m.claude.login, 'no');
  assert.equal(m.codex.login, 'no');
  assert.equal(m.opencode.login, 'yes');
  assert.equal(m.glm.login, 'no');
  assert.equal(m.agy.login, 'no');

  // opencode auth list가 비어 있으면 opencode·glm 모두 no
  const bin2 = makeFakeBin({ opencode: { out: '', exit: 0 } });
  const m2 = byId(await checkSetup({ env: { ...process.env, PATH: bin2 } }));
  assert.equal(m2.opencode.login, 'no');
  assert.equal(m2.glm.login, 'no');
});

// 근거: OpenCode 2.4.1의 실제 `opencode auth list` 출력 (로그인이 없을 때, 코딩 플랜만 있을 때)
test('OpenCode 실제 출력: 로그인이 없으면 no, GLM은 코딩 플랜이 있을 때만 yes', async () => {
  const check = async out => {
    const m = byId(await checkSetup({ env: { ...process.env, PATH: makeFakeBin({ opencode: { out, exit: 0 } }) } }));
    return [m.opencode.login, m.glm.login];
  };
  assert.deepEqual(await check('No authenticated integrations\n'), ['no', 'no']);
  assert.deepEqual(await check('Z.AI Coding Plan  API key                     stored\n'), ['yes', 'yes']);
  // 일반 Z.AI 키만 있으면 OpenCode는 쓸 수 있지만 GLM(코딩 플랜)은 못 쓴다
  assert.deepEqual(await check('Z.AI  API key                     stored\n'), ['yes', 'no']);
});

test('응답 없음 및 판별 불가: 멈춘 CLI는 제한 시간 뒤 unknown, 다른 CLI는 동시에 완료된다', async () => {
  const bin = makeFakeBin({
    claude: { out: JSON.stringify({ loggedIn: true }), exit: 0, sleep: 20 },
    codex: { out: 'Logged in\n', exit: 0, sleep: 10000 }, // 타임아웃 초과
    opencode: { err: 'unexpected error', exit: 2 },       // 비정상 종료 → unknown
    agy: { err: 'unknown flag: --status', exit: 2 },      // 구버전 → unknown
  });

  const t0 = Date.now();
  const items = await checkSetup({ timeoutMs: 800, env: { ...process.env, PATH: bin } });
  const elapsed = Date.now() - t0;
  const m = byId(items);

  assert.equal(m.claude.installed, true);
  assert.equal(m.claude.login, 'yes');
  assert.equal(m.codex.installed, true);
  assert.equal(m.codex.login, 'unknown');
  assert.equal(m.opencode.login, 'unknown');
  assert.equal(m.glm.login, 'unknown');
  assert.equal(m.agy.login, 'unknown');
  assert.ok(elapsed < 2500, `병렬 실행 + 타임아웃으로 빨리 끝나야 한다 (${elapsed}ms)`);
});

test('duggle doctor: 가짜 PATH로 터미널 출력과 --json 출력을 확인하고 계정 정보가 새지 않는다', async () => {
  const SECRET = 'doctor-leak-check@example.com';
  const bin = makeFakeBin({
    claude: { out: JSON.stringify({ loggedIn: true, email: SECRET }), exit: 0 },
    codex: { out: 'Not logged in\n', exit: 1 },
  });

  const runCli = args => new Promise((resolve, reject) => {
    execFile(process.execPath, [join(REPO, 'debate.mjs'), ...args], {
      env: { ...process.env, PATH: bin, DUGGLE_ROOT: ROOT, DUGGLE_LANG: 'en' },
    }, (err, stdout, stderr) => err ? reject(err) : resolve({ stdout, stderr }));
  });

  const { stdout } = await runCli(['doctor']);
  assert.ok(stdout.includes('Claude'));
  assert.ok(stdout.includes('Ready'));
  assert.ok(stdout.includes('Login required'));
  assert.ok(stdout.includes('codex login'));
  assert.ok(stdout.includes('Not installed'));
  assert.ok(!stdout.includes(SECRET), 'doctor 출력에 이메일이 나오면 안 된다');
  assert.ok(!stdout.includes('Cursor'), 'Cursor는 나오면 안 된다');

  const { stdout: jsonOut } = await runCli(['doctor', '--json']);
  const parsed = JSON.parse(jsonOut);
  assert.equal(byId(parsed).claude.login, 'yes');
  assert.equal(byId(parsed).codex.login, 'no');
  assert.equal(byId(parsed).agy.installed, false);
  assert.ok(!jsonOut.includes(SECRET));
});

test('GET /api/setup: 가짜 PATH로 띄운 서버가 checkSetup 결과를 그대로 JSON으로 돌려준다', async () => {
  const SECRET = 'api-leak-check@example.com';
  const bin = makeFakeBin({
    claude: { out: JSON.stringify({ loggedIn: true, email: SECRET }), exit: 0 },
    codex: { out: 'Not logged in\n', exit: 1 },
  });
  const port = 49100 + Math.floor(Math.random() * 500);
  const srv = spawn(process.execPath, [join(REPO, 'ui/server.mjs'), '--port', String(port)], {
    env: {
      ...process.env,
      PATH: bin,
      DUGGLE_ROOT: ROOT,
      DUGOUT_ORCA: '/nonexistent',
      DUGOUT_TMUX: '/nonexistent',
      DUGOUT_CLAUDE_DIR: '/nonexistent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    let ok = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/adapters`);
        if (r.ok) { ok = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(ok, '임시 서버가 기동되어야 한다');

    const res = await fetch(`http://127.0.0.1:${port}/api/setup`);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.ok(!bodyText.includes(SECRET), 'API 응답에 계정 정보가 나오면 안 된다');
    const items = JSON.parse(bodyText);
    assert.ok(Array.isArray(items));
    assert.ok(!items.some(i => i.id === 'cursor'));
    const m = byId(items);
    assert.equal(m.claude.installed, true);
    assert.equal(m.claude.login, 'yes');
    assert.equal(m.codex.installed, true);
    assert.equal(m.codex.login, 'no');
    assert.equal(m.agy.installed, false);
  } finally {
    srv.kill('SIGTERM');
    await new Promise(r => srv.once('exit', r));
  }
});
