// 토론용 작업 폴더: 고른 파일만 복사해 놓고 참가자 모두가 거기서 읽고 고치며 토론한다. 원래 폴더는 사용자가 가져오기를 눌러야 바뀐다.
//   만들기: <방>/files 에 복사하고, 처음 모습을 <방>/files.base 에 남긴다 (무엇이 바뀌었는지, 그사이 원래 파일이 바뀌었는지 비교용)
//   고르기: 토론이 끝나면 의장이 가져갈 파일을 고른다 (pick). 옮기는 것은 AI가 아니라 여기서 한다
//   가져오기: 고른 파일만 원래 폴더에 쓰고 폴더를 치운다 / 버리기: 그냥 치운다. 둘 다 방은 원래 폴더를 읽는 토론으로 돌아간다
// state.workspace = { src: 원래 폴더, path, base, files: 복사한 파일, pick: null(아직 안 고름) | [파일], done?: 'taken' | 'discarded' }
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { saveState } from './room.mjs';
import { tt } from './i18n.mjs';

const MAX_FILES = 200, MAX_BYTES = 20 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__']);
// 비밀값이 들어 있을 파일은 고르더라도 복사하지 않는다 (참가자 모두가 읽는 폴더다)
const SECRET = f => /(^|\/)(\.env(\.(?!example$|sample$)[^/]*)?|\.discord|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa))(\/|$)|\.(key|pem|p12|pfx|keystore)$|(^|\/)[^/]*(credential|secret)[^/]*\.(json|ya?ml|toml|ini|txt)$/i.test(f);

function walk(root, sub = '') {
  const out = [];
  for (const e of readdirSync(join(root, sub), { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const f = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, f)); else if (e.isFile()) out.push(f); // 링크는 폴더 밖을 가리킬 수 있어서 뺀다
  }
  return out;
}
const inside = (p, root) => p === root || p.startsWith(root + sep);
// 폴더를 고르면 그 안의 파일로 푼다. git 저장소면 무시하는 파일(빌드 결과 등)은 뺀다
function filesIn(cwd, dir) {
  const r = spawnSync('git', ['-C', cwd, 'ls-files', '-z', '-co', '--exclude-standard', '--', dir], { encoding: 'utf8' });
  return r.status === 0 && r.stdout ? r.stdout.split('\0').filter(Boolean) : walk(join(cwd, dir)).map(f => dir === '.' ? f : `${dir}/${f}`);
}

// 고른 경로를 확인한다 → { files: 복사할 파일, skipped: [{ file, why }] }
export function checkFiles(cwd, list) {
  const files = [], skipped = [], seen = new Set(), root = realpathSync(cwd);
  let bytes = 0;
  const no = (file, why) => skipped.push({ file, why });
  for (const raw of Array.isArray(list) ? list : []) {
    let name = String(raw ?? '').trim().normalize('NFC');
    if (!name) continue;
    if (isAbsolute(name)) name = relative(inside(name, cwd) ? cwd : root, name) || '.';
    name = normalize(name).split(sep).join('/').replace(/^\.\//, '').replace(/(.)\/$/, '$1');
    if (name === '..' || name.startsWith('../') || isAbsolute(name)) { no(String(raw), tt('ws.whyOutside')); continue; }
    if (!existsSync(join(root, name))) { no(name, tt('ws.whyMissing')); continue; }
    for (const f of statSync(join(root, name)).isDirectory() ? filesIn(root, name) : [name]) {
      if (seen.has(f)) continue;
      seen.add(f);
      const p = join(root, f);
      if (!existsSync(p) || !statSync(p).isFile()) continue;
      if (!inside(realpathSync(p), root)) { no(f, tt('ws.whyLinkOutside')); continue; }
      if (SECRET(f)) { no(f, tt('ws.whySecret')); continue; }
      const size = statSync(p).size;
      if (files.length >= MAX_FILES || bytes + size > MAX_BYTES) { no(f, tt('ws.whyLimit', { n: MAX_FILES })); continue; }
      bytes += size; files.push(f);
    }
  }
  return { files, skipped };
}
export const skippedText = list => list?.length ? `${tt('ws.skipped', { list: list.slice(0, 5).map(x => `${x.file} (${x.why})`).join(', ') })}${list.length > 5 ? ` ${tt('common.andMore', { n: list.length - 5 })}` : ''}` : '';

const put = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); };
// 방을 고른 파일만 있는 폴더에서 시작하게 한다. files는 checkFiles를 거친 것
export function openWorkspace(dir, state, src, files) {
  const ws = { src: realpathSync(src), path: join(dir, 'files'), base: join(dir, 'files.base'), files, pick: null };
  for (const f of files) { put(join(ws.src, f), join(ws.path, f)); put(join(ws.src, f), join(ws.base, f)); }
  state.workspace = ws; state.cwd = ws.path;
  saveState(dir, state);
  return ws;
}
export const openOf = st => st?.workspace && !st.workspace.done ? st.workspace : null;

const same = (a, b) => existsSync(a) === existsSync(b) && (!existsSync(a) || (statSync(a).isFile() && statSync(b).isFile() && readFileSync(a).equals(readFileSync(b))));
// 토론하면서 바뀐 파일 → [{ status: A|M|D, file }]
export function wsChanges(ws) {
  if (!existsSync(ws.path)) return [];
  const now = new Set(walk(ws.path)), was = new Set(walk(ws.base));
  return [...new Set([...was, ...now])].sort().filter(f => !now.has(f) || !was.has(f) || !same(join(ws.path, f), join(ws.base, f)))
    .map(file => ({ file, status: !was.has(file) ? 'A' : !now.has(file) ? 'D' : 'M' }));
}
// 가져갈 파일: 의장이 고른 것. 아직 안 골랐으면(도중에 멈춤 등) 바뀐 것 전부
export const wsPicked = ws => wsChanges(ws).filter(c => !ws.pick || ws.pick.includes(c.file));
// 사용자가 가져오기 전에 볼 바뀐 내용
export function wsDiff(ws, list, max = 40_000) {
  const parts = list.map(({ file, status }) => {
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '--', status === 'A' ? '/dev/null' : join(ws.base, file), status === 'D' ? '/dev/null' : join(ws.path, file)], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const at = (r.stdout ?? '').search(/^@@/m);
    return `${{ A: '+++', D: '---' }[status] ?? '***'} ${file}\n${at < 0 ? tt('ws.noTextChange') : r.stdout.slice(at).trimEnd()}`;
  }).join('\n\n');
  return parts.length > max ? tt('ws.diffCut', { head: parts.slice(0, max), n: parts.length - max }) : parts;
}

function close(dir, state, done) {
  const ws = state.workspace;
  for (const p of [ws.path, ws.base]) rmSync(p, { recursive: true, force: true });
  state.workspace = { ...ws, done }; state.cwd = ws.src;
  // 실행 폴더가 바뀌어 세션을 이어 갈 수 없는 CLI가 있다. 새 세션이 앞 기록을 다시 받는다
  for (const m of state.members) m.sessionId = null;
  if (state.chair) { state.chair.sessionId = null; delete state.chair.seen; }
  saveState(dir, state);
}
// 원래 폴더로 옮긴다 → 옮긴 [{ status, file }]. 토론하는 동안 원래 파일이 하나라도 바뀌었으면 아무것도 옮기지 않는다
export function takeFiles(dir, state) {
  const ws = state.workspace, list = wsPicked(ws);
  if (!existsSync(ws.src)) throw new Error(tt('err.srcMissing', { path: ws.src }));
  const edited = list.filter(c => !same(join(ws.src, c.file), join(ws.base, c.file)));
  if (edited.length) throw new Error(tt('err.srcEdited', { files: edited.map(c => c.file).join(', ') }));
  for (const { file } of list) {
    // 원래 폴더 안의 링크를 따라 밖에 쓰지 않게, 이미 있는 가장 가까운 위 폴더를 본다
    let up = dirname(join(ws.src, file)); while (!existsSync(up)) up = dirname(up);
    const p = join(ws.src, file);
    if (!inside(realpathSync(up), ws.src) || (existsSync(p) && !inside(realpathSync(p), ws.src)) || (!existsSync(p) && isLink(p))) throw new Error(tt('err.pathOutside', { file }));
  }
  for (const { file, status } of list) {
    if (status === 'D') rmSync(join(ws.src, file), { force: true }); else put(join(ws.path, file), join(ws.src, file));
  }
  close(dir, state, 'taken');
  return list;
}
const isLink = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
export const dropFiles = (dir, state) => close(dir, state, 'discarded');
