// 컨텍스트 링과 안에 든 것 (lib/context.mjs). 임시 폴더의 가짜 기록과 가짜 claude로 확인한다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dgl-ctx-'))), CL = join(tmp, 'claude'), CX = join(tmp, 'codex'), cwd = join(tmp, 'shop'), LOG = join(tmp, 'log');
Object.assign(process.env, { HOME: tmp, DUGGLE_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: CL, DUGOUT_CODEX_DIR: CX, LOG }); mkdirSync(cwd);
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { ringOf, roomRing, fileOf, insideOf, shape } = await import('../lib/context.mjs'), { folderOf } = await import('../lib/transcript.mjs');

const call = (n, id) => ({ type: 'assistant', cwd, timestamp: '2026-12-23T00:00:00Z', message: { id, role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: '답' }], usage: { input_tokens: 2, cache_read_input_tokens: n - 2, output_tokens: 5 } } });
const claude = (sid, ns) => { const d = join(CL, 'projects', folderOf(cwd)); mkdirSync(d, { recursive: true }); const f = join(d, `${sid}.jsonl`); writeFileSync(f, ns.map((n, i) => JSON.stringify(call(n, `m${i}`))).join('\n') + '\n'); return f; };
const room = (cli, sessionId) => ({ mode: 'solo', cwd, members: [{ id: cli, cli, sessionId }] });

test('링은 마지막 호출이 읽은 양이다. 한 차례에 여러 번 불러도 더하지 않고, 사용자가 정한 압축 크기를 넘기지 않는다', () => {
  claude('s-1', [150_000, 155_000, 161_619]);
  assert.deepEqual(roomRing(room('claude', 's-1')), { input: 161_619, model: 'claude-opus-5-6' });
  writeFileSync(join(CL, 'settings.json'), JSON.stringify({ autoCompactWindow: 400_000 }));
  assert.equal(roomRing(room('claude', 's-1')).cap, 400_000);
});
test('Codex는 세션 기록의 마지막 호출과 모델이 담을 수 있는 크기를 쓴다', () => {
  const d = join(CX, 'sessions', '2026', '12', '23'); mkdirSync(d, { recursive: true });
  const u = n => ({ input_tokens: n, cached_input_tokens: 0, output_tokens: 1 });
  writeFileSync(join(d, 'rollout-2026-12-23T00-00-00-c-1.jsonl'), [{ type: 'session_meta', payload: { id: 'c-1', cwd } }, { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: u(900_000), last_token_usage: u(80_000), model_context_window: 272_000 } } }].map(x => JSON.stringify(x)).join('\n') + '\n');
  assert.deepEqual(roomRing(room('codex', 'c-1')), { input: 80_000, model: null, window: 272_000 });
});
test('기록을 못 찾거나, 토론이거나, 세션 이름이 경로면 링이 없다', () => {
  assert.equal(roomRing(room('claude', 'none')), null); assert.equal(roomRing(room('agy', 's-1')), null); assert.equal(roomRing({ ...room('claude', 's-1'), mode: 'debate' }), null);
  assert.equal(fileOf('claude', '../../s-1', cwd), null); assert.equal(ringOf(null), null);
});
test('안에 든 것: 많은 것부터 나누고, 필요할 때 불러오는 것은 따로 둔다', () => {
  const c = (id, tokens, more) => ({ id, name: id, tokens, ...more });
  assert.deepEqual(shape({ totalTokens: 30, maxTokens: 100, categories: [c('messages', 30), c('free_space', 70), c('skills', 0), c('mcp_tools_deferred', 9, { isDeferred: true })] }),
    { total: 30, max: 100, parts: [{ id: 'free_space', name: 'free_space', n: 70 }, { id: 'messages', name: 'messages', n: 30 }], later: [{ id: 'mcp_tools_deferred', name: 'mcp_tools_deferred', n: 9 }] });
  assert.equal(shape(null), null); assert.equal(shape({ categories: [] }), null);
});
test('Claude에게 묻기: 저장하지 않는 갈래로 훅 없이 띄우고 말은 보내지 않는다. 기록이 그대로면 다시 묻지 않는다', async () => {
  const f = claude('s-2', [1000]), bin = join(tmp, 'fake'), was = readFileSync(f, 'utf8');
  writeFileSync(bin, `#!${process.execPath}\nconst fs = require('fs'); fs.appendFileSync(process.env.LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', l => { fs.appendFileSync(process.env.LOG, l + '\\n'); console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'c', response: { totalTokens: 1, maxTokens: 10, categories: [{ id: 'messages', name: 'Messages', tokens: 1 }] } } })); });`, { mode: 0o755 });
  assert.equal((await insideOf(f, { bin })).total, 1); await insideOf(f, { bin });
  const [args, said, ...rest] = readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)); assert.deepEqual(rest, []);
  for (const a of ['--fork-session', '--no-session-persistence', '--strict-mcp-config', '{"disableAllHooks":true}']) assert.ok(args.includes(a), a);
  assert.equal(args[args.indexOf('--resume') + 1], 's-2'); assert.equal(said.type, 'control_request'); assert.equal(readFileSync(f, 'utf8'), was);
  appendFileSync(f, JSON.stringify(call(2000, 'm9')) + '\n'); await insideOf(f, { bin }); assert.equal(readFileSync(LOG, 'utf8').trim().split('\n').length, 4, '바뀌면 다시 묻는다');
  assert.equal(await insideOf(f + 'x'.repeat(0), { bin: '/nonexistent' }).then(v => v?.total), 1, '묻은 것을 다시 쓴다'); assert.equal(await insideOf(claude('s-3', [5]), { bin: '/nonexistent' }), null);
});
