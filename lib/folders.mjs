// 작업 폴더 찾기. 웹 서버와 Discord 봇이 같이 쓴다.
import { readdirSync, statSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { tt } from './i18n.mjs';

const HOME = homedir();
export const tilde = p => p === HOME || p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p;
export const untilde = p => p.replace(/^~(?=$|\/)/, HOME);
export const groupRoots = () => (process.env.DUGOUT_PROJECTS ?? process.env.AI_DEBATE_PROJECTS)?.split(',').map(s => untilde(s.trim())).filter(Boolean)
  ?? readdirSync(HOME).filter(n => /^\d\d_/.test(n)).map(n => join(HOME, n));
export const isDir = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
// 숫자 → 영어 → 한글 → 나머지 순, 같은 종류 안에서는 대소문자 무시
const kindOf = n => /^\d/.test(n) ? 0 : /^[a-z]/i.test(n) ? 1 : /^[\uac00-\ud7a3\u3131-\u318e]/.test(n) ? 2 : 3;
export const byName = (a, b) => kindOf(a) - kindOf(b) || a.localeCompare(b, 'ko', { sensitivity: 'base', numeric: true });
// 숨김 폴더와 빌드·패키지 폴더는 고를 일이 없어서 뺀다
const SKIP = new Set(['node_modules', 'venv', '.venv', '__pycache__', 'dist', 'build', 'target']);
export const subdirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && !SKIP.has(d.name) && (d.isDirectory() || (d.isSymbolicLink() && isDir(join(p, d.name))))).map(d => d.name).sort(byName); } catch { return []; } };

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

// ---------- 프로젝트 후보 (Discord 채널 이름으로 작업 폴더 찾기) ----------
// 폴더 정리 방식은 사람마다 달라서 여러 곳에서 모은다.
//   1. 번호 폴더와 그 바로 아래 (~/10_AI, ~/20_Dev/…). DUGOUT_PROJECTS로 바꿀 수 있다
//   2. 홈 아래 3단계까지의 git 저장소 (~/projects/foo, ~/code/work/bar …)
//   3. 전에 토론·작업에 쓴 폴더 (recent)
// 1분 동안 기억한다 (메시지마다 홈을 훑지 않게)
const SCAN_SKIP = new Set([...SKIP, 'Library', 'Applications', 'Pictures', 'Music', 'Movies', 'Public']);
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
let cached = null;
export function projectFolders(recent = []) {
  if (!cached || Date.now() - cached.at > 60_000) {
    const numbered = groupRoots().filter(isDir).flatMap(r => [r, ...subdirs(r).map(n => join(r, n))]);
    cached = { at: Date.now(), list: [...numbered, ...gitRepos(HOME, 3, [])] };
  }
  const seen = new Set(), out = [];
  for (const p of [...cached.list, ...recent.filter(isDir)]) {
    let real; try { real = realpathSync(p); } catch { continue; }
    if (!seen.has(real)) { seen.add(real); out.push(p); }
  }
  return out;
}
