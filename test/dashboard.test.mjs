// 대시보드 상태 계산 테스트.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-dash-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true }); // 처음 실행이 아닌 상태로 시작
const { ROOT, INDEX, createRoom, loadState, saveState, appendHistory, markSeen } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { dashboard, searchRooms } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
function room(id, opts, events = []) {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, ...opts });
  const h = [];
  for (const e of events) appendHistory(dir, h, e);
  return dir;
}
const ids = list => list.map(r => r.id);
const old = id => { const t = (Date.now() - 8 * 864e5) / 1000; utimesSync(join(INDEX, id), t, t); };

test('손댈 것만 나누고(읽었어도 AI가 마지막이면 입력 대기), 내가 이어 말한 방은 최근으로', () => {
  const app = join(tmp, 'my-app');
  mkdirSync(app); writeFileSync(join(app, 'a.txt'), '1\n'); git(app, 'init', '-q'); git(app, 'add', '-A'); git(app, 'commit', '-qm', 'init');

  room('w1', { title: '안 본 답', cwd: app, mode: 'solo', with: 'claude' }, [{ kind: 'user', text: '질문' }, { kind: 'ai', id: 'claude', label: 'Claude', text: '답\n둘째 줄' }]);
  const seen = room('s1', { title: '읽은 방', cwd: app, mode: 'solo', with: 'claude' }, [{ kind: 'user', text: '질문' }, { kind: 'ai', id: 'claude', label: 'Claude', text: '답' }]);
  markSeen(seen);
  room('r1', { title: '내가 이어 말함', cwd: app }, [{ kind: 'ai', id: 'claude', label: 'Claude', text: '답' }, { kind: 'user', text: '다음' }]);

  const w = room('k1', { title: '일하는 방', cwd: app }, [{ kind: 'user', text: '고쳐줘' }]);
  const st = loadState(w); st.status = 'running'; st.speaking = 'claude'; saveState(w, st);
  writeFileSync(join(w, 'room.lock'), String(process.pid));

  const t = room('m1', { title: '작업 방', cwd: app, mode: 'solo', with: 'codex' }, [{ kind: 'user', text: '추가해' }, { kind: 'ai', id: 'codex', label: 'Codex', text: '추가했어' }]);
  const wt = makeWorktree(app, 'm1');
  writeFileSync(join(wt.path, 'b.txt'), 'new\n');
  const ts = loadState(t); ts.worktree = wt; ts.cwd = wt.path; saveState(t, ts);
  markSeen(t); // 봤어도 머지할 게 남았으면 머지 대기

  const d = dashboard();
  assert.deepEqual(ids(d.waiting).sort(), ['s1', 'w1']);
  assert.deepEqual(ids(d.working), ['k1']);
  assert.deepEqual(ids(d.merge), ['m1']);
  assert.deepEqual(ids(d.recent), ['r1']);

  const w1 = d.waiting.find(r => r.id === 'w1');
  assert.equal(w1.projectName, 'my-app'); assert.equal(w1.unseen, true); assert.equal(d.waiting.find(r => r.id === 's1').unseen, false);
  assert.deepEqual([w1.reply.label, w1.reply.text], ['Claude', '답']);
  assert.deepEqual([d.working[0].speaking, d.working[0].reply.label, d.working[0].reply.text], ['Claude', '지시', '고쳐줘']);
  assert.equal(d.merge[0].files, 1);
  assert.equal(d.merge[0].unseen, false);
  markSeen(t, 1); // 안 봤으면 머지 대기여도 안 본 답이다 (배지로 센다)
  assert.equal(dashboard().merge[0].unseen, true);
  markSeen(t);
});

test('오래 조용한 표시는 지우되 손댈 것은 남긴다', () => {
  for (const id of ['r1', 'm1', 'w1']) old(id);
  const d = dashboard();
  assert.ok(!existsSync(join(INDEX, 'r1')), '손댈 것 없이 오래 조용한 방은 표시를 지운다');
  assert.ok(!ids(d.recent).includes('r1'));
  assert.deepEqual(ids(d.merge), ['m1']);
  assert.ok(ids(d.waiting).includes('w1'));
  // 지운 방도 검색으로는 찾는다
  assert.deepEqual(ids(searchRooms('내가 이어 말함').rooms), ['r1']);
});
