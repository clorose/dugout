// 한 번에 지시: "1/ my-app은 커밋 2/ 블로그는 테스트 돌려" 같은 글을 프로젝트별로 나눠서 각 프로젝트에 보낸다.
//   나누기: 설정에서 정한 모델(lib/models.mjs의 split)이 프로젝트 후보 목록을 보고 나눈다. 줄임말("블로그")도 후보에서 찾는다
//   애매하면(블로그가 여럿) 고르지 않고 후보를 돌려줘서 사용자에게 묻는다. 사용자가 고르면 그 말을 별칭으로 저장할 수 있다
//   등록된 별칭(lib/aliases.mjs)은 AI 판단보다 먼저 쓴다
//   번호로 쓰면("36/ 커밋해 B/ 테스트 돌려", "36번 커밋해") AI 없이 나눈다 (byNumber). 숫자는 채팅(lib/numbers.mjs), 글자는 그 프로젝트의 새 채팅이다
//   "7번 끝나면 8번에 이어서 해"는 7번이 끝날 때 8번에 시킨다 (after, lib/watch.mjs)
//   "36번에 커밋하라 하고"처럼 풀어 쓴 말은 AI가 번호를 보고 읽고, 받을 곳은 여기서 그 번호로 정한다
//   번호 없는 지시는 맨 위에 쓴다. 그 부분은 AI가 허들 대화(제목·마지막 말)를 읽고 받을 대화를 골라 둔다 (guess, why)
//     사용자가 확인하고 보낸다. 번호 붙은 줄은 그대로 번호를 따른다
//   받는 곳: 그 프로젝트에 열린 세션과 안 끝난 작업 방 중에서 나에게 묻고 있는 것, 그다음 가장 최근 것. 없으면 새 작업 방을 연다 (git이면 브랜치를 따로 만든다)
//   커밋·머지 요청: AI에게 넘기지 않고 그 프로젝트의 머지 대기 작업을 duggle이 직접 합친다
// 웹은 나눈 결과를 먼저 보여 주고, 사용자가 확인하면 보낸다 (plan → dispatch)
import { join, basename } from 'node:path';
import { realpathSync } from 'node:fs';
import { ROOT, appendHistory, loadHistory } from './room.mjs';
import { indexedRooms, canMerge } from './dashboard.mjs';
import { peerRooms, isFarRoom, tellPeerRoom } from './peer-rooms.mjs';
import { prepareRoom, openRoom, sendToRoom, roomCommand } from './engine.mjs';
import { projectFolders, tilde, untilde } from './folders.mjs';
import { loadAliases, resolveAlias } from './aliases.mjs';
import { collectSessions, markSessionSeen } from './live.mjs';
import { repoByName } from './servers.mjs';
import { say } from './queue.mjs';
import { byTarget, asking } from './hq.mjs';
import { assign } from './commander.mjs';
import { letterOf, numbers } from './numbers.mjs';
import { addWatch } from './watch.mjs';
import { askFor, nameOf } from './models.mjs';
import { tt } from './i18n.mjs';
import { prompt, words } from './prompts.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };

const clip = (t, n) => { t = String(t ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
// 글은 locales/prompts/<언어>/dispatch.md
const PROMPT = (projects, aliases, text, talks = [], nums = []) => prompt('dispatch', {
  nums: nums.join('\n'),
  projects: projects.map(p => { const al = Object.entries(aliases).filter(([, v]) => real(untilde(v)) === real(p)).map(([a]) => a); return `- ${basename(p)}: ${tilde(p)}${al.length ? ` · ${words().alias}: ${al.join(', ')}` : ''}`; }).join('\n'),
  talks: talks.map(t => `- ${t.id} · ${t.project} · ${clip(t.title, 60)} · ${clip(t.line, 240) || words().silent}`).join('\n'),
  text,
});

function parseItems(out) {
  const m = String(out).match(/\[[\s\S]*\]/);
  if (!m) throw new Error(tt('err.dispatchParse'));
  const arr = JSON.parse(m[0]);
  return arr.filter(x => x && typeof x.text === 'string' && x.text.trim()).map(x => ({
    said: typeof x.said === 'string' && x.said.trim() ? x.said.trim() : null,
    path: typeof x.path === 'string' ? x.path : null,
    candidates: Array.isArray(x.candidates) ? x.candidates.filter(c => typeof c === 'string') : [],
    text: x.text.trim(), merge: !!x.merge,
    num: /^(\d{1,3}|[A-Z]{1,2})$/.test(x.num ?? '') ? String(x.num) : null, after: /^\d{1,3}$/.test(x.after ?? '') ? Number(x.after) : null,
    talk: typeof x.talk === 'string' ? x.talk : null, why: typeof x.why === 'string' && x.why.trim() ? x.why.trim() : null,
  }));
}

// 그 프로젝트에서 이어 받을 작업 방: 가장 최근의, 머지·버리기 전인 작업 방
function targetOf(path, rooms) {
  const key = real(untilde(path));
  return rooms.find(r => r.mode === 'solo' && r.project && real(untilde(r.project)) === key && !r.closed) ?? null;
}

// 프로젝트 하나로 갈 때 받을 곳: options = 고를 수 있는 대화(열린 세션, 안 끝난 작업 방), target = 그중 먼저 고른 것, mergeTarget = 머지할 작업
function destOf(p, rooms, sessions, far = []) {
  const name = basename(p), key = real(p), mine = rooms.filter(r => r.project && real(untilde(r.project)) === key);
  const options = [
    ...sessions.filter(x => x.canReply && x.projectName === name).map(x => ({ kind: 'session', id: x.id, title: x.title ?? tt('common.untitled'), status: ['blocked', 'waiting'].includes(x.state) ? 'blocked' : x.status, at: x.reply?.ts ?? x.since ?? 0 })),
    ...mine.filter(r => r.mode === 'solo' && !r.closed).map(r => ({ kind: 'room', id: r.id, title: r.title, status: r.status, ...(r.copy && { copy: true }), ...(canMerge(r) && { canMerge: true }), at: r.mtime })),
    ...far.filter(r => r.projectName === name && !r.closed).map(r => ({ kind: 'room', id: r.id, title: r.title, status: r.status, at: r.mtime })), // 짝 기기의 폴더는 여기 없으니 이름으로 맞춘다. 합치는 것은 그 채널에서 한다
  ].map(x => ({ ...x, ask: asking(x.id, x.at) })).sort(byTarget).map(({ at, ...x }) => x);
  const m = mine.find(canMerge);
  return { path: tilde(p), name, options, target: options[0] ?? null, mergeTarget: m ? { id: m.id, title: m.title, status: m.status } : null };
}
// 항목 하나를 프로젝트에 잇는다. 웹에서 사용자가 프로젝트를 바꿀 때도 같은 규칙 (projects의 target · mergeTarget)
//   머지할 작업이 없는데 받을 대화가 있으면, "커밋해"는 그 AI에게 시키는 말이다 (열린 세션이면 "머지해"도)
export function resolveItem(it, d) {
  if (!d) return { ...it, path: null, name: null, target: null };
  const merge = it.merge && !!(d.mergeTarget || !d.target || d.target.kind !== 'session' && !COMMIT.test(it.text));
  return { ...it, merge, ...(it.merge && COMMIT.test(it.text) && { commit: true }), path: d.path, name: d.name, target: merge ? d.mergeTarget : d.target, error: merge && !d.mergeTarget ? tt('plan.noMerge') : null };
}

// "머지해"라고만 한 말. AI에게 넘기지 않고 duggle이 직접 합친다
export const MERGE = /^(?:(?:머지|가져와|가져오기|커밋|합치기|합쳐)(?:\s*해)?(?:\s*(?:줘|주세요))?|(?:please\s+)?(?:merge|commit)(?:\s+(?:it|this))?(?:\s+please)?|(?:マージ|コミット)(?:\s*して)?(?:\s*(?:ください|下さい))?|请?(?:合并|提交)(?:一下|吧)?)[.!。！]*$/i;
const COMMIT = /^(?:커밋|(?:please\s+)?commit|コミット|请?提交)/i;
// "36/ 커밋해 4,5/ 테스트 돌려" → [{ no: 36, text }, { no: 4, text }, { no: 5, text }]. "B/ 새 화면 만들어" → { n: 2, text } (n = 프로젝트의 자리). 번호로 시작하지 않으면 null
//   "36번 커밋해, 4번은 테스트 돌려" → 숫자와 같다. "7번 끝나면 8번에 이어서 해" → { no: 8, after: 7, text }
//   글 속의 "1/2"는 번호가 아니다. "3." "3)"은 줄 맨 앞에서만, 소문자 글자와 "3번"은 줄 맨 앞이나 쉼표 뒤, "끝나면" 뒤에서만 번호다
export function parseNumbers(text) {
  const r = splitNumbers(text);
  return r && !r.head ? r.parts : null;
}
// 번호 없는 지시는 맨 위에 쓴다: "커밋 내용 확인하고 답해\n1/ 테스트 돌려" → { head: '커밋 내용 확인하고 답해', parts: [{ no: 1, text }] }
//   맨 위에 번호 없는 말이 있으면 첫 번호는 줄 맨 앞에 있어야 번호다 (글 속의 "3/"을 번호로 잘못 읽지 않게)
//   all = 번호만 쓰고 아직 할 말을 안 쓴 것도 넣는다 (쓰는 동안 받을 곳을 보여 줄 때)
const KEY = '(?:\\d{1,3}|[A-Z]{1,2})', LOW = '(?:\\d{1,3}|[A-Za-z]|[A-Z]{2})', KEYS = k => `${k}(?:\\s*,\\s*${k})*`;
const MARKS = new RegExp([
  `(?:(?<=^|\\n)(?<low>${KEYS(LOW)})|(?<=^|\\s)(?<key>${KEYS(KEY)}))(?:\\/(?![\\w./-])|\\s+\\/(?!\\s*[\\w./-]))`,
  `(?<=^|\\n)(?<dot>\\d{1,3})[.)](?=\\s)`,
  `(?<=^|\\s|,)(?<word>\\d{1,3}(?:\\s*,\\s*\\d{1,3})*)번(?:(?:이|은|는)?\\s*(?:다\\s*)?(?<wait>끝나면)[,\\s]|(?:한테|에게|에|은|는)?(?=[\\s,]))`,
].map(x => `(?:${x})\\s*,?\\s*`).join('|'), 'g');
const seatOf = k => [...k].reduce((n, c) => n * 26 + c.toUpperCase().charCodeAt(0) - 64, 0); // 'A' → 1, 'AA' → 27
export function splitNumbers(text, { all = false } = {}) {
  text = String(text).trim(); const marks = [];
  for (const m of text.matchAll(MARKS)) {
    const { low, key, dot, word, wait } = m.groups, prev = marks.at(-1), gap = prev && text.slice(prev.end, m.index);
    if (word && !(m.index === 0 || text[m.index - 1] === '\n' || prev && (prev.wait && !gap.trim() || /,\s*$/.test(gap)))) continue;
    marks.push({ at: m.index, end: m.index + m[0].length, wait: !!wait, word: !!word, keys: (low ?? key ?? dot ?? word).split(',').map(x => x.trim()) });
  }
  if (!marks.length || (marks[0].at !== 0 && text[marks[0].at - 1] !== '\n')) return null;
  const parts = []; let after = null;
  marks.forEach((m, i) => {
    let body = text.slice(m.end, marks[i + 1]?.at).trim();
    if (!m.wait && marks[i + 1] && /^(?:(?:이\s*)?끝나면|(?:when|once|after)(?: it(?:'s| is))? (?:done|finished|finishes)|(?:が)?終わったら|(?:完成|做完|结束)(?:后|之后|以后)?)[,、，]?$/i.test(body)) m.wait = true; // "7/ 끝나면 8/ …"
    if (m.wait) { after = Number(m.keys[0]) || null; return; }
    if (marks[i + 1]) { if (marks[i + 1].word) body = body.replace(/(?<!라|다)고,$/, '기'); body = body.replace(/,$/, '').trim(); } // "돌리고, 4번은" → "돌리기"
    for (const k of m.keys) if (all || body) parts.push({ ...(/\d/.test(k) ? { no: Number(k) } : { n: seatOf(k) }), ...(after && { after }), text: body });
    after = null;
  });
  return { head: text.slice(0, marks[0].at).trim(), parts };
}
// 번호를 말로 풀어 써서 AI가 읽어야 하는 글: "36번에 커밋하라 하고 4번은 …"처럼 번호로 못 읽은 "N번"이 남았거나, 전해 달라는 말투다
const loose = (parts, text) => /\d\s*번/.test(text) && !/^\s*\w+(\s*,\s*\w+)*\s*\//.test(text) && parts.some(p => /(?<!\d)\d{1,3}번(?=\s|에|은|는|한테)/.test(p.text) || /(?:라고|라|다고)\s*(?:하고|해|하고는|전해|말해)(?:\s*(?:줘|주세요))?[.!]?$/.test(p.text));
// 번호 다음에 프로젝트 이름이나 별칭을 또 썼으면("1/ my-app은 커밋해") 이름이 이긴다. 그때의 1/ 2/는 화면의 번호가 아니라 그냥 순서다
function namedIn(text, names) {
  for (const [name, path] of names) {
    if (text.slice(0, name.length).toLowerCase() !== name.toLowerCase()) continue;
    const m = text.slice(name.length).match(/^(?:은|는|이|가|을|를|도|에|에서|에게)?[\s,:]+(?=\S)/);
    if (m) return { said: text.slice(0, name.length), path, text: text.slice(name.length + m[0].length).trim() };
  }
  return null;
}
// rows = 화면에 보이던 프로젝트 [{ n, name }] (n = 글자의 자리). 채팅은 저장된 번호로 찾는다. talkAt(번호) → 받을 수 있는 대화 | null(그런 번호가 없다) | false(말을 걸 수 없다)
function byNumber(parts, rows, dests, aliases, talkAt) {
  const names = [...[...dests.values()].map(d => [d.name, d.path]), ...Object.entries(aliases)].sort((a, b) => b[0].length - a[0].length);
  const byPath = p => dests.get(real(untilde(p)));
  const bad = (it, error) => ({ ...resolveItem(it, null), error });
  return parts.map(({ no, n, after, text }) => {
    const hit = namedIn(text, names), it = { said: null, text: hit?.text ?? text, merge: MERGE.test(hit?.text ?? text), no: no ? String(no) : letterOf(n), candidates: [] };
    if (after) {
      const a = talkAt(after); if (a == null) return bad(it, tt('plan.noTalkNumber', { n: after }));
      if (a) it.after = { id: a.id, title: a.title, no: after }; else it.after = { id: talkAt(after, true).id, title: talkAt(after, true).title, no: after };
      it.merge = false; // 그때 가서 할 일이라 그 채팅의 AI가 한다
    }
    if (hit) { const d = byPath(hit.path); return d ? resolveItem(it, d) : bad(it, tt('plan.folderMissing', { name: hit.said })); }
    if (n) { // 프로젝트의 새 채팅. 합치라는 말이면 그 프로젝트에서 합칠 것을 찾는다
      const row = rows.find(r => r.n === n), d = row && [...dests.values()].find(d => d.path === row.path);
      return d ? resolveItem(it, { ...d, target: { kind: 'new' } }) : bad(it, row ? tt('plan.folderMissing', { name: row.name }) : tt('plan.noProject', { n: it.no }));
    }
    const t = talkAt(no); if (t == null) return bad(it, tt('plan.noTalkNumber', { n: no })); if (!t) return bad(it, tt('plan.cantTell', { n: no }));
    const d = [...dests.values()].find(d => d.options.some(o => o.id === t.id));
    // "커밋해"는 받는 AI에게 하는 말이다. 그 대화가 머지 대기 작업일 때만 duggle이 합친다
    if (it.merge && !t.canMerge) it.merge = false;
    return d ? resolveItem(it, { ...d, target: t, mergeTarget: t.canMerge ? t : null }) : { ...it, merge: false, path: null, name: null, target: t, error: null }; // 프로젝트가 없는 채팅
  });
}

// → { items: [{ said, path, name, text, merge, target, candidates, error }], projects: [{ path, name, options, target, mergeTarget }] }
//   rows를 주면(브리핑) 번호로 쓴 글은 AI 없이 나눈다. preview = 쓰는 동안 번호마다 누가 받을지만 본다 (AI를 부르지 않는다)
//   candidates가 있으면 애매해서 고르지 않은 것 (사용자가 골라야 보낼 수 있다)
export async function plan(text, { ai = askFor('split'), sessions, rows = [], preview = false } = {}) {
  sessions ??= await collectSessions();
  const rooms = indexedRooms(), far = await peerRooms();
  const aliases = loadAliases();
  const fromAliases = Object.values(aliases).map(untilde);
  const projects = projectFolders([...rooms.map(r => r.project && untilde(r.project)).filter(Boolean), ...fromAliases]);
  // 허들에 보이는 프로젝트는 폴더 정리 방식과 상관없이 후보에 있어야 한다
  const shown = await Promise.all(rows.filter(r => r?.name).map(async r => { const p = await repoByName(String(r.name)); return { n: r.n, name: r.name, talks: Array.isArray(r.talks) ? r.talks : [], path: p && tilde(p) }; }));
  for (const r of shown) { const p = r.path && untilde(r.path), same = p && projects.find(x => real(x) === real(p)); if (same) r.path = tilde(same); else if (p) projects.push(p); }
  const known = new Map(projects.map(p => [real(p), p]));
  const dests = new Map(projects.map(p => [real(p), destOf(p, rooms, sessions, far)]));
  const byNo = new Map([...numbers()].map(([id, n]) => [n, id])), options = new Map([...dests.values()].flatMap(d => d.options).map(o => [o.id, o]));
  const talkAt = (no, any = false) => {
    const id = byNo.get(no), s = id && sessions.find(x => x.id === id), t = id && !s ? [...rooms, ...far].find(x => x.id === id) : null; if (!s && !t) return null;
    return options.get(id) ?? (any || (s ? s.canReply : t.mode === 'solo' && !t.closed) ? { kind: s ? 'session' : 'room', id, title: (s ?? t).title ?? tt('common.untitled'), status: (s ?? t).status } : false);
  };
  const split = rows.length ? splitNumbers(text, { all: preview }) : null, words2 = split && loose(split.parts, text); // words2 = 번호를 말로 풀어 썼다
  const numbered = split && !words2 ? byNumber(split.parts, shown, dests, aliases, talkAt) : [];
  if (preview || split && !split.head && !words2) return { projects: [...dests.values()], items: numbered };
  // 번호 없는 지시(전부, 또는 맨 위 부분)는 AI가 받을 곳을 골라 둔다. 허들에서 보낸 것이면 화면의 대화를 같이 읽는다
  const talks = rows.flatMap(r => (Array.isArray(r?.talks) ? r.talks : []).slice(0, 6).map(t => ({ id: String(t.id ?? ''), project: String(r.name), title: t.title, line: t.line }))).filter(t => t.id).slice(0, 60);
  const nums = shown.filter(r => r.n).flatMap(r => [`- ${letterOf(r.n)}: ${r.name}${r.path ? ` (${r.path})` : ''}`, ...r.talks.filter(t => t.no).slice(0, 20).map(t => `- ${t.no}: ${clip(t.title, 60)}`)]).slice(0, 300);
  const items = parseItems(await ai(PROMPT(projects, aliases, split && !words2 ? split.head : text, talks, nums)));
  const guessed = rows.length > 0;
  const destOfPath = x => x && dests.get(real(untilde(x)));
  // 최근에 일한 프로젝트 (방이 최근에 움직인 순서, 8개까지)
  const recent = [...new Set(rooms.map(r => r.project && destOfPath(r.project)?.path).filter(Boolean))].slice(0, 8);
  return {
    projects: [...dests.values()],
    items: [...items.map(({ candidates, talk, why, num, after, ...it }) => {
      // 말로 부른 번호. 사용자가 쓴 글에 정말 있는 번호일 때만 따른다
      const wrote = k => k && new RegExp(`(?<![\\dA-Za-z])${k}(?![\\dA-Za-z])`, 'i').test(text);
      if (guessed && wrote(num)) return byNumber([{ ...(/\d/.test(num) ? { no: Number(num) } : { n: seatOf(num) }), ...(wrote(after) && { after }), text: it.text }], shown, dests, aliases, talkAt)[0];
      if (guessed) Object.assign(it, { guess: true, why });
      // 등록된 별칭이 있으면 AI가 뭐라 했든 그 프로젝트
      const byAlias = destOfPath(resolveAlias(it.said, aliases));
      // AI가 고른 대화가 있으면 그 대화의 프로젝트로, 그 대화가 받는다
      const byTalk = !byAlias && talk ? [...dests.values()].find(x => x.options.some(o => o.id === talk)) : null;
      if (byTalk) return { ...resolveItem(it, { ...byTalk, target: byTalk.options.find(o => o.id === talk) }), candidates: [] };
      const d = byAlias ?? destOfPath(it.path && known.has(real(untilde(it.path))) ? it.path : null);
      if (d) return { ...resolveItem(it, d), candidates: [] };
      const cands = [...new Set(candidates.map(c => destOfPath(c)).filter(Boolean))];
      if (cands.length > 1) return { ...resolveItem(it, null), candidates: cands.map(c => c.path), ambiguous: true, error: it.said ? tt('plan.manyNamed', { said: it.said }) : tt('plan.manyUnnamed') };
      if (cands.length === 1) return { ...resolveItem(it, cands[0]), candidates: [] };
      // 못 찾으면 묻는다. 고르기 쉽게 최근에 일한 프로젝트를 먼저 보여 준다
      return { ...resolveItem(it, null), candidates: recent, error: it.said ? tt('plan.whichNamed', { said: it.said }) : tt('plan.which') };
    }), ...numbered],
  };
}

// 새 작업 채널을 연다. 말은 아직 보내지 않는다 → { kind, id, title, text }
async function newRoom(it) {
  const key = tilde(real(untilde(it.path))), p = await prepareRoom({ key, text: it.text.trim(), task: true }); if (p.error) throw new Error(p.error);
  const { dir, summary } = openRoom({ key, cwd: untilde(key), task: true, seats: p.seats });
  appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'open', text: summary.replace(/\*\*|`/g, '') });
  return { kind: 'room', id: basename(dir), title: basename(untilde(key)), text: p.text };
}
// 확인한 항목을 보낸다 → { results: [{ name, ok, text, id }] }
export async function dispatch(items, { send = sendToRoom, sendSession = (id, text) => say(id, text, { hold: true }), commander = assign, tellRoom = tellPeerRoom } = {}) {
  const rooms = indexedRooms(), results = [];
  for (const it of items) {
    const name = it.path ? basename(untilde(it.path)) : it.target?.title ?? '?';
    try {
      if (!it.path && (!it.target?.id || it.target.kind === 'new') || !it.text?.trim()) throw new Error(tt('err.dispatchEmpty'));
      if (it.after?.id) { // 저 대화가 끝나면 시킨다. 이미 쉬고 있으면 바로 간다 (lib/watch.mjs)
        const t = it.target?.kind === 'new' || !it.target?.id ? await newRoom(it) : it.target;
        addWatch(t.id, String(it.after.id), { title: it.after.title, task: it.text.trim(), from: 'hq' });
        results.push({ name, ok: true, text: tt('plan.willSend', { after: it.after.title ?? it.after.id, title: t.title ?? '' }), id: t.id, kind: t.kind }); continue;
      }
      if (it.by) {
        const j = commander({ project: name, target: it.target, ask: it.text.trim(), by: it.by });
        results.push({ name, ok: true, text: tt('plan.managerReading', { by: nameOf(j.by), title: j.target.title }), id: j.target.id, kind: j.target.kind });
        continue;
      }
      if (it.merge) {
        const r = rooms.find(x => x.id === it.target?.id && canMerge(x));
        if (!r) throw new Error(tt('plan.noMerge'));
        const dir = join(ROOT, r.id);
        const out = await roomCommand(dir, { name: '머지', args: '' });
        if (!out.closed && !out.done) throw new Error(out.text);
        const text = out.text.split('\n')[0].replace(/^✅\s*/u, '');
        appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'merge', text, git: out.git });
        results.push({ name, ok: true, text, id: r.id });
        continue;
      }
      if (it.target?.kind === 'session') {
        const r = await sendSession(it.target.id, it.text.trim()); markSessionSeen(it.target.id);
        results.push({ name, ok: true, text: tt(r?.queued ? 'plan.sentQueued' : 'plan.sentTo', { title: it.target.title ?? tt('plan.anOpenSession') }), id: it.target.id, kind: 'session' });
        continue;
      }
      if (isFarRoom(it.target?.id)) {
        await tellRoom(it.target.id, it.text.trim());
        results.push({ name, ok: true, text: tt('plan.sentToRoom', { title: it.target.title ?? '' }), id: it.target.id }); continue;
      }
      const t = it.target?.kind === 'new' ? null : it.target?.id ? rooms.find(x => x.id === it.target.id && x.mode === 'solo' && !x.closed) : targetOf(it.path, rooms);
      if (t) { send(join(ROOT, t.id), it.text.trim()); results.push({ name, ok: true, text: tt('plan.sentToRoom', { title: t.title }), id: t.id }); continue; }
      if (it.target?.id && it.target.kind !== 'new' && rooms.find(x => x.id === it.target.id)?.mode !== 'debate') throw new Error(tt('coach.gone')); // 고른 채팅이 그새 닫혔다. 새 채팅을 몰래 만들지 않는다
      const made = await newRoom(it); send(join(ROOT, made.id), made.text);
      results.push({ name, ok: true, text: tt('plan.sentNewRoom'), id: made.id });
    } catch (e) { results.push({ name, ok: false, text: e.message }); }
  }
  return { results };
}
