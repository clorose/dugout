// 삭제한 방과 버린 파일(lib/home-files.mjs)의 휴지통(~/.lycao/.trash/) 관리: 목록, 복구, 영구 삭제, 30일 자동 정리.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT, loadState, lockHolder } from './room.mjs';
import { tt } from './i18n.mjs';
import { loadTitles } from './titles.mjs';
import { restoreFiles, trashedFile, trashedFiles, trashedList } from './home-files.mjs';

export const TRASH_DAYS = 30;
const DAY_MS = 864e5;
const safeId = id => typeof id === 'string' && id !== '.' && id !== '..' && /^[\p{L}\p{N}._-]+$/u.test(id) && !id.includes('..');

export const trashDir = (root = ROOT) => join(root, '.trash');

export function purgeTrash(root = ROOT, now = Date.now()) {
  const dir = trashDir(root);
  let names = [];
  try { names = readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const n of names) {
    const d = join(dir, n);
    let at = NaN;
    try { at = Number(readFileSync(join(d, 'deleted-at'), 'utf8').trim()); } catch {}
    if (!Number.isFinite(at) || at <= 0) {
      try { at = statSync(d).mtimeMs; } catch { continue; }
    }
    if (now - at > TRASH_DAYS * DAY_MS) {
      rmSync(d, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

export async function trashRoom(id, root = ROOT) {
  if (!safeId(id)) throw new Error(tt('err.badRoomId'));
  const dir = join(root, id);
  if (!existsSync(dir)) throw new Error(tt('err.roomNotFound'));
  const pid = lockHolder(dir);
  if (pid) { // 토론 중이면 멈추고 프로세스가 끝날 때까지 기다린다 (끝나면서 기록을 쓰므로)
    try { process.kill(pid, 'SIGINT'); } catch {}
    for (let i = 0; i < 50 && lockHolder(dir); i++) await new Promise(r => setTimeout(r, 200));
    if (lockHolder(dir)) throw new Error(tt('err.runnerWontStop'));
  }
  const tdir = trashDir(root);
  mkdirSync(tdir, { recursive: true });
  let dest = join(tdir, id);
  for (let i = 2; existsSync(dest); i++) dest = join(tdir, `${id}-${i}`);
  renameSync(dir, dest);
  writeFileSync(join(dest, 'deleted-at'), String(Date.now()));
  try { unlinkSync(join(root, '.index', id)); } catch {}
  return { ok: true, id: basename(dest) };
}

export function listTrash(root = ROOT, now = Date.now()) {
  const dir = trashDir(root);
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  const items = [], titles = loadTitles(root);
  for (const id of names) {
    const d = join(dir, id);
    let st;
    try { st = statSync(d); } catch { continue; }
    if (!st.isDirectory()) continue;
    let deletedAt;
    try { deletedAt = Number(readFileSync(join(d, 'deleted-at'), 'utf8')) || st.mtimeMs; }
    catch { deletedAt = st.mtimeMs; }
    const left = { deletedAt, expiresAt: deletedAt + TRASH_DAYS * DAY_MS, daysLeft: Math.max(0, Math.ceil((deletedAt + TRASH_DAYS * DAY_MS - now) / DAY_MS)) };
    const f = trashedFiles(d); if (f) { const l = f.list.map(x => x.file); items.push({ id, title: l[0], files: l.length, projectName: f.project, cwd: f.top, members: [], ...left }); continue; } // 버린 파일 (lib/home-files.mjs)
    const state = loadState(d);
    const cwd = state?.cwd && state.cwd !== join(root, id) && state.cwd !== d ? state.cwd : null;
    const projectName = cwd ? basename(cwd) : null;
    items.push({
      id,
      title: titles[id]?.title || state?.title || id,
      mode: state?.mode || 'debate',
      projectName,
      cwd,
      members: (state?.members ?? []).map(m => ({ id: m.id, cli: m.cli, label: m.label })),
      ...left,
    });
  }
  return items.sort((a, b) => b.deletedAt - a.deletedAt);
}

// 눌러서 보기. 버린 파일은 목록과 내용, 삭제한 채팅의 대화는 lib/past.mjs가 읽는다
const filesIn = (id, root) => { const d = safeId(id) ? join(trashDir(root), id) : null; if (!d || !trashedFiles(d)) throw new Error(tt('err.notInTrash')); return d; };
export const viewTrash = (id, opts, root = ROOT) => trashedList(filesIn(id, root), opts);
export const readTrash = (id, path, from, root = ROOT) => trashedFile(filesIn(id, root), path, from);

export function restoreTrash(id, root = ROOT) {
  if (!safeId(id)) throw new Error(tt('err.badTrashId'));
  const src = join(trashDir(root), id);
  if (!existsSync(src)) throw new Error(tt('err.notInTrash'));
  if (trashedFiles(src)) return restoreFiles(src);
  let destId = id;
  let dest = join(root, destId);
  for (let i = 2; existsSync(dest); i++) {
    destId = `${id}-${i}`;
    dest = join(root, destId);
  }
  try { unlinkSync(join(src, 'deleted-at')); } catch {}
  renameSync(src, dest);
  try {
    mkdirSync(join(root, '.index'), { recursive: true });
    writeFileSync(join(root, '.index', destId), '');
  } catch {}
  return { ok: true, id: destId };
}

export function deleteTrash(id, root = ROOT) {
  if (!safeId(id)) throw new Error(tt('err.badTrashId'));
  const target = join(trashDir(root), id);
  if (!existsSync(target)) throw new Error(tt('err.notInTrash'));
  rmSync(target, { recursive: true, force: true });
  return { ok: true, id };
}

export function emptyTrash(root = ROOT) {
  const dir = trashDir(root);
  let names = [];
  try { names = readdirSync(dir); } catch { return { ok: true, removed: 0 }; }
  let removed = 0;
  for (const n of names) {
    rmSync(join(dir, n), { recursive: true, force: true });
    removed++;
  }
  return { ok: true, removed };
}
