// Claude Code 대화 기록(~/.claude/projects/<폴더>/<세션 ID>.jsonl)에서 사용자가 시킨 말과 AI의 답을 읽는다. 읽기만 한다.
// 기록은 수백 MB일 수 있어서 끝에서부터 한 쪽씩 읽는다. 더 앞은 before(줄이 시작하는 바이트 위치)를 주고 이어 읽는다.
import { claudePerm } from './perm.mjs';
import { firstLine } from './preview.mjs';
import { brief, weigh, lastPage, timed } from './steps.mjs';
import { openSync, readSync, fstatSync, closeSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const CLAUDE_DIR = () => process.env.DUGOUT_CLAUDE_DIR ?? join(homedir(), '.claude');
const CHUNK = 512 * 1024;
export const folderOf = cwd => cwd.replace(/[^a-zA-Z0-9]/g, '-');
export const transcriptOf = (cwd, id) => join(CLAUDE_DIR(), 'projects', folderOf(cwd), `${id}.jsonl`);
export const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x?.type === 'text').map(x => x.text).join('\n') : '';

// 사용자가 쓴 글만 남긴다. 붙여넣은 글은 감싼 태그만 벗기고, 명령은 "/이름 인자"로, 프로그램이 넣은 글은 뺀다 → { text, cmd? }
function userText(raw) {
  const cmd = raw.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (cmd && /^\s*<command-/.test(raw)) return { text: `${cmd[1].trim()} ${raw.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? ''}`.trim(), cmd: true };
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<\/?pasted_content\b[^>]*>/g, '').trim();
  return { text: /^<(task-notification|local-command|bash-|command-|user-prompt-submit-hook)/.test(text) || /^\[Request interrupted/.test(text) ? '' : text };
}
function msgUsage(m) {
  const u = m?.usage; if (!u || typeof u !== 'object') return null;
  const cached = u.cache_read_input_tokens ?? 0, input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached, output = u.output_tokens ?? 0;
  return input || output ? { input, cached, output, ...(m.model && { model: m.model }) } : null;
}
// Stop Hook이 답을 돌려보낸 줄이면 그 이유, 아니면 null
export const hookOf = content => /^Stop hook feedback:\s*([\s\S]*)/.exec(textOf(content))?.[1].trim() || null;
// 기록 한 줄 → { role: 'user'|'ai', text, ts, cmd?, usage? } | null (도구 결과·생각·하위 에이전트·요약·알림은 뺀다)
// think: AI의 생각(thinking 칸)도 { role: 'think' }로, Stop Hook이 돌려보낸 것은 { role: 'hook' }으로 돌려준다('hook'이면 Hook만). 압축한 자리는 { role: 'compact', from, to }로. true면 도구 한 번도 { role: 'tool', tool, what }으로, 사용자 말이 아닌 것(백그라운드 작업이 끝났다는 알림 등)으로 시작한 차례는 { role: 'begin' }으로 준다. 대화 화면과 옮겨 오기만 쓴다 (마지막 답, 감독, 브리핑은 글만 본다)
export function turnOf(e, think = false) {
  if (think && e?.isMeta && e.type === 'user' && !e.isSidechain) { const text = hookOf(e.message?.content); if (text) return { role: 'hook', text, ts: Date.parse(e.timestamp) || null }; }
  if (think && e?.type === 'system' && e.subtype === 'compact_boundary' && !e.isSidechain) return { role: 'compact', text: '', ts: Date.parse(e.timestamp) || 0, from: e.compactMetadata?.preTokens ?? null, to: null, ...(e.compactMetadata?.trigger === 'auto' && { auto: true }), ...(e.entrypoint === 'orca' && { orca: true }) };
  if (!e || e.isSidechain || e.isMeta || e.isCompactSummary) return null;
  const ts = Date.parse(e.timestamp) || null;
  if (e.type === 'assistant') {
    const text = textOf(e.message?.content).trim();
    if (text === 'No response requested.' && e.message?.model?.startsWith('<')) return null; // 답을 멈춘 뒤 Claude Code가 채워 넣는 말
    if (text) { const usage = msgUsage(e.message); return { role: 'ai', text, ts, ...(usage && { usage }), ...(think === true && e.message.stop_reason === 'end_turn' && { end: true }) }; }
    if (think !== true || !Array.isArray(e.message?.content)) return null;
    const use = e.message.content.find(x => x?.type === 'tool_use'); if (use) return { role: 'tool', text: '', ts, ...brief(use.name, use.input) };
    const th = e.message.content.filter(x => x?.type === 'thinking').map(x => x.thinking ?? '').join('\n').trim();
    return th ? { role: 'think', text: th, ts } : null;
  }
  // 일하는 도중에 보낸 말은 첨부로 남는다
  const a = e.type === 'attachment' && e.attachment?.type === 'queued_command' && e.attachment.commandMode === 'prompt' && !e.attachment.isMeta ? e.attachment : null;
  if (!a && (e.type !== 'user' || !e.message)) return null;
  const starts = think === true && !a && !(Array.isArray(e.message.content) && e.message.content.some(x => x?.type === 'tool_result')), begin = starts ? { role: 'begin', text: '', ts } : null;
  const from = (a ?? e).origin?.kind; if (from && from !== 'human') return begin;
  const content = a ? a.prompt : e.message.content, { text, cmd } = userText(textOf(content));
  const images = Array.isArray(content) ? content.filter(x => x?.type === 'image').length : 0;
  return text || images ? { role: 'user', text, ts, ...(images && { images }), ...(cmd && { cmd }), ...(starts && { begin: true }) } : begin;
}

// 끝(before가 없으면 파일 끝)에서 앞으로 limit개까지 → { items: [{ at, role, text, ts }], start }  start = 더 읽을 때 줄 before, 0이면 처음까지 다 읽었다
export function readTurns(file, { before = null, limit = 40, maxBytes = Infinity, think = false } = {}) {
  let fd; try { fd = openSync(file, 'r'); } catch { return { items: [], start: 0 }; }
  try {
    const size = fstatSync(fd).size, end = Math.min(before ?? size, size), items = [];
    let pos = end, rest = [], start = end;
    while (pos > 0 && weigh(items) < limit && end - pos < maxBytes) {
      const n = Math.min(CHUNK, pos), buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, pos - n); pos -= n;
      // 줄 중간에서 잘린 앞부분은 다음 덩어리와 이어 붙인다 (한 줄이 덩어리보다 클 수 있다)
      const cut = pos > 0 ? buf.indexOf(10) : -1;
      if (pos > 0 && cut < 0) { rest.unshift(buf); continue; }
      const block = Buffer.concat([buf.subarray(cut + 1), ...rest]), base = pos + cut + 1;
      rest = [buf.subarray(0, cut + 1)];
      const found = [];
      for (let i = 0; i < block.length;) {
        let j = block.indexOf(10, i); if (j < 0) j = block.length;
        if (j > i) { let t = null; try { t = turnOf(JSON.parse(block.toString('utf8', i, j)), think); } catch {} if (t) found.push({ at: base + i, ...t }); }
        i = j + 1;
      }
      items.unshift(...found); start = base;
    }
    const cut = lastPage(items, limit); if (cut) { items.splice(0, cut); start = items[0]?.at ?? start; }
    return { items: think ? withPacks(think === true ? timed(items) : items, file) : items, start };
  } finally { closeSync(fd); }
}

// 마지막으로 도구 하나를 마친 시각과, 아직 끝나지 않은 도구가 있는지 → { at, pending } | null. 하위 에이전트의 것은 뺀다
export function lastStep(file, maxBytes = 1 << 20) {
  let at = null; const open = new Set();
  for (const l of tailOf(file, maxBytes).split('\n')) {
    if (!l.includes('"tool_use"') && !l.includes('"tool_result"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (e.isSidechain || !Array.isArray(e.message?.content)) continue;
    for (const x of e.message.content) if (x?.type === 'tool_use') open.add(x.id); else if (x?.type === 'tool_result') { open.delete(x.tool_use_id); at = Date.parse(e.timestamp) || at; }
  }
  return at == null ? null : { at, pending: open.size > 0 };
}
// 이번 차례에 불러 놓고 아직 결과를 못 받은 도구 → Map(호출 ID → 부른 때). 꺼지면서 결과 없이 남은 호출은, 사용자가 다음 말을 하면 버린다
const OPEN_CACHE = new Map();
export function openCalls(file, maxBytes = 1 << 20) {
  let st; try { st = statSync(file); } catch { return new Map(); }
  const had = OPEN_CACHE.get(file); if (had?.size === st.size && had.mtimeMs === st.mtimeMs) return had.open;
  const open = new Map();
  for (const l of tailOf(file, maxBytes).split('\n')) {
    if (!l.includes('"tool_use"') && !l.includes('"user"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (e.isMeta || !['user', 'assistant'].includes(e.type) || e.isSidechain && !SIDE.test(file)) continue;
    const c = e.message?.content; if (!Array.isArray(c)) { if (e.type === 'user') open.clear(); continue; }
    if (e.type === 'user' && c.some(x => x?.type === 'text')) open.clear();
    for (const x of c) if (x?.type === 'tool_use') open.set(x.id, Date.parse(e.timestamp) || 0); else if (x?.type === 'tool_result') open.delete(x.tool_use_id);
  }
  OPEN_CACHE.set(file, { size: st.size, mtimeMs: st.mtimeMs, open }); if (OPEN_CACHE.size > 100) OPEN_CACHE.delete(OPEN_CACHE.keys().next().value);
  return open;
}
function tailOf(file, max) {
  try { const fd = openSync(file, 'r'); try { const size = fstatSync(fd).size, n = Math.min(size, max), b = Buffer.alloc(n); readSync(fd, b, 0, n, size - n); return b.toString('utf8'); } finally { closeSync(fd); } } catch { return ''; }
}
// 터미널에서 직접 쳐서 Claude Code의 대기열에 있는 말. 기록에 넣고(enqueue) 뺀(dequeue, remove, popAll) 것이 남는다 → [글]
// dequeue에는 무엇을 뺐는지 없어서, 남은 수와 그 뒤에 대화에 나온 말로 맞춘다. 일하는 중일 때만 부른다
export function waitingIn(file, maxBytes = 2 << 20) {
  let q = [];
  for (const l of tailOf(file, maxBytes).split('\n')) {
    if (!l.includes('"queue-operation"') && !l.includes('"user"') && !l.includes('"queued_command"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (e.type !== 'queue-operation') { const t = turnOf(e); if (t?.role === 'user' && t.text) q = q.filter(x => !x.text || !flat(t.text).includes(flat(x.text))); continue; }
    if (e.operation === 'enqueue') q.push({ raw: e.content, text: typeof e.content === 'string' ? userText(e.content).text : '' });
    else if (e.operation === 'popAll') q = [];
    else if (e.operation === 'remove') { const i = q.findIndex(x => x.raw === e.content); if (i >= 0) q.splice(i, 1); }
    else if (e.operation === 'dequeue') { if (q.length < 2) q = []; else { const i = q.findIndex(x => !x.text); if (i >= 0) q.splice(i, 1); } }
  }
  return q.map(x => x.text).filter(Boolean);
}

// Orca는 최근 것만 주고 기록 파일을 알려 주지 않는다. 같은 폴더의 기록 중에서 최근에 한 말이 같은 것을 찾는다 → 파일 경로 | null
const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export function findTranscript(cwd, texts) {
  const want = [...new Set(texts.map(flat).filter(t => t.length > 3))].slice(-8); if (!want.length) return null;
  const root = join(CLAUDE_DIR(), 'projects'), name = folderOf(cwd), files = [];
  let dirs = []; try { dirs = readdirSync(root).filter(d => d === name || d.startsWith(`${name}-`)); } catch {}
  for (const d of dirs) try { for (const f of readdirSync(join(root, d))) if (f.endsWith('.jsonl')) files.push({ file: join(root, d, f), at: statSync(join(root, d, f)).mtimeMs }); } catch {}
  let best = null, most = 0;
  const some = []; // 조금이라도 겹치는 것
  const look = (list, maxBytes) => {
    for (const file of list) {
      const have = new Set(readTurns(file, { limit: 60, maxBytes }).items.map(x => flat(x.text))), n = want.filter(t => have.has(t)).length;
      if (n) some.push(file);
      if (n > most) { most = n; best = file; }
      if (n === want.length) break;
    }
  };
  look(files.sort((a, b) => b.at - a.at).map(x => x.file), 4 << 20);
  // 이미지나 긴 도구 결과가 끝에 몰려 있으면 4MB 안에 말이 몇 개 없다. 겹치는 것만 더 앞까지 읽는다
  if (most * 2 <= want.length) look([...some], 64 << 20);
  // 한두 마디만 우연히 같은 다른 대화를 보여 주지 않게, 절반 넘게 같아야 한다
  return most * 2 > want.length ? best : null;
}

// 대화 중에 /model, /effort로 바꾸면 Claude Code가 남기는 줄. 다음 답이 나오기 전에도 지금 모델을 알 수 있다
//   "Set model to `Sonnet 5.5` for this session only", "Set model to `claude-opus-5-5`", "Set effort level to high (this session only): …"
function switched(e, c) {
  const s = e.type === 'system' && e.subtype === 'local_command' ? e.content : e.type === 'user' ? textOf(e.message?.content) : '';
  const m = /^<local-command-stdout>Set (?:model to `?([\w. \-[\]]+?)`?(?= for this session| \(|<|$)|effort level to (\w+))/.exec(String(s ?? '').replace(/\x1b\[[\d;]*m/g, ''));
  if (m?.[1]) c.model = m[1].startsWith('claude-') ? m[1] : `claude-${m[1].toLowerCase().replace(/[ .]+/g, '-')}`;
  if (m?.[2]) c.effort = m[2] === 'auto' ? null : m[2];
}
// 사용자가 말을 보낸 줄에 그때의 권한이 남는다
function permIn(e, c) { if (e?.type === 'user' && !e.isSidechain && e.permissionMode) c.perm = claudePerm(e.permissionMode); }
// 백그라운드로 도는 것(명령, 지켜보기, 하위 에이전트). 켠 줄에 ID가, 끝나면 상태가 든 알림이 남는다. 이름은 그것을 켠 도구 호출에 있다
const NOTICE = /^\s*<task-notification>[\s\S]*?<task-id>([^<]+)<\/task-id>[\s\S]*?<status>/;
function taskIn(e, c) {
  const a = e.type === 'queue-operation' ? e.content : e.type === 'attachment' ? e.attachment?.prompt : e.type === 'user' ? e.message?.content : null, done = NOTICE.exec(textOf(a));
  if (done) return c.tasks.delete(done[1]);
  const r = e.type === 'user' && (c.side || !e.isSidechain) ? e.toolUseResult : null; if (!r || typeof r !== 'object') return;
  if (r.task_type && r.task_id) return c.tasks.delete(r.task_id); // AI가 스스로 껐다
  const id = r.backgroundTaskId ?? (r.isAsync === true ? r.agentId : r.resumedAgentId ? r.resumedAgentId : r.timeoutMs != null ? r.taskId : null); if (typeof id !== 'string') return;
  const call = c.calls.get(e.message?.content?.find?.(x => x?.type === 'tool_result')?.tool_use_id);
  c.tasks.set(id, { id, what: firstLine(r.resumedAgentId ? '' : call?.what || r.description || ''), at: Date.parse(e.timestamp) || 0 });
}
function callsIn(e, c) {
  if (!Array.isArray(e.message?.content)) return;
  for (const x of e.message.content) if (x?.type === 'tool_use') { const i = x.input ?? {}, what = i.description || i.command; if (typeof what === 'string') c.calls.set(x.id, { what }); if (c.side) c.did = brief(x.name, i); }
  while (c.calls.size > 200) c.calls.delete(c.calls.keys().next().value);
}
// 압축하는 중인지: Claude는 압축을 시작했다고 적지 않는다. AI를 부르면 바로 api-request 줄이 남는데 압축은 남기지 않으므로, 말이나 도구 결과 뒤에 그 줄이 없는 동안이 압축이다
//   c.ask = 아직 AI를 부르지 않은 것 { at, said: 말이 적혔나(false면 대기열에서 꺼내기만 했다. 시킨 /compact가 이렇다) }, c.asks = 그 줄을 남기는 Claude인가(옛 버전은 모른다), c.rest = 답을 마치고 쉬는가
const stampOf = l => { const i = l.lastIndexOf('"timestamp":"'); return i < 0 ? 0 : Date.parse(l.slice(i + 13, l.indexOf('"', i + 13))) || 0; };
function askIn(l, c) {
  const head = l.slice(0, 400);
  if (head.startsWith('{"type":"api-request"')) { c.asks = true; c.ask = null; c.rest = false; }
  else if (head.startsWith('{"type":"queue-operation","operation":"dequeue"')) { if (c.rest) c.ask = { at: stampOf(l), said: false }; }
  else if (head.includes('"type":"user"') && !head.includes('"isSidechain":true') && !/"isCompactSummary":true|"isMeta":true|<command-name>|<local-command-/.test(l)) {
    const cut = l.includes('[Request interrupted by user'); c.rest = cut; c.ask = cut ? null : { at: stampOf(l), said: true };
  }
}
// 압축을 시작한 때 | null. 일하는 중인 대화에만 묻는다. cap = 압축하는 양. 거의 찼으면 3초, 아니면 12초 동안 AI를 안 부를 때 압축으로 본다 (훅이 도는 동안에도 잠깐 안 부른다)
export function packingOf(file, cap = null, now = Date.now()) {
  usageOf(file); const c = USAGE_CACHE.get(file), a = c?.asks && c.ask; if (!a?.at) return null;
  return now - a.at > (!a.said || cap && c.lastInput > cap * 0.85 ? 3000 : 12_000) ? a.at : null;
}
// 기록 한 줄에서 토큰·모델·권한과 백그라운드로 도는 것을 센다
function count(l, c) {
  askIn(l, c);
  const set = l.includes('<local-command-stdout>Set '), asked = l.includes('"permissionMode"'), pack = l.includes('"compact_boundary"'), task = /"(?:backgroundTaskId|isAsync|resumedAgentId|timeoutMs|task_type)"|<task-notification>/.test(l);
  if (!set && !asked && !pack && !task && !l.includes('"usage"')) return;
  let e; try { e = JSON.parse(l); } catch { return; }
  if (set) switched(e, c);
  if (asked) permIn(e, c);
  if (task) taskIn(e, c);
  if (e.isSidechain && !c.side) return;
  // 압축했다. 줄인 뒤의 양은 다음에 AI를 부를 때 안다 (여기 적힌 postTokens에는 늘 들어가는 지침과 도구가 빠져 있다)
  if (e.type === 'system' && e.subtype === 'compact_boundary') { const at = Date.parse(e.timestamp) || 0; c.packs.set(at, { from: e.compactMetadata?.preTokens ?? null, to: null }); c.packed = at; c.lastInput = 0; c.ask = null; c.rest = true; return; }
  if (e.type !== 'assistant') return;
  c.ask = null; c.rest = e.message?.stop_reason === 'end_turn';
  callsIn(e, c);
  const u = msgUsage(e.message); if (!u) return;
  c.byMsg.set(e.message?.id ?? `#${c.anon++}`, u);
  if (u.model) c.model = u.model;
  if (e.effort) c.effort = e.effort;
  const at = Date.parse(e.timestamp) || 0; if (!u.input || at < c.packed) return; // 압축하며 옮겨 적은 앞 답
  c.lastInput = u.input; c.lastAt = at;
  const p = c.packs.get(c.packed); if (p && p.to == null) p.to = u.input;
  const kept = e.message.usage.cache_creation; if (kept?.ephemeral_1h_input_tokens) c.ttl = 3600_000; else if (kept?.ephemeral_5m_input_tokens) c.ttl = 300_000;
}
// 대화 파일 하나가 쓴 총 토큰. 같은 message.id는 마지막 기록만 쓰고(중복 집계 방지), 늘어난 바이트만 이어 읽는다.
const SIDE = /[\\/]subagents[\\/][^\\/]+$/; // 서브에이전트의 기록 (lib/subagents.mjs). 모든 줄이 isSidechain이다
const USAGE_CACHE = new Map(), USAGE_CAP = 32 << 20;
export function usageOf(file) {
  if (!file) return null;
  let st; try { st = statSync(file); } catch { return null; }
  let c = USAGE_CACHE.get(file);
  if (c && c.size === st.size && c.mtimeMs === st.mtimeMs) return c.out;
  if (!c || st.size < c.size) {
    const partial = st.size > USAGE_CAP;
    c = { pos: partial ? st.size - USAGE_CAP : 0, size: 0, mtimeMs: 0, partial, byMsg: new Map(), anon: 0, model: null, effort: null, perm: null, lastInput: 0, lastAt: 0, ttl: null, packs: new Map(), packed: 0, tasks: new Map(), calls: new Map(), side: SIDE.test(file), did: null, out: null };
  }
  let fd; try { fd = openSync(file, 'r'); } catch { return null; }
  try {
    let pos = c.pos, carry = '';
    while (pos < st.size) {
      const n = Math.min(CHUNK, st.size - pos), buf = Buffer.alloc(n);
      readSync(fd, buf, 0, n, pos); pos += n;
      const text = carry + buf.toString('utf8');
      const cut = text.lastIndexOf('\n');
      const chunk = cut >= 0 ? text.slice(0, cut) : '';
      carry = cut >= 0 ? text.slice(cut + 1) : text;
      for (const l of chunk.split('\n')) count(l, c);
    }
    // 파일 끝에 개행 없는 완전한 JSON 줄이 있으면 반영하고, 아직 반만 쓰인 줄이면 다음 읽기에서 이어 읽도록 pos를 되돌린다
    let back = 0;
    if (carry) { let whole = true; try { JSON.parse(carry); } catch { whole = false; } if (whole) count(carry, c); else back = Buffer.byteLength(carry, 'utf8'); }
    let input = 0, cached = 0, output = 0;
    for (const u of c.byMsg.values()) { input += u.input; cached += u.cached; output += u.output; }
    c.pos = st.size - back; c.size = st.size; c.mtimeMs = st.mtimeMs;
    c.out = input || output ? { input, cached, output, ...(c.lastInput && { context: c.lastInput }), ...(c.model && { model: c.model }), ...(c.effort && { effort: c.effort }), ...(c.perm && { perm: c.perm }), ...(c.partial && { partial: true }) } : null;
    USAGE_CACHE.set(file, c);
    if (USAGE_CACHE.size > 100) USAGE_CACHE.delete(USAGE_CACHE.keys().next().value);
    return c.out;
  } finally { closeSync(fd); }
}
// 지금 백그라운드로 도는 것 → [{ id, what, at }]. since = 그 Claude가 켜진 때. 그 전에 켠 것은 Claude가 꺼지며 함께 꺼졌다
export function tasksOf(file, since = 0) { usageOf(file); return [...USAGE_CACHE.get(file)?.tasks.values() ?? []].filter(t => t.at >= since); }
// 서브에이전트가 마지막으로 쓴 도구 → { tool, what } | null
export const lastDid = file => usageOf(file) && USAGE_CACHE.get(file)?.did || null;
// 앞 대화를 캐시에 얼마나 두는지 → { at: 마지막으로 읽은 때, ttl: 두는 시간(ms), context } | null
export function cacheOf(file) { const c = usageOf(file) && USAGE_CACHE.get(file); return c?.lastInput && c.ttl ? { at: c.lastAt, ttl: c.ttl, context: c.lastInput } : null; }
// 압축한 자리에 앞뒤 양을 붙인다. 그 자리를 보여 주므로 옆에 있는 '/compact'는 뺀다 (Orca는 쉬는 대화에 스스로 보내서 사용자가 친 말이 아닐 수 있다)
function withPacks(items, file) {
  if (!items.some(x => x.role === 'compact')) return items;
  usageOf(file); const packs = USAGE_CACHE.get(file)?.packs, bare = x => x?.cmd && x.text === '/compact';
  // Orca는 답이 끝나고 54분이 지나면 /compact를 보낸다. 기록에는 사용자가 친 것과 똑같이 남아서 쉰 시간으로 가린다
  const rested = i => { const c = [items[i - 1], items[i + 1]].find(bare), a = items.slice(0, i).findLast(x => x.role === 'ai'), gap = c && a ? c.ts - a.ts : 0; return items[i].orca && gap > 53 * 60_000 && gap < 3600_000; };
  items = items.map((x, i) => x.role === 'compact' && rested(i) ? { ...x, auto: true } : x);
  return items.filter((x, i) => !(bare(x) && (items[i - 1]?.role === 'compact' || items[i + 1]?.role === 'compact'))).map(x => x.role === 'compact' ? { ...x, ...packs?.get(x.ts) } : x);
}
