// 삭제한 방 휴지통: 옮기기, 목록, 복구, 영구 삭제, 30일 뒤 자동 정리.   node --test
// 근거: README "삭제한 방은 ~/.duggle/.trash/로 옮겨지고 30일 뒤 서버가 지운다 … [복구]·[영구 삭제]·[휴지통 비우기]",
//       ARCHITECTURE lib/trash.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// lib/room.mjs가 불러올 때 실제 홈의 데이터 폴더를 보지 않게, 불러오기 전에 임시 폴더를 넣는다 (함수에는 root를 따로 넘긴다)
const base = mkdtempSync(join(tmpdir(), 'duggle-trash-env-'));
process.env.DUGGLE_ROOT = base; process.env.DUGOUT_ROOT = base;
const { trashRoom, listTrash, restoreTrash, deleteTrash, emptyTrash, purgeTrash } = await import('../lib/trash.mjs');
test.after(() => rmSync(base, { recursive: true, force: true }));

const DAY = 24 * 60 * 60 * 1000, DAYS = 30; // README: 30일 뒤 지운다 (구현 상수를 가져다 쓰지 않는다)
const T0 = Date.UTC(2026, 0, 10, 3, 0, 0);

function makeRoom(root, id, title = '테스트 방', cwd = '/tmp/my-app') {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    version: 2, mode: 'solo', title, cwd,
    members: [{ id: 'claude', cli: 'claude', label: 'Claude' }],
  }));
  mkdirSync(join(root, '.index'), { recursive: true });
  writeFileSync(join(root, '.index', id), '');
  return dir;
}
// 테스트마다 자기 임시 ROOT를 쓴다
async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'duggle-trash-'));
  try { return await fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
// 휴지통에 든 것처럼 만든다: deletedAt이 글자면 그대로 쓰고, null이면 파일을 두지 않는다
function inTrash(root, id, deletedAt, state = { title: id, members: [] }) {
  const d = join(root, '.trash', id);
  mkdirSync(d, { recursive: true });
  if (state) writeFileSync(join(d, 'state.json'), JSON.stringify(state));
  if (deletedAt !== null) writeFileSync(join(d, 'deleted-at'), String(deletedAt));
  return d;
}
const trashed = root => existsSync(join(root, '.trash')) ? readdirSync(join(root, '.trash')).sort() : [];

// ---------- 삭제 → 목록 → 복구 ----------
// [L1·EP]
test('trashRoom → listTrash → restoreTrash 왕복 동작', () => withRoot(async root => {
  makeRoom(root, 'room-a', '로그인 버그 수정', '/tmp/web-app');
  await trashRoom('room-a', root);
  assert.equal(existsSync(join(root, 'room-a')), false);
  assert.equal(existsSync(join(root, '.index', 'room-a')), false);

  const items = listTrash(root);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'room-a');
  assert.equal(items[0].title, '로그인 버그 수정');
  assert.equal(items[0].projectName, 'web-app');
  assert.equal(items[0].daysLeft, DAYS);

  const res = restoreTrash('room-a', root);
  assert.equal(res.ok, true);
  assert.equal(res.id, 'room-a');
  assert.equal(existsSync(join(root, 'room-a', 'state.json')), true);
  assert.equal(existsSync(join(root, 'room-a', 'deleted-at')), false);
  assert.equal(existsSync(join(root, '.index', 'room-a')), true);
  assert.equal(listTrash(root).length, 0);
}));

// [Seq][Inv] 지웠다 되살리기를 되풀이해도 대화 기록은 그대로다
test('삭제와 복구를 두 번 되풀이해도 방의 대화 기록이 그대로다', () => withRoot(async root => {
  const dir = makeRoom(root, 'room-keep', '기록 보존'), history = '{"kind":"user","text":"캐시 만료는 5분으로"}\n{"kind":"ai","text":"그렇게 하죠"}\n';
  writeFileSync(join(dir, 'history.jsonl'), history);
  for (let i = 0; i < 2; i++) {
    await trashRoom('room-keep', root);
    assert.equal(readFileSync(join(root, '.trash', 'room-keep', 'history.jsonl'), 'utf8'), history);
    assert.equal(restoreTrash('room-keep', root).id, 'room-keep');
    assert.equal(readFileSync(join(dir, 'history.jsonl'), 'utf8'), history);
    assert.deepEqual(trashed(root), []);
  }
}));

// [L2·EP] 같은 이름 방을 두 번 지워도 앞서 지운 것을 덮어쓰지 않는다
test('trashRoom: 휴지통에 같은 이름이 있으면 번호를 붙여 둘 다 둔다', () => withRoot(async root => {
  makeRoom(root, 'room-dup', '먼저 지운 방'); const a = await trashRoom('room-dup', root);
  makeRoom(root, 'room-dup', '나중에 지운 방'); const b = await trashRoom('room-dup', root);
  assert.deepEqual([a.id, b.id], ['room-dup', 'room-dup-2']);
  assert.deepEqual(listTrash(root).map(x => [x.id, x.title]).sort(), [['room-dup', '먼저 지운 방'], ['room-dup-2', '나중에 지운 방']]);
}));

// [L3·Neg] 경로를 벗어나는 방 ID는 받지 않고, 아무것도 옮기지 않는다
test('trashRoom: 잘못된 방 ID는 거절하고 아무것도 옮기지 않는다', async t => {
  for (const id of ['../room-a', 'room-a/..', 'a/b', '..', 'room..a', '', ' ', null, undefined, 42]) {
    await t.test(`ID: ${JSON.stringify(id) ?? 'undefined'}`, () => withRoot(async root => {
      makeRoom(root, 'room-a');
      await assert.rejects(trashRoom(id, root), /잘못된 방 ID/);
      assert.equal(existsSync(join(root, 'room-a', 'state.json')), true);
      assert.deepEqual(trashed(root), []);
    }));
  }
});

// [L2·EP·invalid] 없는 방
test('trashRoom: 없는 방은 거절한다', () => withRoot(async root => {
  await assert.rejects(trashRoom('no-such-room', root), /방을 찾을 수 없습니다/);
  assert.deepEqual(trashed(root), []);
}));

// [ST] 토론 중인 방: 멈추라고 알리고(SIGINT), 프로세스가 끝난 뒤에 옮긴다. lock에는 이 테스트가 띄운 더미 프로세스만 쓴다
const dummy = code => new Promise((ok, no) => {
  const c = spawn(process.execPath, ['-e', `${code};console.log('ready');setInterval(()=>{},1000)`], { stdio: ['ignore', 'pipe', 'ignore'] });
  c.once('error', no); c.stdout.once('data', () => ok(c));
});
test('trashRoom: 토론 중인 방은 프로세스를 멈춘 뒤에 옮긴다', { timeout: 15000 }, () => withRoot(async root => {
  const dir = makeRoom(root, 'room-run'), child = await dummy(''), gone = new Promise(r => child.once('exit', (code, sig) => r(sig)));
  try {
    writeFileSync(join(dir, 'room.lock'), String(child.pid));
    assert.deepEqual(await trashRoom('room-run', root), { ok: true, id: 'room-run' });
    assert.equal(await gone, 'SIGINT');
    assert.equal(existsSync(dir), false); assert.deepEqual(trashed(root), ['room-run']);
  } finally { child.kill('SIGKILL'); await gone; }
}));
// [ST][L3·Neg] 멈추지 않는 토론: 기록을 쓰는 중일 수 있으니 옮기지 않는다 (약 10초 기다린다)
test('trashRoom: 프로세스가 멈추지 않으면 거절하고 방을 그대로 둔다', { timeout: 30000 }, () => withRoot(async root => {
  const dir = makeRoom(root, 'room-stuck'), child = await dummy("process.on('SIGINT',()=>{})"), gone = new Promise(r => child.once('exit', r));
  try {
    writeFileSync(join(dir, 'room.lock'), String(child.pid));
    await assert.rejects(trashRoom('room-stuck', root), /멈추지 않습니다/);
    assert.equal(existsSync(join(dir, 'state.json')), true);
    assert.equal(existsSync(join(root, '.index', 'room-stuck')), true);
    assert.deepEqual(trashed(root), []);
    assert.doesNotThrow(() => process.kill(child.pid, 0)); // 강제로 죽이지는 않는다
  } finally { child.kill('SIGKILL'); await gone; }
  assert.throws(() => process.kill(child.pid, 0)); // 이 테스트가 띄운 프로세스가 남지 않았다
}));

// ---------- 목록 ----------
// [L2·BV] 남은 날: 지운 순간 30일, 30일이 되면 0일, 그 뒤로도 음수가 되지 않는다
test('listTrash: 남은 날은 30일에서 줄어 0에서 멈춘다', () => withRoot(root => {
  inTrash(root, 'room-a', T0);
  for (const [after, left] of [[0, 30], [1, 30], [DAY, 29], [29 * DAY, 1], [29 * DAY + 1, 1], [30 * DAY, 0], [31 * DAY, 0]]) {
    const [x] = listTrash(root, T0 + after);
    assert.equal(x.daysLeft, left, `지운 뒤 ${after}ms`);
    assert.equal(x.deletedAt, T0); assert.equal(x.expiresAt, T0 + DAYS * DAY);
  }
}));

// [L1·EP] [Assumption] 순서는 문서에 없다. 최근에 지운 것이 위다
test('listTrash: 최근에 지운 방이 먼저 나온다', () => withRoot(root => {
  inTrash(root, 'old', T0); inTrash(root, 'new', T0 + 2 * DAY); inTrash(root, 'mid', T0 + DAY);
  assert.deepEqual(listTrash(root, T0 + 3 * DAY).map(x => x.id), ['new', 'mid', 'old']);
}));

// [L2·EP] 방 정보나 삭제 시각을 못 읽어도 목록에서 빠지지 않는다 (복구·삭제할 수 있어야 한다). 폴더가 아닌 것은 방이 아니다
test('listTrash: 정보가 없는 방도 폴더 이름으로 보여 주고, 폴더가 아닌 것은 뺀다', () => withRoot(root => {
  const d = inTrash(root, 'bare-room', null, null), at = new Date(T0);
  utimesSync(d, at, at);
  writeFileSync(join(root, '.trash', '.DS_Store'), 'x');
  const items = listTrash(root, T0 + DAY);
  assert.deepEqual(items.map(x => x.id), ['bare-room']);
  assert.equal(items[0].title, 'bare-room'); assert.deepEqual(items[0].members, []);
  assert.equal(items[0].deletedAt, T0); assert.equal(items[0].daysLeft, 29);
}));

// [L3·Neg] 작업 폴더 없이 만든 방(방 폴더가 cwd)은 프로젝트가 없다
test('listTrash: 작업 폴더 없이 만든 방은 프로젝트를 보여 주지 않는다', () => withRoot(async root => {
  makeRoom(root, 'room-nocwd', '폴더 없는 토론', join(root, 'room-nocwd'));
  await trashRoom('room-nocwd', root);
  const [x] = listTrash(root);
  assert.equal(x.projectName, null); assert.equal(x.cwd, null);
}));

test('listTrash: 휴지통이 없으면 빈 목록이다', () => withRoot(root => assert.deepEqual(listTrash(root), [])));

// ---------- 복구 ----------
// [L2·EP]
test('restoreTrash: 같은 이름 방이 이미 있으면 번호를 붙여 복구한다', () => withRoot(async root => {
  makeRoom(root, 'room-dup', '예전 방');
  await trashRoom('room-dup', root);
  makeRoom(root, 'room-dup', '새 방');

  const res = restoreTrash('room-dup', root);
  assert.equal(res.id, 'room-dup-2');
  assert.equal(existsSync(join(root, 'room-dup-2', 'state.json')), true);
}));
// [L2·BV] 번호 붙인 이름도 차 있으면 다음 번호. 있던 방은 건드리지 않는다
test('restoreTrash: -2도 있으면 -3으로 복구하고 있던 방은 그대로 둔다', () => withRoot(async root => {
  makeRoom(root, 'room-dup', '지울 방'); await trashRoom('room-dup', root);
  makeRoom(root, 'room-dup', '새 방'); makeRoom(root, 'room-dup-2', '새 방 2');
  assert.equal(restoreTrash('room-dup', root).id, 'room-dup-3');
  const title = id => JSON.parse(readFileSync(join(root, id, 'state.json'), 'utf8')).title;
  assert.deepEqual(['room-dup', 'room-dup-2', 'room-dup-3'].map(title), ['새 방', '새 방 2', '지울 방']);
  assert.equal(existsSync(join(root, '.index', 'room-dup-3')), true);
}));
// [L2·EP·invalid]
test('restoreTrash: 휴지통에 없는 항목은 거절한다', () => withRoot(root => {
  inTrash(root, 'room-a', T0);
  assert.throws(() => restoreTrash('room-b', root), /휴지통에 없는 항목/);
  assert.deepEqual(trashed(root), ['room-a']); assert.equal(existsSync(join(root, 'room-b')), false);
}));

// ---------- 영구 삭제 · 비우기 ----------
// [L1·EP] (기존 테스트에서 나눔)
test('deleteTrash: 고른 방만 지우고 나머지는 남긴다', () => withRoot(async root => {
  for (const id of ['r1', 'r2', 'r3']) { makeRoom(root, id, `방 ${id}`); await trashRoom(id, root); }
  deleteTrash('r1', root);
  assert.equal(listTrash(root).length, 2);
  assert.deepEqual(trashed(root), ['r2', 'r3']);
}));
// [L2·EP·invalid]
test('deleteTrash: 휴지통에 없는 항목은 거절한다', () => withRoot(root => {
  inTrash(root, 'room-a', T0);
  assert.throws(() => deleteTrash('room-b', root), /휴지통에 없는 항목/);
  assert.deepEqual(trashed(root), ['room-a']);
}));
// [L3·Neg] (기존 테스트에서 나눔) 경로를 벗어나는 이름. 휴지통 밖의 파일이 그대로인지도 본다
test('restoreTrash·deleteTrash: 잘못된 ID는 거절하고 휴지통 밖을 건드리지 않는다', async t => {
  for (const id of ['../etc', '../room-live', '..', 'a/b', 'room..a', '', null, undefined]) {
    await t.test(`ID: ${JSON.stringify(id) ?? 'undefined'}`, () => withRoot(root => {
      makeRoom(root, 'room-live'); inTrash(root, 'room-a', T0);
      assert.throws(() => restoreTrash(id, root), /잘못된 휴지통 항목/);
      assert.throws(() => deleteTrash(id, root), /잘못된 휴지통 항목/);
      assert.equal(existsSync(join(root, 'room-live', 'state.json')), true);
      assert.deepEqual(trashed(root), ['room-a']);
    }));
  }
});
// [L1·EP] (기존 테스트에서 나눔)
test('emptyTrash: 휴지통에 든 것을 모두 지우고 개수를 알려 준다', () => withRoot(async root => {
  makeRoom(root, 'r3', '방 3'); await trashRoom('r3', root);
  makeRoom(root, 'room-live', '쓰는 방');
  const emptied = emptyTrash(root);
  assert.equal(emptied.removed, 1);
  assert.equal(listTrash(root).length, 0);
  assert.equal(existsSync(join(root, 'room-live', 'state.json')), true); // 지우지 않은 방은 그대로
}));
// [L2·BV] 0개
test('emptyTrash·purgeTrash: 휴지통이 없으면 아무것도 하지 않는다', () => withRoot(root => {
  assert.deepEqual(emptyTrash(root), { ok: true, removed: 0 });
  assert.equal(purgeTrash(root), 0);
  assert.equal(existsSync(join(root, '.trash')), false);
}));

// ---------- 30일 뒤 자동 정리 ----------
// [L1·EP] (기존 테스트에서 나눔)
test('purgeTrash: 31일 전에 지운 방만 지운다', () => withRoot(async root => {
  for (const id of ['r2', 'r3']) { makeRoom(root, id, `방 ${id}`); await trashRoom(id, root); }
  // r2를 31일 전 삭제된 것으로 조작
  writeFileSync(join(root, '.trash', 'r2', 'deleted-at'), String(Date.now() - 31 * 864e5));
  assert.equal(purgeTrash(root), 1);
  assert.deepEqual(listTrash(root).map(x => x.id), ['r3']);
}));
// [L2·BV] 30일 경계: 30일이 지난 뒤에 지운다 (딱 30일째는 아직 남은 날 0일로 보인다)
test('purgeTrash: 딱 30일째에는 남기고 1ms라도 넘으면 지운다', () => withRoot(root => {
  inTrash(root, 'room-a', T0);
  assert.equal(purgeTrash(root, T0 + 29 * DAY), 0);
  assert.equal(purgeTrash(root, T0 + 30 * DAY), 0);
  assert.deepEqual(trashed(root), ['room-a']);
  assert.equal(purgeTrash(root, T0 + 30 * DAY + 1), 1);
  assert.deepEqual(trashed(root), []);
}));
// [L2·EP] 삭제 시각 파일이 없으면 폴더가 바뀐 시각으로 센다
test('purgeTrash: 삭제 시각이 없으면 폴더 시각으로 30일을 센다', () => withRoot(root => {
  const old = inTrash(root, 'old-room', null), recent = inTrash(root, 'recent-room', null);
  utimesSync(old, new Date(T0), new Date(T0)); utimesSync(recent, new Date(T0 + 20 * DAY), new Date(T0 + 20 * DAY));
  assert.equal(purgeTrash(root, T0 + 31 * DAY), 1);
  assert.deepEqual(trashed(root), ['recent-room']);
}));

// ---------- 문서와 어긋나는 곳 (구현을 고치면 통과한다) ----------
// [L2·EP·invalid] README: 30일 뒤 서버가 지운다. 삭제 시각 파일이 깨져도 40일 된 방은 지워져야 한다
test('purgeTrash: 삭제 시각이 깨진 글자여도 30일이 지난 방은 지운다', { todo: '불일치: deleted-at이 숫자가 아니면 NaN이 되어 영영 안 지워진다 (lib/trash.mjs:20-22)' }, () => withRoot(root => {
  const d = inTrash(root, 'room-broken', 'abc');
  utimesSync(d, new Date(T0), new Date(T0));
  assert.equal(purgeTrash(root, T0 + 40 * DAY), 1);
  assert.deepEqual(trashed(root), []);
}));
// [L3·Neg] 방금 지운 방은 30일 동안 남아야 한다. 삭제 시각 파일이 비어 있어도 마찬가지다
test('purgeTrash: 삭제 시각이 빈 파일이어도 방금 지운 방은 남긴다', { todo: '불일치: deleted-at이 비면 0으로 읽혀 바로 지워진다 (lib/trash.mjs:20-22)' }, () => withRoot(async root => {
  makeRoom(root, 'room-fresh'); await trashRoom('room-fresh', root);
  writeFileSync(join(root, '.trash', 'room-fresh', 'deleted-at'), '');
  assert.equal(purgeTrash(root), 0);
  assert.deepEqual(trashed(root), ['room-fresh']);
}));
// [L3·Neg] '.'은 방 이름이 아니라 폴더 자신이다. 받으면 휴지통 전체를 지우거나 옮긴다 (임시 ROOT 안에서만 실행)
const DOT = '불일치: safeId가 "."을 통과시킨다 (lib/trash.mjs:8)';
test('deleteTrash: "."은 거절하고 휴지통을 그대로 둔다', { todo: DOT }, () => withRoot(root => {
  inTrash(root, 'room-a', T0); inTrash(root, 'room-b', T0);
  assert.throws(() => deleteTrash('.', root), /잘못된 휴지통 항목/);
  assert.deepEqual(trashed(root), ['room-a', 'room-b']);
}));
test('restoreTrash: "."은 거절하고 휴지통을 그대로 둔다', { todo: DOT }, () => withRoot(root => {
  inTrash(root, 'room-a', T0);
  assert.throws(() => restoreTrash('.', root), /잘못된 휴지통 항목/);
  assert.deepEqual(trashed(root), ['room-a']);
  assert.deepEqual(readdirSync(root), ['.trash']);
}));
test('trashRoom: "."은 잘못된 방 ID로 거절한다', { todo: DOT }, () => withRoot(async root => {
  makeRoom(root, 'room-a');
  await assert.rejects(trashRoom('.', root), /잘못된 방 ID/);
  assert.deepEqual(trashed(root), []);
}));
