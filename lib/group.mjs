// 그룹 채팅: 사용자와 여러 AI가 함께 이야기하는 방 (state.mode = 'group'). 목적도 끝도 없다. 결론이 나면 끝나는 토론과 다르다. 들어오는 것은 채팅이 아니라 AI다
//   그냥 말하면 모두 차례로 읽고 할 말이 있는 AI만 답한다. 없으면 [[pass]]로 넘긴다. @로 부르면 부른 AI만 답한다. AI도 @로 서로 부르고, 사용자 말 없이 HOPS번 이어지면 멈춘다
//   여는 길은 둘: 작업 폴더를 정하고 AI를 초대한다(openGroup), 1:1 채팅에서 AI를 초대해 그 대화를 분기한다(branchGroup)
//   분기: 원래 채팅은 그대로 둔다. 그 AI는 세션을 갈라(fork) 대화를 기억한 채 오고, 새로 온 AI는 앞 대화의 요약(lib/handoff.mjs)을 받는다
//     앞 대화는 분기할 때 <방>/before.jsonl에 베껴 둔다. 그 뒤에 원래 채팅을 비우거나 지워도 된다. 요약은 처음 필요할 때 한 번만 하고 <방>/before.md에 두고 다시 쓴다
//     세션은 그룹에서 처음 말할 때 가른다. 그 전에 원래 채팅에서 더 나눈 말은 원래 AI만 안다
//   파일은 읽기만 한다. 코치·감독·브리핑은 그룹 채팅을 보지 않는다 (lib/coach.mjs, lib/hq.mjs, lib/briefing.mjs)
// 참가자 = { id, cli, label, model, sessionId, at: 세션을 연 폴더, read: 여기까지 읽은 기록의 수, room?: 분기해 온 채팅, fork?: 아직 세션을 가르지 않았다, kept?: 갈라 온 세션이다 }
// state.split = { room, title, at: 분기한 시각, home: 그 채팅의 원래 폴더 } (분기한 방만)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { userEntry } from './mail.mjs';
import { ROOT, applyControl, appendHistory, cliOf, createRoom, drainInbox, fmtEntry, fmtSince, isCut, hasInbox, isRoom, loadHistory, loadState, markOwn, newRoomId, releaseLock, saveState, sinceClear } from './room.mjs';
import { getAdapter } from '../adapters/index.mjs';
import { run } from '../adapters/_spawn.mjs';
import { standIn } from './ask.mjs';
import { ensureRunner } from './runner.mjs';
import { handoff } from './handoff.mjs';
import { takeMarks } from './marks.mjs';
import { prompt } from './prompts.mjs';
import { clip, recentTalk } from './recent.mjs';
import { loadTitles } from './titles.mjs';
import { keepVisuals, readyVisuals } from './visuals.mjs';
import { tt } from './i18n.mjs';

export const HOPS = 10;
const TALKS = 40, EACH = 8000, PASS = /\[\[\s*pass\s*\]\]/gi;
const dirOf = id => typeof id === 'string' && /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) && isRoom(join(ROOT, id)) ? join(ROOT, id) : null;
const specOf = x => x.model ? `${x.cli}:${x.model}` : x.cli;

// ---------- 만들기 ----------
// seats = 초대할 AI [{ cli, model }]. 같은 AI도 여러 번 된다. cwd = 함께 읽을 폴더
export function openGroup({ seats, cwd, title = '', text = '' }) {
  if (!Array.isArray(seats) || seats.length < 2) throw new Error(tt('err.groupTwo'));
  const name = title.trim() || text.split('\n')[0].slice(0, 30) || seats.map(x => getAdapter(x.cli).label).join(', '), id = newRoomId(name);
  createRoom(join(ROOT, id), { title: name, cwd, mode: 'group', with: seats.map(specOf).join(',') });
  return id;
}
// 1:1 채팅에 seat를 초대한다 → 새 그룹 채팅의 id
export function branchGroup(chat, seat) {
  const from = dirOf(chat), st = from && loadState(from), src = st?.members?.[0]; if (!src || st.mode !== 'solo' || st.coach) throw new Error(tt('err.groupChat'));
  const home = st.worktree?.repo ? join(st.worktree.repo, st.worktree.sub ?? '') : null, cwd = [st.cwd, home].find(p => p && existsSync(p)); if (!cwd) throw new Error(tt('err.cwdMissing', { path: st.cwd }));
  const was = loadTitles()[chat]?.title ?? st.title ?? '', title = tt('grp.branchTitle', { title: was }).trim(), id = newRoomId(title), dir = join(ROOT, id);
  const g = createRoom(dir, { title, cwd, mode: 'group', with: [{ cli: cliOf(src), model: src.model }, seat].map(specOf).join(',') }), m = g.members[0], ad = getAdapter(cliOf(src));
  Object.assign(m, { room: chat, ...(src.isolated && { isolated: true }) });
  if (src.sessionId && !src.cloud && !src.isolated && cwd === st.cwd && ad.canFork && ad.live) Object.assign(m, { sessionId: src.sessionId, at: cwd, fork: true, kept: true });
  g.split = { room: chat, title: was, at: Date.now(), ...(home && { home }) }; saveState(dir, g);
  writeFileSync(join(dir, 'before.jsonl'), sinceClear(loadHistory(from)).filter(e => e.event !== 'did').map(e => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 });
  appendHistory(dir, [], { kind: 'system', event: 'branched', text: tt('grp.branched', { title: was }) });
  return id;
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
// 분기한 방에 새로 온 AI가 읽을 앞 대화. 한 번 요약하면 다음에 온 AI도 그것을 읽는다. 요약하지 못했으면 적어 두지 않고 다음에 다시 한다
async function beforeOf(dir, state, history, m) {
  const file = join(dir, 'before.md'); if (existsSync(file)) return readFileSync(file, 'utf8');
  const full = join(dir, 'before.jsonl'), old = existsSync(full) ? readFileSync(full, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; if (!old.some(e => e.kind === 'user' || e.kind === 'ai')) return '';
  state.packing = Date.now(); saveState(dir, state);
  try {
    const r = await handoff(old, { name: m.label, file: m.isolated ? null : full }), { upto, ...event } = r.event ?? {}; if (r.event && !stopped) appendHistory(dir, history, event);
    if (event.event !== 'summary-fail') writeFileSync(file, r.text, { mode: 0o600 });
    return r.text;
  } finally { state.packing = null; saveState(dir, state); }
}
async function wordsFor(dir, state, history, m, by) {
  const tail = by ? { called: by } : { open: true };
  if (m.sessionId && !m.fork) return prompt('group-turn', { talk: fmtSince(history.slice(m.read ?? 0).filter(e => isCut(e) || e.id !== m.id && (e.kind === 'user' || e.kind === 'ai' || ['join', 'leave'].includes(e.event))), e => clip(fmtEntry(e), EACH)).join('\n\n'), ...tail });
  const who = state.members.map(x => `- @${x.label}${x === m ? ` (${tt('grp.you')})` : ''}`).join('\n');
  return prompt('group-start', { who, me: m.label, fork: m.fork, before: m.fork ? '' : await beforeOf(dir, state, history, m), talk: recentTalk(history, TALKS), ...tail });
}
let speaking = null; // 켜 둔 채 말하고 있는 AI. 중단하면 끈다
async function speak(dir, state, history, m, by) {
  if (!existsSync(state.cwd) && state.split?.home && existsSync(state.split.home)) state.cwd = state.split.home; // 분기한 채팅을 머지해 폴더가 없어졌다
  const from = m.room && dirOf(m.room); if (m.isolated && !from) throw new Error(tt('err.noRoom')); // 격리한 폴더는 원래 채팅의 것이다. 없으면 격리 없이 켜지 않는다
  const seat = m.isolated && from ? standIn(m.room, loadState(from), m) : null, cwd = seat?.cwd ?? (existsSync(state.cwd) ? state.cwd : dir);
  const anew = () => { m.sessionId = null; delete m.fork; delete m.kept; };
  if (m.at !== cwd) { anew(); m.at = cwd; } // 세션은 폴더에 묶여 있다. 폴더가 바뀌면 새로 시작한다
  const ask = async () => {
    const words = await wordsFor(dir, state, history, m, by), read = history.length, ad = getAdapter(cliOf(m)), limit = (state.timeout ?? 600) * 1000; if (stopped) throw new Error(tt('end.aborted'));
    let r;
    if (m.kept) { // 켜는 옵션이 원래 채팅과 같아야 앞 대화를 캐시에서 읽는다 (lib/ask.mjs와 같다)
      const s = speaking = ad.live({ cwd, model: m.model, perm: 'read', sessionId: m.sessionId, fork: m.fork, visuals: from ? readyVisuals(from) : undefined, onAsk: q => s.answer(q.id, false) });
      try { r = await s.turn(words, limit); } finally { speaking = null; await s.close?.(); }
      delete m.fork;
    } else r = await ad.turn({ prompt: words, sessionId: m.sessionId, cwd, sandbox: seat?.sandbox, model: m.model, timeoutMs: limit, write: false, dirs: state.split && !m.isolated ? [dir] : [] });
    m.sessionId = r.sessionId ?? m.sessionId; m.read = read; if (m.sessionId) markOwn(m.sessionId);
    return r;
  };
  try { return await ask(); } catch (e) { if (!m.sessionId || e.timeout || stopped) throw e; anew(); return ask(); } // 세션이 없어졌으면 기록을 건네고 새로 시작한다
}

// ---------- 실행 (debate.mjs가 잠금을 잡고 부른다) ----------
let stopped = false;
export async function runGroup(dir, state) {
  const stop = () => { stopped = true; run.current?.kill('SIGTERM'); speaking?.kill(); }; process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const history = loadHistory(dir), add = e => appendHistory(dir, history, e), save = () => saveState(dir, state);
  let line = [], by = new Map(), hops = 0, over = false; // line = 읽을 차례, by = 이름을 불린 AI → 부른 쪽, hops = 사용자 말 없이 AI가 AI를 부른 수, over = HOPS를 넘겨 부름을 버렸다
  const control = () => { if (applyControl(dir, state, history).length) save(); };
  const hear = () => {
    const said = drainInbox(dir); if (!said.length) return; for (const text of said) add(userEntry(text));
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
      catch (e) { if (stopped) break; add({ kind: 'system', event: 'group-failed', id: m.id, label: m.label, text: tt('grp.failed', { name: m.label, msg: String(e.message).split('\n')[0].slice(0, 300) }) }); state.speaking = null; save(); continue; }
      if (stopped) break;
      const text = takeMarks(r.text ?? '').text.replace(PASS, '').replace(new RegExp(`^\\s*\\[${m.label}\\]\\s*`), '').trim(), usage = r.usage?.input ? r.usage : null; state.speaking = null;
      if (!text) { add({ kind: 'system', event: 'pass', id: m.id, label: m.label, text: tt('grp.passed', { names: m.label }), usage }); save(); continue; }
      const vis = keepVisuals(dir, text, { cwd: m.at, only: m.isolated ? [m.at] : null });
      add({ kind: 'ai', id: m.id, cli: cliOf(m), label: m.label, turn: state.turn, text, took: Math.round((Date.now() - t0) / 1000), usage, ...(vis && { vis }) }); save();
      const to = called(text, state.members).filter(id => id !== m.id); if (!to.length) continue;
      if (hops >= HOPS) { over = true; continue; } // 남은 차례는 마저 듣고 멈췄다고 적는다
      hops++; line = [...to, ...line.filter(id => !to.includes(id))]; for (const id of to) by.set(id, m.label);
    }
    if (stopped) add({ kind: 'end', status: 'aborted', text: tt('end.aborted') });
  } catch (e) { add({ kind: 'end', status: 'error', text: tt('end.error', { msg: e.message }) }); process.exitCode = 1; }
  finally { Object.assign(state, { status: 'idle', speaking: null, packing: null, pid: null }); save(); releaseLock(dir); if (!stopped && hasInbox(dir)) ensureRunner(dir); }
}
