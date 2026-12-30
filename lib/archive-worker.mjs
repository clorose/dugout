// 지난 대화 저장의 SQLite를 따로 도는 스레드에서 연다. node:sqlite는 일하는 동안 부른 쪽을 멈추므로 서버에서 바로 부르면 DB가 클 때 화면이 멈춘다
//   받는 것 { id, op: 'all' | 'exec' | 'clean', q, v } → 주는 것 { id, r } | { id, error }. 부르는 쪽은 lib/archive.mjs의 sqlite()
//   쓰는 스레드와 읽는 스레드(workerData.read)가 하나씩이다. WAL이라 저장하거나 파일을 정리하는 동안에도 읽는 쪽은 기다리지 않는다
//   표를 만들고 예전 모양을 바꾸는 것은 쓰는 쪽이 켜질 때 한다. 준비되면 { id: 0 }을 보낸다
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { grams } from './archive-text.mjs';

const { file, read } = workerData, d = new DatabaseSync(file, { readOnly: read === true });
d.exec('PRAGMA busy_timeout=5000');

const TURNS = `CREATE TABLE IF NOT EXISTS dugout_turns (id INTEGER PRIMARY KEY, session TEXT NOT NULL, uuid TEXT NOT NULL, pos BIGINT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, ts BIGINT, branch TEXT, cwd TEXT, images INTEGER, UNIQUE (session, uuid))`; // id는 말한 때의 순서다(turn_id). 검색 결과를 정렬하지 않고 최근 것부터 꺼낸다
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS dugout_sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, cwd TEXT, title TEXT, named INTEGER NOT NULL DEFAULT 0, first_at BIGINT, last_at BIGINT, kind TEXT NOT NULL DEFAULT 'claude', n INTEGER NOT NULL DEFAULT 0)", // kind: claude | room | past | ask. n = 말 수 (아래 방아쇠가 센다)
  TURNS,
  'CREATE TABLE IF NOT EXISTS dugout_files (session TEXT PRIMARY KEY, pos BIGINT NOT NULL, skip INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS dugout_deleted (id TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS dugout_mirror (session TEXT PRIMARY KEY, mark TEXT NOT NULL, at BIGINT NOT NULL, line BIGINT NOT NULL)', // lycao 채팅의 기록을 어디까지 옮겼나 (lib/archive-rooms.mjs)
  'CREATE TABLE IF NOT EXISTS dugout_asks (ask TEXT NOT NULL, room TEXT NOT NULL, PRIMARY KEY (ask, room))', // 채팅끼리 묻고 답한 것은 하나만 두고 두 채팅이 함께 가리킨다
  'CREATE INDEX IF NOT EXISTS dugout_asks_room ON dugout_asks (room)',
  'CREATE TABLE IF NOT EXISTS dugout_todo (what TEXT PRIMARY KEY)', // 'clean' = 지운 뒤 파일을 아직 정리하지 않았다. 앱이 꺼져도 남는다
  'CREATE INDEX IF NOT EXISTS dugout_turns_pos ON dugout_turns (session, pos)',
  'CREATE INDEX IF NOT EXISTS dugout_turns_uuid ON dugout_turns (uuid)',
  'CREATE INDEX IF NOT EXISTS dugout_sessions_list ON dugout_sessions (kind, last_at, id)',
  'CREATE INDEX IF NOT EXISTS dugout_sessions_of ON dugout_sessions (kind, project, last_at, id)',
  // 본문은 표에 있으니 색인에는 넣지 않는다 (content=''). 자른 글이 원문과 달라 content='dugout_turns'로는 지울 때 어긋난다
  "CREATE VIRTUAL TABLE IF NOT EXISTS dugout_words USING fts5(body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 0')",
  'CREATE TRIGGER IF NOT EXISTS dugout_turn_in AFTER INSERT ON dugout_turns BEGIN INSERT INTO dugout_words (rowid, body) VALUES (new.id, grams(new.body)); UPDATE dugout_sessions SET n = n + 1 WHERE id = new.session; END',
  'CREATE TRIGGER IF NOT EXISTS dugout_turn_out AFTER DELETE ON dugout_turns BEGIN DELETE FROM dugout_words WHERE rowid = old.id; UPDATE dugout_sessions SET n = n - 1 WHERE id = old.session; END',
];
const columns = t => d.prepare('SELECT name FROM pragma_table_info(?)').all(t).map(c => c.name);
const tx = f => { d.exec('BEGIN IMMEDIATE'); try { f(); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } };

function prepareDb() {
  // secure_delete: 지운 글을 0으로 덮는다. 그래도 옮겨진 글의 조각과 WAL에는 남으므로 지운 뒤에 clean()을 한다
  d.exec('PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL');
  d.function('grams', s => grams(s));
  // 말한 때(ms) × 1000 + 겹친 순서. 때를 모르거나 한 순간에 1000개가 넘으면 맨 앞쪽(1e15 아래)에 차례로 둔다
  const top = d.prepare.bind(d), last = (lo, hi) => top('SELECT MAX(id) AS id FROM dugout_turns WHERE id >= ? AND id < ?').get(lo, hi).id;
  d.function('turn_id', ts => { if (ts > 1e12 && ts < 8e12) { const lo = Math.floor(ts) * 1000, id = (last(lo, lo + 1000) ?? lo - 1) + 1; if (id < lo + 1000) return BigInt(id); } return BigInt((last(1, 1e15) ?? 0) + 1); });
  const old = columns('dugout_turns');
  tx(() => {
    if (old.length && !old.includes('id')) { // 0.1.4까지의 모양. 말마다 번호가 없었다
      d.exec("ALTER TABLE dugout_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'claude'; ALTER TABLE dugout_sessions ADD COLUMN n INTEGER NOT NULL DEFAULT 0; UPDATE dugout_sessions SET last_at = 0 WHERE last_at IS NULL; DROP INDEX IF EXISTS dugout_turns_pos; DROP INDEX IF EXISTS dugout_turns_uuid; ALTER TABLE dugout_turns RENAME TO dugout_turns_old");
    }
    for (const q of SCHEMA) d.exec(q);
    if (old.length && !old.includes('id')) {
      // INSERT … SELECT로 한 번에 옮기면 번호를 모두 먼저 뽑아 겹친다. 한 줄씩 넣는다
      const put = d.prepare('INSERT INTO dugout_turns (id, session, uuid, pos, role, body, ts, branch, cwd, images) VALUES (turn_id(?), ?, ?, ?, ?, ?, ?, ?, ?, ?)'); for (const r of d.prepare('SELECT * FROM dugout_turns_old').iterate()) put.run(r.ts, r.session, r.uuid, r.pos, r.role, r.body, r.ts, r.branch, r.cwd, r.images);
      d.exec("DROP TABLE dugout_turns_old; INSERT OR IGNORE INTO dugout_todo VALUES ('clean')");
    }
  });
}
// 지운 글이 파일 어디에도 남지 않게 한다 → 끝냈나. 검색 색인을 합쳐 지운 낱말을 빼고, 파일을 새로 쓰고, WAL까지 비운다
function clean() {
  if (!d.prepare("SELECT 1 AS x FROM dugout_todo WHERE what = 'clean'").get()) return true;
  const empty = () => d.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy === 0; // 읽는 쪽과 겹치면 못 비운다. 표시를 남겨 두고 다시 한다
  d.exec("INSERT INTO dugout_words (dugout_words) VALUES ('optimize')"); d.exec('VACUUM');
  if (!empty()) return false;
  d.exec("DELETE FROM dugout_todo WHERE what = 'clean'"); empty(); return true;
}

if (!read) prepareDb();
parentPort.postMessage({ id: 0 });
parentPort.on('message', ({ id, op, q, v }) => {
  try { parentPort.postMessage({ id, r: op === 'clean' ? clean() : op === 'exec' ? void d.exec(q) : d.prepare(q).all(...v) }); } catch (e) { parentPort.postMessage({ id, error: e.message }); }
});
