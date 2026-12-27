// 프로젝트의 원래 폴더: 코치가 있는 곳이고 늘 기본 브랜치(main)를 둔다. 일은 따로 만든 작업 폴더에서 한다 (lib/worktree.mjs)
//   원래 폴더가 다른 브랜치면 합친 것이 main이 아니라 그 브랜치로 들어가고, 거기서 켠 서버에도 결과가 안 보인다
//   homeNow: 지금 상태 (화면의 코치 줄). 읽기만 한다
//   moveHome: 하던 작업(브랜치, 스테이지, 커밋 안 한 변경, 새 파일)을 새 작업 폴더로 그대로 옮기고 원래 폴더를 기본 브랜치로 돌린다. 사용자가 누를 때만 한다
//     새 폴더에 먼저 다 옮겨 놓고 내용이 같은지 확인한 다음에 원래 폴더를 치운다. 그 뒤에 막히면 원래대로 되돌린다. stash는 저장소 전체가 같이 쓰므로 쓰지 않는다
//     git이 무시하는 파일(.env, node_modules)과 저장소 안에 든 다른 저장소는 원래 폴더에 그대로 둔다
//   pullHome: 다른 폴더에서 main을 푸시해 이미 알려진 origin/main이 앞서 있으면 거기까지 따라간다 (받아 오기(fetch)는 하지 않는다)
import { execFile, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { ROOT } from './room.mjs';
import { baseBranch, forget, topOf } from './branch.mjs';
import { animalName } from './animal-name.mjs';
import { tt } from './i18n.mjs';

const run = (cwd, args, { env, input } = {}) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, input, ...(env && { env: { ...process.env, ...env } }) });
  return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '').trim() || (r.error?.message ?? '') };
};
const git = (cwd, ...args) => run(cwd, args);
const need = (r, cmd) => { if (!r.ok) throw new Error(tt('err.gitFailed', { cmd, msg: r.err.split('\n')[0] })); return r.out.trim(); };
const must = (cwd, ...args) => need(git(cwd, ...args), args.find(a => !a.startsWith('-')));
const ask = (cwd, ...args) => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, ...args], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 26 }, (e, out) => done(e ? null : out)));
const real = p => { try { return realpathSync(p); } catch { return p; } };
const nul = s => s.split('\0').filter(Boolean);

// 그 폴더가 든 저장소의 원래 폴더. 워크트리거나 저장소가 아니면 null
export const homeTop = cwd => { const t = topOf(cwd); return t && !t.tree ? real(t.top) : null; };
// → { branch(없으면 null), base, files: 커밋 안 한 파일 수, behind: 이미 알려진 origin의 기본 브랜치보다 뒤처진 커밋 수 }. 저장소가 아니면 null
export async function homeNow(cwd) {
  const top = homeTop(cwd); if (!top) return null;
  const { branch, base } = baseBranch(cwd), on = !!base && branch === base;
  const [st, n] = await Promise.all([ask(top, 'status', '--porcelain', '-z', '-uall'), on ? ask(top, 'rev-list', '--count', `refs/heads/${base}..refs/remotes/origin/${base}`) : null]);
  let files = 0; const l = nul(st ?? ''); for (let i = 0; i < l.length; i++) { if (!l[i].endsWith('/')) files++; if (/^(?:[RC]|.[RC])/.test(l[i])) i++; }
  return { branch, base, files, behind: Number(n) || 0 };
}

// 지금 옮기면 안 되는 까닭. 없으면 null
const DOING = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer', 'index.lock'];
// 머지·rebase가 안 끝났거나 충돌이 남았거나 다른 git이 쓰는 중인가
export const midway = top => { const dir = must(top, 'rev-parse', '--absolute-git-dir'); return DOING.some(f => existsSync(join(dir, f))) || !!git(top, 'ls-files', '-u').out; };
export function homeStop(cwd) {
  forget(); // 방금 바꾼 브랜치를 보게 (branch.mjs는 3초 동안 기억한다)
  const top = homeTop(cwd); if (!top || !git(top, 'rev-parse', '--verify', '-q', 'HEAD').ok) return tt('home.noGit');
  const { branch, base } = baseBranch(cwd); if (!base) return tt('home.noBase');
  if (midway(top)) return tt('home.midway');
  if (branch !== base) { const at = git(top, 'worktree', 'list', '--porcelain').out.split('\n\n').find(b => b.split('\n').includes(`branch refs/heads/${base}`))?.match(/^worktree (.+)$/m)?.[1]; if (at) return tt('home.elsewhere', { base, path: at }); }
  // 눈에 안 보이게 해 둔 파일(assume-unchanged, sparse checkout)과 하위 모듈 안의 변경은 옮긴 것이 같은지 확인할 수 없다
  if (/^(?:[a-z]|S) /m.test(git(top, 'ls-files', '-v').out)) return tt('home.hidden');
  if (nul(git(top, 'status', '--porcelain=v2', '-z').out).some(l => /^[12] \S\S S/.test(l))) return tt('home.submodule');
  const kept = covered(top, base); if (kept.length) return tt('home.covered', { base, files: kept.slice(0, 5).join(', ') });
  return null;
}

const fresh = top => nul(git(top, 'ls-files', '--others', '--exclude-standard', '-z').out).filter(f => !f.endsWith('/')); // '이름/' = 저장소 안에 든 다른 저장소
// git이 무시하는데 지금 커밋이나 기본 브랜치에는 들어 있는 파일(추적을 끊은 .env 등). 원래 폴더를 치우면 덮어쓰게 된다
function covered(top, base) {
  const gone = new Set(['HEAD', `refs/heads/${base}`].flatMap(r => nul(git(top, 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=D', '-z', r).out)));
  if (!gone.size) return [];
  const mine = new Set([...fresh(top), ...nul(git(top, 'ls-files', '-z').out)]), out = new Set();
  for (const f of gone) for (let p = f; p !== '.'; p = dirname(p)) {
    const st = lstatSync(join(top, p), { throwIfNoEntry: false }); if (!st) continue;
    if (!st.isDirectory()) { if (!mine.has(p)) out.add(p); } else if (p === f) for (const x of nul(run(top, ['--literal-pathspecs', 'ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', p]).out)) out.add(x); // 파일이던 자리가 폴더가 됐다
    break;
  }
  return [...out];
}
// 폴더에 지금 있는 파일 전부를 담은 트리. 쓰던 인덱스는 건드리지 않는다
function treeOf(top) {
  const dir = must(top, 'rev-parse', '--absolute-git-dir'), idx = join(dir, 'lycao-home'), env = { GIT_INDEX_FILE: idx }, list = fresh(top);
  copyFileSync(join(dir, 'index'), idx);
  try {
    need(run(top, ['add', '-u'], { env }), 'add');
    if (list.length) need(run(top, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: list.join('\0') + '\0' }), 'add');
    return need(run(top, ['write-tree'], { env }), 'write-tree');
  } finally { rmSync(idx, { force: true }); rmSync(`${idx}.lock`, { force: true }); }
}
// 파일은 files, 스테이지는 staged 그대로 만든다. later = 자리만 올려 둔 새 파일(git add -N). 트리에는 안 담긴다
function fill(top, files, staged, later) { must(top, 'read-tree', '--reset', '-u', files); must(top, 'read-tree', staged); if (later.length) must(top, '--literal-pathspecs', 'add', '-N', '--', ...later); git(top, 'update-index', '-q', '--refresh'); }
// 고친 파일은 내용을 글자 그대로 옮긴다. git으로만 옮기면 줄바꿈(CRLF)을 맞추는 저장소에서 내용이 바뀐다
function copyRaw(from, to, list) { for (const f of list) { const a = join(from, f), b = join(to, f); if ([a, b].every(p => lstatSync(p, { throwIfNoEntry: false })?.isFile())) copyFileSync(a, b); } }
const same = (top, files, staged) => treeOf(top) === files && must(top, 'write-tree') === staged;

// → { repo, path, branch, base, sub } 옮긴 작업 폴더. sub = 저장소 안에서 cwd의 자리
export function moveHome(cwd) {
  const why = homeStop(cwd); if (why) throw new Error(why);
  const top = homeTop(cwd), { branch, base } = baseBranch(cwd), head = must(top, 'rev-parse', 'HEAD');
  const staged = must(top, 'write-tree'), files = treeOf(top);
  const edited = nul(git(top, 'diff-tree', '-r', '--name-only', '--no-renames', '-z', head, files).out), later = nul(git(top, 'diff', '--name-only', '--no-renames', '--diff-filter=A', '-z').out);
  if (branch === base && files === staged && staged === must(top, 'rev-parse', 'HEAD^{tree}')) throw new Error(tt('home.nothing', { base }));
  const names = git(top, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes').out.trim().split('\n').flatMap(b => [b, basename(b)]);
  const keep = branch && branch !== base ? branch : null, name = keep ?? animalName(names); // 기본 브랜치이거나 브랜치 없이 커밋만 꺼낸 폴더면 새 브랜치로 옮긴다
  const at = join(ROOT, '.worktrees', `home-${new Date().toLocaleString('sv').replace(/\D/g, '')}-${name.replace(/[^\p{L}\p{N}._-]+/gu, '-')}`); let path = at; for (let i = 2; existsSync(path); i++) path = `${at}-${i}`;
  const drop = () => { git(top, 'worktree', 'remove', '--force', path); git(top, 'worktree', 'prune'); };
  mkdirSync(dirname(path), { recursive: true });
  try {
    must(top, 'worktree', 'add', '-q', '--detach', path, head);
    fill(path, files, staged, later); copyRaw(top, path, edited);
    if (!same(path, files, staged)) throw new Error(tt('home.differs'));
    if (must(top, 'rev-parse', 'HEAD') !== head || !same(top, files, staged)) throw new Error(tt('home.changing')); // 옮기는 사이에 누가 고쳤다
  } catch (e) { drop(); throw e; }
  try {
    for (const f of fresh(top)) { rmSync(join(top, f), { force: true }); for (let d = dirname(join(top, f)); d !== top; d = dirname(d)) try { rmdirSync(d); } catch { break; } }
    must(top, 'reset', '-q', '--hard', 'HEAD');
    if (branch !== base) { const r = git(top, 'switch', '-q', '--no-overwrite-ignore', base); if (git(top, 'branch', '--show-current').out.trim() !== base) need(r, 'switch'); } // 바꾼 뒤에 도는 훅이 실패해도 실패로 나온다. 브랜치로 확인한다
  } catch (e) {
    let back = false; try { fill(top, files, staged, later); copyRaw(path, top, edited); back = same(top, files, staged); } catch {}
    if (!back) throw new Error(tt('home.stuck', { msg: e.message, path })); // 옮긴 폴더에 전부 있으므로 지우지 않는다
    drop(); throw e;
  }
  let on = name; if (!git(path, 'switch', '-q', ...(keep ? [] : ['-c']), name).ok) { on = animalName(names); must(path, 'switch', '-q', '-c', on); }
  forget();
  return { repo: top, path, branch: on, base: git(top, 'merge-base', base, head).out.trim() || head, sub: relative(top, real(cwd)) };
}
// → { n } 따라간 커밋 수
export function pullHome(cwd) {
  const why = homeStop(cwd); if (why) throw new Error(why);
  const top = homeTop(cwd), { branch, base } = baseBranch(cwd); if (branch !== base) throw new Error(tt('home.noBase'));
  const n = Number(must(top, 'rev-list', '--count', `HEAD..refs/remotes/origin/${base}`));
  if (n) { const r = git(top, 'merge', '-q', '--ff-only', '--no-overwrite-ignore', `refs/remotes/origin/${base}`); if (!r.ok) throw new Error(/local changes|untracked working tree/.test(r.err) ? tt('err.mergeDirty') : git(top, 'merge-base', '--is-ancestor', 'HEAD', `refs/remotes/origin/${base}`).ok ? tt('err.mergeFailed', { msg: r.err.split('\n')[0] }) : tt('home.apart', { base })); forget(); }
  return { n };
}

// ---------- 원래 폴더에서 일하던 lycao 채팅 ----------
// 옮겨 간 폴더를 방에 적어 두면 다음에 말을 걸 때 그 채팅이 거기로 간다 (debate.mjs의 ownFolder). 켜져 있는 방의 state.json은 그 방의 프로세스가 쓰므로 파일을 따로 둔다
//   첫 채팅은 그 폴더를 그대로 쓰고(wt), 나머지는 거기서 갈라 자기 폴더를 만든다(at)
const NOTE = 'moved.json';
export const noteMoved = (dirs, cwd, { repo, path, branch, base, sub }) => dirs.forEach((dir, i) => writeFileSync(join(dir, NOTE), JSON.stringify(i ? { at: join(path, sub) } : { at: join(path, sub), wt: { repo, path, branch, base, sub, carried: {}, from: cwd } })));
export function takeMoved(dir) {
  const f = join(dir, NOTE); let m; try { m = JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
  rmSync(f, { force: true }); return m?.at && existsSync(m.at) ? m : null; // 그사이 합치고 지웠으면 main에서 새로 시작한다
}
