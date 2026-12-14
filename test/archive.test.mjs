// 지난 대화 저장: 기본 꺼짐, 새로 늘어난 것만, 진짜로 지우기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, rmSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-ar-')), root = join(tmp, 'root'), DB = join(root, 'archive.db');
process.env.DUGOUT_ROOT = root; process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const { syncArchive, setArchive, listArchive, archivedTurns, removeArchived, redact, projectOf, archiveConfig, closeArchive } = await import('../lib/archive.mjs');
test.after(async () => { await closeArchive(); rmSync(tmp, { recursive: true, force: true }); });
const skip = await import('node:sqlite').then(() => false, () => '이 Node에는 SQLite가 없다');

const dir = join(tmp, 'claude', 'projects', '-p-app'); mkdirSync(dir, { recursive: true });
let n = 0;
const line = (role, text, o = {}) => JSON.stringify({ type: role, uuid: `u${++n}`, timestamp: new Date(1.7e12 + n * 1000).toISOString(), cwd: '/p/app', gitBranch: 'main', entrypoint: 'cli', message: { role, content: text }, ...o }) + '\n';
const file = id => join(dir, `${id}.jsonl`);
const raw = () => readdirSync(root).filter(f => f.startsWith('archive.db')).map(f => readFileSync(join(root, f), 'utf8')).join('');

test('기본은 꺼짐. 꺼져 있거나 설정이 깨졌으면 아무것도 저장하지 않는다', { skip }, async () => {
  writeFileSync(file('s1'), line('user', '삼겹살 생겼는데 뭐 해 먹지') + line('assistant', '구워 드세요') + line('user', [{ type: 'tool_result', content: '파일 내용 전체' }]) + line('user', '브랜치 바꾼 뒤', { gitBranch: 'feat/x' }));
  writeFileSync(file('auto'), line('user', '프로그램이 부른 것', { entrypoint: 'sdk-cli' }) + line('assistant', '자동 답'));
  assert.equal(archiveConfig().on, false); assert.equal(await syncArchive(), 0);
  mkdirSync(root, { recursive: true }); writeFileSync(join(root, 'archive.json'), '{깨짐');
  assert.equal(await syncArchive(), 0); assert.equal(existsSync(DB), false);
  assert.deepEqual((await listArchive()).sessions, []); assert.equal(existsSync(DB), false);
});

test('켜면 말만 저장하고, 다음부터는 늘어난 것만 더한다', { skip }, async () => {
  await setArchive({ on: true });
  assert.equal(await syncArchive(), 3); assert.equal(await syncArchive(), 0);
  assert.equal(statSync(DB).mode & 0o777, 0o600);
  const l = await listArchive(); assert.deepEqual(l.sessions.map(s => [s.id, s.project, s.title, Number(s.n)]), [['s1', 'app', '삼겹살 생겼는데 뭐 해 먹지', 3]]);
  assert.deepEqual((await archivedTurns('s1')).items.map(t => [t.role, t.text, t.branch]), [['user', '삼겹살 생겼는데 뭐 해 먹지', 'main'], ['ai', '구워 드세요', 'main'], ['user', '브랜치 바꾼 뒤', 'feat/x']]);
  assert.ok(!raw().includes('파일 내용 전체') && !raw().includes('프로그램이 부른 것'));
  // 쓰다 만 줄은 다 쓰인 뒤에 저장한다
  const l2 = line('user', '또 물어볼게'); appendFileSync(file('s1'), l2.slice(0, 40)); assert.equal(await syncArchive(), 0);
  appendFileSync(file('s1'), l2.slice(40)); assert.equal(await syncArchive(), 1);
  // Claude가 원본을 지워도 남는다. 한 쪽씩 이어 읽는다
  rmSync(file('s1')); await syncArchive();
  const p1 = await archivedTurns('s1', null, 3); assert.deepEqual(p1.items.map(t => t.text), ['구워 드세요', '브랜치 바꾼 뒤', '또 물어볼게']);
  const p0 = await archivedTurns('s1', p1.start, 3); assert.deepEqual([p0.items.map(t => t.text), p0.start], [['삼겹살 생겼는데 뭐 해 먹지'], 0]);
});

test('지우면 파일에서도 사라지고, 원본이 남아 있어도 다시 저장하지 않는다', { skip }, async () => {
  writeFileSync(file('s2'), line('user', '뱃살삼겹살비밀') + line('assistant', '운동합시다') + line('user', '남길 말'));
  const copy = readFileSync(file('s2'), 'utf8'); await syncArchive();
  assert.ok(raw().includes('뱃살삼겹살비밀'));
  const t = (await archivedTurns('s2')).items[0];
  assert.deepEqual(await removeArchived('turn', t.uuid), { sessions: 0, turns: 1 });
  assert.ok(!raw().includes('뱃살삼겹살비밀')); assert.equal((await listArchive()).sessions.find(s => s.id === 's2').title, '남길 말');
  // 세션을 갈라 만든 기록에 같은 말이 들어 있어도 안 들어온다
  writeFileSync(file('s3'), copy + line('user', '갈라진 뒤 말')); await syncArchive();
  assert.ok(!raw().includes('뱃살삼겹살비밀')); assert.equal((await archivedTurns('s3')).items.length, 3);
  assert.deepEqual(await removeArchived('session', 's2'), { sessions: 1, turns: 2 });
  appendFileSync(file('s2'), line('user', '지운 세션에 이어 한 말')); await syncArchive();
  assert.equal(await archivedTurns('s2'), null); assert.ok(!raw().includes('지운 세션에 이어 한 말'));
  assert.deepEqual(await removeArchived('project', 'app'), { sessions: 2, turns: 7 });
  for (const w of ['삼겹살', '구워 드세요', '갈라진 뒤 말', '남길 말']) assert.ok(!raw().includes(w), w);
  await assert.rejects(removeArchived('project', 'app'), /찾지 못했습니다/); await assert.rejects(removeArchived('all', 'x'));
});

test('끄면 더 저장하지 않는다. 잘못된 DB 주소는 저장하지 않는다', { skip }, async () => {
  await setArchive({ on: false }); writeFileSync(file('s9'), line('user', '끈 뒤에 한 말')); assert.equal(await syncArchive(), 0); assert.ok(!raw().includes('끈 뒤에 한 말'));
  await assert.rejects(setArchive({ on: true, db: 'mysql://x' }), /postgres/); assert.deepEqual(archiveConfig(), { on: false, db: null });
});

test('열쇠처럼 생긴 글자는 가리고, 보통 글은 그대로 둔다. 지운 워크트리도 레포 이름으로 묶는다', () => {
  const fake = ['sk-' + 'a1B2'.repeat(8), 'ghp_' + 'x9'.repeat(18), 'AKIA' + 'Q'.repeat(16)];
  for (const k of fake) assert.equal(redact(`키는 ${k} 야`), '키는 [가림] 야');
  assert.equal(redact('DB_PASSWORD=hunter2222 끝'), 'DB_PASSWORD=[가림] 끝'); assert.equal(redact('postgres://me:pass1234@localhost/db'), 'postgres://me:[가림]@localhost/db');
  for (const s of ['토큰 많이 먹는 거 아니지?', 'token을 아끼자', 'sk-는 접두사야', 'https://github.com/a/b']) assert.equal(redact(s), s);
  assert.equal(projectOf('/Users/x/orca/workspaces/dugout/gone-tree'), 'dugout'); assert.equal(projectOf('/tmp/no/app'), 'app');
});
