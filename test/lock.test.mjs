// 채팅 하나에 프로세스 하나 (lib/room.mjs의 acquireLock). 같은 순간에 켜진 둘이 다 잠금을 잡아 쉬는 대화를 두 번 압축한 적이 있다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'lock-')), N = 300, W = 3; process.env.LYCAO_ROOT = TMP;
test.after(() => rmSync(TMP, { recursive: true, force: true }));
const { acquireLock, releaseLock, lockHolder } = await import('../lib/room.mjs');
const code = `const { acquireLock } = await import(process.argv[1]); const [, , base, t0, n] = process.argv; let out = '';
for (let i = 0; i < n; i++) { while (Date.now() < +t0 + i * 3); out += acquireLock(base + '/' + i) ? 1 : 0; }
process.stdout.write(out); process.stdin.resume(); process.stdin.on('end', () => process.exit());`;
// 세 프로세스가 같은 순간에 방 300개의 잠금을 차례로 잡는다. 다 잡을 때까지 살아 있는다 (먼저 끝나면 죽은 잠금이 된다)
async function race(name, seed) {
  const base = join(TMP, name); for (let i = 0; i < N; i++) { mkdirSync(join(base, String(i)), { recursive: true }); seed?.(join(base, String(i))); }
  const t0 = Date.now() + 1200, kids = Array.from({ length: W }, () => spawn(process.execPath, ['--input-type=module', '-e', code, new URL('../lib/room.mjs', import.meta.url).href, base, t0, N], { env: { ...process.env, LYCAO_ROOT: TMP }, stdio: ['pipe', 'pipe', 'inherit'] }));
  const got = await Promise.all(kids.map(k => new Promise(r => { let s = ''; k.stdout.on('data', d => { s += d; if (s.length >= N) r(s); }); k.on('close', () => r(s)); })));
  kids.forEach(k => k.stdin.end());
  assert.deepEqual(got.map(s => s.length), Array(W).fill(N));
  assert.deepEqual(Array.from({ length: N }, (_, i) => got.filter(s => s[i] === '1').length).filter(n => n !== 1), [], '잡은 프로세스가 하나가 아닌 방');
  assert.deepEqual(readdirSync(join(base, '0')), ['room.lock'], '임시 파일이 남지 않는다');
}
// [Reg] 빈 방
test('같은 순간에 켜져도 한 채팅은 한 프로세스만 맡는다', () => race('fresh'));
// [Reg·ST] 앞 프로세스가 죽으면서 잠금을 남긴 방
test('죽은 프로세스의 잠금이 남아 있어도 하나만 이어받는다', () => race('stale', d => writeFileSync(join(d, 'room.lock'), '999999')));
// [L1·L3] 산 프로세스의 잠금은 빼앗지 않고, 놓으면 다시 잡을 수 있다. 치우다 죽은 자리가 남아도 막히지 않는다
test('살아 있는 프로세스의 잠금은 빼앗지 않는다', () => {
  const d = join(TMP, 'one'); mkdirSync(d); writeFileSync(join(d, 'room.lock'), String(process.ppid)); assert.equal(acquireLock(d), false); assert.equal(readFileSync(join(d, 'room.lock'), 'utf8'), String(process.ppid));
  writeFileSync(join(d, 'room.lock'), '999999'); writeFileSync(join(d, 'room.lock.clear'), '999999'); assert.equal(acquireLock(d), true); assert.equal(lockHolder(d), process.pid); assert.equal(acquireLock(d), true); releaseLock(d); assert.deepEqual(readdirSync(d), []);
});
