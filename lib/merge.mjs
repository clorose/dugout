// 1:1 작업을 합치자고 묻는 것과 커밋 제목.
//   파일이 바뀔 때마다 합치자고 하지 않는다. AI가 한 단위의 일을 끝냈다고 보면 답의 마지막 줄에 `[[merge: 커밋 제목]]`을 적고,
//   lycao는 그 줄을 떼어(lib/marks.mjs) 기록의 merge에 둔다 → 웹이 답 아래에 "합칠까요?"를 띄운다. 사용자가 먼저 합칠 때는 채널 ⋯ 메뉴나 !머지를 쓴다
//   커밋 제목: AI가 적은 것 → 없으면 그 대화의 AI에게 바뀐 내용을 보여 주고 받는다 → 못 받으면 파일 이름. 형식은 사용자가 설정에서 정한 것(lib/commit-format.mjs)이 먼저다. 대화 제목은 쓰지 않는다 (사용자가 한 말이지 고친 내용이 아니다)
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cliOf, loadHistory } from './room.mjs';
import { askModel, parseModel } from './models.mjs';
import { splitEffort } from './effort.mjs';
import { changes, commitItems, commitTitles, commitsOf, diffOf, fileDiff, intoOf, keptFiles, pending } from './worktree.mjs';
import { prompt } from './prompts.mjs';
import { oneLine } from './marks.mjs';
import { commitFormat } from './commit-format.mjs';
import { tt } from './i18n.mjs';

export const openTree = st => st?.worktree && !st.worktree.done && existsSync(st.worktree.path) ? st.worktree : null;
export const hasWork = wt => changes(wt).length > 0 || commitsOf(wt) > 0;

// 마지막으로 합치거나 되돌린 뒤에 AI가 적은 제목
export function askedTitle(history) {
  const cut = history.findLastIndex(e => ['merge', 'discard', 'cleared'].includes(e.event));
  return history.findLast((e, i) => i > cut && e.merge)?.merge.title ?? null;
}
const fromFiles = files => files.length ? oneLine(tt(files.length > 1 ? 'merge.titleMany' : 'merge.titleOne', { file: basename(files[0]).slice(0, 60), n: files.length - 1 })) : '';
const gitOut = (cwd, ...args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
function templateOf(repo) {
  const p = gitOut(repo, 'config', '--get', 'commit.template'); if (!p) return '';
  const f = p.startsWith('~/') ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : join(repo, p);
  try { return readFileSync(f, 'utf8').slice(0, 4000); } catch { return ''; }
}
// 일한 AI에게 제목을 받는다. 코드를 다른 회사의 AI에게 넘기지 않게, 기능별 모델이 아니라 그 대화의 AI를 쓴다
export async function writeTitle(st, wt, { ai = askModel } = {}) {
  const me = st.members[0], files = pending(wt).filter(x => !x.kept).map(x => x.file), plain = fromFiles(files.length ? files : changes(wt).map(x => x.file));
  const id = `${cliOf(me)}:${(me.model && splitEffort(me.model).model) || ''}`;
  if (!parseModel(id)) return plain;
  try {
    const { text } = await ai(id, prompt('commit-title', { template: commitFormat() || templateOf(wt.repo), recent: gitOut(wt.repo, 'log', '-10', '--format=%s'), files: files.slice(0, 50).join('\n'), diff: diffOf(wt, 12_000) }), { timeoutMs: 60_000 });
    return oneLine(JSON.parse(String(text).match(/\{[\s\S]*\}/)[0]).title) || plain;
  } catch { return plain; }
}
// 합칠 때 쓸 제목. 커밋할 것이 없으면(AI가 이미 커밋했으면) 짓지 않는다
export async function titleOf(dir, st, wt, opts) {
  if (!pending(wt).some(x => !x.kept)) return '';
  return askedTitle(loadHistory(dir)) ?? await writeTitle(st, wt, opts);
}
// 머지 화면에 보여 줄 것
export function mergeView(dir, st) {
  const wt = openTree(st); if (!wt) throw new Error(tt('merge.none'));
  return { into: intoOf(wt), branch: wt.branch, repo: wt.repo, files: pending(wt), commits: commitTitles(wt), commitItems: commitItems(wt), title: askedTitle(loadHistory(dir)), ...(st.members[0]?.cloud && { one: true }) }; // 클라우드의 AI는 여기서 커밋하지 못한다. 하나로 묶는다
}
export function mergeFileDiff(st, file) {
  const wt = openTree(st); if (!wt) throw new Error(tt('merge.none'));
  return fileDiff(wt, file);
}
export { keptFiles };
