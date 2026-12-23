// 사용자가 바꾼 대화 제목(방·열린 세션). 원래 제목은 그대로 두고 duggle에서 보이는 이름만 바꾼다
//   저장: <ROOT>/titles.json { id: { title, by? } }. 일하는 중인 방의 state.json은 토론 프로세스가 쓰고 있어서 거기에 적지 않는다
//   tmux 칸 번호는 다른 대화가 다시 쓴다. 그래서 어느 대화였는지(by)를 같이 적고, 다르면 원래 제목으로 보여 준다
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

export const TITLE_MAX = 80;
const FILE = root => join(root, 'titles.json');
export function loadTitles(root = ROOT) { try { const t = JSON.parse(readFileSync(FILE(root), 'utf8')); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; } catch { return {}; } }
const talkOf = x => x?.source === 'tmux' ? x.claudeId ?? x.session ?? null : null;

// 비우면 원래 제목으로 되돌린다. session = 열린 세션이면 그 줄 (tmux 칸을 가리려고) → 바꾼 제목 | null
export function setTitle(id, title, session = null) {
  if (typeof id !== 'string' || !id || (title != null && typeof title !== 'string')) throw new Error(tt('err.badTitle'));
  const all = loadTitles(), t = [...(title ?? '').replace(/\s+/g, ' ').trim()].slice(0, TITLE_MAX).join(''), by = talkOf(session);
  if (t) all[id] = { title: t, ...(by && { by }) }; else delete all[id];
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(FILE(ROOT) + '.tmp', JSON.stringify(all), { mode: 0o600 }); renameSync(FILE(ROOT) + '.tmp', FILE(ROOT));
  return t || null;
}
// 바꾼 제목을 입힌다. ownTitle = 원래 제목
export const named = (x, titles = loadTitles()) => { const n = Object.hasOwn(titles, x.id) ? titles[x.id] : null; return n?.title && (!n.by || n.by === talkOf(x)) ? { ...x, title: n.title, ownTitle: x.title ?? null } : x; };
