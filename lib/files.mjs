// 답 속 파일 링크([이름](경로))를 눌렀을 때 보여 줄 파일 찾기. 화면은 ui/app/fileview.js
//   그 대화의 폴더 안의 것만 연다. 심볼릭 링크로 밖을 가리키는 것과 비밀값이 드는 파일은 열지 않는다
//   합친 뒤 지워진 워크트리의 경로는 원래 저장소의 같은 자리에서 찾는다
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { imageKind, mediaKind, visualsDir } from './visuals.mjs';

const MAX_TEXT = 1 << 20, MAX_HTML = 2 << 20, MAX_IMG = 10 << 20;
const real = p => { try { return realpathSync(p); } catch { return null; } };
const within = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const SECRET_DIR = /^\.(?:git|ssh|aws|gnupg|kube)$/i;
const SECRET = /^(?:\.env(?:rc)?(?:\..+)?|.*\.env|.+\.(?:pem|key|p12|pfx|jks|keystore|kdbx|p8|ppk)|id_(?:rsa|dsa|ecdsa|ed25519).*|\.?(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt|csv))?|\.(?:npmrc|netrc|pgpass|pypirc|git-credentials|htpasswd|discord))$/i;
const SAMPLE = /^\.env\.(?:example|sample|template)$/i;
export const isSecret = rel => { const parts = rel.split(/[\\/]/), name = parts.pop(); return parts.some(x => SECRET_DIR.test(x)) || SECRET_DIR.test(name) || (SECRET.test(name) && !SAMPLE.test(name)); };

// 대화가 볼 수 있는 폴더. 앞의 것부터 상대 경로의 기준으로 쓴다. 홈 폴더나 그 위에서 연 대화는 온 컴퓨터가 열리게 되니 뺀다
export function rootsOf({ cwd, worktree, room } = {}) {
  const home = real(homedir());
  return [...new Set([cwd, worktree?.path, worktree?.repo, room && visualsDir(room)].filter(Boolean))].map(dir => ({ dir: resolve(dir), real: real(dir) })).filter(r => r.real && !within(home, r.real));
}
// 적힌 경로 → 볼 만한 자리들. %20처럼 적은 이름과 뒤에 붙은 #제목도 본다
function places(path, roots, { worktree, from }) {
  const forms = [path], add = f => { if (f && !forms.includes(f)) forms.push(f); };
  try { add(path.startsWith('file:') ? fileURLToPath(path.replace(/#.*$/, '')) : decodeURIComponent(path)); } catch {}
  for (const f of [...forms]) add(f.replace(/#[^/]*$/, ''));
  const out = [];
  for (let f of forms) {
    if (f.startsWith('file:') || f.includes('\0')) continue;
    if (f.startsWith('~/')) f = join(homedir(), f.slice(2));
    for (const p of isAbsolute(f) ? [resolve(f)] : [from && dirname(from), ...roots.map(r => r.dir)].filter(Boolean).map(b => resolve(b, f))) {
      out.push(p);
      if (worktree?.path && worktree.repo && within(p, resolve(worktree.path))) out.push(join(worktree.repo, relative(resolve(worktree.path), p)));
    }
  }
  return out;
}
//   where.all = 비밀값이 드는 파일도 연다 (휴지통. 사용자가 제 기기에서만 본다)
// → { file, name, path(폴더에서부터의 경로), full } | { no: 못 여는 까닭, name }
export function findFile(path, where = {}) {
  path = String(path ?? '').trim(); const roots = rootsOf(where), name = basename(path.replace(/#[^/]*$/, '')); let no = 'gone';
  const mine = [...roots.flatMap(r => [r.dir, r.real]), ...(where.worktree?.path ? [resolve(where.worktree.path)] : [])];
  if (!path || path.length > 4096) return { no, name };
  for (const p of places(path, roots, where)) {
    const f = real(p), root = f && roots.find(r => within(f, r.real));
    if (!root) { if (f || !mine.some(d => within(p, d))) no = no === 'gone' ? 'outside' : no; continue; } // 밖의 것은 있는지 없는지도 알리지 않는다
    const rel = relative(root.real, f), st = statSync(f);
    if (!where.all && (isSecret(rel) || isSecret(basename(p)))) return { no: 'secret', name };
    if (st.isDirectory()) { no = 'dir'; continue; }
    if (!st.isFile()) { no = 'type'; continue; }
    return { file: f, name: basename(f), path: rel, full: f, size: st.size };
  }
  return { no, name };
}
// 찾은 파일을 읽는다 → { kind: md | text | html | image | audio | video, name, path, full, text?, buf?, ext? } | { no, name }
export function readFile(path, where) {
  const f = findFile(path, where); if (f.no) return f;
  const { file, size, ...o } = f, media = mediaKind(file); if (media) return { ...o, kind: /^(?:mp4|mov|webm)$/.test(media) ? 'video' : 'audio' };
  if (size > MAX_IMG) return { ...o, no: 'big' };
  return kindOf(o, readFileSync(file));
}
// 글·그림 내용으로 종류를 가린다
export function kindOf(o, buf) {
  const ext = extname(o.name).toLowerCase(), html = /^\.html?$/.test(ext), img = imageKind(buf);
  if (img) return { ...o, kind: 'image', ext: img, buf };
  if (buf.length > (html ? MAX_HTML : MAX_TEXT)) return { ...o, no: 'big' };
  if (buf.subarray(0, 8000).includes(0)) return { ...o, no: 'type' };
  return { ...o, kind: html ? 'html' : /^\.(?:md|markdown|mdx)$/.test(ext) ? 'md' : 'text', text: buf.toString('utf8') };
}
