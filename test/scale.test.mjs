// 방이 많아도 대시보드가 하는 일이 늘지 않는지.   node --test
// 조용한 방 1만 개 + 손댈 방 3개. 대시보드는 최근 바뀐 방 표시만 읽어야 한다 (전체를 훑으면 수백 ms~초가 걸린다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-scale-'));
process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const { ROOT, INDEX, createRoom, appendHistory } = await import('../lib/room.mjs');
const { dashboard, searchRooms } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const N = 10_000;

test(`방 ${N.toLocaleString()}개에서도 대시보드는 손댈 방만 읽는다`, () => {
  // 오래전에 끝난 방: 파일만 바로 써서 만든다 (방에 쓸 때 남는 표시가 없다 = 지난 7일 동안 바뀐 적 없는 방)
  const state = { version: 2, mode: 'debate', title: null, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }] };
  const line = JSON.stringify({ ts: 1, kind: 'ai', id: 'claude', label: 'Claude', text: '옛 답' }) + '\n';
  for (let i = 0; i < N; i++) {
    const dir = join(ROOT, `old-${i}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...state, title: `옛 토론 ${i}`, cwd: dir }));
    writeFileSync(join(dir, 'history.jsonl'), line);
    writeFileSync(join(dir, 'seen'), '2');
  }
  for (const id of ['a', 'b', 'c']) {
    const dir = join(ROOT, id);
    createRoom(dir, { cwd: dir, title: `새 방 ${id}`, mode: 'solo', with: 'claude' });
    appendHistory(dir, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '새 답' });
  }

  dashboard(); // 첫 호출 (모듈 준비)
  const t0 = performance.now();
  const d = dashboard();
  const ms = performance.now() - t0;
  assert.deepEqual(d.waiting.map(r => r.id).sort(), ['a', 'b', 'c']);
  assert.equal(d.recent.length, 0);
  assert.ok(ms < 50, `대시보드 ${ms.toFixed(1)}ms: 전체 방을 훑고 있다`);

  // 검색은 전체를 보고, 결과는 끊어서 준다
  const s = searchRooms('옛 토론 99');
  assert.equal(s.total, Array.from({ length: N }, (_, i) => String(i)).filter(x => x.includes('99')).length);
  assert.equal(s.rooms.length, 30);
  assert.equal(searchRooms('옛 토론 9999').rooms[0].id, 'old-9999');
  // [Inv] 검색으로 전체를 훑은 뒤에도 최근에 바뀐 방 표시는 손댈 방 셋뿐이다 (훑은 방이 대시보드에 딸려 들어오지 않는다)
  assert.deepEqual(readdirSync(INDEX).sort(), ['a', 'b', 'c']);
});
