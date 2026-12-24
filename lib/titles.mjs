// 사용자가 바꾼 대화 제목(방·열린 세션). 원래 제목은 그대로 두고 duggle에서 보이는 이름만 바꾼다
//   저장: <ROOT>/titles.json { id: { title, by?, talk? } }. 일하는 중인 방의 state.json은 토론 프로세스가 쓰고 있어서 거기에 적지 않는다
//   talk = 그 대화의 기록 파일 이름. 세션이 닫힌 뒤에도 하던 대화 가져오기 목록(lib/adopt.mjs)에서 바꾼 이름으로 찾을 수 있게 한다
//   tmux 칸 번호는 다른 대화가 다시 쓴다. 그래서 어느 대화였는지(by)를 같이 적고, 다르면 원래 제목으로 보여 준다
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

export const TITLE_MAX = 80;
const FILE = root => join(root, 'titles.json');
export function loadTitles(root = ROOT) { try { const t = JSON.parse(readFileSync(FILE(root), 'utf8')); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; } catch { return {}; } }
const talkOf = x => x?.source === 'tmux' ? x.claudeId ?? x.session ?? null : null;

const save = all => { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE(ROOT) + '.tmp', JSON.stringify(all), { mode: 0o600 }); renameSync(FILE(ROOT) + '.tmp', FILE(ROOT)); };
const talkName = file => file ? basename(file, '.jsonl') : null;

// 비우면 원래 제목으로 되돌린다. session = 열린 세션이면 그 줄 (tmux 칸을 가리려고), file = 그 대화의 기록 파일 → 바꾼 제목 | null
export function setTitle(id, title, session = null, file = null) {
  if (typeof id !== 'string' || !id || (title != null && typeof title !== 'string')) throw new Error(tt('err.badTitle'));
  const all = loadTitles(), t = [...(title ?? '').replace(/\s+/g, ' ').trim()].slice(0, TITLE_MAX).join(''), by = talkOf(session), talk = talkName(file);
  if (t) all[id] = { title: t, ...(by && { by }), ...(talk && { talk }) }; else delete all[id];
  save(all);
  return t || null;
}
// 전에 바꾼 제목에 기록 파일을 이어 둔다 (그 대화를 열 때)
export function linkTitle(id, file) { const all = loadTitles(), n = Object.hasOwn(all, id) ? all[id] : null; if (!n || n.talk || n.by || !file) return; n.talk = talkName(file); save(all); }
// 기록 파일 이름 → 바꾼 제목
export const talkTitles = (titles = loadTitles()) => new Map(Object.values(titles).filter(n => n?.title && (n.talk ?? n.by)).map(n => [n.talk ?? n.by, n.title]));
// 바꾼 제목을 입힌다. ownTitle = 원래 제목
export const named = (x, titles = loadTitles()) => { const n = Object.hasOwn(titles, x.id) ? titles[x.id] : null; return n?.title && (!n.by || n.by === talkOf(x)) ? { ...x, title: n.title, ownTitle: x.title ?? null } : x; };
