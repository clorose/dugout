// 열린 채팅이 없는 워크트리 치우기. 끝난 작업의 폴더가 쌓이지 않게, 지워도 잃을 것이 없는 것은 lycao가 저절로 지운다 (설정의 '안 쓰는 워크트리 자동 정리', tags.mjs의 TIMES.tree)
//   저절로 지우는 것: 커밋이 모두 기본 브랜치에 있고, 커밋 안 한 파일이 없고, 3일 넘게 쓰지 않았고, 어느 채팅·세션·프로그램도 그 폴더를 쓰지 않는 것. Orca나 AI가 만든 것도 같다
//   .gitignore로 숨긴 파일도 본다. 다시 만들 수 있는 것(node_modules 등)과 원래 폴더에 똑같이 있는 것이 아니면 남겨 둔다
//   폴더만 지운다. 브랜치와 커밋은 그대로다. 지운 것은 <ROOT>/swept-trees.json에 적어 워크트리 탭에 보인다
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ROOT } from './room.mjs';
import { idleWorktrees, mainOf } from './worktree.mjs';
import { cwds } from './move-trees.mjs';
import { timesOf } from './tags.mjs';
import { tt } from './i18n.mjs';

export const REST_MS = 3 * 864e5;
const KEEP = 30, FILE = () => join(ROOT, 'swept-trees.json');
const git = (cwd, ...a) => new Promise(done => execFile('git', ['--no-optional-locks', '-C', cwd, ...a], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 }, (e, out, err) => done({ ok: !e, out: String(out ?? ''), err: String(err ?? '').trim() || e?.message })));
const real = p => { try { return realpathSync(p); } catch { return p; } }, inside = (p, dir) => p === dir || p.startsWith(dir + '/');
export function sweptTrees(repo = null) { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? repo ? l.filter(x => x.repo === real(repo)) : l : []; } catch { return []; } }
function note(x) { writeFileSync(FILE() + '.tmp', JSON.stringify([x, ...sweptTrees()].slice(0, KEEP)), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }

// 다시 만들 수 있는 것
const MADE = /^(node_modules|test-results|playwright-report|coverage|dist|build|out|target|\.next|\.nuxt|\.turbo|\.cache|\.vite|\.parcel-cache|\.pytest_cache|__pycache__|\.DS_Store|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/;
const same = (a, b) => { try { const x = statSync(a), y = statSync(b); return x.isFile() && y.isFile() && x.size === y.size && readFileSync(a).equals(readFileSync(b)); } catch { return false; } };
async function hiddenLeft(path, home) { // .gitignore로 숨은 것 중 여기에만 있는 것
  const r = await git(path, 'status', '--porcelain', '-z', '--ignored'); if (!r.ok) return null;
  return r.out.split('\0').filter(s => s.startsWith('!! ')).map(s => s.slice(3).replace(/\/$/, '')).filter(f => !f.split('/').some(d => MADE.test(d)) && !same(join(path, f), join(home, f)));
}
async function lastUsed(path) { // 커밋하거나 브랜치를 바꾼 때, 폴더에 무언가 생기거나 없어진 때
  const g = (await git(path, 'rev-parse', '--absolute-git-dir')).out.trim(); if (!g) return Infinity;
  return Math.max(...[path, join(g, 'HEAD'), join(g, 'logs/HEAD')].map(p => { try { return statSync(p).mtimeMs; } catch { return 0; } }));
}
// 채팅이 일하는 폴더 전부. 오래 조용해서 목록에서 빠진 채팅도 본다. 하나라도 못 읽으면 지우지 않게 던진다
export async function roomFolders() {
  const out = [];
  for (const d of await readdir(ROOT, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue; let st; try { st = JSON.parse(await readFile(join(ROOT, d.name, 'state.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    out.push(st.cwd, st.worktree?.path, st.workspace?.src, st.split?.home);
  }
  return out.filter(p => typeof p === 'string');
}
async function drop(home, w, force) {
  if (w.gone) force = true; // 파일이 사라진 것은 git에 다 있다. git은 바뀐 것으로 보고 거절한다
  const r = await git(home, 'worktree', 'remove', ...(force ? ['--force'] : []), w.path); if (!r.ok) throw new Error(r.err);
}
// 프로젝트 폴더들에서 치울 것을 치운다 → 지운 것. open = 열린 채팅과 세션의 폴더
export async function sweepTrees(folders, { open = [], now = Date.now(), inUse = cwds } = {}) {
  if (!timesOf().tree) return [];
  const homes = [...new Set(folders.filter(f => existsSync(f)).map(f => real(mainOf(f))))], used = [...open, ...await roomFolders()], done = []; let busy;
  for (const home of homes) for (const w of await idleWorktrees(home, used)) try {
    if (w.locked || !w.base || w.commits || (w.files && !w.gone)) continue;
    if (now - await lastUsed(w.path) < REST_MS) continue;
    const left = await hiddenLeft(w.path, home); if (!left || left.length) continue;
    busy ??= await inUse(); if (!busy) return done; const at = real(w.path); if (busy.some(c => inside(c, at))) continue;
    await drop(home, w, false); const x = { repo: home, path: w.path, branch: w.branch, head: w.head, at: now }; note(x); done.push(x);
  } catch (e) { console.error(`${w.path}: ${e.message}`); }
  return done;
}
// 사용자가 줄에서 지운 것. 남은 변경이 있어도 지운다. 브랜치가 없는 커밋은 브랜치를 붙여 남긴다
export async function removeTree(folder, path, open = []) {
  const home = real(mainOf(folder)), w = (await idleWorktrees(home, [...open, ...await roomFolders()])).find(x => real(x.path) === real(path)); if (!w) throw new Error(tt('err.treeGone'));
  if (w.locked) throw new Error(tt('err.treeLocked'));
  const busy = await cwds(); if (busy?.some(c => inside(c, real(w.path)))) throw new Error(tt('err.treeBusy'));
  let branch = w.branch; if (!branch && w.commits) { branch = `${basename(w.path)}-${w.head}`.replace(/[^\w./-]+/g, '-'); const r = await git(home, 'branch', branch, w.head); if (!r.ok) throw new Error(r.err); }
  await drop(home, w, true); return { ok: true, branch };
}
