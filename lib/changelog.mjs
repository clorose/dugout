// 업데이트 노트(CHANGELOG.md) 파서. CHANGELOG.md를 단일 원본(SSoT)으로 읽는다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_CHANGELOG = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const DEFAULT_PKG = fileURLToPath(new URL('../package.json', import.meta.url));

/**
 * Keep a Changelog 형식의 마크다운을 버전별 배열로 파싱한다.
 * 비어 있는 [Unreleased] 섹션은 제외한다.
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
    if (cur.unreleased && !body) { cur = null; bodyLines = []; return; }
    cur.body = body;
    cur.sections = parseSections(body);
    releases.push(cur);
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
        unreleased: version.toLowerCase() === 'unreleased',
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

export function loadChangelog({ changelogPath = DEFAULT_CHANGELOG, pkgPath = DEFAULT_PKG } = {}) {
  let version = '';
  try { version = JSON.parse(readFileSync(pkgPath, 'utf8')).version || ''; } catch {}
  let raw = '';
  try { raw = readFileSync(changelogPath, 'utf8'); } catch {}
  return { version, releases: parseChangelog(raw), raw };
}
