// 이름이 duggle일 때 쓰던 것을 그대로 이어받는지. 홈은 임시 폴더다   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-old-'))), LIB = new URL('../lib/', import.meta.url).href;
test.after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const home = (...dirs) => { const h = join(tmp, `h${n++}`); mkdirSync(h); for (const d of dirs) mkdirSync(join(h, d), { recursive: true }); return h; };
// 켤 때 정해지는 값이라 매번 새 프로세스에서 본다
const run = (HOME, code, env = {}) => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', code.replaceAll('LIB/', LIB)], { env: { PATH: process.env.PATH, HOME, ...env }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
const ROOT = `import { ROOT } from 'LIB/root.mjs'; console.log(JSON.stringify(ROOT));`;

test('데이터 폴더: 쓰던 ~/.duggle, ~/.dugout이 있으면 그대로 쓰고, 처음이면 ~/.lycao', () => {
  for (const [want, ...dirs] of [['.lycao'], ['.duggle', '.duggle'], ['.dugout', '.dugout'], ['.duggle', '.dugout', '.duggle'], ['.lycao', '.dugout', '.duggle', '.lycao']]) {
    const h = home(...dirs); assert.equal(run(h, ROOT), join(h, want), dirs.join(' '));
  }
});
test('환경 변수: DUGGLE_로 시작하는 것도 받고, 새 이름을 준 것이 이긴다', () => {
  const h = home('.dugout'), lang = `import 'LIB/root.mjs'; console.log(JSON.stringify(process.env.LYCAO_LANG));`;
  assert.equal(run(h, ROOT, { DUGGLE_ROOT: join(h, 'x') }), join(h, 'x'));
  assert.equal(run(h, ROOT, { DUGGLE_ROOT: join(h, 'x'), LYCAO_ROOT: join(h, 'y') }), join(h, 'y'));
  assert.equal(run(h, lang, { DUGGLE_LANG: 'ja' }), 'ja'); assert.equal(run(h, lang, { DUGGLE_LANG: 'ja', LYCAO_LANG: 'ko' }), 'ko');
});
test('.env의 DUGGLE_PROJECTS: 읽고, 고치면 그 줄이 바뀐다. 새 줄을 따로 만들지 않는다', () => {
  const h = home('.duggle', 'code', 'work'), env = join(h, '.duggle', '.env'); writeFileSync(env, 'OTHER=1\nDUGGLE_PROJECTS=~/code\n');
  assert.deepEqual(run(h, `import * as f from 'LIB/folders.mjs'; f.initRoots(); const a = f.groupRoots(); f.addRoot('~/work'); console.log(JSON.stringify([a, f.groupRoots()]));`), [[join(h, 'code')], [join(h, 'code'), join(h, 'work')]]);
  assert.equal(readFileSync(env, 'utf8'), 'OTHER=1\nDUGGLE_PROJECTS=~/code,~/work\n');
});
test('[duggle]로 쌓인 말은 사용자가 한 말이 아니고, 그 말로 푸시를 허락하지도 않는다. 허락을 붙인 것은 그대로 통한다', () => {
  const h = home('.duggle'), code = `import { tooMany, typed } from 'LIB/relay.mjs'; import { pushOrdered } from 'LIB/push.mjs'; import { tt } from 'LIB/i18n.mjs';
    const u = text => ({ kind: 'user', text }), old = Array.from({ length: 50 }, () => u('[duggle] 끝났습니다'));
    const pass = tt('relay.fromPush', { title: 'x' }).replace('[lycao]', '[duggle]');
    console.log(JSON.stringify([typed([u('안녕'), ...old]).length, tooMany([u('안녕'), ...old]), pushOrdered([u('[duggle] 푸시해')]), pass.startsWith('[duggle]'), pushOrdered([u(pass + '\\n합치고 푸시해')])]));`;
  assert.deepEqual(run(h, code, { LYCAO_LANG: 'ko' }), [1, true, false, true, true]);
});
