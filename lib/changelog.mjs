// 업데이트 노트. notes/<언어>.md를 버전별로 나눠 읽는다. 버전 목록은 한국어 파일을 따르고, 고른 언어의 글이 없는 버전은 한국어로 보인다
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from './i18n.mjs';

const NOTES = fileURLToPath(new URL('../notes', import.meta.url));
const DEFAULT_PKG = fileURLToPath(new URL('../package.json', import.meta.url));

/**
 * Keep a Changelog 형식의 마크다운을 버전별 배열로 파싱한다.
 * [Unreleased]는 아직 안 나온 것이라 뺀다.
 */
export function parseChangelog(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const releases = [];
  let cur = null;
  let bodyLines = [];

  const flush = () => {
    if (!cur) return;
    const body = bodyLines.join('\n').trim();
    cur.body = body;
    cur.sections = parseSections(body);
    if (cur.version.toLowerCase() !== 'unreleased') releases.push(cur);
    cur = null;
    bodyLines = [];
  };

  for (const line of lines) {
    const m = /^##\s+\[([^\]]+)\](?:\s*-\s*(\S+))?\s*$/.exec(line);
    if (m) {
      flush();
      const version = m[1].trim();
      cur = {
        version,
        date: m[2]?.trim() || null,
        body: '',
        sections: [],
      };
    } else if (cur) {
      bodyLines.push(line);
    }
  }
  flush();
  return releases;
}

function parseSections(body) {
  if (!body) return [];
  const sections = [];
  let cur = null;
  for (const line of body.split('\n')) {
    const h = /^###\s+(.+)$/.exec(line);
    if (h) {
      cur = { title: h[1].trim(), items: [] };
      sections.push(cur);
      continue;
    }
    const item = /^\s*[-*]\s+(.+)$/.exec(line);
    if (item) {
      if (!cur) { cur = { title: null, items: [] }; sections.push(cur); }
      cur.items.push(item[1].trim());
    } else if (cur && cur.items.length && /^\s+\S/.test(line)) {
      cur.items[cur.items.length - 1] += ' ' + line.trim();
    }
  }
  return sections.filter(s => s.items.length > 0);
}

const read = f => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
export function loadChangelog({ dir = NOTES, pkgPath = DEFAULT_PKG, locale = 'ko' } = {}) {
  let version = ''; try { version = JSON.parse(readFileSync(pkgPath, 'utf8')).version || ''; } catch {}
  const of = l => parseChangelog(read(join(dir, `${l}.md`))), mine = SUPPORTED_LOCALES.some(l => l.code === locale) && locale !== 'ko' ? of(locale) : [];
  return { version, releases: of('ko').map(r => mine.find(m => m.version === r.version && m.body) ?? r) };
}
// 이 버전의 글이 없는 언어. 하나라도 있으면 배포하지 않는다 (scripts/release-notes.mjs)
export const missingNotes = (version, dir = NOTES) => SUPPORTED_LOCALES.map(l => l.code).filter(l => !parseChangelog(read(join(dir, `${l}.md`))).some(r => r.version === version && r.body));
