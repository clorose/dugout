// 폴더가 지금 어느 브랜치인지. git을 부르지 않고 .git의 HEAD만 읽는다 (목록을 그릴 때마다 여러 대화에 대해 본다)
import { execFile } from 'node:child_process';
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
      return { name, home: src ? join(src, relative(d, cwd)) : null, top: d, git: src ? join(src, '.git') : link, own: link };
    }
    if (dirname(d) === d) return null;
  }
}
// → { branch, main } (목록 줄에 그대로 펼쳐 넣는다). main = 지금 기본 브랜치(main)를 보고 있는지. 원래 폴더인지 따로 만든 워크트리인지는 상관없다
//   gone = 폴더가 없어졌다. 이 기기의 폴더에만 묻는다
export function branchOf(cwd) { const x = look(cwd); return { branch: x?.name ?? null, main: !!x?.name && x.name === baseBranch(cwd).base, ...(!x && cwd && isAbsolute(cwd) && !existsSync(cwd) && { gone: true }) }; }
// 워크트리 안의 폴더면 원래 저장소의 같은 폴더, 아니면 null. 어느 프로젝트의 대화인지는 이것으로 정한다
export const homeOf = cwd => look(cwd)?.home ?? null;
// 폴더가 든 저장소의 맨 위 폴더. tree = 따로 만든 워크트리인지. 저장소가 아니면 null
export const topOf = cwd => { const x = look(cwd); return x && { top: x.top, tree: !!x.home }; };
const packs = new Map(); // .git 폴더 → { at, s }
function packed(git) {
  const f = join(git, 'packed-refs'); let at = 0; try { at = statSync(f).mtimeMs; } catch { return ''; }
  const had = packs.get(git); if (had?.at === at) return had.s;
  const s = readFileSync(f, 'utf8'); packs.set(git, { at, s }); return s;
}
// 브랜치가 가리키는 커밋. 없으면 null
function tipOf(git, ref) {
  try { const s = readFileSync(join(git, ref), 'utf8').trim(); if (/^[0-9a-f]{40,}$/.test(s)) return s; } catch {}
  const s = packed(git), i = s.indexOf(` ${ref}\n`); return i < 0 ? null : s.slice(s.lastIndexOf('\n', i) + 1, i);
}
// 폴더가 지금 보고 있는 커밋. git을 부르지 않고 파일만 읽는다. 모르면 null
export function headAt(cwd) { try { const x = read(cwd); return !x ? null : x.name ? tipOf(x.git, `refs/heads/${x.name}`) : readFileSync(join(x.own, 'HEAD'), 'utf8').trim().match(/^[0-9a-f]{40,}$/)?.[0] ?? null; } catch { return null; } }
// 기본 브랜치와 벌어진 커밋 수 → { behind: 기본 브랜치에만 있는 것, ahead: 이 폴더에만 있는 것(아직 안 합친 것), base }. 아직 안 셌거나 기본 브랜치를 보고 있거나 저장소가 아니면 null
//   목록을 그릴 때마다 부르므로 커밋이 바뀌었을 때만 git으로 세고, 세는 동안은 null이다. 이미 알려진 origin의 것도 함께 센다 (받아 오지는 않는다)
const counts = new Map(), before = new Map(); let counting = Promise.resolve(); // before = 폴더 → 앞서 센 것. 다시 세는 동안 숫자가 깜빡이지 않게
export function gapOf(cwd) {
  const x = look(cwd), { branch, base } = baseBranch(cwd); if (!x || !base || branch === base) return null;
  if (x.key === undefined) {
    let at = null; try { at = branch ? tipOf(x.git, `refs/heads/${branch}`) : readFileSync(join(x.own, 'HEAD'), 'utf8').trim(); } catch {}
    const to = [`refs/heads/${base}`, `refs/remotes/origin/${base}`].map(r => tipOf(x.git, r)).filter(Boolean);
    x.key = at && to.length ? [x.git, at, ...to].join(' ') : null; x.args = [[...to, '--not', at], [at, '--not', ...to]];
  }
  if (!x.key) return null;
  if (!counts.has(x.key)) {
    if (counts.size > 1000) counts.clear();
    counts.set(x.key, null); const { key, args, top } = x;
    const count = a => new Promise(done => execFile('git', ['--no-optional-locks', '-C', top, 'rev-list', '--count', ...a], { encoding: 'utf8', timeout: 10_000 }, (e, out) => done(e ? null : Number(out))));
    counting = counting.then(async () => { const [behind, ahead] = await Promise.all(args.map(count)); if (behind != null && ahead != null) counts.set(key, { behind, ahead }); });
  }
  const n = counts.get(x.key) ?? before.get(cwd); if (n == null) return null;
  if (before.size > 1000) before.clear(); before.set(cwd, n); return { ...n, base };
}
// 폴더가 지금 보고 있는 커밋에 hash가 들었는지. 아직 안 알아봤으면 null이다. 커밋이 바뀌었을 때만 git에 묻는다
const holds = new Map();
export function hasCommit(cwd, hash) {
  const at = /^[0-9a-f]{40,}$/.test(hash) && headAt(cwd); if (!at) return null; const key = `${at} ${hash}`;
  if (!holds.has(key)) { if (holds.size > 1000) holds.clear(); holds.set(key, null); counting = counting.then(() => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, 'merge-base', '--is-ancestor', hash, at], { timeout: 10_000 }, e => { if (!e || e.code === 1) holds.set(key, !e); else holds.delete(key); done(); }))); }
  return holds.get(key);
}
export const counted = () => counting; // 세던 것이 끝날 때까지 (시험용)
// 폴더의 브랜치와 저장소의 기본 브랜치 → { branch, base }. 원격이 정해 두지 않았으면 있는 것 중 main, master. 어느 것도 아니면 base는 null
export function baseBranch(cwd) {
  const x = look(cwd); if (!x) return { branch: null, base: null };
  if (x.base === undefined) x.base = remoteBase(x.git) ?? ['main', 'master'].find(n => tipOf(x.git, `refs/heads/${n}`)) ?? null;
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
