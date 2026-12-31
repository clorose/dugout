// 지난 대화 DB: lycao 채팅의 사본, 본문 검색, 지운 글 정리, 예전 모양 바꾸기, 많이 쌓여도 색인을 타는지.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, renameSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-arr-')), root = join(tmp, 'root');
process.env.LYCAO_ROOT = root; process.env.DUGOUT_ROOT = root; process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex'); process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); process.env.HOME = tmp;
const A = await import('../lib/archive.mjs'), { keepPast } = await import('../lib/past.mjs'), { saveState } = await import('../lib/room.mjs');
test.after(async () => { await A.closeArchive(); rmSync(tmp, { recursive: true, force: true }); });

let clock = 1.79e12;
async function fresh() { await A.closeArchive(); rmSync(root, { recursive: true, force: true }); rmSync(join(tmp, 'claude'), { recursive: true, force: true }); mkdirSync(root, { recursive: true }); }
const line = (kind, text, o = {}) => JSON.stringify({ ts: clock += 1000, kind, text, ...o }) + '\n';
function room(id, ...lines) { const dir = join(root, id); mkdirSync(dir, { recursive: true }); saveState(dir, { version: 2, mode: 'solo', title: `제목 ${id}`, cwd: dir, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }] }); writeFileSync(join(dir, 'history.jsonl'), lines.join('')); return dir; }
const add = (dir, ...l) => appendFileSync(join(dir, 'history.jsonl'), l.join(''));
const find = async q => (await A.searchArchive({ q })).items, where = async q => (await find(q)).map(x => x.room ?? x.arch);
const raw = () => readdirSync(root).filter(f => f.startsWith('archive.db')).map(f => readFileSync(join(root, f), 'utf8')).join('');

test('저장을 켜면 lycao 채팅의 말만 옮기고 본문으로 찾는다. 목록에는 넣지 않는다', async () => {
  await fresh(); const dir = room('a', line('user', '결제를 어떻게 붙일까'), line('ai', 'Stripe webhook부터 만들겠습니다', { steps: [{ think: '속으로한생각' }] }), line('system', '알림글자', { event: 'merge' }), line('system', '', { event: 'did', steps: [{ text: '중단전까지한말' }, { tool: 'run', what: '명령글자' }] }));
  assert.equal(await A.syncArchive(), 0); assert.equal(existsSync(join(root, 'archive.db')), false); assert.deepEqual(await find('결제'), []); // 꺼져 있으면 DB도 만들지 않는다
  await A.setArchive({ on: true }); assert.equal(await A.syncArchive(), 3); assert.equal(await A.syncArchive(), 0);
  for (const q of ['결제', '결제를', '결', '제를', 'stripe', 'web', 'STRIPE 만들', '중단전까지']) assert.deepEqual(await where(q), ['a'], q);
  for (const q of ['결재', '속으로한생각', '알림글자', '명령글자', 'hook', '"', '*', 'OR', '결제 없는말']) assert.deepEqual(await where(q), [], q);
  assert.deepEqual((await find('결제'))[0].cut.filter(c => c.hit).map(c => c.t), ['결제']);
  assert.deepEqual((await A.listArchive()).sessions, []); assert.equal((await A.listArchive()).total, 0);
  add(dir, line('user', '환불도 넣어')); assert.equal(await A.syncArchive(), 1); assert.deepEqual(await where('환불'), ['a']);
});

test('채팅을 지우면 저장을 꺼 두었어도 사본이 파일에서 사라지고, 되살리면 다시 찾아진다', async () => {
  await fresh(); await A.setArchive({ on: true }); room('keep', line('user', '남을글 secretkeep')); const dir = room('gone', line('user', '사라질비밀 zqxsecret')); await A.syncArchive(); assert.ok(raw().includes('사라질비밀') && raw().includes('zqxsecret'));
  mkdirSync(join(root, '.trash')); renameSync(dir, join(root, '.trash', 'gone')); assert.deepEqual(await where('zqxsecret'), []); // 옮기기 전에도 안 나온다
  await A.setArchive({ on: false }); await A.syncArchive(); assert.equal(await A.cleanArchive(), true);
  for (const w of ['사라질비밀', 'zqxsecret', '사라']) assert.ok(!raw().includes(w), w); // 원문과 검색 색인의 낱말 모두
  assert.deepEqual(await where('남을글'), ['keep']);
  renameSync(join(root, '.trash', 'gone'), dir); await A.setArchive({ on: true }); await A.syncArchive(); assert.deepEqual(await where('zqxsecret'), ['gone']);
});

test('/clear 앞의 말은 비운 대화에서 찾고, 거기서 지우면 다시 찾아지지 않는다', async () => {
  await fresh(); await A.setArchive({ on: true }); const dir = room('c', line('user', '앞대화질문'), line('ai', '앞대화답변')); await A.syncArchive(); assert.deepEqual(await where('앞대화질문'), ['c']);
  add(dir, line('user', '/clear'), line('system', '', { event: 'cleared' }), line('user', '뒤대화질문')); keepPast(dir); await A.syncArchive();
  const [hit] = await find('앞대화질문'); assert.match(hit.arch, /^past:c-/); assert.equal((await find('앞대화질문')).length, 1); assert.deepEqual(await where('뒤대화질문'), ['c']);
  assert.ok((await A.archivedTurns(hit.arch, null, 40, { around: hit.uuid })).items.some(t => t.uuid === hit.uuid));
  await A.removeArchived('turn', hit.uuid); assert.deepEqual(await find('앞대화질문'), []); await A.syncArchive(); assert.deepEqual(await find('앞대화질문'), []); assert.equal((await find('앞대화답변')).length, 1);
  await A.removeArchived('session', hit.arch); assert.deepEqual(await find('앞대화답변'), []); await A.cleanArchive(); assert.ok(!raw().includes('앞대화'));
});

test('채팅끼리 묻고 답한 것은 한 번만 두고, 두 채팅을 모두 지워야 사라진다', async () => {
  await fresh(); await A.setArchive({ on: true }); const wake = '[lycao] 답이 왔습니다 q1', ask = { id: 'q1', text: '근거가물음', answer: '근거는답변', at: clock, doneAt: clock + 5, state: 'done' };
  const from = room('from', line('user', '물어봐'), line('user', `${wake}\n근거는답변`)), to = room('to', line('user', '다른 일'));
  writeFileSync(join(from, 'asks.json'), JSON.stringify([{ ...ask, out: true, wake }])); writeFileSync(join(to, 'asks.json'), JSON.stringify([ask])); await A.syncArchive();
  assert.equal((await find('근거는답변')).length, 1); assert.equal((await find('근거가물음')).length, 1);
  rmSync(from, { recursive: true }); await A.syncArchive(); assert.deepEqual(await where('근거는답변'), ['to']);
  rmSync(to, { recursive: true }); await A.syncArchive(); await A.cleanArchive(); assert.ok(!raw().includes('근거는답변'));
});

test('정리를 못 하고 꺼졌으면 다음에 열 때 이어서 하고, 정리하는 동안에도 목록이 열린다', async () => {
  await fresh(); await A.setArchive({ on: true }); room('big', ...Array.from({ length: 3000 }, (_, i) => line('user', `채움 ${i} ${'가나다라 '.repeat(200)}`))); const dir = room('x', line('user', '꺼지기전비밀')); await A.syncArchive();
  rmSync(dir, { recursive: true }); await A.syncArchive(); await A.closeArchive(); // 정리하기 전에 꺼졌다
  const left = () => { const d = new DatabaseSync(join(root, 'archive.db'), { readOnly: true }); try { return d.prepare('SELECT COUNT(*) AS n FROM dugout_todo').get().n; } finally { d.close(); } };
  assert.equal(left(), 1); await A.listArchive();
  let done = false; const order = [], cleaning = A.cleanArchive().then(() => { done = true; order.push('정리'); }); while (!done && order.length < 3) { await A.searchArchive({ q: '채움' }); if (!done) order.push('읽기'); } await cleaning;
  assert.equal(order[0], '읽기'); assert.equal(left(), 0); assert.ok(!raw().includes('꺼지기전비밀'));
});

test('예전 DB를 열면 저장한 말을 그대로 옮기고 찾을 수 있게 한다', async () => {
  await fresh(); const d = new DatabaseSync(join(root, 'archive.db'));
  d.exec("CREATE TABLE dugout_sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, cwd TEXT, title TEXT, named INTEGER NOT NULL DEFAULT 0, first_at BIGINT, last_at BIGINT); CREATE TABLE dugout_turns (session TEXT NOT NULL, uuid TEXT NOT NULL, pos BIGINT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, ts BIGINT, branch TEXT, cwd TEXT, images INTEGER, PRIMARY KEY (session, uuid)); CREATE INDEX dugout_turns_pos ON dugout_turns (session, pos); CREATE TABLE dugout_files (session TEXT PRIMARY KEY, pos BIGINT NOT NULL, skip INTEGER NOT NULL DEFAULT 0); CREATE TABLE dugout_deleted (id TEXT PRIMARY KEY); INSERT INTO dugout_sessions VALUES ('s', 'app', '/p/app', '옛 대화', 0, 1, NULL)");
  const put = d.prepare("INSERT INTO dugout_turns VALUES ('s', ?, ?, 'user', ?, ?, NULL, NULL, NULL)"); for (let i = 0; i < 1500; i++) put.run(`u${i}`, i, `옛날말 ${i}`, i % 3 ? 1.7e12 : null); d.close(); // 같은 순간의 말이 1000개, 때를 모르는 말이 500개
  const l = await A.listArchive(); assert.deepEqual([l.error, l.total, l.sessions[0]?.n], [null, 1, 1500]);
  assert.deepEqual((await A.archivedTurns('s', null, 2)).items.map(t => t.text), ['옛날말 1498', '옛날말 1499']);
  let n = 0, before = null; do { const r = await A.searchArchive({ q: '옛날말', before, limit: 400 }); n += r.items.length; before = r.next; } while (before); assert.equal(n, 1500);
  assert.equal(await A.cleanArchive(), true); assert.equal((await A.searchArchive({ q: '옛날' })).items.length, 20);
});

test('목록은 한 쪽씩 이어 읽어도 빠지거나 겹치지 않는다', async () => {
  await fresh(); await A.setArchive({ on: true }); const dir = join(tmp, 'claude', 'projects', 'p'); mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 7; i++) writeFileSync(join(dir, `s${i}.jsonl`), JSON.stringify({ type: 'user', uuid: `u${i}`, timestamp: new Date(1.7e12 + (i >> 1) * 1000).toISOString(), cwd: '/p/app', entrypoint: 'cli', message: { role: 'user', content: `말 ${i}` } }) + '\n'); // 끝난 때가 같은 것도 있다
  await A.syncArchive(); const got = []; let before = null; for (let k = 0; k < 9; k++) { const r = await A.listArchive({ limit: 2, before }); if (!r.sessions.length) break; assert.equal(r.total, 7); got.push(...r.sessions.map(s => s.id)); const x = r.sessions.at(-1); before = { at: x.last_at, id: x.id }; }
  assert.deepEqual(got, ['s6', 's5', 's4', 's3', 's2', 's1', 's0']);
});

// 데이터가 적으면 전체를 훑어도 빨라서 시간으로는 알 수 없다. SQLite가 어떻게 읽을지를 본다
test('목록·열기·지우기·검색은 표 전체를 훑거나 다시 정렬하지 않는다', async () => {
  await fresh(); await A.setArchive({ on: true }); await A.closeArchive(); const d = new DatabaseSync(join(root, 'archive.db'), { readOnly: true }), plan = q => d.prepare(`EXPLAIN QUERY PLAN ${q}`).all().map(r => r.detail).join('\n');
  const b = { at: 1, id: 'x' }, src = ['archive.mjs', 'archive-rooms.mjs'].map(f => readFileSync(new URL(`../lib/${f}`, import.meta.url), 'utf8')).join('\n');
  const list = [{}, { project: 'a' }, { before: b }, { project: 'a', before: b }].map(o => A.QUERIES('sqlite', o).list), all = [...list, A.QUERIES('sqlite').find, A.QUERIES('sqlite', { before: 1 }).find, 'SELECT * FROM dugout_turns WHERE session = ? AND pos < ? ORDER BY pos DESC LIMIT ?', 'DELETE FROM dugout_turns WHERE uuid = ?', 'DELETE FROM dugout_turns WHERE session = ?', 'SELECT ask FROM dugout_asks WHERE room = ?'];
  for (const q of all) { const p = plan(q); assert.ok(!/SCAN (s|t|dugout_\w+)\b(?! (VIRTUAL|USING))/.test(p) && !/TEMP B-TREE/.test(p), `${q}\n${p}`); }
  assert.match(plan(A.QUERIES('sqlite').projects), /COVERING INDEX/); assert.ok(src.includes('DELETE FROM dugout_turns WHERE uuid = ?')); d.close();
});
