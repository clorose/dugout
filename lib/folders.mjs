// 작업 폴더 찾기. 웹 서버와 Discord 봇이 같이 쓴다.
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const HOME = homedir();
export const tilde = p => p === HOME || p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p;
export const untilde = p => p.replace(/^~(?=$|\/)/, HOME);
export const groupRoots = () => process.env.AI_DEBATE_PROJECTS?.split(',').map(s => untilde(s.trim())).filter(Boolean)
  ?? readdirSync(HOME).filter(n => /^\d\d_/.test(n)).map(n => join(HOME, n));
export const isDir = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
// 숫자 → 영어 → 한글 → 나머지 순, 같은 종류 안에서는 대소문자 무시
const kindOf = n => /^\d/.test(n) ? 0 : /^[a-z]/i.test(n) ? 1 : /^[\uac00-\ud7a3\u3131-\u318e]/.test(n) ? 2 : 3;
export const byName = (a, b) => kindOf(a) - kindOf(b) || a.localeCompare(b, 'ko', { sensitivity: 'base', numeric: true });
// 숨김 폴더와 빌드·패키지 폴더는 고를 일이 없어서 뺀다
const SKIP = new Set(['node_modules', 'venv', '.venv', '__pycache__', 'dist', 'build', 'target']);
export const subdirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && !SKIP.has(d.name) && (d.isDirectory() || (d.isSymbolicLink() && isDir(join(p, d.name))))).map(d => d.name).sort(byName); } catch { return []; } };

// 방을 만들 때 받는 작업 폴더: 홈 안의 실제로 있는 폴더만
export function checkCwd(raw) {
  const p = resolve(untilde(raw));
  if (p !== HOME && !p.startsWith(HOME + '/')) throw new Error(`홈 폴더 안의 폴더만 고를 수 있습니다: ${raw}`);
  if (!isDir(p)) throw new Error(`없는 폴더입니다: ${raw}`);
  return p;
}
