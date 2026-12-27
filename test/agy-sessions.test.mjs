// 열린 Antigravity 채팅(Orca)의 기록 읽기 (lib/agy-sessions.mjs): 생각과 한 일, 할 일 목록이 화면까지 간다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agyDb, len, stepOf } from './_agy-db.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dg-agy-')), AGY = join(tmp, 'agy'), ORCA = join(tmp, 'orca'), SC = join(tmp, 'sc.json');
Object.assign(process.env, { HOME: tmp, LYCAO_ROOT: join(tmp, 'root'), DUGOUT_AGY_DIR: AGY, DUGOUT_ORCA: ORCA, DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'c'), DUGOUT_CODEX_DIR: join(tmp, 'x') });
writeFileSync(ORCA, `#!${process.execPath}\nconst sc = JSON.parse(require('fs').readFileSync(${JSON.stringify(SC)})), a = process.argv.slice(2); console.log(JSON.stringify({ ok: true, result: a[1] === 'list' ? { agents: sc.agents } : { entries: sc.entries } }));`, { mode: 0o755 });
const { readAgyTurns, findAgyTranscript, agyWhyOf } = await import('../lib/agy-sessions.mjs'), { sessionDetail, sessionHistory, sessionFile } = await import('../lib/live.mjs'), { toHistory } = await import('../lib/adopt.mjs'), { loadHistory } = await import('../lib/room.mjs');

let sec = 0; const at = () => new Date(Date.UTC(2026, 11, 26, 12, 0, sec++)).toISOString(), J = JSON.stringify;
const user = t => ({ type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: at(), content: `<USER_REQUEST>\n${t}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n시각\n</ADDITIONAL_METADATA>` });
const plan = x => ({ type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: at(), ...x }), call = (name, args) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])) });
function log(id, lines) { const d = join(AGY, 'brain', id, '.system_generated/logs'); mkdirSync(d, { recursive: true }); const f = join(d, 'transcript_full.jsonl'); writeFileSync(f, lines.map(x => J(x) + '\n').join('')); return f; }
const steps = J([{ title: '대사 바꾸기', status: 'done' }, { title: '다시 학습', status: 'in_progress' }, { title: '검수', status: 'pending' }]);

test('생각, 말, 도구가 한 줄에 있어도 차례대로 나오고, 할 일 목록은 몇 번째인지와 지금 하는 것으로 줄인다', () => {
  const f = log('a', [user('대사를 바꿔 줘'), plan({ thinking: '먼저 본다', content: '확인하겠습니다', tool_calls: [call('read_file', { Path: '/p/data/a.json' }), call('update_steps', { steps }), call('run_command', { CommandLine: 'dotnet build', toolSummary: 'C# 빌드' })] }), { type: 'GENERIC', created_at: at(), content: '결과' }, { type: 'CHECKPOINT', created_at: at(), content: '#' }, plan({ content: '끝났습니다' })]);
  const l = readAgyTurns(f, { think: true }).items; assert.deepEqual(l.map(x => [x.role, x.tool ? `${x.tool} ${x.what}` : x.text]), [['user', '대사를 바꿔 줘'], ['think', '먼저 본다'], ['ai', '확인하겠습니다'], ['tool', 'read a.json'], ['tool', 'todo 1/3 다시 학습'], ['tool', 'run C# 빌드'], ['compact', ''], ['ai', '끝났습니다']]);
  assert.equal(l.at(-1).took, 4); assert.ok(l.every(x => x.ts > 0)); assert.equal(new Set(l.map(x => x.at)).size, l.length); assert.deepEqual(readAgyTurns(f).items.map(x => x.role), ['user', 'ai', 'ai']);
});
test('쪽을 나눠 읽어도 빠지거나 겹치는 것이 없다', () => {
  const f = log('b', Array.from({ length: 30 }, (_, i) => [user(`말 ${i}`), plan({ thinking: `생각 ${i}`, content: `답 ${i}`, tool_calls: [call('read_file', { Path: `/p/${i}` }), call('edit_file', { Path: `/p/${i}` })] })]).flat());
  const whole = readAgyTurns(f, { think: true, limit: Infinity }).items; assert.equal(whole.length, 150);
  for (const limit of [1, 2, 3, 7]) { let r = readAgyTurns(f, { think: true, limit }), all = r.items; while (r.start > 0) { r = readAgyTurns(f, { think: true, limit, before: r.start }); all = [...r.items, ...all]; } assert.deepEqual(all.map(x => x.at), whole.map(x => x.at), `한 쪽에 ${limit}`); }
});
test('열린 채팅: 같은 말을 한 기록을 찾아 한 일까지 보이고, 맞는 기록이 없으면 Orca가 준 말만 보인다', async () => {
  log('c', [user('일단 고고해'), plan({ tool_calls: [call('write_file', { Path: '/p/Room.cs' })] })]); const agent = id => ({ orcaSessionId: id, kind: 'chat', agent: 'antigravity', state: 'working', worktreeId: `w::${tmp}`, title: 't', updatedAt: 1 });
  const set = (id, ...t) => writeFileSync(SC, J({ agents: [agent(id)], entries: t.map(text => ({ kind: 'message', role: 'user', text })) }));
  set('o1', '일단 고고해'); const d = await sessionDetail('o1'); assert.deepEqual([d.working, d.turns.key, d.turns.items.at(-1).what, d.usage], [true, 'c', 'Room.cs', undefined]); assert.equal(sessionFile('o1'), null); assert.equal((await sessionHistory('o1', 'c', d.turns.items.at(-1).at)).items.length, 1);
  set('o2', '일단 고고해', '전혀 다른 말입니다'); const e = await sessionDetail('o2'); assert.deepEqual([e.turns.key, e.turns.items.length], [null, 2]); assert.equal(findAgyTranscript(['ㄱㄱ']), null);
});
test('시각 없는 말을 채널로 옮겨도 1970년이 되지 않고, 이미 0으로 적힌 채널은 뒤의 시각으로 읽는다', () => {
  assert.deepEqual(toHistory([{ role: 'user', text: '가', ts: null }, { role: 'ai', text: '나', ts: null }], { id: 'agy', cli: 'agy', label: 'A', at: 777 }).map(e => e.ts), [777, 777]);
  const dir = join(tmp, 'root', 'r'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'history.jsonl'), [{ kind: 'user', ts: 0 }, { kind: 'ai', ts: 0 }, { kind: 'system', ts: 50 }, { kind: 'user', ts: 60 }].map(e => J(e) + '\n').join('')); assert.deepEqual(loadHistory(dir).map(e => e.ts), [50, 50, 50, 60]);
});

// 근거: 요구사항 '대신 승인'의 허락 까닭. agy는 요청에 까닭을 싣지 않고 대화 DB(conversations/<대화>.db)에 적는다
test('허락의 까닭: 대화 DB에서 같은 호출 번호의 ask 판단에 적힌 까닭을 읽고, DB는 바꾸지 않는다', async () => {
  // [L1·EP] [DT] 다른 호출(번호가 앞부분만 같은 것 포함)의 까닭과 같은 호출의 allow 판단 까닭은 고르지 않는다. [Inv] 읽기만
  const why = '저장소 밖의 배포 설정을 지우는 명령이라 사용자 확인이 필요합니다. '.repeat(4).trim(), d = agyDb(AGY, 'why-a');
  d.add(null, stepOf('call-12', [['ask', '다른 호출의 까닭']]), stepOf('call-1', [['allow', '읽기만 하는 명령'], ['ask', why]]), stepOf('call-3', [['ask', '뒤 호출의 까닭']])); d.db.close();
  const before = readFileSync(d.file), at = statSync(d.file).mtimeMs;
  assert.equal(await agyWhyOf('why-a', 'call-1', 1), why); assert.equal(await agyWhyOf('why-a', 'call-12'), '다른 호출의 까닭');
  assert.deepEqual(readFileSync(d.file), before); assert.equal(statSync(d.file).mtimeMs, at);
});
test('허락의 까닭: DB, 호출, 까닭이 없거나 모양이 깨졌거나 대화 번호가 경로이면 던지지 않고 null이다', async () => {
  // [L2·EP·invalid] [L3·Neg] 원인마다 따로 본다
  const d = agyDb(AGY, 'why-b'); d.add(stepOf('allowed', [['allow', '안전한 명령']]), stepOf('silent', [['ask']]), stepOf('blank', [['ask', '']]), stepOf('plain')); d.db.close();
  for (const [name, call] of [['allow 판단뿐', 'allowed'], ['ask에 까닭 없음', 'silent'], ['빈 까닭', 'blank'], ['판단 없음', 'plain'], ['호출 없음', 'nope']]) assert.equal(await agyWhyOf('why-b', call, 1), null, name);
  assert.equal(await agyWhyOf('why-none', 'c', 2), null, 'DB 없음'); assert.equal(existsSync(join(AGY, 'conversations', 'why-none.db')), false, '없는 DB를 만들지 않는다');
  const whole = stepOf('c', [['ask', '까닭']]); let n = 0;
  for (const [name, blob] of [['잘린 메시지', whole.subarray(0, whole.length - 9)], ['길이가 넘침', Buffer.concat([len(4, len(1, 'c')), Buffer.from([0x92, 0x02, 0x7f, 1])])], ['끝나지 않는 varint', Buffer.alloc(12, 0xff)], ['글이 든 칸', 'c ask 까닭']]) {
    const x = agyDb(AGY, `bad-${++n}`); x.add(blob); x.db.close(); assert.equal(await agyWhyOf(`bad-${n}`, 'c', 1), null, name);
  }
  writeFileSync(join(AGY, 'conversations', 'junk.db'), 'SQLite가 아닌 파일'); assert.equal(await agyWhyOf('junk', 'c', 1), null, 'DB가 아님');
  const e = agyDb(AGY, 'empty'); e.db.exec('drop table steps'); e.db.close(); assert.equal(await agyWhyOf('empty', 'c', 1), null, '표 없음');
  const out = agyDb(join(AGY, 'conversations'), 'x'), over = join(AGY, 'conversations', 'conversations', 'x.db'); out.add(whole); out.db.close(); assert.ok(existsSync(over));
  const up = agyDb(join(AGY, 'up'), 'y'); up.add(whole); up.db.close();
  for (const id of ['conversations/x', '../up/conversations/y', join(AGY, 'up', 'conversations', 'y'), '', null, undefined]) assert.equal(await agyWhyOf(id, 'c', 1), null, `대화 번호 ${id}`);
});
test('허락의 까닭: 묻고 나서 조금 뒤에 적힌 것도 tries번 안에서 찾는다', async () => {
  // [Seq] 100ms 간격으로 다시 본다. [Assumption] 쓰는 쪽이 DB를 연 채(WAL) 적는다
  const d = agyDb(AGY, 'why-late'); d.db.exec('pragma journal_mode = wal'); d.add(stepOf('earlier', [['ask', '앞 것']]));
  assert.equal(await agyWhyOf('why-late', 'late', 1), null);
  const timer = setTimeout(() => d.add(stepOf('late', [['ask', '늦게 적힌 까닭']])), 350);
  try { assert.equal(await agyWhyOf('why-late', 'late'), '늦게 적힌 까닭'); } finally { clearTimeout(timer); d.db.close(); }
});
