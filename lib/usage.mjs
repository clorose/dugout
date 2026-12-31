// 구독 한도를 얼마나 썼는지 (설정의 내 모델과 채팅의 사용량 칸: 웹 GET /api/usage). AI를 부르지 않고 각 CLI가 자기 계정의 한도를 읽는 명령만 실행해서 토큰이 들지 않는다
//   Claude = stream-json 제어 요청 get_usage, Codex = app-server의 account/rateLimits/read, Antigravity = agy -p "/usage". GLM은 읽는 방법이 없다 (2026-12-28에 확인)
//   답에는 계정 번호와 요금제도 들어 있다. 쓴 비율과 초기화 시각만 꺼내고 나머지는 돌려주거나 적지 않는다
// → { claude: [{ name, windows: [{ kind: '5h' | 'week', used: 0~100, at: 초기화 시각(ms) | null }] }] | null(못 읽었다) }. name = 한도를 따로 세는 모델 묶음, 하나뿐이면 null
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { adapters } from '../adapters/index.mjs';
import { rpcProcess } from './live-core.mjs';
import { markSaid } from './own.mjs';
import { findOnPath } from './setup.mjs';

const WAIT = 20_000, KEEP = 60_000;
const pct = n => Math.max(0, Math.min(100, Math.round(n))), when = t => { const n = typeof t === 'number' ? t * 1000 : Date.parse(t ?? ''); return Number.isFinite(n) ? n : null; };
const groups = l => { const out = l.map(g => ({ name: g.name ?? null, windows: g.windows.filter(w => w && Number.isFinite(w.used)) })).filter(g => g.windows.length); return out.length ? out : null; };

export function claudeWindows(r) {
  const l = r?.rate_limits ?? {}, one = (kind, w) => w && typeof w.utilization === 'number' ? { kind, used: pct(w.utilization), at: when(w.resets_at) } : null;
  return groups([{ windows: [one('5h', l.five_hour), one('week', l.seven_day)] }, ...['Opus', 'Sonnet'].map(name => ({ name, windows: [one('week', l[`seven_day_${name.toLowerCase()}`])] }))]);
}
const KIND = { 300: '5h', 10080: 'week' };
export const codexWindows = r => groups([{ windows: [r?.rateLimits?.primary, r?.rateLimits?.secondary].map(w => w && KIND[w.windowDurationMins] && typeof w.usedPercent === 'number' ? { kind: KIND[w.windowDurationMins], used: pct(w.usedPercent), at: when(w.resetsAt) } : null) }]);
export const agyWindows = r => groups((r?.command?.data?.groups ?? []).map(g => ({ name: String(g.name ?? '').replace(/ models$/i, '').replace(' and ', ' · '),
  windows: ['5h', 'weekly'].map(k => g.buckets?.find(b => b.window === k)).map(b => b && typeof b.remaining_fraction === 'number' ? { kind: b.window === '5h' ? '5h' : 'week', used: pct((1 - b.remaining_fraction) * 100), at: when(b.reset_time) } : null) })));

const within = (p, stop) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), WAIT); })]).finally(() => { clearTimeout(t); stop(); }); };
export function claudeUsage(bin) {
  const c = spawn(bin, ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}'], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] });
  const ask = subtype => c.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: subtype, request: { subtype } })}\n`);
  return within(new Promise((yes, no) => {
    c.on('error', no); c.on('close', () => no(new Error('closed'))); c.stdin.on('error', () => {});
    createInterface({ input: c.stdout }).on('line', l => { let e; try { e = JSON.parse(l); } catch { return; } if (e.type !== 'control_response') return; e.response?.request_id === 'initialize' ? ask('get_usage') : yes(claudeWindows(e.response?.response)); });
    ask('initialize');
  }), () => c.kill('SIGTERM'));
}
export function codexUsage(bin) {
  const p = rpcProcess({ bin, args: ['app-server'], cwd: tmpdir(), onCall: (m, q, ok, fail) => fail('unsupported'), onNote: () => {}, onGone: () => {} });
  return within((async () => { await p.call('initialize', { clientInfo: { name: 'lycao', title: 'lycao', version: '0' }, capabilities: null }); p.note('initialized'); return codexWindows(await p.call('account/rateLimits/read')); })(), p.kill);
}
export const agyUsage = bin => new Promise((yes, no) => { markSaid('/usage'); /* 지난 대화로 저장하지 않게 */ execFile(bin, ['-p', '/usage', '--output-format', 'json'], { cwd: tmpdir(), timeout: WAIT }, (e, out) => { try { yes(agyWindows(JSON.parse(out))); } catch { no(e ?? new Error('parse')); } }).stdin?.end(); });

// 설정을 여닫을 때마다 CLI를 켜지 않게 1분 동안은 읽은 것을 다시 준다. 못 읽은 것은 다음에 다시 읽는다
const had = new Map(); // CLI → { at, windows: Promise }
export async function usageNow({ fresh = false, now = Date.now() } = {}) {
  const l = Object.values(adapters).filter(a => a.usage && findOnPath(a.bin));
  return Object.fromEntries(await Promise.all(l.map(async a => {
    let h = had.get(a.name);
    if (!h || h.done && (fresh || now - h.at > KEEP)) { h = { at: now }; h.windows = a.usage().catch(() => null).then(w => { h.done = true; if (!w) had.delete(a.name); return w; }); had.set(a.name, h); }
    return [a.name, await h.windows];
  })));
}
