// 프로젝트 화면의 코드 탭: 원래 폴더와 워크트리의 파일을 보고 간단히 고친다. 화면은 ui/app/code.js
//   폴더는 그 프로젝트의 것만(codeFolders), 파일은 그 폴더 안의 것만 연다. 심볼릭 링크로 밖을 가리키는 것과 .git은 열지 않는다
//   git이 무시하는 폴더(node_modules 등)는 숨기고, 무시하는 파일(.env 등)은 보인다
//   원래 폴더에서는 git이 관리하는 파일을 고치지 않는다(보기만). 기본 브랜치에 커밋 안 한 변경이 섞여 머지가 막히기 때문이다. 무시하는 파일은 거기서도 고친다
//   연 뒤에 AI가 바꾼 파일은 덮어쓰지 않는다. 겹치지 않으면 합쳐 저장하고, 겹치면 저장하지 않고 겹친 곳을 돌려준다
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { opendir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { imageKind } from './visuals.mjs';
import { timesOf } from './tags.mjs';
import { tt } from './i18n.mjs';

const MAX_TEXT = 1 << 20, MAX_IMG = 10 << 20, NOISE = /(^|\/)\.DS_Store$/;
const git = (cwd, ...a) => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, ...a], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1 << 28 }, (e, out) => done({ ok: !e || e.code === 1, code: e ? e.code : 0, out: String(out ?? '') })));
const real = p => { try { return realpathSync(p); } catch { return null; } }, within = (p, dir) => p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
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
// ---------- 목록 ----------
// 파일이 아무리 많아도 전체 목록을 만들지 않는다. 펼친 폴더만 읽고(codeList), 수정한 파일은 따로 묻고(codeChanges), 찾을 때는 찾는 대로 흘려보낸다(codeFind)
const DIR_MAX = 5000, EDIT_MAX = 2000, NAME_MAX = 200, lit = f => `:(literal)${f}`;
// LC_ALL=C: 맥의 기본 git은 UTF-8로 두면 글자를 찾는 것이 열 배 넘게 느리다. 한글은 그대로 찾고, É와 é는 다른 글자로 본다
// 글을 받는 대로 sep로 나눠 take에 준다. take가 false를 주거나 signal이 오면 바로 끈다 → 끝까지 봤는지
const pour = (cwd, args, sep, take, { signal, input } = {}) => new Promise(done => {
  if (signal?.aborted) return done(false);
  const p = spawn('git', ['--no-optional-locks', '-C', cwd, ...args], { stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C' } }), stop = () => { cut = true; p.kill(); }; let left = '', cut = false;
  p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { if (cut) return; const l = (left + d).split(sep); left = l.pop(); for (const x of l) if (take(x) === false) return stop(); });
  if (input != null) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  signal?.addEventListener('abort', stop, { once: true }); p.on('error', () => done(false)); p.on('close', () => { signal?.removeEventListener('abort', stop); done(!cut); });
});
// 준 경로 가운데 git이 무시하는 것. 관리하는 파일은 규칙에 걸려도 무시하는 것이 아니다. 그것까지 보려면 git의 목록을 다 읽어야 하므로 걸린 것만 다시 묻는다
async function ignoredOf(dir, paths) {
  const ask = async (list, ...o) => { const out = []; if (list.length) await pour(dir, ['check-ignore', '-z', '--stdin', ...o], '\0', f => void out.push(f), { input: list.map(f => `./${f}\0`).join('') }); return out.map(f => f.replace(/^\.\//, '')); };
  return new Set(await ask(await ask(paths, '--no-index')));
}
// git이 아닌 폴더에서 들어가지 않는 곳. 다시 만들 수 있는 폴더다
const SKIP = /^(?:\.git|node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|\.venv|__pycache__)$/;
async function* walk(dir, pre = '') {
  const subs = []; try { for await (const d of await opendir(join(dir, pre))) { if (d.isDirectory()) { if (!SKIP.test(d.name)) subs.push(d.name); } else if (!NOISE.test(d.name)) yield pre + d.name; } } catch { /* 못 여는 폴더 */ }
  for (const s of subs) yield* walk(dir, `${pre}${s}/`);
}
// 폴더 하나의 바로 아래 → { dirs: [이름], files: [이름], ignored: [이름], more }
export async function codeList(w, path = '') {
  const at = path ? locate(w, path, true).file : w.path, pre = path ? `${relative(w.path, resolve(w.path, path))}/` : '', dirs = [], files = []; let more = false;
  for await (const d of await opendir(at)) { if (d.name.toLowerCase() === '.git' || NOISE.test(d.name) || w.plain && d.isDirectory() && SKIP.test(d.name)) continue; if (dirs.length + files.length >= DIR_MAX) { more = true; break; } (d.isDirectory() ? dirs : files).push(d.name); }
  const no = w.plain ? new Set() : await ignoredOf(w.path, [...dirs, ...files].map(f => pre + f)), by = (a, b) => a.localeCompare(b);
  return { dirs: dirs.filter(d => !no.has(pre + d)).sort(by), files: files.sort(by), ignored: files.filter(f => no.has(pre + f)), more };
}
// 커밋하지 않은 것 → { state: { 경로: 'new' | 'edit' }, more }
export async function codeChanges(w, { signal } = {}) {
  const state = {}; let n = 0; if (w.plain) return { state, more: false };
  const all = await pour(w.path, ['status', '--porcelain', '-z', '-uall', '--no-renames'], '\0', s => { const k = s.slice(0, 2), f = s.slice(3); if (k[1] === 'D' || k === 'D ' || NOISE.test(f) || f.endsWith('/')) return; if (n >= EDIT_MAX) return false; n++; state[f] = k === '??' || k[0] === 'A' ? 'new' : 'edit'; }, { signal });
  return { state, more: !all };
}

// ---------- 검색 ----------
// 색인을 만들어 두지 않고 찾을 때만 git을 돌린다. AI가 계속 고치므로 색인은 금방 틀리고, 고칠 때마다 다시 만들면 더 느리다
const HITS = 300, PER_FILE = 20 /* 파일 하나에서 */, CHUNK = 500, AROUND = 40, TAIL = 160;
// 이름: 거르는 것도 git이 한다. 관리하는 것, 새로 만든 것, 무시하는 것 차례로 본다
async function findNames(w, q, send, signal) {
  const seen = new Set(); let more = false; const low = q.toLowerCase(), add = f => { if (f.endsWith('/') || NOISE.test(f) || seen.has(f)) return; if (seen.size >= NAME_MAX) { more = true; return false; } if (!lstatSync(join(w.path, f), { throwIfNoEntry: false })) return; seen.add(f); send({ name: f }); };
  if (w.plain) { for await (const f of walk(w.path)) if (signal?.aborted || f.toLowerCase().includes(low) && add(f) === false) break; }
  else for (const o of [['-c'], ['-o', '--exclude-standard'], ['-oi', '--exclude-standard', '--directory']]) if (!more && !signal?.aborted) await pour(w.path, ['ls-files', '-z', ...o, '--', `:(icase)*${q.replace(/[\\*?[\]]/g, '\\$&')}*`], '\0', add, { signal });
  return more;
}
// 한 파일에서 너무 많이 찾지 않게 한다. 맥의 기본 git은 한 파일에 결과가 많을수록 급하게 느려진다. 2.38보다 오래된 git에는 -m이 없다
let capped = null; const cap = () => capped ??= new Promise(done => execFile('git', ['--version'], (e, out) => { const [, a, b] = String(out).match(/(\d+)\.(\d+)/) ?? [0, 0, 0]; done(a > 2 || a == 2 && b >= 38 ? [`-m${PER_FILE + 1}`] : []); }));
// 내용: 파일 하나를 다 볼 때마다 { file, lines: [{ n, pre, hit, post }], rest }를 보낸다. rest = 그 파일에 더 있다
async function findText(w, q, only, send, signal) {
  const low = q.toLowerCase(); let n = 0, more = false, f = null; const flush = () => { if (f) send({ text: f }); f = null; };
  const take = s => {
    const a = s.indexOf('\0'), b = s.indexOf('\0', a + 1); if (a < 1 || b < 0) return; const file = s.slice(0, a); if (NOISE.test(file)) return;
    if (f?.file !== file) { flush(); if (n >= HITS) { more = true; return false; } f = { file, lines: [], rest: 0 }; }
    if (f.lines.length >= PER_FILE) return void (f.rest = 1); if (n >= HITS) { more = true; return false; }
    const text = s.slice(b + 1).replace(/\r$/, ''), i = Math.max(0, text.toLowerCase().indexOf(low)), from = i > AROUND ? i - AROUND : 0; n++;
    f.lines.push({ n: Number(s.slice(a + 1, b)), pre: (from ? '…' : '') + text.slice(from, i).replace(/^\s+/, ''), hit: text.slice(i, i + q.length), post: text.slice(i + q.length, i + q.length + TAIL) });
  };
  const grep = async (opts, paths) => { if (!more && !signal?.aborted) await pour(w.path, ['grep', '-nzIFi', '--no-color', '--no-column', '--no-heading', '--no-break', '--full-name', ...await cap(), ...opts, '-e', q, '--', ...paths], '\n', take, { signal }); flush(); };
  let part = []; const some = async () => { const p = part; part = []; if (p.length) await grep(['--no-index'], p.map(lit)); };
  if (w.plain) { for await (const x of walk(w.path)) { if (more || signal?.aborted) break; part.push(x); if (part.length >= CHUNK) await some(); } await some(); }
  else if (only) { const e = Object.keys((await codeChanges(w, { signal })).state); for (let i = 0; i < e.length; i += CHUNK) { part = e.slice(i, i + CHUNK); await some(); } }
  else { await grep(['--untracked'], []); const no = []; if (!more) await pour(w.path, ['ls-files', '-oi', '--exclude-standard', '--directory', '-z'], '\0', x => { if (!x.endsWith('/') && !NOISE.test(x)) no.push(x); return no.length < 20 * CHUNK; }, { signal }); for (let i = 0; i < no.length; i += CHUNK) { part = no.slice(i, i + CHUNK); await some(); } }
  return more;
}
// 찾는 대로 send에 준다: { name } · { text } · { namesDone, more } · { textDone, more }. 파일 목록에 보이는 것만, 대소문자는 가리지 않고 찾는다. only = 수정한 파일만(이름은 화면이 찾는다)
export async function codeFind(w, q, send, { only = false, signal } = {}) {
  q = String(q ?? '').slice(0, 200); if (!q.trim() || /[\n\0]/.test(q)) return;
  await Promise.all([only ? null : findNames(w, q, send, signal).then(more => send({ namesDone: true, more })), findText(w, q, only, send, signal).then(more => send({ textDone: true, more }))]);
}

const hashOf = buf => createHash('sha1').update(buf).digest('hex');
function locate(w, path, dir = false) {
  path = String(path ?? ''); const at = resolve(w.path, path), f = path && !path.includes('\0') && path.length < 4096 && real(at);
  if (!f) refuse('file.no.gone');
  if (!within(at, w.path) || !within(f, w.path)) refuse('err.codeOutside');
  for (const p of [relative(w.path, at), relative(w.path, f)]) if (p.split(sep).some(x => x.toLowerCase() === '.git')) refuse('err.codeOutside');
  const st = statSync(f); if (dir ? !st.isDirectory() : !st.isFile()) refuse(st.isDirectory() ? 'file.no.dir' : 'file.no.type');
  return { file: f, rel: relative(w.path, at), st };
}
// 원래 폴더의 것이고 git이 무시하지 않으면 보기만 한다
const locked = async (w, rel) => !!w.home && !w.plain && !(await ignoredOf(w.path, [rel])).has(rel);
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
