// 대시보드 현황 계산 테스트.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-dash-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
mkdirSync(process.env.DUGOUT_ROOT);
const { ROOT, createRoom, loadState, saveState, appendHistory } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { dashboard } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
function room(id, opts, events = []) {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, ...opts });
  const h = [];
  for (const e of events) appendHistory(dir, h, e);
  return dir;
}

test('프로젝트별로 묶고 급한 상태를 위로', () => {
  const app = join(tmp, 'my-app'), blog = join(tmp, 'blog');
  for (const p of [app, blog]) { mkdirSync(p); writeFileSync(join(p, 'a.txt'), '1\n'); git(p, 'init', '-q'); git(p, 'add', '-A'); git(p, 'commit', '-qm', 'init'); }

  // blog: 끝난 토론 둘 (최근 것만 보인다)
  room('b1', { title: '옛 토론', cwd: blog }, [{ kind: 'user', text: '주제', ts: 1000 }, { kind: 'ai', id: 'claude', label: 'Claude', text: '옛 답', ts: 2000 }]);
  room('b2', { title: '새 토론', cwd: blog }, [{ kind: 'user', text: '주제' }, { kind: 'end', status: 'consensus', text: '합의', proposal: { id: 1, text: '결론 문안\n둘째 줄' } }]);

  // my-app: 일하는 중 하나 + 머지 대기 작업 하나 + 끝난 방 하나
  const w = room('a1', { title: '일하는 방', cwd: app }, [{ kind: 'user', text: '고쳐줘' }]);
  const st = loadState(w); st.status = 'running'; st.speaking = 'claude'; saveState(w, st);
  writeFileSync(join(w, 'room.lock'), String(process.pid));

  const t = room('a2', { title: '작업 방', cwd: app, mode: 'solo', with: 'codex' }, [{ kind: 'user', text: '추가해' }, { kind: 'ai', id: 'codex', label: 'Codex', text: '추가했어' }]);
  const wt = makeWorktree(app, 'a2');
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  const ts = loadState(t); ts.worktree = wt; ts.cwd = wt.path; saveState(t, ts);

  room('a3', { title: '끝난 방', cwd: app }, [{ kind: 'user', text: '질문' }, { kind: 'ai', id: 'claude', label: 'Claude', text: '답' }]);

  // 폴더 없는 방
  room('n1', { title: '잡담' }, [{ kind: 'user', text: '안녕' }]);
  // 머지까지 끝난 작업은 머지 대기가 아니다
  const d = room('a4', { title: '머지한 작업', cwd: app, mode: 'solo', with: 'codex' }, [{ kind: 'user', text: 'x' }, { kind: 'ai', id: 'codex', label: 'Codex', text: 'y' }]);
  const ds = loadState(d); ds.worktree = { ...wt, done: 'merged' }; saveState(d, ds);

  const ps = dashboard();
  assert.deepEqual(ps.map(p => p.name), ['my-app', 'blog', '작업 폴더 없음']);

  const [a, b, n] = ps;
  assert.equal(a.status, 'working');
  assert.deepEqual(a.rooms.map(r => [r.id, r.status]), [['a1', 'working'], ['a2', 'merge']]);
  assert.equal(a.total, 4);
  assert.equal(a.rooms[0].speaking, 'Claude');
  assert.ok(a.rooms[0].since);
  assert.deepEqual([a.rooms[0].reply.label, a.rooms[0].reply.text], ['지시', '고쳐줘']);
  assert.equal(a.rooms[1].files, 1);
  assert.equal(a.rooms[1].reply.text, '추가했어');
  assert.equal(basename(a.path), 'my-app');

  assert.equal(b.status, 'done');
  assert.deepEqual(b.rooms.map(r => r.id), ['b2']);
  assert.equal(b.rooms[0].reply.text, '합의 · 결론 문안');

  assert.equal(n.path, null);
  assert.deepEqual(n.rooms.map(r => r.id), ['n1']);
});
