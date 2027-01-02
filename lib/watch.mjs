// 지켜보기: 대화 B가 대화 A를 지켜본다. A는 모른다. 서버가 3초마다 A의 상태를 보고(폴링) B에게 전한다. 둘 다 열린 세션이거나 lycao 채널이다. A가 일하다가 다 쉬게 되면(백그라운드 작업까지 끝나면) A의 마지막 답을 B에게 보낸다
//   B가 일하는 중이면 B의 대기열에 들어간다 (lib/queue.mjs say). 붙은 기기의 세션도 된다
//   once = 한 번 알리고 그만 본다. 아니면 A가 다시 일하다 끝날 때마다 알린다
//   task = AI가 채팅으로 받아 건 것(lib/relay.mjs): A가 이미 쉬고 있어도, 마지막으로 알린 뒤(seen)에 새로 끝낸 것이면 알린다. 알리는 말은 ask가 짓는다
//   목적(task)이 있고 B가 lycao 채팅이면 A가 한 번 멈췄다고 끝내지 않는다(open). A가 묻고 멈춘 것일 수 있어서다. B의 AI가 보고 목적을 이뤘으면 [[done]]으로 끝낸다 (endWatch)
//   goal = A가 이룰 목적. A가 lycao 채팅이고 task가 있으면 건다. 다음에 A가 일할 때 목적을 알려 주고(told), A가 이뤘다고 [[done]]을 적으면(met) B를 깨워 확인하게 한다. 백그라운드 작업이 남아 있어도 깨운다
//     알렸는데 적지 않고 다 멈추면 B를 한 번만 깨운다(idled). 모자라면 B가 [[tell]]로 다시 요청하고(askAgain), ASKS번이 넘으면 끝낸다(lib/relay.mjs). turns도 있으면 먼저 닿는 쪽에서 끝난다
//   turns = 몇 턴만 지켜보는 것. 답이 하나 끝날 때마다 세고(done), 다 차면 백그라운드 작업이 돌고 있어도 알리고 끝낸다. 목적을 이뤘는지는 묻지 않는다
//   check = 코치가 커밋·머지를 시킨 것(lib/commit-ask.mjs). 끝나면 AI를 깨우지 않고 lycao가 git으로 확인해 적는다. 기다리기(task)와 따로 건다
//   from = 'give'면 A 쪽에서 넘기기로 건 것이다. A의 화면에 보이고 A에서 취소한다. to = B의 이름
//   from = 'hq'면 브리핑에서 맡긴 것이다. 브리핑에 맡겨 둔 일로 보이고 거기서 취소한다
//   A가 닫히면 닫혔다고 알리고 그만 본다. B가 닫히면 그냥 지운다
// <ROOT>/watches.json [{ id, watcher, subject, title, once, at, busy, task?, goal?, told?, met?, idled?, asks?, askedAt?, turns?, done?, cwd?, seen?, stay?, in?, check?, from?, to? }]  busy = A가 일하는 것을 본 적이 있다 (그 뒤에 쉬면 알린다)
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT, isRoom, isBusy, hasInbox, hasTask, isPacking, lastAnswer, loadState, loadHistory, sinceClear, lockHolder, postToInbox } from './room.mjs';
import { ensureRunner } from './runner.mjs';
import { loadTitles } from './titles.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'watches.json'), MAX = 2000;
const load = () => { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
function save(l) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(l), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }

// 일하는 중: 차례를 도는 중, 백그라운드 셸만 도는 중(shell), 허락을 기다리는 중
export const busyOf = s => s.status === 'working' || s.state === 'shell' || !!s.shell || ['blocked', 'waiting'].includes(s.state);

export const hasWatches = () => load().length > 0;
// 브리핑에서 맡겨 둔 일 (lib/dispatch.mjs) → [{ id, watcher, subject, title, task }]
export const waitsFromHq = () => load().filter(w => w.from === 'hq').map(({ id, watcher, subject, title, task }) => ({ id, watcher, subject, title, task }));
export const watchesOf = watcher => load().filter(w => w.watcher === watcher).map(({ id, subject, title, once, busy, task, check, stay, turns, done, goal }) => ({ id, subject, title, once, busy, ...(task != null && { task }), ...(turns && { turns, done: done ?? 0 }), ...(forGoal({ watcher, task, check, turns, goal }) && { goal: true }), ...(check && { check }), ...(stay && { stay }) }));
// 목적을 이룰 때까지 기다리는 것인가
export const forGoal = w => { const dir = !!w.task && !w.check && (!w.turns || !!w.goal) && dirOf(w.watcher); return !!dir && loadState(dir)?.mode === 'solo'; };
// 목적을 이뤘다. before = 그 말을 한 때. 그 뒤에 새로 건 것은 두고 지운다. pick(w) = 그것이 맞는가
export function endWatch(watcher, pick, before = Infinity) { const l = load(), left = l.filter(w => w.watcher !== watcher || w.check || w.at > before || !pick(w)); if (left.length < l.length) save(left); }
// 저쪽에 알릴 목적. 적지 않았으면 맡은 일을 마치는 것이다. 턴 수만 정했으면 구경하는 것이라 없다. 저쪽이 lycao의 1:1 채팅이 아니면 알릴 수 없어 전처럼 멈출 때마다 깨운다
export function goalOf({ watcher, subject, task, check = null, turns = null, goal = null }) {
  const aim = String(goal ?? '').trim().slice(0, 1000) || (turns ? '' : tt('relay.goalAll')), st = aim && dirOf(subject) && loadState(dirOf(subject));
  return st && st.mode === 'solo' && !st.coach && forGoal({ watcher, task, check, turns, goal: aim }) ? aim : null;
}
// A가 목적을 이뤘다고 적었다. before = 그 말을 한 때
export function meetGoal(subject, pick, before = Date.now()) { const l = load(), hit = l.filter(w => w.goal && w.subject === subject && w.at <= before && pick(w)); for (const w of hit) w.met = before; if (hit.length) save(l); return hit.length > 0; }
// B가 모자란 것을 다시 요청한다. since = 사용자가 B에 마지막으로 말한 때. 그 뒤의 것만 센다 → null 그런 기다리기가 없다, false 횟수를 다 썼다(끝낸다), true
export const ASKS = 3;
export const goalWatch = (watcher, subject) => load().find(w => w.goal && w.watcher === watcher && w.subject === subject) ?? null;
const asksOf = (w, since) => since > (w.askedAt ?? 0) ? 0 : w.asks ?? 0;
export const asksLeft = (w, since = 0) => ASKS - asksOf(w, since);
export function askAgain(id, since = 0) {
  const l = load(), w = l.find(w => w.id === id); if (!w) return;
  const now = Date.now(); Object.assign(w, { asks: asksOf(w, since) + 1, askedAt: now, seen: now, busy: false, told: true }); delete w.met; delete w.idled; delete w.stay; save(l);
}
export function addWatch(watcher, subject, { title = null, once = true, task = null, cwd = null, check = null, from = null, to = null, turns = null, goal = null, told = false, at = Date.now() } = {}) {
  if (typeof watcher !== 'string' || typeof subject !== 'string' || !watcher || !subject) throw new Error(tt('err.watchPick'));
  if (watcher === subject) throw new Error(tt('err.watchSelf'));
  const was = from && load().find(w => (w.from === from || from === 'give') && w.watcher === watcher && w.subject === subject && !check === !w.check); if (was?.task && task) task = `${was.task}\n${task}`; // 같은 두 채팅에 또 맡겼다. 앞에 맡긴 것을 덮어쓰지 않는다
  const old = check ? null : goalWatch(watcher, subject); // 다시 요청하면서 또 걸어도 요청한 횟수는 이어진다
  const l = load().filter(w => !(w.watcher === watcher && w.subject === subject && !w.check === !check)), aim = goalOf({ watcher, subject, task, check, turns, goal });
  l.push({ id: randomBytes(6).toString('hex'), watcher, subject, title: title && String(title).slice(0, 200), once: !!once, at, busy: false, ...(turns && { turns }), ...(aim && { goal: aim, ...(told && { told: true }), ...(old?.asks && { asks: old.asks, askedAt: old.askedAt }) }), ...(task != null && { task: String(task), cwd, seen: check ? Date.now() : loadSeen()[pair(watcher, subject)] ?? 0 }), ...(check && { check }), ...(from && { from }), ...(to && { to: String(to).slice(0, 200) }) });
  save(l);
}
// 이 대화(subject)가 끝나면 저 대화(watcher)에 답과 할 일을 넘긴다. 토론은 넘길 수는 있어도 받지는 못한다 (넣으면 토론이 새로 시작된다)
export function giveWork(subject, watcher, { title = null, to = null, task = '' } = {}) {
  const dir = typeof watcher === 'string' && dirOf(watcher), st = dir && loadState(dir);
  if (st && (st.mode !== 'solo' || st.coach)) throw new Error(tt('err.watchPick'));
  addWatch(watcher, subject, { title, task: task ?? '', from: 'give', to });
}
// 화면에 보일 것: 이 대화가 기다리는 것과 넘기기로 한 것(give)
export const watchView = id => [...watchesOf(id), ...load().filter(w => w.from === 'give' && w.subject === id).map(({ id, watcher, to, busy, task }) => ({ id, subject: watcher, title: to ?? watcher, once: true, busy, task, give: true }))];
// 이 대화가 끝나기를 기다리는 대화들 = 위쪽의 '보는 중' → [{ id, tasks, title?, cli?, label?, coach? }]. 한 대화가 여럿 걸었어도 한 줄. 채널이 아니면 이름은 화면이 목록에서 찾는다
export function watchedBy(id) {
  const by = new Map(), names = loadTitles();
  for (const w of load()) if (w.subject === id) by.set(w.watcher, [...(by.get(w.watcher) ?? []), w]);
  return [...by].map(([who, l]) => {
    const dir = dirOf(who), st = dir && loadState(dir), m = st?.members?.[0], title = names[who]?.title ?? st?.title ?? l.find(w => w.to)?.to;
    return { id: who, tasks: [...new Set(l.map(w => w.task?.trim()).filter(Boolean))], ...(title && { title }), ...(m && { cli: m.cli ?? m.id, label: m.label }), ...(st?.coach && { coach: true }) };
  });
}
// AI가 건 것을 마지막으로 알린 때의 답 시각 (<ROOT>/watch-seen.json). 끝난 것을 보고 다시 기다릴 때 같은 답으로 또 깨우지 않는다
const SEEN = () => join(ROOT, 'watch-seen.json'), pair = (a, b) => `${a}>${b}`, endOf = s => s.at ?? s.reply?.ts ?? s.since ?? 0;
const loadSeen = () => { try { return JSON.parse(readFileSync(SEEN(), 'utf8')) ?? {}; } catch { return {}; } };
function markTold(w, s) { const m = { ...loadSeen() }, k = pair(w.watcher, w.subject); delete m[k]; m[k] = endOf(s); writeFileSync(SEEN() + '.tmp', JSON.stringify(Object.fromEntries(Object.entries(m).slice(-500))), { mode: 0o600 }); renameSync(SEEN() + '.tmp', SEEN()); }
// 대화를 다른 곳으로 옮겼다 (lib/adopt.mjs). 걸어 둔 것과 걸려 있던 것이 따라간다
export function moveWatches(from, to) {
  const l = load(); if (!l.some(w => w.watcher === from || w.subject === from)) return;
  save(l.map(w => ({ ...w, ...(w.watcher === from && { watcher: to }), ...(w.subject === from && { subject: to }) })).filter(w => w.watcher !== w.subject));
}
// 걸린 채널들을 열린 세션과 같은 모양으로. 채널이 아닌 id는 뺀다
const dirOf = id => /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) && isRoom(join(ROOT, id)) ? join(ROOT, id) : null;
export function watchedRooms() {
  return [...new Set(load().flatMap(w => [w.watcher, w.subject]))].flatMap(id => {
    const dir = dirOf(id); if (!dir) return [];
    const st = loadState(dir), at = sinceClear(loadHistory(dir)).findLast(e => e.kind === 'ai' || e.kind === 'end')?.ts;
    return [{ id, title: st?.title ?? null, ...(at && { at }), status: !st?.compacting && isBusy(dir) || hasTask(dir) && !isPacking(dir) ? 'working' : 'idle', shell: !!(lockHolder(dir) && Array.isArray(st?.tasks) && st.tasks.length) }];
  });
}
export const roomAnswer = id => { const dir = dirOf(id); return dir && { text: lastAnswer(loadHistory(dir)) }; };
// 채널이면 받은 함에 넣고 true
export function tellRoom(id, text, run = ensureRunner) { const dir = dirOf(id); if (!dir) return false; postToInbox(dir, text, null, { keep: true }); if (hasInbox(dir)) run(dir); return true; }
export function removeWatch(watcher, id) { save(load().filter(w => !(w.id === id && (w.watcher === watcher || w.from === 'give' && w.subject === watcher)))); }

const message = (w, s, text) => s
  ? `${tt('watch.doneMsg', { title: w.title ?? s.title ?? s.id })}${text ? `\n${tt('watch.lastAnswer')}\n${text.length > MAX ? text.slice(0, MAX) + '…' : text}` : ''}`
  : tt('watch.closedMsg', { title: w.title ?? w.subject });

// 저쪽에 목적을 알리는 말. goalLine은 다시 요청하는 말과 함께 거는 일에도 붙는다 (lib/relay.mjs)
export const goalLine = id => tt('relay.goalLine', { id });
function goalText(w) { const dir = dirOf(w.watcher), title = loadTitles()[w.watcher]?.title ?? (dir && loadState(dir)?.title) ?? w.to ?? w.watcher; return `${tt('relay.goalAsk', { title: `${title} (${w.watcher})`, goal: w.goal })}\n${goalLine(w.watcher)}`; }

// 지켜보기 시작한 뒤 끝난 턴의 수. 채널은 기록으로 센다(중간에 온 말로 이어진 답도 화면처럼 한 턴). 답 없이 오류나 중단으로 끝난 것도 한 턴이다. 열린 세션은 쉬고 있을 때 답의 시각이 바뀐 것으로 센다
function turnsDone(w, s) {
  const dir = dirOf(w.subject), was = w.done ?? 0;
  if (!dir) { if (s.status === 'working' || ['blocked', 'waiting'].includes(s.state) || endOf(s) <= (w.last ?? w.at)) return was; w.last = endOf(s); return was + 1; }
  let n = 0, said = false;
  for (const e of loadHistory(dir)) { if (!(e.ts > w.at)) continue; if (e.kind === 'user') said = false; else if (e.kind === 'ai') { n++; said = true; } else if (e.kind === 'end' && !said) { n++; said = true; } }
  return n;
}

// 서버가 3초마다 부른다. sessions = 지금 열린 세션 목록
//   over = 안 합쳐져서 계속 기다리던 것(stay)이 다 들어갔는지 (lib/relay.mjs의 landedFor). 두 번 이어서 그렇게 보이면 끝낸다
export async function checkWatches(sessions, { detail, say, ask = null, over = null }) {
  const l = load(); if (!l.length) return;
  const byId = new Map(sessions.map(s => [s.id, s]));
  let changed = false;
  for (const w of l) {
    if (!byId.has(w.watcher)) { w.gone = true; changed = true; continue; }
    const s = byId.get(w.subject);
    const g = !!s && !!w.goal; let up = false;
    if (s && w.turns) { const busy = busyOf(s), done = turnsDone(w, s); if (busy && !w.busy || !g && busy !== w.busy || done !== (w.done ?? 0)) { Object.assign(w, { busy, done }); changed = true; } up = done >= w.turns; if (!up && !g) continue; }
    if (g && !w.told && !up && s.status === 'working') { try { await say(w.subject, goalText(w)); w.told = changed = true; } catch {} } // 쉬고 있으면 알리지 않는다. 알리기만 해도 답을 하나 쓴다
    if (s && !up && !w.met && busyOf(s)) { if (!w.busy) { w.busy = true; changed = true; } continue; }
    const mine = w.task != null && ask;
    if (s && !up && !(g ? w.met || !w.idled && (w.busy || endOf(s) > (w.seen ?? 0)) : w.busy || mine && endOf(s) > (w.seen ?? 0))) {
      const how = w.stay && over?.(w, s); if (!how) { if (w.in) { delete w.in; changed = true; } continue; }
      changed = true; if (!w.in) { w.in = true; continue; }
      if (how === 'quiet') { w.gone = true; continue; }
    }
    // A가 일하다 쉬게 됐거나 닫혔다
    let text = ''; if (s) { try { text = String((await detail(s.id))?.text ?? '').trim(); } catch {} }
    let stay = false, open = false;
    try { const t = mine ? await ask(w, s, text, { up }) : { text: message(w, s, text) }; if (!t) continue; if (!t.quiet) await say(w.watcher, t.text); stay = !!t.stay; open = !!t.open; } catch { continue; } // 못 보내면 다음에 다시
    if (mine && s) { markTold(w, s); w.seen = endOf(s); }
    if (g) { if (w.told && !w.met) stay = false; if (w.told || w.met) w.idled = true; delete w.met; } // 이제 이뤘다고 적거나 다시 요청한 뒤에만 깨운다
    if (!s || up || w.once && !stay && !open) w.gone = true; else { w.busy = false; if (mine && !w.check) w.stay = stay; }
    changed = true;
  }
  if (changed) save(load().map(x => l.find(y => y.id === x.id) ?? x).filter(x => !x.gone));
}
