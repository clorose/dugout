// 프로젝트 별칭: "뷰티 블로그" → ~/code/beauty-blog 처럼 사용자가 부르는 이름.
// AI의 메모리가 아니라 duggle이 저장한다 (~/.dugout/aliases.json). 그래서 나누는 AI가 Claude든 다른 AI든 같은 별칭을 쓴다.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { tilde, untilde } from './folders.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'aliases.json');
// 별칭은 공백·대소문자 차이를 무시하고 비교한다
export const aliasKey = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

// → { 별칭: '~/경로' }
export function loadAliases() {
  try { const r = JSON.parse(readFileSync(FILE(), 'utf8')); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; } catch { return {}; }
}
// 같은 별칭을 다시 등록하면 새 경로로 바꾼다. path가 null이면 지운다
export function saveAlias(alias, path) {
  const name = String(alias ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error(tt('err.aliasEmpty'));
  if (name.length > 40) throw new Error(tt('err.aliasTooLong'));
  const all = loadAliases();
  for (const k of Object.keys(all)) if (aliasKey(k) === aliasKey(name)) delete all[k];
  if (path) all[name] = tilde(untilde(String(path)));
  const tmp = FILE() + '.tmp';
  writeFileSync(tmp, JSON.stringify(all, null, 2));
  renameSync(tmp, FILE());
  return all;
}
// 사용자가 부른 말이 등록된 별칭이면 그 경로 (~ 펼침), 아니면 null
export function resolveAlias(said, all = loadAliases()) {
  const k = aliasKey(said);
  if (!k) return null;
  const hit = Object.entries(all).find(([a]) => aliasKey(a) === k);
  return hit ? untilde(hit[1]) : null;
}
