// 답 안에 띄우는 그림과 HTML. AI가 답에 `![제목](파일)`을 한 줄로 쓰면, 답을 기록할 때 그 파일을 <방>/shown/에 복사해 두고 화면이 거기 것을 보여 준다
//   원본을 나중에 고치거나 지워도 지난 답은 그대로 보인다. 서버는 shown/ 안의 것만 내보낸다
//   AI가 파일을 만드는 곳은 <방>/visuals/ 이다. 작업 폴더에 남지 않고, 고치기를 묻는 권한에서도 여기에 쓰는 것은 묻지 않는다 (ownVisuals)
//   음성과 영상도 같다. 10MB보다 큰 것은 복사하지 않고 원본을 가리키는 링크만 둔다. 원본을 지우거나 옮기면 지난 답에서도 재생되지 않는다
// HTML은 가둬서 보여 준다: 주소가 없는 출처(sandbox)라 lycao의 API를 부르지 못하고, 인터넷에도 접속하지 못한다(CSP). 그래서 옆에 둔 그림은 복사할 때 글로 바꿔 넣는다
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { uploadsDir } from './uploads.mjs';

const TYPE = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const MEDIA = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
export const isMedia = name => (name.match(/\.(\w+)$/)?.[1] ?? '') in MEDIA;
const MAX = 8, MAX_IMG = 10 << 20, MAX_HTML = 2 << 20, MAX_IN = 20 << 20; // 답 하나에 띄우는 수, 그림 하나, HTML 하나, HTML 하나에 넣는 그림을 모두 더한 것
const NAME = /^[0-9a-f]{16}\.(?:png|jpg|gif|webp|svg|html|mp3|m4a|aac|wav|ogg|flac|mp4|mov|webm)$/;
const real = p => { try { return realpathSync(p); } catch { return null; } };
const within = (p, dir) => p === dir || p.startsWith(dir + sep);

export const visualsDir = room => join(room, 'visuals');
export const readyVisuals = room => { const d = visualsDir(room); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
// AI가 물은 파일이 모두 visuals/ 바로 안의 것인가. 링크를 걸어 밖을 가리키는 것은 아니다
export function ownVisuals(dir, files) {
  const d = dir && real(dir); if (!d || !files.length) return false;
  return files.every(f => { if (typeof f !== 'string' || !isAbsolute(f) || real(dirname(resolve(f))) !== d) return false; try { return lstatSync(f).isFile(); } catch { return !existsSync(f); } });
}

// 답에서 한 줄을 통째로 차지하는 ![제목](파일). 코드블록 안의 것과 웹 주소는 뺀다. 화면(ui/app/core.js의 md)이 같은 줄을 찾는다
const LINE = /^\s*!\[([^\]\n]*)\]\(<?([^<>\n]+?)>?\)\s*$/;
export function visualLines(text) {
  const out = []; let code = false;
  for (const l of String(text ?? '').split('\n')) {
    if (/^\s*```/.test(l)) { code = !code; continue; }
    const m = !code && l.match(LINE);
    if (m && !/^(?:https?|data|blob):/i.test(m[2]) && /\.(?:png|jpe?g|gif|webp|svg|html?|mp3|m4a|aac|wav|og[ga]|opus|flac|mp4|m4v|mov|webm)$/i.test(m[2])) out.push({ title: m[1].trim(), path: m[2] });
  }
  return out;
}
// 그림이 맞는지는 이름이 아니라 내용으로 본다 → 확장자 | null
export function imageKind(b) {
  const s = b.subarray(0, 12).toString('latin1');
  if (s.startsWith('\x89PNG')) return 'png';
  if (s.startsWith('\xff\xd8\xff')) return 'jpg';
  if (/^GIF8[79]a/.test(s)) return 'gif';
  if (s.startsWith('RIFF') && s.slice(8) === 'WEBP') return 'webp';
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(b.subarray(0, 2000).toString('utf8')) ? 'svg' : null;
}
// 음성·영상도 내용으로 본다. 앞부분만 읽는다 → 확장자 | null
export function mediaKind(file) {
  const b = Buffer.alloc(64); let fd, n; try { fd = openSync(file, 'r'); n = readSync(fd, b, 0, 64, 0); } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
  const s = b.subarray(0, n).toString('latin1');
  if (s.slice(4, 8) === 'ftyp') { const t = s.slice(8, 12); return /^(?:hei|hev|mif|msf|avi|crx)/.test(t) ? null : /^M4[AB]/.test(t) ? 'm4a' : t === 'qt  ' ? 'mov' : 'mp4'; } // 앞의 것들은 사진(HEIC·AVIF 등)이다
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WAVE') return 'wav';
  if (s.startsWith('OggS')) return 'ogg';
  if (s.startsWith('fLaC')) return 'flac';
  if (s.startsWith('\x1a\x45\xdf\xa3')) return s.includes('webm') ? 'webm' : null;
  if (s.startsWith('ID3')) return 'mp3';
  return b[0] !== 0xff || n < 4 ? null : (b[1] & 0xf6) === 0xf0 ? 'aac' : (b[1] & 0xe0) === 0xe0 && (b[1] & 0x18) !== 0x08 && (b[1] & 0x06) && (b[2] & 0xf0) !== 0xf0 ? 'mp3' : null;
}
const pathOf = (p, bases) => {
  try { p = p.startsWith('file:') ? fileURLToPath(p) : p; } catch { return null; }
  const list = isAbsolute(p) ? [p] : bases.map(b => resolve(b, p));
  for (const f of list) { const r = real(f); if (r && statSync(r).isFile()) return r; }
  // %20처럼 적은 이름
  try { const d = decodeURIComponent(p); return d === p ? null : pathOf(d, bases); } catch { return null; }
};
// HTML에 적힌 이 기기의 그림(src, url())을 글로 바꿔 넣는다. 인터넷 주소는 그대로 두고, 화면이 막는다
function inline(html, read) {
  let left = MAX_IN; const seen = new Map();
  const put = u => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(u) && !/^file:/i.test(u)) return null;
    if (!seen.has(u)) { const g = read(u.replace(/&amp;/g, '&')), ok = g && g.buf.length <= left; if (ok) left -= g.buf.length; seen.set(u, ok ? `data:${TYPE[g.ext]};base64,${g.buf.toString('base64')}` : null); }
    return seen.get(u);
  };
  return html.replace(/(<(?:img|source|image|input)\b[^>]*?\s(?:src|href|xlink:href)\s*=\s*)(["'])([^"'<>]+)\2/gi, (all, a, q, u) => { const d = put(u.trim()); return d ? `${a}${q}${d}${q}` : all; })
    .replace(/url\(\s*(["']?)([^"'()\s]+)\1\s*\)/gi, (all, q, u) => { const d = put(u); return d ? `url("${d}")`.replaceAll('"', q || '') : all; });
}

// 답(text)에 적힌 파일을 복사해 둔다 → { 답에 적힌 경로: shown/의 이름 | { no: 못 띄우는 까닭 } } | undefined
//   only = 이 폴더들 안의 것만 (격리한 참가자가 볼 수 없는 파일을 답에 적어 띄우지 못하게)
export function keepVisuals(room, text, { cwd, only = null } = {}) {
  const lines = visualLines(text); if (!lines.length) return;
  const shown = join(room, 'shown'), vis = visualsDir(room), roots = only && [vis, uploadsDir(), tmpdir(), '/tmp', ...only].map(real).filter(Boolean);
  const find = (p, bases) => { const f = pathOf(p, bases); return f && (!roots || roots.some(r => within(f, r))) ? f : null; };
  const image = (p, bases) => { const f = find(p, bases); if (!f || statSync(f).size > MAX_IMG) return null; const buf = readFileSync(f), ext = imageKind(buf); return ext && { buf, ext }; };
  const put = (buf, ext) => {
    mkdirSync(shown, { recursive: true, mode: 0o700 });
    const name = `${createHash('sha256').update(buf).digest('hex').slice(0, 16)}.${ext}`, to = join(shown, name);
    if (!existsSync(to)) writeFileSync(to, buf, { mode: 0o600 });
    return name;
  };
  const out = {};
  for (const { path } of lines) {
    if (path in out) continue;
    if (Object.keys(out).length >= MAX) { out[path] = { no: 'many' }; continue; }
    try {
      const f = find(path, [vis, cwd].filter(Boolean));
      if (!f) { out[path] = { no: 'gone' }; continue; }
      const sound = mediaKind(f), st = statSync(f);
      if (sound) {
        if (st.size <= MAX_IMG) { out[path] = put(readFileSync(f), sound); continue; }
        mkdirSync(shown, { recursive: true, mode: 0o700 });
        const name = `${createHash('sha256').update(`${f}\0${st.size}\0${st.mtimeMs}`).digest('hex').slice(0, 16)}.${sound}`;
        if (!lstatSync(join(shown, name), { throwIfNoEntry: false })) symlinkSync(f, join(shown, name));
        out[path] = name; continue;
      }
      const html = /^\.html?$/i.test(extname(f));
      if (statSync(f).size > (html ? MAX_HTML : MAX_IMG)) { out[path] = { no: 'big' }; continue; }
      if (html) out[path] = put(Buffer.from(inline(readFileSync(f, 'utf8'), u => image(u, [dirname(f)]))), 'html');
      else { const g = image(f, []); out[path] = g ? put(g.buf, g.ext) : { no: 'type' }; }
    } catch { out[path] = { no: 'gone' }; }
  }
  return out;
}
// 답하는 도중에 한 말의 것. 말이 자라는 동안 여러 번 부르므로 새로 적힌 것이 있을 때만 복사한다. had = 앞에서 얻은 것. 그때 없던 파일은 다시 찾는다
export function moreVisuals(room, text, had = {}, o) {
  const ok = Object.fromEntries(Object.entries(had).filter(([, v]) => v?.no !== 'gone')), want = visualLines(text);
  return !want.length ? undefined : want.every(v => Object.hasOwn(ok, v.path)) ? had : { ...keepVisuals(room, text, o), ...ok };
}
// 다른 앱이 만든 HTML에 옆의 그림을 넣는다 (Orca 채팅: lib/orca-chat.mjs의 chatVisual)
export const withLocalImages = (html, dir) => inline(html, u => { const f = pathOf(u, [dir]); if (!f || statSync(f).size > MAX_IMG) return null; const buf = readFileSync(f), ext = imageKind(buf); return ext && { buf, ext }; });
// 그림을 못 띄우는 곳(Discord, 목록 미리보기)에 쓸 글. 이 기기의 경로는 빼고 제목만 남긴다
export function plainVisuals(text, word = t => t) {
  const hit = new Set(visualLines(text).map(v => v.path)); if (!hit.size) return text;
  let code = false;
  return text.split('\n').map(l => { if (/^\s*```/.test(l)) code = !code; const m = !code && l.match(LINE); return m && hit.has(m[2]) ? word(m[1].trim() || basename(m[2])) : l; }).join('\n');
}

// ---------- 화면에 내보내기 ----------
export const shownPath = (room, name) => NAME.test(name) && existsSync(join(room, 'shown', name)) ? join(room, 'shown', name) : null;
const CSP = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
// 그림도 주소로 바로 열 수 있다. SVG에 든 스크립트가 lycao 화면의 권한으로 돌지 않게 똑같이 가둔다
export const shownHeaders = name => ({
  'content-type': name.endsWith('.html') ? 'text/html; charset=utf-8' : TYPE[name.split('.').pop()],
  'content-security-policy': name.endsWith('.html') ? `sandbox allow-scripts; ${CSP}` : "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-dns-prefetch-control': 'off', 'cache-control': name.endsWith('.html') ? 'no-cache' : 'max-age=31536000, immutable',
});
// 음성·영상은 화면이 달라는 만큼만 나눠 보낸다(Range). 맥 앱과 Safari는 나눠 주지 않으면 재생하지 않는다. 링크가 가리키는 파일이 그사이 다른 것으로 바뀌었을 수 있어 내용을 다시 본다 → 보냈으면 true
export function sendMedia(req, res, file) {
  const ext = file && mediaKind(file); if (!ext) return false;
  const { size } = statSync(file), head = mediaHeaders(ext), m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let a = 0, z = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = Number(m[1]); if (m[2]) z = Math.min(z, Number(m[2])); } else a = Math.max(0, size - Number(m[2]));
    if (a > z) { res.writeHead(416, { ...head, 'content-range': `bytes */${size}` }); res.end(); return true; }
    res.writeHead(206, { ...head, 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${size}` });
  } else res.writeHead(200, { ...head, 'content-length': size });
  const r = createReadStream(file, { start: a, end: z }); r.on('error', () => res.destroy()); res.on('close', () => r.destroy()); r.pipe(res); return true;
}
export const mediaHeaders = ext => ({ 'content-type': MEDIA[ext], 'accept-ranges': 'bytes', 'content-security-policy': "sandbox; default-src 'none'; media-src 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-cache' });
// lycao의 색(css = ui/app.css)과, 높이를 알리고 테마를 받는 스크립트를 넣는다. 페이지가 정한 모양이 이긴다(:where)
//   연결을 몰래 여는 길(WebRTC)은 CSP로 막히지 않아서 없앤다. 바깥 링크는 눌러도 가지 않는다
export function framed(html, css) {
  const tokens = [...css.matchAll(/^ {2}:root(?:\[data-theme="dark"\])? \{\n[\s\S]*?\n {2}\}/gm)].map(m => m[0]).join('\n');
  const head = `<meta charset="utf-8"><style>${tokens}
:where(html){background:transparent}:where(body){margin:0;font:14px/1.5 var(--sans);color:var(--text);background:transparent;overflow-wrap:break-word}:where(*,*::before,*::after){box-sizing:border-box}:where(img,svg,canvas){max-width:100%}</style><script>(()=>{
const d=document.documentElement,w=window,up=w.parent;for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel'])try{Object.defineProperty(w,k,{value:undefined,configurable:false,writable:false})}catch{}
d.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
w.addEventListener('message',e=>{if(e.source===up&&['dark','light'].includes(e.data?.lycaoTheme))d.dataset.theme=e.data.lycaoTheme});
w.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(a&&!a.getAttribute('href').startsWith('#'))e.preventDefault()},true);
let last=0;const tell=()=>{const h=Math.ceil(d.getBoundingClientRect().height);if(h&&h!==last){last=h;up.postMessage({lycaoHeight:h},'*')}};
new ResizeObserver(tell).observe(d);w.addEventListener('load',tell);up.postMessage({lycaoReady:1},'*')})()</script>`;
  const at = html.match(/<head\b[^>]*>/i) ?? html.match(/<html\b[^>]*>/i) ?? html.match(/^\s*<!doctype[^>]*>/i);
  return at ? html.slice(0, at.index + at[0].length) + head + html.slice(at.index + at[0].length) : `<!doctype html>${head}${html}`;
}
