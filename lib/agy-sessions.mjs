// Antigravity 대화 기록(<폴더>/brain/<대화>/.system_generated/logs/transcript_full.jsonl) 읽기. 읽기만 하고, 같은 폴더의 로그인 파일은 열지 않는다
//   Orca는 자기가 띄운 Antigravity의 기록을 계정마다 다른 폴더에 두고, 대화를 물으면 말과 도구 이름만 준다. 생각과 무엇을 했는지, 시각은 여기에만 있다
//   USER_INPUT 사용자 말 · PLANNER_RESPONSE 생각(thinking)·말(content)·부른 도구(tool_calls) · CHECKPOINT 압축. 도구 결과와 알림은 읽지 않는다
//   transcript.jsonl은 긴 말을 잘라 적어서 자르지 않은 full을 쓴다 (2026-12-26에 agy 1.6.4로 확인)
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readCodexTurns, tailOf } from './codex-sessions.mjs';
import { brief } from './steps.mjs';
import { firstLine } from './preview.mjs';

const LOG = '.system_generated/logs/transcript_full.jsonl', RECENT = 40;
const roots = () => {
  if (process.env.DUGOUT_AGY_DIR) return [process.env.DUGOUT_AGY_DIR];
  if (process.env.DUGOUT_ORCA) return []; // 시험에서는 실제 기록을 읽지 않는다
  const orca = join(process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca/agy-sessions');
  let own = []; try { own = readdirSync(orca).map(d => join(orca, d)); } catch {}
  return [join(homedir(), '.gemini/antigravity-cli'), ...own];
};
export const agyLog = dir => join(dir, LOG);
export const isAgyFile = f => !!f && f.endsWith(LOG);
export const agyKey = f => basename(f.slice(0, -LOG.length)); // 파일 이름은 모두 같아서 폴더 이름(대화 번호)으로 가른다

// 도구에 넘긴 값은 글로 한 번 더 싸여 있다
const plain = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };
const TOOL = { run_command: 'Bash', read_file: 'Read', edit_file: 'Edit', write_file: 'Write', search_web: 'WebSearch', ask_question: 'AskUserQuestion', invoke_subagent: 'Agent' };
function toolOf(c) {
  const a = Object.fromEntries(Object.entries(c.args ?? {}).map(([k, v]) => [k, plain(v)]));
  if (c.name === 'update_steps') { // 할 일 목록 → "2/5 지금 하는 것"
    const l = [plain(a.steps)].flat().filter(x => x?.title), now = l.find(x => x.status === 'in_progress');
    return { tool: 'todo', what: l.length ? `${l.filter(x => x.status === 'done').length}/${l.length}${now ? ` ${now.title}` : ''}`.slice(0, 200) : '' };
  }
  return brief(TOOL[c.name] ?? c.name, { description: a.toolSummary, command: a.CommandLine, file_path: a.Path ?? a.Target, query: a.query });
}
// 기록 한 줄 → 화면의 줄들 (lib/transcript.mjs의 turnOf와 같은 모양). think가 아니면 말만
export function agyTurnOf(e, think = false) {
  const ts = Date.parse(e?.created_at) || null;
  if (e?.type === 'USER_INPUT') {
    const text = String(e.content ?? '').replace(/^\s*<USER_REQUEST>\n?/, '').replace(/\n?<\/USER_REQUEST>[\s\S]*$/, '').trim();
    return text ? [{ role: 'user', text, ts, ...(think && { begin: true }) }] : [];
  }
  if (e?.type === 'CHECKPOINT') return think ? [{ role: 'compact', text: '', ts: ts ?? 0, from: null, to: null }] : [];
  if (e?.type !== 'PLANNER_RESPONSE') return [];
  const text = String(e.content ?? '').trim(), calls = Array.isArray(e.tool_calls) ? e.tool_calls : [], thought = String(e.thinking ?? '').trim();
  return [...(think && thought ? [{ role: 'think', text: thought, ts }] : []), ...(text ? [{ role: 'ai', text, ts, ...(think && !calls.length && { end: true }) }] : []), ...(think ? calls.map(c => ({ role: 'tool', text: '', ts, ...toolOf(c) })) : [])];
}
// 대화 번호(lycao가 켠 AI가 알려 준 것) → 기록 파일 | null
export const agyFileOf = id => /^[\w-]+$/.test(id ?? '') ? roots().map(r => join(r, 'brain', id, LOG)).find(existsSync) ?? null : null;
// 대신 승인하지 않은 까닭 → 글 | null. 허락 요청(ACP)에는 까닭이 없고(trigger: default_fallback), agy가 자기 대화 DB(conversations/<대화>.db)의 그 도구 호출에 적어 둔다
//   steps.metadata는 protobuf: 4 = 도구 호출 { 1: 번호 }, 34 = 판단 { 4: 'allow' | 'ask', 5: 까닭 } (2026-12-27에 agy 1.6.4로 확인). 모양이 바뀌었으면 모르는 것으로 한다
function fields(b) {
  const out = []; let i = 0;
  const num = () => { let n = 0, m = 1, x; do { if (i >= b.length) throw new Error('short'); x = b[i++]; n += (x & 127) * m; m *= 128; } while (x > 127); return n; };
  while (i < b.length) {
    const k = num(), kind = k % 8, no = Math.floor(k / 8);
    if (kind === 0) { num(); continue; }
    const n = kind === 2 ? num() : kind === 1 ? 8 : kind === 5 ? 4 : NaN; if (!(i + n <= b.length)) throw new Error('shape');
    if (kind === 2) out.push([no, b.subarray(i, i + n)]); i += n;
  }
  return out;
}
const inner = (b, no) => { const v = fields(b).find(f => f[0] === no)?.[1]; return v ? Buffer.from(v).toString('utf8') : null; };
export async function agyWhyOf(id, call, tries = 10) {
  const file = /^[\w-]+$/.test(id ?? '') && call ? roots().map(r => join(r, 'conversations', `${id}.db`)).find(existsSync) : null; if (!file) return null;
  let Db; try { Db = (await import('node:sqlite')).DatabaseSync; } catch { return null; } // Node 20에는 없다
  for (let n = 0; n < tries; n++) { // 묻고 나서 적는 경우가 있어 잠깐 기다린다
    if (n) await new Promise(r => setTimeout(r, 100));
    let db; try {
      db = new Db(file, { readOnly: true });
      for (const { metadata } of db.prepare('SELECT metadata FROM steps ORDER BY idx DESC LIMIT 8').all()) {
        let f; try { f = fields(metadata); } catch { continue; } if (!f.some(([no, v]) => no === 4 && inner(v, 1) === call)) continue;
        const why = f.filter(([no, v]) => no === 34 && inner(v, 4) === 'ask').map(([, v]) => inner(v, 5)?.trim()).find(Boolean); if (why) return why;
      }
    } catch {} finally { try { db?.close(); } catch {} }
  }
  return null;
}
// 지금 대화에 든 양 → { context, model } | null. 마지막 호출이 읽은 양이다 (새로 읽은 것 + 캐시). 압축한 뒤 아직 부르지 않았으면 모른다
const used = new Map(); // 파일 → { size, at, out } 바뀌지 않았으면 다시 읽지 않는다
export function agyUsageOf(file) {
  let st; try { st = statSync(file); } catch { return null; }
  const had = used.get(file); if (had?.size === st.size && had.at === st.mtimeMs) return had.out;
  let out = null;
  for (let bytes = 256 * 1024; ; bytes *= 8) { // 도구 결과가 길면 끝부분에 호출이 없을 수 있어서 찾을 때까지 넓힌다
    const e = tailOf(file, bytes).split('\n').reverse().filter(l => l.includes('"PLANNER_RESPONSE"') || l.includes('"CHECKPOINT"')).map(l => { try { return JSON.parse(l); } catch { return null; } }).find(e => e?.type === 'CHECKPOINT' || e?.type === 'PLANNER_RESPONSE' && e.input_tokens != null);
    if (e) { const n = (e.input_tokens ?? 0) + (e.cache_read_tokens ?? 0); out = e.type === 'PLANNER_RESPONSE' && n ? { context: n, model: e.model ?? null } : null; break; }
    if (bytes >= st.size) break;
  }
  if (used.size > 200) used.clear(); used.set(file, { size: st.size, at: st.mtimeMs, out });
  return out;
}
// 끝부분에서 일하는 중인지와 마지막 말. 도구를 부르지 않은 답이 마지막이면 끝난 것이다. 중단한 차례는 기록에 끝이 없어서, 오래 멈춰 있으면 쉬는 것으로 본다
const STALE = 10 * 60_000;
export function agyStatusOf(file, now = Date.now()) {
  let at = 0, last = null; try { at = statSync(file).mtimeMs; } catch { return null; }
  for (const l of tailOf(file, 256 * 1024).split('\n')) { try { const e = JSON.parse(l); if (e.type) last = e; } catch {} }
  const { items } = readAgyTurns(file, { limit: 20, maxBytes: 256 * 1024 }), one = r => (t => t && { text: firstLine(t.text), ts: t.ts })(items.findLast(x => x.role === r && x.text));
  const working = !!last && !(last.type === 'PLANNER_RESPONSE' && !last.tool_calls?.length) && now - at < STALE, user = one('user');
  return { working, since: working && user?.ts || Date.parse(last?.created_at) || at, user, reply: one('ai') }; // since = 일하는 중이면 시킨 때, 아니면 끝난 때
}
// ---------- 지난 대화 저장 (lib/archive.mjs) ----------
export const agyLogs = () => roots().flatMap(r => { try { return readdirSync(join(r, 'brain')).map(d => agyLog(join(r, 'brain', d))).filter(existsSync); } catch { return []; } });
// 기록에 없는 것은 AGY의 대화 목록 DB(conversation_summaries.db)에서 읽는다 → { cwd, sub: 하위 에이전트의 대화인가 } | null 목록에 아직 없거나 못 읽는다
//   workspace_uris = '["file:///폴더"]' (2026-12-31에 agy 1.6.4로 확인)
export async function agyPlace(file) {
  let db; try {
    const Db = (await import('node:sqlite')).DatabaseSync; db = new Db(join(file.slice(0, -LOG.length), '../../conversation_summaries.db'), { readOnly: true });
    const r = db.prepare('SELECT workspace_uris AS at, non_top_level AS sub FROM conversation_summaries WHERE conversation_id = ?').get(agyKey(file)); if (!r) return null;
    let cwd = null; try { cwd = fileURLToPath(JSON.parse(r.at)[0]); } catch {}
    return { cwd, sub: !!r.sub };
  } catch { return null; } finally { try { db?.close(); } catch {} }
}
export const readAgyTurns = (file, o = {}) => readCodexTurns(file, { ...o, of: agyTurnOf });

// 같은 말을 한 기록을 찾는다 → 파일 | null. was = 전에 찾아 둔 것 (아직 맞으면 다시 찾지 않는다)
//   어느 폴더에서 한 대화인지는 기록에 없어서 말로만 가른다. 한두 마디만 우연히 같은 다른 대화를 보여 주지 않게 절반 넘게 같아야 한다
const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export function findAgyTranscript(texts, was = null) {
  const want = [...new Set(texts.map(flat).filter(t => t.length > 3))].slice(-8); if (!want.length) return null;
  const same = file => { const have = new Set(readAgyTurns(file, { limit: 60, maxBytes: 8 << 20 }).items.map(x => flat(x.text))); return want.filter(t => have.has(t)).length; };
  if (isAgyFile(was) && existsSync(was) && same(was) * 2 > want.length) return was;
  const files = roots().flatMap(r => { try { return readdirSync(join(r, 'brain')).flatMap(d => { try { const file = join(r, 'brain', d, LOG); return [{ file, at: statSync(file).mtimeMs }]; } catch { return []; } }); } catch { return []; } });
  let best = null, most = 0;
  for (const { file } of files.sort((a, b) => b.at - a.at).slice(0, RECENT)) { const n = same(file); if (n > most) { most = n; best = file; } if (n === want.length) break; }
  return most * 2 > want.length ? best : null;
}
