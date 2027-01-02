// 지난 대화 저장 (기본은 꺼짐). Claude Code는 오래 안 쓴 대화 기록을 지우므로, 켜면 사용자가 시킨 말과 AI의 답만 DB에 남긴다. Codex와 Antigravity를 직접 쓴 대화도 남긴다
//   Codex와 Antigravity의 대화 번호는 앞에 codex:, agy:를 붙여 적고(표의 kind는 같은 claude다), 어느 AI인지는 번호로 안다 (cliOf)
//   기본은 <ROOT>/archive.db (SQLite, Node에 들어 있음). 설정에 주소를 넣으면 그 포스트그레에 저장한다 (pg 패키지 필요)
//   설정은 <ROOT>/archive.json { on, db }. 없거나 못 읽으면 꺼짐이고, 꺼져 있으면 대화 기록을 읽지 않는다. 꺼도 이미 저장한 것은 보고 지울 수 있다
//   lycao 채팅은 원본이 따로 있어 검색에 쓰는 사본만 옮긴다 (lib/archive-rooms.mjs). 목록에는 나오지 않고 본문 검색에만 나온다
//   프로젝트 → 세션 → 말. 폴더와 브랜치는 말마다 적는다 (한 대화가 여러 브랜치를 오간다). 프로그램이 부른 Claude(sdk-cli)와 도구 결과는 저장하지 않는다
//   지우면 내용은 없애고 번호만 남긴다 (dugout_deleted). Claude 원본이 남아 있어도 다시 저장하지 않게
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync, realpathSync } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { Worker } from 'node:worker_threads';
import { ROOT } from './room.mjs';
import { byHand, CODEX_DIR, codexMeta, codexTurnOf } from './codex-sessions.mjs';
import { agyKey, agyLogs, agyPlace, agyTurnOf } from './agy-sessions.mjs';
import { isOwn, isSaid, ownSince } from './own.mjs';
import { CLAUDE_DIR, turnOf } from './transcript.mjs';
import { repoOf } from './servers.mjs';
import { tt } from './i18n.mjs';
import { canSee, isPast, listPast, pastTurns, removePast } from './past.mjs';
import { mirrorRooms, forgetPast, forgetAsked, roomOf, roomLabel } from './archive-rooms.mjs';
import { matchOf, cutAround } from './archive-text.mjs';

const CONF = join(ROOT, 'archive.json'), FILE = join(ROOT, 'archive.db'), CHUNK = 2 << 20;
export function archiveConfig() { try { const c = JSON.parse(readFileSync(CONF, 'utf8')); return { on: c.on === true, db: typeof c.db === 'string' && c.db ? c.db : null }; } catch { return { on: false, db: null }; } }
function saveConfig(c) { mkdirSync(ROOT, { recursive: true }); writeFileSync(CONF + '.tmp', JSON.stringify(c), { mode: 0o600 }); renameSync(CONF + '.tmp', CONF); }

// ---------- DB ----------
// 어느 DB든 { all(sql, 값) → 줄들, read(sql, 값) 읽기만, tx(일), wipe() 지운 자리 비우기 → 끝냈나, size() }. SQL은 둘 다 알아듣는 것만 쓰고, 값 자리는 ?로 쓴다
//   SQLite의 표는 lib/archive-worker.mjs에 있다. 아래는 전에 정해 둔 사람만 쓰는 포스트그레의 표다
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS dugout_sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, cwd TEXT, title TEXT, named INTEGER NOT NULL DEFAULT 0, first_at BIGINT, last_at BIGINT)',
  'CREATE TABLE IF NOT EXISTS dugout_turns (session TEXT NOT NULL, uuid TEXT NOT NULL, pos BIGINT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, ts BIGINT, branch TEXT, cwd TEXT, images INTEGER, PRIMARY KEY (session, uuid))',
  'CREATE INDEX IF NOT EXISTS dugout_turns_pos ON dugout_turns (session, pos)',
  'CREATE INDEX IF NOT EXISTS dugout_turns_uuid ON dugout_turns (uuid)',
  'CREATE INDEX IF NOT EXISTS dugout_sessions_last ON dugout_sessions (last_at)',
  'CREATE INDEX IF NOT EXISTS dugout_sessions_project ON dugout_sessions (project, last_at)',
  'CREATE TABLE IF NOT EXISTS dugout_files (session TEXT PRIMARY KEY, pos BIGINT NOT NULL, skip INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS dugout_deleted (id TEXT PRIMARY KEY)',
];
async function sqlite() {
  try { await import('node:sqlite'); } catch { throw new Error(tt('err.noSqlite', { ver: process.version })); }
  mkdirSync(ROOT, { recursive: true });
  if (!existsSync(FILE)) writeFileSync(FILE, '', { mode: 0o600 });
  chmodSync(FILE, 0o600);
  const w = thread(false); let r;
  try { await w.ready; r = thread(true); await r.ready; } catch (e) { await w.close(); await r?.close(); throw e; }
  return { kind: 'sqlite', dead: () => w.dead() || r.dead(), all: w.all, read: r.all,
    tx: async f => { await w.exec('BEGIN IMMEDIATE'); try { const x = await f(w.all); await w.exec('COMMIT'); return x; } catch (e) { await w.exec('ROLLBACK').catch(() => {}); throw e; } },
    wipe: () => w.clean(), size: async () => { const [a] = await r.all('PRAGMA page_count'), [b] = await r.all('PRAGMA page_size'); return a.page_count * b.page_size; }, close: async () => { await r.close(); await w.close(); } };
}
// 스레드 하나. 쓰는 쪽이 표를 만든 뒤에 읽는 쪽을 켠다
function thread(read) {
  const x = new Worker(new URL('./archive-worker.mjs', import.meta.url), { workerData: { file: FILE, read } }), wait = new Map(); let seq = 0, dead = null;
  const drop = e => { dead ??= e; for (const p of wait.values()) p.no(dead); wait.clear(); };
  const hear = id => new Promise((ok, no) => { wait.set(id, { ok, no }); x.ref(); }), ready = hear(0); // 답을 기다리는 동안에만 프로세스를 붙잡는다
  x.on('message', m => { const p = wait.get(m.id); wait.delete(m.id); if (!wait.size) x.unref(); if (m.error) p?.no(new Error(m.error)); else p?.ok(m.r); });
  x.on('error', drop); x.on('exit', () => drop(new Error('SQLite worker stopped')));
  const ask = (op, q, v) => { if (dead) return Promise.reject(dead); const p = hear(++seq); x.postMessage({ id: seq, op, q, v }); return p; };
  return { ready, dead: () => !!dead, all: (q, v = []) => ask('all', q, v), exec: q => ask('exec', q), clean: () => ask('clean'), close: () => x.terminate() };
}
async function postgres(url) {
  let pg; try { pg = (await import('pg')).default; } catch { throw new Error(tt('err.needPg')); }
  const c = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 8000 }); c.on('error', () => {});
  const num = r => { for (const k in r) if (typeof r[k] === 'string' && /^(pos|ts|first_at|last_at|n|size)$/.test(k)) r[k] = Number(r[k]); return r; }; // BIGINT는 글자로 온다
  const on = x => async (q, v = []) => { let i = 0; return (await x.query(q.replace(/\?/g, () => `$${++i}`), v.map(s => typeof s === 'string' ? s.replaceAll('\0', '') : s))).rows.map(num); };
  const all = on(c);
  try { for (const q of SCHEMA) await all(q); } catch (e) { await c.end().catch(() => {}); throw e; }
  return { kind: 'postgres', dead: () => false, all, read: all, tx: async f => { const x = await c.connect(); try { await x.query('BEGIN'); const r = await f(on(x)); await x.query('COMMIT'); return r; } catch (e) { await x.query('ROLLBACK').catch(() => {}); throw e; } finally { x.release(); } },
    wipe: async () => { await c.query('VACUUM dugout_turns, dugout_sessions'); return true; }, size: async () => (await all("SELECT pg_total_relation_size('dugout_turns') + pg_total_relation_size('dugout_sessions') AS size"))[0].size, close: () => c.end() };
}
let DB = null, dbOf = null, opening = Promise.resolve();
const database = () => { const p = opening.then(openDb); opening = p.catch(() => {}); return p; }; // 여는 중에 또 부르면 같은 것을 쓴다
async function openDb() {
  const { db } = archiveConfig(), key = db ?? FILE;
  if (DB && dbOf === key && !DB.dead()) return DB; // 스레드가 죽었으면 새로 연다
  const next = await (db ? postgres(db) : sqlite());
  await DB?.close().catch(() => {}); DB = next; dbOf = key; if (!db) { forgetAsked(); if ((await next.read('SELECT 1 AS x FROM dugout_todo LIMIT 1')).length) cleanSoon(); } return DB; // 지난번에 정리를 못 끝내고 꺼졌으면 이어서 한다
}
// 저장·지우기·설정은 한 번에 하나씩 (지우는 사이에 다시 저장되지 않게)
let line = Promise.resolve();
const oneByOne = f => { const p = line.then(f); line = p.catch(() => {}); return p; };
// 지운 뒤의 파일 정리. 파일 전체를 다시 쓰는 일이라 지울 때마다 하지 않고, 잠깐 기다렸다가 모아서 한 번 한다. 못 끝냈으면 표시(dugout_todo)가 남아 다시 한다
const CLEAN_WAIT = 5000; let cleaning = null;
function cleanSoon(ms = CLEAN_WAIT) { clearTimeout(cleaning); cleaning = setTimeout(() => cleanArchive().catch(() => {}), ms); cleaning.unref(); }
export const cleanArchive = () => oneByOne(async () => { clearTimeout(cleaning); if (empty(archiveConfig())) return true; const done = await (await database()).wipe(); if (!done) cleanSoon(); return done; });

// ---------- 저장 ----------
// 열쇠처럼 생긴 글자는 가린다. 전부 잡지는 못한다
const KEYS = [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, /\b(gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[abprs]-|AIza|AKIA|ASIA)[A-Za-z0-9_-]{12,}/g, /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, /\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g];
const HIDDEN = '[•••]'; // 어느 언어에서나 같은 표시. 예전에 저장한 것은 '[가림]'이다
export const redact = s => KEYS.reduce((t, re) => t.replace(re, HIDDEN), s)
  .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${HIDDEN}@`)
  .replace(/((?:\w*(?:password|passwd|secret|token|api_?key)|비밀번호|비번)["']?\s*[:=]\s*["']?)(?!\[(?:•••|가림)\])([^\s"',;`]{6,})/gi, `$1${HIDDEN}`);
const oneLine = s => { const l = s.split('\n').map(x => x.trim()).find(Boolean) ?? ''; return l.length > 80 ? l.slice(0, 80) + '…' : l; };
const PROJ = new Map();
// 워크트리도 원래 레포 이름으로. 지운 Orca 워크트리는 경로에 레포 이름이 있다
export function projectOf(cwd) {
  if (PROJ.has(cwd)) return PROJ.get(cwd);
  let name = null; try { const r = repoOf(realpathSync(cwd)); if (r) name = basename(r.path); } catch {}
  name ??= cwd.match(/\/orca\/workspaces\/([^/]+)\//)?.[1] ?? (basename(cwd) || cwd);
  PROJ.set(cwd, name); return name;
}

const CODEX = 'codex:', AGY = 'agy:', cliOf = id => String(id).startsWith(CODEX) ? 'codex' : String(id).startsWith(AGY) ? 'agy' : 'claude', LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
// 기록 한 줄 읽기 → { skip: 저장할 대화가 아니다, name: { text, rank }, turn }.   key = 그 줄의 번호
const claudeLine = () => (e, key) => {
  const t = turnOf(e);
  return { skip: e?.entrypoint?.startsWith('sdk'), name: e?.type === 'custom-title' ? { text: e.customTitle, rank: 2 } : e?.type === 'ai-title' ? { text: e.aiTitle, rank: 1 } : null, turn: t && { ...t, uuid: e.uuid ?? key, branch: e.gitBranch ?? null, cwd: e.cwd ?? null } };
};
// Codex는 폴더와 브랜치, 누가 켰는지를 첫 줄에만 적는다. 첫 줄을 아직 다 안 썼으면 null
const codexLine = file => { const m = codexMeta(file); return m && ((e, key) => { const t = codexTurnOf(e); return { skip: !byHand(m), turn: t && { ...t, uuid: key, branch: m.git?.branch ?? null, cwd: m.cwd ?? null } }; }); };
// Antigravity는 폴더와 하위 에이전트인지를 목록 DB에만 적고, 누가 켰는지는 적지 않아서 lycao가 남긴 표시로 뺀다 (lib/own.mjs). 표시가 없던 때 시작한 대화도 뺀다. 목록에 아직 없으면 null
//   first = 저장한 말이 아직 없다. 첫 말로 lycao가 시킨 것인지 본다
async function agyLine(file, first) {
  const at = await agyPlace(file); if (!at) return null;
  let fresh = first, skip = at.sub || isOwn(agyKey(file));
  return (e, key) => {
    const t = agyTurnOf(e)[0];
    if (fresh && t?.role === 'user') { fresh = false; skip ||= !(t.ts >= ownSince()) || isSaid(t.text); }
    return { skip, turn: t && { ...t, uuid: key, branch: null, cwd: at.cwd } };
  };
}
// → 저장한 말 수 | null 아직 읽을 수 없다 (다음에 다시 본다)
async function saveFile(db, file, id) {
  const lite = db.kind === 'sqlite';
  const { size } = await stat(file), [f] = await db.all('SELECT pos, skip FROM dugout_files WHERE session = ?', [id]);
  if (f?.skip || f?.pos === size) return 0;
  if ((await db.all('SELECT id FROM dugout_deleted WHERE id = ?', [id])).length) return 0;
  const cli = cliOf(id), read = cli === 'codex' ? codexLine(file) : cli === 'agy' ? await agyLine(file, !(await db.all('SELECT id FROM dugout_sessions WHERE id = ?', [id])).length) : claudeLine(); if (!read) return null;
  let pos = f && f.pos < size ? f.pos : 0, rest = Buffer.alloc(0), added = 0;
  const h = await open(file, 'r');
  try {
    for (let at = pos; at < size;) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - at)), { bytesRead } = await h.read(buf, 0, buf.length, at); if (!bytesRead) break;
      at += bytesRead;
      const block = Buffer.concat([rest, buf.subarray(0, bytesRead)]), end = block.lastIndexOf(10) + 1; // 아직 다 안 쓴 마지막 줄은 다음에 읽는다
      const turns = []; let name = null, cwd = null, skip = false;
      for (let i = 0; i < end;) {
        const j = block.indexOf(10, i); let e = null; try { e = JSON.parse(block.toString('utf8', i, j)); } catch {}
        const x = read(e, `${id}:${pos + i}`);
        if (x.name && x.name.rank >= (name?.rank ?? 0)) name = x.name;
        if (x.skip) { skip = true; break; }
        if (x.turn) { cwd ??= x.turn.cwd; turns.push({ ...x.turn, pos: pos + i }); }
        i = j + 1;
      }
      rest = block.subarray(end); pos += end;
      await db.tx(async q => {
        if (!skip && turns.length) {
          const gone = new Set();
          for (let i = 0; i < turns.length; i += 200) { const u = turns.slice(i, i + 200).map(t => t.uuid); for (const r of await q(`SELECT id FROM dugout_deleted WHERE id IN (${u.map(() => '?').join()})`, u)) gone.add(r.id); }
          const keep = turns.filter(t => !gone.has(t.uuid)), firstSaid = keep.find(t => t.role === 'user' && !t.cmd && t.text), ts = keep.map(t => t.ts).filter(Boolean);
          if (keep.length) {
            await q('INSERT INTO dugout_sessions (id, project, cwd, title, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = COALESCE(dugout_sessions.title, excluded.title), last_at = COALESCE(NULLIF(excluded.last_at, 0), dugout_sessions.last_at)', [id, cwd ? projectOf(cwd) : '기타', cwd, firstSaid ? oneLine(redact(firstSaid.text)) : null, ts[0] ?? null, ts.at(-1) ?? 0]);
            for (const t of keep) await q(`INSERT INTO dugout_turns (${lite ? 'id, ' : ''}session, uuid, pos, role, body, ts, branch, cwd, images) VALUES (${lite ? 'turn_id(?), ' : ''}?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, [...(lite ? [t.ts ?? null] : []), id, t.uuid, t.pos, t.role, redact(t.text), t.ts, t.branch, t.cwd, t.images ?? null]);
            added += keep.length;
          }
        }
        if (!skip && name?.text) await q('UPDATE dugout_sessions SET title = ?, named = ? WHERE id = ? AND named <= ?', [oneLine(redact(name.text)), name.rank, id, name.rank]);
        await q('INSERT INTO dugout_files (session, pos, skip) VALUES (?, ?, ?) ON CONFLICT (session) DO UPDATE SET pos = excluded.pos, skip = excluded.skip', [id, skip ? size : pos, skip ? 1 : 0]);
      });
      if (skip) break;
      await new Promise(r => setImmediate(r)); // 처음 저장할 때 화면이 멈추지 않게
    }
  } finally { await h.close(); }
  return added;
}
// 저장할 수 있는 기록 파일 → [경로, 대화 번호]
async function* records() {
  const root = join(CLAUDE_DIR(), 'projects');
  for (const d of await readdir(root, { withFileTypes: true }).catch(() => [])) if (d.isDirectory()) for (const f of await readdir(join(root, d.name)).catch(() => [])) if (f.endsWith('.jsonl')) yield [join(root, d.name, f), f.slice(0, -6)];
  const far = join(CODEX_DIR(), 'sessions');
  for (const f of await readdir(far, { recursive: true }).catch(() => [])) { const id = basename(f).match(/^rollout-.*?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/)?.[1]; if (id) yield [join(far, f), CODEX + id]; }
  for (const f of agyLogs()) yield [f, AGY + agyKey(f)];
}
// 새로 늘어난 만큼만 저장한다 → 저장한 말 수
const SIZES = new Map(); // 그대로인 파일은 DB에 묻지도 않는다
let lastError = null, lastAt = null;
export const syncArchive = () => oneByOne(async () => {
  ownSince(); // 저장을 꺼 두었어도 때는 적어 둔다. 나중에 켜면 그때부터의 대화를 저장할 수 있게
  const { on, db: far } = archiveConfig(); if (!on && empty({ db: far })) return 0;
  let n = 0; if (on) lastError = null;
  try {
    const db = await database();
    if (db.kind === 'sqlite') { const m = await mirrorRooms(db, { on, stopped: () => !archiveConfig().on, redact, past: on ? listPast() : [] }); n += m.added; if (m.error) lastError = m.error.message; if ((await db.read('SELECT 1 AS x FROM dugout_todo LIMIT 1')).length) cleanSoon(); }
    if (!on) return 0;
    for await (const [file, id] of records()) {
      if (!archiveConfig().on) return n; // 저장하는 도중에 껐다
      const s = await stat(file).catch(() => null), key = `${dbOf}\n${file}`;
      if (!s || SIZES.get(key) === s.size) continue;
      try { const k = await saveFile(db, file, id); if (k === null) continue; n += k; SIZES.set(key, s.size); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    }
    lastAt = Date.now();
  } catch (e) { if (on) lastError = e.message; }
  return n;
});

// ---------- 보기 ----------
const hideUrl = u => { try { const x = new URL(u); return `${x.hostname}${x.port ? ':' + x.port : ''}${x.pathname}`; } catch { return tt('arch.badUrl'); } };
const empty = c => !c.db && !existsSync(FILE);
// 저장해 둔 Claude Code 대화와, /clear로 비운 채널의 앞 대화(lib/past.mjs)를 최근 순으로 함께 보여 준다. saved = DB에 저장한 대화 수. 비운 앞 대화는 저장을 꺼 두어도 나온다
//   한 쪽씩 읽는다: before = 앞에서 받은 마지막 대화의 { at, id }. 그보다 오래된 것만 준다
const older = (x, y) => (y.last_at ?? 0) - (x.last_at ?? 0) || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0);
export async function listArchive({ project = null, limit = 50, before = null } = {}) {
  const a = await savedList({ project, limit, before }), past = listPast(), by = new Map(a.projects.map(p => [p.name, { ...p, n: Number(p.n), at: Number(p.at) }]));
  for (const x of past) { const p = by.get(x.project); by.set(x.project, { name: x.project, n: (p?.n ?? 0) + 1, at: Math.max(p?.at ?? 0, x.last_at ?? 0) }); }
  const mine = past.filter(x => !project || x.project === project), next = mine.filter(x => !before || older({ last_at: before.at, id: before.id }, x) < 0);
  return { ...a, saved: a.total, total: a.total + mine.length, size: a.size + past.reduce((n, x) => n + x.size, 0), projects: [...by.values()].sort((x, y) => y.at - x.at).map(({ at, ...p }) => p),
    sessions: [...a.sessions, ...next].sort(older).slice(0, limit) };
}
async function savedList({ project, limit, before }) {
  const c = archiveConfig(), base = { on: c.on, kind: c.db ? 'postgres' : 'sqlite', where: c.db ? hideUrl(c.db) : FILE, error: lastError, at: lastAt, total: 0, size: 0, sessions: [], projects: [] };
  if (empty(c)) return base;
  let db; try { db = await database(); } catch (e) { return { ...base, error: e.message }; }
  const { list, projects: names } = QUERIES(db.kind, { project, before }), projects = await db.read(names);
  return { ...base, projects, total: projects.filter(p => !project || p.name === project).reduce((a, p) => a + Number(p.n), 0), size: await db.size(),
    sessions: (await db.read(list, [...(project ? [project] : []), ...(before ? [before.at, before.id] : []), limit])).map(s => ({ ...s, cli: cliOf(s.id) })) };
}
// 목록에 쓰는 SQL. 많이 쌓여도 색인으로 한 쪽만 읽는지 test/archive-scale.test.mjs가 본다
export function QUERIES(kind, { project = null, before = null } = {}) {
  const lite = kind === 'sqlite', where = [lite && "s.kind = 'claude'", project && 's.project = ?', before && '(s.last_at, s.id) < (?, ?)'].filter(Boolean);
  return { list: `SELECT s.id, s.project, s.title, s.first_at, s.last_at, ${lite ? 's.n' : '(SELECT COUNT(*) FROM dugout_turns t WHERE t.session = s.id) AS n'} FROM dugout_sessions s ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.last_at DESC, s.id DESC LIMIT ?`,
    projects: `SELECT project AS name, COUNT(*) AS n, MAX(last_at) AS at FROM dugout_sessions ${lite ? "WHERE kind = 'claude'" : ''} GROUP BY project ORDER BY MAX(last_at) DESC`,
    find: `SELECT t.id, t.session, t.uuid, t.pos, t.role, t.body, t.ts, s.kind, s.title, s.project FROM (SELECT rowid AS id FROM dugout_words WHERE dugout_words MATCH ? ${before ? 'AND rowid < ?' : ''} ORDER BY rowid DESC LIMIT ?) w CROSS JOIN dugout_turns t ON t.id = w.id CROSS JOIN dugout_sessions s ON s.id = t.session` };
}
// 본문에서 찾기. 최근 말부터 limit개씩: before = 앞에서 받은 next → { on, items: [{ uuid, role, ts, cut: [{ t, hit }], room | arch, title, project, ai }], next }
//   room = 지금 있는 lycao 채팅의 번호, arch = 지난 대화의 번호. 포스트그레에는 색인이 없어 찾지 않는다
export async function searchArchive({ q, before = null, limit = 20 }) {
  const c = archiveConfig(), none = { on: c.on && !c.db, items: [], next: null }, m = matchOf(q); if (c.db || !m || empty(c)) return none;
  const db = await database(), rows = (await db.read(QUERIES('sqlite', { before }).find, [m, ...(before ? [before] : []), limit])).sort((a, b) => b.id - a.id), owners = new Map(), labels = new Map(), items = [];
  const label = r => { if (!labels.has(r)) labels.set(r, roomLabel(r)); return labels.get(r); };
  for (const r of rows) {
    const x = { uuid: r.uuid, role: r.role, ts: r.ts, cut: cutAround(r.body, q) };
    if (r.kind === 'claude' || r.kind === 'past') { items.push({ ...x, arch: r.session, title: r.title, project: r.project, ai: [cliOf(r.session)] }); continue; }
    if (r.kind === 'ask' && !owners.has(r.session)) owners.set(r.session, (await db.read('SELECT room FROM dugout_asks WHERE ask = ?', [r.session.slice(4)])).map(a => a.room));
    const room = r.kind === 'ask' ? owners.get(r.session).find(label) : roomOf(r.session), l = room && label(room); if (!l) continue; // 방금 지운 채팅
    items.push({ ...x, room, title: l.title ?? r.title, project: l.project, ai: l.ai, ...(l.coach && { coach: true }), ...(r.kind === 'ask' && { ask: true }) });
  }
  return { ...none, items, next: rows.length === limit ? rows.at(-1).id : null };
}
const turn = r => ({ at: r.pos, uuid: r.uuid, role: r.role, text: r.body, ts: r.ts, branch: r.branch, ...(r.images && { images: r.images }) });
// 열린 세션과 같은 모양: { key, items: [{ at, role, text, ts, branch }], start }  start가 0이면 처음까지
//   around = 그 말(uuid)이 가운데 오게, after = 그 뒤로. 뒤에 더 있으면 end에 마지막 자리를 준다
export async function archivedTurns(id, before = null, limit = 40, { around = null, after = null } = {}) {
  if (canSee(id)) return pastTurns(id, before, limit, { around, after });
  if (empty(archiveConfig())) return null;
  const db = await database(), [s] = await db.read('SELECT id, project, title, first_at, last_at FROM dugout_sessions WHERE id = ?', [id]); if (!s) return null;
  s.cli = cliOf(id); s.label = LABEL[s.cli];
  const cols = 'SELECT uuid, pos, role, body, ts, branch, images FROM dugout_turns WHERE session = ?', at = around && (await db.read('SELECT pos FROM dugout_turns WHERE session = ? AND uuid = ?', [id, around]))[0]?.pos;
  if (after != null || at != null) {
    const from = after ?? at, next = await db.read(`${cols} AND pos ${after != null ? '>' : '>='} ? ORDER BY pos LIMIT ?`, [id, from, limit + 1]), up = after == null && at > 0 ? await archivedTurns(id, at, limit) : { items: [], start: 0 }, l = next.slice(0, limit).map(turn);
    return { ...s, key: id, items: [...up.items, ...l], start: up.start, end: next.length > limit ? l.at(-1).at : 0 };
  }
  const rows = (await db.read(`${cols} ${before ? 'AND pos < ?' : ''} ORDER BY pos DESC LIMIT ?`, [id, ...(before ? [before] : []), limit + 1]));
  const more = rows.length > limit, items = rows.slice(0, limit).reverse().map(turn);
  return { ...s, key: id, items, start: more ? items[0].at : 0 };
}

// ---------- 지우기 ----------
const forget = async keys => { const c = archiveConfig(); if (!keys.length || c.db || empty(c)) return; await forgetPast(await database(), keys); cleanSoon(); };
// kind: turn(말 하나) | session | project. 되돌릴 수 없다 → 지운 세션·말 수
export const removeArchived = (kind, id) => oneByOne(async () => {
  if (isPast(id) && kind !== 'project') { const r = ['turn', 'session'].includes(kind) && removePast(kind, id); if (!r) throw new Error(tt('err.archNoChatGone')); await forget([id.split('#')[0]]); return r; }
  const gone = kind === 'project' ? listPast().filter(x => x.project === id).map(x => x.id) : [], past = kind === 'project' && id ? removePast(kind, id) : null; if (past) await forget(gone); if (past?.sessions && empty(archiveConfig())) return past;
  if (!['turn', 'session', 'project'].includes(kind) || !id || empty(archiveConfig())) throw new Error(tt('err.archNoChat'));
  const db = await database(), mine = db.kind === 'sqlite' ? " AND kind = 'claude'" : ''; // lycao 채팅의 사본은 채팅을 지울 때 함께 지운다
  const r = await db.tx(async q => {
    if (db.kind === 'sqlite') await q("INSERT INTO dugout_todo VALUES ('clean') ON CONFLICT DO NOTHING");
    if (kind === 'turn') {
      const hit = await q('SELECT session, body FROM dugout_turns WHERE uuid = ?', [id]); if (!hit.length) throw new Error(tt('err.archNoTurn'));
      await q('INSERT INTO dugout_deleted (id) VALUES (?) ON CONFLICT DO NOTHING', [id]);
      await q('DELETE FROM dugout_turns WHERE uuid = ?', [id]);
      // 첫마디를 제목으로 쓰고 있었으면 제목도 다음 말로 바꾼다
      for (const { session } of hit) {
        const [first] = await q("SELECT body FROM dugout_turns WHERE session = ? AND role = 'user' ORDER BY pos LIMIT 1", [session]);
        await q('UPDATE dugout_sessions SET title = ? WHERE id = ? AND named = 0', [first ? oneLine(first.body) : null, session]);
      }
      return { sessions: 0, turns: 1 };
    }
    const ids = kind === 'session' ? (await q(`SELECT id FROM dugout_sessions WHERE id = ?${mine}`, [id])).map(x => x.id) : (await q(`SELECT id FROM dugout_sessions WHERE project = ?${mine}`, [id])).map(x => x.id);
    if (!ids.length && past?.sessions) return { sessions: 0, turns: 0 };
    if (!ids.length) throw new Error(tt('err.archNoChatGone'));
    let turns = 0;
    for (const s of ids) {
      turns += Number((await q('SELECT COUNT(*) AS n FROM dugout_turns WHERE session = ?', [s]))[0].n);
      // 세션을 갈라 만든 다른 기록에 같은 말이 들어 있어도 다시 저장하지 않게 말 번호도 남긴다
      await q('INSERT INTO dugout_deleted (id) SELECT DISTINCT uuid FROM dugout_turns WHERE session = ? ON CONFLICT DO NOTHING', [s]);
      await q('INSERT INTO dugout_deleted (id) VALUES (?) ON CONFLICT DO NOTHING', [s]);
      for (const t of ['dugout_turns WHERE session', 'dugout_files WHERE session', 'dugout_sessions WHERE id']) await q(`DELETE FROM ${t} = ?`, [s]);
    }
    return { sessions: ids.length, turns };
  });
  if (db.kind === 'sqlite') cleanSoon(); else await db.wipe().catch(() => {});
  return past ? { sessions: r.sessions + past.sessions, turns: r.turns + past.turns } : r;
});

// ---------- 설정 ----------
// db: undefined면 그대로, ''이면 SQLite, 주소면 포스트그레. 열어 보고 되는 것만 저장한다
export const setArchive = ({ on, db }) => oneByOne(async () => {
  const old = archiveConfig(), next = { on: on === true, db: db === undefined ? old.db : String(db).trim() || null };
  if (next.db && !/^postgres(ql)?:\/\//.test(next.db)) throw new Error(tt('err.pgUrl'));
  saveConfig(next);
  if (next.on) try { await database(); } catch (e) { saveConfig(old); throw new Error(e.message.replaceAll(next.db ?? '\0', tt('arch.urlMask'))); }
  lastError = null;
  return archiveConfig().on;
});
export const closeArchive = async () => { clearTimeout(cleaning); await DB?.close(); DB = null; };
