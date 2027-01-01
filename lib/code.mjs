// 프로젝트 화면의 코드 탭: 원래 폴더와 워크트리의 파일을 보고 간단히 고친다. 화면은 ui/app/code.js
//   폴더는 그 프로젝트의 것만(codeFolders), 파일은 그 폴더 안의 것만 연다. 심볼릭 링크로 밖을 가리키는 것과 .git은 열지 않는다
//   git이 무시하는 폴더(node_modules 등)는 숨기고, 무시하는 파일(.env 등)은 보인다
//   원래 폴더에서는 git이 관리하는 파일을 고치지 않는다(보기만). 기본 브랜치에 커밋 안 한 변경이 섞여 머지가 막히기 때문이다. 무시하는 파일은 거기서도 고친다
//   연 뒤에 AI가 바꾼 파일은 덮어쓰지 않는다. 겹치지 않으면 합쳐 저장하고, 겹치면 저장하지 않고 겹친 곳을 돌려준다
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { imageKind } from './visuals.mjs';
import { timesOf } from './tags.mjs';
import { tt } from './i18n.mjs';

const MAX_TEXT = 1 << 20, MAX_IMG = 10 << 20, NOISE = /(^|\/)\.DS_Store$/;
const git = (cwd, ...a) => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, ...a], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1 << 28 }, (e, out) => done({ ok: !e || e.code === 1, code: e ? e.code : 0, out: String(out ?? '') })));
const real = p => { try { return realpathSync(p); } catch { return null; } }, within = (p, dir) => p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const split = s => s.split('\0').filter(Boolean);
const refuse = k => { throw new Error(tt(k)); };

// → [{ path, branch, head, home? }] 원래 폴더가 맨 앞이다. git이 아니면 그 폴더 하나
export async function codeFolders(folder) {
  const r = await git(folder, 'worktree', 'list', '--porcelain'); if (r.code) return [{ path: folder, branch: null, head: null, home: true, plain: true }];
  return r.out.split('\n\n').filter(b => b.trim() && !/^bare$/m.test(b)).map((b, i) => ({ path: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null, head: b.match(/^HEAD (\w+)$/m)?.[1]?.slice(0, 7) ?? null, ...(!i && { home: true }) })).filter(w => w.path && existsSync(w.path));
}
// 고른 폴더가 그 프로젝트의 것인지 본다
export async function codeFolder(folder, path) {
  if (!timesOf().code) refuse('err.codeOff');
  const at = real(path), f = at && (await codeFolders(folder)).find(w => real(w.path) === at); if (!f) refuse('err.treeGone');
  return { ...f, path: at };
}
const ignoredFiles = async (dir, ...only) => split((await git(dir, 'ls-files', '-oi', '--exclude-standard', '--directory', '-z', '--', ...only)).out).filter(f => !f.endsWith('/') && !NOISE.test(f));

// git이 아닌 폴더. 다시 만들 수 있는 폴더는 들어가지 않는다
const SKIP = /^(?:\.git|node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|\.venv|__pycache__)$/;
async function walk(dir, pre = '', out = []) {
  for (const d of await readdir(join(dir, pre), { withFileTypes: true }).catch(() => [])) { if (d.isDirectory()) { if (!SKIP.test(d.name)) await walk(dir, `${pre}${d.name}/`, out); } else if (!NOISE.test(d.name)) out.push(pre + d.name); }
  return out;
}
// → { files: [경로], ignored: [경로], state: { 경로: 'new' | 'edit' } }
export async function codeTree(w) {
  if (w.plain) return { files: (await walk(w.path)).sort(), ignored: [], state: {} };
  const [all, ignored, st] = await Promise.all([git(w.path, 'ls-files', '-co', '--exclude-standard', '-z'), ignoredFiles(w.path), git(w.path, 'status', '--porcelain', '-z', '-uall', '--no-renames')]);
  const state = {}, gone = new Set();
  for (const s of split(st.out)) { const k = s.slice(0, 2), f = s.slice(3); if (k[1] === 'D' || k === 'D ') gone.add(f); else state[f] = k === '??' || k[0] === 'A' ? 'new' : 'edit'; }
  for (const f of split(st.out).filter(s => s.startsWith('??')).map(s => s.slice(3))) gone.delete(f); // 지웠다가 다시 만든 것
  return { files: [...new Set([...split(all.out).filter(f => !f.endsWith('/') && !gone.has(f) && !NOISE.test(f)), ...ignored])].sort(), ignored, state };
}

const hashOf = buf => createHash('sha1').update(buf).digest('hex');
function locate(w, path) {
  path = String(path ?? ''); const at = resolve(w.path, path), f = path && !path.includes('\0') && path.length < 4096 && real(at);
  if (!f) refuse('file.no.gone');
  if (!within(at, w.path) || !within(f, w.path)) refuse('err.codeOutside');
  for (const p of [relative(w.path, at), relative(w.path, f)]) if (p.split(sep).some(x => x.toLowerCase() === '.git')) refuse('err.codeOutside');
  const st = statSync(f); if (!st.isFile()) refuse(st.isDirectory() ? 'file.no.dir' : 'file.no.type');
  return { file: f, rel: relative(w.path, at), st };
}
// 원래 폴더의 것이고 git이 무시하지 않으면 보기만 한다
const locked = async (w, rel) => !!w.home && !w.plain && !(await ignoredFiles(w.path, `:(literal)${rel}`)).includes(rel);
function load({ file, st }) {
  if (st.size > MAX_IMG) refuse('file.no.big');
  const buf = readFileSync(file), img = imageKind(buf); if (img) return { kind: 'image', ext: img, buf };
  if (buf.length > MAX_TEXT) refuse('file.no.big');
  const raw = buf.toString('utf8'); if (buf.subarray(0, 8000).includes(0) || !Buffer.from(raw).equals(buf)) refuse('file.no.type'); // UTF-8이 아닌 글은 저장하면 깨진다
  const crlf = (raw.match(/\r\n/g) ?? []).length, mixed = !!crlf && crlf !== (raw.match(/\n/g) ?? []).length || /\r(?!\n)/.test(raw);
  return { kind: 'text', text: raw.replace(/\r\n?/g, '\n'), hash: hashOf(buf), crlf: !!crlf, mixed };
}
// had = 화면이 가진 것의 hash. 그대로면 글을 다시 보내지 않는다
export async function codeRead(w, path, had = '') {
  const at = locate(w, path), f = load(at); if (f.kind === 'image') return { ...f, path: at.rel };
  if (had && had === f.hash) return { same: true };
  return { kind: 'text', path: at.rel, text: f.text, hash: f.hash, ...((f.mixed || await locked(w, at.rel)) && { readOnly: f.mixed ? 'mixed' : 'home' }) };
}
function put(file, text, mode) {
  const tmp = join(dirname(file), `.${basename(file)}.lycao-${process.pid}-${Date.now()}`);
  try { writeFileSync(tmp, text, { mode: mode & 0o777, flag: 'wx' }); renameSync(tmp, file); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
// base·hash = 열 때의 글과 그 hash → { hash, text, merged? } 저장했다 | { parts, text, hash } 겹쳐서 저장하지 않았다 (text·hash = 지금 파일)
export async function codeSave(w, path, { text, base, hash } = {}) {
  if (typeof text !== 'string' || typeof base !== 'string' || typeof hash !== 'string') refuse('err.badRequest');
  if (Buffer.byteLength(text) > MAX_TEXT) refuse('file.no.big');
  const at = locate(w, path); if (await locked(w, at.rel)) refuse('err.codeHome');
  let now = load(at); if (now.kind !== 'text' || now.mixed) refuse('file.no.type');
  let out = text, parts = null;
  if (now.hash !== hash) { parts = await merge3(base, text, now.text); if (parts.some(p => p.t === 'both')) return { parts, text: now.text, hash: now.hash }; out = parts.flatMap(p => p.lines).join('\n'); }
  if (load(at).hash !== now.hash) return codeSave(w, path, { text, base, hash }); // 합치는 사이에 또 바뀌었다
  put(at.file, now.crlf ? out.replace(/\n/g, '\r\n') : out, at.st.mode);
  return { text: out, hash: hashOf(readFileSync(at.file)), ...(parts && { merged: true }) };
}

// ---------- 합치기 ----------
// base에서 b로 바뀐 곳들 → [{ s, e, bs, be }] 줄 번호는 0부터, 끝은 빼고
async function hunks(a, b) {
  const dir = mkdtempSync(join(tmpdir(), 'lycao-code-')); // 나만 읽는 폴더 (.env도 지나간다)
  try {
    const nl = t => t.split('\n').map(l => l + '\n').join(''); writeFileSync(join(dir, 'a'), nl(a), { mode: 0o600 }); writeFileSync(join(dir, 'b'), nl(b), { mode: 0o600 });
    const r = await git(dir, '-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--text', '--no-color', '-U0', 'a', 'b'); if (!r.ok) refuse('err.codeMerge');
    return [...r.out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(m => { const n = Number(m[2] ?? 1), k = Number(m[4] ?? 1), s = Number(m[1]) - (n ? 1 : 0), bs = Number(m[3]) - (k ? 1 : 0); return { s, e: s + n, bs, be: bs + k }; });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// → [{ t: 'same' | 'mine' | 'ai', lines, at? } | { t: 'both', mine, ai, mineAt, aiAt }] 맞닿은 것도 겹친 것으로 본다. 둘이 똑같이 바꿨으면 겹치지 않는다
export async function merge3(base, mine, ai) {
  const B = base.split('\n'), T = { mine: mine.split('\n'), ai: ai.split('\n') }, H = { mine: await hunks(base, mine), ai: await hunks(base, ai) }, out = [], off = { mine: 0, ai: 0 }; let at = 0;
  const same = to => { if (to > at) out.push({ t: 'same', lines: B.slice(at, to), at: at + off.mine + 1 }); at = Math.max(at, to); };
  while (H.mine.length || H.ai.length) {
    const s = Math.min(H.mine[0]?.s ?? Infinity, H.ai[0]?.s ?? Infinity), got = { mine: [], ai: [] }; let e = s;
    for (let more = true; more;) { more = false; for (const k of ['mine', 'ai']) while (H[k][0] && H[k][0].s <= e) { const h = H[k].shift(); got[k].push(h); e = Math.max(e, h.e); more = true; } }
    same(s);
    const side = k => { const from = s + off[k]; for (const h of got[k]) off[k] += (h.be - h.bs) - (h.e - h.s); return { lines: T[k].slice(from, e + off[k]), at: from + 1 }; }, m = side('mine'), a = side('ai');
    if (!got.ai.length || m.lines.join('\n') === a.lines.join('\n') && m.lines.length === a.lines.length) out.push({ t: got.ai.length ? 'same' : 'mine', ...m });
    else if (!got.mine.length) out.push({ t: 'ai', ...a });
    else out.push({ t: 'both', mine: m.lines, ai: a.lines, mineAt: m.at, aiAt: a.at });
    at = e;
  }
  same(B.length); return out;
}
