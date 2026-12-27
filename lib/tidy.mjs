// 코치가 원래 폴더의 커밋 안 한 파일을 정리한다. 코치는 읽기만 하므로 무엇을 넣고 버릴지만 답 끝에 적고, 커밋하고 버리는 것은 lycao가 한다 (lib/home-files.mjs)
//   [[keep: 커밋 제목 | 파일이나 폴더 | …]], [[drop: 파일이나 폴더 | …]] (lib/marks.mjs) → runRelays가 적은 순서대로 부른다. 결과는 코치 방에 적고 AI는 부르지 않는다
//   사용자가 한 말에 답할 때만 한다. 맡겨 둔 일이 끝나 lycao가 깨운 답에서는 하지 않는다
import { appendHistory, loadHistory, loadState } from './room.mjs';
import { homeTalks } from './coach.mjs';
import { homeTop } from './home-folder.mjs';
import { dropFiles, homeFiles, keepFiles, pickFiles } from './home-files.mjs';
import { ours } from './marks.mjs';
import { tt } from './i18n.mjs';

const few = l => l.slice(0, 5).join(', ') + (l.length > 5 ? ` ${tt('common.andMore', { n: l.length - 5 })}` : '');
export const keptText = r => [r.n && tt('tidy.kept', { into: r.into, n: r.n, title: r.title, hash: r.hash }), r.secret?.length && tt('tidy.secret', { files: few(r.secret) })].filter(Boolean).join('\n') || tt('tidy.same');
// 그 폴더에서 일하는 채팅이 있으면 쓰는 중인 파일일 수 있어 건드리지 않는다
export async function freeHome(cwd) { const top = homeTop(cwd); if (!top) throw new Error(tt('home.noGit')); const t = (await homeTalks(top)).find(t => t.busy); if (t) throw new Error(tt('tidy.busy', { title: t.title })); }
// q.at = 코치가 그 줄을 적은 때. 그 뒤에 온 말은 보지 않는다
export async function runTidy(q, dir) {
  const st = loadState(dir), h = loadHistory(dir), put = (ok, text) => appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'tidied', ok, text });
  if (ours(h.findLast(e => e.kind === 'user' && !(e.ts > q.at))?.text)) return put(false, tt('tidy.notAsked'));
  try {
    await freeHome(st.cwd);
    const { picks, unknown } = pickFiles(homeFiles(st.cwd), String(q.text ?? '').split('\n')), miss = unknown.length ? tt('tidy.gone', { files: few(unknown) }) : '';
    const done = !picks.length ? '' : q.op === 'keep' ? keptText(await keepFiles(st.cwd, q.to, picks)) : tt('tidy.dropped', { n: dropFiles(st.cwd, picks).n, files: few(picks.map(x => x.file)) });
    put(!!done && !miss, [done, miss].filter(Boolean).join('\n'));
  } catch (e) { put(false, tt(q.op === 'keep' ? 'tidy.keepFailed' : 'tidy.dropFailed', { msg: e.message })); }
}
