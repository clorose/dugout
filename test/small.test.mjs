// 채팅에 넣을 작은 그림 (lib/small.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'lycao-small-test-')); test.after(() => rmSync(dir, { recursive: true, force: true }));
const { smallImage } = await import('../lib/small.mjs');
function png(w, h) { const ch = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b) >>> 0); return Buffer.concat([l, b, c]); }, i = Buffer.alloc(13); i.writeUInt32BE(w); i.writeUInt32BE(h, 4); i[8] = 8; i[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', i), ch('IDAT', deflateSync(Buffer.alloc((w * 3 + 1) * h))), ch('IEND', Buffer.alloc(0))]); }
const file = (n, b) => { const f = join(dir, n); writeFileSync(f, b); return f; }, sizeOf = b => [b.readUInt32BE(16), b.readUInt32BE(20)];

test('큰 그림은 비율을 지켜 줄이고, 작은 그림·모르는 크기·움직이는 그림·깨진 파일은 원본을 쓰게 한다. 줄인 것을 디스크에 남기지 않는다', { skip: process.platform !== 'darwin' && '맥의 sips를 쓴다' }, async () => {
  const big = file('big.png', png(2880, 1800)), left = () => readdirSync(tmpdir()).filter(n => /^lycao-small-(?!test-)/.test(n)).length, was = left();
  const [a, b] = await Promise.all([smallImage(big, '1280'), smallImage(big, 480)]); assert.deepEqual([a.type, sizeOf(a.buf), sizeOf(b.buf)], ['image/png', [1280, 800], [480, 300]]); assert.equal(await smallImage(big, 1280), a, '같은 것은 다시 줄이지 않는다');
  assert.equal(await smallImage(file('s.png', png(300, 200)), 480), null); assert.equal(await smallImage(big, 777), null); assert.equal(await smallImage(big, null), null);
  assert.equal(await smallImage(file('a.gif', png(2880, 1800)), 480), null); assert.equal(await smallImage(file('bad.png', Buffer.from('아님')), 480), null); assert.equal(await smallImage(null, 480), null);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', big, '--out', join(dir, 'b.jpg')], { stdio: 'ignore' }); assert.equal((await smallImage(join(dir, 'b.jpg'), 480)).type, 'image/jpeg');
  assert.equal(left(), was);
});
