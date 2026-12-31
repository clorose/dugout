// 지난 대화 저장: 기본 꺼짐, 새로 늘어난 것만, 진짜로 지우기.   node --test
// 근거: README "지난 대화 저장 (기본은 꺼짐)", ARCHITECTURE lib/archive.mjs, AGENTS 품질·안전 체크리스트
//   (꺼져 있으면 기록을 읽지 않는다 → test/archive-off.test.mjs, 가리고 저장 → test/archive-redact.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, rmSync, existsSync, statSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-ar-')), root = join(tmp, 'root'), DB = join(root, 'archive.db');
process.env.LYCAO_ROOT = root; process.env.DUGOUT_ROOT = root; process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex'); process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); // LYCAO_ROOT가 먼저라 둘 다 넣는다
process.env.HOME = tmp; // 레포 찾기는 홈 안의 폴더만 본다. 실제 홈 대신 임시 폴더를 홈으로 둔다
const { syncArchive, setArchive, listArchive, archivedTurns, removeArchived, redact, projectOf, archiveConfig, closeArchive, cleanArchive } = await import('../lib/archive.mjs');
test.after(async () => { await closeArchive(); rmSync(tmp, { recursive: true, force: true }); });
const skip = await import('node:sqlite').then(() => false, () => '이 Node에는 SQLite가 없다');

// 테스트마다 빈 상태에서 시작한다: 설정·DB를 지우고 Claude 기록 폴더를 새로 만든다
//   (기록 폴더 이름을 매번 바꾼다. 저장 모듈이 "크기가 그대로인 파일"을 경로로 기억해서, 같은 경로를 다시 쓰면 건너뛴다)
let dir, round = 0;
async function fresh({ on = false } = {}) {
  await closeArchive();
  rmSync(root, { recursive: true, force: true }); rmSync(join(tmp, 'claude'), { recursive: true, force: true });
  dir = join(tmp, 'claude', 'projects', `-p-app-${++round}`); mkdirSync(dir, { recursive: true });
  if (on) await setArchive({ on: true });
}
let n = 0;
const line = (role, text, o = {}) => JSON.stringify({ type: role, uuid: `u${++n}`, timestamp: new Date(1.7e12 + n * 1000).toISOString(), cwd: '/p/app', gitBranch: 'main', entrypoint: 'cli', message: { role, content: text }, ...o }) + '\n';
const file = id => join(dir, `${id}.jsonl`);
const raw = () => existsSync(root) ? readdirSync(root).filter(f => f.startsWith('archive.db')).map(f => readFileSync(join(root, f), 'utf8')).join('') : '';
const texts = async id => (await archivedTurns(id, null, 1000))?.items.map(t => t.text) ?? null;
const S1 = () => line('user', '삼겹살 생겼는데 뭐 해 먹지') + line('assistant', '구워 드세요') + line('user', [{ type: 'tool_result', content: '파일 내용 전체' }]) + line('user', '브랜치 바꾼 뒤', { gitBranch: 'feat/x' });
const AUTO = () => line('user', '프로그램이 부른 것', { entrypoint: 'sdk-cli' }) + line('assistant', '자동 답');

// ---------- 기본 꺼짐 ----------
// [L3·Neg]
test('기본은 꺼짐. 꺼져 있거나 설정이 깨졌으면 아무것도 저장하지 않는다', { skip }, async () => {
  await fresh();
  writeFileSync(file('s1'), S1());
  writeFileSync(file('auto'), AUTO());
  assert.equal(archiveConfig().on, false); assert.equal(await syncArchive(), 0);
  mkdirSync(root, { recursive: true }); writeFileSync(join(root, 'archive.json'), '{깨짐');
  assert.equal(await syncArchive(), 0); assert.equal(existsSync(DB), false);
  assert.deepEqual((await listArchive()).sessions, []); assert.equal(existsSync(DB), false);
});

// ---------- 저장 ----------
// [L1·EP]
test('켜면 말만 저장하고, 다음부터는 늘어난 것만 더한다', { skip }, async () => {
  await fresh();
  writeFileSync(file('s1'), S1()); writeFileSync(file('auto'), AUTO());
  await setArchive({ on: true });
  assert.equal(await syncArchive(), 3); assert.equal(await syncArchive(), 0);
  assert.equal(statSync(DB).mode & 0o777, 0o600);
  const l = await listArchive(); assert.deepEqual(l.sessions.map(s => [s.id, s.project, s.title, Number(s.n)]), [['s1', 'app', '삼겹살 생겼는데 뭐 해 먹지', 3]]);
  assert.deepEqual((await archivedTurns('s1')).items.map(t => [t.role, t.text, t.branch]), [['user', '삼겹살 생겼는데 뭐 해 먹지', 'main'], ['ai', '구워 드세요', 'main'], ['user', '브랜치 바꾼 뒤', 'feat/x']]);
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('파일 내용 전체') && !raw().includes('프로그램이 부른 것'));
  // 쓰다 만 줄은 다 쓰인 뒤에 저장한다
  const l2 = line('user', '또 물어볼게'); appendFileSync(file('s1'), l2.slice(0, 40)); assert.equal(await syncArchive(), 0);
  appendFileSync(file('s1'), l2.slice(40)); assert.equal(await syncArchive(), 1);
  // Claude가 원본을 지워도 남는다. 한 쪽씩 이어 읽는다
  rmSync(file('s1')); await syncArchive();
  const p1 = await archivedTurns('s1', null, 3); assert.deepEqual(p1.items.map(t => t.text), ['구워 드세요', '브랜치 바꾼 뒤', '또 물어볼게']);
  const p0 = await archivedTurns('s1', p1.start, 3); assert.deepEqual([p0.items.map(t => t.text), p0.start], [['삼겹살 생겼는데 뭐 해 먹지'], 0]);
});

// [L3·Neg] README: 프로그램이 Claude를 부른 기록은 저장하지 않는다. 그 기록에 뒤에 붙은 말도 마찬가지다
test('프로그램이 부른 대화는 나중에 말이 더 붙어도 저장하지 않는다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('auto'), AUTO()); assert.equal(await syncArchive(), 0);
  appendFileSync(file('auto'), line('user', '자동 대화에 덧붙은 말')); assert.equal(await syncArchive(), 0);
  assert.equal(await archivedTurns('auto'), null); await cleanArchive(); assert.ok(!raw().includes('자동 대화에 덧붙은 말') && !raw().includes('자동 답'));
});

// [L2·BV] 큰 기록은 2MB씩 나눠 읽는다. 나뉘는 자리에 걸친 줄, 한 덩어리보다 긴 줄도 한 번씩 온전히 저장한다
test('나눠 읽는 경계에 걸친 말과 2MB보다 긴 말도 빠짐없이 한 번씩 저장한다', { skip }, async t => {
  // 본문은 띄어 쓴 한글로 채운다 (여러 바이트 글자가 경계에 걸리는 것도 같이 본다)
  await t.test('100KB짜리 말 30개 (경계가 줄 중간에 온다)', async () => {
    await fresh({ on: true });
    const said = Array.from({ length: 30 }, (_, i) => `${i}번째 말 ` + '가나다라 '.repeat(9000) + `끝${i}`);
    assert.ok(Buffer.byteLength(said.join('')) > 3 * 1024 * 1024);
    writeFileSync(file('big'), said.map(s => line('user', s)).join(''));
    assert.equal(await syncArchive(), 30); assert.equal(await syncArchive(), 0);
    assert.deepEqual(await texts('big'), said);
  });
  await t.test('2.2MB짜리 말 하나가 짧은 말 사이에 있다', async () => {
    await fresh({ on: true });
    const said = ['앞의 말', '긴 로그 ' + '로그 '.repeat(340_000) + '로그 끝', '뒤의 말'];
    assert.ok(Buffer.byteLength(said[1]) > 2.2 * 1024 * 1024);
    writeFileSync(file('long'), said.map(s => line('user', s)).join(''));
    assert.equal(await syncArchive(), 3);
    assert.deepEqual(await texts('long'), said);
  });
});

// [L1·EP] README: 프로젝트 → 세션으로 묶는다
test('목록은 프로젝트로 걸러 보고, 개수 제한을 걸어도 전체 수는 그대로 알려 준다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('app-1'), line('user', '앱 첫 대화'));
  writeFileSync(file('blog-1'), line('user', '블로그 글감', { cwd: '/p/blog' }) + line('assistant', '여행기 어때요', { cwd: '/p/blog' }));
  writeFileSync(file('app-2'), line('user', '앱 둘째 대화'));
  assert.equal(await syncArchive(), 4);
  const all = await listArchive();
  assert.equal(all.total, 3);
  assert.deepEqual(all.projects.map(p => [p.name, Number(p.n)]).sort(), [['app', 2], ['blog', 1]]);
  assert.deepEqual(all.sessions.map(s => s.id), ['app-2', 'blog-1', 'app-1']); // [Assumption] 최근에 말한 대화가 위 (문서에 순서는 없다)
  const blog = await listArchive({ project: 'blog' });
  assert.deepEqual(blog.sessions.map(s => [s.id, s.project, Number(s.n)]), [['blog-1', 'blog', 2]]); assert.equal(blog.total, 1);
  const one = await listArchive({ limit: 1 });
  assert.equal(one.sessions.length, 1); assert.equal(one.total, 3);
});

// [L1·EP] [Assumption] 제목 규칙은 문서에 없다: 사용자가 붙인 이름 > AI가 지은 이름 > 첫마디
test('대화 제목은 사용자가 붙인 이름을 먼저 쓰고, 첫마디를 지워도 그 이름이 남는다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('named'), line('user', '첫마디') + JSON.stringify({ type: 'ai-title', aiTitle: 'AI가 지은 제목' }) + '\n' + JSON.stringify({ type: 'custom-title', customTitle: '내가 붙인 이름' }) + '\n' + JSON.stringify({ type: 'ai-title', aiTitle: '나중에 AI가 또 지은 제목' }) + '\n' + line('assistant', '답'));
  await syncArchive();
  const title = async () => (await listArchive()).sessions.find(s => s.id === 'named').title;
  assert.equal(await title(), '내가 붙인 이름');
  await removeArchived('turn', (await archivedTurns('named')).items[0].uuid);
  assert.equal(await title(), '내가 붙인 이름');
});

// ---------- 지우기 ----------
// [L1·EP][L3·Neg][Seq]
test('지우면 파일에서도 사라지고, 원본이 남아 있어도 다시 저장하지 않는다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('s1'), S1() + line('user', '또 물어볼게')); await syncArchive();
  writeFileSync(file('s2'), line('user', '뱃살삼겹살비밀') + line('assistant', '운동합시다') + line('user', '남길 말'));
  const copy = readFileSync(file('s2'), 'utf8'); await syncArchive();
  assert.ok(raw().includes('뱃살삼겹살비밀'));
  const t = (await archivedTurns('s2')).items[0];
  assert.deepEqual(await removeArchived('turn', t.uuid), { sessions: 0, turns: 1 });
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('뱃살삼겹살비밀')); assert.equal((await listArchive()).sessions.find(s => s.id === 's2').title, '남길 말');
  // 세션을 갈라 만든 기록에 같은 말이 들어 있어도 안 들어온다
  writeFileSync(file('s3'), copy + line('user', '갈라진 뒤 말')); await syncArchive();
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('뱃살삼겹살비밀')); assert.equal((await archivedTurns('s3')).items.length, 3);
  assert.deepEqual(await removeArchived('session', 's2'), { sessions: 1, turns: 2 });
  appendFileSync(file('s2'), line('user', '지운 세션에 이어 한 말')); await syncArchive();
  assert.equal(await archivedTurns('s2'), null); await cleanArchive(); assert.ok(!raw().includes('지운 세션에 이어 한 말'));
  assert.deepEqual(await removeArchived('project', 'app'), { sessions: 2, turns: 7 });
  await cleanArchive(); for (const w of ['삼겹살', '구워 드세요', '갈라진 뒤 말', '남길 말']) assert.ok(!raw().includes(w), w);
  await assert.rejects(removeArchived('project', 'app'), koRe('err.archNoChatGone'));
});

// [L2·EP·invalid] 실패 원인마다 따로 본다. 거절한 뒤 저장해 둔 대화는 그대로여야 한다
test('지울 것을 잘못 가리키면 거절하고 저장해 둔 대화는 건드리지 않는다', { skip }, async t => {
  const cases = [
    ['모르는 종류(all)', 'all', 'x', koRe('err.archNoChat')],
    ['종류 없음', undefined, 'keep', koRe('err.archNoChat')],
    ['빈 ID', 'session', '', koRe('err.archNoChat')],
    ['없는 말', 'turn', 'no-such-uuid', koRe('err.archNoTurn')],
    ['없는 대화', 'session', 'no-such-session', koRe('err.archNoChatGone')],
    ['없는 프로젝트', 'project', 'no-such-project', koRe('err.archNoChatGone')],
    ['대화 ID를 말 번호 자리에', 'turn', 'keep', koRe('err.archNoTurn')],
  ];
  for (const [name, kind, id, why] of cases) await t.test(name, async () => {
    await fresh({ on: true });
    writeFileSync(file('keep'), line('user', '지우면 안 되는 말') + line('assistant', '지우면 안 되는 답')); await syncArchive();
    await assert.rejects(removeArchived(kind, id), why);
    assert.deepEqual(await texts('keep'), ['지우면 안 되는 말', '지우면 안 되는 답']);
  });
  await t.test('저장한 적이 없을 때 (DB 없음)', async () => {
    await fresh();
    await assert.rejects(removeArchived('session', 's1'), koRe('err.archNoChat'));
    assert.equal(existsSync(DB), false); // 지우려다 DB를 만들지 않는다
  });
});

// [Seq] 같은 말을 두 번 지우기 (멱등): 두 번째는 거절하고 남은 말은 그대로다
test('이미 지운 말을 또 지우면 거절하고 남은 말은 그대로다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('twice'), line('user', '지울 말') + line('assistant', '남을 답') + line('user', '남을 말')); await syncArchive();
  const { uuid } = (await archivedTurns('twice')).items[0];
  assert.deepEqual(await removeArchived('turn', uuid), { sessions: 0, turns: 1 });
  await assert.rejects(removeArchived('turn', uuid), koRe('err.archNoTurn'));
  assert.deepEqual(await texts('twice'), ['남을 답', '남을 말']);
});

// [L2·BV][L3·Neg] AGENTS: 지우면 DB 파일에 글자가 남지 않는다. DB 한 쪽(4KB)을 넘겨 여러 쪽에 걸친 긴 말도 마찬가지다
test('여러 쪽에 걸친 긴 말을 지워도 DB 파일에 글자가 남지 않는다', { skip }, async () => {
  await fresh({ on: true });
  const mark = '주민번호뒷자리메모', long = Array.from({ length: 800 }, (_, i) => `${mark}${i} `).join('');
  assert.ok(Buffer.byteLength(long) > 20_000);
  writeFileSync(file('long'), line('user', '짧은 첫마디') + line('user', long) + line('assistant', '알겠습니다')); await syncArchive();
  assert.ok(raw().includes(`${mark}799`));
  const big = (await archivedTurns('long')).items.find(t => t.text.includes(mark));
  assert.deepEqual(await removeArchived('turn', big.uuid), { sessions: 0, turns: 1 });
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes(mark));
  assert.deepEqual(await texts('long'), ['짧은 첫마디', '알겠습니다']);
});

// [Seq] 말을 지운 뒤 Claude가 원본을 짧게 다시 써도(처음부터 다시 읽힌다) 지운 말은 살아나지 않고 남은 말이 겹치지 않는다
test('말을 지운 뒤 원본이 짧게 다시 쓰여도 지운 말은 돌아오지 않는다', { skip }, async () => {
  await fresh({ on: true });
  const a = line('user', '지워야 하는 계좌 메모'), b = line('assistant', '메모해 뒀어요'), c = line('user', '그다음 할 일');
  writeFileSync(file('re'), a + b + c); assert.equal(await syncArchive(), 3);
  await removeArchived('turn', (await archivedTurns('re')).items[0].uuid);
  writeFileSync(file('re'), a + b); await syncArchive(); // 더 짧아졌다
  assert.deepEqual((await texts('re')).sort(), ['그다음 할 일', '메모해 뒀어요']);
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('지워야 하는 계좌 메모'));
  appendFileSync(file('re'), c + line('user', '새로 한 말')); await syncArchive(); // 다시 길어졌다
  assert.deepEqual((await texts('re')).sort(), ['그다음 할 일', '메모해 뒀어요', '새로 한 말']);
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('지워야 하는 계좌 메모'));
});

// [Seq] 저장과 지우기를 기다리지 않고 연달아 불러도 부른 순서대로 하나씩 한다 (지우는 사이에 다시 저장되지 않는다)
test('저장·지우기·저장을 연달아 불러도 지운 대화는 다시 들어오지 않는다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('race'), line('user', '곧 지울 대화의 말') + line('assistant', '곧 지울 대화의 답'));
  const [first, removed, second] = await Promise.all([syncArchive(), removeArchived('session', 'race'), syncArchive()]);
  assert.deepEqual([first, removed, second], [2, { sessions: 1, turns: 2 }, 0]);
  assert.equal(await archivedTurns('race'), null); await cleanArchive(); assert.ok(!raw().includes('곧 지울 대화'));
});

// ---------- 켜고 끄기 · 저장할 곳 ----------
// [ST]
test('끄면 더 저장하지 않는다. 잘못된 DB 주소는 저장하지 않는다', { skip }, async () => {
  await fresh({ on: true });
  await setArchive({ on: false }); writeFileSync(file('s9'), line('user', '끈 뒤에 한 말')); assert.equal(await syncArchive(), 0); await cleanArchive(); assert.ok(!raw().includes('끈 뒤에 한 말'));
  await assert.rejects(setArchive({ on: true, db: 'mysql://x' }), /postgres/); assert.deepEqual(archiveConfig(), { on: false, db: null });
});

// [ST] [Assumption] 코드 주석(lib/archive.mjs:3)에만 있다: 꺼도 이미 저장한 것은 보고 지울 수 있다
test('끈 뒤에도 저장해 둔 대화는 보고 지울 수 있다', { skip }, async () => {
  await fresh({ on: true });
  writeFileSync(file('before-off'), line('user', '끄기 전에 한 말') + line('assistant', '끄기 전의 답')); await syncArchive();
  await setArchive({ on: false });
  assert.deepEqual((await listArchive()).sessions.map(s => s.id), ['before-off']); assert.equal((await listArchive()).on, false);
  assert.deepEqual(await texts('before-off'), ['끄기 전에 한 말', '끄기 전의 답']);
  assert.deepEqual(await removeArchived('session', 'before-off'), { sessions: 1, turns: 2 });
  await cleanArchive(); await cleanArchive(); assert.ok(!raw().includes('끄기 전에 한 말'));
});

// [L2·EP·invalid] README: 다른 컴퓨터의 DB를 넣으면 대화가 그 컴퓨터로 나간다 → 열리지 않는 주소로는 켜지지 않아야 하고,
//   주소에 든 비밀번호가 오류 글에 나오면 안 된다 (pg가 깔려 있든 아니든 같다)
test('닿지 않는 포스트그레 주소로는 켜지지 않고, 오류 글에 주소의 비밀번호가 없다', { skip, timeout: 20000 }, async () => {
  await fresh();
  const url = 'postgres://lycao:hunter2-db-pass@127.0.0.1:1/archive';
  const err = await setArchive({ on: true, db: url }).then(() => null, e => e);
  assert.ok(err instanceof Error);
  assert.ok(!err.message.includes('hunter2-db-pass'), err.message);
  assert.deepEqual(archiveConfig(), { on: false, db: null });
  assert.equal(await syncArchive(), 0);
});

// ---------- 가림 · 프로젝트 이름 ----------
// [L1·EP][L3·Neg]
test('열쇠처럼 생긴 글자는 가리고, 보통 글은 그대로 둔다. 지운 워크트리도 레포 이름으로 묶는다', () => {
  const fake = ['sk-' + 'a1B2'.repeat(8), 'ghp_' + 'x9'.repeat(18), 'AKIA' + 'Q'.repeat(16)];
  for (const k of fake) assert.equal(redact(`키는 ${k} 야`), '키는 [•••] 야');
  assert.equal(redact('DB_PASSWORD=hunter2222 끝'), 'DB_PASSWORD=[•••] 끝'); assert.equal(redact('postgres://me:pass1234@localhost/db'), 'postgres://me:[•••]@localhost/db');
  for (const s of ['토큰 많이 먹는 거 아니지?', 'token을 아끼자', 'sk-는 접두사야', 'https://github.com/a/b']) assert.equal(redact(s), s);
  assert.equal(projectOf('/Users/x/orca/workspaces/dugout/gone-tree'), 'dugout'); assert.equal(projectOf('/tmp/no/app'), 'app');
});

// [L1·EP] README: 워크트리도 원래 레포 이름으로 묶는다 (버려도 되는 임시 저장소에서 실제 git 워크트리를 만든다)
test('살아 있는 git 워크트리의 대화는 원래 레포 이름으로 묶는다', () => {
  const repo = join(tmp, 'git', 'shop-api'), wt = join(tmp, 'git', 'wt-checkout-fix');
  mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'a'); git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
  git('worktree', 'add', '-q', '-b', 'fix/checkout', wt);
  assert.equal(projectOf(realpathSync(wt)), 'shop-api');
  assert.equal(projectOf(realpathSync(repo)), 'shop-api');
});

test('DB를 처음 여는 순간에 목록·저장·열기가 겹쳐도 하나만 열어 모두 답한다', async () => {
  await fresh({ on: false }); writeFileSync(file('busy'), line('user', '겹쳐서 부른 말')); await setArchive({ on: true });
  const [n, ...l] = await Promise.all([syncArchive(), listArchive(), listArchive(), archivedTurns('없는 것')]); assert.equal(n, 1); assert.ok(l.slice(0, 2).every(x => !x.error)); assert.equal((await listArchive()).total, 1);
});

// ---------- Codex ----------
// 근거: TODO 0.1.5 "지난 대화 저장에 Codex를 터미널에서 직접 쓴 대화도 넣기". lycao가 켠 것은 lycao 채팅으로 이미 저장된다
test('Codex를 직접 쓴 대화도 저장한다: 늘어난 것만 더하고, lycao·exec·하위 에이전트의 것과 도구 결과는 빼고, 지우면 다시 저장하지 않는다', { skip }, async () => {
  await fresh(); const d = join(tmp, 'codex', 'sessions', '2026', '12', '31'), id = k => `01a2cae7-0000-7000-8000-00000000000${k}`, f = k => join(d, `rollout-2026-12-31T00-00-0${k}-${id(k)}.jsonl`); mkdirSync(d, { recursive: true });
  const row = (type, payload) => JSON.stringify({ timestamp: new Date(1.79e12 + ++n * 1000).toISOString(), type, payload }) + '\n', say = (role, text, o = {}) => row('response_item', { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }], ...o });
  const meta = o => row('session_meta', { cwd: '/p/app', originator: 'codex-tui', source: 'vscode', git: { branch: 'feat/y' }, ...o });
  writeFileSync(f(1), meta() + say('user', '두부는 언제 넣어') + say('assistant', '생각하는 중', { phase: 'commentary' }) + row('response_item', { type: 'function_call_output', output: '명령 결과 전체' }) + say('assistant', '마지막에요', { phase: 'final_answer' }));
  [[2, { originator: 'lycao' }], [3, { originator: 'codex_exec', source: 'exec' }], [4, { source: { subagent: 'review' } }]].forEach(([k, o]) => writeFileSync(f(k), meta(o) + say('user', `뺄 것 ${k}`)));
  assert.equal(await syncArchive(), 0); assert.equal(existsSync(DB), false, '꺼져 있으면 저장하지 않는다'); await setArchive({ on: true });
  assert.equal(await syncArchive(), 2); assert.equal(await syncArchive(), 0); appendFileSync(f(1), say('user', '고마워')); assert.equal(await syncArchive(), 1);
  const key = `codex:${id(1)}`, l = await listArchive(); assert.deepEqual(l.sessions.map(s => [s.id, s.cli, s.project, s.title, Number(s.n)]), [[key, 'codex', 'app', '두부는 언제 넣어', 3]]);
  const t = await archivedTurns(key); assert.deepEqual([t.cli, t.items.map(x => [x.role, x.text, x.branch])], ['codex', [['user', '두부는 언제 넣어', 'feat/y'], ['ai', '마지막에요', 'feat/y'], ['user', '고마워', 'feat/y']]]);
  assert.deepEqual(await removeArchived('session', key), { sessions: 1, turns: 3 }); appendFileSync(f(1), say('user', '또 왔어')); assert.equal(await syncArchive(), 0); assert.deepEqual((await listArchive()).sessions, []);
  await cleanArchive(); await cleanArchive(); for (const w of ['두부는', '명령 결과 전체', '뺄 것']) assert.ok(!raw().includes(w), w); rmSync(join(tmp, 'codex'), { recursive: true });
});

// ---------- Antigravity ----------
// 근거: TODO 0.1.5 "지난 대화 저장에 Antigravity를 터미널에서 직접 쓴 대화도 넣기". 폴더와 하위 에이전트인지는 목록 DB에만 있고, lycao가 켠 것은 lib/own.mjs의 표시로 안다
test('Antigravity를 직접 쓴 대화도 저장한다: 폴더는 목록 DB에서 읽고, lycao가 켠 것·하위 에이전트·표시 전의 것은 빼고, 목록에 늦게 올라온 것은 다음에 저장한다', { skip }, async () => {
  await fresh(); const { DatabaseSync } = await import('node:sqlite'), { markOwn, markSaid, ownSince } = await import('../lib/own.mjs'), agy = join(tmp, 'agy'); mkdirSync(agy);
  const list = new DatabaseSync(join(agy, 'conversation_summaries.db')); list.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, workspace_uris TEXT, non_top_level INTEGER)');
  const put = (id, sub = 0) => list.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?)').run(id, '["file:///p/my%20app"]', sub), f = id => join(agy, 'brain', id, '.system_generated/logs/transcript_full.jsonl');
  const row = (type, content, o = {}) => JSON.stringify({ type, content, created_at: new Date(Date.now() + 60_000 + ++n).toISOString(), ...o }) + '\n', said = (t, o) => row('USER_INPUT', `<USER_REQUEST>\n${t}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>`, o);
  const talk = (id, text) => { mkdirSync(join(f(id), '..'), { recursive: true }); writeFileSync(f(id), text); };
  talk('hand', said('두부는 언제 넣어') + row('RUN_COMMAND', '명령 결과 전체') + row('PLANNER_RESPONSE', '마지막에요', { thinking: '속생각' })); put('hand');
  for (const id of ['own', 'once', 'child', 'old']) { talk(id, said(`뺄 것 ${id}`, id === 'old' ? { created_at: '2026-01-01T00:00:00Z' } : {})); put(id, id === 'child' ? 1 : 0); }
  markOwn('own'); markSaid('뺄 것 once'); talk('late', said('늦게 올라온 것')); ownSince();
  assert.equal(await syncArchive(), 0); assert.equal(existsSync(DB), false, '꺼져 있으면 저장하지 않는다'); await setArchive({ on: true });
  assert.equal(await syncArchive(), 2); assert.equal(await syncArchive(), 0); put('late'); assert.equal(await syncArchive(), 1); appendFileSync(f('hand'), said('고마워')); assert.equal(await syncArchive(), 1);
  assert.deepEqual((await listArchive()).sessions.map(s => [s.id, s.cli, s.project, s.title, Number(s.n)]).sort(), [['agy:hand', 'agy', 'my app', '두부는 언제 넣어', 3], ['agy:late', 'agy', 'my app', '늦게 올라온 것', 1]]);
  const t = await archivedTurns('agy:hand'); assert.deepEqual([t.cli, t.items.map(x => [x.role, x.text])], ['agy', [['user', '두부는 언제 넣어'], ['ai', '마지막에요'], ['user', '고마워']]]);
  assert.deepEqual(await removeArchived('session', 'agy:hand'), { sessions: 1, turns: 3 }); appendFileSync(f('hand'), said('또 왔어')); assert.equal(await syncArchive(), 0);
  await cleanArchive(); await cleanArchive(); for (const w of ['두부는', '명령 결과 전체', '속생각', '뺄 것']) assert.ok(!raw().includes(w), w); list.close(); rmSync(agy, { recursive: true });
});
