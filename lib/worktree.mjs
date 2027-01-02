// 작업 모드의 워크트리: 작업마다 브랜치를 따로 만들어 원래 폴더를 건드리지 않고 고친다.
//   만들기: <ROOT>/worktrees/<프로젝트>/<브랜치> 에 새 브랜치로 연다. 브랜치 이름은 뽑은 두 단어다 (amber-otter, lib/animal-name.mjs). 원래 폴더에서 지금 보고 있는 커밋에서 시작하고,
//           어느 방의 것인지는 git이 워크트리마다 두는 폴더에 적어 둔다 (lycao-room). 예전 자리(<ROOT>/.worktrees/<방 ID>)의 것은 lib/move-trees.mjs가 옮긴다
//           커밋 안 된 변경(새 파일 포함)도 가져온다 (토론은 원래 폴더를 지금 그대로 읽으므로 작업도 같은 코드에서 시작해야 한다)
//   머지: 남은 변경을 커밋하고, 원래 폴더에서 지금 체크아웃된 브랜치에 합친 뒤 워크트리와 브랜치를 지운다.
//         가져온 변경이 원래 폴더에 그대로 남아 있으면 잠시 치워 두고 합친다 (합친 결과에 들어 있다)
//   버리기: 워크트리와 브랜치를 지운다
// state.worktree = { repo, path, branch, base, start, carried, sub, done? }
//   base = 시작 커밋, start = 가져온 변경까지 담은 시작 상태(트리). AI가 바꾼 것 = start 이후
//   from = 하던 대화를 옮겨 오면서 만든 것이면 하던 폴더 (lib/adopt.mjs). 대화가 계속되므로 머지하거나 버려도 워크트리를 남기고 이어서 쓴다.
//          repo는 하던 폴더가 다른 앱의 워크트리여도 원래 저장소다. 하던 폴더를 지워도 되고, 그 브랜치에 있던 커밋도 함께 합쳐진다
//   carried = 가져온 파일 → 그때 원래 폴더의 내용 해시 (지운 파일은 null), sub = 저장소 안에서 작업 폴더의 상대 경로
import { tmpdir } from 'node:os';
import { execFile, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, cpSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, dirname, basename, resolve } from 'node:path';
import { ROOT, isRoom } from './room.mjs';
import { baseBranch, headAt, remoteBase } from './branch.mjs';
import { animalName } from './animal-name.mjs';
import { tt } from './i18n.mjs';

const gitRaw = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout ?? ''; // 파일이 많은 저장소는 목록이 기본 한도(1MB)를 넘어 잘린다
const git = (cwd, ...args) => gitIn(cwd, args);
const gitIn = (cwd, args, env, input) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', ...(input != null && { input }), ...(env && { env: { ...process.env, ...env } }) });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error?.message ?? '') };
};
const must = (cwd, ...args) => { const r = git(cwd, ...args); if (!r.ok) throw new Error(tt('err.gitFailed', { cmd: args[0], msg: r.err.split('\n')[0] })); return r.out; };

// 작업 폴더가 git 저장소 안이면 그 최상위 폴더, 아니면 null (커밋이 하나도 없는 저장소도 null)
export function repoOf(cwd) {
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  if (!top.ok || !git(cwd, 'rev-parse', '--verify', '-q', 'HEAD').ok) return null;
  return top.out;
}

// 1:1 채널을 열면 워크트리를 만들 수 있는지 (새 채널 창의 안내) → 'ok' | 'empty'(커밋이 하나도 없다) | 'none'(git 저장소가 아니다)
export const treeState = cwd => repoOf(cwd) ? 'ok' : git(cwd, 'rev-parse', '--show-toplevel').ok ? 'empty' : 'none';

// 링크면 가리키는 곳의 글자, 아니면 링크가 아니라는 null
const linkOf = p => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(p) : null;
const hashOf = (repo, file) => {
  const p = join(repo, file), to = linkOf(p);
  return to != null ? `link:${to}` : existsSync(p) ? git(repo, 'hash-object', '--', file).out : null;
};
// 커밋 안 된 변경이 있는 파일 (새 파일 포함, 저장소 최상위 기준 경로)
// 저장소 안에 든 다른 저장소('이름/'로 나온다)는 뺀다. git이 그 안의 파일을 이 저장소 것으로 다루지 않는다
// (앞 공백이 상태 표시라서 출력을 다듬지 않고 읽는다. -z: 따옴표·이스케이프 없는 경로, 이름 바꾼 파일은 옛 경로가 다음 칸에 온다)
function dirtyFiles(repo) {
  const parts = (spawnSync('git', ['-C', repo, 'status', '--porcelain', '-z', '-uall'], { encoding: 'utf8' }).stdout ?? '').split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length < 4) continue;
    if (!parts[i].endsWith('/')) out.push(parts[i].slice(3));
    if (/^[RC]/.test(parts[i])) out.push(parts[++i]);
  }
  return out;
}

// 저장소의 원래 폴더 (워크트리에서 불러도). 파일이 없는 저장소(bare)면 부른 폴더
export const mainOf = here => { const [first] = git(here, 'worktree', 'list', '--porcelain').out.split('\n\n'), p = first?.match(/^worktree (.+)$/m)?.[1]; return p && !/^bare$/m.test(first) && existsSync(p) ? p : here; };
// 있는 브랜치 이름들. 원격 것도 넣고(origin/amber-otter), clorose/amber-otter처럼 앞말이 붙은 것은 뒷말로도 가린다
const branchNames = repo => git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes').out.split('\n').flatMap(b => [b, basename(b)]);
// 작업 폴더의 자리: <ROOT>/worktrees/<프로젝트>/<브랜치>. 이름이 같은 다른 저장소도 한 폴더에 모이므로 이미 있는 이름은 피한다
const plain = s => s.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|-+$/g, '') || 'work', shelf = repo => join(ROOT, 'worktrees', plain(basename(repo)));
export const treeNames = repo => { try { return readdirSync(shelf(repo)); } catch { return []; } };
export function treePlace(repo, name) {
  const had = treeNames(repo), n = plain(name); let one = n; for (let i = 2; had.includes(one); i++) one = `${n}-${i}`;
  mkdirSync(shelf(repo), { recursive: true }); return join(shelf(repo), one);
}
// 이 워크트리에서 일하는 방
const markFile = path => { const at = git(path, 'rev-parse', '--absolute-git-dir'); return at.ok ? join(at.out, 'lycao-room') : null; };
export function markTree(path, id) { const f = markFile(path); if (f) try { writeFileSync(f, id); } catch {} }
const roomOfTree = path => { try { return readFileSync(join(readFileSync(join(path, '.git'), 'utf8').match(/^gitdir: (.+)$/m)[1].trim(), 'lycao-room'), 'utf8'); } catch { return null; } };
// move: 하던 대화를 옮겨 온다. 하던 폴더의 커밋과 커밋 안 된 변경에서 시작하고, 합칠 곳은 저장소의 원래 폴더다
export function makeWorktree(cwd, id, { move = false, name = null } = {}) { // name = 쓰고 싶은 브랜치 이름 (이미 있으면 새로 뽑는다)
  const here = repoOf(cwd);
  if (!here) return null;
  const repo = move ? mainOf(here) : here;
  const had = [...branchNames(repo), ...treeNames(repo)], branch = name && !had.includes(name) ? name : animalName(had);
  const at = must(here, 'rev-parse', 'HEAD'), base = move ? git(repo, 'merge-base', 'HEAD', at).out || at : at;
  const path = treePlace(repo, branch);
  try { must(repo, 'worktree', 'add', '-q', '-b', branch, path, at); }
  catch (e) { git(repo, 'branch', '-D', branch); throw e; } // git은 폴더를 못 만들어도 브랜치는 만들어 둔다
  markTree(path, id);
  const wt = { repo, path, branch, base, sub: relative(realpathSync(here), realpathSync(cwd)), carried: {}, ...(move && { from: cwd }) };
  try {
    // 커밋 안 된 변경을 옮긴다: 고친 파일은 패치로, 새 파일은 복사로
    const patch = spawnSync('git', ['-C', here, 'diff', 'HEAD', '--binary'], { maxBuffer: 1 << 30 }).stdout;
    if (patch?.length) {
      const r = spawnSync('git', ['-C', path, 'apply', '--whitespace=nowarn'], { input: patch, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(tt('err.carryFailed', { msg: (r.stderr ?? '').split('\n')[0] }));
    }
    for (const f of gitRaw(here, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(f => f && !f.endsWith('/'))) { // '이름/' = 저장소 안에 든 다른 저장소
      const from = join(here, f), to = join(path, f), link = linkOf(from);
      mkdirSync(dirname(to), { recursive: true });
      // 링크는 적힌 글자 그대로 옮긴다. cpSync는 폴더 링크와 끊어진 링크에서 멈추고, 파일 링크는 원래 폴더의 파일을 가리키게 바꾼다
      if (link != null) symlinkSync(link, to); else cpSync(from, to);
    }
    for (const f of dirtyFiles(here)) wt.carried[f] = hashOf(here, f);
    // 시작 상태를 트리로 기억한다 (이후 diff는 이 상태와 비교). 스테이지에는 남기지 않는다. 남기면 AI가 자기 파일만 골라 커밋해도 사용자가 하던 변경이 같이 들어간다
    must(path, 'add', '-A');
    wt.start = must(path, 'write-tree');
    must(path, 'reset', '-q'); nameNew(path);
  } catch (e) { remove(wt); throw e; }
  return wt;
}
// 없어진 작업 폴더를 같은 자리에 다시 만든다. 브랜치가 남아 있으면 거기 커밋한 데서, 없으면 원래 폴더의 지금 커밋에서 새 브랜치로 시작한다
//   합치거나 버려서 끝낸 것(done)이면 남은 브랜치가 있어도 원래 폴더의 지금 커밋에서 시작한다
//   → { wt, kept: 커밋한 것이 남아 있었나 }. 원래 저장소도 없으면 null
export function reopenWorktree(wt, id) {
  if (!existsSync(wt.repo) || !repoOf(wt.repo)) return null;
  git(wt.repo, 'worktree', 'prune'); mkdirSync(dirname(wt.path), { recursive: true });
  const head = must(wt.repo, 'rev-parse', 'HEAD'), tip = wt.done ? '' : git(wt.repo, 'rev-parse', '--verify', '-q', `refs/heads/${wt.branch}`).out;
  let branch = wt.branch;
  if (!tip || !git(wt.repo, 'worktree', 'add', '-q', wt.path, branch).ok) { branch = animalName(branchNames(wt.repo)); must(wt.repo, 'worktree', 'add', '-q', '-b', branch, wt.path, tip || head); } // 그 브랜치를 다른 폴더에서 열어 두었으면 같은 커밋에서 새 브랜치로
  if (id) markTree(wt.path, id);
  const { start, done, ...rest } = wt, base = (tip && git(wt.repo, 'merge-base', head, tip).out) || head;
  mkdirSync(join(wt.path, wt.sub ?? ''), { recursive: true });
  return { wt: { ...rest, branch, base, carried: {} }, kept: !!tip };
}
// AI가 일할 폴더 (작업 폴더가 저장소의 하위 폴더면 워크트리에서도 같은 하위 폴더)
export const workDir = wt => join(wt.path, wt.sub ?? '');
// 격리할 때 열어 줄 폴더: 워크트리와, 커밋이 저장되는 원래 저장소의 .git
export const gitDirOf = wt => must(wt.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir');

// 기준 커밋 이후 바뀐 파일 (커밋한 것 + 아직 커밋 안 한 것 + 새 파일)
// 옮겨 온 대화는 오래 이어져서 AI가 직접 커밋하고 합치기도 한다 → 원래 폴더의 브랜치에 이미 들어간 데까지는 뺀다
// 다른 대화가 합친 것을 받아 온 경우(lib/relay.mjs)도 받아 온 데까지는 뺀다. 원래 폴더가 시작보다 앞선 커밋을 보고 있으면 시작한 데서 센다
const findBase = (wt, r) => { const b = r.out; return b && (wt.from || b === wt.base || git(wt.path, 'merge-base', '--is-ancestor', wt.base, b).ok) ? b : wt.base; };
// 목록을 그릴 때마다 채팅마다 부른다. 두 폴더가 보는 커밋이 그대로면 답도 그대로라서 git을 다시 켜지 않는다 (커밋을 못 읽으면 매번 묻는다)
const SAME = new Map();
function once(what, wt, ask, use) { // git이 실패한 답은 기억하지 않는다
  const a = headAt(wt.path), b = headAt(wt.repo); if (!a || !b) return use(ask());
  const k = [what, wt.path, wt.repo, wt.base, !!wt.from, a, b].join('\0'); if (SAME.has(k)) return SAME.get(k);
  const r = ask(), v = use(r); if (r.ok) { if (SAME.size > 2000) SAME.clear(); SAME.set(k, v); } return v;
}
const baseOf = wt => once('base', wt, () => git(wt.path, 'merge-base', 'HEAD', git(wt.repo, 'rev-parse', 'HEAD').out), r => findBase(wt, r));
const startOf = wt => { const b = baseOf(wt); return b === wt.base ? wt.start ?? b : b; };
// 새 파일의 이름만 인덱스에 올린다(git add -N). diff에는 나오지만 커밋에는 들어가지 않는다. 지운 파일은 -A와 함께 쓰면 스테이지되므로 새 파일만 적는다
function nameNew(path) {
  const top = git(path, 'rev-parse', '--show-toplevel').out || path, fresh = gitRaw(top, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(f => f && !f.endsWith('/')); // '이름/' = 안에 든 다른 저장소
  if (fresh.length) gitIn(top, ['--literal-pathspecs', 'add', '-N', '--pathspec-from-file=-', '--pathspec-file-nul'], null, fresh.join('\0'));
}
// 2027-01-01 전에 만든 작업 폴더는 가져온 변경이 스테이지에 올라가 있다. AI가 직접 커밋하기 전에 내려놓는다
export function unstageCarried(wt) {
  const files = Object.keys(wt?.carried ?? {}); if (!files.length || !existsSync(wt.path) || halfway(wt.path)) return;
  git(wt.path, '--literal-pathspecs', 'reset', '-q', '--', ...files); nameNew(wt.path);
}
export function changes(wt) {
  if (!existsSync(wt.path)) return [];
  const raw = gitRaw(wt.path, 'diff', '--name-status', '-z', startOf(wt)).split('\0');
  const tracked = [];
  for (let i = 0; i < raw.length - 1; ) {
    const st = raw[i++];
    if (!st) continue;
    const status = st[0];
    if (status === 'R' || status === 'C') { i++; const file = raw[i++]; if (file) tracked.push({ status, file }); }
    else { const file = raw[i++]; if (file) tracked.push({ status, file }); }
  }
  const fresh = gitRaw(wt.path, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean).map(file => ({ status: 'A', file }));
  // AI가 기본 브랜치를 받아 왔으면 시작 상태와 견줄 수 없어 가져온 변경까지 나온다. 사용자가 하던 그대로인 것은 뺀다
  const at = startOf(wt), moved = at !== wt.base && at !== wt.start && Object.keys(wt.carried ?? {}).length > 0, kept = moved ? new Set(pending(wt).filter(x => x.kept).map(x => x.file)) : null;
  if (kept?.size) for (const f of gitRaw(wt.path, 'diff', '--name-only', '--no-renames', '-z', at, 'HEAD').split('\0')) kept.delete(f);
  return [...tracked, ...fresh].filter(x => !kept?.has(x.file));
}
// 리뷰용 diff: AI가 바꾼 내용 전부 (새 파일 포함, 가져온 변경은 빼고). 너무 길면 자른다
export function diffOf(wt, max = 40_000) {
  if (!existsSync(wt.path)) return '';
  nameNew(wt.path); // 새 파일도 diff에 나오게
  const out = git(wt.path, 'diff', startOf(wt)).out;
  return out.length > max ? tt('wt.diffCut', { head: out.slice(0, max), n: out.length - max }) : out;
}
export const commitsOf = wt => once('commits', wt, () => git(wt.path, 'rev-list', '--count', `${baseOf(wt)}..HEAD`), r => Number(r.out) || 0);

function remove(wt) {
  git(wt.repo, 'worktree', 'remove', '--force', wt.path);
  git(wt.repo, 'worktree', 'prune');
  git(wt.repo, 'branch', '-D', wt.branch);
  const old = join(ROOT, '.worktrees'); try { for (const n of readdirSync(old)) if (linkOf(join(old, n)) === wt.path) rmSync(join(old, n)); } catch {} // 옮기면서 옛 자리에 남긴 링크
}

// 가져온 파일에서 아직 커밋하지 않은 줄이 모두 사용자가 고쳐 둔 줄인지
const editedLines = (path, ...range) => gitRaw(path, '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-color', '--no-renames', '-U0', ...range).split(/^@@.*$/m).slice(1).join('').split('\n').filter(l => /^[+-]/.test(l));
function onlyMine(wt, f) {
  if (!wt.start) return false;
  const left = editedLines(wt.path, 'HEAD', '--', f), mine = editedLines(wt.path, wt.base, wt.start, '--', f);
  return left.length > 0 && left.every(l => { const i = mine.indexOf(l); if (i >= 0) mine.splice(i, 1); return i >= 0; });
}
// 합칠 때 커밋할 파일 (아직 커밋하지 않은 것) → [{ status, file, was?, kept? }]. was = 바꾸기 전 이름
//   kept = 남은 것이 모두 사용자가 하던 것. 가져온 그대로이거나, AI가 같은 파일에서 제 줄만 골라 커밋했다. 사용자가 원래 폴더에서 그 파일을 더 고치거나 지웠어도 AI가 커밋할 것이 아니다
//     옮겨 온 대화(from)는 가져온 것도 합칠 것이라, 원래 폴더에 똑같이 있을 때만 뺀다
export function pending(wt) {
  if (!existsSync(wt.path)) return [];
  const parts = gitRaw(wt.path, 'status', '--porcelain', '-z', '-uall').split('\0'), out = [];
  const gone = parts.some(l => l.startsWith(' D ')) && new Set(gitRaw(wt.path, 'diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', 'HEAD').split('\0')); // 이름만 올렸다가 지운 새 파일도 ' D'로 나온다
  const same = f => f in (wt.carried ?? {}) && (hashOf(wt.path, f) === wt.carried[f] ? !wt.from || hashOf(wt.repo, f) === wt.carried[f] : !wt.from && onlyMine(wt, f));
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2), file = parts[i].slice(3); if (!file) continue;
    const was = /[RC]/.test(code) ? parts[++i] : null;
    if (file.endsWith('/') || code === 'AD' || code === ' D' && !gone.has(file)) continue; // 저장소 안에 든 다른 저장소, 만들었다가 지운 파일
    const status = code === '??' || code.includes('A') ? 'A' : code.includes('D') ? 'D' : was ? 'R' : 'M';
    out.push({ status, file, ...(was && { was }), ...(same(file) && (!was || same(was)) && { kept: true }) });
  }
  return out;
}
// 이 폴더에서 since 뒤에 직접 커밋한 것이 지금 브랜치에 남아 있는지. 다른 커밋을 받아 온 것은 치지 않는다
export const committedSince = (wt, since) => git(wt.path, 'log', '-g', '-n', '100', '--date=unix', '--format=%H %gd %gs', 'HEAD').out.split('\n').some(l => { const m = l.match(/^(\w+) \S*@\{(\d+)\} (?:commit|rebase|cherry-pick)\b/); return m && Number(m[2]) * 1000 >= since - 1000 && git(wt.path, 'merge-base', '--is-ancestor', m[1], 'HEAD').ok; });
// 머지하려는데 아직 커밋하지 않은 파일. skip = 머지 화면에서 뺀 것(없으면 가져온 그대로인 것을 뺀다). 충돌을 풀다 멈춘 채면 mergeWorktree가 먼저 막는다
export const unfinished = wt => pending(wt).filter(x => !x.kept).map(x => x.file); // 충돌을 풀고 커밋만 안 한 것도 센다
export const uncommitted = (wt, skip) => existsSync(wt.path) && halfway(wt.path) ? [] : pending(wt).filter(x => skip ? !skip.includes(x.file) : !x.kept).map(x => x.file);
export const keptFiles = wt => pending(wt).filter(x => x.kept).map(x => x.file);
// lycao가 만들지 않은 폴더(다른 앱의 워크트리, 원래 폴더)가 저장소의 기본 브랜치에 들어갔는지 → { into, branch, files, commits } | null
export function landed(cwd) {
  const here = existsSync(cwd) && repoOf(cwd); if (!here) return null;
  const has = b => !!b && git(here, 'rev-parse', '--verify', '-q', `refs/heads/${b}`).ok, branch = git(here, 'branch', '--show-current').out;
  const into = [remoteBase(git(here, 'rev-parse', '--path-format=absolute', '--git-common-dir').out), 'main', 'master'].find(has) ?? git(mainOf(here), 'branch', '--show-current').out; if (!into) return null;
  return { into, branch, files: dirtyFiles(here).length, commits: Number(git(here, 'rev-list', '--count', `${into}..HEAD`).out) || 0 };
}
// 합칠 브랜치에 아직 안 들어간 것. lycao 채널(wt)과 다른 폴더(cwd)를 같은 모양으로 → { into, branch, files, commits, top } | null(git 저장소가 아니다). top = 일하는 폴더의 저장소 최상위
export function workOf(cwd, wt = null) {
  try {
    if (wt?.done) return { into: intoOf(wt), branch: wt.branch, files: 0, commits: 0, top: wt.repo };
    if (wt) return { into: intoOf(wt), branch: wt.branch, files: pending(wt).filter(f => !f.kept).length, commits: commitsOf(wt), top: wt.path };
    const x = cwd ? landed(cwd) : null; return x && { ...x, top: repoOf(cwd) };
  } catch { return null; }
}
// git 저장소인데 커밋이 하나도 없는지. repoOf와 workOf는 이런 폴더를 저장소로 치지 않는다
export const noCommits = cwd => existsSync(cwd) && git(cwd, 'rev-parse', '--git-dir').ok && !git(cwd, 'rev-parse', '--verify', '-q', 'HEAD').ok;
// 그 브랜치를 올릴 곳 → { remote, to: 원격의 브랜치, base: 원격에 마지막으로 올라간 것(한 번도 안 올렸으면 null), linked: git에 이미 이어져 있는지 } | null(원격이 없거나 어디인지 모른다)
//   아직 한 번도 안 올린 브랜치는 이어져 있지 않다. origin이나 하나뿐인 원격의 같은 이름 브랜치로 본다
export function remoteOf(top, into) {
  const conf = k => git(top, 'config', `branch.${into}.${k}`).out, has = r => git(top, 'rev-parse', '--verify', '-q', r).ok, set = conf('remote'), to = conf('merge'); if (set === '.') return null;
  if (set && to) return { remote: set, to, base: has(`${into}@{upstream}`) ? `${into}@{upstream}` : null, linked: true };
  const all = git(top, 'remote').out.split('\n').filter(Boolean), remote = set || (all.includes('origin') ? 'origin' : all.length === 1 ? all[0] : null); if (!remote) return null;
  const last = `refs/remotes/${remote}/${into}`; return { remote, to: `refs/heads/${into}`, base: has(last) ? last : null, linked: false };
}
// 원격에 아직 안 올린 그 브랜치의 커밋. 처음 올리는 것이면 모든 커밋이다
export const leftRange = (r, into) => r.base ? `${r.base}..${into}` : `refs/heads/${into}`;
// 원격에 아직 안 올린 그 브랜치의 커밋 수. 올릴 원격이 없으면 null
// 화면에 보여 줄 커밋: 새것부터 [짧은 해시, 제목]. 기록에 남으므로 50개까지만 담는다 (모두 몇 개인지는 따로 적는다)
export const headOf = repo => git(repo, 'rev-parse', 'HEAD').out;
export const commitList = (cwd, range, ...more) => git(cwd, 'log', '-n', '50', ...more, '--format=%h%x09%s', range).out.split('\n').filter(Boolean).map(l => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1, i + 201)]; });
export function unpushed(top, into) { const at = remoteOf(top, into); if (!at) return null; const r = git(top, 'rev-list', '--count', leftRange(at, into)); return r.ok ? Number(r.out) || 0 : null; }
// 같은 저장소의 폴더인데 그 브랜치의 최신 커밋을 아직 안 받았는지. 다른 저장소거나 git이 아니면 false
export function behind(cwd, top, into) {
  const home = d => { const r = d ? git(d, 'rev-parse', '--path-format=absolute', '--git-common-dir') : {}; return r.ok ? r.out : null; }, h = home(cwd);
  if (!h || h !== home(top)) return false;
  const r = git(cwd, 'rev-list', '--count', `HEAD..${into}`); return r.ok && Number(r.out) > 0;
}
// 합칠 때 들어갈 커밋의 제목 (최근 것부터), [해시, 제목] 목록, 합칠 브랜치
export const commitTitles = wt => git(wt.path, 'log', '--format=%s', `${baseOf(wt)}..HEAD`).out.split('\n').filter(Boolean);
export const commitItems = wt => commitList(wt.path, `${baseOf(wt)}..HEAD`);
export const intoOf = wt => git(wt.repo, 'branch', '--show-current').out;

// 머지 화면의 파일별 변경 내용(diff). pending() 목록에 있는 파일만 읽는다 (임의 경로 차단)
export function fileDiff(wt, file, max = 30_000) {
  if (!wt || !file || !existsSync(wt.path)) return '';
  const item = pending(wt).find(x => x.file === file);
  if (!item) return '';
  const args = item.was ? ['diff', 'HEAD', '-M', '--', item.was, file] : ['diff', 'HEAD', '--', file];
  let out = git(wt.path, '--literal-pathspecs', ...args).out;
  if (!out && item.status === 'A') {
    const full = join(wt.path, file);
    if (!existsSync(full)) return '';
    try {
      const buf = readFileSync(full);
      if (buf.subarray(0, 8192).includes(0)) return tt('merge.diffBinary');
      const lines = buf.toString('utf8').replace(/\r\n/g, '\n').split('\n');
      if (lines.at(-1) === '') lines.pop();
      out = lines.map(l => `+${l}`).join('\n');
    } catch { return ''; }
  }
  return out.length > max ? tt('wt.diffCut', { head: out.slice(0, max), n: out.length - max }) : out;
}

// 원래 폴더에서 하던 머지·체리픽·리버트·리베이스가 아직 안 끝났는지. 충돌을 다 풀고 커밋만 안 한 때도 안 끝난 것이다
const HALFWAY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
const halfway = repo => HALFWAY.some(f => existsSync(resolve(repo, git(repo, 'rev-parse', '--git-path', f).out))) || !!git(repo, 'ls-files', '-u').out;

// 작업 폴더 안에 따로 만든 저장소 (AI가 새 앱을 만들며 git init을 했을 때 등). git은 그 안의 파일을 이 저장소에 담지 않고 가리키는 이름(gitlink)만 남긴다
//   .gitmodules에 적힌 서브모듈은 뺀다. loose = 아직 커밋하지 않은 것, linked = 이미 커밋한 것
const modules = cwd => gitRaw(cwd, 'config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$').split('\0').filter(Boolean).map(l => l.slice(l.indexOf('\n') + 1));
const newLinks = (cwd, ...range) => { const p = gitRaw(cwd, 'diff', '--raw', '-z', '--no-renames', '--ignore-submodules=none', ...range).split('\0'), out = []; for (let i = 0; i + 1 < p.length; i += 2) if (/^:\d+ 160000 /.test(p[i])) out.push(p[i + 1]); return out; };
const looseIn = cwd => { // git add -N으로 이름만 올린 것은 새 파일 목록에도 --cached diff에도 안 나온다. 인덱스에서 바로 찾는다
  const subs = modules(cwd), fresh = gitRaw(cwd, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(f => f.endsWith('/')).map(f => f.slice(0, -1));
  const links = gitRaw(cwd, 'ls-files', '-s', '-z').split('\0').filter(l => l.startsWith('160000 ')).map(l => l.slice(l.indexOf('\t') + 1)), had = links.length ? gitRaw(cwd, '--literal-pathspecs', 'ls-tree', '-z', '--name-only', '--full-tree', 'HEAD', '--', ...links).split('\0') : [];
  return [...new Set([...fresh, ...links.filter(f => !had.includes(f))])].filter(f => !subs.includes(f));
};
const addAll = (run, cwd, loose) => run(cwd, 'add', '-A', ...(loose.length ? ['--', ':/', ...loose.map(f => `:(exclude,top,literal)${f}`)] : [])); // 안쪽 저장소만 빼고 모두. 커밋이 없는 저장소가 섞이면 git add가 통째로 실패한다
const linkedIn = (cwd, base) => { const subs = modules(cwd); return newLinks(cwd, base, 'HEAD').filter(f => !subs.includes(f)); };

// 세 갈래로 합친다 → 내용. 겹치거나 글자가 아닌 파일이면 null
function merge3(ours, base, theirs) {
  const at = mkdtempSync(join(tmpdir(), 'lycao-merge-')), put = (n, b) => { const p = join(at, n); writeFileSync(p, b, { mode: 0o600 }); return p; };
  try { const r = spawnSync('git', ['merge-file', '-p', put('ours', ours), put('base', base), put('theirs', theirs)], { maxBuffer: 1 << 30 }); return r.status === 0 ? r.stdout : null; }
  finally { rmSync(at, { recursive: true, force: true }); }
}
const bytesAt = (dir, f) => { const p = join(dir, f), s = lstatSync(p, { throwIfNoEntry: false }); return s?.isFile() ? readFileSync(p) : null; };
const bytesIn = (repo, commit, f) => { const r = spawnSync('git', ['-C', repo, 'cat-file', '--filters', `${commit}:${f}`], { maxBuffer: 1 << 30 }); return r.status === 0 ? r.stdout : null; };
// 머지한 파일에 사용자가 하던 줄을 다시 얹은 내용 → 내용(그대로 두면 되면 머지한 것), 얹지 못하면 undefined
//   left = 작업 폴더에 아직 커밋하지 않은 것 (pending의 한 칸). 모두 사용자의 것이면 그것만 얹으면 된다
function withMine(wt, f, { mine, was, left }) {
  const now = bytesAt(wt.repo, f), mix = (base, mineNow) => now && base && mineNow ? merge3(now, base, mineNow) : null;
  if (left?.kept) {
    const done = bytesIn(wt.path, 'HEAD', f), here = bytesAt(wt.path, f);
    if (now && done && here && now.equals(done)) return here;
    return mix(done, here) ?? undefined;
  }
  return mix(was, mine) ?? (left ? undefined : now); // 겹치는데 남은 것이 없으면 AI가 사용자의 줄을 이어서 고쳐 커밋한 것이다
}
// 합친 뒤에도 워크트리를 지우지 않는다. 같은 대화에서 계속 일하기 때문이다. skip에 적은 파일은 커밋하지 않고 남겨 둔다
// → { merged: 커밋 수, into: 합친 브랜치, next: 이어서 쓸 워크트리, nested? } | { nothing: true, next, nested? }. nested = 안에 따로 만든 저장소라 합치지 않은 폴더. 실패하면 원래 폴더를 머지 전으로 되돌리고 throw
export function mergeWorktree(wt, message, skip = []) {
  // AI가 충돌을 풀다 멈춘 채면 충돌 표시(<<<<<<<)까지 커밋된다. 커밋하지 않고 마저 풀게 한다
  if (existsSync(wt.path) && halfway(wt.path)) { const into = intoOf(wt); throw Object.assign(new Error(tt('err.mergeConflict', { into, into2: into })), { conflict: { into, tip: headOf(wt.repo), files: gitRaw(wt.path, 'diff', '--name-only', '-z', '--diff-filter=U').split('\0').filter(Boolean) } }); }
  const base = baseOf(wt); // 합치고 나면 달라진다
  const all = pending(wt), names = x => x.was ? [x.file, x.was] : [x.file], out = new Set(all.filter(x => skip.includes(x.file)).flatMap(names));
  const loose = looseIn(wt.path);
  if (changes(wt).length || wt.from && all.length) { // 옮겨 온 변경만 있어도 합친다. 하던 폴더는 이미 지웠을 수 있다
    if (out.size) must(wt.path, 'reset', '-q'); else if (loose.length) git(wt.path, '--literal-pathspecs', 'reset', '-q', '--', ...loose);
    try {
      const picks = out.size ? pending(wt).flatMap(names).filter(f => !out.has(f)) : null;
      if (!picks) addAll(must, wt.path, loose); else if (picks.length) must(wt.path, '--literal-pathspecs', 'add', '-A', '--', ...picks);
      if (git(wt.path, 'diff', '--cached', '--quiet').ok === false) must(wt.path, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
    } finally { if (out.size) nameNew(wt.path); } // 뺀 새 파일도 만들 때처럼 이름만 올려 둔다 (changes가 그렇게 가린다)
  }
  const n = commitsOf(wt);
  const inner = [...new Set([...loose, ...linkedIn(wt.path, base)])], nested = inner.length ? { nested: inner } : {};
  if (!n) return { nothing: true, next: wt, ...nested };
  if (halfway(wt.repo)) throw new Error(tt('err.mergeHalfway')); // 여기서 합치다 실패하면 되돌리면서 사용자가 풀던 것까지 지운다
  const into = git(wt.repo, 'branch', '--show-current').out;
  if (!into) throw new Error(tt('err.detachedHead'));
  // 원래 폴더에서 커밋 안 된 파일 중 이 작업이 바꾼 것: 작업을 시작할 때 가져간 그대로면 치워 두고 합친 뒤, 커밋에 안 들어간 사용자의 줄을 다시 얹는다
  const touched = new Set(gitRaw(wt.repo, 'diff', '--name-only', '-z', base, git(wt.path, 'rev-parse', 'HEAD').out).split('\0').filter(Boolean));
  const overlap = dirtyFiles(wt.repo).filter(f => touched.has(f));
  const edited = overlap.filter(f => !(f in (wt.carried ?? {})) || wt.carried[f] !== hashOf(wt.repo, f));
  if (edited.length) throw new Error(tt('err.mergeSrcEdited', { files: edited.join(', ') }));
  const old = headOf(wt.repo), rest = pending(wt), held = overlap.map(f => [f, { mine: bytesAt(wt.repo, f), was: bytesIn(wt.repo, old, f), left: rest.find(x => x.file === f) }]);
  const index = must(wt.repo, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), spare = `${index}.lycao`; if (overlap.length) copyFileSync(index, spare);
  const stashed = overlap.length > 0 && git(wt.repo, '--literal-pathspecs', 'stash', 'push', '-u', '-q', '-m', `lycao ${wt.branch}`, '--', ...overlap).ok;
  if (overlap.length && !stashed) { rmSync(spare, { force: true }); throw new Error(tt('err.stashFailed')); }
  // stash는 저장소 전체가 같이 쓴다 (다른 세션이 그사이 쌓을 수 있다) → 맨 위가 아니라 내가 넣은 항목을 이름으로 찾는다
  const mine = () => git(wt.repo, 'stash', 'list', '--format=%gd %gs').out.split('\n').find(l => l.endsWith(`: lycao ${wt.branch}`) || l.endsWith(`: duggle ${wt.branch}`) || l.endsWith(`: dugout ${wt.branch}`))?.split(' ')[0];
  const unstash = () => { git(wt.repo, 'stash', 'pop', '-q', mine()); renameSync(spare, index); }; // stash는 넣고 꺼낼 때 다른 파일의 스테이지까지 내린다. 치우기 전의 것으로 돌려놓는다
  const tip = git(wt.path, 'rev-parse', 'HEAD').out, r = git(wt.repo, 'merge', '--no-edit', git(wt.repo, 'rev-parse', '--verify', '-q', `refs/heads/${wt.branch}`).out === tip ? wt.branch : tip); // AI가 브랜치를 바꿨을 수 있다. 그대로면 머지 커밋에 이름이 남게 브랜치로 합친다
  if (r.ok && stashed) {
    const back = held.map(([f, x]) => [f, withMine(wt, f, x)]), lost = back.filter(([, b]) => b === undefined).map(([f]) => f);
    if (lost.length) { // 얹지 못하면 머지를 거두고 하던 것을 그대로 돌려놓는다
      must(wt.repo, 'reset', '-q', '--keep', old); unstash();
      throw new Error(tt('err.mergeSrcEdited', { files: lost.join(', ') }));
    }
    for (const [f, b] of back) if (b && !b.equals(bytesAt(wt.repo, f) ?? Buffer.alloc(0))) writeFileSync(join(wt.repo, f), b);
    git(wt.repo, 'stash', 'drop', '-q', mine()); rmSync(spare, { force: true });
  }
  if (!r.ok) {
    const clash = gitRaw(wt.repo, 'diff', '--name-only', '-z', '--diff-filter=U').split('\0').filter(Boolean); // 되돌리기 전에 충돌한 파일을 적어 둔다
    if (git(wt.repo, 'rev-parse', '--verify', '-q', 'MERGE_HEAD').out === tip) git(wt.repo, 'merge', '--abort'); // 내가 시작한 머지만 거둔다
    if (stashed) unstash();
    const why = /local changes|untracked working tree files/.test(r.err) ? tt('err.mergeDirty')
      : /CONFLICT/.test(r.out + r.err) ? tt('err.mergeConflict', { into, into2: into })
      : tt('err.mergeFailed', { msg: r.err.split('\n')[0] });
    if (clash.length) git(wt.path, 'reset', '-q'); // 뺀 파일이 스테이지에 남아 있으면 AI가 기본 브랜치를 머지하지 못한다. 다음에 합칠 때 다시 올린다
    throw Object.assign(new Error(why), clash.length && { conflict: { into, tip: git(wt.repo, 'rev-parse', 'HEAD').out, files: clash } });
  }
  return { merged: n, into, next: renewed(wt), ...nested };
}
// 원래 폴더의 지금 커밋으로 맞춰 이어서 쓴다
function renewed(wt) {
  const base = must(wt.repo, 'rev-parse', 'HEAD');
  const left = pending(wt), r = git(wt.path, 'merge', '-q', '--ff-only', base);
  // 원래 브랜치에 새로 들어온 커밋이 빼 둔 파일과 겹치면 앞으로 옮기지 못한다. 합친 데까지는 같으므로 그 자리에서 이어 쓴다
  if (!r.ok && !left.length) throw new Error(tt('err.gitFailed', { cmd: 'merge', msg: r.err.split('\n')[0] }));
  const at = r.ok ? base : must(wt.path, 'rev-parse', 'HEAD'), kept = left.filter(x => x.kept).flatMap(x => x.was ? [x.file, x.was] : [x.file]);
  const { start, ...rest } = wt; return { ...rest, base: at, carried: Object.fromEntries(kept.map(f => [f, hashOf(wt.path, f)])), ...(kept.length && { start: treeWith(wt.path, at, kept) }) };
}
// 커밋 at에 지금 폴더의 파일 몇 개를 얹은 트리. 쓰던 인덱스는 건드리지 않는다
const treeWith = (path, at, files) => treeOn(path, at, run => run(['--literal-pathspecs', 'add', '-A', '--', ...files]));
function treeOn(path, at, put) {
  const env = { GIT_INDEX_FILE: join(must(path, 'rev-parse', '--absolute-git-dir'), 'lycao-start') };
  const run = (args, input) => { const r = gitIn(path, args, env, input); if (!r.ok) throw new Error(tt('err.gitFailed', { cmd: 'write-tree', msg: r.err.split('\n')[0] })); return r.out; };
  try { run(['read-tree', at]); put(run); return run(['write-tree']); } finally { rmSync(env.GIT_INDEX_FILE, { force: true }); }
}

// ---------- 뒤처진 채팅에 기본 브랜치의 새 커밋 받아 오기 ----------
// 사용자가 받기를 누르거나, '말을 걸면 자동으로 받기'를 켠 채팅에 말을 걸 때 부른다 (lib/pull.mjs, debate.mjs의 freshen). 원래 폴더가 기본 브랜치를 보고 있을 때만 받는다. 다른 브랜치면 합칠 곳도 거기라서 받은 커밋이 이 채팅의 작업으로 세어진다
//   → { into, n, from, to, next: 이어서 쓸 워크트리 } | { into, n, tip, files: 겹치는 파일, why? }(하나도 건드리지 않았다) | null(받을 것이 없거나 지금 받으면 안 된다)
//   dry = 받지 않고 알아보기만 한다 → { into, n, commits, ready: true } | 겹치면 위와 같고 commits가 더 있다
export function pullBase(wt, { dry = false } = {}) {
  const into = intoOf(wt); if (!into || !existsSync(wt.path) || baseBranch(wt.repo).base !== into) return null;
  const tip = git(wt.repo, 'rev-parse', '--verify', '-q', `refs/heads/${into}`).out, from = headOf(wt.path); if (!tip || !from || tip === from) return null;
  const n = Number(git(wt.path, 'rev-list', '--count', `${from}..${tip}`).out) || 0, branch = git(wt.path, 'branch', '--show-current').out;
  if (!n || !branch || halfway(wt.path)) return null; // 브랜치 없이 커밋을 꺼내 보는 중이거나, 하던 머지·리베이스가 안 끝났다
  const parts = gitRaw(wt.path, 'diff', '--no-renames', '--name-status', '-z', `${from}...${tip}`).split('\0'), coming = new Map(); for (let i = 0; i + 1 < parts.length; i += 2) coming.set(parts[i + 1], parts[i]);
  const commits = dry ? commitList(wt.path, `${from}..${tip}`) : null, stuck = (files, why) => ({ into, n, tip, files, ...(why && { why }), ...(dry && { commits }) });
  const files = inTheWay(wt.path, coming); if (files.length) return stuck(files);
  // 충돌은 폴더를 건드리기 전에 알아본다. 이것을 모르는 git(2.38 전)이면 아래에서 합치다 되돌린다
  const tried = mergeTree(wt.path, from, tip); if (tried?.clash.length) return stuck(tried.clash);
  if (dry) return { into, n, commits, ready: true };
  const base = baseOf(wt), put = unstage(wt.path, tip.length); let r; // 스테이지한 것이 있으면 git이 합치지 않는다. 내려놓고 합친 뒤 그대로 되돌린다
  try {
    r = git(wt.path, '-c', 'commit.gpgsign=false', 'merge', '-q', '--ff', '--no-autostash', '--no-edit', '-m', `Merge branch '${into}' into ${branch}`, tip);
    if (!r.ok && git(wt.path, 'rev-parse', '--verify', '-q', 'MERGE_HEAD').out) git(wt.path, 'merge', '--abort');
  } finally { put(); }
  if (!r.ok) return stuck([], (r.err || r.out).split('\n')[0]);
  const { start, ...rest } = wt; return { into, n, from, to: tip, next: { ...rest, base: tip, ...(base === wt.base && start && { start: startOn(wt, tip, coming) }) } };
}
// 아직 안 받은 기본 브랜치의 커밋 수 → { local: 이 컴퓨터의 기본 브랜치에 있는 것, remote: 이미 알려진 origin에만 있는 것 }
export function newOnRemote(wt, base) {
  const n = (...not) => ref => { const r = git(wt.path, 'rev-list', '--count', ref, '--not', 'HEAD', ...not); return r.ok ? Number(r.out) || 0 : 0; };
  return base ? { local: n()(`refs/heads/${base}`), remote: n(`refs/heads/${base}`)(`refs/remotes/origin/${base}`) } : { local: 0, remote: 0 };
}
// 시작한 상태(가져온 변경까지)에도 새 커밋을 합쳐 새 시작점으로 삼는다. 빼면 가져온 변경이 AI가 바꾼 것으로 세어진다
function startOn(wt, tip, coming) {
  const at = git(wt.path, '-c', 'user.name=lycao', '-c', 'user.email=lycao@localhost', 'commit-tree', '-p', wt.base, '-m', 'start', wt.start).out, tree = at && mergeTree(wt.path, at, tip)?.tree; if (tree) return tree;
  const had = Object.keys(wt.carried ?? {}).filter(f => !coming.has(f)); // merge-tree가 없는 git: 새 커밋이 건드리지 않은 것만 얹는다
  return treeOn(wt.path, tip, run => had.length && run(['update-index', '-z', '--index-info'], entries(gitRaw(wt.path, 'ls-tree', '-r', '-z', '--full-tree', wt.start), had, tip.length)));
}
// 폴더를 건드리지 않고 두 커밋을 합쳐 본다 → { tree, clash: 충돌한 파일 }. git이 2.38 전이면 null
function mergeTree(cwd, a, b) {
  const r = spawnSync('git', ['-C', cwd, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b], { encoding: 'utf8', maxBuffer: 1 << 28 }); if (r.status !== 0 && r.status !== 1) return null;
  const [tree, ...rest] = r.stdout.split('\0'); return /^[0-9a-f]{40,}$/.test(tree) ? { tree, clash: [...new Set(rest.filter(Boolean))] } : null;
}
// 인덱스 줄('권한 … 해시\t경로')에서 고른 파일만 update-index --index-info의 입력으로. 줄이 없는 파일은 지운 것이다
function entries(list, files, len) {
  const want = new Set(files), out = []; for (const l of list.split('\0')) if (want.delete(l.slice(l.indexOf('\t') + 1))) out.push(l);
  return [...out, ...[...want].map(f => `0 ${'0'.repeat(len)}\t${f}`)].map(l => `${l}\0`).join('');
}
// 스테이지한 것을 내려놓는다 → 그대로 되돌리는 함수. 이름만 올린 새 파일(git add -N, diffOf도 그렇게 올린다)도 git이 합치는 것을 막는다
function unstage(path, len) {
  const list = (...a) => gitRaw(path, 'diff', '--name-only', '--no-renames', '-z', ...a).split('\0').filter(Boolean), named = list('--diff-filter=A'), names = list('--cached').filter(f => !named.includes(f)); if (!names.length && !named.length) return () => {};
  const was = entries(gitRaw(path, 'ls-files', '-s', '-z', '--full-name', ':/'), names, len); must(path, 'reset', '-q');
  return () => { if (names.length) gitIn(path, ['update-index', '-z', '--index-info'], null, was); if (named.length) git(path, '--literal-pathspecs', 'add', '-N', '--', ...named); };
}
// 받을 파일 중 받으면 잃는 것: 커밋 안 한 변경이 있는 파일과, 새로 들어올 자리에 있는 git이 모르는 파일 (무시하는 .env 등. git은 묻지 않고 덮어쓴다)
function inTheWay(path, coming) {
  const seen = p => { try { return lstatSync(join(path, p)); } catch { return null; } }; // 파일이 있는 자리 아래(.env/prod)를 물으면 오류가 난다
  const dirty = new Set(dirtyFiles(path)), out = [...coming.keys()].filter(f => dirty.has(f)); let known = null;
  for (const [f, how] of coming) {
    if (how !== 'A' || dirty.has(f)) continue;
    let p = f, st; while (p !== '.' && !(st = seen(p))) p = dirname(p);
    if (!st || (p !== f && st.isDirectory())) continue;
    known ??= new Set(gitRaw(path, 'ls-files', '-z').split('\0')); if (!known.has(p)) out.push(p);
  }
  return [...new Set(out)];
}
// 바뀐 것을 버린다. 옮겨 온 대화면 원래 폴더의 지금 커밋으로 되돌리고 이어서 쓸 워크트리를 준다 (git이 무시하는 파일은 둔다)
export function discardWorktree(wt) {
  if (!wt.from) return remove(wt);
  must(wt.path, 'reset', '-q', '--hard', must(wt.repo, 'rev-parse', 'HEAD')); must(wt.path, 'clean', '-fdq');
  return renewed(wt);
}
export const removeWorktree = remove;

// ---------- 열린 채팅이 없는 워크트리 ----------
// 프로젝트 화면에서 골라 그 폴더에서 바로 채팅을 열 수 있게 찾아 준다 (여기서는 지우거나 바꾸지 않는다). lycao가 만든 것이든 Orca나 git으로 만든 것이든 같다
//   used = 채팅이 일하는 폴더들(숨긴 채팅 것도 넣는다. 목록에서 안 보일 뿐 열려 있다). 그 폴더가 워크트리이거나 그 안이면 채팅이 있는 것이다
//   → [{ path, branch(없으면 null), head, files: 커밋 안 한 파일 수, commits: 기본 브랜치에 없는 커밋 수, base }] 변경이 남은 것 먼저
// 다른 AI가 그 폴더에서 git을 쓰는 중일 수 있어서 잠금을 만들지 않고 읽는다. 여러 폴더를 보므로 서버가 멈추지 않게 비동기로 부른다
const ask = (cwd, ...args) => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, ...args], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 26 }, (e, out) => done(e ? null : out.trimEnd())));
const PREPARED = '/.orca-preparing/'; // Orca가 다음 작업에 쓰려고 미리 만들어 두는 폴더
// 새로 생긴 것이 폴더를 가리키는 링크면 작업한 파일이 아니다 (다른 워크트리의 node_modules를 이어 둔 것 등. .gitignore의 'node_modules/'는 링크를 무시하지 않는다)
const dirLink = p => { try { return lstatSync(p).isSymbolicLink() && statSync(p).isDirectory(); } catch { return false; } };
function countDirty(path, out) {
  const parts = (out ?? '').split('\0'); let n = 0;
  for (let i = 0; i < parts.length; i++) { const s = parts[i]; if (s.length < 4) continue; if (/^[RC]/.test(s)) i++; if (!(s.startsWith('??') && dirLink(join(path, s.slice(3))))) n++; }
  return n;
}
const realOf = p => { try { return realpathSync(p); } catch { return p; } };
// 폴더의 커밋 안 한 파일 수. 목록을 그릴 때마다 부르므로 앞서 센 것을 바로 주고, 30초가 지났으면 뒤에서 다시 센다. 아직 안 셌으면 null
const DIRTY = new Map(), DIRTY_EVERY = 30_000;
export function dirtyCount(cwd) {
  const had = DIRTY.get(cwd); if (had && Date.now() - had.at < DIRTY_EVERY) return had.n;
  if (DIRTY.size > 1000) DIRTY.clear();
  const mine = { at: Date.now(), n: had?.n ?? null }; DIRTY.set(cwd, mine);
  ask(cwd, 'status', '--porcelain', '-z').then(st => { if (st != null) mine.n = countDirty(cwd, st); });
  return mine.n;
}
// /tmp에 둔 폴더는 macOS가 오래된 파일을 지운다. 고친 것이 하나도 없고 절반 넘게 사라졌으면 사용자가 지운 것이 아니라 사라진 것이다
const TEMP = [...new Set(['/tmp', '/var/tmp', tmpdir()].map(realOf))];
const isGone = async (path, st, temp = TEMP) => { const l = (st ?? '').split('\0').filter(Boolean); return l.length > 0 && l.every(s => s.startsWith(' D ')) && temp.some(t => realOf(path).startsWith(t + '/')) && l.length * 2 > ((await ask(path, 'ls-files', '-z'))?.split('\0').filter(Boolean).length ?? Infinity); };
export async function idleWorktrees(cwd, used = []) {
  const out = await ask(cwd, 'worktree', 'list', '--porcelain'); if (!out) return [];
  const mine = [...new Set(used)].map(realOf), store = realOf(join(ROOT, '.worktrees'));
  const list = out.split('\n\n').slice(1).map(b => ({ path: b.match(/^worktree (.+)$/m)?.[1], head: b.match(/^HEAD (\w+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null, ...(/^locked/m.test(b) && { locked: true }) }))
    .filter(w => w.path && w.head && existsSync(w.path) && !w.path.includes(PREPARED)).filter(w => {
      const p = realOf(w.path); if (mine.some(m => m === p || m.startsWith(p + '/'))) return false;
      return !(dirname(p) === store && isRoom(join(ROOT, basename(p)))) && !(id => id && isRoom(join(ROOT, id)))(roomOfTree(p)); // 오래 조용해서 목록에서 빠진 채널의 것
    });
  if (!list.length) return [];
  const top = await ask(cwd, 'rev-parse', '--git-common-dir'), named = top && remoteBase(resolve(cwd, top)), refs = (await ask(cwd, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin'))?.split('\n') ?? [];
  const base = named ?? ['main', 'master'].find(n => refs.includes(`refs/heads/${n}`)) ?? null, bases = [`refs/heads/${base}`, `refs/remotes/origin/${base}`].filter(r => refs.includes(r));
  const rows = await Promise.all(list.map(async w => {
    const [st, n] = await Promise.all([ask(w.path, 'status', '--porcelain', '-z'), bases.length ? ask(cwd, 'rev-list', '--count', w.head, '--not', ...bases) : null]);
    return { ...w, head: w.head.slice(0, 7), files: st == null ? 1 : countDirty(w.path, st), commits: Number(n) || 0, base: n == null ? null : base, ...(await isGone(w.path, st) && { gone: true }) }; // 못 읽었으면 남은 것이 있는 것으로 친다
  }));
  return rows.sort((a, b) => !!b.files - !!a.files || !!b.commits - !!a.commits || (a.branch ?? '').localeCompare(b.branch ?? ''));
}
