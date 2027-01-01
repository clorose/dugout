// 못 받았던 커밋을 그 뒤에 직접 머지했으면 더는 충돌이 아니다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { counted, hasCommit } from '../lib/branch.mjs';

const d = mkdtempSync(join(tmpdir(), 'lycao-pt-')), git = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); test.after(() => rmSync(d, { recursive: true, force: true }));
const put = (t, m) => { writeFileSync(join(d, 'a'), t); git('add', '.'); git('commit', '-qm', m); return git('rev-parse', 'HEAD'); }, ask = async h => { hasCommit(d, h); await counted(); return hasCommit(d, h); };
test('겹친 커밋이 아직 없으면 false, 머지한 뒤에는 main에 새 커밋이 더 생겨도 true', async () => {
  git('init', '-q', '-b', 'main'); put('0', 'a'); git('checkout', '-qb', 'work'); put('work', 'b'); git('checkout', '-q', 'main'); const told = put('main', 'c'); git('checkout', '-q', 'work');
  assert.equal(await ask(told), false); git('merge', '-q', '-X', 'ours', '--no-edit', 'main'); assert.equal(await ask(told), true);
  git('checkout', '-q', 'main'); put('new', 'd'); git('checkout', '-q', 'work'); assert.equal(await ask(told), true); assert.equal(hasCommit(d, 'x'), null); assert.equal(await ask('0'.repeat(40)), null);
});
