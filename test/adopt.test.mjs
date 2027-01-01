// 하던 대화 가져오기 (lib/adopt.mjs). 임시 폴더의 가짜 기록과 가짜 Orca로 확인한다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dgl-adopt-'))), ROOT = join(tmp, 'root'), CL = join(tmp, 'claude'), CX = join(tmp, 'codex'), ORCA = join(tmp, 'orca'), SC = join(tmp, 'sc.json');
process.env.HOME = tmp; process.env.LYCAO_LANG = 'ko';
Object.assign(process.env, { LYCAO_ROOT: ROOT, DUGOUT_CLAUDE_DIR: CL, DUGOUT_CODEX_DIR: CX, DUGOUT_ORCA: ORCA, DUGOUT_TMUX: '/nonexistent' });
delete process.env.DUGOUT_ORCA_RUNTIME;
writeFileSync(ORCA, `#!${process.execPath}\nconst sc = JSON.parse(require('fs').readFileSync(${JSON.stringify(SC)})), a = process.argv.slice(2); console.log(JSON.stringify({ ok: true, result: a[1] === 'list' ? { agents: sc.agents } : { entries: sc.entries } }));`, { mode: 0o755 });
const orca = (agents = [], entries = []) => writeFileSync(SC, JSON.stringify({ agents, entries })); orca();
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const { adopt, earlier, markMoved, pastChats, toHistory, PAGE } = await import('../lib/adopt.mjs');
const { loadState, loadHistory, saveState, createRoom, appendHistory, postToInbox, markOwn } = await import('../lib/room.mjs');
const { loadTags, setTag } = await import('../lib/tags.mjs');

const dir = n => { const d = join(tmp, 'code', n); mkdirSync(d, { recursive: true }); return d; };
const ts = i => new Date(Date.UTC(2026, 11, 20, 3, 0, i)).toISOString();
const u = (text, i, o = {}) => ({ type: 'user', timestamp: ts(i), permissionMode: 'bypassPermissions', message: { role: 'user', content: text }, ...o });
const a = (text, i) => ({ type: 'assistant', timestamp: ts(i), effort: 'high', message: { id: `m${i}`, role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 2 } } });
const claude = (cwd, id, list, entry = 'cli') => { const d = join(CL, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(d, { recursive: true }); const f = join(d, `${id}.jsonl`); writeFileSync(f, list.map(x => JSON.stringify({ cwd, entrypoint: entry, sessionId: id, ...x })).join('\n') + '\n'); return f; };
const codex = (cwd, id, originator = 'codex-tui', pad = 0) => {
  const d = join(CX, 'sessions', '2026', '12', '20'); mkdirSync(d, { recursive: true }); const f = join(d, `rollout-2026-12-20T03-00-00-${id}.jsonl`);
  const say = (role, text, phase) => ({ timestamp: ts(1), type: 'response_item', payload: { type: 'message', role, phase, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });
  writeFileSync(f, [{ timestamp: ts(0), type: 'session_meta', payload: { id, cwd, originator, base: 'x'.repeat(pad) } }, say('user', '버그 고쳐'), say('assistant', '고쳤습니다', 'final_answer')].map(x => JSON.stringify(x)).join('\n') + '\n'); return f;
};
const room = id => ({ st: loadState(join(ROOT, id)), log: loadHistory(join(ROOT, id)) });

test('옮겨 적기: 도중에 한 말은 마지막 답에 접고, 이미지만 보낸 말도 남기고, 생각은 뺀다', () => {
  const h = toHistory([{ role: 'ai', text: '앞이 잘린 답', ts: 1 }, { role: 'user', text: '해 줘', ts: 2 }, { role: 'think', text: '음' }, { role: 'ai', text: '봅니다', ts: 3 }, { role: 'ai', text: '했습니다', ts: 4 }, { role: 'user', text: '', images: 2, ts: null }], { id: 'claude', cli: 'claude', label: 'Claude' });
  assert.deepEqual(h.map(e => [e.kind, e.ts, e.text, e.turn, e.steps]), [['ai', 1, '앞이 잘린 답', 1, undefined], ['user', 2, '해 줘', undefined, undefined], ['ai', 4, '했습니다', 2, [{ text: '봅니다' }]], ['user', 4, ko('adopt.images', { n: 2 }), undefined, undefined]]);
});

test('지난 Claude 대화: 하던 폴더·모델·노력 수준·권한으로, 원래 세션을 갈라서 잇는다. 원래 기록은 그대로다', async () => {
  const cwd = dir('shop'), f = claude(cwd, 'aaaa-1', [u('장바구니 만들어', 1), a('만들었습니다', 2), u('고마워', 3, { cwd: join(cwd, 'src') })]), was = readFileSync(f, 'utf8');
  const r = await adopt({ key: 'claude:aaaa-1' }), { st, log } = room(r.id), m = st.members[0];
  assert.equal(r.remembers, true); assert.deepEqual([st.mode, st.cwd, st.worktree, st.turn], ['solo', cwd, undefined, 1]);
  assert.deepEqual([m.cli, m.model, m.perm, m.sessionId, m.fork], ['claude', 'claude-opus-5-6@high', 'full', 'aaaa-1', true]);
  assert.deepEqual(log.map(e => e.event ?? e.kind), ['user', 'ai', 'user', 'adopted']); assert.equal(readFileSync(f, 'utf8'), was);
});

test('Stop Hook이 돌려보낸 대화를 옮기면 Hook 앞의 답도 답으로 남는다', async () => {
  const cwd = dir('hooked'); claude(cwd, 'aaaa-9', [u('봐 줘', 1), a('봅니다', 2), a('진짜 답', 3), u('Stop hook feedback:\n다시 봐', 4, { isMeta: true }), a('이상 없습니다.', 5)]);
  const { st, log } = room((await adopt({ key: 'claude:aaaa-9' })).id);
  assert.deepEqual(log.slice(0, 4).map(e => [e.event ?? e.kind, e.why ?? e.text, e.turn, e.steps?.length]), [['user', '봐 줘', undefined, undefined], ['ai', '진짜 답', 1, 1], ['hook', '다시 봐', undefined, undefined], ['ai', '이상 없습니다.', 2, undefined]]); assert.equal(st.turn, 2);
});

test('lycao에서 바꾼 이름은 그 채팅이 닫힌 뒤에도 가져올 목록에 나오고, 새 이름과 원래 제목 둘 다로 찾는다', async () => {
  const { setTitle, linkTitle, loadTitles } = await import('../lib/titles.mjs'), cwd = dir('renamed'), f = claude(cwd, 'nnnn-1', [u('원래 첫 말', 1), a('네', 2)]), g = claude(cwd, 'nnnn-2', [u('다른 대화', 1), a('네', 2)]);
  const title = q => pastChats({ q }).items.map(x => [x.key, x.title]);
  setTitle('orca-gone-1', '화면 고치기', null, f); assert.deepEqual([title('화면 고치기'), title('원래 첫 말')], [[['claude:nnnn-1', '화면 고치기']], [['claude:nnnn-1', '화면 고치기']]]);
  setTitle('orca-gone-2', '전에 바꾼 것'); assert.deepEqual(title('전에 바꾼 것'), []); linkTitle('orca-gone-2', g); assert.deepEqual(title('전에 바꾼 것'), [['claude:nnnn-2', '전에 바꾼 것']]);
  linkTitle('orca-gone-2', f); assert.equal(loadTitles()['orca-gone-2'].talk, 'nnnn-2'); linkTitle('없는 것', f); assert.equal('없는 것' in loadTitles(), false); // 이미 이은 것은 바꾸지 않는다
  setTitle('orca-gone-1', ''); setTitle('orca-gone-2', ''); assert.deepEqual(title('다른 대화'), [['claude:nnnn-2', '다른 대화']]);
});

test('지난 Codex 대화: 첫 줄이 길어도 세션을 찾아 가른다', async () => {
  const cwd = dir('api'); codex(cwd, 'cccc-1', 'orca_desktop', 100_000);
  const r = await adopt({ key: 'codex:rollout-2026-12-20T03-00-00-cccc-1' }), { st } = room(r.id);
  assert.deepEqual([r.remembers, st.cwd, st.members[0].sessionId, st.members[0].fork], [true, cwd, 'cccc-1', true]);
});

test('가를 수 없는 AI의 Orca 채팅은 옮겨 적은 대화만 갖고 새 세션으로 시작하고, 원래 채팅은 보관하지 않고 이전함으로 적는다. 색 태그는 새 채널로 간다', async () => {
  const cwd = dir('game'), agent = state => ({ orcaSessionId: 'o-1', kind: 'chat', agent: 'antigravity', state, worktreeId: `r::${cwd}`, repo: 'game', hostId: 'local', title: '규칙 정리', lastAssistantMessage: '네', updatedAt: 1 });
  orca([agent('working')], []); await assert.rejects(adopt({ id: 'o-1' }), koRe('err.adoptBusy')); assert.equal(loadTags().tags['o-1'], undefined);
  setTag('o-1', 'blue'); const since = Date.now();
  orca([agent('done')], [{ kind: 'message', role: 'user', text: '규칙 알려줘' }, { kind: 'message', role: 'assistant', text: '네' }]);
  const r = await adopt({ id: 'o-1' }), { st, log } = room(r.id);
  assert.deepEqual([r.remembers, st.title, st.members[0].cli, st.members[0].sessionId, st.members[0].fork], [false, '규칙 정리', 'agy', null, undefined]);
  assert.deepEqual(log.slice(0, 2).map(e => e.text), ['규칙 알려줘', '네']);
  // [L1·EP] [Inv] 요구사항 2: 회색 대신 moved에 적는다
  const t = loadTags(); assert.deepEqual([t.tags['o-1'], t.tags[r.id], t.moved['o-1'].to], [undefined, 'blue', r.id]); assert.ok(t.moved['o-1'].at >= since && t.moved['o-1'].at <= Date.now());
});

test('가져올 수 없는 것: 다른 기기, 없는 대화, 경로를 넣은 key, 없어진 폴더. 방이 생기지 않는다', async () => {
  claude(join(tmp, 'code', '지운폴더'), 'dddd-1', [u('안녕', 1), a('네', 2)]);
  const n = pastChats().total;
  for (const x of [{ id: 'p:win:pty:1' }, { id: 'r:win:1' }, { id: '없음' }, { key: 'claude:없음' }, { key: 'claude:../../x' }, { key: '' }, {}, { key: 'claude:dddd-1' }]) await assert.rejects(adopt(x));
  assert.equal(pastChats().total, n); assert.equal(existsSync(join(ROOT, 'x')), false);
});

test('목록: 프로그램이 부른 것과 lycao 채널의 것은 빼고, 찾고, 20개씩 나눈다', () => {
  const cwd = dir('list'); claude(cwd, 'prog-1', [u('자동', 1)], 'sdk-cli'); codex(cwd, 'exec-1', 'codex_exec'); claude(cwd, 'own-1', [u('채널', 1)]); markOwn('own-1');
  for (let i = 0; i < PAGE + 1; i++) claude(cwd, `many-${i}`, [u(`찾을것 ${i}`, 1)]);
  const all = pastChats({ q: 'LIST' }); assert.deepEqual([all.total, all.pages, all.items.length], [PAGE + 1, 2, PAGE]);
  assert.deepEqual([pastChats({ q: '찾을것 7' }).items.map(x => x.key), pastChats({ q: 'list', page: 99 }).items.length], [['claude:many-7'], 1]);
});

test('새 대화로 넘기기: 채널은 최근 말만 옮겨 새 세션으로 시작하고, 태그를 옮기고, 원래 채널은 그대로 보관한다', async () => {
  const cwd = dir('shop'), old = join(ROOT, 'old-room'), st = createRoom(old, { title: '긴 대화', mode: 'solo', with: 'claude:opus', cwd }), log = [];
  Object.assign(st.members[0], { sessionId: 's-old', perm: 'acceptEdits' }); st.turn = 405; saveState(old, st); setTag('old-room', 'red');
  for (let i = 1; i <= 205; i++) { appendHistory(old, log, { ts: i, kind: 'user', text: `물음 ${i}` }); appendHistory(old, log, { ts: i, kind: 'ai', id: 'claude', label: 'Claude', turn: i, text: `답 ${i}`, usage: { input: 9 } }); }
  const was = readFileSync(join(old, 'history.jsonl'), 'utf8'), r = await adopt({ room: 'old-room' }), n = room(r.id), me = n.st.members[0];
  assert.deepEqual([r.remembers, n.st.title, n.st.cwd, me.model, me.perm, me.sessionId, n.st.turn], [false, '긴 대화', cwd, 'opus', 'acceptEdits', null, 205]);
  assert.deepEqual(n.st.from, { chat: 'old-room', fresh: true, file: join(old, 'history.jsonl'), start: 10 });
  const e = await earlier(r.id); assert.deepEqual([e.items.length, e.items[0].text, e.items.at(-1).text, e.start, e.items.some(x => x.usage)], [10, '물음 1', '답 5', 0, false]);
  assert.deepEqual([n.log.length, n.log[0].text, n.log.some(e => e.usage), n.log.at(-1).event], [401, '물음 6', false, 'adopted']);
  assert.deepEqual([loadTags().tags['old-room'], loadTags().tags[r.id]], ['gray', 'red']); assert.equal(loadTags().moved?.['old-room'], undefined); assert.equal(readFileSync(join(old, 'history.jsonl'), 'utf8'), was); assert.equal(loadState(old).members[0].sessionId, 's-old');
});
test('넘길 수 없는 것: 토론, 없는 채널, 폴더 밖, 답을 기다리는 말이 있을 때, 머지하지 않은 작업', async () => {
  const cwd = dir('shop'), mk = (id, o) => { const d = join(ROOT, id), st = createRoom(d, { title: id, mode: 'solo', with: 'claude', cwd, ...o }); return [d, st]; };
  mk('r-debate', { mode: 'debate', with: 'claude,codex' }); for (const id of ['r-debate', 'none', '../code', '..', '']) await assert.rejects(adopt({ room: id }), koRe('err.adoptGone'), id);
  const [q] = mk('r-queue'); postToInbox(q, '기다리는 말'); await assert.rejects(adopt({ room: 'r-queue' }), koRe('err.adoptBusy'));
  
  assert.equal(loadTags().tags['r-queue'], undefined);
});
test('열린 세션도 새 대화로 넘기면 원래 세션을 가르지 않는다', async () => {
  const cwd = dir('game'); orca([{ orcaSessionId: 'o-2', kind: 'chat', agent: 'claude', state: 'done', worktreeId: `r::${cwd}`, repo: 'game', hostId: 'local', title: '밸런스', lastAssistantMessage: '네', updatedAt: 1, providerSessionId: null }], [{ kind: 'message', role: 'user', text: '밸런스 봐줘' }, { kind: 'message', role: 'assistant', text: '네' }]);
  const { st } = room((await adopt({ id: 'o-2', fresh: true })).id); assert.deepEqual([st.members[0].sessionId, st.from.fresh], [null, true]);
});

test('옮겨 적은 400개보다 앞의 대화는 원래 기록에서 100개씩 이어 읽는다. 자리를 안 적어 둔 예전 채널도 찾아 읽고, 겹치거나 빠지지 않는다', async () => {
  const cwd = dir('long'), list = []; for (let i = 0; i < 330; i++) list.push(u(`물음 ${i}`, i * 2), a(`답 ${i}`, i * 2 + 1)); const f = claude(cwd, 'long-1', list);
  const { id } = await adopt({ key: 'claude:long-1' }), { st, log } = room(id), d = join(ROOT, id); assert.equal(log[0].text, '물음 130'); assert.ok(st.from.start > 0);
  const all = async () => { const got = []; let r = await earlier(id), n = 1; for (got.unshift(...r.items); r.start > 0; n++) { r = await earlier(id, r.start); got.unshift(...r.items); } return [got.map(e => e.text), n]; };
  const want = Array.from({ length: 130 }, (_, i) => [`물음 ${i}`, `답 ${i}`]).flat(); assert.deepEqual(await all(), [want, 3]);
  saveState(d, { ...loadState(d), from: { chat: 'claude:long-1' } }); assert.deepEqual(await all(), [want, 3]);
  rmSync(f); assert.equal(await earlier(id), null); assert.equal(await earlier('r-queue'), null);
});

test('git 저장소에서 하던 대화: lycao 워크트리로 옮기고, 머지해도 채널이 이어지고, 새 대화로 넘기면 워크트리도 따라간다', async () => {
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
  const cwd = dir('gitshop'), git = (...x) => execFileSync('git', ['-C', cwd, ...x], { encoding: 'utf8' }).trim(); git('init', '-q', '-b', 'main'); writeFileSync(join(cwd, 'a.txt'), '1\n'); git('add', '-A'); git('commit', '-qm', 'i'); writeFileSync(join(cwd, 'b.txt'), '하던 것\n');
  claude(cwd, 'tree-1', [u('고쳐', 1), a('고쳤습니다', 2)]);
  const { id } = await adopt({ key: 'claude:tree-1' }), { st, log } = room(id), wt = st.worktree, { roomCommand } = await import('../lib/engine.mjs'), { roomInfo } = await import('../lib/dashboard.mjs');
  assert.deepEqual([st.cwd, wt.path, wt.from, wt.repo, st.members[0].sessionId, st.members[0].fork], [join(ROOT, 'worktrees', basename(cwd), wt.branch), st.cwd, cwd, cwd, 'tree-1', true]);
  assert.equal(readFileSync(join(st.cwd, 'b.txt'), 'utf8'), '하던 것\n'); assert.match(log.at(-1).text, /\/worktrees\//); assert.match(log.at(-1).text, koRe('eng.carried', { n: 1 }));
  assert.deepEqual([roomInfo(id).projectName, roomInfo(id).status], ['gitshop', 'waiting']);
  assert.equal((await roomCommand(join(ROOT, id), { name: '머지', args: '', one: true })).done, true); assert.equal(git('show', '--name-only', '--format=', 'HEAD'), 'a.txt'); // 가져온 그대로인 파일은 사용자가 하던 것이라 빼지 말라고 해야 커밋한다
  const r = await roomCommand(join(ROOT, id), { name: '머지', args: '', one: true, skip: [] }); assert.deepEqual([r.done, r.closed], [true, undefined]); assert.equal(git('show', '--name-only', '--format=', 'HEAD'), 'b.txt');
  assert.deepEqual([roomInfo(id).closed, roomInfo(id).status, existsSync(st.cwd)], [false, 'waiting', true]);
  writeFileSync(join(st.cwd, 'c.txt'), 'x'); const n = (await adopt({ room: id })).id, now = room(n).st;
  assert.deepEqual([now.cwd, now.worktree.path, roomInfo(n).files, roomInfo(id).closed], [st.cwd, st.cwd, 1, true]);
});

test('이전함으로 표시된 열린 채팅은 전처럼 코치와 브리핑의 답할 대화에 들어가지 않는다', async () => {
  // [L3·Neg] 요구사항 2
  const { coachNow, openCoach } = await import('../lib/coach.mjs'), { liveSessions } = await import('../lib/live.mjs'), { dashboard } = await import('../lib/dashboard.mjs'), { situation } = await import('../lib/hq.mjs'), { briefPlan } = await import('../lib/briefing.mjs');
  const cwd = dir('moved-proj'), coach = join(ROOT, openCoach('moved-proj', cwd));
  orca([{ orcaSessionId: 'o-3', kind: 'chat', agent: 'antigravity', state: 'done', worktreeId: `r::${cwd}`, repo: 'moved-proj', hostId: 'local', title: '옮길 채팅', lastAssistantMessage: '네', updatedAt: Date.now() }], [{ kind: 'message', role: 'user', text: '해 줘' }, { kind: 'message', role: 'assistant', text: '네' }]);
  const seen = async () => { const sessions = dashboard([], await liveSessions()).sessions; return [(await coachNow(coach)).includes('ID: o-3'), situation({ rooms: [], sessions, order: ['moved-proj'] }).flatMap(p => p.talks).some(x => x.id === 'o-3'), (await briefPlan({ rooms: [], sessions })).items.some(x => x.id === 'o-3')]; };
  assert.deepEqual(await seen(), [true, true, true], '옮기기 전');
  const { id } = await adopt({ id: 'o-3' });
  assert.equal(loadTags().moved?.['o-3']?.to, id); assert.deepEqual(await seen(), [false, false, false], '옮긴 뒤');
});

// ---------- 전에 옮긴 것 (markMoved) ----------
const TAGS = join(ROOT, 'tags.json'), tagsNow = () => JSON.parse(readFileSync(TAGS, 'utf8'));
const movedRoom = (id, from, created) => { const d = join(ROOT, id), st = createRoom(d, { title: id, mode: 'solo', with: 'claude', cwd: dir('shop') }); saveState(d, { ...st, created, ...(from && { from }) }); };

test('전에 옮긴 것: 방의 from.chat과 만든 때로 moved를 채우고 그 채팅의 회색만 뗀다. 지난 대화 파일과 채널에서 넘긴 것은 두고, 다시 켜도 나중에 단 회색은 남는다', async () => {
  // [DT] [Seq] 요구사항 2
  movedRoom('mm-a', { chat: 'mm-gray' }, 1000); movedRoom('mm-b', { chat: 'mm-blue', file: join(CL, 'projects', 'p', 'mm.jsonl'), start: 0 }, 2000);
  movedRoom('mm-c', { chat: 'claude:mm-past' }, 3000); movedRoom('mm-d', { chat: 'codex:mm-past' }, 4000);
  movedRoom('mm-e', { chat: 'mm-renewed', fresh: true, file: join(ROOT, 'mm-a', 'history.jsonl') }, 5000); movedRoom('mm-f', { chat: 'mm-a' }, 6000); movedRoom('mm-g', null, 7000);
  const kept = { 'claude:mm-past': 'gray', 'codex:mm-past': 'gray', 'mm-renewed': 'gray', 'mm-a': 'gray', 'mm-other': 'gray' };
  writeFileSync(TAGS, JSON.stringify({ tags: { ...kept, 'mm-gray': 'gray', 'mm-blue': 'blue' }, names: { red: '급한 것' } }));
  await markMoved();
  const t = tagsNow(); assert.deepEqual(Object.fromEntries(Object.entries(t.moved).filter(([k]) => /mm-/.test(k))), { 'mm-gray': { to: 'mm-a', at: 1000 }, 'mm-blue': { to: 'mm-b', at: 2000 } });
  assert.deepEqual(t.tags, { ...kept, 'mm-blue': 'blue' }); assert.deepEqual(t.names, { red: '급한 것' });
  setTag('mm-gray', 'gray'); await markMoved(); assert.equal(loadTags().tags['mm-gray'], 'gray');
});

test('전에 옮긴 것: moved가 이미 있으면 그대로 두고, tags.json이 없으면 만들고, 깨져 있으면 덮어쓰지 않는다', async () => {
  // [ST] [L2·EP] 요구사항 2
  movedRoom('mm-h', { chat: 'mm-late' }, 8000);
  const had = JSON.stringify({ tags: { 'mm-late': 'gray' }, moved: { x: { to: 'mm-a', at: 1 } } });
  writeFileSync(TAGS, had); await markMoved(); assert.equal(readFileSync(TAGS, 'utf8'), had);
  rmSync(TAGS); await markMoved(); assert.deepEqual(tagsNow().moved['mm-late'], { to: 'mm-h', at: 8000 });
  const broken = '{"tags": {"mm-late": "gr'; writeFileSync(TAGS, broken); await markMoved(); assert.equal(readFileSync(TAGS, 'utf8'), broken);
});

test('코치의 워크트리 목록: 숨기거나 보관하거나 이전한 채팅의 워크트리는 그 채팅이 열려 있는 동안 빼고, 닫히면 다시 낸다', async () => {
  // [Reg] [Pair] [ST] 요구사항 1·2: 목록에서 안 보일 뿐 열린 채팅이다
  const { coachLook, openCoach } = await import('../lib/coach.mjs'), { hideSession } = await import('../lib/live.mjs'), { setMoved } = await import('../lib/tags.mjs');
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
  const cwd = dir('tree-shop'), git = (...x) => execFileSync('git', ['-C', cwd, ...x], { encoding: 'utf8' }); git('init', '-q', '-b', 'main'); writeFileSync(join(cwd, 'a.txt'), '1\n'); git('add', '-A'); git('commit', '-qm', 'i');
  const names = ['wt-arch', 'wt-free', 'wt-hid', 'wt-moved'], at = n => join(tmp, 'wts', n); for (const n of names) git('worktree', 'add', '-q', '-b', n, at(n));
  const chats = names.filter(n => n !== 'wt-free').map(n => ({ orcaSessionId: `o-${n}`, kind: 'chat', agent: 'claude', state: 'done', worktreeId: `r::${at(n)}`, repo: 'tree-shop', hostId: 'local', title: n, lastAssistantMessage: '네', updatedAt: Date.now() }));
  const coach = join(ROOT, openCoach('tree-shop', cwd)), listed = async () => ((await coachLook(coach, [{ what: 'trees' }])).match(/wt-[a-z]+(?= · )/g) ?? []).sort();
  createRoom(join(ROOT, 'tree-new'), { title: '옮긴 곳', mode: 'solo', with: 'claude', cwd });
  hideSession('o-wt-hid'); setTag('o-wt-arch', 'gray'); setMoved('o-wt-moved', 'tree-new');
  orca(chats); assert.deepEqual(await listed(), ['wt-free']);
  orca(); assert.deepEqual(await listed(), names);
});
