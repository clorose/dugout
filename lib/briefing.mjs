// 브리핑: 안 본 답을 모아 설정에서 정한 모델(lib/models.mjs의 briefing)이 한 줄씩 정리하고 답장 초안을 쓴다. 웹 브리핑의 [요약]과 Discord의 !브리핑이 같이 쓴다.
//   읽는 것: 답 기다림·머지 대기 방의 마지막 답, 안 본 답이 있는 열린 세션의 마지막 답
//   todo를 켜면(Discord 아침 브리핑) 최근에 일한 프로젝트의 TODO.md에서 다음 할 일도 한 줄씩 뽑는다
// 답장은 그 답이 나온 방·세션으로 간다 (reply). 초안은 사용자가 보내기 전에는 아무 데도 안 간다.
// 정리만으로는 본 것으로 치지 않는다. 열어 보거나 답장해야 답 기다림에서 내려간다.
import { openOf } from './workspace.mjs';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ROOT, isRoom, loadState, loadHistory, sinceClear, appendHistory, markSeen } from './room.mjs';
import { indexedRooms } from './dashboard.mjs';
import { inBriefing, isIgnored, loadTags, sessionWait, markSessions, timesOf } from './tags.mjs';
import { liveSessions, sessionDetail, sendToSession, markSessionSeen } from './live.mjs';
import { sendToRoom, roomCommand } from './engine.mjs';
import { workOf } from './worktree.mjs';
import { MERGE } from './dispatch.mjs';
import { askFor, modelFor, nameOf } from './models.mjs';
import { withoutRemoved } from './projects.mjs';
import { untilde } from './folders.mjs';
import { tt, currentLocale } from './i18n.mjs';
import { prompt, words } from './prompts.mjs';

const MAX = 20;       // 한 번에 정리할 답 수 (최근 순). 넘친 수는 more로 알린다
const MAX_TODO = 8;   // TODO.md를 읽을 프로젝트 수 (최근 순)
// 긴 답은 앞과 뒤만 (결과는 앞에, 사용자에게 묻는 말은 대개 맨 끝에 있다)
const clip = (s, head = 800, tail = 2000) => { s = String(s ?? '').trim(); return s.length > head + tail ? `${s.slice(0, head)}\n${words().cut}\n${s.slice(-tail)}` : s; };

function roomItem(r) {
  const last = sinceClear(loadHistory(join(ROOT, r.id))).findLast(e => e.kind === 'ai' || e.kind === 'end');
  const text = last?.kind === 'end' && last.proposal ? `${last.text}\n${last.proposal.text}` : last?.text;
  return { kind: 'room', id: r.id, title: r.title, projectName: r.projectName, status: r.status, files: r.files, canReply: true, at: r.mtime, text };
}
async function sessionItem(x) {
  const d = await sessionDetail(x.id).catch(() => null);
  return { kind: 'session', id: x.id, title: x.title ?? tt('common.untitled'), projectName: x.projectName, status: 'waiting', canReply: !!x.canReply, at: x.reply?.ts ?? x.since ?? 0, text: d?.text || d?.screen || x.reply?.text };
}
// 브리핑할 수 있는 대화 → [{ id, at, need, make }] 최근 순. need = 따로 고르지 않았을 때 들어가는 것
function candidates({ rooms, sessions }) {
  const off = loadTags().ignored, times = timesOf(); // 브리핑에서 무시한 것은 요약에도 넣지 않는다
  const listed = (x, at, status) => inBriefing({ status, unseen: x.unseen, readAt: x.readAt, at }, times);
  return [
    // 입력 대기·머지 대기, 그리고 아직 안 읽은 토론 결론 (토론은 입력 대기가 아니지만 결과는 알려 준다)
    ...rooms.filter(r => !r.archived && r.mode !== 'group' && !isIgnored(r, off)).map(r => ({ id: r.id, at: r.mtime, listed: listed(r, r.mtime, r.asking ? 'blocked' : r.status), need: r.status === 'waiting' || r.status === 'merge' || r.unseen && r.mode !== 'solo', make: () => roomItem(r) })),
    ...sessions.filter(x => !x.archived && !isIgnored(x, off)).map(x => ({ id: x.id, at: x.reply?.ts ?? x.since ?? 0, listed: listed(x, x.reply?.ts ?? x.since ?? 0, ['blocked', 'waiting'].includes(x.state) ? 'blocked' : x.status), need: !!(x.wait ?? sessionWait(x)), make: () => sessionItem(x) })),
  ].sort((a, b) => b.at - a.at);
}
// ids = 사용자가 고른 것만. 고른 것은 수를 줄이지 않는다
async function collect({ rooms, sessions, ids = null }) {
  const all = candidates({ rooms, sessions }).filter(t => ids ? ids.includes(t.id) : t.need), todo = ids ? all : all.slice(0, MAX);
  return { items: await Promise.all(todo.map(t => t.make())), more: all.length - todo.length };
}
// 브리핑을 받기 전에 보여 줄 것. AI를 부르지 않는다 → { model, items: [{ id, kind, title, projectName, at, need, pick, saved, chars }] }
//   pick = 처음에 골라 두는 것(설정에서 브리핑에 나오게 한 것만), saved = 정리해 둔 것이 있고 답이 그대로라 AI에게 보내지 않는다, chars = 보낼 글자 수
export async function briefPlan({ rooms = indexedRooms(), sessions } = {}) {
  sessions = withoutRemoved(sessions ?? markSessions(await liveSessions())); rooms = withoutRemoved(rooms);
  const saved = savedLines(), by = modelFor('briefing'); let n = 0;
  const items = await Promise.all(candidates({ rooms, sessions }).map(async t => ({ need: !!t.need, listed: t.listed, x: await t.make() })));
  return { model: by && nameOf(by), items: items.filter(({ x, need }) => need || x.text?.trim()).map(({ x, need, listed }) => ({ id: x.id, kind: x.kind, title: x.title, projectName: x.projectName, at: x.at, need, pick: need && listed && n++ < MAX, saved: saved[x.id]?.h === print(x), chars: clip(x.text).length })) };
}
function todosOf(rooms, sessions) {
  const seen = new Map();
  for (const r of [...rooms, ...sessions]) {
    if (seen.size >= MAX_TODO) break;
    if (!r.project || seen.has(r.project)) continue;
    let text; try { text = readFileSync(join(untilde(r.project), 'TODO.md'), 'utf8').trim(); } catch { continue; }
    if (text) seen.set(r.project, { projectName: r.projectName, text: clip(text, 3000, 0) });
  }
  return [...seen.values()];
}

// 글은 locales/prompts/<언어>/briefing.md
const PROMPT = (items, todos) => {
  const w = words(), wrap = ([open, close], text) => `${open}\n${text}\n${close}`;
  return prompt('briefing', {
    mergeDraft: tt('brief.mergeDraft'),
    items: items.map((x, i) => wrap(w.reply(i + 1, { project: x.projectName ?? w.none, title: x.title, files: x.files || x.status === 'merge' ? x.files : null }), clip(x.text) || w.unread)).join('\n\n'),
    todos: todos.map((t, i) => wrap(w.todo(i + 1, { project: t.projectName }), t.text)).join('\n\n'),
  });
};

function parse(out) {
  const m = String(out).match(/\{[\s\S]*\}/);
  try { const o = JSON.parse(m[0]); return { items: Array.isArray(o.items) ? o.items : [], todos: Array.isArray(o.todos) ? o.todos : [] }; }
  catch { throw new Error(tt('err.briefParse')); }
}
const str = s => typeof s === 'string' ? s.trim() : '';
const oneLine = s => str(s).replace(/\s+/g, ' ');

// 정리한 것을 저장해 두고(save), 답이 바뀐 대화만 다시 AI에게 맡긴다. 답 전문은 저장하지 않는다
//   <ROOT>/brief.json { 대화 id: { at, h: 답의 지문, line, ask, draft } }
const SAVED = () => join(ROOT, 'brief.json');
export const savedLines = () => { try { const o = JSON.parse(readFileSync(SAVED(), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
// 언어를 바꾸면 다시 정리하게 언어도 지문에 넣는다 (한국어는 전에 저장한 것을 그대로 쓰게 뺀다)
const print = x => createHash('sha256').update(`${x.status} ${x.text ?? ''}${currentLocale() === 'ko' ? '' : ` ${currentLocale()}`}`).digest('hex').slice(0, 16);
function saveLines(items) {
  const all = savedLines(), old = Date.now() - 7 * 864e5;
  for (const [id, x] of Object.entries(all)) if (!(x.at > old)) delete all[id];
  for (const x of items) all[x.id] = { at: x.at, h: print(x), line: x.line, ask: x.ask, draft: x.draft };
  writeFileSync(SAVED() + '.tmp', JSON.stringify(all), { mode: 0o600 }); renameSync(SAVED() + '.tmp', SAVED());
}

// → { items: [{ kind, id, title, projectName, status, canReply, at, line, ask, draft, text(답 전문) }], todos: [{ projectName, line }], more }
//   ids를 주면 그 대화만 정리한다 (웹의 브리핑 창). 물어보는 답이 먼저, 그 안에서 최근 순. 정리할 것이 없으면 AI를 부르지 않는다
export async function briefing({ ai = askFor('briefing'), todo = false, save = false, rooms = indexedRooms(), sessions, ids = null } = {}) {
  sessions = withoutRemoved(sessions ?? markSessions(await liveSessions())); rooms = withoutRemoved(rooms); // 삭제한 프로젝트는 브리핑에서도 뺀다
  const { items, more } = await collect({ rooms, sessions, ids });
  const todos = todo ? todosOf(rooms, sessions) : [];
  if (!items.length && !todos.length) return { items: [], todos: [], more: 0 };
  const saved = save ? savedLines() : {}, kept = x => saved[x.id]?.h === print(x) ? saved[x.id] : null, fresh = items.filter(x => !kept(x));
  const r = { items: [], todos: [] };
  for (let i = 0; i < fresh.length || !i && todos.length; i += MAX) { // 많이 골랐으면 나눠서 맡긴다
    const got = parse(await ai(PROMPT(fresh.slice(i, i + MAX), i ? [] : todos))); if (!i) r.todos = got.todos;
    r.items.push(...got.items.filter(x => Number(x?.n) >= 1 && Number(x.n) <= MAX).map(x => ({ ...x, n: Number(x.n) + i })));
  }
  const of = (list, i) => list.find(x => Number(x?.n) === i + 1) ?? {};
  const out = {
    more,
    items: items.map(x => {
      const a = kept(x) ?? of(r.items, fresh.indexOf(x)), text = x.text;
      // AI가 빠뜨린 답도 빼지 않는다 (답의 첫 줄을 그대로 보여 준다)
      return { ...x, line: oneLine(a.line) || oneLine(String(text ?? '').split('\n').find(l => l.trim())).slice(0, 140) || tt('brief.unreadable'), ask: a.ask === true, draft: x.canReply ? str(a.draft) : '' };
    }).sort((a, b) => b.ask - a.ask || b.at - a.at),
    todos: todos.map((t, i) => ({ projectName: t.projectName, line: oneLine(of(r.todos, i).line) })).filter(t => t.line),
  };
  if (save) saveLines(out.items);
  return out;
}

// 브리핑 항목에 답장한다: 그 방이나 그 세션으로 → 무엇을 했는지 한 줄
// 작업 방에 "머지해"라고만 하면 한 번에 지시처럼 AI에게 넘기지 않고 lycao가 직접 합친다
export async function reply({ kind, id }, text, { send = sendToRoom, sendSession = sendToSession } = {}) {
  text = str(text); id = String(id);
  if (!text) throw new Error(tt('err.nothingToSay'));
  if (kind === 'session') { await sendSession(id, text); markSessionSeen(id); return tt('srv.sent'); }
  const dir = join(ROOT, id);
  if (kind !== 'room' || !/^[\p{L}\p{N}._-]+$/u.test(id) || id.includes('..') || !isRoom(dir)) throw new Error(tt('err.noRoom'));
  const st = loadState(dir), wt = st?.worktree;
  const left = MERGE.test(text) && wt && !wt.done ? workOf(st.cwd, wt) : null; // 합친 뒤에도 폴더가 남으므로 합칠 것이 있는지 본다. 없으면 AI에게 말로 보낸다
  if (left?.files || left?.commits || MERGE.test(text) && openOf(st)) {
    const r = await roomCommand(dir, { name: '머지', args: '' });
    if (!r.closed && !r.done) throw new Error(r.text ?? tt('err.briefMergeFailed'));
    const done = r.text.split('\n')[0].replace(/^✅\s*/u, '');
    appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'merge', text: done, git: r.git });
    markSeen(dir);
    return done;
  }
  send(dir, text); markSeen(dir);
  return tt('srv.sent');
}

// "1/ 응 커밋해 2/ 테스트도 돌려" → [{ n: 1, text }, …]. 번호는 커지는 순서로만 센다 (글 속의 "1/2"를 번호로 보지 않게)
// 번호가 없으면 항목이 하나일 때만 그 항목으로 보낸다. 어디로 갈지 모르면 빈 배열
export function parseReplies(text, count) {
  text = String(text).trim();
  const marks = [];
  for (const m of text.matchAll(/(?:^|\s)(\d{1,2})\s*(?:\/(?!\d)|[.)](?=\s))/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= count && n > (marks.at(-1)?.n ?? 0)) marks.push({ n, from: m.index, to: m.index + m[0].length });
  }
  if (marks[0]?.from === 0) return marks.map((m, i) => ({ n: m.n, text: text.slice(m.to, marks[i + 1]?.from).trim() })).filter(x => x.text);
  return count === 1 && text ? [{ n: 1, text }] : [];
}

// ---------- 매일 정해진 시각 ----------
// "9", "9시", "09:30", "9시 30분", "9시 반" → "09:30" | null
export function parseTime(s) {
  const m = String(s).trim().match(/^(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분|\s*(반))?)?$/);
  if (!m) return null;
  const h = Number(m[1]), min = m[4] ? 30 : Number(m[2] ?? m[3] ?? 0);
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null;
}
export const dayOf = d => d.toLocaleDateString('sv');
// 오늘 치를 보낼 때인지. 그 시각에 컴퓨터가 자고 있었으면 깨어났을 때 보낸다
export const isDue = (cfg, now = new Date()) => !!cfg?.time && cfg.last !== dayOf(now) && now.toTimeString().slice(0, 5) >= cfg.time;
