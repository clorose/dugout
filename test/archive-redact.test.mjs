// 지난 대화 저장: 비밀번호나 키처럼 생긴 글자는 가리고 저장한다.   node --test
// 근거: README "비밀번호나 키처럼 생긴 글자는 가리고 저장한다. 전부 찾아내지는 못한다"
// 기대값은 "그 글자가 결과에 없고 가림 표시가 있다"로만 잡는다 (가리는 길이 기준 같은 구현 세부는 고정하지 않는다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-arred-')), root = join(tmp, 'root');
process.env.LYCAO_ROOT = root; process.env.DUGOUT_ROOT = root; process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex'); process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const { syncArchive, setArchive, listArchive, archivedTurns, redact, closeArchive } = await import('../lib/archive.mjs');
test.after(async () => { await closeArchive(); rmSync(tmp, { recursive: true, force: true }); });
const skip = await import('node:sqlite').then(() => false, () => '이 Node에는 SQLite가 없다');

// 모두 지어낸 값이다 (실제 키가 아니다)
const SECRETS = {
  'OpenAI·Anthropic 꼴 키 (sk-)': 'sk-' + 'a1B2'.repeat(8),
  'GitHub 토큰 (ghp_)': 'ghp_' + 'x9'.repeat(18),
  'GitHub 세밀 토큰 (github_pat_)': 'github_pat_' + 'A1'.repeat(20),
  'GitLab 토큰 (glpat-)': 'glpat-' + 'k3'.repeat(10),
  'Slack 봇 토큰 (xoxb-)': 'xoxb-123456789012-abcdefghijkl',
  'Google API 키 (AIza)': 'AIza' + 'S'.repeat(35),
  'npm 토큰 (npm_)': 'npm_' + 'q7'.repeat(18),
  'Hugging Face 토큰 (hf_)': 'hf_' + 'Zz'.repeat(15),
  'AWS 키 ID (AKIA)': 'AKIA' + 'Q'.repeat(16),
  'JWT': ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'].join('.'),
  'Discord 봇 토큰': 'M' + 'T'.repeat(23) + '.GaBcDe.' + 'x'.repeat(27),
};
// 지어낸 값이다. 커밋 훅의 비밀값 검사에 걸리지 않게 글자를 이어 붙여 만든다
const VAL = 'abcdef' + '123456';
const PEM = '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nQyNTUxOQAAACDfakefakefake\n-----END OPENSSH PRIVATE KEY-----';

// [L1·EP] 키 종류마다 따로 본다: 키는 사라지고 앞뒤 글은 남는다
test('널리 쓰는 키 모양은 가리고 앞뒤 글은 그대로 둔다', async t => {
  for (const [name, key] of Object.entries(SECRETS)) await t.test(name, () => assert.equal(redact(`키는 ${key} 야`), '키는 [•••] 야'));
});

// [L1·EP] 여러 줄짜리 개인키: 전체를 가린다. 붙여넣다 잘려 끝 줄이 없어도 가린다
test('개인키 블록은 통째로 가리고, 끝이 잘려 있어도 가린다', () => {
  const whole = redact(`배포 키야\n${PEM}\n이걸로 접속해`);
  assert.equal(whole, '배포 키야\n[•••]\n이걸로 접속해');
  const cut = redact(`배포 키야\n${PEM.split('\n').slice(0, 2).join('\n')}`);
  assert.ok(!cut.includes('b3BlbnNzaC1rZXktdjEAAAAA') && cut.includes('[•••]'), cut);
});

// [L1·EP] 이름표가 붙은 비밀번호·토큰, 주소 속 비밀번호. 이름표와 주소의 나머지는 남는다
test('이름표가 붙은 비밀 값과 주소 속 비밀번호만 가린다', async t => {
  const cases = [
    ['DB_PASSWORD=hunter2222', 'hunter2222', 'DB_PASSWORD='],
    ['비밀번호: hunter2222 로 들어가', 'hunter2222', '비밀번호: '],
    ['비번=hunter2222', 'hunter2222', '비번='],
    [`API_KEY="${VAL}"`, VAL, 'API_KEY='],
    [`{"token": "${VAL}"}`, VAL, '"token"'],
    ['client_secret: s3cr3tvalue', 's3cr3tvalue', 'client_secret'],
    ['redis://default:cachepw99@cache:6379', 'cachepw99', '@cache:6379'],
    ['postgres://me:pass1234@localhost/db', 'pass1234', 'postgres://me:'],
  ];
  for (const [text, secret, kept] of cases) await t.test(text, () => {
    const out = redact(text);
    assert.ok(!out.includes(secret), out); assert.ok(out.includes('[•••]'), out); assert.ok(out.includes(kept), out);
  });
});

// [L3·Neg] 키가 아닌 것은 건드리지 않는다 (대화를 다시 읽을 수 있어야 한다)
test('커밋 번호·UUID·경로·메일 주소·비밀번호 없는 주소는 그대로 둔다', async t => {
  for (const s of ['커밋 e551dab4c1f09a7e3b2d6c8f0a1b2c3d4e5f6a7b 를 되돌려줘', '세션 3f2504e0-4f89-11d3-9a0c-0305e82c3301 열어줘', '~/20_Dev/shop-api/src/routes/ranking-routes.ts 고쳐줘', 'dev@example.com 으로 보내', 'https://user@example.com/path?page=2', '비밀번호를 바꿔야 해', 'password 정책을 정하자'])
    await t.test(s, () => assert.equal(redact(s), s));
});

// [Inv] 이미 가린 글을 다시 가려도 달라지지 않는다 (저장할 때 여러 번 거쳐도 가림 표시가 망가지지 않는다)
test('가린 글을 한 번 더 가려도 같다', () => {
  const all = [...Object.values(SECRETS).map(k => `키는 ${k} 야`), PEM, 'DB_PASSWORD=hunter2222 끝', '비밀번호: hunter2222', 'postgres://me:pass1234@localhost/db', `{"token": "${VAL}"}`];
  for (const s of all) { const once = redact(s); assert.equal(redact(once), once, s); }
});

// ---------- 저장한 DB에 키가 없는지 ----------
let dir, round = 0, n = 0;
async function fresh() {
  await closeArchive();
  rmSync(root, { recursive: true, force: true }); rmSync(join(tmp, 'claude'), { recursive: true, force: true });
  dir = join(tmp, 'claude', 'projects', `-p-app-${++round}`); mkdirSync(dir, { recursive: true });
  await setArchive({ on: true });
}
const line = (role, text) => JSON.stringify({ type: role, uuid: `u${++n}`, timestamp: new Date(1.7e12 + n * 1000).toISOString(), cwd: '/p/app', gitBranch: 'main', entrypoint: 'cli', message: { role, content: text } }) + '\n';
const raw = () => existsSync(root) ? readdirSync(root).filter(f => f.startsWith('archive.db')).map(f => readFileSync(join(root, f), 'utf8')).join('') : '';
const KEY = SECRETS['GitHub 토큰 (ghp_)'], PW = 'hunter2222-prod';

// [L1·EP][L3·Neg] 사용자의 말과 AI의 답 둘 다: DB 파일에 키가 없고, 다시 볼 때 가림 표시로 보인다
test('키가 든 말과 답을 저장하면 DB 파일에 키가 없다', { skip }, async () => {
  await fresh();
  writeFileSync(join(dir, 'deploy.jsonl'), line('user', '배포 준비하자') + line('user', `토큰은 ${KEY} 이고 DB_PASSWORD=${PW} 야`) + line('assistant', `알겠습니다. ${KEY} 로 푸시할게요.\n${PEM}`));
  assert.equal(await syncArchive(), 3);
  const db = raw();
  for (const s of [KEY, PW, 'b3BlbnNzaC1rZXktdjEAAAAA']) assert.ok(!db.includes(s), s);
  assert.deepEqual((await archivedTurns('deploy')).items.map(t => t.text), ['배포 준비하자', '토큰은 [•••] 이고 DB_PASSWORD=[•••] 야', '알겠습니다. [•••] 로 푸시할게요.\n[•••]']);
});

// [L3·Neg] 첫마디는 대화 제목으로도 쓰인다. 제목에도 키가 남으면 안 된다
test('첫마디에 키가 있으면 대화 제목에서도 가린다', { skip }, async () => {
  await fresh();
  writeFileSync(join(dir, 'first.jsonl'), line('user', `${KEY} 이 토큰으로 릴리스 올려줘`) + line('assistant', '올렸습니다'));
  await syncArchive();
  const s = (await listArchive()).sessions.find(x => x.id === 'first');
  assert.equal(s.title, '[•••] 이 토큰으로 릴리스 올려줘');
  assert.ok(!raw().includes(KEY));
});

// [L3·Neg] AI가 지은 제목, 사용자가 붙인 이름에 키가 들어가도 가린다
test('대화에 붙은 이름(AI가 지은 것, 사용자가 붙인 것)에 든 키도 가린다', { skip }, async t => {
  for (const [name, entry] of [['AI가 지은 제목', { type: 'ai-title', aiTitle: `배포 토큰 ${KEY} 설정` }], ['사용자가 붙인 이름', { type: 'custom-title', customTitle: `배포 토큰 ${KEY} 설정` }]]) await t.test(name, async () => {
    await fresh();
    writeFileSync(join(dir, 'named.jsonl'), line('user', '배포 설정하자') + JSON.stringify(entry) + '\n' + line('assistant', '설정했습니다'));
    await syncArchive();
    assert.equal((await listArchive()).sessions.find(x => x.id === 'named').title, '배포 토큰 [•••] 설정');
    assert.ok(!raw().includes(KEY));
  });
});
