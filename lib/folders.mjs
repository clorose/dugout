// 작업 폴더 찾기. 웹 서버와 Discord 봇이 같이 쓴다.
import { readdirSync, readFileSync, writeFileSync, renameSync, mkdirSync, statSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { tt } from './i18n.mjs';
import { ROOT } from './root.mjs';

const HOME = homedir();
export const tilde = p => p === HOME || p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p;
export const untilde = p => p.replace(/^~(?=$|\/)/, HOME);

// ---------- 등록한 프로젝트 폴더 ----------
// 프로젝트를 모아 둔 폴더는 사용자가 등록한다. 등록하지 않은 곳은 훑지 않는다.
//   <ROOT>/.env 의 LYCAO_PROJECTS=~/code,~/work (웹의 [폴더 등록]도 같은 줄을 고친다. 옛 이름 DUGGLE_PROJECTS로 적힌 줄은 그 이름 그대로 둔다)
//   환경 변수(LYCAO_PROJECTS, 옛 이름 DUGGLE_PROJECTS·DUGOUT_PROJECTS·AI_DEBATE_PROJECTS)를 주고 켜면 그것이 이긴다. 그때는 화면에서 바꿀 수 없다
const KEY = 'LYCAO_PROJECTS', ENV_FILE = join(ROOT, '.env'), LINE = /^[ \t]*(?:export[ \t]+)?(LYCAO|DUGGLE)_PROJECTS[ \t]*=(.*)$/m;
const envText = () => { try { return readFileSync(ENV_FILE, 'utf8'); } catch { return null; } };
const envList = () => process.env[KEY] ?? process.env.DUGOUT_PROJECTS ?? process.env.AI_DEBATE_PROJECTS;
const split = v => [...new Set(String(v ?? '').split(',').map(s => untilde(s.trim()).replace(/(?<=.)\/+$/, '')).filter(Boolean))];
const fileList = () => { const v = envText()?.match(LINE)?.[2].trim() ?? ''; return split(v.replace(/^(["'])(.*)\1$/, '$2')); };
export const groupRoots = () => envList() != null ? split(envList()) : fileList();
export const rootsLocked = () => envList() != null;
function writeRoots(list) {
  const old = envText(), line = `${old?.match(LINE)?.[1] ?? 'LYCAO'}_PROJECTS=${list.map(tilde).join(',')}`;
  const text = old == null ? `# ${tt('cwd.envNote')}\n${line}\n` : LINE.test(old) ? old.replace(LINE, () => line) : `${old}${old && !old.endsWith('\n') ? '\n' : ''}${line}\n`;
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(ENV_FILE + '.tmp', text, { mode: 0o600 }); renameSync(ENV_FILE + '.tmp', ENV_FILE);
}
export function addRoot(raw) {
  if (rootsLocked()) throw new Error(tt('err.rootsLocked'));
  const p = checkCwd(raw);
  if (p === HOME) throw new Error(tt('err.rootIsHome')); // 홈을 통째로 훑지 않는다
  if (/[,\r\n"']/.test(p)) throw new Error(tt('err.rootBadName'));
  const cur = fileList();
  if (!cur.includes(p)) writeRoots([...cur, p]);
}
// 목록에서만 뺀다. 폴더는 건드리지 않는다 (이미 없어진 폴더도 뺄 수 있다)
export function removeRoot(raw) {
  if (rootsLocked()) throw new Error(tt('err.rootsLocked'));
  const p = untilde(String(raw ?? ''));
  writeRoots(fileList().filter(x => x !== p));
}
// 켤 때 한 번: 등록 줄이 없으면 만든다. 전부터 쓰던 사람은 자동으로 나오던 번호 폴더(~/20_Dev …)를 옮겨 적어 화면이 그대로 나오게 한다.
// 처음 쓰는 사람은 빈 줄로 시작한다
export function initRoots() {
  if (rootsLocked() || LINE.test(envText() ?? '')) return;
  const used = ['.index', 'folders.json', 'project-order.json'].some(n => existsSync(join(ROOT, n)));
  try { writeRoots(used ? readdirSync(HOME).filter(n => /^\d\d_/.test(n)).map(n => join(HOME, n)).filter(isDir) : []); } catch {} // 못 적어도 켜지기는 한다
}
export const isDir = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
// 숫자 → 영어 → 한글 → 나머지 순, 같은 종류 안에서는 대소문자 무시
const kindOf = n => /^\d/.test(n) ? 0 : /^[a-z]/i.test(n) ? 1 : /^[\uac00-\ud7a3\u3131-\u318e]/.test(n) ? 2 : 3;
export const byName = (a, b) => kindOf(a) - kindOf(b) || a.localeCompare(b, 'ko', { sensitivity: 'base', numeric: true });
// 숨김 폴더와 빌드·패키지 폴더는 고를 일이 없어서 뺀다
const SKIP = new Set(['node_modules', 'venv', '.venv', '__pycache__', 'dist', 'build', 'target']);
export const subdirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && !SKIP.has(d.name) && (d.isDirectory() || (d.isSymbolicLink() && isDir(join(p, d.name))))).map(d => d.name).sort(byName); } catch { return []; } };

// macOS가 접근 허용을 묻는 폴더. 사용자가 직접 들어가기 전에는 안을 보지 않는다
export const ASKS = new Set(['Desktop', 'Documents', 'Downloads'].map(n => join(HOME, n)));

// 방을 만들 때 받는 작업 폴더: 홈 안의 실제로 있는 폴더만 (빈 값·상대 경로·홈 밖 심볼릭 링크 거절)
export function checkCwd(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || (!s.startsWith('/') && s !== '~' && !s.startsWith('~/'))) throw new Error(tt('err.folderOutsideHome', { path: raw }));
  const p = resolve(untilde(s));
  if (p !== HOME && !p.startsWith(HOME + '/')) throw new Error(tt('err.folderOutsideHome', { path: raw }));
  if (!isDir(p)) throw new Error(tt('err.folderMissing', { path: raw }));
  const realHome = realpathSync(HOME), realP = realpathSync(p);
  if (realP !== realHome && !realP.startsWith(realHome + '/')) throw new Error(tt('err.folderOutsideHome', { path: raw }));
  return p;
}

// 새 폴더를 만든다. at = 넣을 폴더(홈 안), git = git 저장소로 만들지 → 만든 경로. git이 안 되면 만든 폴더도 치운다
export function makeFolder({ at, name, git = false } = {}) {
  const dir = checkCwd(at), n = typeof name === 'string' ? name.normalize('NFC').trim() : '';
  if (!n) throw new Error(tt('err.folderNoName'));
  if (/[/\\:\0-\x1f]/.test(n) || n.startsWith('.') || Buffer.byteLength(n) > 200) throw new Error(tt('err.folderBadName'));
  const p = join(dir, n); try { mkdirSync(p); } catch (e) { throw new Error(e.code === 'EEXIST' ? tt('err.folderExists') : tt('err.folderMake', { msg: e.message })); }
  if (git) try { execFileSync('git', ['init', '-q', p], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000 }); } catch (e) { rmSync(p, { recursive: true, force: true }); throw new Error(tt('err.folderMake', { msg: String(e.stderr || e.message).trim() })); }
  cached = null; return p;
}

// ---------- 프로젝트 후보 (Discord 채널 이름으로 작업 폴더 찾기) ----------
//   1. 등록한 폴더와 그 바로 아래. 등록한 폴더가 저장소 하나면 그것만
//   2. 등록한 폴더 아래 3단계까지의 git 저장소
//   3. 전에 토론·작업에 쓴 폴더 (recent)
// 1분 동안 기억한다 (메시지마다 훑지 않게). 등록한 폴더가 바뀌면 바로 다시 훑는다
export const SCAN_SKIP = new Set([...SKIP, 'Library', 'Applications', 'Pictures', 'Music', 'Movies', 'Public']);
function gitRepos(dir, depth, out) {
  let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of entries) {
    if (d.name.startsWith('.') || SCAN_SKIP.has(d.name) || !(d.isDirectory() || (d.isSymbolicLink() && isDir(join(dir, d.name))))) continue;
    const p = join(dir, d.name);
    if (existsSync(join(p, '.git'))) out.push(p);
    else if (depth > 1) gitRepos(p, depth - 1, out);
  }
  return out;
}
const isRepo = p => existsSync(join(p, '.git'));
// 등록한 폴더 하나에서 고를 폴더: { top: 바로 아래, deep: 더 안쪽의 저장소 }
export function under(root) {
  if (isRepo(root)) return { top: [root], deep: [] };
  const top = subdirs(root).map(n => join(root, n));
  return { top, deep: gitRepos(root, 3, []).filter(p => !top.includes(p)).sort((a, b) => byName(a, b)) };
}
let cached = null;
export function projectFolders(recent = []) {
  const roots = groupRoots(), key = roots.join('\n');
  if (!cached || cached.key !== key || Date.now() - cached.at > 60_000) {
    cached = { key, at: Date.now(), list: roots.filter(isDir).flatMap(r => { const u = under(r); return [r, ...u.top, ...u.deep]; }) };
  }
  const seen = new Set(), out = [];
  for (const p of [...cached.list, ...recent.filter(isDir)]) {
    let real; try { real = realpathSync(p); } catch { continue; }
    if (!seen.has(real)) { seen.add(real); out.push(p); }
  }
  return out;
}
