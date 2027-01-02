// 원래 폴더의 커밋 안 한 파일 정리: 보고, 골라서 커밋하고, 버린다. 주로 코치가 정하고(답 끝의 [[keep]]·[[drop]], lib/tidy.mjs) 사용자가 화면에서 직접 할 수도 있다
//   버린 파일은 lycao 휴지통(<ROOT>/.trash/files-…)에 30일 둔다. git에 올린 적 없는 파일은 지우면 되찾을 방법이 없기 때문이다
//     그 안의 files.json { kind: 'files', top, project, list: [{ file, status, was?, base? }] } 과 files/<원래 경로>. base = 버릴 때 HEAD에 있던 내용의 해시
//   저장소 안에 든 다른 저장소와 하위 모듈은 목록에 넣지 않는다
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ROOT } from './room.mjs';
import { forget } from './branch.mjs';
import { homeTop, midway } from './home-folder.mjs';
import { imageKind } from './visuals.mjs';
import { isSecret, kindOf, readFile } from './files.mjs';
import { tt } from './i18n.mjs';

const nul = s => s.split('\0').filter(Boolean), PATHS = ['--pathspec-from-file=-', '--pathspec-file-nul'];
const git = (cwd, args, input, env) => { const r = spawnSync('git', ['-C', cwd, '--literal-pathspecs', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, input, env }); return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '').trim() || (r.error?.message ?? '') }; };
const fail = (cmd, err) => new Error(tt('err.gitFailed', { cmd, msg: err.split('\n').filter(Boolean).slice(0, 3).join(' ') }));
const must = (cwd, args, input, env) => { const r = git(cwd, args, input, env); if (!r.ok) throw fail(args[0], r.err); return r.out.trim(); };
// 커밋 훅이 오래 돌 수 있어 서버가 멈추지 않게 따로 돌린다
const later = (cwd, args, input, env) => new Promise(done => { const p = spawn('git', ['-C', cwd, '--literal-pathspecs', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] }); let err = ''; p.stdout.on('data', d => { err += d; }); p.stderr.on('data', d => { err += d; }); p.on('error', e => done({ ok: false, err: e.message })); p.on('close', c => done({ ok: c === 0, err: err.trim() })); p.stdin.on('error', () => {}); p.stdin.end(input); });
const stat = p => lstatSync(p, { throwIfNoEntry: false });
const topOf = cwd => { const top = homeTop(cwd); if (!top || !git(top, ['rev-parse', '--verify', '-q', 'HEAD']).ok) throw new Error(tt('home.noGit')); return top; };

// → [{ file, status: A 새 파일 | M 고침 | D 지움 | R 이름 바꿈, was?: 옛 이름, at: 바뀐 때(ms), size, fresh?: git에 올린 적 없음 }] 폴더와 이름 순
//   git에서 뺀 자리에 새로 생긴 파일(git rm --cached, git mv 뒤 옛 이름으로 다시 쓴 것)은 고친 것으로 본다. 새 파일로 보면 버릴 때 커밋된 내용을 되돌리지 못한다
export function homeFiles(cwd) {
  const top = topOf(cwd), parts = nul(git(top, ['--no-optional-locks', '-c', 'status.renames=true', 'status', '--porcelain', '-z', '-uall']).out), rows = [], out = [], seen = new Set();
  for (let i = 0; i < parts.length; i++) { const xy = parts[i].slice(0, 2); rows.push({ xy, file: parts[i].slice(3), was: /[RC]/.test(xy) ? parts[++i] : undefined }); }
  const left = new Set(rows.filter(r => r.xy[0] === 'D' || r.xy.includes('R')).map(r => r.xy[0] === 'D' ? r.file : r.was)), subs = rows.some(r => r.xy.includes('D')) ? linksOf(top) : new Set();
  for (const { xy, file, was } of rows) {
    const st = stat(join(top, file)); if (file.endsWith('/') || st?.isDirectory() || subs.has(file) || seen.has(file)) continue; seen.add(file);
    const renamed = xy.includes('R') && !stat(join(top, was)), again = xy === '??' && left.has(file), status = !st ? 'D' : renamed ? 'R' : !again && /[?ACR]/.test(xy) ? 'A' : 'M';
    out.push({ file, status, ...(renamed && { was }), at: st?.mtimeMs ?? null, size: st?.size ?? 0, ...(xy === '??' && !again && { fresh: true }) });
  }
  const key = x => [dirname(x.file), basename(x.file)]; return out.sort((a, b) => { const [d, n] = key(a), [e, m] = key(b); return d.localeCompare(e) || n.localeCompare(m); });
}
const linksOf = top => new Set([...nul(git(top, ['ls-files', '-s', '-z']).out), ...nul(git(top, ['ls-tree', '-r', '-z', 'HEAD']).out)].filter(l => l.startsWith('160000 ')).map(l => l.slice(l.indexOf('\t') + 1))); // 하위 모듈
// 적힌 이름(파일이나 폴더) → { picks, unknown }. 폴더면 그 안의 커밋 안 한 파일 전부
export function pickFiles(list, names) {
  const picks = new Set(), unknown = [];
  for (const raw of names) {
    const name = String(raw).trim().replace(/^[`"'](.*)[`"']$/, '$1').replace(/^\.\//, ''), dir = name.endsWith('/') ? name : `${name}/`; if (!name) continue;
    const hit = list.filter(x => x.file === name), in_ = hit.length ? hit : list.filter(x => x.file.startsWith(dir)); if (!in_.length) unknown.push(name); in_.forEach(x => picks.add(x));
  }
  return { picks: [...picks], unknown };
}
const namesOf = l => l.flatMap(x => x.was ? [x.file, x.was] : [x.file]), lines = l => l.map(f => f + '\0').join('');
const secretOf = x => isSecret(x.file) || !!x.was && isSecret(x.was);
// 스테이지를 적어 두고, 부르면 그때로 되돌린다
function keepIndex(top) {
  const index = join(must(top, ['rev-parse', '--absolute-git-dir']), 'index'), copy = `${index}.lycao-${randomBytes(3).toString('hex')}`; if (existsSync(index)) copyFileSync(index, copy);
  return { back: () => { if (existsSync(copy)) copyFileSync(copy, index); }, done: () => rmSync(copy, { force: true }) };
}
const ready = top => { if (midway(top)) throw new Error(tt('home.midway')); };

// 고른 파일만 지금 브랜치에 커밋한다. 다른 파일의 스테이지는 그대로 둔다. 비밀값이 들 수 있는 파일(.env, 열쇠)은 넣지 않고 알린다 → { n, into, hash, title, secret: [파일] }
export async function keepFiles(cwd, title, picks) {
  const top = topOf(cwd), into = git(top, ['branch', '--show-current']).out.trim(); ready(top);
  if (!into) throw new Error(tt('err.detachedHead'));
  const secret = picks.filter(secretOf).map(x => x.file), mine = picks.filter(x => !secretOf(x)), names = namesOf(mine), none = { n: 0, into, title, secret }; if (!mine.length) return none;
  // 폴더에 없거나, 추적을 끊고 무시하게 한 파일(git rm --cached + .gitignore)은 빼고 나머지는 폴더의 내용을 넣는다
  const known = new Set(nul(git(top, ['ls-files', '-z']).out)), here = names.filter(f => stat(join(top, f))), cut = here.filter(f => !known.has(f)), ignored = new Set(cut.length ? nul(git(top, ['check-ignore', '-z', '--stdin'], lines(cut)).out) : []);
  const add = here.filter(f => !ignored.has(f)), out = names.filter(f => !add.includes(f)), put = env => { if (add.length) must(top, ['add', '-A', '-f', ...PATHS], lines(add), env); if (out.length) must(top, ['rm', '-q', '--cached', '-f', '--ignore-unmatch', ...PATHS], lines(out), env); };
  const temp = join(must(top, ['rev-parse', '--absolute-git-dir']), `index.lycao-${randomBytes(3).toString('hex')}`), env = { ...process.env, GIT_INDEX_FILE: temp }; // 고른 것만 든 스테이지를 따로 만들어 커밋하고, 됐을 때만 원래 스테이지에도 넣는다
  try {
    must(top, ['read-tree', 'HEAD'], undefined, env); put(env);
    if (must(top, ['write-tree'], undefined, env) === must(top, ['rev-parse', 'HEAD^{tree}'])) { put(); return none; }
    const r = await later(top, ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', title], '', env); if (!r.ok) throw fail('commit', r.err);
  } finally { rmSync(temp, { force: true }); rmSync(`${temp}.lock`, { force: true }); }
  put();
  forget(); return { n: mine.length, into, hash: must(top, ['rev-parse', '--short', 'HEAD']), title, secret };
}

const copyTo = (from, to) => { mkdirSync(dirname(to), { recursive: true }); if (stat(from).isSymbolicLink()) symlinkSync(readlinkSync(from), to); else cpSync(from, to, { preserveTimestamps: true }); }; // cpSync는 가리키는 곳이 없는 링크를 못 옮긴다
const move = (from, to) => { mkdirSync(dirname(to), { recursive: true }); try { renameSync(from, to); } catch (e) { if (e.code !== 'EXDEV') throw e; copyTo(from, to); rmSync(from); } };
const swapIn = (from, to) => { const mid = `${to}.lycao-${randomBytes(3).toString('hex')}`; copyTo(from, mid); renameSync(mid, to); };
const blobAt = (top, file) => { const r = git(top, ['rev-parse', '--verify', '-q', `HEAD:${file}`]); return r.ok ? r.out.trim() : null; };
const tidyDirs = (top, file) => { for (let d = dirname(join(top, file)); d !== top && d.startsWith(top); d = dirname(d)) try { rmdirSync(d); } catch { break; } };
// 고른 파일을 버린다: 새 파일은 휴지통으로 옮기고, 고치거나 지운 파일은 휴지통에 남긴 뒤 마지막 커밋으로 되돌린다 → { n, id: 휴지통 항목 }
export function dropFiles(cwd, picks) {
  const top = topOf(cwd); ready(top); if (!picks.length) return { n: 0 };
  const id = `files-${new Date().toLocaleString('sv').replace(/\D/g, '')}-${randomBytes(2).toString('hex')}`, dir = join(ROOT, '.trash', id), at = f => join(dir, 'files', f);
  const list = picks.map(({ file, status, was }) => ({ file, status, ...(was && { was }), base: blobAt(top, was ?? file) }));
  mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'files.json'), JSON.stringify({ kind: 'files', top, project: basename(top), list }), { mode: 0o600 }); writeFileSync(join(dir, 'deleted-at'), String(Date.now()));
  const moved = [], index = keepIndex(top); let back = false;
  try {
    for (const x of list) if (x.status === 'M') copyTo(join(top, x.file), at(x.file)); // 되돌리기 전에 먼저 다 남긴다
    for (const x of list) if (['A', 'R'].includes(x.status)) { move(join(top, x.file), at(x.file)); moved.push(x.file); }
    back = true;
    const known = picks.filter(x => !x.fresh), names = known.flatMap(x => x.was ? [x.was] : x.status === 'A' ? [] : [x.file]), staged = new Set(nul(git(top, ['ls-files', '-z']).out));
    const had = names.filter(f => blobAt(top, f)), gone = [...known.filter(x => x.status === 'A' || x.was).map(x => x.file), ...names.filter(f => !had.includes(f))].filter(f => staged.has(f)); // gone = 커밋된 적 없이 스테이지에만 있는 것
    if (gone.length) must(top, ['rm', '-q', '--cached', '-f', ...PATHS], lines(gone));
    if (had.length) must(top, ['restore', '--source=HEAD', '--staged', '--worktree', ...PATHS], lines(had));
  } catch (e) { // 하나라도 안 되면 모두 버리기 전으로 돌린다. 못 돌리면 휴지통의 것을 남겨 둔다
    for (const f of moved) if (!stat(join(top, f))) move(at(f), join(top, f));
    if (back) { for (const x of list) { if (x.status === 'M') swapIn(at(x.file), join(top, x.file)); const put = x.status === 'D' ? x.file : x.was; if (put && stat(join(top, put))) rmSync(join(top, put)); } index.back(); }
    rmSync(dir, { recursive: true, force: true }); throw e;
  } finally { index.done(); }
  for (const f of moved) tidyDirs(top, f);
  return { n: list.length, id };
}

// ---------- 휴지통 (lib/trash.mjs가 부른다) ----------
export const trashedFiles = dir => { try { const x = JSON.parse(readFileSync(join(dir, 'files.json'), 'utf8')); return x?.kind === 'files' && Array.isArray(x.list) ? x : null; } catch { return null; } };
// 목록 한 쪽. q = 경로에 든 글자 → { files: [{ file, status, was? }], n, page, pages }
const PAGE = 100;
export function trashedList(dir, { q = '', page = 1 } = {}) {
  const x = trashedFiles(dir); if (!x) return null;
  const low = String(q).trim().toLowerCase(), all = low ? x.list.filter(f => f.file.toLowerCase().includes(low)) : x.list, pages = Math.max(1, Math.ceil(all.length / PAGE)), at = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  return { files: all.slice((at - 1) * PAGE, at * PAGE).map(({ file, status, was }) => ({ file, status, ...(was && { was }) })), n: all.length, page: at, pages };
}
// 버린 파일 하나의 내용 (lib/files.mjs의 readFile과 같은 모양). 지운 파일은 휴지통에 없으므로 지우기 전 커밋의 내용을 git에서 읽는다
export function trashedFile(dir, path, from) {
  path = String(path ?? ''); const at = join(dir, 'files'); if (path.startsWith(`${at}/`)) path = path.slice(at.length + 1); // 그림·HTML은 연 파일의 전체 경로로 다시 묻는다
  const x = trashedFiles(dir), e = x?.list.find(f => f.file === path), o = { name: basename(path), path, full: join(at, path) };
  if (e?.status !== 'D') return readFile(path, { cwd: at, all: true, from });
  const r = e.base && spawnSync('git', ['-C', x.top, 'cat-file', 'blob', e.base], { maxBuffer: 10 << 20 });
  return !r || r.status !== 0 ? { ...o, no: r?.error?.code === 'ENOBUFS' ? 'big' : 'gone' } : kindOf(o, r.stdout);
}
// 원래 자리로 되돌린다. 그사이 그 자리가 달라졌으면 덮어쓰지 않고 아무것도 하지 않는다
export function restoreFiles(dir) {
  const { top, list } = trashedFiles(dir), at = f => join(dir, 'files', f), temp = f => join(top, `${f}.lycao-back`), back = list.filter(x => x.status !== 'D' && stat(at(x.file)));
  if (!existsSync(top)) throw new Error(tt('err.cwdMissing', { path: top }));
  const same = (f, base) => !base ? !stat(join(top, f)) : !!stat(join(top, f)) && blobAt(top, f) === base && !git(top, ['--no-optional-locks', 'status', '--porcelain', '--', f]).out;
  const open = f => { let d = top; for (const part of dirname(f).split('/')) { d = join(d, part); const s = stat(d); if (!s) return true; if (!s.isDirectory()) return false; } return true; }; // 폴더 자리가 파일이나 링크가 됐으면 저장소 밖에 쓸 수 있다
  const blocked = list.filter(({ file, status, was, base }) => !open(file) || (['M', 'D'].includes(status) ? !same(file, base) : !!stat(join(top, file)) || !!was && !same(was, base))).map(x => x.file);
  if (blocked.length) throw new Error(tt('trash.filesBlocked', { files: blocked.slice(0, 5).join(', ') }));
  try { for (const x of back) copyTo(at(x.file), temp(x.file)); } catch (e) { for (const x of back) { rmSync(temp(x.file), { force: true }); tidyDirs(top, x.file); } throw e; } // 다 옮겨 놓은 뒤에 한꺼번에 바꾼다
  for (const x of back) renameSync(temp(x.file), join(top, x.file));
  for (const x of list) { const f = x.status === 'D' ? x.file : x.was; if (f && stat(join(top, f))) { rmSync(join(top, f)); tidyDirs(top, f); } } // 지웠던 것과 옛 이름은 다시 없앤다
  rmSync(dir, { recursive: true, force: true }); return { ok: true, files: list.length };
}

// ---------- 화면에서 하나 보기 ----------
const MAX_SHOW = 4 << 20;
// → { diff } | { image: data URL } | { note: 못 보여 주는 까닭 }
export function showFile(cwd, file) {
  const top = topOf(cwd), x = homeFiles(cwd).find(f => f.file === file); if (!x) throw new Error(tt('tidy.gone', { files: file }));
  if (secretOf(x)) return { note: tt('tidy.secretView') };
  const p = join(top, file);
  if (x.status !== 'D' && !stat(p).isSymbolicLink()) {
    if (x.size > MAX_SHOW) return { note: tt('tidy.big') };
    const buf = readFileSync(p), img = imageKind(buf); if (img) return { image: `data:image/${{ svg: 'svg+xml', jpg: 'jpeg' }[img] ?? img};base64,${buf.toString('base64')}` };
    if (buf.subarray(0, 8000).includes(0)) return { note: tt('tidy.binary') };
  }
  const out = x.status === 'A' ? git(top, ['diff', '--no-ext-diff', '--no-color', '--no-index', '--', '/dev/null', p]).out : git(top, ['diff', '--no-ext-diff', '--no-color', 'HEAD', '--', ...namesOf([x])]).out;
  const body = out.slice(Math.max(0, out.indexOf('\n@@') + 1)); return { diff: body.length > 60_000 ? body.slice(0, 60_000) + '\n…' : body };
}
