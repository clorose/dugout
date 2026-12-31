#!/usr/bin/env node
// notes/ko.md에서 그 버전의 글을 뽑는다. 네 언어 가운데 하나라도 글이 없으면 실패해서 배포가 멈춘다.
// 사용법: node scripts/release-notes.mjs [lycao-v0.1.0 | 0.1.0]
import { loadChangelog, missingNotes } from '../lib/changelog.mjs';
import { tt } from '../lib/i18n.mjs';

const rawArg = process.argv[2] || '';
const target = rawArg.replace(/^(?:lycao-)?v/i, '').trim();
const cl = loadChangelog();
const ver = target || cl.version;

const rel = cl.releases.find(r => r.version === ver), none = missingNotes(ver);
if (none.length) {
  console.error(tt('rel.noEntry', { ver: ver || tt('rel.empty'), files: none.map(l => `notes/${l}.md`).join(', ') }));
  process.exit(1);
}

console.log(rel.body);
