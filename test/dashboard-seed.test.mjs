// 최근에 바뀐 방 표시(.index)가 아직 없는 첫 실행.   node --test
// 데이터 폴더는 모듈을 읽을 때 정해지므로, 표시 폴더가 없는 상태는 이 파일에서만 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-seed-'));
const ROOT = process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
mkdirSync(ROOT, { recursive: true }); // .index는 만들지 않는다

// duggle을 올리기 전부터 있던 방: 파일만 바로 써서 만든다 (방에 쓸 때 남는 표시가 없다)
const DAY = 864e5, now = Date.now();
const member = { id: 'claude', cli: 'claude', label: 'Claude' };
function legacy(id, mode, events) {
  const dir = join(ROOT, id);
  mkdirSync(dir);
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 2, mode, title: id, cwd: dir, members: mode === 'solo' ? [member] : [member, { id: 'codex', cli: 'codex', label: 'Codex' }] }));
  writeFileSync(join(dir, 'history.jsonl'), events.map(e => JSON.stringify(e) + '\n').join(''));
}
const said = (kind, ago) => ({ ts: now - ago, kind, ...(kind === 'ai' ? { id: 'claude', label: 'Claude' } : {}), text: kind === 'ai' ? '답' : '질문' });
legacy('answered-yesterday', 'solo', [said('user', DAY + 1000), said('ai', DAY)]);       // 어제 답이 온 1:1 방
legacy('debate-last-week', 'debate', [said('ai', 3 * DAY + 1000), said('user', 3 * DAY)]); // 사흘 전에 끝난 토론
legacy('debate-last-month', 'debate', [said('ai', 30 * DAY + 1000), said('user', 30 * DAY)]); // 한 달 전에 끝난 토론
mkdirSync(join(ROOT, 'uploads')); // 방이 아닌 폴더

const { indexedRooms, dashboard, roomInfo } = await import('../lib/dashboard.mjs');
const { INDEX } = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const ids = list => list.map(r => r.id);

test('표시가 없는 첫 실행에는 있던 방 전체로 표시를 만들고, 그때까지의 답은 본 것으로 친다', () => {
  // [L1·EP] [ST] 표시 없음 → 한 번 전체를 훑어 만든다. 켜기 전부터 있던 답이 한꺼번에 안 본 답으로 뜨지 않는다
  assert.deepEqual(ids(indexedRooms()), ['answered-yesterday', 'debate-last-week']);
  assert.ok(existsSync(INDEX));
  const r = roomInfo('answered-yesterday');
  assert.deepEqual([r.status, r.unseen], ['waiting', false], '입력 대기에는 남고 안 본 답 표시만 없다');
});
test('첫 실행에 만든 표시 중 오래 조용한 끝난 방의 것은 바로 지우고, 방이 아닌 폴더에는 표시를 만들지 않는다', () => {
  // [L3·Neg] [Inv] 표시 수 = 최근 활동량
  const d = dashboard();
  assert.deepEqual(ids(d.waiting), ['answered-yesterday']);
  assert.deepEqual(ids(d.recent), ['debate-last-week']);
  assert.deepEqual(readdirSync(INDEX).sort(), ['answered-yesterday', 'debate-last-week']);
  assert.ok(existsSync(join(ROOT, 'debate-last-month', 'history.jsonl')), '방 자체는 그대로다');
});
test('표시가 만들어진 뒤에는 전체 방을 다시 훑지 않는다', () => {
  // [L3·Neg] AGENTS: 어딘가 전체 방을 훑고 있으면 안 된다. 표시 없이 생긴 방은 검색으로만 나온다
  indexedRooms();
  legacy('copied-in-later', 'solo', [said('user', 2000), said('ai', 1000)]);
  assert.ok(!ids(indexedRooms()).includes('copied-in-later'));
  assert.ok(!readdirSync(INDEX).includes('copied-in-later'));
});
