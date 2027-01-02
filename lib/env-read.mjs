// AI가 .env의 값을 읽어 대화에 들이려는가. 들어온 값은 AI 회사로 가고, 모양을 바꿔 내보내면 알아볼 수 없다. 그래서 읽는 것부터 막고 이름만 알려 준다 (lib/leak.mjs가 부른다)
//   막는 것: 값이 화면에 나오는 것(cat, grep, 코드로 찍기, 불러온 뒤 echo·env)    막지 않는 것: 앱이 불러 쓰기(source, --env-file, dotenv), 이름만 보기, 덧붙이기, 옮기기
//   모르는 것: 프로그램이 도는 중에 스스로 찍는 값
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { commands, SHELLS, unwrap } from './wide-search.mjs';

const FREE = /\.(?:example|sample|template|tmpl|dist|defaults?|ts|js|md)$/;
export const isEnv = p => { const b = basename(String(p)); return /^\.env(?:rc|(?:\.[\w-]+)*)$/.test(b) && !FREE.test(b); };
const text = f => { try { return statSync(f).size < 300_000 ? readFileSync(f, 'utf8') : ''; } catch { return ''; } };
const rows = f => [...text(f).matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*(.*)$/gm)].map(m => ({ name: m[1], value: m[2].trim().replace(/^(['"])(.*)\1$/, '$2'), line: m[0] }));
export const envNames = f => rows(f).slice(0, 100).map(x => x.value ? x.name : `${x.name}(-)`).join(', ');
const TOUCHY = /KEY|TOKEN|SECRET|PASS|PWD|CREDENTIAL|DSN|PRIVATE|AUTH|(?:DATABASE|DB|REDIS|MONGO\w*)_UR[IL]/i;

const PRINT = new Set(['cat', 'bat', 'batcat', 'less', 'more', 'head', 'tail', 'tac', 'nl', 'strings', 'xxd', 'od', 'hexdump', 'base64', 'base32', 'rev', 'sort', 'uniq', 'paste', 'column', 'fold', 'fmt', 'pr', 'expand', 'tr', 'jq', 'yq', 'diff', 'colordiff', 'sdiff', 'comm', 'iconv', 'dd', 'openssl', 'pbcopy', 'tee']);
const GREP = /^(?:[efgz]?grep|ggrep|ugrep|rg|ag|ack)$/, CODE = /^(?:node|bun|deno|tsx|python[\d.]*|ruby|php|perl)$/;
const NAMES = String.raw`(?:cut\s+(?=[^|;&\n]*-d\s*['"]?=)(?=[^|;&\n]*-f\s*1(?![\d,-]))[^|;&\n]*|wc\b[^|;&\n]*|grep\s+-\w*[qc]\w*\b[^|;&\n]*|sed\s+(?:-\w+\s+)*(['"])s(.)=\.\*\2[^|;&\n]*|awk\s+-F\s*['"]?=['"]?\s+'\{\s*print\s+\$1;?\s*\}'|(?:shasum|md5|md5sum|sha256sum)\b[^|;&\n]*)`;
const PIPED = new RegExp(String.raw`(?:\bcat|\b[ef]?grep)\s[^|;&\n]{0,300}\|\s*${NAMES}`, 'g');

// 이 낱말이 가리키는 .env 파일. 없으면 null
function fileOf(word, at, home) {
  if (!/\.env|\.[e\w.]*[*?[]/.test(word)) return null;
  const w = word.replace(/^[<@]+/, ''), p = w.includes(':') && !w.startsWith('/') ? w.slice(w.lastIndexOf(':') + 1) : w; if (!p) return null;
  const full = resolve(at, p.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)); if (isEnv(full)) return full;
  if (/^\.(?:e[\w.]*)?[*?[]/.test(basename(p))) try { const re = new RegExp(`^${basename(p).replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`), dir = resolve(full, '..'), hit = readdirSync(dir).find(x => isEnv(x) && re.test(x)); return hit ? join(dir, hit) : null; } catch {}
  return null;
}
const nameOnly = (cmd, args) => cmd === 'sed' ? args.some(a => /^s(.)=\.\*\1/.test(a)) : cmd === 'cut' ? args.some((a, i) => /^-d['"]?=/.test(a) || a === '-d' && args[i + 1] === '=') && args.some((a, i) => a === '-f1' || a === '-f' && args[i + 1] === '1')
  : /awk$/.test(cmd) ? args.some(a => /^-F=?=$/.test(a) || a === '=') && args.some(a => /^\{\s*print\s+\$1;?\s*\}$/.test(a)) : args.some(a => /^-\w*[qclL]\w*$|^--(?:quiet|count|files-with)/.test(a)) || args.some(a => /^-\w*o\w*$/.test(a)) && !args.some(a => !a.startsWith('-') && !isEnv(a) && /[.=]/.test(a));
// 폴더를 통째로 찾을 때 이 말이 든 줄이 .env에 있는가. 있는 것만 막는다
function found(pattern, dir, skipIgnored) {
  let re; try { re = new RegExp(pattern, 'i'); } catch { return null; }
  let l = []; try { l = readdirSync(dir).filter(isEnv); } catch {}
  return l.map(x => join(dir, x)).find(f => rows(f).some(r => r.value && (TOUCHY.test(r.name) || /^\S{16,}$/.test(r.value)) && re.test(r.line)) && !(skipIgnored && spawnSync('git', ['-C', dir, 'check-ignore', '-q', f], { timeout: 3000 }).status === 0)) ?? null;
}

// 셸 명령 → 값을 보이게 하는 .env의 자리 | null
export function readsEnv(command, cwd, home, deep = 0) {
  if (deep > 4) return null;
  let s = command.replace(PIPED, all => /\.env/.test(all) ? ': ' : all), at = cwd, loaded = null; const held = new Set();
  // 변수에 담거나 export하는 것은 보이는 것이 아니다. 담은 이름을 기억해 두고 echo하는지 본다
  s = s.replace(/\b(\w+)=(["']?)(?:\$\(([^()]*)\)|`([^`]*)`)\2/g, (all, name, _, a, b) => { const f = shown(a ?? b, cwd, home, deep); if (!f) return all; held.add(name); loaded ??= f; return `${name}=x`; })
    .replace(/\b(export|env|declare(?:\s+-x)?)\s+(["']?)(?:\$\(([^()]*)\)|`([^`]*)`)\2/g, (all, cmd, _, a, b) => { const f = shown(a ?? b, cwd, home, deep); if (!f) return all; loaded = f; return cmd === 'env' ? 'env A=x' : 'export A=x'; });
  for (const m of s.matchAll(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g)) { // 셸이나 코드에 글로 넘긴 것
    const line = s.slice(Math.max(0, s.lastIndexOf('\n', m.index) + 1, m.index - 1000), m.index), c = basename(unwrap(line.split(/[;|&(]/).at(-1).trim().split(/\s+/))[0] ?? ''), f = SHELLS.has(c) ? readsEnv(m[3], at, home, deep + 1) : CODE.test(c) && printsEnv(m[3]) ? join(at, '.env') : null; if (f) return f;
  }
  for (const raw of commands(s)) {
    if (loaded && (/^(?:env|printenv|set)$/.test(raw[0]) && (raw.length === 1 || raw[0] === 'printenv') || /^(?:export|declare)$/.test(raw[0]) && raw[1] === '-p')) return loaded;
    const w = unwrap(raw); if (!w.length) continue;
    const args = []; let inn = null, out = null;
    for (let i = 1; i < w.length; i++) { const x = w[i]; if (/^\d*>>?$/.test(x)) { if (!/^2/.test(x)) out = w[i + 1]; i++; } else if (/^\d*>>?[^&]/.test(x)) { if (!/^2/.test(x)) out = x.replace(/^\d*>>?/, ''); } else if (x === '<') inn = w[++i] ?? ''; else if (/^<[^<(]/.test(x)) inn = x.slice(1); else args.push(x); }
    const cmd = basename(w[0]), env = args.map(a => fileOf(a, at, home)).find(Boolean) ?? null, fed = inn && fileOf(inn, at, home);
    if (cmd === 'cd' || cmd === 'pushd') { at = resolve(at, (args.find(x => !x.startsWith('-')) ?? home).replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)); continue; }
    if (w[0].startsWith('<')) { const f = fileOf(w[0] === '<' ? w[1] ?? '' : w[0], at, home); if (f) return f; continue; }
    if (cmd === 'source' || cmd === '.') { if (env) loaded = env; continue; }
    const withEnv = args.find(a => /^--env-file(?:-if-exists)?=/.test(a)), load = withEnv && fileOf(withEnv.slice(withEnv.indexOf('=') + 1), at, home);
    if (SHELLS.has(cmd) || cmd === 'eval') { const c = cmd === 'eval' ? args.join(' ') : args[args.findIndex(x => /^-\w*c$/.test(x)) + 1], f = (cmd === 'eval' || args.some(x => /^-\w*c$/.test(x))) && c ? readsEnv(c, at, home, deep + 1) : null; if (f) return f; continue; }
    if (CODE.test(cmd)) { const i = args.findIndex(x => /^-\w*[cepr]$|^--(?:eval|print)$/.test(x)), c = i >= 0 ? args[i + 1] : null; if (c && printsEnv(/p/.test(args[i]) && !/^python/.test(cmd) ? `console.log(${c})` : c, !!(load || loaded))) return load ?? loaded ?? join(at, '.env'); continue; }
    if (out && !/^\/dev\//.test(out) && isEnv(out)) continue; // .env에 쓰는 것
    if (cmd === 'echo' || cmd === 'printf') { const names = [...held, ...(loaded ? rows(loaded).filter(r => TOUCHY.test(r.name)).map(r => r.name) : [])]; if (names.length && new RegExp(`\\$(?:\\{(?:${names.join('|')})(?!:?\\+|\\w)|(?:${names.join('|')})(?!\\w))`).test(args.join(' '))) return loaded ?? join(at, '.env'); continue; }
    if (cmd === 'printenv' && loaded) return loaded;
    const target = env ?? fed;
    if (cmd === 'find' && args.some(x => /^-(?:exec|execdir|ok)$/.test(x)) && args.some(a => isEnv(a) || /^\.e\w*[*?]/.test(a)) && args.some(x => PRINT.has(basename(x)) || GREP.test(basename(x)))) return join(at, '.env');
    if (cmd === 'git') { if (env && args.some(a => /^(?:show|diff|log|blame|cat-file|grep)$/.test(a)) && !args.some(a => /^--(?:stat|name-only|name-status|oneline|quiet|shortstat)$/.test(a))) return env; continue; }
    if (GREP.test(cmd)) {
      const words = args.filter((a, i) => !a.startsWith('-') && !/^(?:-[ABCmgtTf]|--(?:include|exclude|exclude-dir|glob|type|max-count))$/.test(args[i - 1] ?? '')), all = args.some(a => /^-\w*[rR]|^--recursive/.test(a)), hit = (args.some(a => /^-\w*[ef]$|^--(?:regexp|file)/.test(a)) ? args : words.slice(1)).map(a => fileOf(a, at, home)).find(Boolean) ?? fed, loose = /^(?:rg|ag|ack)$/.test(cmd) && args.some(a => /^-\w*[.u]|^--(?:hidden|no-ignore)/.test(a));
      if (nameOnly('grep', args)) continue; if (hit) return hit; // 첫 낱말은 찾을 말이다
      if ((all && !loose && !/^(?:rg|ag|ack)$/.test(cmd) && !args.some(a => /^--(?:include|exclude)=/.test(a))) || loose) for (const d of words.slice(1).length ? words.slice(1) : ['.']) { const f = found(words[0] ?? '', resolve(at, d), loose && !args.some(a => /^-\w*u|^--no-ignore/.test(a))); if (f) return f; }
      continue;
    }
    if (cmd === 'done' && fed) return fed;
    if (target && (PRINT.has(cmd) || cmd === 'cut' || /awk$/.test(cmd) || cmd === 'sed' && !args.some(a => /^-\w*i|^--in-place/.test(a))) && !(cmd === 'tee' && !fed) && !nameOnly(cmd, args)) return target;
    if (PRINT.has(cmd)) for (const a of args.slice(0, 50)) if (!a.startsWith('-') && copied(resolve(at, a), at)) return join(at, '.env');
  }
  return null;
}
const shown = (c, at, home, deep) => /\.e/.test(c) ? readsEnv(c, at, home, deep + 1) : null;
// .env를 그대로 옮겨 둔 파일
function copied(f, at) { const s = text(f); if (!s.trim()) return false; try { return readdirSync(at).some(x => isEnv(x) && text(join(at, x)).trim() === s.trim() && rows(join(at, x)).some(r => r.value)); } catch { return false; } }

const FILE = String.raw`['"\`/]\.env(?:\.(?!example|sample|template|dist|defaults?\b)\w+)*['"\`]`, OPEN = String.raw`(?:\bread_?(?:file|text|lines)\w*|\bopen|createReadStream|Bun\.file|File\.(?:read|foreach|open)|file_get_contents|IO\.read|\bPath)\b`;
const SAY = String.raw`(?:console\.\w+|process\.stdout\.write|sys\.stdout\.write|\bprint(?:f|ln)?|\bputs|\becho|\bpprint|\bsay)\b`;
// 코드가 .env의 값을 찍는가. 읽은 것을 담은 변수를 따라간다
export function printsEnv(src, loaded = false) {
  const s = src.replace(/^[ \t]*(?:\/\/|#(?!!)|\*).*$/gm, ''); loaded ||= /dotenv|loadEnvFile/.test(s);
  if (loaded && new RegExp(String.raw`${SAY}[^;\n]{0,160}(?:process\.env|os\.environ|os\.getenv|\bENV)(?:\s*[),]|(?:\.|\[\s*['"]|\(\s*['"]|\.get\(\s*['"])\w*(?:${TOUCHY.source}))`, 'i').test(s)) return true;
  if (!new RegExp(FILE).test(s)) return false;
  const lines = s.split(/[;\n]/), at = new Map(), got = new Map(), NEAR = 60; // 이름 → 담은 줄. 가까운 줄에서만 따라간다: 다른 함수의 같은 이름을 잇지 않게
  const seen = new Map(), word = x => seen.get(x) ?? seen.set(x, new RegExp(`(?<![\\w.$'"])${x}\\b(?!\\s*(?:\\.(?:length|size)\\b|['":=]))`)).get(x);
  const has = (l, names, n) => { for (const [x, where] of names) if (n >= where && n - where <= NEAR && l.includes(x) && word(x).test(l)) return true; return false; };
  const file = new RegExp(FILE), open = new RegExp(OPEN, 'i'), near = new RegExp(`${OPEN}[^\\n]{0,80}?${FILE}`, 'i'), then = new RegExp(`${FILE}\\s*\\)?\\s*\\.(?:read|open)`), say = new RegExp(SAY), opens = (l, n) => open.test(l) && (near.test(l) || then.test(l) || has(l, at, n)), only = l => /split\(\s*['"]=['"][^)]*\)\s*\[0\]|\.(?:length|size)\b|\blen\(/.test(l);
  const put = (map, name, n) => { if (!map.has(name) || n < map.get(name)) map.set(name, n); };
  for (let i = 0; i < 2; i++) lines.forEach((l, n) => {
    const m = l.match(/(?:^|[\s(])(\w+)\s*=(?![=>])\s*([\s\S]*)/), f = l.match(/\bfor\s*\(?\s*(?:const|let|var)?\s*(\w+)\s+(?:of|in)\s+([\s\S]*)/), w = l.match(/\bwith\s+([\s\S]*?)\s+as\s+(\w+)/);
    if (w && opens(w[1], n)) put(got, w[2], n);
    for (const [name, v] of [m && [m[1], m[2]], f && [f[1], f[2]]].filter(Boolean)) { if (opens(v, n)) { if (!only(v)) put(got, name, n); } else if (file.test(v) && /^(?:['"`]|new URL|(?:path\.|os\.path\.)?(?:join|resolve)|Path)/.test(v) && v.length < 120) put(at, name, n); else if (has(v, got, n) && !only(v)) put(got, name, n); }
  });
  return lines.some((l, n) => { const i = l.search(say); if (i < 0 || only(l)) return false; const x = l.slice(i); return opens(x, n) || has(x, got, n); });
}
// 읽기·찾기 도구 (셸이 아닌 것) → 자리 | null
export function toolReads(tool, i, cwd, home) {
  if (/^(?:Read|NotebookRead)$/.test(tool)) return fileOf(String(i?.file_path ?? ''), cwd, home);
  if (tool !== 'Grep' || i?.output_mode !== 'content') return null;
  const p = fileOf(String(i.path ?? ''), cwd, home) ?? (i.glob && /(?:^|[/{,])\.e(?:nv|[\w]*\*)/.test(i.glob) && !FREE.test(i.glob) ? join(resolve(cwd, i.path ?? '.'), '.env') : null); if (p) return p;
  return i.glob || i.type ? null : found(String(i.pattern ?? ''), resolve(cwd, i.path ?? '.'), true);
}
