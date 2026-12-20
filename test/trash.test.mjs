import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trashRoom, listTrash, restoreTrash, deleteTrash, emptyTrash, purgeTrash, TRASH_DAYS } from '../lib/trash.mjs';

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

test('trashRoom → listTrash → restoreTrash 왕복 동작', async () => {
  const root = mkdtempSync(join(tmpdir(), 'duggle-trash-'));
  try {
    makeRoom(root, 'room-a', '로그인 버그 수정', '/tmp/web-app');
    await trashRoom('room-a', root);
    assert.equal(existsSync(join(root, 'room-a')), false);
    assert.equal(existsSync(join(root, '.index', 'room-a')), false);

    const items = listTrash(root);
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'room-a');
    assert.equal(items[0].title, '로그인 버그 수정');
    assert.equal(items[0].projectName, 'web-app');
    assert.equal(items[0].daysLeft, TRASH_DAYS);

    const res = restoreTrash('room-a', root);
    assert.equal(res.ok, true);
    assert.equal(res.id, 'room-a');
    assert.equal(existsSync(join(root, 'room-a', 'state.json')), true);
    assert.equal(existsSync(join(root, 'room-a', 'deleted-at')), false);
    assert.equal(existsSync(join(root, '.index', 'room-a')), true);
    assert.equal(listTrash(root).length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('restoreTrash: 같은 이름 방이 이미 있으면 번호를 붙여 복구한다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'duggle-trash-'));
  try {
    makeRoom(root, 'room-dup', '예전 방');
    await trashRoom('room-dup', root);
    makeRoom(root, 'room-dup', '새 방');

    const res = restoreTrash('room-dup', root);
    assert.equal(res.id, 'room-dup-2');
    assert.equal(existsSync(join(root, 'room-dup-2', 'state.json')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('deleteTrash / emptyTrash / purgeTrash 동작 및 잘못된 ID 거부', async () => {
  const root = mkdtempSync(join(tmpdir(), 'duggle-trash-'));
  try {
    makeRoom(root, 'r1', '방 1');
    makeRoom(root, 'r2', '방 2');
    makeRoom(root, 'r3', '방 3');
    await trashRoom('r1', root);
    await trashRoom('r2', root);
    await trashRoom('r3', root);

    deleteTrash('r1', root);
    assert.equal(listTrash(root).length, 2);

    // r2를 31일 전 삭제된 것으로 조작
    writeFileSync(join(root, '.trash', 'r2', 'deleted-at'), String(Date.now() - 31 * 864e5));
    assert.equal(purgeTrash(root), 1);
    assert.deepEqual(listTrash(root).map(x => x.id), ['r3']);

    const emptied = emptyTrash(root);
    assert.equal(emptied.removed, 1);
    assert.equal(listTrash(root).length, 0);

    assert.throws(() => restoreTrash('../etc', root));
    assert.throws(() => deleteTrash('../etc', root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
