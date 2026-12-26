// 열린 Antigravity 채팅(Orca)의 기록 읽기 (lib/agy-sessions.mjs): 생각과 한 일, 할 일 목록이 화면까지 간다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmp = mkdtempSync(join(tmpdir(), 'dg-agy-')), AGY = join(tmp, 'agy'), ORCA = join(tmp, 'orca'), SC = join(tmp, 'sc.json');
Object.assign(process.env, { HOME: tmp, DUGGLE_ROOT: join(tmp, 'root'), DUGOUT_AGY_DIR: AGY, DUGOUT_ORCA: ORCA, DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'c'), DUGOUT_CODEX_DIR: join(tmp, 'x') });
writeFileSync(ORCA, `#!${process.execPath}\nconst sc = JSON.parse(require('fs').readFileSync(${JSON.stringify(SC)})), a = process.argv.slice(2); console.log(JSON.stringify({ ok: true, result: a[1] === 'list' ? { agents: sc.agents } : { entries: sc.entries } }));`, { mode: 0o755 });
const { readAgyTurns, findAgyTranscript } = await import('../lib/agy-sessions.mjs'), { sessionDetail, sessionHistory, sessionFile } = await import('../lib/live.mjs'), { toHistory } = await import('../lib/adopt.mjs'), { loadHistory } = await import('../lib/room.mjs');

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
