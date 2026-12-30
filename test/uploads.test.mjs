// 붙여넣은 이미지 저장: 그림만, 10MB까지, 이 기기 안(0600)에.   node --test
// 근거: README "그림 붙여넣기"(~/.lycao/uploads/에 나만 읽게, png·jpg·gif·webp, 10MB까지),
//       ARCHITECTURE lib/uploads.mjs(<ROOT>/uploads 0700, 10MB 이하)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-up-'));
process.env.LYCAO_ROOT = tmp; process.env.DUGOUT_ROOT = tmp; // LYCAO_ROOT가 먼저라 둘 다 넣는다 (실제 폴더에 쓰지 않게)
const { saveUpload, uploadPath, uploadsDir, readyUploads, NAME } = await import('../lib/uploads.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const TEN_MB = 10 * 1024 * 1024; // README: 10MB까지 (구현 상수를 가져다 쓰지 않는다)
const saved = () => existsSync(uploadsDir()) ? readdirSync(uploadsDir()).sort() : [];
const AT = new Date(2026, 11, 15, 9, 5, 7);

// [L1·EP] 그림을 붙이면 시각이 든 이름으로 uploads 안에 내용 그대로 남는다
test('png 그림은 시각이 든 이름으로, 받은 내용 그대로 저장한다', () => {
  const f = saveUpload(Buffer.from('png'), 'image/png', AT);
  assert.match(basename(f), /^20261215-090507-[0-9a-f]{8}\.png$/);
  assert.equal(readFileSync(f, 'utf8'), 'png');
  assert.equal(f, join(uploadsDir(), basename(f)));
});

// [L1·EP] 부작용: 나만 읽게 (README "나만 읽게", ARCHITECTURE 0700)
test('저장한 그림은 0600, uploads 폴더는 0700이다', () => {
  const f = saveUpload(Buffer.from('png'), 'image/png', AT);
  assert.equal(statSync(f).mode & 0o777, 0o600); assert.equal(statSync(uploadsDir()).mode & 0o777, 0o700);
});

// [L1·EP] png, jpg, gif, webp 네 종류 (README)
test('jpg·gif·webp도 저장하고, 종류 뒤에 붙은 매개변수는 무시한다', () => {
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'], ['image/png; charset=binary', 'png']]) {
    const f = saveUpload(Buffer.from(`그림 ${type}`), type, AT);
    assert.ok(f.endsWith(`.${ext}`), `${type} → ${basename(f)}`);
    assert.equal(readFileSync(f, 'utf8'), `그림 ${type}`, type);
  }
});

// [L3·Neg] 그림이 아닌 것은 저장하지 않는다. 종류마다 따로 확인하고, 거절한 뒤 파일이 생기지 않았는지 본다
test('그림이 아닌 종류(html, svg, 종류 없음 등)는 거절하고 파일을 남기지 않는다', async t => {
  for (const type of ['text/html', 'image/svg+xml', 'application/octet-stream', 'application/pdf', '', undefined]) {
    await t.test(`종류: ${type === undefined ? '(없음)' : type || '(빈 글자)'}`, () => {
      const before = saved();
      assert.throws(() => saveUpload(Buffer.from('<svg onload=alert(1)>'), type), koRe('err.uploadType'));
      assert.deepEqual(saved(), before);
    });
  }
});

// [L2·EP·invalid] 빈 파일
test('빈 파일은 거절하고 파일을 남기지 않는다', () => {
  const before = saved();
  assert.throws(() => saveUpload(Buffer.alloc(0), 'image/png'), koRe('err.emptyFile'));
  assert.deepEqual(saved(), before);
});

// [L2·BV] 10MB 경계: 딱 10MB는 되고 1바이트 넘으면 안 된다
test('정확히 10MB인 그림은 저장한다', () => {
  const f = saveUpload(Buffer.alloc(TEN_MB, 7), 'image/png');
  assert.equal(statSync(f).size, TEN_MB);
});
test('10MB보다 1바이트 큰 그림은 거절하고 파일을 남기지 않는다', () => {
  const before = saved();
  assert.throws(() => saveUpload(Buffer.alloc(TEN_MB + 1), 'image/png'), /10MB/);
  assert.deepEqual(saved(), before);
});

// [L1·EP] 화면에 다시 보여 줄 때: 저장한 이름이면 그 파일을 준다
test('저장한 이름으로 물으면 그 파일 경로를 준다', () => {
  const f = saveUpload(Buffer.from('png'), 'image/png', AT);
  assert.equal(uploadPath(basename(f)), f);
});

// [L3·Neg] 이름 모양이 다르거나 uploads를 벗어나는 이름은 주지 않는다 (경로 탈출)
test('이름 모양이 다르거나 폴더를 벗어나는 이름은 주지 않는다', async t => {
  const f = saveUpload(Buffer.from('png'), 'image/png', AT), name = basename(f);
  writeFileSync(join(uploadsDir(), 'notes.txt'), '그림 아님'); writeFileSync(join(tmp, 'secret.png'), '폴더 밖');
  const bad = ['../x.png', 'a.png', name.replace('.png', '.txt'), `../${name}`, '../secret.png', 'notes.txt', `${name}/../notes.txt`, `sub/${name}`, `${name}\0.txt`, '', '20261215-090507-0123abcd.png'];
  for (const b of bad) await t.test(`이름: ${JSON.stringify(b)}`, () => assert.equal(uploadPath(b), null));
});

// [Inv] 저장한 이름은 언제나 다시 꺼낼 수 있는 모양이다 (저장 규칙과 꺼내기 규칙이 어긋나지 않는다)
test('어느 종류로 저장하든 그 이름은 다시 꺼낼 수 있다', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
    const f = saveUpload(Buffer.from('x'), type); // 지금 시각
    assert.match(basename(f), NAME, type); assert.equal(uploadPath(basename(f)), f, type);
  }
});

// [Inv] 같은 초에 붙인 그림 둘이 서로를 덮어쓰지 않는다
test('같은 초에 두 번 저장해도 이름이 다르고 둘 다 남는다', () => {
  const a = saveUpload(Buffer.from('첫째'), 'image/png', AT), b = saveUpload(Buffer.from('둘째'), 'image/png', AT);
  assert.notEqual(a, b);
  assert.equal(readFileSync(a, 'utf8'), '첫째'); assert.equal(readFileSync(b, 'utf8'), '둘째');
});

// [L1·EP][Inv] AI에게 읽을 폴더로 넘기기 전에 만든다. 이미 있으면 그대로 둔다 (멱등)
test('readyUploads는 없으면 0700으로 만들고, 다시 불러도 안의 그림을 그대로 둔다', () => {
  rmSync(uploadsDir(), { recursive: true, force: true });
  assert.equal(readyUploads(), uploadsDir());
  assert.equal(statSync(uploadsDir()).mode & 0o777, 0o700);
  const f = saveUpload(Buffer.from('png'), 'image/png', AT);
  assert.equal(readyUploads(), uploadsDir());
  assert.deepEqual(saved(), [basename(f)]);
});
