// /clear로 비운 앞 대화를 따로 남기고(lib/past.mjs) 지난 대화에서 보고 지우기
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'dg-past-')); process.env.LYCAO_ROOT = root; process.env.DUGOUT_CLAUDE_DIR = join(root, 'no');
const { saveState, loadHistory } = await import('../lib/room.mjs'), P = await import('../lib/past.mjs'), A = await import('../lib/archive.mjs');
const IMG = n => `${String(n).repeat(16)}.png`, U = (ts, text) => ({ kind: 'user', ts, text }), AI = (ts, text, x) => ({ kind: 'ai', ts, id: 'claude', label: 'Claude', text, took: 3, usage: { input: 100, cached: 10, output: 5 }, ...x }), CL = ts => ({ kind: 'system', event: 'cleared', ts, text: '새 대화' });
function room(id, history, cwd = join(root, id)) {
  const dir = join(root, id); mkdirSync(join(dir, 'shown'), { recursive: true });
  saveState(dir, { mode: 'solo', title: `방 ${id}`, cwd, status: 'idle', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }] }); writeFileSync(join(dir, 'history.jsonl'), history.map(e => JSON.stringify(e) + '\n').join(''));
  for (const n of [1, 2]) writeFileSync(join(dir, 'shown', IMG(n)), `그림${n}`);
  return dir;
}
const allText = d => readdirSync(d, { withFileTypes: true }).map(f => f.isDirectory() ? allText(join(d, f.name)) : readFileSync(join(d, f.name), 'utf8')).join('');

test('두 번 비운 옛 채널은 대화마다 파일 하나로 나뉘고, 채널에는 마지막 비운 뒤만 남는다. 누적 토큰과 쓰는 그림은 남는다', async () => {
  const dir = room('a', [U(1, '하나'), AI(2, '답1', { vis: { 'x.png': IMG(1) } }), U(3, '/clear'), CL(4), U(5, '둘'), AI(6, '답2', { steps: [{ tool: 'run', what: 'ls' }], vis: { 'y.png': IMG(2) } }), CL(7), U(8, '셋'), AI(9, '답3', { vis: { 'y.png': IMG(2) } })]);
  const rest = P.keepPast(dir); assert.deepEqual(rest, loadHistory(dir)); assert.deepEqual(rest.map(e => e.text), ['새 대화', '셋', '답3']); assert.deepEqual(rest[0].used, { input: 200, cached: 20, output: 10 });
  assert.deepEqual(readdirSync(join(dir, 'shown')), [IMG(2)]);
  const l = P.listPast().sort((x, y) => x.first_at - y.first_at); assert.deepEqual(l.map(x => [x.title, x.n, x.room]), [['하나', 2, '방 a'], ['둘', 2, '방 a']]);
  assert.deepEqual(P.pastTurns(l[0].id).items.map(x => x.text), ['하나', '답1']); assert.deepEqual(P.pastTurns(l[1].id).items.map(x => x.role), ['user', 'tool', 'ai']);
  assert.ok(existsSync(join(P.pastShown(l[1].id), 'shown', IMG(2)))); assert.deepEqual(P.keepPast(dir), rest); assert.equal(P.listPast().length, 2); // 다시 해도 그대로
});
test('지난 대화 목록: 저장이 꺼져 있어도 나오고, 프로젝트로 거르고, 한 쪽씩 읽는다', async () => {
  const dir = room('b', [...Array.from({ length: 45 }, (_, i) => [U(100 + i * 2, `말${i}`), AI(101 + i * 2, `답${i}`)]).flat(), CL(300)], tmpdir()); P.keepPast(dir);
  const all = await A.listArchive(), name = all.sessions[0].project; assert.deepEqual([all.on, all.saved, all.total, all.sessions[0].title], [false, 0, 3, '말0']); assert.equal(all.projects.reduce((n, p) => n + p.n, 0), 3);
  assert.equal((await A.listArchive({ project: name })).total, 1); assert.equal((await A.listArchive({ limit: 1 })).sessions.length, 1); assert.equal(existsSync(join(root, 'archive.db')), false);
  const id = all.sessions[0].id, a = await A.archivedTurns(id), b = await A.archivedTurns(id, a.start), c = await A.archivedTurns(id, b.start);
  assert.deepEqual([a.items.length, b.items.length, c.items.length, c.start], [40, 40, 10, 0]); assert.deepEqual([...c.items, ...b.items, ...a.items].map(x => x.text).slice(0, 3), ['말0', '답0', '말1']);
});
test('답하는 도중에 띄운 그림도 함께 옮기고, 대화를 지우면 그 그림도 지운다', async () => {
  const dir = room('mid', [U(1, '하나'), AI(2, '답', { steps: [{ text: '도중', vis: { 'x.png': IMG(1) } }] }), CL(3), U(4, '둘'), AI(5, '답2', { steps: [{ text: '도중2', vis: { 'y.png': IMG(2) } }] })]); P.keepPast(dir);
  const x = P.listPast().find(x => x.room === '방 mid'), d = P.pastShown(x.id); assert.deepEqual([existsSync(join(d, 'shown', IMG(1))), existsSync(join(dir, 'shown', IMG(1))), existsSync(join(dir, 'shown', IMG(2)))], [true, false, true]);
  await A.removeArchived('session', x.id); assert.equal(existsSync(d), false);
});
test('지우면 파일에 글자가 남지 않는다: 말 하나, 대화 하나, 프로젝트. 엉뚱한 번호는 거절한다', async () => {
  const dir = room('c', [U(1, '비밀은 파랑'), AI(2, '초록 답', { vis: { 'x.png': IMG(1) } }), U(3, '보라'), AI(4, '남는 답'), CL(5)]); P.keepPast(dir);
  const x = P.listPast().find(x => x.room === '방 c'), d = P.pastShown(x.id), it = P.pastTurns(x.id).items;
  await A.removeArchived('turn', it[0].uuid); await A.removeArchived('turn', it[1].uuid); assert.doesNotMatch(allText(d), /파랑|초록|그림1/);
  assert.deepEqual(P.pastTurns(x.id).items.map(t => [t.text, t.uuid]), [['보라', it[2].uuid], ['남는 답', it[3].uuid]]); assert.deepEqual([P.listPast().find(y => y.id === x.id).title, P.pastTurns(x.id).start], ['보라', 0]);
  await A.removeArchived('session', x.id); assert.equal(existsSync(d), false); assert.equal(await A.archivedTurns(x.id), null);
  const p = (await A.listArchive()).projects[0]; assert.equal((await A.removeArchived('project', p.name)).sessions, p.n); assert.equal((await A.listArchive({ project: p.name })).total, 0);
  for (const id of ['past:', 'past:../a', 'past:..', 'past:a/b', 'past:없음']) { await assert.rejects(A.removeArchived('session', id), id); assert.equal(await A.archivedTurns(id), null, id); } assert.ok(existsSync(join(root, 'a', 'history.jsonl')));
});
