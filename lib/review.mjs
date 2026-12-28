// 채팅의 작업을 새 토론에서 리뷰한다. 채팅은 건드리지 않고, 변경 내용(diff)과 최근 대화를 새 토론의 첫 알림에 넣는다
//   토론은 채팅의 작업 폴더를 읽는다. 머지해서 그 폴더가 없어지면 원래 폴더(state.review.home)로 옮겨 이어 간다 (debate.mjs의 reopenFolder)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, isRoom, loadState, loadHistory, appendHistory } from './room.mjs';
import { projectOf } from './dashboard.mjs';
import { loadTitles } from './titles.mjs';
import { changes, diffOf } from './worktree.mjs';
import { recentTalk } from './recent.mjs';
import { tt } from './i18n.mjs';

const TALKS = 10;
export function reviewTarget(id) {
  const dir = join(ROOT, String(id)), st = /^[^/\\]+$/.test(String(id)) && isRoom(dir) ? loadState(dir) : null;
  if (!st || st.mode !== 'solo' || st.coach || !existsSync(st.cwd)) throw new Error(tt('err.reviewTarget'));
  return { id, st, cwd: st.cwd, home: projectOf(dir, st), title: loadTitles()[id]?.title ?? st.title ?? '' };
}
// 새 토론의 첫 알림. diff와 recent는 AI에게만 그대로 간다 (lib/room.mjs의 fmtEntry)
export function openReview(dir, state, { id, st, home, title }) {
  const wt = st.worktree && !st.worktree.done ? st.worktree : null, n = wt ? changes(wt).length : 0;
  state.review = { room: id, title, home };
  appendHistory(dir, [], { kind: 'system', event: 'review', text: tt(n ? 'sys.review' : 'sys.reviewTalk', { title, n }), diff: n && diffOf(wt) || undefined, recent: recentTalk(loadHistory(join(ROOT, id)), TALKS) || undefined });
}
