// 합치자고 묻기와 커밋 제목, 파일을 골라 합치기 (lib/merge.mjs, lib/worktree.mjs). AI는 부르지 않는다.   node --test
// 근거: CHANGELOG "파일이 바뀐 것만으로는 머지를 띄우지 않는다", "커밋 제목에 대화 제목을 쓰지 않는다", "뺀 파일은 이 대화에 남는다"
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-merge-')), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, HOME: join(tmp, 'home'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { takeMarks } = await import('../lib/marks.mjs');
const { askedTitle, writeTitle, titleOf, mergeView, mergeFileDiff } = await import('../lib/merge.mjs');
const W = await import('../lib/worktree.mjs'), E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs');
const { roomInfo, canMerge } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const put = (d, o) => { for (const [f, t] of Object.entries(o)) t === null ? rmSync(join(d, f)) : writeFileSync(join(d, f), t); };
const repo = () => { const d = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(d, 'init', '-q', '-b', 'main'); put(d, { 'a.txt': 'a\n', 'b.txt': 'b\n' }); git(d, 'add', '-A'); git(d, 'commit', '-qm', '✨ Feat: 처음'); return d; };
const read = (d, f) => existsSync(join(d, f)) ? readFileSync(join(d, f), 'utf8') : null;
const files = l => l.map(x => x.file).sort();
let n = 0; const wtOf = (src, opt) => W.makeWorktree(src, `m-${++n}`, opt);

test('답 끝에 적은 줄: 맨 끝에 따로 적은 것만 떼고, 본문 속에 적은 것은 그대로 둔다', () => {
  assert.deepEqual(takeMarks('다 했습니다.\n\n[[merge: ✨ Feat: 정렬 추가]]'), { text: '다 했습니다.', merge: '✨ Feat: 정렬 추가' });
  assert.deepEqual(takeMarks('바꿨어.\n[[title: 하소연]]'), { text: '바꿨어.', title: '하소연' });
  assert.deepEqual(takeMarks('둘 다.\n[[title: 하소연]]\n[[MERGE:   fix: x  ]]  \n'), { text: '둘 다.', title: '하소연', merge: 'fix: x' });
  assert.deepEqual(takeMarks('끝.\n[[merge: ]]'), { text: '끝.' }); // 제목이 없으면 묻지 않는다
  for (const t of ['그냥 답', '형식은 [[merge: 제목]] 입니다.', '[[title: 제목]]\n그리고 더 할 일이 있습니다.']) assert.deepEqual(takeMarks(t), { text: t });
});

test('AI가 적은 제목은 합치거나 되돌리거나 비우기 전까지만 쓴다', () => {
  const ask = t => ({ kind: 'ai', text: 'x', merge: { title: t } });
  assert.equal(askedTitle([]), null);
  assert.equal(askedTitle([ask('하나'), { kind: 'user', text: '더' }, ask('둘'), { kind: 'ai', text: 'y' }]), '둘');
  for (const event of ['merge', 'discard', 'cleared']) assert.equal(askedTitle([ask('하나'), { kind: 'system', event }]), null);
});

test('제목 짓기: 바뀐 내용과 커밋 형식을 그 대화의 AI에게 주고, 못 받으면 파일 이름으로 쓴다', async () => {
  const src = repo(); writeFileSync(join(src, '.gitmessage'), '# <이모지> <Type>: <제목>'); git(src, 'config', 'commit.template', '.gitmessage');
  const wt = wtOf(src), st = { title: '이전 인수인계서봤어?', members: [{ id: 'codex', cli: 'codex', model: 'gpt-6@high' }] }; put(wt.path, { 'a.txt': '정렬\n' });
  const seen = [], got = await writeTitle(st, wt, { ai: async (id, p) => { seen.push([id, p]); return { text: '네.\n{"title": "✨ Feat: 정렬 추가"}' }; } });
  assert.equal(got, '✨ Feat: 정렬 추가'); assert.equal(seen[0][0], 'codex:gpt-6'); // 다른 회사의 AI에게 코드를 넘기지 않는다
  for (const x of ['<이모지> <Type>: <제목>', '✨ Feat: 처음', 'a.txt', '+정렬']) assert.ok(seen[0][1].includes(x), x);
  assert.ok(!seen[0][1].includes(st.title));
  const { setFormat } = await import('../lib/commit-format.mjs'); setFormat({ mode: 'text', text: '[사용자형식] <제목>' }); await writeTitle(st, wt, { ai: async (id, p) => { seen.push([id, p]); return { text: '' }; } }); setFormat({ mode: 'off' });
  assert.ok(seen[1][1].includes('[사용자형식]') && !seen[1][1].includes('<이모지>')); // 설정에서 정한 형식이 프로젝트의 템플릿보다 먼저다
  for (const ai of [async () => { throw new Error('꺼짐'); }, async () => ({ text: '모르겠습니다' }), async () => ({ text: '{"title": ""}' })]) assert.equal(await writeTitle(st, wt, { ai }), ko('merge.titleOne', { file: 'a.txt' }));
  put(wt.path, { 'c.txt': 'c\n', 'd.txt': 'd\n' }); assert.equal(await writeTitle(st, wt, { ai: async () => { throw 0; } }), ko('merge.titleMany', { file: 'a.txt', n: 2 }));
});

test('목록: 1:1에서 파일이나 커밋이 있어도 상태는 그대로이고, 합칠 수 있다는 것만 안다', async () => {
  const src = repo(), { dir } = E.openRoom({ key: 'k', cwd: src, seats: [{ cli: 'claude', model: null }], title: '정렬', task: true }), st = R.loadState(dir), id = dir.split('/').pop();
  R.appendHistory(dir, R.loadHistory(dir), { kind: 'user', text: '고쳐 줘' }); R.appendHistory(dir, R.loadHistory(dir), { kind: 'ai', id: 'claude', text: '고쳤습니다' });
  const before = roomInfo(id); assert.equal(canMerge(before), false);
  put(st.cwd, { 'a.txt': 'z\n' }); const after = roomInfo(id);
  assert.deepEqual([after.status, after.files, canMerge(after)], [before.status, 1, true]); assert.notEqual(after.status, 'merge');
  assert.deepEqual([mergeView(dir, st).into, files(mergeView(dir, st).files), mergeView(dir, st).title], ['main', ['a.txt'], null]);

  // 머지 화면에서 고친 제목과 뺀 파일. 합친 뒤에도 대화가 이어지고, 뺀 것까지 다시 합쳐도 닫히지 않는다 (새 요구 R1)
  put(st.cwd, { 'b.txt': '나중에\n' });
  const r = await E.roomCommand(dir, { name: '머지', args: '', one: true, title: ' ✨ Feat:\n정렬 ', skip: ['b.txt'] }); assert.equal(r.done, true, r.text); assert.ok(!r.closed);
  assert.equal(git(src, 'log', '-1', '--format=%s'), '✨ Feat: 정렬'); assert.deepEqual([read(src, 'a.txt'), read(src, 'b.txt')], ['z\n', 'b\n']);
  const st2 = R.loadState(dir); assert.ok(!st2.worktree.done); assert.equal(read(st2.cwd, 'b.txt'), '나중에\n'); assert.deepEqual(files(W.pending(st2.worktree)), ['b.txt']);
  // AI가 적어 둔 제목이 있으면 그것을 쓴다 (AI를 부르지 않는다)
  R.appendHistory(dir, R.loadHistory(dir), { kind: 'ai', id: 'claude', text: '끝', merge: { title: '🐛 Fix: 나머지' } });
  assert.equal(await titleOf(dir, st2, st2.worktree, { ai: () => assert.fail('AI를 불렀다') }), '🐛 Fix: 나머지');
  const last = await E.roomCommand(dir, { name: '머지', args: '', one: true }); assert.deepEqual([last.done, last.closed], [true, undefined], last.text); assert.equal(git(src, 'log', '-1', '--format=%s'), '🐛 Fix: 나머지');
  const st3 = R.loadState(dir); assert.equal(st3.worktree.done, undefined); assert.ok(existsSync(st3.cwd)); assert.deepEqual([W.changes(st3.worktree), W.commitsOf(st3.worktree)], [[], 0]);
});

test('원래 폴더에서 하던 변경은 커밋하지 않고 그대로 둔다', async () => {
  const src = repo(); put(src, { 'b.txt': '사용자가 쓰던 글\n', 'memo.txt': '메모\n' });
  const { dir } = E.openRoom({ key: 'k', cwd: src, seats: [{ cli: 'claude', model: null }], title: 't', task: true }), st = R.loadState(dir); put(st.cwd, { 'a.txt': 'AI\n' });
  assert.deepEqual(W.pending(st.worktree).filter(x => x.kept).map(x => x.file).sort(), ['b.txt', 'memo.txt']);
  const r = await E.roomCommand(dir, { name: '머지', args: '', one: true, title: 'fix: a' }); assert.deepEqual([r.done, r.closed], [true, undefined], r.text);
  assert.equal(git(src, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt'); assert.deepEqual([read(src, 'b.txt'), read(src, 'memo.txt')], ['사용자가 쓰던 글\n', '메모\n']);
  assert.equal(git(src, 'status', '--porcelain'), 'M b.txt\n?? memo.txt');
  // 새 요구 R1·R2: 남은 작업 폴더에서 다시 합쳐도 사용자의 변경은 AI가 바꾼 것으로 세지 않고 커밋하지 않는다
  const next = R.loadState(dir).worktree; assert.deepEqual([W.changes(next), W.commitsOf(next)], [[], 0]);
  put(next.path, { 'c.txt': 'c\n' });
  assert.equal((await E.roomCommand(dir, { name: '머지', args: '', one: true, title: 'fix: c' })).done, true);
  assert.equal(git(src, 'show', '--name-only', '--format=', 'HEAD'), 'c.txt'); assert.equal(git(src, 'status', '--porcelain'), 'M b.txt\n?? memo.txt');
});

test('가져온 파일을 AI가 고쳤으면 AI가 바꾼 것으로 보고 커밋한다', () => {
  const src = repo(); put(src, { 'b.txt': '쓰던 글\n' }); const wt = wtOf(src); put(wt.path, { 'b.txt': '쓰던 글\nAI\n' });
  assert.deepEqual(W.keptFiles(wt), []); W.mergeWorktree(wt, 'fix: b', W.keptFiles(wt)); assert.equal(read(src, 'b.txt'), '쓰던 글\nAI\n'); assert.equal(git(src, 'status', '--porcelain'), '');
});

test('파일 빼기: 이름을 바꾼 것은 옛 이름까지 함께 빠지고, 지운 것과 새 파일도 골라 합친다', () => {
  const src = repo(), wt = wtOf(src); git(wt.path, 'mv', 'a.txt', 'a2.txt'); put(wt.path, { 'b.txt': null, 'new [1].txt': '새\n' });
  assert.deepEqual(W.pending(wt).map(x => [x.status, x.file, x.was]).sort(), [['A', 'new [1].txt', undefined], ['D', 'b.txt', undefined], ['R', 'a2.txt', 'a.txt']]);
  const r = W.mergeWorktree(wt, 'x', ['a2.txt']); assert.deepEqual([r.merged, r.into], [1, 'main']);
  assert.deepEqual([read(src, 'a.txt'), read(src, 'a2.txt'), read(src, 'b.txt'), read(src, 'new [1].txt')], ['a\n', null, null, '새\n']);
  assert.deepEqual([read(r.next.path, 'a.txt'), read(r.next.path, 'a2.txt')], [null, 'a\n']); assert.ok(W.changes(r.next).length > 0);
  const r2 = W.mergeWorktree(r.next, 'y'); assert.deepEqual([read(src, 'a.txt'), read(src, 'a2.txt')], [null, 'a\n']); assert.ok(existsSync(wt.path)); assert.deepEqual(W.changes(r2.next), []);
});

test('다 빼면 합치지 않고 워크트리도 지우지 않는다', () => {
  const src = repo(), head = git(src, 'rev-parse', 'HEAD'), wt = wtOf(src); put(wt.path, { 'a.txt': 'AI\n' });
  const r = W.mergeWorktree(wt, 'x', ['a.txt']); assert.equal(r.nothing, true); assert.ok(r.next); assert.equal(read(wt.path, 'a.txt'), 'AI\n'); assert.equal(git(src, 'rev-parse', 'HEAD'), head);
});

test('뺀 파일과 원래 브랜치에 새로 들어온 커밋이 겹쳐도 합치고, 뺀 내용은 그대로 남는다', () => {
  const src = repo(), wt = wtOf(src); put(wt.path, { 'a.txt': 'AI\n', 'b.txt': '뺀 것\n' }); put(src, { 'b.txt': '원래에서 커밋\n' }); git(src, 'commit', '-qam', 'other');
  const r = W.mergeWorktree(wt, 'x', ['b.txt']); assert.equal(read(src, 'a.txt'), 'AI\n'); assert.equal(read(src, 'b.txt'), '원래에서 커밋\n'); assert.equal(read(wt.path, 'b.txt'), '뺀 것\n'); assert.deepEqual(files(W.pending(r.next)), ['b.txt']);
});

test('옮겨 온 대화: 하던 변경을 빼고 합치면 AI가 바꾼 것으로 세지 않고, 다음에도 이어서 합친다', () => {
  const src = repo(); put(src, { 'b.txt': '하던 것\n' }); const wt = wtOf(src, { move: true }); put(wt.path, { 'a.txt': 'AI\n' });
  const r = W.mergeWorktree(wt, 'x', W.keptFiles(wt)); assert.equal(git(src, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt'); assert.equal(read(src, 'b.txt'), '하던 것\n');
  assert.deepEqual([W.changes(r.next), W.commitsOf(r.next), W.keptFiles(r.next)], [[], 0, ['b.txt']]);
  put(wt.path, { 'c.txt': 'c\n' }); assert.deepEqual(files(W.changes(r.next)), ['c.txt']);
  const r2 = W.mergeWorktree(r.next, 'y', W.keptFiles(r.next)); assert.equal(read(src, 'c.txt'), 'c\n'); assert.deepEqual(W.changes(r2.next), []); assert.equal(git(src, 'status', '--porcelain'), 'M b.txt');
});

test('머지 화면 정보와 파일별 diff: 브랜치·커밋 해시를 주고 pending에 없는 경로는 차단한다', () => {
  const src = repo(), { dir } = E.openRoom({ key: 'k', cwd: src, seats: [{ cli: 'claude', model: null }], title: 'diff', task: true }), st = R.loadState(dir);
  put(st.cwd, { 'a.txt': 'a\n수정됨\n' });
  git(st.cwd, 'add', 'a.txt'); git(st.cwd, 'commit', '-qm', '✨ Feat: a 수정');
  put(st.cwd, { 'b.txt': 'b\n바뀜\n', 'new.txt': '첫줄\n둘째줄\n' });
  const view = mergeView(dir, st);
  assert.equal(view.branch, st.worktree.branch);
  assert.equal(view.commitItems.length, 1);
  assert.equal(view.commitItems[0][1], '✨ Feat: a 수정');
  assert.match(view.commitItems[0][0], /^[0-9a-f]{7,}$/);
  assert.match(mergeFileDiff(st, 'b.txt'), /\+바뀜/);
  assert.match(mergeFileDiff(st, 'new.txt'), /\+첫줄\n\+둘째줄/);
  assert.equal(mergeFileDiff(st, 'a.txt'), ''); // 이미 커밋되어 pending에 없음
  assert.equal(mergeFileDiff(st, '../etc/passwd'), ''); // 임의 경로 차단
});
