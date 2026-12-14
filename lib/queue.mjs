// 열린 세션에 보낼 말의 대기열. AI가 일하는 중에 보낸 말은 dugout이 들고 있다가 때가 되면 보낸다.
// Orca·터미널에 바로 넣으면 그쪽 대기열로 들어가서 고치거나 뺄 수 없다 (orca 명령에 그런 기능이 없다).
// 덕아웃 방식: 순서는 사용자가 정하고(move), 언제 보낼지도 사용자가 고른다(setWhen). 어느 앱의 세션이든 똑같다
//   gap(기본) = 틈나면. AI가 도구 하나를 마치면 일하는 도중에 모인 말을 한꺼번에 넣는다. 틈이 없이 끝나면 그때 넣는다
//   end = 다 끝나면 한꺼번에.  one = 다 끝날 때마다 하나씩
// /로 시작하는 명령은 일이 끝난 뒤에, 뒤의 글이 인자가 되지 않게 따로 보낸다
// 일하는 중인지 확실히 알 수 있는 세션만 대상이다. 권한을 묻는 중(blocked, waiting)에는 스스로 보내지 않는다 (Enter가 승인이 된다)
// <ROOT>/queue.json { 세션 id: { items: [{ id, text, at, err? }] }, '*': { when } }
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { collectSessions, sendToSession, stepOf } from './live.mjs';

const FILE = () => join(ROOT, 'queue.json'), KEEP = 7 * 864e5, SETTLE = 10_000;
const load = () => { try { const q = JSON.parse(readFileSync(FILE(), 'utf8')); return q && typeof q === 'object' ? q : {}; } catch { return {}; } };
function save(q) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(q), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }
const just = new Map(); // 방금 보낸 세션 → 시각. 상태가 '일하는 중'으로 바뀌기까지 몇 초 걸린다
const settling = id => Date.now() - (just.get(id) ?? 0) < SETTLE;

const holdable = s => s.source === 'orca' || !!s.claudeId;
const ready = s => s.status === 'idle' && (s.source === 'orca' ? s.state === 'done' : s.state === 'idle');
export const queueOf = id => load()[id]?.items ?? [];
const WHEN = ['gap', 'end', 'one'];
export const whenOf = () => { const w = load()['*']?.when; return WHEN.includes(w) ? w : 'gap'; };
export function setWhen(when) { if (!WHEN.includes(when)) throw new Error('모르는 방법입니다.'); const q = load(); q['*'] = { when }; save(q); }
// 보냈지만 AI가 아직 안 읽은 말. 대화에 나올 때까지 화면에 남긴다 (일이 끝나거나 2분이 지나면 지운다)
const passed = new Map();
const pass = (id, text) => passed.set(id, [...passed.get(id) ?? [], { text, at: Date.now() }]);
const flat = t => String(t ?? '').replace(/\s+/g, ' ').trim();
export function passing(id, turns = [], working = true) {
  const left = !working ? [] : (passed.get(id) ?? []).filter(p => Date.now() - p.at < 120_000 && !turns.some(t => t.role === 'user' && (!t.ts || t.ts >= p.at - 60_000) && flat(t.text).includes(flat(p.text))));
  if (left.length) passed.set(id, left); else passed.delete(id);
  return left.map(p => p.text);
}
// item을 before 앞으로 옮긴다. before가 없으면 맨 뒤
export function move(id, item, before = null) {
  const q = load(), list = q[id]?.items ?? [], x = list.find(i => i.id === item); if (!x) throw new Error('이미 AI에게 보냈습니다.');
  const rest = list.filter(i => i !== x), at = rest.findIndex(i => i.id === before); rest.splice(at < 0 ? rest.length : at, 0, x);
  q[id].items = rest; save(q);
}

// 보내기: 쉬는 중이면 바로, 일하는 중이거나 앞에 기다리는 말이 있으면 대기열로 → { ok, queued }
//   hold: 그 화면을 보지 않고 보낼 때(지휘통제실). 허락을 묻는 중이면 Enter가 승인이 될 수 있어서 대기열에 넣는다
export async function say(id, text, { hold = false, sessions = collectSessions, send = sendToSession } = {}) {
  text = String(text ?? '').trim(); if (!text) throw new Error('보낼 글이 없습니다.');
  const s = (await sessions()).find(x => x.id === id);
  if (s?.canReply && holdable(s) && (s.status === 'working' || (hold && ['blocked', 'waiting'].includes(s.state)) || settling(id) || queueOf(id).length)) {
    const q = load(); (q[id] ??= { items: [] }).items.push({ id: randomBytes(6).toString('hex'), text, at: Date.now() }); save(q);
    return { ok: true, queued: true };
  }
  await send(id, text); just.set(id, Date.now());
  return { ok: true, queued: false };
}
// 대기열에서 꺼낸다 (고치기와 빼기). → 꺼낸 글
export function take(id, item) {
  const q = load(), i = (q[id]?.items ?? []).findIndex(x => x.id === item);
  if (i < 0) throw new Error('이미 AI에게 보냈습니다.');
  const [x] = q[id].items.splice(i, 1); if (!q[id].items.length) delete q[id]; save(q);
  return x.text;
}
const putBack = (id, items, err) => { const q = load(); (q[id] ??= { items: [] }).items.unshift(...items.map(x => ({ ...x, err }))); save(q); };
// 기다리지 않고 지금 보낸다 (일하는 중에 끼어든다)
export async function sayNow(id, item, { send = sendToSession } = {}) {
  const old = queueOf(id).find(x => x.id === item), text = take(id, item);
  try { await send(id, text, { now: true }); just.set(id, Date.now()); pass(id, text); } catch (e) { putBack(id, [old], e.message); throw e; }
  return { ok: true };
}

// 틈: 말을 보낸 뒤에 도구 하나를 마쳤다. tmux는 권한을 묻는 중인지 알 수 없어서, 도는 도구가 없을 때만 (묻는 중이면 그 도구가 안 끝난 채로 있다)
async function gap(s, items, step) {
  if (s.status !== 'working' || (s.source === 'orca' && s.state !== 'working')) return false;
  const st = await step(s.id).catch(() => null);
  return !!st && st.at > Math.min(...items.map(x => x.at)) && (s.source === 'orca' || !st.pending);
}
// 때가 된 세션에 다음 말을 보낸다. 서버가 2초마다 부른다
let busy = false;
export async function deliver({ sessions = collectSessions, send = sendToSession, step = stepOf } = {}) {
  const waiting = () => Object.keys(load()).filter(id => id !== '*');
  if (busy || !waiting().length) return;
  busy = true;
  try {
    const list = await sessions(), when = whenOf();
    for (const id of waiting()) {
      const s = list.find(x => x.id === id), seen = queueOf(id);
      if (!s) { if (seen.every(x => Date.now() - x.at > KEEP)) { const q = load(); delete q[id]; save(q); } continue; }
      if (s.status === 'working') just.delete(id);
      // 보내다 실패한 말은 들어갔는지 알 수 없을 때가 있어서 다시 보내지 않는다. 사용자가 고르게 둔다
      if (!seen.length || seen[0].err) continue;
      const now = when === 'gap' && !seen[0].text.startsWith('/') && await gap(s, seen, step);
      if (!now && (!ready(s) || settling(id))) continue;
      // 기다리는 사이에 사용자가 꺼냈거나 순서를 바꿨을 수 있어서 다시 읽는다
      const items = queueOf(id), cmd = items.findIndex(x => x.text.startsWith('/') || x.err);
      if (!items.length || items[0].err || (now && !cmd)) continue;
      const out = items.slice(0, !cmd || (when === 'one') ? 1 : cmd < 0 ? items.length : cmd), text = out.map(x => x.text).join('\n');
      for (const x of out) take(id, x.id);
      just.set(id, Date.now());
      try { await (now ? send(id, text, { now: true }) : send(id, text)); pass(id, text); } catch (e) { putBack(id, out, e.message); }
    }
  } finally { busy = false; }
}
