import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChangelog, loadChangelog } from '../lib/changelog.mjs';

test('parseChangelog: 버전·날짜·섹션을 파싱하고 빈 Unreleased는 제외한다', () => {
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

test('loadChangelog: 실제 프로젝트의 package.json과 CHANGELOG.md를 읽는다', () => {
  const data = loadChangelog();
  assert.match(data.version, /^\d+\.\d+\.\d+/);
  assert.ok(data.releases.length >= 2);
  assert.ok(data.releases.some(r => r.version === data.version));
});

test('loadChangelog: 파일이 없어도 안전하게 빈 결과를 반환한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'duggle-cl-'));
  try {
    const data = loadChangelog({
      changelogPath: join(dir, 'missing.md'),
      pkgPath: join(dir, 'missing.json'),
    });
    assert.equal(data.version, '');
    assert.deepEqual(data.releases, []);
    assert.equal(data.raw, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
