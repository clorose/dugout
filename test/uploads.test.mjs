// 붙여넣은 이미지 저장: 그림만, 10MB까지, 이 기기 안(0600)에.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-up-'));
process.env.DUGOUT_ROOT = tmp;
const { saveUpload, uploadPath, MAX_UPLOAD, uploadsDir } = await import('../lib/uploads.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('그림만 저장하고, 화면에는 uploads 안의 이름 모양이 맞는 것만 다시 준다', () => {
  const f = saveUpload(Buffer.from('png'), 'image/png', new Date(2026, 11, 15, 9, 5, 7));
  assert.match(basename(f), /^20261215-090507-[0-9a-f]{8}\.png$/);
  assert.equal(statSync(f).mode & 0o777, 0o600); assert.equal(statSync(uploadsDir()).mode & 0o777, 0o700);
  assert.equal(readFileSync(f, 'utf8'), 'png');
  assert.equal(uploadPath(basename(f)), f);
  for (const bad of ['../x.png', 'a.png', basename(f).replace('.png', '.txt'), `../${basename(f)}`]) assert.equal(uploadPath(bad), null);
  assert.throws(() => saveUpload(Buffer.from('x'), 'text/html'), /그림 파일/);
  assert.throws(() => saveUpload(Buffer.alloc(0), 'image/png'), /빈 파일/);
  assert.throws(() => saveUpload(Buffer.alloc(MAX_UPLOAD + 1), 'image/png'), /10MB/);
});
