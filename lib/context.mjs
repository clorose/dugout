// 컨텍스트: AI가 지금 대화에서 한 번에 읽고 있는 양과, 그 안에 무엇이 들었는지
//   양은 대화 기록 파일의 마지막 호출에서 읽는다. 답 하나에 붙은 usage는 그 차례에 부른 것을 다 더한 값이라 쓰지 않는다
//   안에 든 것은 Claude에게만 물을 수 있다(get_context_usage). 원래 대화를 건드리지 않게, 저장하지 않는 갈래로 잠깐 띄워 묻기만 하고 끈다. 말은 보내지 않는다
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CLAUDE_DIR, folderOf, usageOf } from './transcript.mjs';
import { codexUsageOf, recentRollouts } from './codex-sessions.mjs';
import { agyFileOf, agyUsageOf, isAgyFile } from './agy-sessions.mjs';
import { headOf } from './adopt.mjs';

const isCodex = f => basename(f).startsWith('rollout-');
// 사용자가 Claude에 정한 압축 크기. 모델이 더 담을 수 있어도 여기까지만 쓴다
export const claudeCap = () => { try { const n = JSON.parse(readFileSync(join(CLAUDE_DIR(), 'settings.json'), 'utf8')).autoCompactWindow; return Number.isFinite(n) && n > 0 ? n : null; } catch { return null; } };

const found = new Map(), missed = new Map(); // 세션 → 기록 파일, 못 찾은 때 (매번 폴더를 훑지 않게)
export function fileOf(cli, sessionId, cwd) {
  if (!['claude', 'codex', 'agy'].includes(cli) || !/^[\w-]+$/.test(sessionId ?? '')) return null;
  const k = `${cli}:${sessionId}`, had = found.get(k); if (had && existsSync(had)) return had;
  if (Date.now() - (missed.get(k) ?? 0) < 5000) return null;
  let f = null;
  if (cli === 'codex') f = recentRollouts(Infinity).find(x => x.file.endsWith(`-${sessionId}.jsonl`))?.file ?? null;
  else if (cli === 'agy') f = agyFileOf(sessionId);
  else {
    const root = join(CLAUDE_DIR(), 'projects'); let dirs = []; try { dirs = readdirSync(root); } catch {}
    f = [folderOf(cwd ?? ''), ...dirs].map(d => join(root, d, `${sessionId}.jsonl`)).find(existsSync) ?? null;
  }
  f ? found.set(k, f) : missed.set(k, Date.now());
  return f;
}
// 화면의 링이 쓰는 것 → { input, model, window?, cap? } | null
export function ringOf(file) {
  const agy = isAgyFile(file), codex = file && isCodex(file), u = !file ? null : agy ? agyUsageOf(file) : codex ? codexUsageOf(file) : usageOf(file); if (!u?.context) return null;
  const cap = codex || agy ? null : claudeCap();
  return { input: u.context, model: u.model ?? null, ...(u.window && { window: u.window }), ...(cap && { cap }) };
}
// 1:1 채널의 링. 기록 파일을 못 찾으면 null
export function roomRing(st) {
  const m = st?.mode === 'solo' ? st.members?.[0] : null;
  return m?.sessionId ? ringOf(fileOf(m.cli ?? m.id, m.sessionId, st.cwd)) : null;
}

// Claude의 답 → { total, max, parts, later } (많은 것부터). later = 필요할 때 불러오는 것이라 쓴 양에 들지 않는다
export function shape(r) {
  const l = (r?.categories ?? []).filter(c => c?.tokens > 0).map(c => ({ id: String(c.id ?? c.name), name: String(c.name ?? c.id), n: c.tokens, later: !!c.isDeferred })).sort((a, b) => b.n - a.n);
  if (!l.length || !(r.maxTokens > 0)) return null;
  const pick = later => l.filter(x => x.later === later).map(({ id, name, n }) => ({ id, name, n }));
  return { total: r.totalTokens, max: r.maxTokens, parts: pick(false), later: pick(true) };
}
const asked = new Map(); // 기록 파일 → { at: 기록이 바뀐 때, p } 바뀌지 않았으면 다시 묻지 않는다
export function insideOf(file, { bin = 'claude', wait = 15_000 } = {}) {
  if (!file || isCodex(file) || isAgyFile(file)) return Promise.resolve(null);
  const at = statSync(file).mtimeMs, had = asked.get(file); if (had?.at === at) return had.p;
  const p = probe(file, at, bin, wait); asked.set(file, { at, p }); if (asked.size > 50) asked.delete(asked.keys().next().value);
  p.then(v => { if (!v && asked.get(file)?.p === p) asked.delete(file); });
  return p;
}
const probe = (file, at, bin, wait) => new Promise(resolve => {
  const cwd = headOf(file, at)?.cwd, model = usageOf(file)?.model; if (!cwd || !existsSync(cwd)) return resolve(null);
  const c = spawn(bin, ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--resume', basename(file, '.jsonl'), '--fork-session', '--no-session-persistence',
    '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', ...(model ? ['--model', model] : [])], { cwd, env: { ...process.env, PWD: cwd }, stdio: ['pipe', 'pipe', 'ignore'] });
  const end = v => { clearTimeout(t); resolve(v); c.kill('SIGTERM'); }, t = setTimeout(() => end(null), wait);
  c.on('error', () => end(null)); c.on('close', () => end(null)); c.stdin.on('error', () => {});
  createInterface({ input: c.stdout }).on('line', l => { let e; try { e = JSON.parse(l); } catch { return; } if (e.type === 'control_response') end(e.response?.subtype === 'success' ? shape(e.response.response) : null); });
  c.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'c', request: { subtype: 'get_context_usage' } })}\n`);
});
