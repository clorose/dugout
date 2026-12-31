// 업데이트 노트: notes/<언어>.md를 버전별로 나눠 읽는다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChangelog, loadChangelog, missingNotes } from '../lib/changelog.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-cl-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const file = (name, text) => { const f = join(tmp, `${++n}-${name}`); writeFileSync(f, text); return f; };

test('parseChangelog: 버전·날짜·섹션을 파싱한다', () => {
  // [L1·EP] [L3·Neg]
  const md = `# 업데이트 노트

## [Unreleased]

## [0.2.0] - 2026-12-19

### 추가
- **기능 A**: 설명 A
- 기능 B

### 수정
- 버그 C 수정

## [0.1.0] - 2026-12-18

- 최초 배포
`;
  const releases = parseChangelog(md);
  assert.equal(releases.length, 2);
  assert.equal(releases[0].version, '0.2.0');
  assert.equal(releases[0].date, '2026-12-19');
  assert.equal(releases[0].sections.length, 2);
  assert.equal(releases[0].sections[0].title, '추가');
  assert.deepEqual(releases[0].sections[0].items, ['**기능 A**: 설명 A', '기능 B']);
  assert.equal(releases[1].version, '0.1.0');
  assert.equal(releases[1].sections[0].title, null);
  assert.deepEqual(releases[1].sections[0].items, ['최초 배포']);
});

// [L2·EP·invalid] 읽을 것이 없으면 빈 목록 (던지지 않는다)
for (const [name, raw] of [['빈 글', ''], ['null', null], ['undefined', undefined], ['숫자', 20261219], ['객체', { version: '0.2.0' }], ['버전 제목이 없는 글', '# 업데이트 노트\n\n- 아직 아무것도 없음\n']])
  test(`parseChangelog: ${name}은 빈 목록`, () => assert.deepEqual(parseChangelog(raw), []));

test('parseChangelog: 버전은 파일에 적힌 순서대로 나온다', () => {
  // [Inv] 순서를 바꾸거나 정렬하지 않는다
  const md = '## [0.3.0] - 2027-01-05\n- 셋\n\n## [0.2.0] - 2026-12-19\n- 둘\n\n## [0.1.0] - 2026-12-18\n- 하나\n';
  assert.deepEqual(parseChangelog(md).map(r => [r.version, r.date]), [['0.3.0', '2027-01-05'], ['0.2.0', '2026-12-19'], ['0.1.0', '2026-12-18']]);
});
test('parseChangelog: 날짜가 없는 버전은 날짜가 null이다', () => {
  // [L2·BV] 날짜 칸이 빈 제목
  const [r] = parseChangelog('## [0.3.0]\n- 날짜 없이 적은 버전\n');
  assert.deepEqual([r.version, r.date], ['0.3.0', null]);
});
test('parseChangelog: 윈도우 줄바꿈(CRLF)으로 적어도 같은 결과다', () => {
  // [L2·EP] 줄 끝의 \r이 버전·날짜·항목에 묻어나지 않는다
  const md = '## [0.2.0] - 2026-12-19\n\n### 추가\n- 기능 A\n- 기능 B\n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n';
  assert.deepEqual(parseChangelog(md.replace(/\n/g, '\r\n')), parseChangelog(md));
  assert.equal(parseChangelog(md.replace(/\n/g, '\r\n'))[0].date, '2026-12-19');
});
// [L2·BV] 아직 안 나온 것은 이용자에게 보이지 않는다
for (const head of ['Unreleased', 'UNRELEASED', 'unreleased'])
  test(`parseChangelog: 내용이 있어도 [${head}]는 뺀다`, () => assert.deepEqual(parseChangelog(`## [${head}]\n- 다음 버전에 들어갈 것\n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n`).map(r => r.version), ['0.1.0']));
test('parseChangelog: 내용이 없는 정식 버전은 빼지 않는다', () => {
  // [L3·Neg] 빼는 것은 빈 Unreleased뿐이다
  const list = parseChangelog('## [0.2.0] - 2026-12-19\n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n');
  assert.deepEqual(list.map(r => r.version), ['0.2.0', '0.1.0']);
  assert.deepEqual([list[0].body, list[0].sections], ['', []]);
});
test('parseChangelog: 첫 버전 제목 앞의 머리말은 어느 버전에도 들어가지 않는다', () => {
  // [L3·Neg]
  const list = parseChangelog('# 업데이트 노트\n\n- 머리말에 적은 목록\n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].sections, [{ title: null, items: ['최초 배포'] }]);
  assert.ok(!list[0].body.includes('머리말'));
});
test('parseChangelog: 들여 써서 이어 적은 줄은 앞 항목에 붙인다', () => {
  // [L1·EP] 긴 항목을 두 줄로 적은 것
  const [r] = parseChangelog('## [0.2.0] - 2026-12-19\n### 추가\n- 서버 이름·별명을\n  붙일 수 있습니다\n- 둘째 항목\n');
  assert.deepEqual(r.sections, [{ title: '추가', items: ['서버 이름·별명을 붙일 수 있습니다', '둘째 항목'] }]);
});
test('parseChangelog: 항목은 -와 * 둘 다 받는다', () => {
  // [L2·EP]
  const [r] = parseChangelog('## [0.2.0] - 2026-12-19\n### 수정\n* 별표로 적은 항목\n- 줄표로 적은 항목\n');
  assert.deepEqual(r.sections[0].items, ['별표로 적은 항목', '줄표로 적은 항목']);
});
test('parseChangelog: 항목이 없는 섹션은 빼고, 제목 없이 적은 항목은 제목 없는 섹션으로 둔다', () => {
  // [L3·Neg] [DT] 제목 없음+항목 / 제목+항목 없음 / 제목+항목
  const [r] = parseChangelog('## [0.2.0] - 2026-12-19\n- 제목 없이 적은 것\n\n### 변경\n\n### 수정\n- 고친 것\n');
  assert.deepEqual(r.sections, [{ title: null, items: ['제목 없이 적은 것'] }, { title: '수정', items: ['고친 것'] }]);
});
test('parseChangelog: body에는 그 버전의 본문이 원문 그대로 들어간다 (릴리스 노트가 이것을 쓴다)', () => {
  // [L1·EP] [Inv] ARCHITECTURE: GitHub Release 노트 추출에 제공한다. 앞뒤 빈 줄만 떼고 다음 버전 내용은 섞이지 않는다
  const list = parseChangelog('## [0.2.0] - 2026-12-19\n\n### 추가\n- **기능 A**: `코드`와 [링크](https://example.com)\n\n### 수정\n- 버그 C 수정\n\n## [0.1.0] - 2026-12-18\n\n- 최초 배포\n');
  assert.equal(list[0].body, '### 추가\n- **기능 A**: `코드`와 [링크](https://example.com)\n\n### 수정\n- 버그 C 수정');
  assert.equal(list[1].body, '- 최초 배포');
});

const notes = files => { const d = join(tmp, `notes-${++n}`); mkdirSync(d); for (const [l, text] of Object.entries(files)) writeFileSync(join(d, `${l}.md`), text); return d; };
const KO = '## [1.4.0] - 2027-03-02\n### 추가\n- 새 화면\n\n## [1.3.0] - 2027-02-01\n- 이전 버전\n';
test('loadChangelog: 고른 언어의 글을 쓰고, 그 언어에 없는 버전은 한국어로 보인다', () => {
  const dir = notes({ ko: KO, en: '## [1.4.0] - 2027-03-02\n- New screen\n' }), pkgPath = file('package.json', JSON.stringify({ version: '1.4.0' })), of = locale => loadChangelog({ dir, pkgPath, locale }).releases.map(r => [r.version, r.sections[0].items[0]]);
  assert.equal(loadChangelog({ dir, pkgPath }).version, '1.4.0'); assert.deepEqual(of('ko'), [['1.4.0', '새 화면'], ['1.3.0', '이전 버전']]); assert.deepEqual(of('en'), [['1.4.0', 'New screen'], ['1.3.0', '이전 버전']]);
  for (const x of ['ja', '../ko', null, '']) assert.deepEqual(of(x), of('ko'), String(x));
});
test('missingNotes: 글이 없거나 제목만 있는 언어를 알려 준다. 배포는 이것이 비어야 한다', () => {
  assert.deepEqual(missingNotes('1.4.0', notes({ ko: KO, en: '## [1.4.0] - 2027-03-02\n', ja: '## [1.4.0]\n- 新しい画面\n' })).sort(), ['en', 'zh-CN']);
  assert.deepEqual(missingNotes('1.4.0', notes({ ko: KO, en: KO, ja: KO, 'zh-CN': KO })), []); assert.equal(missingNotes('', notes({ ko: KO })).length, 4);
});
test('loadChangelog: 파일이 없거나 깨져도 던지지 않는다', () => {
  assert.deepEqual(loadChangelog({ dir: join(tmp, 'none'), pkgPath: join(tmp, 'none.json') }), { version: '', releases: [] });
  for (const text of ['{ "version": "0.2', JSON.stringify({ name: 'lycao' })]) { const r = loadChangelog({ dir: notes({ ko: KO }), pkgPath: file('package.json', text) }); assert.equal(r.version, ''); assert.equal(r.releases.length, 2); }
});
