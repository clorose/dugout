// 시험용 Antigravity 대화 DB: <agy 폴더>/conversations/<대화>.db 의 steps(idx, metadata). metadata는 protobuf (허락 판단의 까닭, lib/agy-sessions.mjs의 agyWhyOf)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const varint = n => { const a = []; for (; n > 127; n = Math.floor(n / 128)) a.push(n % 128 | 128); return Buffer.from([...a, n]); };
const num = (field, n) => Buffer.concat([varint(field * 8), varint(n)]);
const fixed = (field, bytes) => Buffer.concat([varint(field * 8 + (bytes === 8 ? 1 : 5)), Buffer.alloc(bytes, 0xff)]);
export const len = (field, ...parts) => { const b = Buffer.concat(parts.map(p => Buffer.from(p))); return Buffer.concat([varint(field * 8 + 2), varint(b.length), b]); };
// 도구 호출 하나의 step. judged = [[판단('allow'|'ask'), 까닭?]]. 다른 종류의 필드도 섞어 둔다
export const stepOf = (callId, judged = []) => Buffer.concat([
  num(1, 300), fixed(2, 8), fixed(3, 4), len(4, len(1, callId), len(2, 'run_command'), num(3, 7), fixed(5, 4), fixed(6, 8)),
  ...judged.map(([verdict, why]) => len(34, num(1, 2), fixed(2, 4), len(4, verdict), ...(why == null ? [] : [len(5, why)]), fixed(6, 8))), num(40, 1),
]);
export function agyDb(dir, sessionId) {
  mkdirSync(join(dir, 'conversations'), { recursive: true });
  const file = join(dir, 'conversations', `${sessionId}.db`), db = new DatabaseSync(file);
  db.exec('create table if not exists steps (idx integer primary key, step_type integer, metadata blob)');
  return { file, db, add: (...blobs) => { for (const b of blobs) db.prepare('insert into steps (metadata) values (?)').run(b); } };
}
