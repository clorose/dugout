#!/usr/bin/env node
// CHANGELOG.md(SSoT)에서 특정 버전의 릴리즈 노트를 추출한다.
// 사용법: node scripts/release-notes.mjs [lycao-v0.1.0 | 0.1.0]
import { loadChangelog } from '../lib/changelog.mjs';
import { tt } from '../lib/i18n.mjs';

const rawArg = process.argv[2] || '';
const target = rawArg.replace(/^(?:lycao-)?v/i, '').trim();
const cl = loadChangelog();
const ver = target || cl.version;

const rel = cl.releases.find(r => !r.unreleased && r.version === ver);
if (!rel) {
  console.error(tt('rel.noEntry', { ver: ver || tt('rel.empty') }));
  process.exit(1);
}

console.log(rel.body);
