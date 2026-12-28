// 새 버전 확인 (lib/update.mjs).   node --test
// 근거: "새 버전 확인" 요구사항 1~3. 실제 네트워크는 쓰지 않는다 (get은 가짜)
// 모듈이 성공한 답을 6시간 기억하므로 checkUpdate 시험은 위에서부터 차례로 돌고, 시각(now)은 뒤로만 간다
import test from 'node:test';
import assert from 'node:assert/strict';
import { newer, installedBy, checkUpdate } from '../lib/update.mjs';

const HOUR = 3600_000, T = 1_000_000_000_000;
const fake = version => { const get = async (...a) => { get.calls.push(a); return { ok: true, status: 200, json: async () => ({ version }) }; }; get.calls = []; return get; };
const broken = how => { const get = async () => { get.calls++; if (how === 'http') return { ok: false, status: 503, json: async () => ({ version: '9.9.9' }) }; throw new Error('fetch failed'); }; get.calls = 0; return get; };
const ask = (get, now, more = {}) => checkUpdate({ how: 'npm', version: '0.1.3', get, now, ...more });

test('newer: 더 새것만 true. 숫자로 비교한다', () => {
  for (const [a, b] of [['0.1.4', '0.1.3'], ['0.10.0', '0.9.0'], ['1.0.0', '0.99.99'], ['0.1.10', '0.1.9']]) assert.equal(newer(a, b), true, `${a} > ${b}`);
  for (const [a, b] of [['0.1.3', '0.1.3'], ['0.1.2', '0.1.3'], ['0.9.0', '0.10.0'], ['0.9.9', '1.0.0']]) assert.equal(newer(a, b), false, `${a} !> ${b}`);
});

test('newer: 시험판이나 못 읽는 값은 false', () => {
  for (const [a, b] of [['1.0.0-beta', '0.1.0'], ['1.0.0-rc.1', '0.1.0'], ['', '0.1.0'], [undefined, '0.1.0'], [null, '0.1.0'], ['latest', '0.1.0'], ['1.0', '0.1.0'], ['2.0.0', ''], ['2.0.0', undefined]])
    assert.equal(newer(a, b), false, `${a} / ${b}`);
});

test('installedBy: 맥 앱, npm·pnpm 전역 설치, 그 밖', () => {
  const cases = {
    app: ['/Applications/lycao.app/Contents/Resources/app/lib/update.mjs', '/Users/a/Applications/lycao.app/Contents/Resources/node_modules/lycao/lib/update.mjs'],
    npm: ['/usr/local/lib/node_modules/lycao/lib/update.mjs', '/opt/homebrew/lib/node_modules/lycao/lib/update.mjs', '/Users/a/.local/share/mise/installs/node/24.1.0/lib/node_modules/lycao/lib/update.mjs', 'C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\lycao\\lib\\update.mjs'],
    pnpm: ['/Users/a/Library/pnpm/global/5/.pnpm/lycao@0.1.3/node_modules/lycao/lib/update.mjs', '/Users/a/Library/pnpm/global/v11/abc123/node_modules/.pnpm/lycao@0.1.3/node_modules/lycao/lib/update.mjs', '/home/a/.local/share/pnpm/global/5/node_modules/lycao/lib/update.mjs'],
    null: ['/Users/a/.npm/_npx/0a1b2c/node_modules/lycao/lib/update.mjs', '/Users/a/Library/Caches/pnpm/dlx/0a1b2c/19b7-f9c9/node_modules/.pnpm/lycao@0.1.3/node_modules/lycao/lib/update.mjs', '/Users/a/20_Dev/lycao/lib/update.mjs', '/Users/a/20_Dev/dugout/lib/update.mjs'],
  };
  for (const [want, paths] of Object.entries(cases)) for (const p of paths) assert.equal(installedBy(p), want === 'null' ? null : want, p);
  assert.equal(installedBy(), null); // 이 저장소(git으로 받은 곳)
});

test('checkUpdate: app이나 null이면 force여도 네트워크를 쓰지 않는다', async () => {
  for (const how of ['app', null]) for (const force of [false, true]) {
    const get = fake('9.0.0'), r = await ask(get, T, { how, force });
    assert.equal(get.calls.length, 0, `${how} force=${force}`);
    assert.equal(r.latest, undefined); assert.equal(r.error, undefined);
  }
});

test('checkUpdate: HTTP 오류·끊김은 error만 있고, 기억하지 않는다', async () => {
  for (const kind of ['http', 'throw']) {
    const get = broken(kind);
    for (const n of [1, 2]) {
      const r = await ask(get, T + n);
      assert.ok(r.error, kind); assert.equal('latest' in r, false, kind); assert.equal(get.calls, n, `${kind}: 다시 묻는다`);
    }
  }
});

test('checkUpdate: npm·pnpm은 묻고 새 버전이 있으면 latest. 6시간 안에는 기억한 답을 쓴다', async () => {
  const first = fake('0.1.4'), r = await ask(first, T + 10);
  assert.equal(first.calls.length, 1); assert.equal(r.latest, '0.1.4'); assert.equal(r.error, undefined);
  assert.match(String(first.calls[0][0]), /^https:\/\/registry\.npmjs\.org\/lycao\b/);
  const again = fake('0.2.0');
  assert.equal((await ask(again, T + 10 + 6 * HOUR - 1)).latest, '0.1.4');
  assert.equal((await ask(again, T + 20, { how: 'pnpm' })).latest, '0.1.4');
  assert.equal(again.calls.length, 0);
});

test('checkUpdate: force면 6시간 안에도 다시 묻고, 6시간이 지나도 다시 묻는다', async () => {
  const get = fake('0.1.5');
  assert.equal((await ask(get, T + 30, { force: true })).latest, '0.1.5'); assert.equal(get.calls.length, 1);
  const later = fake('0.1.6');
  assert.equal((await ask(later, T + 30 + 6 * HOUR + 1)).latest, '0.1.6'); assert.equal(later.calls.length, 1);
});

test('checkUpdate: 같거나 낮은 버전·시험판이면 latest가 없다', async () => {
  let now = T + 100 * HOUR;
  for (const v of ['0.1.3', '0.1.2', '0.2.0-beta.1']) {
    const get = fake(v), r = await ask(get, now += HOUR, { how: 'pnpm', force: true });
    assert.equal(get.calls.length, 1); assert.equal('latest' in r, false, v); assert.equal(r.error, undefined, v);
  }
});

test('checkUpdate: 기억이 있어도 force가 실패하면 error만 있다', async () => {
  const now = T + 200 * HOUR;
  await ask(fake('0.3.0'), now, { force: true });
  const r = await ask(broken('throw'), now + 1, { force: true });
  assert.ok(r.error); assert.equal('latest' in r, false);
});
