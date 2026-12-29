// 채팅의 AI가 돌린 것이 이 컴퓨터에서 소리를 내거나 CPU를 많이 쓰는지 본다. AI가 알리는 것에 기대지 않고 macOS와 프로세스 표에서 직접 읽는다
//   사용자가 켠 것(음악, 게임 등)은 띄우지 않는다. AI나 채널 실행기 아래에서 돌거나 Claude 세션 표시가 남은 것만 본다
//   소리: pmset이 알려 주는 "지금 소리를 내는 프로세스". 소리를 끄고 켠 브라우저는 스피커로 나지 않으므로 뺀다(muted). macOS만 된다. 3초마다 보므로 아주 짧은 소리는 놓칠 수 있다
//   CPU: 채팅마다 더한 것이 온 컴퓨터의 HOT만큼을 넘은 채 HOLD번 이어지면 (ps의 값은 최근 1분쯤의 평균이다)
//   끝난 것은 <ROOT>/load.json에 남겨 확인할 때까지 보인다. 화면은 ui/app/load.js
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import { ROOT } from './room.mjs';
import { agentOf } from './tmux.mjs';

const HOT = 1 / 3, HOLD = 3, KEEP = 30, DAY = 864e5;
const FILE = () => join(ROOT, 'load.json');
const run = (cmd, args) => new Promise(r => execFile(cmd, args, { maxBuffer: 32 << 20, timeout: 8000 }, (e, out) => r(String(out ?? ''))));

// pmset -g assertions → 지금 소리를 내는 프로세스 번호
export const soundPids = text => [...String(text).matchAll(/\(coreaudiod\)[^\n]*\n\s*Created for PID: (\d+)[^\n]*\n\s*Resources:[^\n]*\baudio-out\b/g)].map(m => Number(m[1]));
export const tableOf = text => new Map(String(text).split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/)).filter(Boolean).map(m => [Number(m[1]), { ppid: Number(m[2]), cpu: Number(m[3]), args: m[4] }]));
const roomIn = args => args.match(/\/debate\.mjs --room (.+?)(?: --\w|$)/)?.[1];
// 브라우저의 소리·화면 프로세스(XPC)는 부모가 없다. 같은 폴더에서 돈 브라우저를 부모로 본다. 맥에 든 WebKit(/System)은 누구 것인지 모른다
function parentOf(pid, table) {
  const p = table.get(pid); if (!p || p.ppid > 1) return p?.ppid;
  const at = p.args.match(/^(\/.+?)\/[^/]+\.xpc\//)?.[1]; if (!at || at.startsWith('/System/')) return p.ppid;
  for (const [q, v] of table) if (v.ppid > 1 && v.args.startsWith(`${at}/`)) return q;
  return p.ppid;
}
// → { room | null, top: 끌 때 여기부터, agent: AI 아래에서 도는가 }. AI와 채널 실행기 자신은 null
export function traceOf(pid, table) {
  let top = pid, room = null, agent = false; const seen = new Set();
  for (let p = pid; p > 1 && table.has(p) && !seen.has(p); p = parentOf(p, table)) {
    seen.add(p); const { args } = table.get(p), r = roomIn(args);
    if (r || agentOf(args)) { if (p === pid) return null; agent = true; if (r) { room = basename(r); break; } } else if (!agent) top = p;
  }
  return { room, top, agent };
}
// 소리를 끄고 켠 브라우저인가. Playwright와 Puppeteer는 화면 없이 켤 때 --mute-audio를 붙인다. macOS는 이것도 소리를 내는 것으로 알려 준다
export function muted(pid, table) {
  const off = p => /\s--mute-audio(?:\s|$)/.test(p?.args ?? ''), p = table.get(pid);
  return off(p) || (/\s--type=/.test(p?.args ?? '') && off(table.get(p.ppid))); // 브라우저의 소리 프로세스거나 그 부모인 브라우저
}
// 화면에 보일 이름: 프로그램과 스크립트의 이름만. 인자에는 비밀값이 있을 수 있어 싣지 않는다
export function nameOf(args) {
  const app = args.match(/\/([^/]+)\.app\/Contents\//)?.[1]; if (app) return app;
  const [cmd, ...rest] = args.split(/\s+/), file = rest.find(a => /^[^-=]+\.(?:[cm]?[jt]sx?|py|rb|sh)$/.test(a)), web = /ms-playwright|\.xpc/.test(cmd) ? 'Playwright' : null;
  return web ?? [basename(cmd), file && basename(file)].filter(Boolean).join(' ').slice(0, 60);
}
const under = (top, table) => { const all = [top]; for (let i = 0; i < all.length; i++) for (const p of table.keys()) if (!all.includes(p) && parentOf(p, table) === all[i]) all.push(p); return all; };

const readLog = () => { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
const saveLog = l => { writeFileSync(FILE() + '.tmp', JSON.stringify(l.slice(-KEEP)), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); };
const NOW = new Map(), WARM = new Map(); // 채팅|종류 → 지금 벌어지는 일, 아직 이어지는지 보는 중인 횟수
let table = new Map(), beat = 0, busy = false;

// chatOf({ room, pid }) → { id, title } | null. 표시(환경 변수)로 찾는 것은 부르는 쪽이 한다
export async function tickLoad({ chatOf, sound = process.platform === 'darwin' ? () => run('pmset', ['-g', 'assertions']) : () => '', ps = () => run('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,args=']), cores = cpus().length, now = Date.now() }) {
  if (busy) return; busy = true;
  try {
    const loud = soundPids(await sound()), full = beat++ % 3 === 0; if (!full && !loud.length && ![...NOW.values()].some(x => x.kind === 'sound')) return;
    table = tableOf(await ps()); const hit = new Map();
    const add = async (kind, pid, t, cpu) => { const c = await chatOf({ room: t.room, pid: t.top }); if (!c) return; const k = `${c.id}|${kind}`, h = hit.get(k) ?? { kind, chat: c.id, title: c.title, cpu: 0, hot: -1, tops: new Set() }; h.cpu += cpu; h.tops.add(t.top); if (cpu > h.hot) { h.hot = cpu; h.what = nameOf(table.get(pid).args); } hit.set(k, h); };
    for (const pid of loud) { const t = table.has(pid) && !muted(pid, table) && traceOf(pid, table); if (t) await add('sound', pid, t, 0); }
    if (full) {
      const tops = new Map(); // 끌 자리 → 거기서 도는 것들의 합과 가장 많이 쓰는 것
      for (const [pid, p] of table) { if (p.cpu < 1) continue; const t = traceOf(pid, table); if (!t) continue; const x = tops.get(t.top) ?? { t, cpu: 0, hot: 0, pid }; x.cpu += p.cpu; if (p.cpu > x.hot) { x.hot = p.cpu; x.pid = pid; } tops.set(t.top, x); }
      for (const x of tops.values()) if (x.t.agent ? x.cpu >= 10 : x.cpu >= 50) await add('cpu', x.pid, x.t, x.cpu);
    }
    let log = null; const kinds = full ? ['sound', 'cpu'] : ['sound'];
    for (const [k, h] of hit) {
      const share = h.cpu / (cores * 100), old = NOW.get(k);
      if (h.kind === 'cpu') { if (share < (old ? HOT / 2 : HOT)) { hit.delete(k); continue; } if (!old) { WARM.set(k, (WARM.get(k) ?? 0) + 1); if (WARM.get(k) < HOLD) continue; } }
      NOW.set(k, { ...old, id: old?.id ?? `${k}|${now}`, kind: h.kind, chat: h.chat, title: h.title, what: h.what, from: old?.from ?? now, seen: now, tops: [...h.tops], ...(h.kind === 'cpu' && { share: Math.min(1, share), peak: Math.min(1, Math.max(share, old?.peak ?? 0)) }) });
    }
    if (full) for (const k of [...WARM.keys()]) if (!hit.has(k) || NOW.has(k)) WARM.delete(k);
    for (const [k, x] of [...NOW]) if (kinds.includes(x.kind) && !hit.has(k)) { NOW.delete(k); const { tops, seen, share, ...o } = x; (log ??= readLog()).push({ ...o, to: seen }); }
    if (log) saveLog(log);
  } finally { busy = false; }
}
// 화면에 줄 것: 지금 벌어지는 일과, 끝났지만 아직 확인하지 않은 하루 안의 일
export const loadNow = (now = Date.now()) => ({ now: [...NOW.values()].map(({ tops, seen, ...x }) => x), past: readLog().filter(x => !x.ok && now - x.to < DAY).reverse() });
export const ackLoad = () => saveLog(readLog().map(x => ({ ...x, ok: true })));
// 지금 벌어지는 일 하나를 끈다. 번호는 화면에서 받지 않고 여기 적어 둔 것만 쓴다. 그사이 번호가 다른 프로그램으로 넘어갔으면 건드리지 않는다
export async function stopLoad(id, { ps = () => run('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,args=']), kill = process.kill.bind(process), wait = 3000 } = {}) {
  const x = [...NOW.values()].find(v => v.id === id); if (!x) return false;
  const old = table, t = tableOf(await ps()), all = [...new Set(x.tops.filter(p => t.get(p)?.args === old.get(p)?.args).flatMap(p => under(p, t)))].filter(p => p > 1 && p !== process.pid && !agentOf(t.get(p).args) && !roomIn(t.get(p).args));
  const send = (list, sig) => { for (const p of list) try { kill(p, sig); } catch {} };
  send(all, 'SIGTERM'); await new Promise(r => setTimeout(r, wait));
  const left = tableOf(await ps()); send(all.filter(p => left.get(p)?.args === t.get(p).args), 'SIGKILL'); return all.length > 0;
}
