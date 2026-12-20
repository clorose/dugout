// 업데이트 노트: CHANGELOG.md를 버전별로 나눠 읽는다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChangelog, loadChangelog } from '../lib/changelog.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-cl-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const file = (name, text) => { const f = join(tmp, `${++n}-${name}`); writeFileSync(f, text); return f; };

test('parseChangelog: 버전·날짜·섹션을 파싱하고 빈 Unreleased는 제외한다', () => {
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
  assert.equal(releases[0].unreleased, false);
  assert.equal(releases[0].sections.length, 2);
  assert.equal(releases[0].sections[0].title, '추가');
  assert.deepEqual(releases[0].sections[0].items, ['**기능 A**: 설명 A', '기능 B']);
  assert.equal(releases[1].version, '0.1.0');
  assert.equal(releases[1].sections[0].title, null);
  assert.deepEqual(releases[1].sections[0].items, ['최초 배포']);
});

test('parseChangelog: 내용이 있는 Unreleased는 포함한다', () => {
  // [L1·EP]
  const md = `## [Unreleased]

### 추가
- 새 기능

## [0.1.0] - 2026-12-18
- 최초 배포
`;
  const releases = parseChangelog(md);
  assert.equal(releases.length, 2);
  assert.equal(releases[0].unreleased, true);
  assert.equal(releases[0].version, 'Unreleased');
  assert.deepEqual(releases[0].sections[0].items, ['새 기능']);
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
  assert.deepEqual([r.version, r.date, r.unreleased], ['0.3.0', null, false]);
});
test('parseChangelog: 윈도우 줄바꿈(CRLF)으로 적어도 같은 결과다', () => {
  // [L2·EP] 줄 끝의 \r이 버전·날짜·항목에 묻어나지 않는다
  const md = '## [0.2.0] - 2026-12-19\n\n### 추가\n- 기능 A\n- 기능 B\n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n';
  assert.deepEqual(parseChangelog(md.replace(/\n/g, '\r\n')), parseChangelog(md));
  assert.equal(parseChangelog(md.replace(/\n/g, '\r\n'))[0].date, '2026-12-19');
});
// [L2·BV] Unreleased는 대소문자를 가리지 않고 알아보고, 비어 있으면(빈 줄·공백뿐) 뺀다
for (const head of ['Unreleased', 'UNRELEASED', 'unreleased']) {
  test(`parseChangelog: 빈 줄과 공백뿐인 [${head}]는 제외한다`, () => {
    assert.deepEqual(parseChangelog(`## [${head}]\n\n   \n\n## [0.1.0] - 2026-12-18\n- 최초 배포\n`).map(r => r.version), ['0.1.0']);
  });
  test(`parseChangelog: 내용이 있는 [${head}]는 출시 전으로 표시한다`, () => {
    const [r] = parseChangelog(`## [${head}]\n- 다음 버전에 들어갈 것\n`);
    assert.deepEqual([r.version, r.unreleased, r.date], [head, true, null]);
  });
}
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

test('loadChangelog: package.json 버전이 CHANGELOG.md에 적혀 있다 (실제 저장소 파일)', () => {
  // [Inv] 버전을 올리면 CHANGELOG.md의 [Unreleased]를 그 버전으로 묶는다 (AGENTS.md npm 배포)
  const data = loadChangelog();
  assert.match(data.version, /^\d+\.\d+\.\d+/);
  assert.ok(data.releases.length >= 2);
  assert.ok(data.releases.some(r => r.version === data.version));
});

test('loadChangelog: 넘겨준 두 파일에서 버전과 변경 내역, 원문을 읽는다', () => {
  // [L1·EP]
  const md = '## [1.4.0] - 2027-03-02\n### 추가\n- 새 화면\n\n## [1.3.0] - 2027-02-01\n- 이전 버전\n';
  const data = loadChangelog({ changelogPath: file('CHANGELOG.md', md), pkgPath: file('package.json', JSON.stringify({ name: 'duggle', version: '1.4.0' })) });
  assert.equal(data.version, '1.4.0');
  assert.equal(data.raw, md);
  assert.deepEqual(data.releases.map(r => [r.version, r.date]), [['1.4.0', '2027-03-02'], ['1.3.0', '2027-02-01']]);
  assert.deepEqual(data.releases[0].sections, [{ title: '추가', items: ['새 화면'] }]);
});

test('loadChangelog: 파일이 없어도 안전하게 빈 결과를 반환한다', () => {
  // [L2·EP·invalid] 둘 다 없음
  const data = loadChangelog({
    changelogPath: join(tmp, 'missing.md'),
    pkgPath: join(tmp, 'missing.json'),
  });
  assert.equal(data.version, '');
  assert.deepEqual(data.releases, []);
  assert.equal(data.raw, '');
});
test('loadChangelog: package.json만 없으면 버전은 비고 변경 내역은 읽는다', () => {
  // [L2·EP·invalid]
  const data = loadChangelog({ changelogPath: file('CHANGELOG.md', '## [0.1.0] - 2026-12-18\n- 최초 배포\n'), pkgPath: join(tmp, 'missing.json') });
  assert.equal(data.version, '');
  assert.deepEqual(data.releases.map(r => r.version), ['0.1.0']);
});
test('loadChangelog: CHANGELOG.md만 없으면 버전은 읽고 변경 내역은 빈다', () => {
  // [L2·EP·invalid]
  const data = loadChangelog({ changelogPath: join(tmp, 'missing.md'), pkgPath: file('package.json', JSON.stringify({ version: '0.2.0' })) });
  assert.deepEqual([data.version, data.releases, data.raw], ['0.2.0', [], '']);
});
// [L2·EP·invalid] package.json을 읽었지만 버전을 못 얻는 경우
for (const [name, text] of [['깨진 JSON', '{ "version": "0.2'], ['version이 없는 JSON', JSON.stringify({ name: 'duggle' })]])
  test(`loadChangelog: package.json이 ${name}이면 버전이 빈다`, () => {
    const data = loadChangelog({ changelogPath: file('CHANGELOG.md', '## [0.1.0] - 2026-12-18\n- 최초 배포\n'), pkgPath: file('package.json', text) });
    assert.equal(data.version, '');
    assert.equal(data.releases.length, 1, '변경 내역은 그대로 읽는다');
  });
