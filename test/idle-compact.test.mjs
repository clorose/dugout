// 쉬는 대화 압축: 언제 하고 언제 안 하는지 (lib/idle-compact.mjs), 압축한 자리 읽기 (lib/transcript.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-pack-')));
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex'); process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); process.env.LYCAO_ROOT = join(tmp, 'root'); process.env.LYCAO_LANG = 'ko';
const { createRoom, saveState, loadState, appendHistory, postToInbox } = await import('../lib/room.mjs');
const { compactIdle, isDue, HOUR } = await import('../lib/idle-compact.mjs');
const { transcriptOf, readTurns, cacheOf, usageOf } = await import('../lib/transcript.mjs');
const { setTimes, timesOf } = await import('../lib/tags.mjs');
const { toHistory } = await import('../lib/adopt.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const MIN = 60_000, T0 = Date.now() - 55 * MIN, iso = t => new Date(t).toISOString();
const reply = (t, input, more = {}) => ({ type: 'assistant', timestamp: iso(t), message: { id: `m${t}`, role: 'assistant', model: 'claude-x', content: [{ type: 'text', text: '답' }], usage: { input_tokens: 0, cache_read_input_tokens: input - 100, cache_creation_input_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 100, ephemeral_5m_input_tokens: 0 }, output_tokens: 5, ...more } } });
const compactCmd = t => ({ type: 'user', timestamp: iso(t), message: { role: 'user', content: '<command-name>/compact</command-name>\n<command-args></command-args>' } });
const edge = (t, more = {}, trigger = 'manual') => ({ type: 'system', subtype: 'compact_boundary', timestamp: iso(t), compactMetadata: { trigger, preTokens: 307000, postTokens: 7000 }, ...more });
const write = (id, list, cwd = tmp) => { const f = transcriptOf(cwd, id); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, list.map(x => JSON.stringify(x)).join('\n') + '\n'); return f; };
let n = 0;
// 55분 전에 답이 끝난, 30만 토큰짜리 Claude 채널
function room({ state = {}, member = {}, log = [{ kind: 'user', text: '일' }, { kind: 'ai', id: 'claude', text: '답' }], at = T0, input = 300_000, usage, cli = 'claude', mode = 'solo' } = {}) {
  const id = `r${++n}`, dir = join(process.env.LYCAO_ROOT, id), st = createRoom(dir, { with: mode === 'solo' ? cli : 'claude,codex', mode, cwd: tmp }), sid = `s${n}`;
  Object.assign(st, state); Object.assign(st.members[0], { sessionId: sid, ...member }); saveState(dir, st);
  const h = []; for (const e of log) appendHistory(dir, h, { ts: at, ...e });
  write(sid, [reply(at, input, usage)]); return { id, dir };
}
const due = (now = Date.now()) => { const ran = []; const ids = compactIdle({ now, run: d => ran.push(d) }); assert.equal(ran.length, ids.length); return ids; };

test('때: 1시간짜리 캐시의 90%부터 사라지기 2분 전까지, 20만 토큰부터', () => {
  const c = { at: 0, ttl: HOUR, context: 200_000 };
  for (const [min, want] of [[53.9, false], [54, true], [57.9, true], [58, false], [70, false]]) assert.equal(isDue(c, min * MIN), want, `${min}분`);
  assert.equal(isDue({ ...c, context: 199_999 }, 55 * MIN), false); assert.equal(isDue({ ...c, ttl: 5 * MIN }, 55 * MIN), false); assert.equal(isDue(null, 55 * MIN), false);
});

test('채널: 답이 끝나고 쉬는 큰 Claude 1:1 채널에만 작업을 남긴다', () => {
  const ok = room(); assert.deepEqual(due(), [ok.id]); assert.deepEqual(JSON.parse(readFileSync(join(ok.dir, 'task.json'), 'utf8')), { op: 'compact', at: T0 });
  assert.deepEqual(due(), [], '이미 맡겼다'); rmSync(join(ok.dir, 'task.json')); saveState(ok.dir, { ...loadState(ok.dir), idleTried: T0 }); assert.deepEqual(due(), [], '같은 답에 이미 해 봤다');
  for (const [why, o] of Object.entries({
    작다: { input: 150_000 }, 이르다: { at: Date.now() - 30 * MIN }, 늦었다: { at: Date.now() - 59 * MIN }, '5분 캐시': { usage: { cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 100 } } },
    '켜 두지 않는 AI': { cli: 'glm' }, '이미 압축했다': { log: [{ kind: 'user', text: '일' }, { kind: 'ai', text: '답' }, { kind: 'system', event: 'compacted', text: '압축' }] }, 토론: { mode: 'debate' }, '아직 가르지 않은 대화': { member: { fork: true } }, '폴더가 없다': { state: { cwd: join(tmp, '없음') } }, '끝난 작업': { state: { worktree: { done: 'merged' } } },
    '실패로 끝났다': { log: [{ kind: 'user', text: '일' }, { kind: 'end', status: 'error', text: '오류' }] }, '비운 대화': { log: [{ kind: 'user', text: '일' }, { kind: 'ai', text: '답' }, { kind: 'system', event: 'cleared', text: '새 대화' }] },
  })) { const r = room(o); assert.deepEqual(due(), [], why); assert.ok(!existsSync(join(r.dir, 'task.json')), why); }
  const w = room(); postToInbox(w.dir, '기다리는 말'); assert.deepEqual(due(), [], '보낼 말이 있다');
});

// 근거: OpenAI 문서의 30분 캐시, 2026-12-31에 잰 Antigravity 기록
for (const [cli, log] of [
  ['codex', (sid, n, window) => { const d = join(tmp, 'codex/sessions/2026/01/01'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `rollout-2026-01-01T00-00-00-${sid}.jsonl`), JSON.stringify({ timestamp: iso(T0), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: n, output_tokens: 1 }, last_token_usage: { input_tokens: n }, model_context_window: window } } }) + '\n'); }],
  ['agy', (sid, n) => { const d = join(tmp, 'agy/brain', sid, '.system_generated/logs'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'transcript_full.jsonl'), JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'g', input_tokens: 1000, cache_read_tokens: n - 1000, content: '답' }) + '\n'); }],
]) test(`${cli}: 마지막 답에서 24분부터 28분 사이에, 큰 대화만 압축을 맡긴다`, () => {
  const make = (min, n, window) => { const at = Date.now() - min * MIN, r = room({ cli, at, member: { sessionId: `${cli}-${min}-${n}-${window ?? 0}` } }); log(`${cli}-${min}-${n}-${window ?? 0}`, n, window); return { ...r, at }; };
  for (const [min, n, window] of [[23, 300_000], [29, 300_000], [55, 300_000], [25, 199_000]]) { make(min, n, window); assert.deepEqual(due(), [], `${min}분 ${n}`); }
  const ok = make(25, 200_000, 475_000); assert.deepEqual(due(), [ok.id]); assert.deepEqual(JSON.parse(readFileSync(join(ok.dir, 'task.json'), 'utf8')), { op: 'compact', at: ok.at });
  if (cli === 'codex') { make(25, 129_000, 258_400); assert.deepEqual(due(), []); const small = make(25, 129_300, 258_400); assert.deepEqual(due(), [small.id], '담는 양이 작은 모델은 절반부터'); }
});

test('AI마다 끈다: 하나로 끄던 때의 값은 세 AI가 물려받고, 그 뒤에는 고른 AI만 바뀐다', () => {
  const file = join(process.env.LYCAO_ROOT, 'tags.json'), packs = () => { const t = timesOf(); return [t.compact, t.compactCodex, t.compactAgy]; };
  writeFileSync(file, JSON.stringify({ times: { compact: 0 } })); assert.deepEqual(packs(), [0, 0, 0]);
  setTimes({ compact: 1 }); assert.deepEqual(packs(), [1, 0, 0]); setTimes({ compactAgy: 1 }); assert.deepEqual(packs(), [1, 0, 1]);
  setTimes({ compact: 0, compactCodex: 1 }); const r = room(); assert.deepEqual(due(), []); setTimes({ compact: 1, compactCodex: 0, compactAgy: 0 }); assert.deepEqual(due(), [r.id]); setTimes({ compactCodex: 1, compactAgy: 1 });
});

test('설정에서 끄면 하지 않는다', () => {
  const r = room(); setTimes({ compact: 0 }); assert.deepEqual(due(), []); setTimes({ compact: 1 }); assert.deepEqual(due(), [r.id]); assert.throws(() => setTimes({ compact: 2 }));
});

test('기록: 압축한 자리는 앞뒤 양과 함께 나오고 옆의 /compact는 빠진다. 줄인 뒤의 양은 다음 답에서 안다', () => {
  const list = [reply(T0, 307_000), edge(T0 + 1000), compactCmd(T0 + 500)], f = write('p1', list);
  const pack = file => readTurns(file, { think: true }).items.map(x => [x.role, x.from, x.to, x.auto]);
  assert.deepEqual(pack(f), [['ai', undefined, undefined, undefined], ['compact', 307000, null, undefined]]); assert.equal(cacheOf(f), null); assert.equal(usageOf(f).context, undefined);
  const g = write('p2', [...list, reply(T0 + 5000, 47_000), reply(T0 + 6000, 52_000)]); assert.deepEqual(pack(g)[1], ['compact', 307000, 47000, undefined]); assert.equal(cacheOf(g).context, 52000);
  assert.deepEqual(readTurns(g).items.map(x => x.role), ['ai', 'user', 'ai', 'ai'], '마지막 답이나 감독이 읽을 때는 그대로다');
});

test('기록: Claude가 스스로 했거나 Orca가 54분 쉬고 보낸 것은 자동이다', () => {
  const auto = (id, l) => readTurns(write(id, l), { think: true }).items.find(x => x.role === 'compact').auto;
  assert.equal(auto('a1', [reply(T0, 307_000), edge(T0 + 1000, {}, 'auto')]), true);
  const at = m => [reply(T0, 307_000), edge(T0 + m * MIN + 50_000, { entrypoint: 'orca' }), compactCmd(T0 + m * MIN)];
  assert.equal(auto('a2', at(54)), true); assert.equal(auto('a3', at(20)), undefined); assert.equal(auto('a4', at(90)), undefined);
  assert.equal(auto('a5', at(54).map(({ entrypoint, ...e }) => e)), undefined, 'Orca가 아니면 직접 친 것이다');
});

test('옮겨 온 대화에도 압축한 자리가 남는다', () => {
  const h = toHistory([{ role: 'user', text: '일', ts: 1 }, { role: 'ai', text: '답', ts: 2 }, { role: 'compact', text: '', ts: 3, from: 333000, to: 20000, auto: true }], { id: 'claude', cli: 'claude', label: 'Claude' });
  assert.deepEqual(h.map(e => e.event ?? e.kind), ['user', 'ai', 'compacted']); assert.equal(h[2].text, `${ko('sys.packAuto')} 333k → 20k`);
});
