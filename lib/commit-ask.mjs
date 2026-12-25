// 코치가 시키는 커밋·머지·푸시. 어느 채팅에 남은 작업이 있는지, 시킨 뒤 정말 들어갔는지는 AI에게 맡기지 않고 duggle이 git으로 본다
//   답 끝의 [[commit: 채팅이나 all | push]] (lib/marks.mjs) → askCommit: 남은 것이 있는 채팅에만 정해진 말을 보낸다. 한 폴더를 여러 채팅이 같이 쓰면 최근 채팅 하나에만 보낸다
//   그 채팅이 쉬게 되면 (lib/watch.mjs의 check) → checkCommit: 들어갔는지 보고 코치 방에 한 줄 적는다. AI는 부르지 않는다. 덜 들어갔으면 계속 지켜본다
//   duggle은 푸시를 직접 하지 않는다. 다 합쳤는데 원격에 안 올린 커밋이 남았으면 채팅 하나에 푸시를 시킨다 (사용자가 코치에게 푸시를 시켰을 때만)
import { appendHistory, loadHistory, loadState } from './room.mjs';
import { addWatch, watchesOf } from './watch.mjs';
import { unpushed, workOf } from './worktree.mjs';
import { queueOf } from './queue.mjs';
import { untilde } from './folders.mjs';
import { dirOf, findTalk, mergeAsked, postRelay, pushAsked, which } from './relay.mjs';
import { tt } from './i18n.mjs';

const has = x => !!(x?.files || x?.commits);
const workFor = t => { const dir = dirOf(t.id), st = dir && loadState(dir); return workOf(st?.cwd ?? (t.cwd && untilde(t.cwd)), st?.worktree); };
const canDo = t => { const dir = dirOf(t.id); return t.canTell !== false && !(dir && ['read', 'plan'].includes(loadState(dir)?.members[0]?.perm)); };
const rest = () => new Promise(r => setImmediate(r)); // git을 여러 번 부르는 동안 서버가 멈추지 않게
export const leftWords = x => [x.files && tt('wt.files', { n: x.files }), x.commits && tt('wt.commits', { n: x.commits, base: x.into ?? x.base })].filter(Boolean).join(', ');

// 채팅마다 남은 것 → { rows: [{ talk, x }] 폴더마다 하나, into, ahead: 원격에 안 올린 커밋 수(모르면 null), top }. 읽기만인 채팅보다 일할 수 있는 채팅을, 그중 최근 것을 고른다
export async function leftIn(talks) {
  const tops = new Map(); let any = null;
  for (const t of [...talks].sort((a, b) => canDo(b) - canDo(a) || (b.at ?? 0) - (a.at ?? 0))) {
    await rest(); const x = workFor(t); if (!x) continue;
    any ??= x; if (!tops.has(x.top)) tops.set(x.top, { talk: t, x });
  }
  return { rows: [...tops.values()].filter(r => has(r.x)), into: any?.into ?? null, ahead: any ? unpushed(any.top, any.into) : null, top: any?.top ?? null };
}

const note = (dir, e) => appendHistory(dir, loadHistory(dir), { kind: 'system', ...e });
// q = { from, to: 채팅 | 'all' | 'push'(합친 뒤 푸시만), text: 'push' | '' }
export async function askCommit(q, { dir, talks, back, say }) {
  const h = loadHistory(dir), push = /push/i.test(q.text), only = q.to === 'push';
  if (push && !pushAsked(h, 'push')) return back(q.from, tt('commit.notAsked'));
  let pick = talks.filter(t => t.canTell !== false);
  if (!only && !/^all$/i.test(q.to)) { const { hit, list } = findTalk(q.to, pick); if (!hit) return back(q.from, which(q.to, list)); pick = [hit]; }
  const { rows, into, ahead } = await leftIn(pick), jobs = only ? [] : rows.map(({ talk, x }) => ({ talk, x }));
  if (!jobs.length && push && ahead) { const talk = [...talks].filter(canDo).sort((a, b) => !!a.working - !!b.working || (b.at ?? 0) - (a.at ?? 0))[0]; if (!talk) return note(dir, { event: 'checked', ok: false, text: tt('commit.noOne', { into, n: ahead }) }); jobs.push({ talk, only: true }); }
  if (!jobs.length) return note(dir, { event: 'checked', ok: true, text: !into ? tt('commit.noGit') : tt(push && ahead === 0 ? 'commit.nothingPush' : 'commit.nothing', { into }) });
  const st = loadState(dir), head = tt(push ? 'relay.fromPush' : 'relay.from', { title: `${st.title} (${q.from})` }), sent = [];
  for (const { talk, x, only } of jobs) {
    if (!canDo(talk)) { note(dir, { event: 'checked', ok: false, talk: talk.id, text: tt('commit.readOnly', { title: talk.title }) }); continue; }
    const own = !only && x.branch !== x.into && !!dirOf(talk.id) && !!loadState(dirOf(talk.id))?.worktree;
    const text = [head, only ? tt('commit.doPush', { into, n: ahead }) : `${tt(`commit.do${x.branch === x.into ? 'Main' : 'Merge'}${push ? 'Push' : ''}`, { into: x.into })} ${tt('commit.now', { left: leftWords(x) })}`, own && tt('commit.mark'), !only && tt('commit.care')].filter(Boolean).join('\n');
    try { await say(talk.id, text); } catch (e) { note(dir, { event: 'checked', ok: false, talk: talk.id, text: tt('commit.failed', { title: talk.title, msg: e.message }) }); continue; }
    addWatch(q.from, talk.id, { title: talk.title, task: tt(only ? 'commit.jobPush' : push ? 'commit.jobAll' : 'commit.job'), cwd: talk.cwd, check: { push, ...(only && { only }) } }); sent.push(talk);
  }
  if (sent.length) note(dir, { event: 'told', talks: sent.map(t => t.id), text: tt(jobs[0].only ? 'commit.toldPush' : push ? 'commit.toldAll' : 'commit.told', { list: sent.map(t => `"${t.title}"`).join(', ') }) });
}

// 시킨 채팅이 쉬게 됐다 → { quiet, stay } | null(아직 합치는 중이거나 시킨 말을 아직 안 읽었다)
export async function checkCommit(w, s) {
  if (queueOf(w.subject).length) return null;
  const coach = dirOf(w.watcher), dir = dirOf(w.subject), r = dir ? await mergeAsked(w.subject) : {}; if (!coach) return { quiet: true }; if (r.busy) return null;
  const title = w.title ?? s?.title ?? w.subject, { push, only } = w.check, x = workFor({ id: w.subject, cwd: s?.project ?? w.cwd }), ahead = push && x ? unpushed(x.top, x.into) : 0;
  const put = (ok, text) => { const last = loadHistory(coach).findLast(e => e.event === 'checked' && e.talk === w.subject); if (last?.text !== text || last.ts < w.at) note(coach, { event: 'checked', ok, talk: w.subject, text }); };
  if (!x) { put(false, tt('commit.unknown', { title })); return { quiet: true }; }
  if (only ? ahead : has(x)) { // 덜 됐다. 다시 끝내면 또 본다
    put(false, r.error ? tt('commit.failed', { title, msg: r.error }) : only ? tt('commit.stillPush', { title, into: x.into, n: ahead }) : tt('commit.still', { title, left: leftWords(x) }));
    return { quiet: true, stay: !!s };
  }
  put(true, only ? tt('commit.pushed', { title, into: x.into }) : tt(!push ? 'commit.merged' : ahead ? 'commit.mergedNoPush' : ahead === null ? 'commit.noRemote' : 'commit.mergedPush', { title, into: x.into, n: ahead }));
  if (push && ahead && !only && !watchesOf(w.watcher).some(o => o.check && o.id !== w.id)) postRelay(w.watcher, { op: 'commit', to: 'push', text: 'push' });
  return { quiet: true };
}
