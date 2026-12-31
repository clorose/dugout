// Codex 대화 기록(~/.codex/sessions/**/rollout-*.jsonl) 읽기. 읽기만 한다.
//   response_item(message): user(input_text), assistant(phase: commentary = 도중 생각, final_answer = 최종 답)
//   event_msg(token_count): 누적/마지막 토큰(컨텍스트)과 모델
//   event_msg(task_started / task_complete): 일하는 중 · 끝남 상태
import { codexPerm } from './perm.mjs';
import { openSync, readSync, fstatSync, closeSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { firstLine } from './preview.mjs';
import { brief, weigh, lastPage, timed } from './steps.mjs';

export const CODEX_DIR = () => process.env.DUGOUT_CODEX_DIR ?? join(homedir(), '.codex');
const CHUNK = 512 * 1024;
const real = p => { try { return realpathSync(p); } catch { return p; } };

const SYS_RE = /^(?:<(?:environment_context|INSTRUCTIONS|permissions instructions|collaboration_mode|skill|turn_aborted)\b|# AGENTS\.md instructions)/;
function extractText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.filter(x => x && ['input_text', 'output_text', 'text'].includes(x.type) && typeof x.text === 'string').map(x => x.text).join('\n').trim();
}

// 도구 한 번이 끝난 줄 → { tool, what } | null. 말과 생각, 압축은 도구가 아니다
const CODEX_READS = ['read', 'list_files'];
function codexTool(p) {
  if (p.type === 'function_call' && p.name === 'shell_command') { try { return brief('Bash', { command: JSON.parse(p.arguments).command }); } catch { return null; } } // 예전 Codex
  const i = p.type === 'item_completed' ? p.item : null; if (!i) return null;
  if (i.type === 'CommandExecution') { const c = i.parsed_cmd ?? [], kind = t => c.length > 0 && c.every(x => t.includes(x.type)); return brief(kind(CODEX_READS) ? 'Read' : kind(['search']) ? 'Grep' : 'Bash', { command: c.map(x => x.cmd).filter(Boolean).join('; ') || i.command?.at(-1) }); }
  if (i.type === 'FileChange') return brief('Edit', { path: Object.keys(i.changes ?? {}).map(f => basename(f)).join(' ') });
  if (i.type === 'ImageView') return brief('Read', { file_path: i.path });
  if (i.type === 'McpToolCall') return brief(i.tool, i.arguments ?? {});
  return i.type === 'Extension' ? brief(/^web\./.test(i.kind) ? 'WebSearch' : i.kind, { query: i.query }) : null;
}
// 기록 한 줄 → { role: 'user'|'ai'|'think', text, ts, images? } | null
//   think면 도구 한 번({ role: 'tool', tool, what })과 차례가 끝날 때 적힌 걸린 시간({ role: 'took', took })도 준다
export function codexTurnOf(e, think = false) {
  if (think && e?.payload) {
    const ts = Date.parse(e.timestamp) || null, d = codexTool(e.payload); if (d) return { role: 'tool', text: '', ts, ...d };
    if (e.payload.type === 'task_complete' && e.payload.duration_ms >= 0) return { role: 'took', text: '', ts, took: Math.round(e.payload.duration_ms / 1000) };
  }
  if (!e || e.type !== 'response_item' || e.payload?.type !== 'message') return null;
  const p = e.payload, ts = Date.parse(e.timestamp) || null;
  if (p.role === 'user') {
    const text = extractText(p.content);
    const images = Array.isArray(p.content) ? p.content.filter(x => x?.type === 'input_image').length : 0;
    if ((!text || SYS_RE.test(text)) && !images) return null;
    return { role: 'user', text: SYS_RE.test(text) ? '' : text, ts, ...(images && { images }) };
  }
  if (p.role === 'assistant') {
    const text = extractText(p.content); if (!text) return null;
    if (p.phase === 'commentary') return think ? { role: 'think', text, ts } : null;
    return { role: 'ai', text, ts };
  }
  return null;
}

// 끝(before가 없으면 파일 끝)에서 앞으로 limit개까지 → { items: [{ at, role, text, ts }], start }
//   of = 줄 하나를 읽는 함수. 한 줄에서 여럿을 주면(Antigravity: lib/agy-sessions.mjs) 자리를 하나씩 뒤로 매기고, 그 줄은 쪽 사이에서 나누지 않는다
export function readCodexTurns(file, { before = null, limit = 40, maxBytes = Infinity, think = false, of = codexTurnOf } = {}) {
  let fd; try { fd = openSync(file, 'r'); } catch { return { items: [], start: 0 }; }
  try {
    const size = fstatSync(fd).size, end = Math.min(before ?? size, size), items = [], inner = new Set(); // inner = 줄의 첫 것이 아닌 자리
    let pos = end, rest = [], start = end;
    while (pos > 0 && weigh(items) < limit && end - pos < maxBytes) {
      const n = Math.min(CHUNK, pos), buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, pos - n); pos -= n;
      const cut = pos > 0 ? buf.indexOf(10) : -1;
      if (pos > 0 && cut < 0) { rest.unshift(buf); continue; }
      const block = Buffer.concat([buf.subarray(cut + 1), ...rest]), base = pos + cut + 1;
      rest = [buf.subarray(0, cut + 1)];
      const found = [];
      for (let i = 0; i < block.length;) {
        let j = block.indexOf(10, i); if (j < 0) j = block.length;
        if (j > i) { let t = null; try { t = of(JSON.parse(block.toString('utf8', i, j)), think); } catch {} for (const [k, x] of [t ?? []].flat().entries()) { found.push({ at: base + i + k, ...x }); if (k) inner.add(base + i + k); } }
        i = j + 1;
      }
      items.unshift(...found); start = base;
    }
    let cut = lastPage(items, limit); while (cut && inner.has(items[cut]?.at)) cut--; if (cut) { items.splice(0, cut); start = items[0]?.at ?? start; }
    return { items: think ? timed(items) : items, start };
  } finally { closeSync(fd); }
}

export function tailOf(file, max) {
  try {
    const fd = openSync(file, 'r');
    try { const size = fstatSync(fd).size, n = Math.min(size, max), b = Buffer.alloc(n); readSync(fd, b, 0, n, size - n); return b.toString('utf8'); }
    finally { closeSync(fd); }
  } catch { return ''; }
}

// 끝부분에서 최신 누적 토큰 · 마지막 컨텍스트 · 모델 읽기
export function codexUsageOf(file) {
  const text = tailOf(file, 512 * 1024); if (!text) return null;
  let total = null, last = null, model = null, effort = null, perm = null, window = null;
  for (const l of text.split('\n')) {
    if (!l.includes('"token_count"') && !l.includes('"turn_context"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (e.type === 'turn_context' && e.payload?.model) { model = e.payload.model; effort = e.payload.effort ?? null; perm = codexPerm(e.payload); }
    if (e.type === 'event_msg' && e.payload?.type === 'token_count' && e.payload.info) {
      if (e.payload.info.total_token_usage) total = e.payload.info.total_token_usage;
      if (e.payload.info.last_token_usage) last = e.payload.info.last_token_usage;
      if (e.payload.info.model_context_window) window = e.payload.info.model_context_window;
    }
  }
  if (!total) return null;
  const cached = total.cached_input_tokens ?? 0, input = total.input_tokens ?? 0;
  const output = (total.output_tokens ?? 0) + (total.reasoning_output_tokens ?? 0);
  const context = last?.input_tokens ?? 0;
  return input || output ? { input, cached, output, ...(context && { context }), ...(window && { window }), ...(model && { model }), ...(effort && { effort }), ...(perm && { perm }) } : null;
}

// 끝부분에서 작업 상태(일하는 중/끝남)와 마지막 답 읽기
export function codexStatusOf(file) {
  let working = false, since = null, found = false;
  for (const bytes of [256 * 1024, 2 * 1024 * 1024, 8 * 1024 * 1024]) {
    const text = tailOf(file, bytes); if (!text) return null;
    working = false; since = null; found = false;
    for (const l of text.split('\n')) {
      if (!l.includes('"task_started"') && !l.includes('"task_complete"') && !l.includes('"turn_aborted"')) continue;
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.type === 'event_msg' && e.payload?.type === 'task_started') { working = true; found = true; since = Date.parse(e.timestamp) || since; }
      if (e.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(e.payload?.type)) { // turn_aborted = 사용자가 중단했다
        working = false; found = true; since = Date.parse(e.timestamp) || since; }
    }
    if (found) break;
    try { if (statSync(file).size <= bytes) break; } catch { break; }
  }
  const { items } = readCodexTurns(file, { limit: 20, maxBytes: 256 * 1024 });
  const u = items.findLast(x => x.role === 'user' && x.text), a = items.findLast(x => x.role === 'ai' && x.text);
  return { working, since, user: u && { text: firstLine(u.text), ts: u.ts }, reply: a && { text: firstLine(a.text), ts: a.ts } };
}

// 첫 줄(session_meta). 지시문이 통째로 들어 있어 수십 KB일 수 있다
const META_MAX = 4 << 20;
export function codexMeta(file) {
  let fd; try { fd = openSync(file, 'r'); } catch { return null; }
  try {
    let head = Buffer.alloc(0), end = -1;
    while (end < 0 && head.length < META_MAX) {
      const buf = Buffer.alloc(64 * 1024), n = readSync(fd, buf, 0, buf.length, head.length); if (!n) break;
      head = Buffer.concat([head, buf.subarray(0, n)]); end = head.indexOf(10);
    }
    const e = JSON.parse(head.toString('utf8', 0, end < 0 ? head.length : end));
    return e?.type === 'session_meta' ? e.payload : null;
  } catch { return null; } finally { closeSync(fd); }
}

// 사용자가 직접 쓴 대화인가. lycao(예전 이름 포함)가 켠 것, codex exec, 하위 에이전트의 것은 아니다. source는 터미널에서 켜도 vscode라고 적힐 때가 있어 믿지 않는다 (2026-12-31에 codex 0.179.0으로 확인)
export const byHand = m => !!m && !['lycao', 'duggle', 'dugout', 'codex_exec'].includes(m.originator) && m.source !== 'exec' && typeof m.source !== 'object' && !['subagent', 'guardian_review'].includes(m.thread_source);
export function recentRollouts(limit = 40) {
  const root = join(CODEX_DIR(), 'sessions'), out = [];
  const walk = (d, depth) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = join(d, e.name);
      if (e.isDirectory() && depth > 0) walk(p, depth - 1);
      else if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        try { out.push({ file: p, at: statSync(p).mtimeMs }); } catch {}
      }
    }
  };
  walk(root, 4);
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

// 작업 폴더(cwd)와 일치하는 가장 최근 Codex rollout 파일을 찾는다 (hints가 있으면 내용이 겹치는 것 우선)
const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export function findCodexTranscript(cwd, hints = []) {
  if (!cwd) return null;
  const target = real(cwd), want = [...new Set(hints.map(flat).filter(t => t.length > 3))].slice(-6);
  const cands = [];
  for (const { file, at } of recentRollouts(40)) {
    const meta = codexMeta(file);
    if (meta?.cwd && real(meta.cwd) === target) cands.push({ file, at });
  }
  if (!cands.length) return null;
  if (!want.length || cands.length === 1) return cands[0].file;
  let best = cands[0].file, most = 0;
  for (const { file } of cands.slice(0, 8)) {
    const have = new Set(readCodexTurns(file, { limit: 30, maxBytes: 2 << 20 }).items.map(x => flat(x.text)));
    const n = want.filter(t => have.has(t)).length;
    if (n > most) { most = n; best = file; }
    if (n === want.length) break;
  }
  return best;
}
