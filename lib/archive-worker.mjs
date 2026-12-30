// 지난 대화 저장의 SQLite를 따로 도는 스레드에서 연다. node:sqlite는 일하는 동안 부른 쪽을 멈추므로 서버에서 바로 부르면 DB가 클 때 화면이 멈춘다
//   받는 것 { id, op: 'all' | 'exec', q, v } → 주는 것 { id, r } | { id, error }. 부르는 쪽은 lib/archive.mjs의 sqlite()
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';

const d = new DatabaseSync(workerData.file);
// secure_delete: 지운 글을 0으로 덮는다. 저널도 끝나면 비운다 (WAL은 지운 글이 남을 수 있어 쓰지 않는다)
//   그래도 글이 다른 자리로 옮겨질 때 남은 조각은 덮지 않는다. 그래서 지운 뒤에는 VACUUM으로 파일을 다시 쓴다
d.exec('PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON; PRAGMA journal_mode=TRUNCATE');
parentPort.on('message', ({ id, op, q, v }) => {
  try { parentPort.postMessage({ id, r: op === 'exec' ? void d.exec(q) : d.prepare(q).all(...v) }); } catch (e) { parentPort.postMessage({ id, error: e.message }); }
});
