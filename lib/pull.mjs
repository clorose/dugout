// 뒤처진 채팅에 기본 브랜치의 새 커밋 받기. 사용자가 누를 때만 받고 AI는 부르지 않는다 (화면은 ui/app/pull.js)
//   받을 것이 있어도 저절로 받지 않는다. 설정(tags.mjs의 TIMES.pull)이 켬이거나, 개별 설정이면서 그 채팅에 켜 두었을 때만 debate.mjs의 freshen이 사용자가 메시지를 보낸 순간에 받는다
//   채팅에 켠 표시는 방 폴더의 파일(auto-pull)이다. state.json에 두면 답하는 중인 프로세스가 들고 있던 옛 state로 덮어쓴다
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendHistory, isBusy, loadHistory, loadState, lockHolder, releaseIdle, saveState } from './room.mjs';
import { openTree } from './merge.mjs';
import { baseBranch } from './branch.mjs';
import { timesOf } from './tags.mjs';
import { newOnRemote, pullBase } from './worktree.mjs';
import { tt } from './i18n.mjs';

const FLAG = dir => join(dir, 'auto-pull');
const picked = dir => existsSync(FLAG(dir));
export const autoPull = dir => { const v = timesOf().pull; return v === 1 || v === 2 && picked(dir); };
export function setAutoPull(dir, on) { if (on) writeFileSync(FLAG(dir), ''); else rmSync(FLAG(dir), { force: true }); }
const treeOf = st => st?.mode === 'solo' && !st.coach ? openTree(st) : null;

// 누르기 전에 보여 줄 것. 폴더는 건드리지 않는다 → { into, branch, n, commits: [[해시, 제목]], files: 겹치는 파일, stuck, blocked: 지금 받을 수 없는 상태, remote: 원격에만 있는 커밋 수, auto: 이 채팅에 켰는지, each: 설정이 개별 설정인지 }
export function pullView(dir, st = loadState(dir)) {
  const wt = treeOf(st); if (!wt) throw new Error(tt('merge.none'));
  const r = pullBase(wt, { dry: true }), into = r?.into ?? baseBranch(wt.repo).base;
  return { into, branch: wt.branch, n: r?.n ?? 0, commits: r?.commits ?? [], files: r?.files ?? [], stuck: !!r && !r.ready, blocked: r === null && baseBranch(wt.repo).base !== null && newOnRemote(wt, into).local > 0, remote: r ? 0 : newOnRemote(wt, into).remote, auto: picked(dir), each: timesOf().pull === 2 };
}
// 받는다 → { n, text }. 일하는 중이거나 뒤에서 명령이 돌면 쓰는 코드가 도중에 바뀌므로 받지 않는다
export async function pullRoom(dir) {
  if (!treeOf(loadState(dir))) throw new Error(tt('merge.none'));
  const stop = () => isBusy(dir) ? tt('pull.busy') : lockHolder(dir) && loadState(dir).tasks?.length ? tt('pull.tasks') : ''; let no = stop(); if (no) throw new Error(no);
  if (!await releaseIdle(dir) || isBusy(dir)) throw new Error(tt('pull.busy'));
  const st = loadState(dir), r = pullBase(treeOf(st)); if (!r) throw new Error(tt('pull.none')); // 여기부터 저장까지는 기다리는 곳이 없어 그사이 새 말이 끼어들지 않는다
  if (!r.next) throw new Error(stuckText(r));
  st.worktree = r.next; delete st.pullTold; saveState(dir, st);
  const text = pulledText(r); appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'pulled', text }); return { n: r.n, text };
}
export const pulledText = r => tt('pull.done', { into: r.into, n: r.n, from: r.from.slice(0, 7), to: r.to.slice(0, 7) });
export function stuckText(r) {
  const more = r.files.length - 5, files = r.files.slice(0, 5).join(', ') + (more > 0 ? ` ${tt('pull.more', { n: more })}` : '');
  return files ? tt('pull.overlap', { into: r.into, n: r.n, files }) : tt('pull.failed', { into: r.into, n: r.n, msg: r.why ?? '' });
}
