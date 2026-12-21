// 한 번에 지시: "1/ my-app은 커밋 2/ 블로그는 테스트 돌려" 같은 글을 프로젝트별로 나눠서 각 프로젝트에 보낸다.
//   나누기: 가벼운 모델(Claude Haiku)이 프로젝트 후보 목록을 보고 나눈다. 줄임말("블로그")도 후보에서 찾는다
//   애매하면(블로그가 여럿) 고르지 않고 후보를 돌려줘서 사용자에게 묻는다. 사용자가 고르면 그 말을 별칭으로 저장할 수 있다
//   등록된 별칭(lib/aliases.mjs)은 AI 판단보다 먼저 쓴다
//   번호로 시작하면("3/ 커밋해 1/ 테스트 돌려") AI 없이 허들 화면의 번호대로 나눈다 (byNumber)
//   번호 없는 지시는 맨 위에 쓴다. 그 부분은 AI가 허들 대화(제목·마지막 말)를 읽고 받을 대화를 골라 둔다 (guess, why)
//     사용자가 확인 화면에서 "여기 맞아?"를 보고 보낸다. 번호 붙은 줄은 그대로 번호를 따른다
//   받는 곳: 그 프로젝트에 열린 세션과 안 끝난 작업 방 중에서 나에게 묻고 있는 것, 그다음 가장 최근 것. 없으면 새 작업 방을 연다 (git이면 브랜치를 따로 만든다)
//   커밋·머지 요청: AI에게 넘기지 않고 그 프로젝트의 머지 대기 작업을 duggle이 직접 합친다
// 웹은 나눈 결과를 먼저 보여 주고, 사용자가 확인하면 보낸다 (plan → dispatch)
import { join, basename } from 'node:path';
import { realpathSync } from 'node:fs';
import { ROOT, appendHistory, loadHistory } from './room.mjs';
import { adapters } from '../adapters/index.mjs';
import { indexedRooms } from './dashboard.mjs';
import { prepareRoom, openRoom, sendToRoom, roomCommand } from './engine.mjs';
import { projectFolders, tilde, untilde } from './folders.mjs';
import { loadAliases, resolveAlias } from './aliases.mjs';
import { collectSessions, markSessionSeen } from './live.mjs';
import { repoByName } from './servers.mjs';
import { say } from './queue.mjs';
import { byTarget, asking } from './hq.mjs';
import { assign, COMMANDERS } from './commander.mjs';
import { tt } from './i18n.mjs';
import { prompt, words } from './prompts.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };

const clip = (t, n) => { t = String(t ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
// 글은 locales/prompts/<언어>/dispatch.md
const PROMPT = (projects, aliases, text, talks = []) => prompt('dispatch', {
  projects: projects.map(p => { const al = Object.entries(aliases).filter(([, v]) => real(untilde(v)) === real(p)).map(([a]) => a); return `- ${basename(p)}: ${tilde(p)}${al.length ? ` · ${words().alias}: ${al.join(', ')}` : ''}`; }).join('\n'),
  talks: talks.map(t => `- ${t.id} · ${t.project} · ${clip(t.title, 60)} · ${clip(t.line, 240) || words().silent}`).join('\n'),
  text,
});

// 기본 나누기: Claude Haiku. 테스트는 ai를 바꿔 끼운다
export async function haiku(prompt) {
  const r = await adapters.claude.turn({ prompt, cwd: ROOT, model: 'haiku', timeoutMs: 120_000 });
  return r.text;
}
function parseItems(out) {
  const m = String(out).match(/\[[\s\S]*\]/);
  if (!m) throw new Error(tt('err.dispatchParse'));
  const arr = JSON.parse(m[0]);
  return arr.filter(x => x && typeof x.text === 'string' && x.text.trim()).map(x => ({
    said: typeof x.said === 'string' && x.said.trim() ? x.said.trim() : null,
    path: typeof x.path === 'string' ? x.path : null,
    candidates: Array.isArray(x.candidates) ? x.candidates.filter(c => typeof c === 'string') : [],
    text: x.text.trim(), merge: !!x.merge,
    talk: typeof x.talk === 'string' ? x.talk : null, why: typeof x.why === 'string' && x.why.trim() ? x.why.trim() : null,
  }));
}

// 그 프로젝트에서 이어 받을 작업 방: 가장 최근의, 머지·버리기 전인 작업 방
function targetOf(path, rooms) {
  const key = real(untilde(path));
  return rooms.find(r => r.mode === 'solo' && r.project && real(untilde(r.project)) === key && !r.closed) ?? null;
}

// 프로젝트 하나로 갈 때 받을 곳: options = 고를 수 있는 대화(열린 세션, 안 끝난 작업 방), target = 그중 먼저 고른 것, mergeTarget = 머지할 작업
function destOf(p, rooms, sessions) {
  const name = basename(p), key = real(p), mine = rooms.filter(r => r.project && real(untilde(r.project)) === key);
  const options = [
    ...sessions.filter(x => x.canReply && x.projectName === name).map(x => ({ kind: 'session', id: x.id, title: x.title ?? tt('common.untitled'), status: ['blocked', 'waiting'].includes(x.state) ? 'blocked' : x.status, at: x.reply?.ts ?? x.since ?? 0 })),
    ...mine.filter(r => r.mode === 'solo' && !r.closed).map(r => ({ kind: 'room', id: r.id, title: r.title, status: r.status, at: r.mtime })),
  ].map(x => ({ ...x, ask: asking(x.id, x.at) })).sort(byTarget).map(({ at, ...x }) => x);
  const m = mine.find(r => r.status === 'merge' && !r.copy);
  return { path: tilde(p), name, options, target: options[0] ?? null, mergeTarget: m ? { id: m.id, title: m.title, status: m.status } : null };
}
// 항목 하나를 프로젝트에 잇는다. 웹에서 사용자가 프로젝트를 바꿀 때도 같은 규칙 (projects의 target · mergeTarget)
//   머지할 작업이 없는데 열린 세션이 있으면, "커밋해"는 그 세션에 시키는 말이다
export function resolveItem(it, d) {
  if (!d) return { ...it, path: null, name: null, target: null };
  const merge = it.merge && !!(d.mergeTarget || d.target?.kind !== 'session');
  return { ...it, merge, path: d.path, name: d.name, target: merge ? d.mergeTarget : d.target, error: merge && !d.mergeTarget ? tt('plan.noMerge') : null };
}

// "머지해"라고만 한 말. AI에게 넘기지 않고 duggle이 직접 합친다
export const MERGE = /^(?:(?:머지|가져와|가져오기|커밋|합치기|합쳐)(?:\s*해)?(?:\s*(?:줘|주세요))?|(?:please\s+)?(?:merge|commit)(?:\s+(?:it|this))?(?:\s+please)?|(?:マージ|コミット)(?:\s*して)?(?:\s*(?:ください|下さい))?|请?(?:合并|提交)(?:一下|吧)?)[.!。！]*$/i;
// "3/ 커밋해 1,2/ 테스트 돌려" → [{ n: 3, text }, { n: 1, text }, { n: 2, text }]. 번호로 시작하지 않으면 null
//   글 속의 "1/2"는 번호가 아니다. "3." "3)"은 줄 맨 앞에서만 번호다
export function parseNumbers(text) {
  const r = splitNumbers(text);
  return r && !r.head ? r.parts : null;
}
// 번호 없는 지시는 맨 위에 쓴다: "커밋 내용 확인하고 답해\n1/ 테스트 돌려" → { head: '커밋 내용 확인하고 답해', parts: [{ n: 1, text }] }
//   맨 위에 번호 없는 말이 있으면 첫 번호는 줄 맨 앞에 있어야 번호다 (글 속의 "3/"을 번호로 잘못 읽지 않게)
export function splitNumbers(text) {
  text = String(text).trim();
  const marks = [...text.matchAll(/(?:(?<=^|\s)(\d{1,3}(?:\s*,\s*\d{1,3})*)(?:\/(?!\d)|\s+\/(?!\s*\d))|(?<=^|\n)(\d{1,3})[.)](?=\s))\s*/g)];
  const first = marks[0]?.index;
  if (first == null || (first !== 0 && text[first - 1] !== '\n')) return null;
  return { head: text.slice(0, first).trim(), parts: marks.flatMap((m, i) => (m[1] ?? m[2]).split(',').map(n => ({ n: Number(n), text: text.slice(m.index + m[0].length, marks[i + 1]?.index).trim() }))).filter(x => x.text) };
}
// 번호 다음에 프로젝트 이름이나 별칭을 또 썼으면("1/ my-app은 커밋해") 이름이 이긴다. 그때의 1/ 2/는 화면의 번호가 아니라 그냥 순서다
function namedIn(text, names) {
  for (const [name, path] of names) {
    if (text.slice(0, name.length).toLowerCase() !== name.toLowerCase()) continue;
    const m = text.slice(name.length).match(/^(?:은|는|이|가|을|를|도|에|에서|에게)?[\s,:]+(?=\S)/);
    if (m) return { said: text.slice(0, name.length), path, text: text.slice(name.length + m[0].length).trim() };
  }
  return null;
}
// rows = 화면에 보이던 [{ n, name, target }]
function byNumber(parts, rows, dests, aliases) {
  const names = [...[...dests.values()].map(d => [d.name, d.path]), ...Object.entries(aliases)].sort((a, b) => b[0].length - a[0].length);
  const byPath = p => dests.get(real(untilde(p)));
  return parts.map(({ n, text }) => {
    const hit = namedIn(text, names), row = hit ? null : rows.find(r => r.n === n);
    const d = hit ? byPath(hit.path) : row && [...dests.values()].find(d => d.path === row.path);
    const it = { said: null, text: hit?.text ?? text, merge: MERGE.test(hit?.text ?? text), n, candidates: [] };
    if (!d) return { ...resolveItem(it, null), error: row ? tt('plan.folderMissing', { name: row.name }) : tt('plan.noNumber', { n }) };
    const target = d.options.find(o => o.id === row?.target?.id) ?? d.target;
    // 열린 세션에 "커밋해"는 그 AI에게 하는 말이다. "머지해"만 duggle이 직접 한다
    if (it.merge && /^(?:커밋|(?:please\s+)?commit|コミット|请?提交)/i.test(it.text) && target?.kind === 'session') it.merge = false;
    return resolveItem(it, { ...d, target });
  });
}

// → { items: [{ said, path, name, text, merge, target, candidates, error }], projects: [{ path, name, options, target, mergeTarget }] }
//   rows를 주면(허들) 번호로 시작하는 글은 AI 없이 나눈다
//   candidates가 있으면 애매해서 고르지 않은 것 (사용자가 골라야 보낼 수 있다)
export async function plan(text, { ai = haiku, sessions, rows = [] } = {}) {
  sessions ??= await collectSessions();
  const rooms = indexedRooms();
  const aliases = loadAliases();
  const fromAliases = Object.values(aliases).map(untilde);
  const projects = projectFolders([...rooms.map(r => r.project && untilde(r.project)).filter(Boolean), ...fromAliases]);
  // 허들에 보이는 프로젝트는 폴더 정리 방식과 상관없이 후보에 있어야 한다
  const shown = await Promise.all(rows.filter(r => r?.name).map(async r => { const p = await repoByName(String(r.name)); return { n: r.n, name: r.name, target: r.target, path: p && tilde(p) }; }));
  for (const r of shown) { const p = r.path && untilde(r.path), same = p && projects.find(x => real(x) === real(p)); if (same) r.path = tilde(same); else if (p) projects.push(p); }
  const known = new Map(projects.map(p => [real(p), p]));
  const dests = new Map(projects.map(p => [real(p), destOf(p, rooms, sessions)]));
  const split = rows.length ? splitNumbers(text) : null;
  const numbered = split ? byNumber(split.parts, shown, dests, aliases) : [];
  if (split && !split.head) return { projects: [...dests.values()], items: numbered };
  // 번호 없는 지시(전부, 또는 맨 위 부분)는 AI가 받을 곳을 골라 둔다. 허들에서 보낸 것이면 화면의 대화를 같이 읽는다
  const talks = rows.flatMap(r => (Array.isArray(r?.talks) ? r.talks : []).slice(0, 6).map(t => ({ id: String(t.id ?? ''), project: String(r.name), title: t.title, line: t.line }))).filter(t => t.id).slice(0, 60);
  const items = parseItems(await ai(PROMPT(projects, aliases, split ? split.head : text, talks)));
  const guessed = rows.length > 0;
  const destOfPath = x => x && dests.get(real(untilde(x)));
  // 최근에 일한 프로젝트 (방이 최근에 움직인 순서, 8개까지)
  const recent = [...new Set(rooms.map(r => r.project && destOfPath(r.project)?.path).filter(Boolean))].slice(0, 8);
  return {
    projects: [...dests.values()],
    items: [...items.map(({ candidates, talk, why, ...it }) => {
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

// 확인한 항목을 보낸다 → { results: [{ name, ok, text, id }] }
export async function dispatch(items, { send = sendToRoom, sendSession = (id, text) => say(id, text, { hold: true }), commander = assign } = {}) {
  const rooms = indexedRooms(), results = [];
  for (const it of items) {
    const name = it.path ? basename(untilde(it.path)) : '?';
    try {
      if (!it.path || !it.text?.trim()) throw new Error(tt('err.dispatchEmpty'));
      if (it.by) {
        const j = commander({ project: name, target: it.target, ask: it.text.trim(), by: it.by });
        results.push({ name, ok: true, text: tt('plan.managerReading', { by: COMMANDERS[j.by], title: j.target.title }), id: j.target.id, kind: j.target.kind });
        continue;
      }
      if (it.merge) {
        const r = rooms.find(x => x.id === it.target?.id && x.status === 'merge');
        if (!r) throw new Error(tt('plan.noMerge'));
        const dir = join(ROOT, r.id);
        const out = await roomCommand(dir, { name: '머지', args: '' });
        if (!out.closed) throw new Error(out.text);
        const text = out.text.split('\n')[0].replace(/^✅\s*/u, '');
        appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'merge', text });
        results.push({ name, ok: true, text, id: r.id });
        continue;
      }
      if (it.target?.kind === 'session') {
        const r = await sendSession(it.target.id, it.text.trim()); markSessionSeen(it.target.id);
        results.push({ name, ok: true, text: tt(r?.queued ? 'plan.sentQueued' : 'plan.sentTo', { title: it.target.title ?? tt('plan.anOpenSession') }), id: it.target.id, kind: 'session' });
        continue;
      }
      const t = it.target?.kind === 'new' ? null : it.target?.id ? rooms.find(x => x.id === it.target.id && x.mode === 'solo' && !x.closed) : targetOf(it.path, rooms);
      if (t) { send(join(ROOT, t.id), it.text.trim()); results.push({ name, ok: true, text: tt('plan.sentToRoom', { title: t.title }), id: t.id }); continue; }
      const key = tilde(real(untilde(it.path)));
      const p = await prepareRoom({ key, text: it.text.trim(), task: true });
      if (p.error) throw new Error(p.error);
      const { dir, summary } = openRoom({ key, cwd: untilde(key), task: true, seats: p.seats, title: p.title });
      appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'open', text: summary.replace(/\*\*|`/g, '') });
      send(dir, p.text);
      results.push({ name, ok: true, text: tt('plan.sentNewRoom'), id: basename(dir) });
    } catch (e) { results.push({ name, ok: false, text: e.message }); }
  }
  return { results };
}
