// 지켜보기 (옵저버): 세션 B가 세션 A를 지켜본다. A가 일하다가 다 쉬게 되면(백그라운드 작업까지 끝나면) A의 마지막 답을 B에게 보낸다
//   B가 일하는 중이면 B의 대기열에 들어간다 (lib/queue.mjs say). 붙은 기기의 세션도 된다
//   once = 한 번 알리고 그만 본다. 아니면 A가 다시 일하다 끝날 때마다 알린다
//   A가 닫히면 닫혔다고 알리고 그만 본다. B가 닫히면 그냥 지운다
// <ROOT>/watches.json [{ id, watcher, subject, title, once, at, busy }]  busy = A가 일하는 것을 본 적이 있다 (그 뒤에 쉬면 알린다)
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'watches.json'), MAX = 2000;
const load = () => { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
function save(l) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(l), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }

// 일하는 중: 차례를 도는 중, 백그라운드 셸만 도는 중(shell), 허락을 기다리는 중
export const busyOf = s => s.status === 'working' || s.state === 'shell' || !!s.shell || ['blocked', 'waiting'].includes(s.state);

export const hasWatches = () => load().length > 0;
export const watchesOf = watcher => load().filter(w => w.watcher === watcher).map(({ id, subject, title, once, busy }) => ({ id, subject, title, once, busy }));
export function addWatch(watcher, subject, { title = null, once = true } = {}) {
  if (typeof watcher !== 'string' || typeof subject !== 'string' || !watcher || !subject) throw new Error(tt('err.watchPick'));
  if (watcher === subject) throw new Error(tt('err.watchSelf'));
  const l = load().filter(w => !(w.watcher === watcher && w.subject === subject));
  l.push({ id: randomBytes(6).toString('hex'), watcher, subject, title: title && String(title).slice(0, 200), once: !!once, at: Date.now(), busy: false });
  save(l);
}
export function removeWatch(watcher, id) { save(load().filter(w => !(w.watcher === watcher && w.id === id))); }

const message = (w, s, text) => s
  ? `${tt('watch.doneMsg', { title: w.title ?? s.title ?? s.id })}${text ? `\n${tt('watch.lastAnswer')}\n${text.length > MAX ? text.slice(0, MAX) + '…' : text}` : ''}`
  : tt('watch.closedMsg', { title: w.title ?? w.subject });

// 서버가 2초마다 부른다. sessions = 지금 열린 세션 목록
export async function checkWatches(sessions, { detail, say }) {
  const l = load(); if (!l.length) return;
  const byId = new Map(sessions.map(s => [s.id, s]));
  let changed = false;
  for (const w of l) {
    if (!byId.has(w.watcher)) { w.gone = true; changed = true; continue; }
    const s = byId.get(w.subject);
    if (s && busyOf(s)) { if (!w.busy) { w.busy = true; changed = true; } continue; }
    if (s && !w.busy) continue;
    // A가 일하다 쉬게 됐거나 닫혔다
    let text = ''; if (s) { try { text = String((await detail(s.id))?.text ?? '').trim(); } catch {} }
    try { await say(w.watcher, message(w, s, text)); } catch { continue; } // 못 보내면 다음에 다시
    if (w.once || !s) w.gone = true; else w.busy = false;
    changed = true;
  }
  if (changed) save(load().map(x => l.find(y => y.id === x.id) ?? x).filter(x => !x.gone));
}
