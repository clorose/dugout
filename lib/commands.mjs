// 1:1 채널의 / 명령. 입력칸에 /를 치면 뜨는 목록 (웹 GET /api/rooms/<방>/commands, ui/app/slash.js)
//   /vsc는 화면이 바로 처리한다: 작업 폴더를 VS Code로 연다 (ui/app/input.js → lib/open-ui.mjs의 openCode). AI에게 보내지 않아 일하는 중에도 된다
//   /clear는 lycao가 직접 하므로 모든 AI에서 된다 (debate.mjs의 clearTalk). 나머지는 그 AI의 CLI가 스스로 알려 준 것만 보여 준다: 어댑터의 commands({ cwd })
//   목록은 CLI를 잠깐 켜서 받고 바로 끈다. 말은 보내지 않아서 토큰이 들지 않는다
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { rpcProcess } from './live-core.mjs';
import { t, currentLocale } from './i18n.mjs';

export const isClear = text => /^\/clear(\s|$)/i.test(String(text ?? '').trim());

const WAIT = 20_000, KEEP = 10 * 60_000;
// lycao의 단추와 겹치거나(모델·노력 수준), 터미널 화면에서만 뜻이 있거나, 프로그램끼리 쓰는 것
const HIDE = new Set(['clear', 'model', 'effort', 'color', 'focus', 'heapdump', 'debug', 'workflow-launch-exec', 'auto-mode-setup', 'rename', 'fast', 'output-style']);
const usable = c => c?.name && !HIDE.has(c.name) && !c.name.startsWith('__') && !/^\((removed|deprecated)\)|^Renamed to/i.test(c.description ?? '');
const FIRST = ['compact', 'context', 'usage', 'init', 'review', 'code-review', 'plan', 'goal', 'mcp'], NOARGS = new Set(['context', 'usage', 'init']); // 자주 쓰는 것을 앞에. NOARGS = 뒤에 붙일 말이 없어서 고르면 바로 보낸다
const HINT = new Set(['compact', 'review', 'goal']); // 붙일 말도 고른 언어로 보여 주는 것
const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// CLI가 준 목록 → 화면이 쓰는 모양 [{ name, hint, desc, run? }]. 자주 쓰는 명령의 설명은 고른 언어로 바꾼다
export function shapeCommands(list, locale = currentLocale()) {
  const seen = new Set(['clear', 'vsc']), rank = n => { const i = FIRST.indexOf(n); return i < 0 ? FIRST.length : i; };
  const rest = (list ?? []).filter(c => usable(c) && !seen.has(c.name) && seen.add(c.name)).sort((a, b) => rank(a.name) - rank(b.name)).map(c => {
    const own = FIRST.includes(c.name) && t(locale, `slash.${c.name}`), hint = HINT.has(c.name) ? t(locale, `slash.hint.${c.name}`) : one(c.argumentHint ?? c.input?.hint);
    return { name: c.name, hint: hint.length > 60 ? '' : hint, desc: own && own !== `slash.${c.name}` ? own : one(c.description).slice(0, 200), ...(NOARGS.has(c.name) && { run: true }) };
  });
  return [{ name: 'clear', hint: '', desc: t(locale, 'slash.clear'), run: true }, { name: 'vsc', hint: '', desc: t(locale, 'slash.vsc'), run: true }, ...rest];
}

const cache = new Map(); // `CLI 폴더` → { at, p }
export const forgetCommands = () => cache.clear(); // 스킬을 바꿨으면 다시 받는다
export async function commandsOf(adapter, cwd) {
  const k = `${adapter.name} ${cwd}`, had = cache.get(k);
  if (!adapter.commands) return shapeCommands([]);
  if (had && Date.now() - had.at < KEEP) return shapeCommands(await had.p);
  const p = adapter.commands({ cwd }).catch(() => null); cache.set(k, { at: Date.now(), p }); if (cache.size > 50) cache.delete(cache.keys().next().value);
  const l = await p; if (!l) cache.delete(k); // 못 받았으면 다음에 다시 묻는다
  return shapeCommands(l);
}

const within = (p, stop) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), WAIT); })]).finally(() => { clearTimeout(timer); stop(); }); };
export function claudeCommands(bin, cwd) {
  const c = spawn(bin, ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}'], { cwd, env: { ...process.env, PWD: cwd }, stdio: ['pipe', 'pipe', 'ignore'] });
  return within(new Promise((yes, no) => {
    c.on('error', no); c.on('close', () => no(new Error('closed'))); c.stdin.on('error', () => {});
    createInterface({ input: c.stdout }).on('line', l => { let e; try { e = JSON.parse(l); } catch { return; } if (e.type === 'control_response') yes(e.response?.response?.commands ?? []); });
    c.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'c', request: { subtype: 'initialize' } })}\n`);
  }), () => c.kill('SIGTERM'));
}
// ACP: 세션을 열면 available_commands_update로 온다
export function acpCommands(bin, cwd) {
  let got; const list = new Promise(r => { got = r; });
  const p = rpcProcess({ bin, args: ['acp'], cwd, version: '2.0', onCall: (m, q, ok, fail) => fail('unsupported'), onNote: (m, { update: u }) => { if (u?.sessionUpdate === 'available_commands_update') got(u.availableCommands ?? []); }, onGone: () => got(null) });
  const open = async () => { await p.call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'lycao', version: '0' } }); await p.call('session/new', { cwd, mcpServers: [] }); const l = await list; if (!l) throw new Error('closed'); return l; };
  return within(open(), p.kill);
}
// Codex는 / 명령을 글로 받지 않아서 lycao가 신호로 바꿔 보낸다 (lib/codex-live.mjs의 codexCall). 스킬은 이름으로 부른다
export function codexCommands(bin, cwd) {
  const p = rpcProcess({ bin, args: ['app-server'], cwd, onCall: (m, q, ok, fail) => fail('unsupported'), onNote: () => {}, onGone: () => {} });
  const open = async () => {
    await p.call('initialize', { clientInfo: { name: 'lycao', title: 'lycao', version: '0' }, capabilities: null }); p.note('initialized');
    const r = await p.call('skills/list', { cwds: [cwd] });
    return [{ name: 'compact' }, { name: 'review' }, ...(r.data ?? []).flatMap(x => x.skills ?? []).filter(s => s.enabled !== false).map(s => ({ name: s.name, description: s.interface?.shortDescription ?? s.shortDescription ?? s.description }))];
  };
  return within(open(), p.kill);
}
