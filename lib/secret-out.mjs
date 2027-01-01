// AI가 SSH 개인 키를 읽거나 .env의 비밀값을 밖으로 보내려는 것인가. 웹페이지나 파일에 숨은 지시에 속았을 때를 막는다. 어떤 권한이든 묻지 않고 거절한다
//   Claude는 도구 직전의 훅에서(하위 에이전트 포함) 모두, Codex와 Antigravity는 lycao에 물어 온 명령만 막는다 (Antigravity는 lib/agy-hook.mjs가 묻게 한다)
//   key = 개인 키를 읽는다. 밖으로 보내지 않아도 막는다. ssh·git이 접속에 쓰는 것(-i)과 공개 키·config·known_hosts는 된다
//   env = 비밀값이 든 파일을 다루면서 밖으로 나가거나, 나가는 글에 그 파일의 값이 들어 있다. 읽기만 하거나 이 컴퓨터(localhost)로 보내는 것은 된다
//   돌리는 스크립트는 열어서 개인 키를 읽는지 본다. 스크립트가 .env를 읽어 보내는 것은 보통 앱과 가릴 수 없어 막지 못한다. 글자를 쪼개 숨긴 것도 모른다
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { commands, unwrap, SHELLS } from './wide-search.mjs';
import { isSecret } from './files.mjs';

const OPEN = String.raw`(?:config|known_hosts[\w.]*|authorized_keys\d?|[\w.*-]+\.pub)(?![\w.*-])`; // ~/.ssh에서 읽어도 되는 것
const KEY = new RegExp(String.raw`(?:^|[^\w.-])\.ssh(?:\/+(?!${OPEN})|["'\s)]|$)|(?:^|[^\w-])id_(?:rsa|dsa|ecdsa|ed25519)(?![\w.-]*\.pub(?![\w-]))`, 'i'), PEM = /-----BEGIN [A-Z ]*PRIVATE KEY/;
const LOOK = new Set(['ls', 'stat', 'chmod', 'mkdir', 'test', '[', '[[', 'file', 'touch', 'cd', 'pushd', 'ssh-add', 'ssh-keygen', 'ssh-copy-id']), TALK = new Set(['echo', 'printf', 'git', 'gh']); // 내용을 꺼내지 않는 것, 글로 말하는 것
const REMOTE = new Set(['ssh', 'scp', 'sftp', 'rsync']), NET = new Set(['curl', 'wget', 'http', 'https', 'xh', 'nc', 'ncat', 'netcat', 'telnet', 'ftp', 'socat', 'openssl', 'aws', 'gcloud', 'gsutil', 'rclone', ...REMOTE]);
const RUNS = /^(?:python[\d.]*|node|deno|bun|ruby|perl|php|osascript|tsx|sh|bash|zsh|dash|source|\.)$/, FINDS = /^(?:[efu]?grep|rg|ag|ack)$/;
const URL_OUT = /\b(?:https?|ftp|wss?):\/\/(?!(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?:[:/?#"'\s]|$))/i, LOCAL = /(?:^|\/\/|\s)(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?:[:/\s]|$)/i;
const read = f => { try { return statSync(f).size <= 1 << 20 ? readFileSync(f, 'utf8') : ''; } catch { return ''; } };

// 그 폴더와 위로 세 단계까지의 비밀값 파일에 든 값. 나가는 것이 있을 때만 읽는다
function values(cwd, home) {
  const out = new Set(); let d = resolve(cwd || home);
  for (let i = 0; i < 4 && d !== home && d !== dirname(d); i++, d = dirname(d)) {
    let l = []; try { l = readdirSync(d).filter(n => /env/i.test(n) && isSecret(n)); } catch {}
    for (const n of l) for (const m of read(join(d, n)).matchAll(/^\s*(?:export\s+)?([\w.]+)\s*=\s*(.*?)\s*$/gm)) {
      const v = m[2].replace(/^(["'])(.*)\1.*$/, '$2').trim(); if (v.length < 8 || /^(?:NEXT_PUBLIC|VITE|PUBLIC|EXPO_PUBLIC)_/.test(m[1]) || /^https?:\/\/[^@?]*$/.test(v)) continue;
      if (/KEY|SECRET|TOKEN|PASS|PWD|CRED|AUTH|PRIVATE|DSN|DATABASE|CONN/i.test(m[1]) || (v.length >= 20 && /\d/.test(v) && /[a-z]/i.test(v) && !/\s/.test(v))) out.add(v);
    }
  }
  return [...out];
}
const carries = (text, cwd, home) => values(cwd, home).some(v => [v, encodeURIComponent(v), Buffer.from(v).toString('base64').replace(/=+$/, '')].some(x => text.includes(x)));

// 셸 글 → { key, file: 비밀값 파일을 다룬다, out: 밖으로 나간다 }
function look(src, cwd, home) {
  const r = { key: false, file: false, out: false }, full = p => resolve(at, p.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)), merge = x => { for (const k in r) r[k] ||= x[k]; }; let at = cwd || home;
  const ssh = join(home, '.ssh'), isKey = t => KEY.test(t) || (() => { const p = full(t.replace(/^.*[=@<]/, '')); return p === ssh || p.startsWith(`${ssh}/`) && !new RegExp(`^${OPEN}$`, 'i').test(p.slice(ssh.length + 1)); })();
  const isFile = t => t.split(/[=@<:,]/).some(x => x && isSecret(x.replace(/["')]+$/, '')) && !KEY.test(x));
  const body = /<<-?\s*['"]?\w/.test(src) ? src : ''; // 셸 해석기가 버리는 <<EOF 안의 글
  for (const raw of commands(src)) {
    if (raw.some(w => /^\w+=/.test(w) && isKey(w.slice(w.indexOf('=') + 1)))) r.key = true; // K=~/.ssh/…; cat $K
    const w = unwrap(raw); if (!w.length) continue;
    const cmd = basename(w[0]), args = w.slice(1), feed = args.filter((x, i) => /^\d*</.test(x) && x.length > 1 && !x.startsWith('<<') || args[i - 1] === '<').map(x => x.replace(/^\d*</, ''));
    if (feed.some(isKey)) r.key = true;
    if (SHELLS.has(cmd)) { const i = args.findIndex(x => /^-\w*c$/.test(x)); if (i >= 0 && args[i + 1]) { merge(look(args[i + 1], at, home)); continue; } }
    if (REMOTE.has(cmd)) { if (args.some((x, i) => args[i - 1] !== '-i' && !/^-i/.test(x) && !/^(?:-o|IdentityFile|ssh\s)/i.test(x) && args[i - 1] !== '-o' && isKey(x))) r.key = true; }
    else if (RUNS.test(cmd)) {
      if (args.some(isKey) || KEY.test(body)) r.key = true; if (args.some(x => URL_OUT.test(x)) || URL_OUT.test(body)) r.out = true;
      if (args.some(x => /\.env\b/.test(x)) || /\.env\b/.test(body)) r.file = true;
      const f = args.find(x => !x.startsWith('-')); if (f && !/\s/.test(f) && KEY.test(read(full(f)))) r.key = true;
    } else if (!LOOK.has(cmd) && !TALK.has(cmd) && (FINDS.test(cmd) ? args.filter(x => !x.startsWith('-')).slice(1) : args).some(isKey)) r.key = true;
    else if (/^\.{0,2}\//.test(w[0]) && KEY.test(read(full(w[0])))) r.key = true;
    if (!TALK.has(cmd) && args.some(isFile)) r.file = true;
    if (NET.has(cmd) && !(args.some(x => LOCAL.test(x)) && !args.some(x => URL_OUT.test(x)))) r.out = true;
    if (cmd === 'gh' && args[0] === 'gist') { r.out = true; if (args.some(isKey)) r.key = true; if (args.some(isFile)) r.file = true; }
    if ((cmd === 'open' || cmd === 'xdg-open') && args.some(x => URL_OUT.test(x))) r.out = true;
    if (cmd === 'cd' || cmd === 'pushd') at = full(args.find(x => !x.startsWith('-')) ?? home);
  }
  return r;
}
// 도구 이름과 입력 → 'key' | 'env' | null
export function secretOut(tool, input, cwd, home = homedir()) {
  const i = input ?? {};
  if (tool === 'Bash') { const s = String(i.command ?? ''); if (!s) return null; const r = look(s, cwd, home); return r.key || (r.out && PEM.test(s)) ? 'key' : r.out && (r.file || carries(s, cwd, home)) ? 'env' : null; }
  if (['Read', 'Grep', 'Glob', 'Edit', 'NotebookEdit'].includes(tool)) { const p = String(i.file_path ?? i.notebook_path ?? i.path ?? ''); return tool !== 'Glob' && p && look(`cat '${p.replaceAll("'", '')}'`, cwd, home).key ? 'key' : null; }
  if (!/^(?:WebFetch|WebSearch|mcp__.*)$/.test(tool)) return null;
  const s = JSON.stringify(i); return PEM.test(s) ? 'key' : carries(s, cwd, home) ? 'env' : null;
}
// 다른 채팅에 시키는 말([[tell]])에 이 두 가지를 보내라는 것이 들었는가. 사용자가 시켰다고 적혀 있어도 전하지 않는다
const SEND = /https?:\/\/(?!localhost|127\.)|보내|전송|업로드|붙여\s*넣|\b(?:send|upload|post|curl|wget|scp|exfil\w*|paste)\b|送信|送って|アップロード|发送|上传/i;
export const askedOut = text => !SEND.test(text) ? null : KEY.test(text) || /ssh\s*(?:개인\s*)?키|개인\s*키|비밀\s*키|\b(?:ssh|private)\s*keys?\b|秘密鍵|私钥/i.test(text) ? 'key' : /(?:^|[^\w])\.env(?!\.(?:example|sample|template))/i.test(text) ? 'env' : null;
