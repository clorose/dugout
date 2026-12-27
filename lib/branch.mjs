// 폴더가 지금 어느 브랜치인지. git을 부르지 않고 .git의 HEAD만 읽는다 (목록을 그릴 때마다 여러 대화에 대해 본다)
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

// 저장소의 기본 브랜치는 원격이 정한 것(origin/HEAD). 없으면 null. top = 원래 저장소의 .git 폴더
export function remoteBase(top) { try { return readFileSync(join(top, 'refs/remotes/origin/HEAD'), 'utf8').trim().match(/^ref: refs\/remotes\/origin\/(.+)$/)?.[1] ?? null; } catch { return null; } }
const seen = new Map(), TTL = 3000; // 폴더 → { at, x }
function read(cwd) {
  for (let d = cwd; ; d = dirname(d)) {
    const g = join(d, '.git'); let st = null; try { st = statSync(g); } catch {}
    if (st) {
      let link = st.isFile() ? readFileSync(g, 'utf8').match(/^gitdir: (.+)$/m)?.[1].trim() : g; if (!link) return null; // 워크트리는 .git이 파일이다
      if (!isAbsolute(link)) link = join(d, link);
      const name = readFileSync(join(link, 'HEAD'), 'utf8').trim().match(/^ref: refs\/heads\/(.+)$/)?.[1] ?? null; // 브랜치 없이 커밋을 꺼내 놓았으면 null
      const src = st.isFile() ? link.match(/^(.+)\/\.git\/worktrees\/[^/]+$/)?.[1] : null;
      return { name, home: src ? join(src, relative(d, cwd)) : null, top: d, git: link };
    }
    if (dirname(d) === d) return null;
  }
}
// → { branch, main } (목록 줄에 그대로 펼쳐 넣는다). main = 따로 만든 워크트리가 아니라 저장소의 원래 폴더인지. 브랜치 이름과는 상관없다 (원래 폴더에도 feat/…를 꺼내 놓는다)
//   gone = 폴더가 없어졌다. 이 기기의 폴더에만 묻는다
export function branchOf(cwd) { const x = look(cwd); return { branch: x?.name ?? null, main: !!x && !x.home, ...(!x && cwd && isAbsolute(cwd) && !existsSync(cwd) && { gone: true }) }; }
// 워크트리 안의 폴더면 원래 저장소의 같은 폴더, 아니면 null. 어느 프로젝트의 대화인지는 이것으로 정한다
export const homeOf = cwd => look(cwd)?.home ?? null;
// 폴더가 든 저장소의 맨 위 폴더. tree = 따로 만든 워크트리인지. 저장소가 아니면 null
export const topOf = cwd => { const x = look(cwd); return x && { top: x.top, tree: !!x.home }; };
// 원래 폴더의 브랜치와 저장소의 기본 브랜치 → { branch, base }. 원격이 정해 두지 않았으면 있는 것 중 main, master. 어느 것도 아니면 base는 null
const packed = git => { try { return readFileSync(join(git, 'packed-refs'), 'utf8'); } catch { return ''; } };
export function baseBranch(cwd) {
  const x = look(cwd); if (!x) return { branch: null, base: null };
  if (x.base === undefined) { let refs; x.base = remoteBase(x.git) ?? ['main', 'master'].find(n => existsSync(join(x.git, 'refs/heads', n)) || (refs ??= packed(x.git)).includes(` refs/heads/${n}\n`)) ?? null; }
  return { branch: x.name, base: x.base };
}
export const forget = () => seen.clear(); // 브랜치를 바꾼 뒤 바로 다시 읽게
function look(cwd) {
  if (!cwd || !isAbsolute(cwd)) return null;
  const had = seen.get(cwd); if (had && Date.now() - had.at < TTL) return had.x;
  let x = null; try { x = read(cwd); } catch {}
  seen.delete(cwd); seen.set(cwd, { at: Date.now(), x }); if (seen.size > 500) seen.delete(seen.keys().next().value);
  return x;
}
