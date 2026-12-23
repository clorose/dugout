// 폴더가 지금 어느 브랜치인지. git을 부르지 않고 .git의 HEAD만 읽는다 (목록을 그릴 때마다 여러 대화에 대해 본다)
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

// 저장소의 기본 브랜치는 원격이 정한 것(origin/HEAD). 없으면 null이고, 그때는 main이나 master로 본다. top = 원래 저장소의 .git 폴더
export function remoteBase(top) { try { return readFileSync(join(top, 'refs/remotes/origin/HEAD'), 'utf8').trim().match(/^ref: refs\/remotes\/origin\/(.+)$/)?.[1] ?? null; } catch { return null; } }
const seen = new Map(), TTL = 3000; // 폴더 → { at, x }
function read(cwd) {
  for (let d = cwd; ; d = dirname(d)) {
    const g = join(d, '.git'); let st = null; try { st = statSync(g); } catch {}
    if (st) {
      let link = st.isFile() ? readFileSync(g, 'utf8').match(/^gitdir: (.+)$/m)?.[1].trim() : g; if (!link) return null; // 워크트리는 .git이 파일이다
      if (!isAbsolute(link)) link = join(d, link);
      const name = readFileSync(join(link, 'HEAD'), 'utf8').trim().match(/^ref: refs\/heads\/(.+)$/)?.[1] ?? null; // 브랜치 없이 커밋을 꺼내 놓았으면 null
      let top = link; try { const c = readFileSync(join(link, 'commondir'), 'utf8').trim(); top = isAbsolute(c) ? c : join(link, c); } catch {} // 워크트리의 원래 저장소
      const base = remoteBase(top);
      const src = st.isFile() ? link.match(/^(.+)\/\.git\/worktrees\/[^/]+$/)?.[1] : null;
      return { name, main: !!name && (base ? name === base : ['main', 'master'].includes(name)), home: src ? join(src, relative(d, cwd)) : null };
    }
    if (dirname(d) === d) return null;
  }
}
// → { branch, branchMain: 그 저장소의 기본 브랜치인가 } (목록 줄에 그대로 펼쳐 넣는다)
export function branchOf(cwd) { const x = look(cwd); return { branch: x?.name ?? null, branchMain: !!x?.main }; }
// 워크트리 안의 폴더면 원래 저장소의 같은 폴더, 아니면 null. 어느 프로젝트의 대화인지는 이것으로 정한다
export const homeOf = cwd => look(cwd)?.home ?? null;
function look(cwd) {
  if (!cwd || !isAbsolute(cwd)) return null;
  const had = seen.get(cwd); if (had && Date.now() - had.at < TTL) return had.x;
  let x = null; try { x = read(cwd); } catch {}
  seen.delete(cwd); seen.set(cwd, { at: Date.now(), x }); if (seen.size > 500) seen.delete(seen.keys().next().value);
  return x;
}
