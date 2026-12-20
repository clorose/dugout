#!/usr/bin/env node
// CHANGELOG.md(SSoT)에서 특정 버전의 릴리즈 노트를 추출한다.
// 사용법: node scripts/release-notes.mjs [v0.2.0 | 0.2.0]
import { loadChangelog } from '../lib/changelog.mjs';

const rawArg = process.argv[2] || '';
const target = rawArg.replace(/^v/i, '').trim();
const cl = loadChangelog();
const ver = target || cl.version;

const rel = cl.releases.find(r => !r.unreleased && r.version === ver);
if (!rel) {
  console.error(`CHANGELOG.md에서 버전 ${ver || '(비어 있음)'} 항목을 찾지 못했습니다.`);
  process.exit(1);
}

console.log(rel.body);
