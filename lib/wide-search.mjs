// 컴퓨터 전체나 홈 폴더를 통째로 뒤지는 검색인가. AI가 파일 하나를 찾으려고 `find /`를 치면 사진·다운로드·다른 앱의 데이터까지 건드려서
// macOS 허용 창이 연달아 뜨고, 허용해 두었으면 묻지도 않고 읽는다. 그래서 어떤 권한이든 실행하기 전에 막는다.
//   Claude는 도구를 쓰기 직전의 훅에서 모두 막는다. Codex와 Antigravity는 lycao에 허락을 물어 올 때만 막을 수 있어서, 묻지 않고 실행하는 것은 지침(locales/prompts의 solo.md)으로 말린다
//   막는 것은 흔한 검색 명령뿐이다. 스크립트로 폴더를 훑는 것까지는 모른다
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const WRAPS = new Set(['sudo', 'nice', 'time', 'command', 'builtin', 'exec', 'nohup', 'env', 'timeout', 'gtimeout', 'caffeinate', 'then', 'do', 'else', 'if', 'while', 'until', '!', '{']);
const TEXT = new Set(['rg', 'ag', 'ack', 'grep', 'egrep', 'fgrep', 'ggrep', 'ugrep', 'fd', 'fdfind']); // 첫 낱말이 찾을 말이고 그 뒤가 폴더다
const VALUED = /^(?:-[ABCmgtTjdEMe]|--(?:glob|iglob|type|type-not|max-count|max-depth|context|after-context|before-context|threads|exclude|extension|regexp))$/; // 다음 낱말을 값으로 받는 옵션

// 셸 글 → 명령마다 [낱말]. 따옴표 안의 글은 한 낱말로 둔다 (커밋 메시지에 적힌 `find /`를 명령으로 보지 않게)
export function commands(src) {
  const s = src.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, '$3\n'), out = [[]];
  let word = null;
  const push = () => { if (word !== null) out.at(-1).push(word); word = null; }, cut = () => { push(); if (out.at(-1).length) out.push([]); };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") { const j = s.indexOf("'", i + 1), end = j < 0 ? s.length : j; word = (word ?? '') + s.slice(i + 1, end); i = end; }
    else if (c === '"') {
      let t = ''; for (i++; i < s.length && s[i] !== '"'; i++) t += s[i] === '\\' ? s[++i] ?? '' : s[i];
      word = (word ?? '') + t; for (const m of t.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) out.unshift(...commands(m[1] ?? m[2]));
    }
    else if (c === '\\') { if (s[i + 1] !== '\n') word = (word ?? '') + (s[i + 1] ?? ''); i++; }
    else if (c === '#' && word === null) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; }
    else if (/[;|&\n()`]/.test(c)) { if (c === '&' && (s[i - 1] === '>' || s[i + 1] === '>')) continue; if (c === '(' && word === '$') word = null; cut(); }
    else if (/\s/.test(c)) push();
    else word = (word ?? '') + c;
  }
  push(); return out.filter(x => x.length);
}

// 앞에 붙은 sudo·env·변수 대입을 떼고 진짜 명령부터
export function unwrap(w) {
  while (w.length && (WRAPS.has(basename(w[0])) || /^\w+=/.test(w[0]) || (w.wrapped && /^(?:-|\d)/.test(w[0])))) { w = Object.assign(w.slice(1), { wrapped: true }); }
  return w;
}

// 이 폴더 아래를 다 뒤지면 홈 전체가 들어가거나, 다른 앱의 데이터·외장 디스크가 들어가는가
export function wideRoot(path, cwd, home = homedir()) {
  const p = resolve(cwd || home, String(path).replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home).replace(/(?:\/\*+)+\/?$/, '') || '/');
  return p === '/' || p === home || home.startsWith(`${p}/`) || [`${home}/Library`, '/Volumes', '/System/Volumes', '/System/Volumes/Data'].includes(p);
}

// → 막을 폴더 (글 그대로), 없으면 null
export function wideSearch(command, cwd, home = homedir()) {
  let at = cwd || home;
  for (const raw of commands(String(command ?? ''))) {
    const w = unwrap(raw);
    if (!w.length) continue;
    const name = basename(w[0]), args = w.slice(1).filter((x, i, l) => !/^\d*[<>]/.test(x) && !/^\d*[<>]+$/.test(l[i - 1] ?? ''));
    if (name === 'cd' || name === 'pushd') { const to = args.find(x => !x.startsWith('-')) ?? home; at = resolve(at, to.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)); continue; }
    if (SHELLS.has(name)) { const i = args.findIndex(x => /^-\w*c$/.test(x)); const hit = i >= 0 && args[i + 1] ? wideSearch(args[i + 1], at, home) : null; if (hit) return hit; continue; }
    const flag = re => args.some(x => re.test(x)), words = args.filter((x, i) => !x.startsWith('-') && !VALUED.test(args[i - 1] ?? ''));
    let roots = null;
    if (name === 'find' || name === 'gfind' || name === 'bfs') {
      const rest = args.slice(args.findIndex(x => !/^-[HLPXxdsE]+$/.test(x))), n = rest.findIndex(x => /^[-(!]/.test(x)), depth = args[args.indexOf('-maxdepth') + 1];
      roots = args.includes('-maxdepth') && Number(depth) <= 1 ? [] : (n < 0 ? rest : rest.slice(0, n)); if (!roots.length && !args.includes('-maxdepth')) roots = ['.'];
    } else if (TEXT.has(name)) {
      if (/grep$/.test(name) && name !== 'ugrep' && !flag(/^-[a-zA-Z]*[rR]|^--(?:dereference-)?recursive/)) continue; // 파일 하나를 보는 grep
      if (flag(/^--(?:version|help|type-list)$/)) continue;
      roots = flag(/^(?:-e|--regexp|--files|-f)/) ? words : words.slice(1); if (!roots.length) roots = ['.'];
    } else if (name === 'du' || name === 'tree' || (name === 'ls' && flag(/^-\w*R/))) roots = words.length ? words : ['.'];
    else if (name === 'mdfind') { const i = args.indexOf('-onlyin'); roots = [i < 0 ? '/' : args[i + 1] ?? '/']; }
    const hit = roots?.find(r => wideRoot(r, at, home)); if (hit !== undefined) return hit === '.' ? at : hit;
  }
  return null;
}
