// 커밋하지 않은 파일이 있는 채로 머지를 누르면: lycao가 커밋 하나로 묶지 않는다. 그 채팅의 AI에게 프로젝트의 규칙대로 커밋해 달라고 하고, 끝나면 아래의 충돌과 같은 길로 이어서 머지한다
// 사용자가 누른 머지가 충돌하면: 그 채팅에 해결해 달라는 메시지를 올리고, AI가 해결하면 다시 누르지 않아도 이어서 머지한다
//   <ROOT>/merges/<채팅>.json { at, tip: 충돌한 기본 브랜치의 커밋 | commit: true(커밋을 기다린다), title, skip: 머지에서 뺀 파일, by: 누가 머지했는지(없으면 사용자가 버튼을 눌렀다), asked: { commit, conflict } 부탁한 횟수. 따로 센다 }  서버가 3초마다 본다 (settleMerges)
//   이어서 머지하는 때: AI가 답 끝에 [[merge: …]]를 적었거나, 충돌한 커밋이 이 브랜치에 들어왔고 그사이 사용자가 다른 말을 하지 않았을 때.
//   AI가 묻고 멈추면 둘 다 아니라서 사용자의 답을 기다린다. 사용자가 중단하거나, 머지하지 말라고 하거나, 되돌리거나, 직접 머지하면 잊는다. 하루가 지났거나, 커밋·해결은 했는데 AI가 표시를 잊어 이어서 머지하지 않으면 채팅에 적고 잊는다
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { ROOT, addAside, hasInbox, isBusy, isRoom, loadHistory, loadState } from './room.mjs';
import { roomCommand, sendToRoom } from './engine.mjs';
import { openTree } from './merge.mjs';
import { ours } from './marks.mjs';
import { uncommitted, unfinished } from './worktree.mjs';
import { tt } from './i18n.mjs';

const DIR = () => join(ROOT, 'merges'), fileOf = id => join(DIR(), `${id}.json`), DAY = 86_400_000, MAX = 3, SHOW = 10;
const read = id => { try { return JSON.parse(readFileSync(fileOf(id), 'utf8')); } catch { return null; } };
export const pendingMerge = dir => read(basename(dir));
export const dropMerge = dir => rmSync(fileOf(basename(dir)), { force: true });
function keep(dir, m) { mkdirSync(DIR(), { recursive: true }); const f = fileOf(basename(dir)); writeFileSync(f + '.tmp', JSON.stringify({ at: Date.now(), ...m }), { mode: 0o600 }); renameSync(f + '.tmp', f); }
const some = l => l.slice(0, SHOW).join(', ') + (l.length > SHOW ? ` ${tt('pull.more', { n: l.length - SHOW })}` : '');

// 머지하지 말라는 말. 넓게 본다. 잘못 알아들어도 버튼을 다시 누르면 되지만, 놓치면 묻지 않고 머지한다
const DONT = /(?:머지|병합|합치)[^.!?\n]{0,8}?(?:하지|지\s*마|말|마(?=$|[\s.!~라세])|안\s|취소|보류)|\b(?:don['’]?t|do not|not|stop|cancel|no)\b[^.!?\n]{0,20}\bmerg|マージ[^。！？\n]{0,6}(?:しない|するな|せず|やめ|待)|(?:不要|别|先不|取消)[^。！？\n]{0,6}合并/i;
// 부탁하는 말의 첫 줄. by = 'hq'(브리핑) | 'manager'(감독). 사용자가 누르지 않았는데 눌렀다고 하지 않는다
const WHO = { hq: 'hq.title', manager: 'mgr.title' }, headOf = (k, by, x) => WHO[by] ? tt(`${k}.askBy`, { ...x, who: tt(WHO[by]) }) : tt(`${k}.ask`, x);
// 전에 부탁한 횟수. 예전 것은 한 수로 적혀 있다
const askedOf = m => m?.asked ?? (m?.tries ? { [m.commit ? 'commit' : 'conflict']: m.tries } : {});
// 채팅에 해결해 달라고 올린다. c = roomCommand가 준 conflict { into, tip, files, title, skip }
export function askResolve(dir, c, { send = sendToRoom, asked = {}, by } = {}) {
  keep(dir, { tip: c.tip, title: c.title, skip: c.skip, by, asked: { ...asked, conflict: (asked.conflict ?? 0) + 1 } });
  send(dir, [headOf('conflict', by, { into: c.into, into2: c.into }), c.files.length && tt('conflict.files', { files: some(c.files) }), tt('conflict.how'), c.skip?.length && tt('conflict.skip', { files: some(c.skip) })].filter(Boolean).join('\n'));
  return tt('conflict.asked', { into: c.into });
}
// 커밋해 달라고 올린다. u = roomCommand가 준 uncommitted { files, title, skip }. 커밋 방법은 말하지 않는다. 사용자와 프로젝트가 정한 것이다
export function askCommits(dir, u, { send = sendToRoom, asked = {}, by } = {}) {
  keep(dir, { commit: true, title: u.title, skip: u.skip, by, asked: { ...asked, commit: (asked.commit ?? 0) + 1 } });
  send(dir, [headOf('uncommitted', by, { n: u.files.length }), tt('uncommitted.files', { files: some(u.files) }), tt('uncommitted.how'), u.skip?.length && tt('conflict.skip', { files: some(u.skip) })].filter(Boolean).join('\n'));
  return tt('uncommitted.asked', { n: u.files.length });
}
// 버튼을 띄우기 전에 커밋하라고 돌려보낼 말. 다 커밋했거나, 사용자가 누른 머지를 이미 이어서 하고 있으면 null
export function commitFirst(dir, wt) {
  const files = pendingMerge(dir) ? [] : unfinished(wt); if (!files.length) return null;
  return [tt('uncommitted.first', { n: files.length }), tt('uncommitted.files', { files: some(files) }), tt('uncommitted.firstHow')].join('\n');
}
// 머지하고 기록에 남긴다 → { ok, text } 머지했다, { ok, asked, text } 충돌해서 AI에게 맡겼다, { busy } 아직 일하는 중, { error }
export async function mergeOrAsk(dir, opts = {}, { run = roomCommand, send, asked = {}, by } = {}) {
  const r = await run(dir, { ...opts, name: '머지', args: '' });
  if (r.closed || r.done) {
    dropMerge(dir); const text = r.text.split('\n')[0].replace(/^(✅|↩️)\s*/u, '');
    addAside(dir, { kind: 'system', event: 'merge', text, git: r.git }); return { ok: true, text };
  }
  if (r.conflict && (asked.conflict ?? 0) < MAX) return { ok: true, asked: true, text: askResolve(dir, r.conflict, { send, asked, by }) };
  if (r.uncommitted && (asked.commit ?? 0) < MAX) return { ok: true, asked: true, text: askCommits(dir, r.uncommitted, { send, asked, by }) };
  return { error: r.conflict && asked.conflict ? tt('conflict.again', { into: r.conflict.into }) : r.text, busy: !!r.busy };
}

const looked = new Map(); // 이미 본 답. 묻고 멈춘 채팅마다 3초에 한 번씩 git을 부르지 않게
export async function settleMerges(deps = {}) {
  let ids = []; try { ids = readdirSync(DIR()).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch { return; }
  for (const id of ids) {
    const dir = join(ROOT, id), m = read(id), wt = m && isRoom(dir) ? openTree(loadState(dir)) : null;
    const stop = why => { dropMerge(dir); looked.delete(id); addAside(dir, { kind: 'system', event: 'merge-failed', text: tt('relay.mergeFailed', { msg: why }), git: { why } }); };
    if (!wt) { rmSync(fileOf(id), { force: true }); looked.delete(id); continue; }
    if (isBusy(dir) || hasInbox(dir)) continue;
    const after = loadHistory(dir).filter(e => e.ts >= m.at), last = after.findLast(e => e.kind === 'ai');
    if (after.some(e => ['merge', 'discard', 'cleared'].includes(e.event))) { dropMerge(dir); continue; }
    if (after.some(e => e.kind === 'user' && !ours(e.text) && DONT.test(e.text))) { dropMerge(dir); continue; }
    if (Date.now() - m.at > DAY) { stop(tt('merge.waitOver')); continue; }
    if (!last || looked.get(id) === last.ts) continue;
    const inside = m.commit ? !uncommitted(wt, m.skip).length : spawnSync('git', ['-C', wt.path, 'merge-base', '--is-ancestor', m.tip, 'HEAD']).status === 0;
    if (!last.merge && !inside) { looked.set(id, last.ts); continue; } // 묻고 멈췄다
    if (!last.merge && after.some(e => e.kind === 'user' && !ours(e.text))) { stop(tt('merge.notAsked')); continue; } // 해결한 뒤 사용자가 다른 말을 했고 AI도 합치자고 하지 않았다. 잊은 것일 수 있어 알린다
    const r = await mergeOrAsk(dir, { title: last.merge?.title || m.title || undefined, skip: m.skip }, { ...deps, by: m.by, asked: askedOf(m) });
    if (r.busy || r.ok) continue;
    stop(r.error);
  }
}
