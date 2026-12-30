// lycao 채팅과 /clear로 비운 앞 대화를 지난 대화 DB에 옮긴다 (lib/archive.mjs의 syncArchive가 부른다). SQLite에만 옮긴다: 다른 컴퓨터의 DB로는 보내지 않는다
//   원본은 그대로 채팅 폴더의 파일이다. DB의 것은 검색에 쓰는 사본이라, 채팅을 지우면(휴지통 포함) 사본도 지우고 되살리면 다시 옮긴다
//   세션 번호: room:<채팅> · past:<비운 대화>(lib/past.mjs와 같다) · ask:<번호>(채팅끼리 묻고 답한 것)
//   말의 번호는 '<세션>#<줄>'이다. 기록은 뒤에 붙기만 하므로 늘어난 만큼만 읽고, 통째로 바뀌었으면(/clear, 말 하나 지우기) 파일이 새것이라(inode) 처음부터 다시 옮긴다
import { open, readdir, stat } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT, loadState } from './room.mjs';
import { projectOf } from './dashboard.mjs';
import { loadTitles } from './titles.mjs';
import { isClear } from './commands.mjs';
import { asksOf } from './ask.mjs';

const CHUNK = 2 << 20, NONE = '기타', ROOM = 'room:', PAST = 'past:', ASK = 'ask:';
export const roomOf = session => session.startsWith(ROOM) ? session.slice(ROOM.length) : null;
const folder = key => key.startsWith(PAST) ? join(ROOT, '.past', key.slice(PAST.length)) : join(ROOT, roomOf(key));
const oneLine = s => { const l = String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? ''; return l.length > 80 ? l.slice(0, 80) + '…' : l; };
// 기록 한 줄에서 사람과 AI가 한 말. 중단한 답(did)은 거기까지 한 말을 남긴다. 한 일과 생각은 넣지 않는다
const saidIn = e => e?.kind === 'user' ? !isClear(e.text) && { role: 'user', text: e.text } : e?.kind === 'ai' ? { role: 'ai', text: e.text } : e?.event === 'did' ? { role: 'ai', text: (e.steps ?? []).map(s => s.text).filter(Boolean).join('\n\n') } : null;

const INSERT = 'INSERT INTO dugout_turns (id, session, uuid, pos, role, body, ts) VALUES (turn_id(?), ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING';
const SESSION = 'INSERT INTO dugout_sessions (id, kind, project, title, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET last_at = MAX(dugout_sessions.last_at, excluded.last_at)';
async function drop(q, key) {
  for (const t of ['dugout_turns WHERE session', 'dugout_sessions WHERE id', 'dugout_mirror WHERE session']) await q(`DELETE FROM ${t} = ?`, [key]);
  await q("INSERT INTO dugout_todo VALUES ('clean') ON CONFLICT DO NOTHING");
}
async function dropRoom(q, key) {
  await drop(q, key); const room = roomOf(key); if (!room) return;
  const mine = (await q('SELECT ask FROM dugout_asks WHERE room = ?', [room])).map(a => a.ask); await q('DELETE FROM dugout_asks WHERE room = ?', [room]);
  for (const a of mine) if (!(await q('SELECT 1 AS x FROM dugout_asks WHERE ask = ? LIMIT 1', [a])).length) await drop(q, ASK + a);
}
const about = key => { // { project, title } 채팅 이름은 바뀌므로 찾은 뒤에 다시 읽는다 (roomLabel)
  if (key.startsWith(PAST)) return null;
  const dir = folder(key), st = loadState(dir) ?? {}; let at = null; try { at = projectOf(dir, st); } catch {}
  return { project: at ? basename(at) : NONE, title: st.title ?? null };
};
export function roomLabel(room) {
  const dir = join(ROOT, room), st = existsSync(join(dir, 'history.jsonl')) && loadState(dir); if (!st) return null;
  return { ...about(ROOM + room), title: loadTitles()[room]?.title || st.title || null, ai: (st.members ?? []).map(m => m.cli ?? m.id), coach: !!st.coach };
}
async function copy(db, key, was, redact, metas) {
  const file = join(folder(key), 'history.jsonl'), s = await stat(file).catch(() => null); if (!s) return 0;
  const mark = String(s.ino); if (was?.mark === mark && was.at === s.size) return 0;
  let { at = 0, line = 0 } = was ?? {}, added = 0, rest = Buffer.alloc(0);
  if (was && (was.mark !== mark || was.at > s.size)) { await db.tx(q => drop(q, key)); at = line = 0; }
  const wakes = roomOf(key) ? asksOf(folder(key)).map(a => a.wake).filter(Boolean) : []; // 물어서 받은 답을 전하는 말. 답은 ask:에 한 번만 둔다
  const h = await open(file, 'r');
  try {
    for (let from = at; from < s.size;) {
      const buf = Buffer.alloc(Math.min(CHUNK, s.size - from)), { bytesRead } = await h.read(buf, 0, buf.length, from); if (!bytesRead) break;
      from += bytesRead; const block = Buffer.concat([rest, buf.subarray(0, bytesRead)]), end = block.lastIndexOf(10) + 1, said = [];
      for (let i = 0; i < end;) {
        const j = block.indexOf(10, i); line++; let e = null; try { e = JSON.parse(block.toString('utf8', i, j)); } catch {} i = j + 1;
        const t = saidIn(e); if (t && t.text?.trim() && !(t.role === 'user' && wakes.some(w => t.text.startsWith(w)))) said.push({ ...t, ts: e.ts || null, line });
      }
      rest = block.subarray(end); at += end;
      await db.tx(async q => {
        if (said.length) {
          const m = metas.get(key) ?? about(key) ?? {}, first = said.find(t => t.role === 'user');
          await q(SESSION, [key, key.startsWith(PAST) ? 'past' : 'room', m.project ?? NONE, m.title ?? (first ? oneLine(redact(first.text)) : null), said[0].ts, said.at(-1).ts ?? 0]);
          for (const t of said) await q(INSERT, [t.ts, key, `${key}#${t.line}`, t.line, t.role, redact(t.text), t.ts]);
        }
        await q('INSERT INTO dugout_mirror VALUES (?, ?, ?, ?) ON CONFLICT (session) DO UPDATE SET mark = excluded.mark, at = excluded.at, line = excluded.line', [key, mark, at, line]);
      }); added += said.length;
    }
  } finally { await h.close(); }
  return added;
}
const ASKED = new Map(); // 채팅 → 지난번에 본 asks.json. 그대로면 읽지 않는다
async function copyAsks(db, room, redact) {
  let mark; try { const s = statSync(join(ROOT, room, 'asks.json')); mark = `${s.ino}:${s.size}`; } catch { return 0; }
  if (ASKED.get(room) === mark) return 0;
  let n = 0;
  await db.tx(async q => {
    for (const a of asksOf(join(ROOT, room))) {
      if (a.state !== 'done' || !a.answer) continue;
      const key = ASK + a.id; await q('INSERT INTO dugout_asks VALUES (?, ?) ON CONFLICT DO NOTHING', [a.id, room]);
      if ((await q('SELECT 1 AS x FROM dugout_sessions WHERE id = ?', [key])).length) continue;
      await q(SESSION, [key, 'ask', NONE, oneLine(redact(a.text)), a.at, a.doneAt ?? a.at]);
      await q(INSERT, [a.at, key, `${key}#1`, 1, 'user', redact(a.text), a.at]); await q(INSERT, [a.doneAt ?? a.at, key, `${key}#2`, 2, 'ai', redact(a.answer), a.doneAt ?? a.at]); n += 2;
    }
  });
  ASKED.set(room, mark); return n;
}
const dirsIn = async (d, ok) => { try { return (await readdir(d, { withFileTypes: true })).filter(x => !x.name.startsWith('.') && ok(x)).map(x => x.name); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };

// on = 저장이 켜져 있나. 꺼져 있으면 기록은 읽지 않고 없어진 채팅의 사본만 지운다 → { added, dropped, error }
export async function mirrorRooms(db, { on, stopped = () => false, redact, past = [] }) {
  const isDir = x => x.isDirectory(), rooms = (await dirsIn(ROOT, isDir)).map(n => ROOM + n), old = (await dirsIn(join(ROOT, '.past'), isDir)).map(n => PAST + n), have = new Set([...rooms, ...old]);
  const seen = new Map((await db.all('SELECT session, mark, at, line FROM dugout_mirror')).map(m => [m.session, m])); let added = 0, dropped = 0;
  for (const key of seen.keys()) if (!have.has(key)) { await db.tx(q => dropRoom(q, key)); ASKED.delete(roomOf(key)); dropped++; }
  if (!on) return { added, dropped };
  const metas = new Map(past.map(p => [p.id, { project: p.project, title: p.title }]));
  let error = null; // 채팅 하나를 못 읽어도 나머지는 옮긴다
  for (const key of have) {
    if (stopped()) break;
    try { added += await copy(db, key, seen.get(key), redact, metas); const room = roomOf(key); if (room) added += await copyAsks(db, room, redact); } catch (e) { error ??= e; }
  }
  return { added, dropped, error };
}
// 지난 대화에서 지운 것은 다음 저장을 기다리지 않고 바로 뺀다. 말 하나만 지웠으면 다음에 처음부터 다시 옮긴다
export const forgetPast = (db, keys) => db.tx(async q => { for (const k of keys) await drop(q, k); });
export const forgetAsked = () => ASKED.clear();
