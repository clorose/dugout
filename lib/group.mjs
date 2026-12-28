// 그룹 채팅: 이미 있는 채팅을 초대해 사용자와 그 AI들이 함께 이야기하는 방 (state.mode = 'group'). 목적도 끝도 없다. 결론이 나면 끝나는 토론과 다르다
//   그냥 말하면 모두 차례로 읽고 할 말이 있는 AI만 답한다. 없으면 [[pass]]로 넘긴다. @로 부르면 부른 AI만 답한다. AI도 @로 서로 부르고, 사용자 말 없이 HOPS번 이어지면 멈춘다
//   원래 채팅에는 끼어들지 않는다. AI마다 그룹용 세션이 따로 있고, 처음에 그 채팅의 최근 대화와 기록 파일을 건넨다. 그 뒤로는 그룹과 원래 채팅에서 새로 오간 말만 읽는다
//   파일은 읽기만 한다. 코치·감독·브리핑은 그룹 채팅을 보지 않는다 (lib/coach.mjs, lib/hq.mjs, lib/briefing.mjs)
// 답의 from = 그때의 채팅 제목 (내보낸 뒤에도 누구였는지 보인다)
// 참가자 = { id, cli, label, model, sessionId, room: 원래 채팅, title, at: 세션을 연 폴더, read: 여기까지 읽은 기록의 수, own: 원래 채팅을 어디까지 아는지(시각) }
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, applyControl, applyControlIfIdle, appendHistory, cliOf, createRoom, drainInbox, fmtEntry, hasInbox, isRoom, loadHistory, loadState, markOwn, newRoomId, postControl, releaseLock, saveState, sinceClear } from './room.mjs';
import { getAdapter } from '../adapters/index.mjs';
import { run } from '../adapters/_spawn.mjs';
import { standIn } from './ask.mjs';
import { projectOf } from './dashboard.mjs';
import { ensureRunner } from './runner.mjs';
import { takeMarks } from './marks.mjs';
import { prompt } from './prompts.mjs';
import { clip, recentTalk } from './recent.mjs';
import { loadTitles } from './titles.mjs';
import { keepVisuals } from './visuals.mjs';
import { tt } from './i18n.mjs';

export const HOPS = 10;
const TALKS = 20, NEWS = 6, EACH = 8000, PASS = /\[\[\s*pass\s*\]\]/gi;
const dirOf = id => typeof id === 'string' && /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) && isRoom(join(ROOT, id)) ? join(ROOT, id) : null;
export const nameIn = m => m.title ? `${m.label}(${m.title})` : m.label;

// ---------- 만들기·초대 ----------
// 초대할 수 있는 채팅 → { id, title, cli, model, project }. 이 기기의 1:1 채팅만 (토론·코치·다른 그룹 채팅은 아니다)
export function guest(id) {
  const dir = dirOf(id), st = dir && loadState(dir), m = st?.members?.[0]; if (!m || st.mode !== 'solo' || st.coach) throw new Error(tt('err.groupChat'));
  return { id, title: loadTitles()[id]?.title ?? st.title ?? '', cli: cliOf(m), model: m.model ?? null, project: projectOf(dir, st) };
}
export function openGroup({ chats, title = '', text = '' }) {
  const l = [...new Set(Array.isArray(chats) ? chats : [])].map(guest); if (l.length < 2) throw new Error(tt('err.groupTwo'));
  const name = title.trim() || text.split('\n')[0].slice(0, 30) || l.map(g => g.title).filter(Boolean).join(', ').slice(0, 40) || tt('common.newRoom');
  const id = newRoomId(name), dir = join(ROOT, id), project = l.every(g => g.project && g.project === l[0].project) && existsSync(l[0].project) ? l[0].project : null; // 모두 한 프로젝트의 채팅이면 그 프로젝트에 보인다
  const st = createRoom(dir, { title: name, cwd: project ?? dir, mode: 'group', with: l.map(g => g.model ? `${g.cli}:${g.model}` : g.cli).join(',') });
  l.forEach((g, i) => Object.assign(st.members[i], { room: g.id, title: g.title })); saveState(dir, st);
  return id;
}
export function inviteTo(dir, chat) {
  const g = guest(chat); if (loadState(dir).members.some(m => m.room === g.id)) throw new Error(tt('err.groupIn'));
  postControl(dir, 'join', g.cli, g.model, { room: g.id, title: g.title }); applyControlIfIdle(dir);
}

// ---------- 부르기 ----------
// 글에서 @로 부른 참가자의 ID, 부른 순서대로. 이름 뒤에 조사가 붙어도 된다. 같은 AI가 둘이면 번호까지 적은 것이 먼저고, 번호 없이 부르면 둘 다다
export function called(text, members) {
  const names = [...members.map(m => [m.label, [m.id]]), ...[...new Set(members.map(cliOf))].map(c => [getAdapter(c).label, members.filter(m => cliOf(m) === c).map(m => m.id)])].sort((a, b) => b[0].length - a[0].length);
  const low = String(text).replace(/```[\s\S]*?```/g, '').toLowerCase(), out = new Set();
  for (let i = low.indexOf('@'); i >= 0; i = low.indexOf('@', i + 1)) {
    if (/[\w.]/.test(low[i - 1] ?? '')) continue; // 메일 주소
    const hit = names.find(([n]) => low.startsWith(n.toLowerCase(), i + 1) && !/[a-z0-9_-]/.test(low[i + 1 + n.length] ?? '')); hit?.[1].forEach(id => out.add(id));
  }
  return [...out];
}
// 모두에게 한 말을 읽는 순서: 마지막에 답한 AI의 다음부터. 늘 같은 AI가 먼저 답하지 않게
export function inTurn(members, history) {
  const i = members.findIndex(m => m.id === history.findLast(e => e.kind === 'ai')?.id); return [...members.slice(i + 1), ...members.slice(0, i + 1)].map(m => m.id);
}

// ---------- 말하기 ----------
function wordsFor(dir, state, history, m, by) {
  const from = dirOf(m.room), talk = from ? loadHistory(from) : [], now = Date.now(), who = state.members.map(x => `- @${x.label}${x === m ? ` (${tt('grp.you')})` : ''}${x.title ? `: ${x.title}` : ''}`).join('\n');
  const tail = by ? { called: by } : { open: true };
  if (!m.sessionId) return { now, text: prompt('group-start', { who, me: m.label, chat: recentTalk(talk, TALKS), file: from && !m.isolated ? join(from, 'transcript.md') : '', talk: recentTalk(history, TALKS * 2), ...tail }) };
  const fresh = history.slice(m.read ?? 0).filter(e => e.id !== m.id && (e.kind === 'user' || e.kind === 'ai' || ['join', 'leave'].includes(e.event))).map(e => clip(fmtEntry(e), EACH)).join('\n\n');
  return { now, text: prompt('group-turn', { talk: fresh, chat: recentTalk(sinceClear(talk).filter(e => e.ts > (m.own ?? 0)), NEWS), ...tail }) };
}
async function speak(dir, state, history, m, by) {
  const from = dirOf(m.room), st = from && loadState(from), src = st?.mode === 'solo' ? st.members[0] : null;
  if (src) { m.title = loadTitles()[m.room]?.title ?? st.title ?? m.title; m.isolated = !!src.isolated; }
  const seat = src ? standIn(m.room, st, src) : null, cwd = seat?.cwd ?? (existsSync(state.cwd) ? state.cwd : dir);
  if (m.at !== cwd) { m.sessionId = null; m.at = cwd; } // 세션은 폴더에 묶여 있다. 머지해서 폴더가 없어졌으면 새로 시작한다
  const ask = async () => {
    const { text, now } = wordsFor(dir, state, history, m, by), read = history.length;
    const r = await getAdapter(cliOf(m)).turn({ prompt: text, sessionId: m.sessionId, cwd, sandbox: seat?.sandbox, model: m.model, timeoutMs: (state.timeout ?? 600) * 1000, write: false, dirs: from && !m.isolated ? [from] : [] });
    m.sessionId = r.sessionId ?? m.sessionId; m.read = read; m.own = now; if (m.sessionId) markOwn(m.sessionId);
    return r;
  };
  try { return await ask(); } catch (e) { if (!m.sessionId || e.timeout || stopped) throw e; m.sessionId = null; return ask(); } // 세션이 없어졌으면 기록을 건네고 새로 시작한다
}

// ---------- 실행 (debate.mjs가 잠금을 잡고 부른다) ----------
let stopped = false;
export async function runGroup(dir, state) {
  const stop = () => { stopped = true; run.current?.kill('SIGTERM'); }; process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const history = loadHistory(dir), add = e => appendHistory(dir, history, e), save = () => saveState(dir, state);
  let line = [], by = new Map(), hops = 0, over = false; // line = 읽을 차례, by = 이름을 불린 AI → 부른 쪽, hops = 사용자 말 없이 AI가 AI를 부른 수, over = HOPS를 넘겨 부름을 버렸다
  const control = () => { if (applyControl(dir, state, history).length) save(); };
  const hear = () => {
    const said = drainInbox(dir); if (!said.length) return; for (const text of said) add({ kind: 'user', text });
    const to = called(said.join('\n'), state.members); hops = 0; over = false; if (!to.length) by.clear();
    line = to.length ? [...to, ...line.filter(id => !to.includes(id))] : inTurn(state.members, history); for (const id of to) by.set(id, tt('grp.user'));
  };
  state.pid = process.pid;
  try {
    while (!stopped) {
      control(); hear(); line = line.filter(id => state.members.some(m => m.id === id));
      if (!line.length) { if (over) add({ kind: 'system', event: 'group-stopped', text: tt('grp.tooMany', { n: HOPS }) }); break; }
      const m = state.members.find(x => x.id === line[0]), who = by.get(m.id), t0 = Date.now(); line.shift(); by.delete(m.id);
      state.turn++; state.status = 'running'; state.speaking = m.id; save();
      let r; try { r = await speak(dir, state, history, m, who); }
      catch (e) { if (stopped) break; add({ kind: 'system', event: 'group-failed', id: m.id, label: m.label, text: tt('grp.failed', { name: nameIn(m), msg: String(e.message).split('\n')[0].slice(0, 300) }) }); state.speaking = null; save(); continue; }
      if (stopped) break;
      const text = takeMarks(r.text ?? '').text.replace(PASS, '').replace(new RegExp(`^\\s*\\[${m.label}\\]\\s*`), '').trim(), usage = r.usage?.input ? r.usage : null; state.speaking = null;
      if (!text) { add({ kind: 'system', event: 'pass', id: m.id, label: m.label, text: tt('grp.passed', { names: m.label }), usage }); save(); continue; }
      const vis = keepVisuals(dir, text, { cwd: m.at, only: m.isolated ? [m.at] : null });
      add({ kind: 'ai', id: m.id, cli: cliOf(m), label: m.label, ...(m.title && { from: m.title }), turn: state.turn, text, took: Math.round((Date.now() - t0) / 1000), usage, ...(vis && { vis }) }); save();
      const to = called(text, state.members).filter(id => id !== m.id); if (!to.length) continue;
      if (hops >= HOPS) { over = true; continue; } // 남은 차례는 마저 듣고 멈췄다고 적는다
      hops++; line = [...to, ...line.filter(id => !to.includes(id))]; for (const id of to) by.set(id, m.label);
    }
    if (stopped) add({ kind: 'end', status: 'aborted', text: tt('end.aborted') });
  } catch (e) { add({ kind: 'end', status: 'error', text: tt('end.error', { msg: e.message }) }); process.exitCode = 1; }
  finally { Object.assign(state, { status: 'idle', speaking: null, pid: null }); save(); releaseLock(dir); if (!stopped && hasInbox(dir)) ensureRunner(dir); }
}
