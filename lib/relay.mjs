// 대화끼리 기다리고 일을 넘기기. 사용자가 채팅으로 시키면 AI가 답 끝에 줄을 적고(lib/marks.mjs), debate.mjs가 여기 맡기고(postRelay), 웹 서버가 3초마다 처리한다
//   [[wait: 대화 | 할 일 | turns: 1]]이면 그 수만큼 답이 끝날 때까지만 본다. goal: 저쪽이 이룰 목적. 적지 않으면 맡은 일을 마치는 것이다 (lib/watch.mjs의 goal)
//   [[wait: 대화 | 할 일]] 그 대화를 보고 있다가 끝나면 이 대화를 깨운다 (lib/watch.mjs의 task). 기다리는 동안 AI는 돌지 않는다
//   [[done: 대화]] 목적을 이뤘다. 일하던 쪽이 적으면 기다리던 쪽을 깨워 확인하게 하고, 기다리던 쪽이 적으면 끝낸다. 열린 세션은 알려 줄 수 없어, 기다리던 쪽이 적을 때까지 멈출 때마다 깨운다
//   [[tell: 대화 | 할 말]] 그 대화에 일을 시킨다. 같은 답에 [[merge: …]]가 있으면 먼저 합치고 보낸다
//   [[ask: 대화 | 물음]] 그 대화의 AI에게 묻고, 답이 오면 이 대화를 깨운다 (lib/ask.mjs). 머지하지 않아도 된다
//   [[commit: 대화나 all | push: 사용자가 한 말]] 코치만 쓴다. 남은 작업이 있는 채팅에만 커밋·머지(·푸시)를 시키고, 됐는지 lycao가 git으로 확인한다 (lib/commit-ask.mjs)
//   [[keep: …]]·[[drop: …]] 코치만 쓴다. 원래 폴더의 커밋 안 한 파일을 커밋하거나 버린다 (lib/tidy.mjs)
//   기다리는 대화가 있거나 일을 넘기는 답이면, 합쳐도 된다고 적은 것([[merge: …]])을 사용자에게 묻지 않고 합친다
//   [[push: 사용자가 한 말]] 합칠 브랜치를 lycao가 직접 푸시한다. 사용자가 그 대화에서 푸시를 시켰을 때만 (lib/push.mjs). tell의 끝에 `| push: 사용자가 한 말`을 붙이면 그 허락도 넘긴다. 같은 답에 [[merge: …]]가 있으면 먼저 합친다
// <ROOT>/relays/<시각>-….json { from, op, to, text }  쓰는 프로세스가 여럿이라 파일 하나에 하나씩 적는다
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import { ROOT, addAside, appendHistory, isBusy, isRoom, loadHistory, loadState } from './room.mjs';
import { addWatch, askAgain, asksLeft, endWatch, forGoal, goalLine, goalOf, goalWatch, meetGoal, watchesOf } from './watch.mjs';
import { askedTitle, hasWork, openTree } from './merge.mjs';
import { behind, committedSince, intoOf, noCommits, unpushed, workOf } from './worktree.mjs';
import { PUSH, pushAndTell, pushOrdered } from './push.mjs';
import { askCommit, checkCommit } from './commit-ask.mjs';
import { runTidy } from './tidy.mjs';
import { failAsk, runAsk } from './ask.mjs';
import { roomCommand } from './engine.mjs';
import { risky } from './commander.mjs';
import { askedOut } from './secret-out.mjs';
import { untilde } from './folders.mjs';
import { ours } from './marks.mjs';
import { tt } from './i18n.mjs';

const DIR = () => join(ROOT, 'relays'), MAX_ROWS = 20, LIMIT = 10;
let seq = 0;
export function postRelay(from, { op, to, text, ask }) {
  mkdirSync(DIR(), { recursive: true });
  const f = join(DIR(), `${Date.now()}-${String(seq++ % 1e6).padStart(6, '0')}-${randomBytes(3).toString('hex')}.json`);
  writeFileSync(f + '.tmp', JSON.stringify({ from, op, to, text, ask }), { mode: 0o600 }); renameSync(f + '.tmp', f);
}
const files = () => { try { return readdirSync(DIR()).filter(f => f.endsWith('.json')).sort(); } catch { return []; } };
export const hasRelays = () => files().length > 0;

// 사용자가 말하지 않은 채 대화끼리 주고받은 횟수가 많으면 멈춘다 (서로 시키며 끝없이 도는 것을 막는다)
export const typed = history => history.filter(e => e.kind === 'user' && !ours(e.text));
export const tooMany = history => history.slice(history.findLastIndex(e => e.kind === 'user' && !ours(e.text)) + 1).filter(e => e.kind === 'user').length >= LIMIT;

// 이름으로 대화 찾기. 하나로 정해지지 않으면 고를 것을 준다. talks = [{ id, title, project, ai, working }]
const flat = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export function findTalk(name, talks) {
  const want = String(name ?? '').trim(), key = flat(want), words = want.toLowerCase().split(/\s+/).map(flat).filter(Boolean);
  const byId = talks.find(t => t.id === want); if (byId) return { hit: byId };
  const same = key ? talks.filter(t => flat(t.title) === key) : []; if (same.length === 1) return { hit: same[0] };
  const near = same.length ? same : words.length ? talks.filter(t => { const hay = flat(`${t.project} ${t.title} ${t.ai}`); return words.every(w => hay.includes(w)); }) : [];
  return near.length === 1 ? { hit: near[0] } : { list: near.length ? near : talks };
}
const row = t => `- ${t.id} | ${[t.project, t.title, t.ai].filter(Boolean).join(' · ')}${t.working ? ` (${tt('status.working')})` : ''}`;
export const which = (name, list) => list.length ? tt('relay.which', { name, list: [...list].sort((a, b) => !!b.working - !!a.working).slice(0, MAX_ROWS).map(row).join('\n') }) : tt('relay.noTalk', { name });

// 합칠 곳에 들어갔는지. lycao 채널과 다른 앱의 세션을 같은 말로 알려 준다. cwd = 그 대화가 일하는 폴더
export function mergeState(cwd, wt = null) {
  return stateOf(cwd, wt).text;
}
// left = 합칠 브랜치에 아직 안 들어간 것이 있다
function stateOf(cwd, wt) {
  const say = (k, x, left = false) => ({ text: tt(k, x), left });
  if (wt?.done) return wt.done === 'merged' ? say('relay.merged', { into: intoOf(wt) }) : say('relay.discarded');
  const x = workOf(cwd && untilde(cwd), wt);
  if (!x) return say('relay.noGit');
  if (!x.files && !x.commits) return say('relay.merged', { into: x.into });
  return x.branch === x.into ? say('relay.dirtyMain', x) : say('relay.left', x, true);
}
export const dirOf = id => /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) && isRoom(join(ROOT, id)) ? join(ROOT, id) : null;
// 마지막 답에 합쳐도 된다고 적었으면 합친다 → { busy } 아직 일하는 중, { error } 못 합쳤다, { merged } 합쳤다, {} 합칠 것이 없다
export async function mergeAsked(id, run = roomCommand) {
  const dir = dirOf(id), st = dir && loadState(dir), wt = openTree(st);
  if (!wt || st.mode !== 'solo' || !hasWork(wt)) return {};
  const h = loadHistory(dir), last = h.findLast(e => e.kind === 'ai' || ['merge', 'discard', 'cleared', 'merge-failed'].includes(e.event)); if (!last?.merge) return {};
  if (isBusy(dir)) return { busy: true };
  const r = await run(dir, { name: '머지', args: '', title: last.merge.title }), ok = r.closed || r.done;
  if (!ok && isBusy(dir)) return { busy: true };
  const text = String(r.text ?? '').split('\n')[0].replace(/^(✅|↩️)\s*/u, '');
  addAside(dir, { kind: 'system', event: ok ? 'merge' : 'merge-failed', text: ok ? text : tt('relay.mergeFailed', { msg: text }), git: ok ? r.git : { why: text } });
  return ok ? { merged: true } : { error: text, ...(r.uncommitted && { uncommitted: r.uncommitted.files.length }) };
}

// 합칠지 물은 작업을 다른 대화나 터미널이 합쳤으면 기록에 적는다. 화면은 물음과 실패 표시를 거두고 그 말을 보인다 → 적었으면 true
//   lycao가 지금 합치는 중이면 곧 제 기록이 남으므로, 두 번 이어서 그렇게 보일 때만 적는다
const noticed = new Map();
export function noteLanded(id, wait = 4000) {
  const dir = dirOf(id), st = dir && loadState(dir), wt = openTree(st), h = wt && st.mode === 'solo' && !isBusy(dir) ? loadHistory(dir) : [];
  if (!askedTitle(h) || hasWork(wt) || !committedSince(wt, h.findLast(e => ['merge', 'discard', 'cleared'].includes(e.event))?.ts ?? 0)) { noticed.delete(id); return false; }
  const at = noticed.get(id) ?? Date.now(); noticed.set(id, at); if (Date.now() - at < wait) return false;
  const into = intoOf(wt); noticed.delete(id); appendHistory(dir, h, { kind: 'system', event: 'merge', text: tt('git.elsewhere', { into }), git: { into, n: 0, elsewhere: true } }); return true;
}
// 안 들어가서 계속 기다리던 것이 그사이 다 들어갔는지 (checkWatches의 over) → null 아직, 'quiet' 기다리던 대화가 직접 합쳤으니 알릴 것이 없다, 'tell' 알린다
export function landedFor(w, s) {
  const dir = dirOf(w.subject), st = dir && loadState(dir); if (stateOf(st?.cwd ?? s?.project ?? w.cwd, st?.worktree).left) return null;
  const own = dir && loadHistory(dir).some(e => e.event === 'merge' && !e.git?.elsewhere && e.ts > w.seen), by = dirOf(w.watcher);
  return !own && by && loadHistory(by).some(e => e.event === 'merge' && !e.git?.elsewhere && e.ts > w.seen) ? 'quiet' : 'tell';
}

// 기다리던 대화가 끝났을 때 깨우는 말 (checkWatches의 ask) → { text, stay, open }. s = 끝난 대화, 닫혔으면 없다. 아직 합치는 중이면 null
//   open = 목적을 이뤘다고 할 때까지 계속 기다린다
//   stay = 다 들어가지 않았으니 계속 기다린다. 머지를 시키거나 사용자가 답한 뒤에 저쪽이 다시 끝내면 또 깨운다 (AI가 다시 기다리겠다고 적는 것을 잊어도 끊기지 않는다)
const CUT = 2000;
//   up = 정한 턴 수가 찼다. 목적을 이뤘든 아니든 끝난다
export async function wakeText(w, s, answer, { up = false } = {}) {
  if (w.check) return checkCommit(w, s);
  const last = up || !!w.turns && !w.goal, g = !!w.goal && !!s, by = dirOf(w.watcher);
  const dir = dirOf(w.subject), r = dir && !last ? await mergeAsked(w.subject) : {}; if (r.busy) return null; // 턴 수만 보는 것은 저쪽이 아직 일하는 중일 수 있어 머지하지 않는다
  const st = dir && loadState(dir), now = stateOf(st?.cwd ?? s?.project ?? w.cwd, st?.worktree), state = r.error ? tt('relay.mergeFailed', { msg: r.error }) : now.text, stay = !!s && !last && now.left && (!g || !w.told || !!w.met), open = !!s && !last && forGoal(w), give = w.from === 'give' && !!s;
  const to = give && dirOf(w.watcher), x = to && !now.left ? workOf((st?.cwd ?? s.project) && untilde(st?.cwd ?? s.project), st?.worktree) : null, pull = !!x && behind(untilde(loadState(to)?.cwd ?? ''), x.top, x.into); // 받는 폴더가 옛것이면 받아 오라고 적는다
  const text = [tt(give ? 'watch.giveMsg' : s ? 'watch.doneMsg' : 'watch.closedMsg', { title: `${w.title ?? s?.title ?? w.subject} (${w.subject})` }), tt('relay.state', { state }), stay && tt('relay.stay'), w.task && tt('relay.task', { task: w.task }), g && up && !w.met && tt('relay.turnsUp', { n: w.turns }), open && (g ? tt(w.met ? 'relay.goalMet' : 'relay.goalIdle', { goal: w.goal, id: w.subject, n: asksLeft(w, by ? typed(loadHistory(by)).at(-1)?.ts : 0) }) : tt('relay.goal', { id: w.subject })), pull && tt('relay.mine', { into: x.into }),
    answer && `${tt('watch.lastAnswer')}\n${answer.length > CUT ? '…' + answer.slice(-CUT) : answer}`].filter(Boolean).join('\n');
  return { text, stay, open };
}

// 사용자가 시키지 않은 되돌리기 어려운 일(푸시·삭제·배포 …)이 든 말은 다른 대화에 보내지 않는다. 커밋과 머지는 이 기능이 하는 일이라 된다
export const unasked = (history, text) => { const said = typed(history).slice(-20).map(e => e.text); return risky('', '', text).filter(k => !['커밋', '머지'].includes(k) && !said.some(m => !risky(m, '', text).includes(k))); };

// 사용자가 이 대화에서 푸시를 시켰는지. 시켰으면 받는 대화에도 그 허락을 전한다. 받는 대화에 가서 또 말하게 하지 않는다. 푸시를 말한 마지막 말이 하지 말라는 것이면 아니다
export const pushAsked = (history, text, said = '') => PUSH.test(text) && pushOrdered(history, said);

// [[wait: …]]의 할 일 뒤에 붙인 것 → { task, turns, goal }. 둘의 순서는 상관없다
export function waitOf(text) {
  const out = { task: text, turns: null, goal: null }; let m;
  while ((m = out.task.match(/(?:^|\s*\|)\s*(turns|goal)\s*:\s*([^|]*?)\s*$/i))) {
    const k = m[1].toLowerCase(), v = k === 'turns' ? /^\d{1,3}$/.test(m[2]) && Number(m[2]) : m[2]; if (v === false) break;
    out[k] ||= v || null; out.task = out.task.slice(0, m.index).trim();
  }
  return out;
}

// 채팅의 [[push: 사용자가 한 말]] → { busy } 아직 일하는 중, { pushing } 올리는 중, {} 돌려보냈다
async function askPush(q, dir, back) {
  if (loadState(dir)?.mode !== 'solo') return {};
  const skip = /\s*\|\s*skip$/i, rest = skip.test(q.text); q = { ...q, text: q.text.replace(skip, '') }; // 남은 것을 일부러 뺀다고 적었으면 되묻지 않는다
  const h = loadHistory(dir); if (!pushOrdered(h, q.text)) { await back(q.from, tt('push.notAsked')); return {}; }
  const r = await mergeAsked(q.from); if (r.busy) return r;
  const ask = r.uncommitted && tt('push.uncommitted', { n: r.uncommitted }), told = h.findLast(e => e.kind === 'user')?.text.split('\n')[0]; // 한 번 시켰는데 또 커밋하지 않고 왔으면 사용자에게 알리게 한다
  if (r.error) { await back(q.from, ask && told !== ask.split('\n')[0] ? ask : tt('push.notMerged', { msg: r.error })); return {}; }
  const st = loadState(dir), x = workOf(st.cwd && untilde(st.cwd), st.worktree); if (!x) { await back(q.from, tt(st.cwd && noCommits(untilde(st.cwd)) ? 'push.noCommits' : 'push.noGit')); return {}; }
  // 안 합친 것은 푸시에 안 들어간다. 한 번 돌려보내고, 그래도 그대로 보내면 뜻이 있는 것으로 본다. 여럿이 같이 쓰는 폴더의 남은 파일은 이 대화의 것이 아닐 수 있어 올릴 것이 있으면 막지 않는다
  const first = tt('push.unmerged', { into: x.into, files: x.files, commits: x.commits });
  if (!rest && (x.files || x.commits) && (x.branch !== x.into || !unpushed(x.top, x.into)) && h.findLast(e => e.kind === 'user')?.text.split('\n')[0] !== first.split('\n')[0]) { await back(q.from, first); return {}; }
  return { pushing: pushAndTell(dir, x.top, x.into) };
}
const flying = new Map(); // 푸시하는 중인 것. 다 올린 뒤에 파일을 지운다. 그사이 서버가 다시 켜져도 이어서 한다
export const pushesDone = () => Promise.all(flying.values()); // 시험용

// 서버가 부른다. talks() = 지금 있는 대화 [{ id, title, project, cwd, ai, working, canTell }], back = 시킨 대화에 알리기, say = 다른 대화에 보내기
export async function runRelays({ talks, back, say }) {
  const list = files(); if (!list.length) return;
  const all = await talks(), drop = f => rmSync(join(DIR(), f), { force: true });
  const settle = (f, r) => { if (!r?.pushing) return drop(f); flying.set(f, r.pushing.catch(() => {}).finally(() => { drop(f); flying.delete(f); })); };
  const read = f => { try { return JSON.parse(readFileSync(join(DIR(), f), 'utf8')); } catch { return null; } };
  for (const f of list) {
    if (flying.has(f)) continue;
    const q = read(f); if (!q) { drop(f); continue; }
    const dir = dirOf(String(q.from ?? '')); if (!dir) { drop(f); continue; }
    if (isBusy(dir)) continue; // 답을 마친 뒤에 한다
    const coach = loadState(dir)?.coach;
    if (q.op === 'push' && !coach) { const r = await askPush(q, dir, back); if (!r.busy) settle(f, r); continue; }
    if (q.op === 'commit' || q.op === 'push') { const x = q.op === 'push' ? { ...q, to: 'push' } : q; if (x.to !== 'push') drop(f); settle(f, coach ? await askCommit(x, { dir, talks: all.filter(t => t.project === coach && t.id !== q.from), back, say }) : null); continue; }
    if (q.op === 'gave') { drop(f); await back(q.from, q.text); continue; } // 클라우드에 맡긴 일이 끝났다 (lib/cloud-give.mjs)
    if (q.op === 'done') {
      drop(f); const hit = findTalk(q.to, all.filter(t => t.id !== q.from)).hit?.id, at = Number(f.split('-')[0]), is = w => w.subject === q.to || w.subject === hit || flat(w.title) === flat(q.to);
      if (watchesOf(q.from).some(is)) endWatch(q.from, is, at); else meetGoal(q.from, w => w.watcher === q.to || w.watcher === hit, at); // 기다리던 쪽이 적었으면 끝내고, 일하던 쪽이 적었으면 기다리던 쪽을 깨운다
      continue;
    }
    if (q.op === 'keep' || q.op === 'drop') { drop(f); if (coach) await runTidy({ ...q, at: Number(f.split('-')[0]) }, dir); continue; }
    if (q.op === 'ask') { // 읽기만 하는 물음이라 머지도 허락도 필요 없다. 답이 올 때까지 파일을 두어, 그사이 서버가 다시 켜지면 다시 묻는다
      const { hit, list: near } = findTalk(q.to, all.filter(t => t.id !== q.from)), to = hit && dirOf(hit.id), chat = to && loadState(to), no = !hit ? which(q.to, near) : chat?.mode !== 'solo' || chat.coach ? tt('ask.onlyChat', { title: hit.title }) : '';
      if (no) { drop(f); if (failAsk(dir, q.ask, hit ? no : tt('ask.noTalk'))) await back(q.from, no); continue; }
      settle(f, { pushing: runAsk(q.ask, dir, q.from, hit, back) }); continue;
    }
    const tell = q.op === 'tell', cut = tell && q.text.match(/\s*\|\s*push\s*:\s*(.+)$/i); if (cut) q.text = q.text.slice(0, cut.index);
    const { hit, list: near } = findTalk(q.to, all.filter(t => t.id !== q.from && (!tell || t.canTell) && (!coach || t.project === coach))); // 코치는 자기 프로젝트의 채팅에만 시킨다
    // 같은 답에서 같은 대화에 함께 건 것 (시키고, 끝나면 알리기). 시키지 못했으면 기다리지도 않는다. 걸어 두면 상관없는 일이 끝났을 때 깨어난다
    const idOf = to => findTalk(to, all.filter(t => t.id !== q.from)).hit?.id, aim = hit?.id ?? idOf(q.to); // 지시를 못 받는 대화도 기다릴 수는 있다. 하나는 ID로, 하나는 제목으로 적기도 한다
    const mates = op => files().filter(x => x !== f).map(x => [x, read(x)]).filter(([, o]) => o?.from === q.from && o.op === op && (flat(o.to) === flat(q.to) || !!aim && idOf(o.to) === aim)).map(([x]) => x);
    const no = async text => { drop(f); const w = tell ? mates('wait') : []; w.forEach(drop); await back(q.from, w.length ? `${text}\n${tt('relay.noWait')}` : text); };
    if (!tell && mates('tell').length) continue; // 시키는 말부터 보낸다
    if (!hit) { await no(which(q.to, near)); continue; }
    const name = [!coach && hit.project, hit.title].filter(Boolean).join(' · ');
    if (!tell) { drop(f); const x = waitOf(q.text); if (x.goal && !x.task) x.task = x.goal; else if (x.goal && !goalOf({ watcher: q.from, subject: hit.id, ...x })) x.task += `\n${tt('relay.goalIs', { goal: x.goal })}`; // 알려 줄 수 없는 세션이면 기다리던 쪽이 보고 판단한다
      addWatch(q.from, hit.id, { title: name, ...x, told: !!q.told, cwd: hit.cwd, ...(x.turns && { at: Number(f.split('-')[0]) || Date.now() }) }); continue; }
    const again = goalWatch(q.from, hit.id), since = typed(loadHistory(dir)).at(-1)?.ts ?? 0; // 기다리던 쪽에 모자란 것을 다시 요청하는 말
    if (again && asksLeft(again, since) <= 0) { drop(f); mates('wait').forEach(drop); endWatch(q.from, w => w.subject === hit.id); appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'relay-stopped', ping: true, text: tt('relay.askLimit', { title: name }) }); continue; }
    const pair = mates('wait').map(x => [x, read(x)]).find(([, o]) => o && goalOf({ watcher: q.from, subject: hit.id, ...waitOf(o.text) })), goal = pair && waitOf(pair[1].text).goal; // 같은 답에서 시키고 기다리면 목적도 그 말에 함께 적는다
    const h = loadHistory(dir), risk = unasked(h, q.text);
    if (!coach && loadState(dir).members[0].perm === 'read') { await no(tt('relay.readOnly', { title: name })); continue; }
    const leak = askedOut(q.text); if (leak) { await no(tt('relay.secret', { title: name })); continue; } // 사용자가 시켰다고 적혀 있어도 전하지 않는다
    if (risk.length) { await no(tt('relay.held', { title: name, risk: risk.join(', ') })); continue; }
    const r = await mergeAsked(q.from); if (r.busy) continue;
    if (r.error) { await no(tt('relay.notSent', { title: name, msg: r.error })); continue; }
    // 합치지 않고 넘기면 받는 쪽이 볼 수 없다. 한 번 돌려보내고, 그래도 그대로 보내면 뜻이 있는 것으로 본다. 기다리는 대화에 머지를 시키는 말은 자기 변경과 상관없다
    const st = loadState(dir), me = all.find(t => t.id === q.from), first = tt('relay.unmerged', { title: name, text: q.text });
    if (!coach && !r.merged && stateOf(st.cwd, st.worktree).left && !watchesOf(q.from).some(w => w.subject === hit.id) && !h.findLast(e => e.kind === 'user')?.text.startsWith(first)) { await no(first); continue; }
    // 이 대화의 작업이 모두 들어갔는데 받는 폴더가 그보다 옛것이면 받아 오라고 적는다. AI가 스스로 합쳤거나 예전에 합친 것도 받는 쪽에는 없다
    const x = coach ? null : workOf(st.cwd && untilde(st.cwd), st.worktree), pull = r.merged || !!x && !x.commits && (!x.files || x.branch === x.into) && behind(hit.cwd && untilde(hit.cwd), x.top, x.into);
    try { await say(hit.id, [tt(pushAsked(h, q.text, cut?.[1]) ? 'relay.fromPush' : 'relay.from', { title: `${me?.title ?? st.title ?? basename(dir)} (${q.from})` }), q.text, goal && tt('relay.goalIs', { goal }), (pair || again) && goalLine(q.from), pull && tt('relay.mine', { into: x?.into ?? intoOf(st.worktree) })].filter(Boolean).join('\n')); }
    catch (e) { await no(tt('relay.notSent', { title: name, msg: e.message })); continue; }
    if (pair) writeFileSync(join(DIR(), pair[0]), JSON.stringify({ ...pair[1], told: true }), { mode: 0o600 });
    if (again) askAgain(again.id, since);
    drop(f); appendHistory(dir, loadHistory(dir), (said => ({ kind: 'system', event: 'told', text: said, to: { id: hit.id, title: hit.title, at: [said.length - q.text.length, said.length] } }))(tt('relay.told', { title: name, text: q.text })));
  }
}
