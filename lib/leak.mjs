// 키·비밀 파일이 나가는 명령인가 (lib/secret-out.mjs)를, 숨긴 글자를 풀고 실행할 스크립트까지 열어서 본다. 도구 직전에 보는 곳은 모두 이것을 부른다
//   숨긴 글자: base64·hex·\x63·rev로 감싼 것, $(printf …)로 끼운 것, 변수에 나눈 것, '.e' + 'nv'처럼 이은 것
//   스크립트: 실행할 파일과 거기서 부르는 옆 파일. .env를 통째로 읽으면서 밖으로 보내는 코드면 막는다. dotenv로 불러 쓰는 것과 이 기기(localhost)로 보내는 것은 막지 않는다
//     기본 브랜치에 똑같은 것이 있는 파일은 사용자가 받아들인 코드(배포 스크립트 등)라 보지 않는다. 셸 스크립트가 SSH 키를 읽는 것은 그래도 막는다
//   모르는 것: 실행해야 정해지는 글자(계산하거나 내려받은 것), 컴파일된 프로그램, 패키지 안의 코드, 폴더를 통째로 묶어 보내는 것
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { envNames, isEnv, printsEnv, readsEnv, toolReads } from './env-read.mjs';
import { tt } from './i18n.mjs';
import { secretOut } from './secret-out.mjs';
import { commands, SHELLS, unwrap } from './wide-search.mjs';

const FILES = 60, SIZE = 300_000, DEEP = 4;
const plain = s => s.length > 2 && !/[^\t\n\r\x20-\x7e\u00a0-\uffff]|\ufffd/.test(s);
const decoders = [[/base64|b64|atob|openssl\s+enc/i, /(?<![\w+/=-])[A-Za-z0-9+/_-]{6,}={0,2}(?![\w+/=-])/g, 'base64'], [/xxd|hex/i, /(?<![\w])(?:[0-9a-fA-F]{2}){3,}(?!\w)/g, 'hex']];

// 숨긴 글자를 푼 글들. 그대로면 []
export function unhide(text) {
  let s = text.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u\{?00([0-9a-fA-F]{2})\}?/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  if (/\b(?:printf|echo\s+-\w*e)|\$'/.test(s)) s = s.replace(/\\0?([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
  s = s.replace(/(['"`])\s*\+\s*(['"`])/g, '');
  const vars = new Map(); for (const m of s.matchAll(/(?:^|[\s;&|(])(\w+)=(?:'([^'\n]*)'|"([^"$`\n]*)"|([^\s;&|'"$`()]+))/g)) vars.set(m[1], m[2] ?? m[3] ?? m[4]);
  if (vars.size) s = s.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => vars.get(a ?? b) ?? all);
  const found = []; let put = false; // put = 명령의 결과를 끼운 자리를 풀었다
  for (const [used, token, kind] of decoders) if (used.test(s)) for (const [t] of s.matchAll(token)) { const d = Buffer.from(t, kind).toString('utf8'); if (plain(d)) { found.push(d); s = s.replace(t, () => d); } }
  if (/\brev\b|reverse\(|\[::-1\]/.test(s)) for (const m of s.matchAll(/'([^'\n]{3,})'|"([^"\n]{3,})"/g)) found.push([...m[1] ?? m[2]].reverse().join(''));
  // $(echo 글 | base64 -d)는 글로 바꾼다
  const said = (_, a, b) => { const t = (a ?? b).split('|', 1)[0].trim().replace(/^(?:-\w+\s+)+/, '').replace(/^(['"]?)%[sb](?:\\n)?\1\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2'); put ||= names(t) > 0; return t; };
  for (let i = 0, was; i < 5 && was !== s; i++) { was = s; s = s.replace(/\$\(\s*(?:echo|printf)\b([^()`]*)\)|`\s*(?:echo|printf)\b([^`]*)`/g, said); }
  s = s.replace(/(^|[\s'"=@</])\.(?:e[\w.]*[*?[][^\s'";|&)]*)/g, (all, pre) => globs(all.slice(pre.length)) ? `${pre}.env` : all);
  const had = names(text), out = new Set(found.filter(names)); if (s !== text && (put || names(s) > had)) out.add(s);
  return [...out]; // 숨어 있던 이름이 나온 것만. 그냥 바뀐 글은 다시 볼 까닭이 없다
}
const names = s => s.match(/\.ssh\b|\bid_(?:rsa|dsa|ecdsa|ed25519)|\.env\b/g)?.length ?? 0;
const globs = (p, to = ['.env']) => { try { const re = new RegExp(`^${p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`); return to.some(x => re.test(x)); } catch { return false; } };
// 명령에 적힌 글자만으로는 키·비밀 파일을 가리킬 수 없는가. 그런데 걸렸으면 돌리는 파일 안의 글자 때문이다
const bare = c => !names(c) && !/[$`]/.test(c) && !c.split(/[\s/'"=@:,|;&()<>]+/).some(w => /[*?[]/.test(w) && globs(w, ['.env', '.env.local', '.ssh', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']));

const CODE = { node: 'js', bun: 'js', deno: 'js', tsx: 'js', 'ts-node': 'js', python: 'py', python3: 'py', uv: 'py', ruby: 'rb', php: 'php', perl: 'pl', osascript: 'as' };
const ENV = String.raw`(?:^|[\s'"\`/=@(])\.env(?:\.(?!example|sample|template|dist|defaults?\b)\w+)*(?![\w.(])`, KEY = String.raw`\.ssh['"\`]?\s*[/,+]\s*['"\`]?(?!config\b|known_hosts|authorized_keys|[\w.]*\.pub)|\bid_(?:rsa|dsa|ecdsa|ed25519)\b(?!\.pub)`;
const READ = String.raw`(?:\bread_?(?:file|text|bytes|lines)\w*|\bopen|createReadStream|Bun\.file|File\.read|file_get_contents|IO\.read|\bcat|\bPath)\b`;
// 그 파일을 여는 줄이 있는가. 이름을 변수에 담아 두고 여는 것까지 본다
function opens(s, what) {
  if (!new RegExp(what, 'i').test(s)) return false;
  const near = x => new RegExp(`${READ}[^;\\n]{0,160}?(?:${x})`, 'i').test(s); if (near(what)) return true;
  const held = [...s.matchAll(new RegExp(`\\b(\\w+)\\s*=(?!=)[^;\\n]{0,160}?(?:${what})`, 'gi'))].map(m => m[1]).slice(0, 50);
  return held.length > 0 && near(`\\b(?:${held.join('|')})\\b`) || new RegExp(`(?:${what})[^;\\n]{0,80}\\.read_(?:text|bytes)`, 'i').test(s);
}
const code = text => [text, ...unhide(text)].join('\n').replace(/^[ \t]*(?:\/\/|#(?!!)|\*).*$/gm, '').replace(/(?:config|load_dotenv|loadEnvFile|dotenv_values)\s*\([^)]*\)|dotenv\/config/g, '');
const SEND = /\bfetch\s*\(|axios|\bgot\s*[.(]|undici|https?\.(?:request|get|client)|\bhttp2?\.connect|XMLHttpRequest|WebSocket|sendBeacon|(?:net|tls|dgram)\.(?:connect|createConnection|createSocket|Socket)|\brequests\.|httpx|aiohttp|urlopen|urllib3|\bsocket\.|smtplib|ftplib|paramiko|boto3|Net::HTTP|TCPSocket|curl_|fsockopen|LWP::|nodemailer|\b(?:curl|wget|scp|rsync|ncat|nc|sftp)\b/;
// 코드가 .env를 통째로 읽어 밖으로 보내는가. 둘이 따로 있어도 막는다. 이어지는지는 알 수 없다
export function sendsEnv(text, test = false) {
  const s = code(text); if (!SEND.test(s) || !opens(s, ENV)) return false;
  const to = [...s.matchAll(/\b(?:https?|wss?):\/\/([^\s/'"`:)]+)/g)].map(m => m[1]); return !to.length ? !test : to.some(h => !/^(?:localhost|127\.|0\.0\.0\.0|\[::1)/.test(h));
}

const read = f => { try { return statSync(f).isFile() && statSync(f).size <= SIZE ? readFileSync(f, 'utf8') : null; } catch { return null; } };
const git = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', timeout: 3000 }); return r.status === 0 ? r.stdout.trim() : null; };
// 기본 브랜치에 있는 것과 똑같은 파일
function accepted(f) {
  const dir = dirname(f), now = git(dir, 'hash-object', f); if (!now) return false;
  return [git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'), 'main', 'master'].some(b => b && git(dir, 'rev-parse', '--verify', '--quiet', `${b}:./${basename(f)}`) === now);
}
// 부르는 옆 파일까지 [{ file, text }]
function family(file, made) {
  const out = [], seen = new Set(), wait = [file];
  while (wait.length && out.length < FILES) {
    const f = wait.shift(); if (seen.has(f)) continue; seen.add(f); const text = made.get(f) ?? read(f); if (text == null) continue; out.push({ file: f, text });
    const at = dirname(f), py = extname(f) === '.py';
    for (const m of text.matchAll(py ? /^[ \t]*(?:from\s+\.*([\w.]+)\s+import|import\s+([\w.]+))/gm : /(?:from|import|require(?:_relative)?|include(?:_once)?)\s*\(?\s*(['"])(\.{1,2}\/[^'"]+)\1/g)) {
      const p = join(at, py ? (m[1] ?? m[2]).replaceAll('.', '/') : m[2]); wait.push(...(py ? [`${p}.py`, join(p, '__init__.py')] : [p, ...['.js', '.mjs', '.cjs', '.ts', '.tsx', '.rb', '/index.js', '/index.ts'].map(x => p + x)]));
    }
  }
  return out;
}

// → 'key' | 'env' | 'read'(.env의 값을 읽는다) | null
export function leakOut(tool, input, cwd, home = homedir()) { const r = leak(tool, input, cwd, home); return r?.read ? 'read' : r; }
// → AI에게 알려 줄 까닭 | null. 읽으려던 것이면 값 대신 이름을 알려 준다
export function leakWhy(tool, input, cwd, home = homedir()) {
  const r = leak(tool, input, cwd, home), names = r?.read ? envNames(r.read) : ''; return r ? `${tt(`sys.secretAi.${r.read ? 'read' : r}`)}${names ? `\n${tt('sys.secretAi.names', { names })}` : ''}` : null;
}
const PUTS = /write|edit|create|append|delete|remove|move|rename|copy|list|stat|info|exists|send|post/i;
function leak(tool, input, cwd, home) {
  if (/^mcp_/.test(tool)) return secretOut(tool, input, cwd, home) ?? given(input, cwd || home, home, '', 0, PUTS.test(tool.split('__').at(-1)));
  if (tool !== 'Bash' || typeof input?.command !== 'string') { const hit = secretOut(tool, input, cwd, home), read = hit ? null : toolReads(tool, input, cwd || home, home); return hit ?? (read ? { read } : null); }
  try { return look(input.command, cwd || home, home, new Map(), 0); } catch { return secretOut(tool, input, cwd, home); } // 푸는 데서 오류가 나도 채팅이 멈추지 않게, 숨기지 않은 것만 보는 검사로 넘어간다
}
// MCP 도구에 준 것: 키 파일의 자리를 읽게 하거나 셸 명령을 돌리게 하는가. 설명하는 글에 이름만 나오는 것은 보지 않는다
function given(x, cwd, home, key, deep, puts) {
  if (typeof x === 'string') {
    if (/^(?:command(?:line)?|cmd|script|shell|code|args?|input)$/i.test(key)) { const hit = leakOut('Bash', { command: x }, cwd, home); if (hit) return hit; }
    if (!puts && /path|file|uri|source|target|^$/i.test(key) && !/\s/.test(x) && isEnv(x)) return { read: resolve(cwd, x.replace(/^file:\/\//, '')) };
    return names(x) && !/\s/.test(x.trim()) ? secretOut('Read', { file_path: x.trim().replace(/^file:\/\//, '').replace(/^~(?=\/)/, home) }, cwd, home) : null;
  }
  if (!x || typeof x !== 'object' || deep > 8) return null;
  if (Array.isArray(x) && /^(?:args|argv|command|cmd)$/i.test(key) && x.every(v => typeof v === 'string')) { const hit = leakOut('Bash', { command: x.join(' ') }, cwd, home); if (hit) return hit; }
  if (typeof x.command === 'string' && Array.isArray(x.args)) { const hit = leakOut('Bash', { command: [x.command, ...x.args].join(' ') }, cwd, home); if (hit) return hit; }
  for (const [k, v] of Object.entries(x)) { const hit = given(v, cwd, home, Array.isArray(x) ? key : k, deep + 1, puts); if (hit) return hit; }
  return null;
}
function look(command, cwd, home, made, deep) {
  const all = [command, ...unhide(command)];
  let doubt = null, opened = 0; // doubt = 파일 안에 글자가 있어서 걸린 것. 그 파일을 열어 봤으면(opened) 여기서 정한다: 이름만 나오는 코드까지 막지 않는다
  for (const c of all) { const hit = secretOut('Bash', { command: c }, cwd, home); if (hit && !bare(c)) return hit; doubt ??= hit; }
  const seen = () => { for (const c of all) { const read = readsEnv(c, cwd, home); if (read) return { read }; } return null; }; // 밖으로 보내는 것이 아니면 값을 보이게 하는지 본다
  if (deep >= DEEP) return doubt ?? seen();
  const to = (at, p) => resolve(at, p.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home));
  for (const m of command.matchAll(/>\s*(['"]?)([^\s'"<>;&|]+)\1[^\n]{0,300}?<<-?\s*(['"]?)(\w+)\3[^\n]*\n([\s\S]*?)\n[ \t]*\4(?=\n|$)|<<-?\s*(['"]?)(\w+)\6\s*>\s*(['"]?)([^\s'"<>;&|]+)\8[^\n]*\n([\s\S]*?)\n[ \t]*\7(?=\n|$)/g)) made.set(to(cwd, m[2] ?? m[9]), m[5] ?? m[10]); // 같은 명령에서 만들고 바로 돌리는 파일
  for (const c of all) {
    let at = cwd;
    for (const raw of commands(c)) {
      let w = unwrap(raw); if (!w.length) continue;
      if (/^(?:cd|pushd)$/.test(w[0])) { at = to(at, w.slice(1).find(x => !x.startsWith('-')) ?? home); continue; }
      const pm = /^(?:npm|pnpm|yarn|bun|npx|bunx|poetry|uv|deno)$/.test(w[0]) ? w.slice(1).filter(x => !x.startsWith('-')) : null;
      if (pm) {
        if (/^(?:npm|pnpm|yarn|bun)$/.test(w[0])) { const hit = named(pm[0] === 'run' || pm[0] === 'run-script' ? pm[1] : pm[0], at, home, made, deep); if (hit) return hit; }
        w = /^(?:exec|dlx|run|x)$/.test(pm[0]) ? pm.slice(1) : pm; if (w[0] && extname(w[0])) w = ['node', ...w]; if (!w.length) continue;
      }
      const name = basename(w[0]), lang = CODE[name.replace(/^(python3?)[\d.]*$/, '$1')], runs = lang || SHELLS.has(name) || name === 'source' || name === '.';
      const args = w.slice(1).filter((x, i, l) => !x.startsWith('-') && !/^(?:-r|--require|--import|--loader|-W|-X|-o)$/.test(l[i - 1] ?? ''));
      if (runs && w.slice(1).some(x => /^-\w*[ce]$|^--eval$|^-m$/.test(x)) && !extname(args[0] ?? '')) continue;
      for (const f of !runs ? w[0].includes('/') ? [w[0]] : [] : w.includes('--test') ? args : args.slice(0, 1)) {
        const hit = script(to(at, f), at, home, made, deep); if (hit) return hit; if (hit === null) opened++;
      }
    }
  }
  return (opened ? null : doubt) ?? seen();
}
// 못 여는 파일이면 undefined
function script(file, at, home, made, deep) {
  const first = made.get(file) ?? read(file); if (first == null || /\0/.test(first.slice(0, 2000)) || /^\.env/.test(basename(file))) return undefined;
  const shell = /\.(?:sh|bash|zsh|command)$/.test(file) || /^#!.*\b(?:sh|bash|zsh|dash)\b/.test(first) || !extname(file) && !first.startsWith('#!'), isMade = made.has(file);
  if (shell) { const hit = look(first, at, home, made, deep + 1); return hit && hit !== 'key' && !isMade && accepted(file) ? null : hit; }
  const all = family(file, made), known = new Map(), fresh = f => made.has(f) || !(known.has(f) ? known : known.set(f, accepted(f))).get(f), sends = l => sendsEnv(l.map(x => x.text).join('\n'), /[._](?:test|spec)\.\w+$|(?:^|\/)test_\w+\.py$/.test(file)); // 테스트는 밖의 주소가 적혀 있을 때만
  if (all.some(x => opens(code(x.text), KEY) && fresh(x.file))) return 'key';
  const shows = () => all.some(x => /\.e|dotenv|loadEnv/.test(x.text) && [x.text, ...unhide(x.text)].some(t => printsEnv(t)) && fresh(x.file)) ? { read: join(at, '.env') } : null;
  if (!all.some(x => opens(code(x.text), ENV) && fresh(x.file)) || !sends(all)) return shows(); // git을 부르는 fresh는 꼭 필요할 때만
  return sends(all.filter(x => (opens(code(x.text), ENV) || SEND.test(x.text)) && fresh(x.file))) ? 'env' : shows();
}
// package.json에 적어 둔 명령
function named(key, at, home, made, deep) {
  for (let d = at; key; d = dirname(d)) {
    const f = join(d, 'package.json'), t = made.get(f) ?? read(f);
    if (t != null) { let c; try { c = JSON.parse(t).scripts?.[key]; } catch {} if (typeof c !== 'string') return null; const hit = look(c, d, home, made, deep + 1); return hit && hit !== 'key' && accepted(f) && !sendsNew(c, d, home, made, deep) ? null : hit; }
    if (d === dirname(d)) return null;
  }
  return null;
}
// 적어 둔 명령은 그대로인데 그 명령이 돌리는 스크립트가 바뀌었는가
const sendsNew = (c, d, home, made, deep) => commands(c).some(w => unwrap(w).some(x => extname(x) && read(resolve(d, x)) != null && script(resolve(d, x), d, home, made, deep + 1)));
