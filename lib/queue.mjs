// 열린 세션에 보낼 말의 대기열. AI가 일하는 중에 보낸 말은 duggle이 들고 있다가 때가 되면 보낸다.
// Orca·터미널에 바로 넣으면 그쪽 대기열로 들어가서 고치거나 뺄 수 없다 (orca 명령에 그런 기능이 없다).
// duggle 방식: 말마다 번호(g)가 있다. 같은 번호는 한꺼번에 보내고, AI가 그 묶음을 다 끝내면 다음 번호를 보낸다
//   새 말은 1번. 번호를 바꾸면(setGroup) 번호 순으로 다시 놓이고, 끌어서 옮기면(move) 놓은 자리의 앞 말 번호를 따른다
//   번호는 늘 1부터 빈틈없이 다시 매긴다 (1, 3 → 1, 2). 어느 앱의 세션이든 똑같다
//   1번 묶음을 언제 보낼지는 사용자가 고른다(setWhen)
//   gap(기본) = 틈나면. AI가 도구 하나를 마치면 일하는 도중에 1번 묶음을 넣는다. 틈이 없이 끝나면 그때 넣는다
//   end = 다 끝나면.  2번부터는 어느 쪽이든 앞 묶음을 다 끝낸 뒤에 보낸다
// /로 시작하는 명령은 일이 끝난 뒤에, 뒤의 글이 인자가 되지 않게 따로 보낸다
// 일하는 중인지 확실히 알 수 있는 세션만 대상이다. 권한을 묻는 중(blocked, waiting)에는 스스로 보내지 않는다 (Enter가 승인이 된다)
// <ROOT>/queue.json { 세션 id: { items: [{ id, text, at, g, err? }], held? }, '*': { when } }
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT, WHENS, whenOf } from './room.mjs';
import { regroup, moved, grouped, placed, slotOf, nextOut } from './queue-order.mjs';
import { collectSessions, sendToSession, stepOf, stopSession } from './live.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'queue.json'), KEEP = 7 * 864e5, SETTLE = 10_000;
const load = () => { try { const q = JSON.parse(readFileSync(FILE(), 'utf8')); return q && typeof q === 'object' ? q : {}; } catch { return {}; } };
function save(q) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(q), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }
// 방금 보낸 세션 → { at: 보낸 때, until }. 보낸 직후에는 아직 쉬는 것으로 보인다. 답이 끝난 것은 시간을 세지 않고 상태로 안다: 쉬는 중으로 바뀐 때(since)가 보낸 때보다 뒤면 그 말의 답이 끝난 것이다
//   until은 상태가 끝내 바뀌지 않을 때(답할 차례를 만들지 않는 명령, 바뀐 때를 모르는 세션) 영영 기다리지 않게 하는 끝이다
const just = new Map();
// /model, /effort는 AI가 일을 시작하지 않아서 '일하는 중'을 기다릴 것이 없다. 터미널이 받아들일 짧은 틈만 둔다
const QUICK = /^\/(model|effort)\s+\S+$/, QUICK_SETTLE = 1500;
const sentNow = (id, text = '', at = Date.now()) => just.set(id, { at, until: Date.now() + (QUICK.test(text) ? QUICK_SETTLE : SETTLE) });
const settling = s => { const j = just.get(s.id); return !!j && Date.now() < j.until && !(ready(s) && s.since > j.at); };

const holdable = s => s.source === 'orca' || !!s.claudeId;
// Claude는 차례를 마치고 백그라운드 셸만 돌릴 때 shell이라고 한다. 그때도 받을 수 있다
const ready = s => s.status === 'idle' && (s.source === 'orca' ? s.state === 'done' : ['idle', 'shell'].includes(s.state));
// 멈추면 기다리던 말은 보내지 않고 남긴다(held). 새 말을 보내거나 지금 보내기를 누르면 풀린다. 채널은 lib/room.mjs의 stopRoom
export const heldOf = id => !!load()[id]?.held;
const setHeld = (id, on) => { const q = load(); if (!q[id]?.items?.length || !!q[id].held === on) return false; if (on) q[id].held = true; else delete q[id].held; save(q); return true; };
export async function stopHeld(id, stop = stopSession) {
  const on = setHeld(id, true); // 멈추는 사이에 다음 말이 나가지 않게 먼저 붙잡는다
  try { const r = await stop(id); if (on && !r?.stopped) setHeld(id, false); return r; } catch (e) { if (on) setHeld(id, false); throw e; }
}
export const queueOf = id => regroup(load()[id]?.items ?? []);
export { regroup, whenOf };
export function setWhen(when) { if (!WHENS.includes(when)) throw new Error(tt('err.unknownWhen')); const q = load(); q['*'] = { when }; save(q); }
// 보냈지만 AI가 아직 안 읽은 말. 대화에 나올 때까지 화면에 남긴다 (일이 끝나거나 2분이 지나면 지운다)
const passed = new Map();
const pass = (id, text) => passed.set(id, [...passed.get(id) ?? [], { text, at: Date.now() }]);
const flat = t => String(t ?? '').replace(/\s+/g, ' ').trim();
export function passing(id, turns = [], working = true) {
  const left = !working ? [] : (passed.get(id) ?? []).filter(p => Date.now() - p.at < 120_000 && !turns.some(t => t.role === 'user' && (!t.ts || t.ts >= p.at - 60_000) && flat(t.text).includes(flat(p.text))));
  if (left.length) passed.set(id, left); else passed.delete(id);
  return left.map(p => p.text);
}
export function move(id, item, before = null) { const q = load(), items = moved(q[id]?.items ?? [], item, before); q[id].items = items; save(q); }
export const slot = (id, item) => slotOf(load()[id]?.items ?? [], item);
export function setGroup(id, item, g) { const q = load(), items = grouped(q[id]?.items ?? [], item, g); q[id].items = items; save(q); }

// 보내기: 쉬는 중이면 바로, 일하는 중이거나 앞에 기다리는 말이 있으면 대기열로 → { ok, queued }
//   hold: 그 화면을 보지 않고 보낼 때(허들). 허락을 묻는 중이면 Enter가 승인이 될 수 있어서 대기열에 넣는다
//   slot: 고치려고 꺼냈던 자리 (slot 함수). keep: 사용자가 보낸 말이 아니다. 멈춰 둔 대기열을 풀지 않는다 (lib/watch.mjs)
export async function say(id, text, { hold = false, slot = null, keep = false, sessions = collectSessions, send = sendToSession } = {}) {
  text = String(text ?? '').trim(); if (!text) throw new Error(tt('err.nothingToSay'));
  const s = (await sessions()).find(x => x.id === id);
  if (s?.canReply && holdable(s) && (s.status === 'working' || (hold && ['blocked', 'waiting'].includes(s.state)) || settling(s) || queueOf(id).length)) {
    const q = load(), list = q[id]?.items ?? []; q[id] = { items: placed(list, { id: randomBytes(6).toString('hex'), text, at: Date.now() }, slot), ...(keep && q[id]?.held && { held: true }) }; save(q);
    return { ok: true, queued: true };
  }
  const at = Date.now(), r = await send(id, text); sentNow(id, text, at);
  return { ok: true, queued: !!r?.queued }; // 붙은 기기의 세션은 그쪽 duggle이 대기열에 넣었는지 알려 준다
}
// 대기열에서 꺼낸다 (고치기와 빼기). → 꺼낸 글
export function take(id, item) {
  const q = load(), i = (q[id]?.items ?? []).findIndex(x => x.id === item);
  if (i < 0) throw new Error(tt('err.alreadySent'));
  const [x] = q[id].items.splice(i, 1); if (!q[id].items.length) delete q[id]; else q[id].items = regroup(q[id].items); save(q);
  return x.text;
}
// 못 보낸 말은 맨 앞 묶음으로 되돌린다
const putBack = (id, items, err) => { const q = load(), rest = regroup(q[id]?.items ?? []).map(x => ({ ...x, g: x.g + 1 })); q[id] = { items: regroup([...items.map(x => ({ ...x, g: 1, err })), ...rest]) }; save(q); };
// 기다리지 않고 지금 보낸다 (일하는 중에 끼어든다)
export async function sayNow(id, item, { send = sendToSession } = {}) {
  const old = queueOf(id).find(x => x.id === item), text = take(id, item); setHeld(id, false);
  try { await send(id, text, { now: true }); sentNow(id); pass(id, text); } catch (e) { putBack(id, [old], e.message); throw e; }
  return { ok: true };
}

// 틈: 말을 보낸 뒤에 도구 하나를 마쳤다. tmux는 권한을 묻는 중인지 알 수 없어서, 도는 도구가 없을 때만 (묻는 중이면 그 도구가 안 끝난 채로 있다)
async function gap(s, items, step) {
  if (s.status !== 'working' || (s.source === 'orca' && s.state !== 'working')) return false;
  const st = await step(s.id).catch(() => null);
  return !!st && st.at > Math.min(...items.map(x => x.at)) && (s.source === 'orca' || !st.pending);
}
// 대기열에서 묶음을 보낸 세션. AI가 그 묶음을 다 끝낼 때까지(쉬는 중이 될 때까지) 다음 묶음은 틈나면으로 보내지 않는다
const sentGroup = new Set();
// 때가 된 세션에 다음 묶음을 보낸다. 서버가 2초마다 부른다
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
      if (ready(s) && !settling(s)) sentGroup.delete(id);
      // 보내다 실패한 말은 들어갔는지 알 수 없을 때가 있어서 다시 보내지 않는다. 사용자가 고르게 둔다
      if (!seen.length || seen[0].err || heldOf(id)) continue;
      const now = when === 'gap' && !sentGroup.has(id) && !seen[0].text.startsWith('/') && await gap(s, seen, step);
      if (!now && (!ready(s) || settling(s))) continue;
      // 기다리는 사이에 사용자가 꺼냈거나 순서를 바꿨을 수 있어서 다시 읽는다
      const items = queueOf(id);
      if (!items.length || items[0].err || heldOf(id) || (now && items[0].text.startsWith('/'))) continue;
      const out = nextOut(items), text = out.map(x => x.text).join('\n');
      for (const x of out) take(id, x.id);
      sentNow(id, text); sentGroup.add(id);
      try { await (now ? send(id, text, { now: true }) : send(id, text)); if (now) sentNow(id, text); pass(id, text); } catch (e) { putBack(id, out, e.message); }
    }
  } finally { busy = false; }
}
