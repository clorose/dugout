// 프로젝트 별칭: 사용자가 부르는 말("뷰티 블로그")을 프로젝트 폴더에 잇는다.   node --test
// 근거: README.md `"다음부터 이 말이면 이 프로젝트"를 켜 두면 별칭으로 저장된다(~/.lycao/aliases.json). 별칭은 AI의 메모리가 아니라 lycao가 갖고 있어서…`
//   다시 등록하기·지우기·공백 차이는 test/dispatch.test.mjs가 나누기와 함께 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-alias-')));
const ROOT = join(tmp, 'root'), FILE = join(ROOT, 'aliases.json');
Object.assign(process.env, { HOME: tmp, LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
mkdirSync(ROOT, { recursive: true });
const { aliasKey, loadAliases, saveAlias, resolveAlias } = await import('../lib/aliases.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
// 테스트마다 빈 별칭 파일에서 시작한다
test.beforeEach(() => rmSync(FILE, { force: true }));

const BLOG = join(tmp, 'dev', 'beauty-blog'), APP = join(tmp, 'dev', 'my-app');

test('저장한 별칭은 aliases.json에 남고, 그 말로 부르면 그 폴더가 나온다', () => {
  // [L1·EP]
  saveAlias('뷰티 블로그', BLOG);
  assert.equal(resolveAlias('뷰티 블로그'), BLOG);
  assert.deepEqual(readdirSync(ROOT), ['aliases.json'], '임시 파일이 남지 않는다');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(FILE, 'utf8'))), ['뷰티 블로그']);
});

test('별칭은 프로젝트마다 따로 남는다', () => {
  // [Inv] 하나를 저장해도 다른 별칭은 그대로다
  saveAlias('뷰티 블로그', BLOG); saveAlias('앱', APP);
  assert.deepEqual([resolveAlias('뷰티 블로그'), resolveAlias('앱')], [BLOG, APP]);
  saveAlias('앱', null);
  assert.deepEqual([resolveAlias('뷰티 블로그'), resolveAlias('앱')], [BLOG, null]);
});

test('등록하지 않은 말이나 빈 말은 별칭이 아니다', async t => {
  // [L3·Neg] 없는 별칭이 엉뚱한 프로젝트로 이어지면 지시가 잘못 간다
  saveAlias('뷰티 블로그', BLOG);
  for (const said of ['블로그', '뷰티', '뷰티 블로그 글', '뷰티블로그', '', '   ', null, undefined]) await t.test(JSON.stringify(said) ?? 'undefined', () => assert.equal(resolveAlias(said), null));
});

test('별칭은 대소문자와 공백 수가 달라도 같은 말로 본다', () => {
  // [Assumption] 구현 주석 "별칭은 공백·대소문자 차이를 무시하고 비교한다"
  assert.equal(aliasKey('  My   Blog '), 'my blog');
  saveAlias('My Blog', BLOG);
  for (const said of ['my blog', 'MY BLOG', ' My  Blog ', 'my\tblog']) assert.equal(resolveAlias(said), BLOG, said);
});

test('대소문자나 공백만 다른 말로 다시 등록하면 별칭이 둘이 되지 않고 새 폴더로 바뀐다', () => {
  // [Inv] 같은 말에 폴더가 둘이면 어디로 갈지 알 수 없다
  saveAlias('My Blog', BLOG); saveAlias('my  blog', APP);
  assert.equal(Object.keys(loadAliases()).length, 1);
  assert.equal(resolveAlias('My Blog'), APP);
});

test('빈 별칭은 저장하지 않는다', () => {
  // [L2·EP·invalid]
  for (const alias of ['', '   ', null, undefined]) assert.throws(() => saveAlias(alias, BLOG), koRe('err.aliasEmpty'));
  assert.deepEqual(loadAliases(), {});
});

test('별칭은 40자까지다', () => {
  // [L2·BV][Assumption] 길이 상한은 문서에 없다
  saveAlias('가'.repeat(40), BLOG);
  assert.equal(resolveAlias('가'.repeat(40)), BLOG);
  assert.throws(() => saveAlias('가'.repeat(41), BLOG), koRe('err.aliasTooLong'));
  assert.equal(Object.keys(loadAliases()).length, 1);
});

test('없는 별칭을 지워도 오류가 아니고 다른 별칭은 그대로다', () => {
  // [L2·EP]
  saveAlias('앱', APP);
  assert.deepEqual(Object.keys(saveAlias('없는 별칭', null)), ['앱']);
  assert.equal(resolveAlias('앱'), APP);
});

test('홈 아래 폴더는 ~로 줄여 저장하고, 찾을 때는 전체 경로로 돌려준다', () => {
  // [Assumption] 구현 주석 "→ { 별칭: '~/경로' }". 기기마다 홈 경로가 달라도 같은 파일을 쓸 수 있다
  saveAlias('앱', APP);
  assert.equal(loadAliases()['앱'], '~/dev/my-app');
  assert.equal(resolveAlias('앱'), APP);
  saveAlias('블로그', '~/dev/beauty-blog');
  assert.equal(resolveAlias('블로그'), BLOG, '~로 준 경로도 같은 폴더다');
});

test('별칭 파일이 깨졌거나 목록 꼴이 아니면 별칭이 없는 것으로 본다', async t => {
  // [L2·EP·invalid]
  for (const raw of ['{"앱": ', '', '["앱"]', 'null', '"앱"']) await t.test(raw || '(빈 파일)', () => {
    writeFileSync(FILE, raw);
    assert.deepEqual(loadAliases(), {});
    assert.equal(resolveAlias('앱'), null);
  });
});

test('별칭 목록을 넘겨주면 파일 대신 그 목록에서 찾는다', () => {
  // [L1·EP] 나누기(plan)가 한 번 읽은 목록을 다시 쓴다
  saveAlias('앱', APP);
  assert.equal(resolveAlias('앱', { '앱': '~/dev/beauty-blog' }), BLOG);
  assert.equal(resolveAlias('앱', {}), null);
});
