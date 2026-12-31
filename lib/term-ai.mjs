// 그냥 터미널(iTerm2, Terminal.app, SSH로 들어온 셸 등)에서 켠 Codex·Antigravity 찾기. Claude Code는 스스로 남기는 파일로 찾는다 (lib/sessions.mjs)
//   프로세스 표에서 터미널에 붙어 있는 것만 고른다. lycao·Orca·IDE가 뒤에서 켠 것(app-server, acp, exec, -p)은 터미널이 없거나 하위 명령이 다르다
//   어느 기록인지: Antigravity는 켜 둔 대화의 파일을 열고 있어서 정확히 안다. Codex는 기록을 열어 두지 않아서 작업 폴더와 켠 시각으로 고른다 (2026-12-31에 codex 0.179.0, agy 1.6.5로 확인)
//     같은 폴더에 Codex를 여럿 켜면 나중에 켠 것부터 최근 기록을 하나씩 갖는다
import { execFile } from 'node:child_process';
import { readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { agyFileOf, agyStatusOf } from './agy-sessions.mjs';
import { codexMeta, codexStatusOf, recentRollouts } from './codex-sessions.mjs';
import { agentOf } from './tmux.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };
// 대화 화면이 아닌 하위 명령과, 값을 하나 받는 옵션 (그 값을 하위 명령으로 읽지 않는다)
const OTHER = {
  codex: /^(?:exec|e|review|login|logout|mcp|mcp-server|app-server|exec-server|app|completion|sandbox|debug|apply|a|cloud|features|update|plugin|help)$/,
  agy: /^(?:acp|login|logout|mcp|update|plugin|plugins|install|models|help|changelog|agent|agents|agentview)$/,
};
const VALUED = /^(?:-[cmpsaCir]|--(?:config|agent|effort|mode|resume|project|settings|log-file|prompt-interactive|model|profile|sandbox|ask-for-approval|cd|image|add-dir|enable|disable|remote|conversation))$/;
export function isTalk(agent, args) {
  const t = String(args ?? '').trim().split(/\s+/), at = t.findIndex(x => agentOf(x) === agent), rest = t.slice(at + 1);
  if (at < 0 || at > 1 || agentOf(args) !== agent || !OTHER[agent] || rest.some(x => /^(?:--version|-V|--help|-h)$/.test(x)) || agent === 'agy' && rest.some(x => /^(?:-p|--print|--prompt)(?:=|$)/.test(x))) return false;
  const sub = rest.find((x, i) => !x.startsWith('-') && !VALUED.test(rest[i - 1] ?? ''));
  return !sub || !OTHER[agent].test(sub);
}
// 프로세스 표에서 대화 화면인 것 → [{ pid, agent, args }]. AI가 띄운 AI와 감싸는 프로세스(node → codex)의 안쪽은 뺀다
export function talksIn(table) {
  const out = [];
  for (const [pid, { ppid, args }] of table) {
    const agent = agentOf(args); if (!isTalk(agent, args)) continue;
    let nested = false; for (let q = ppid, i = 0; q > 1 && i < 12; q = table.get(q)?.ppid, i++) if (agentOf(table.get(q)?.args)) { nested = true; break; }
    if (!nested) out.push({ pid, agent, args });
  }
  return out;
}

const run = (cmd, args) => new Promise(r => execFile(cmd, args, { env: { ...process.env, LC_ALL: 'C' }, timeout: 5000, maxBuffer: 8 << 20 }, (err, out) => r(String(out ?? '')))); // lsof는 못 읽은 것이 하나만 있어도 1로 끝난다
// pid → { tty, started(ms) }. 터미널이 없는 것은 빠진다
async function ttysAt(pids) {
  const m = new Map();
  for (const l of (await run('ps', ['-o', 'pid=,tty=,lstart=', '-p', pids.join(',')])).split('\n')) { const x = l.trim().match(/^(\d+)\s+(\S+)\s+(.+)$/); if (x && !/^\?/.test(x[2]) && x[2] !== '-') m.set(Number(x[1]), { tty: x[2], started: Date.parse(x[3]) || 0 }); }
  return m;
}
// pid → { cwd, files }
async function opened(pids) {
  const m = new Map(pids.map(p => [p, { cwd: null, files: [] }]));
  if (process.platform === 'linux') {
    for (const [p, x] of m) { try { x.cwd = readlinkSync(`/proc/${p}/cwd`); for (const f of readdirSync(`/proc/${p}/fd`)) try { x.files.push(readlinkSync(`/proc/${p}/fd/${f}`)); } catch {} } catch {} }
    return m;
  }
  let x = null, fd = '';
  for (const l of (await run('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd,3-999', '-Ffn'])).split('\n')) {
    if (l[0] === 'p') x = m.get(Number(l.slice(1))); else if (l[0] === 'f') fd = l.slice(1); else if (l[0] === 'n' && x) { if (fd === 'cwd') x.cwd = l.slice(1); else x.files.push(l.slice(1)); }
  }
  return m;
}
const mtime = f => { try { return statSync(f).mtimeMs; } catch { return 0; } };
export function agyFileIn(files) {
  const ids = new Set(files.map(f => f.match(/\/(?:conversations|brain)\/([\w-]{36})(?:\.db|\/|$)/)?.[1]).filter(Boolean));
  return [...ids].map(agyFileOf).filter(Boolean).sort((a, b) => mtime(b) - mtime(a))[0] ?? null;
}
// Codex들 [{ pid, args, cwd, started }] → Map pid → 기록 파일. lycao가 켠 것과 exec의 기록은 고르지 않는다
export function codexFilesOf(list, rollouts = recentRollouts(40)) {
  const out = new Map(); if (!list.length) return out;
  const all = rollouts.map(r => ({ ...r, meta: codexMeta(r.file) })).filter(r => r.meta && r.meta.originator !== 'lycao' && r.meta.source !== 'exec'), used = new Set();
  const take = (x, r) => { if (r) { out.set(x.pid, r.file); used.add(r.file); } };
  for (const x of list) { const id = /\bresume\s+([0-9a-f-]{36})\b/.exec(x.args)?.[1]; if (id) take(x, all.find(r => r.meta.id === id)); } // 이어 연 대화
  for (const x of [...list].sort((a, b) => b.started - a.started)) if (!out.has(x.pid) && x.cwd) take(x, all.find(r => !used.has(r.file) && r.at >= x.started && real(r.meta.cwd ?? '') === real(x.cwd))); // 켠 뒤로 쓴 것만. 아직 말하지 않았으면 없다
  return out;
}

// 켜기 전에 시킨 일은 끝난 것이다 (답하는 중에 꺼진 대화를 이어 열면 기록에 끝이 없다)
export function statusOf(x, file) { const s = file ? (x.agent === 'agy' ? agyStatusOf : codexStatusOf)(file) : null; return s?.working && s.since < x.started - 1000 ? { ...s, working: false } : s; }
// → [{ pid, agent, tty, started, cwd, file, status }]   skip(pid) = 다른 출처에 이미 나온 것
let last = []; // 하나를 열 때 다시 찾지 않게 마지막 결과를 기억한다
export async function termAis(table, skip = () => false) {
  if (process.env.DUGOUT_ORCA && !process.env.DUGOUT_TERM_AI) return last = []; // 시험에서는 실제 터미널을 보지 않는다
  const talks = talksIn(table).filter(x => !skip(x.pid)); if (!talks.length) return last = [];
  const ttys = await ttysAt(talks.map(x => x.pid)), on = talks.filter(x => ttys.has(x.pid)); if (!on.length) return last = [];
  const at = await opened(on.map(x => x.pid)), list = on.map(x => ({ ...x, ...ttys.get(x.pid), ...at.get(x.pid) })), codex = codexFilesOf(list.filter(x => x.agent === 'codex'));
  return last = list.filter(x => x.cwd).map(({ files, args, ...x }) => { const file = x.agent === 'agy' ? agyFileIn(files) : codex.get(x.pid) ?? null; return { ...x, id: `tty:${x.pid}-${Math.round(x.started / 1000).toString(36)}`, file, status: statusOf(x, file) }; });
}
export const termAi = async (id, table) => last.find(x => x.id === id) ?? (await termAis(await table())).find(x => x.id === id) ?? null;
