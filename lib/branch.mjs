// 폴더가 지금 어느 브랜치인지. git을 부르지 않고 .git의 HEAD만 읽는다 (목록을 그릴 때마다 여러 대화에 대해 본다)
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

const seen = new Map(), TTL = 3000; // 폴더 → { at, name }
function read(cwd) {
  for (let d = cwd; ; d = dirname(d)) {
    const g = join(d, '.git'); let st = null; try { st = statSync(g); } catch {}
    if (st) {
      const link = st.isFile() ? readFileSync(g, 'utf8').match(/^gitdir: (.+)$/m)?.[1].trim() : g; if (!link) return null; // 워크트리는 .git이 파일이다
      const head = readFileSync(join(isAbsolute(link) ? link : join(d, link), 'HEAD'), 'utf8').trim();
      return head.match(/^ref: refs\/heads\/(.+)$/)?.[1] ?? null; // 브랜치 없이 커밋을 꺼내 놓았으면 null
    }
    if (dirname(d) === d) return null;
  }
}
export function branchOf(cwd) {
  if (!cwd || !isAbsolute(cwd)) return null;
  const had = seen.get(cwd); if (had && Date.now() - had.at < TTL) return had.name;
  let name = null; try { name = read(cwd); } catch {}
  seen.delete(cwd); seen.set(cwd, { at: Date.now(), name }); if (seen.size > 500) seen.delete(seen.keys().next().value);
  return name;
}
