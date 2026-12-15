// 태그와 보관: 대화(방·열린 세션)에 맥처럼 색 점을 단다. 회색이 보관이다.
//   입력 대기 = AI가 답을 마치고 사용자의 입력을 기다리는 대화. 읽었는지가 아니라 대화 상태로 정한다
//     (Orca나 터미널에서 답해도 똑같이 풀린다). 기본은 다 보여 주고, 보관한 것만 뺀다
//   보관 = 사용자가 회색을 단 것(뗄 때까지), 또는 입력 대기로 AUTO_DAYS 넘게 둔 것(AI가 새로 답하면 풀린다)
//   저장: <ROOT>/tags.json { tags: { id: 색 }, kept: { id: 저절로 보관을 푼 시각 } }
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';

export const COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
export const ARCHIVE = 'gray';
export const AUTO_DAYS = 2;

const FILE = () => join(ROOT, 'tags.json');
export function loadTags() {
  try { const j = JSON.parse(readFileSync(FILE(), 'utf8')); return { tags: j.tags ?? {}, kept: j.kept ?? {} }; } catch { return { tags: {}, kept: {} }; }
}
function save(t) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(t)); renameSync(FILE() + '.tmp', FILE()); }

// color: COLORS 중 하나 | null(떼기). 저절로 보관된 대화에서 회색을 떼면 그때부터 다시 AUTO_DAYS를 센다
export function setTag(id, color, now = Date.now()) {
  if (!id || (color != null && !COLORS.includes(color))) throw new Error('알 수 없는 태그');
  const t = loadTags();
  if (color) t.tags[id] = color; else delete t.tags[id];
  if (color === ARCHIVE) delete t.kept[id]; else if (color == null) t.kept[id] = now;
  save(t); return t;
}

// 대화 하나에 tag, archived('tag' | 'auto' | null)를 붙인다
//   wait: 입력 대기인지, at: 입력 대기가 된 시각(마지막 답)
export function markArchive(x, { wait, at }, t = loadTags(), now = Date.now()) {
  const tag = t.tags[x.id] ?? null, from = Math.max(at ?? 0, t.kept[x.id] ?? 0);
  x.tag = tag;
  x.wait = !!wait;
  x.archived = tag === ARCHIVE ? 'tag' : wait && from && now - from > AUTO_DAYS * 864e5 ? 'auto' : null;
  return x;
}

// 열린 세션의 입력 대기: 쉬는 중이고 허락을 기다리거나 마지막 답이 있을 때
export const sessionWait = x => x.status !== 'working' && (['blocked', 'waiting'].includes(x.state) || !!x.reply?.text);
export const markSessions = (list, t = loadTags(), now = Date.now()) => list.map(x => markArchive(x, { wait: sessionWait(x), at: x.reply?.ts ?? x.since ?? null }, t, now));
