// 브리핑: 안 본 답 모으기, 정리 결과 잇기, 답장 보내기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const MERGED = new RegExp(koRe('eng.merged').source.replace('✅ ', '')); // 답장에서는 앞 표시를 뺀다
const tmp = mkdtempSync(join(tmpdir(), 'dugout-brief-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
process.env.PATH = '/usr/bin:/bin'; // 커밋 제목을 지으려고 진짜 AI를 부르지 않게 한다
process.env.DUGOUT_ORCA = process.env.DUGOUT_TMUX = '/nonexistent';
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const { ROOT, createRoom, appendHistory, loadHistory, loadState, saveState, markSeen, seenAt, hasInbox } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { roomInfo } = await import('../lib/dashboard.mjs');
const { briefing, reply, parseReplies, parseTime, isDue, savedLines } = await import('../lib/briefing.mjs');
const { setTag } = await import('../lib/tags.mjs');
const { removeProject } = await import('../lib/projects.mjs');
// 머지 커밋에 쓸 이름 (실제 git 설정에 기대지 않는다)
for (const k of ['AUTHOR', 'COMMITTER']) { process.env[`GIT_${k}_NAME`] = 't'; process.env[`GIT_${k}_EMAIL`] = 't@t'; }
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const never = () => assert.fail('AI를 부르면 안 된다');
function room(id, cwd, text) {
  mkdirSync(cwd, { recursive: true });
  const dir = join(ROOT, id);
  createRoom(dir, { cwd, title: `${id} 제목`, mode: 'solo', with: 'claude' });
  appendHistory(dir, [], { kind: 'user', text: '해 줘' });
  appendHistory(dir, loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text });
  return dir;
}

test('안 본 답이 없으면 AI를 부르지 않는다', async () => {
  assert.deepEqual(await briefing({ ai: never, sessions: [] }), { items: [], todos: [], more: 0 });
});

test('입력 대기인 방과 세션만 모아(보관한 것은 빼고), 물어보는 것부터 돌려준다', async () => {
  const app = join(tmp, 'app'), api = join(tmp, 'api');
  room('r1', app, '다 고쳤어.\n' + '가'.repeat(5000) + '\n끝에서 묻기');
  room('r2', api, '본 답'); setTag('r2', 'gray');
  writeFileSync(join(app, 'TODO.md'), '- 문서 쓰기');
  const s = (id, unseen, canReply = true) => ({ id, unseen, canReply, title: id, status: 'idle', since: 1, projectName: 'api', reply: { text: `${id} 답`, ts: 1 } });
  let asked = '';
  const ai = async p => { asked = p; return '```json\n' + JSON.stringify({ items: [{ n: 1, line: '고침', ask: false, draft: '머지해' }, { n: 2, line: 'DB를 물어봄', ask: true, draft: 'SQLite로 해' }], todos: [{ n: 1, line: '문서 쓰기' }] }) + '\n```'; };
  const sessions = [s('cc:a', true, false), { ...s('cc:b', false), status: 'working' }, { ...s('cc:c', true), reply: { text: 'c 답', ts: 0 } }];
  const b = await briefing({ ai, sessions, todo: true });
  assert.deepEqual(b.items.map(x => [x.id, x.line, x.ask, x.draft]), [['cc:a', 'DB를 물어봄', true, ''], ['r1', '고침', false, '머지해'], ['cc:c', 'c 답', false, '']]);
  assert.match(asked, /끝에서 묻기/); assert.match(asked, /가운데 생략/); assert.doesNotMatch(asked, /본 답|cc:b/);
  assert.match(b.items[1].text, /^다 고쳤어/);
  assert.deepEqual(b.todos, [{ projectName: 'app', line: '문서 쓰기' }]);
  assert.equal(roomInfo('r1').status, 'waiting', '정리만으로는 본 것이 되지 않는다');
});

test('AI의 답이 JSON이 아니면 정리하지 못했다고 알린다', async () => {
  // [L2·EP·invalid]
  const sessions = [{ id: 'cc:pf', unseen: true, canReply: true, title: 'pf', status: 'idle', since: 1, projectName: 'api', reply: { text: 'pf 답', ts: 1 } }];
  await assert.rejects(briefing({ ai: async () => '모르겠어', sessions }), koRe('err.briefParse'));
});

test('넘치는 답은 수로 알린다', async () => {
  const sessions = Array.from({ length: 23 }, (_, i) => ({ id: `cc:${i}`, unseen: true, title: 't', since: i + 1, reply: { text: 'x', ts: i + 1 } }));
  const b = await briefing({ ai: async () => '{}', rooms: [], sessions });
  assert.deepEqual([b.items.length, b.more, b.items[0].id], [20, 3, 'cc:22']);
});

// 근거: CHANGELOG "브리핑을 누르면 무엇이 들어가는지 먼저 보여 준다"
test('받기 전에 보여 줄 것: AI 없이 모두 보이고, 답을 기다리는 것만 20개까지 골라 둔다. 정리해 둔 것은 보낼 글이 없다고 알린다', async () => {
  const { briefPlan } = await import('../lib/briefing.mjs'), s = (id, o) => ({ id, canReply: true, title: id, status: 'idle', since: 1, projectName: 'api', reply: { text: `${id} 답`, ts: 1 }, ...o }); rmSync(join(ROOT, 'brief.json'), { force: true });
  const many = Array.from({ length: 22 }, (_, i) => s(`cc:n${i}`, { unseen: true, since: 100 + i, reply: { text: '답', ts: 100 + i } })), sessions = [...many, s('cc:work', { status: 'working' }), s('cc:none', { status: 'working', reply: null })];
  const plan = await briefPlan({ rooms: [], sessions }); assert.deepEqual([plan.items.filter(x => x.need).length, plan.items.filter(x => x.pick).length, plan.items[0].id], [22, 20, 'cc:n21']);
  assert.deepEqual(plan.items.filter(x => !x.need).map(x => [x.id, x.pick, x.saved, x.chars]), [['cc:work', false, false, 'cc:work 답'.length]]); assert.ok(!('text' in plan.items[0]));
  await briefing({ ai: async () => lines(1), save: true, rooms: [], sessions, ids: ['cc:work'] }); assert.equal((await briefPlan({ rooms: [], sessions })).items.find(x => x.id === 'cc:work').saved, true);
});
test('요약에 처음 골라 두는 것은 브리핑에 표시하는 것과 같고, 제외한 것은 목록에도 안 나온다', async () => {
  // [DT] 활동 중만 / 대기 중 포함 × 활동 중 · 대기 중 · 한참 멈춘 것 · 제외
  const { briefPlan } = await import('../lib/briefing.mjs'), { setTimes, setIgnored } = await import('../lib/tags.mjs'), now = Date.now(), H = 3600_000;
  const s = (id, ago, o) => ({ id, canReply: true, title: id, status: 'idle', projectName: 'api', reply: { text: '답', ts: now - ago * H }, readAt: now - ago * H, ...o });
  const sessions = [s('new', 1, { unseen: true, readAt: 0 }), s('rest', 5), s('stale', 40), s('off', 1, { unseen: true }), s('offp', 1, { unseen: true, projectName: 'web' })], plan = async () => (await briefPlan({ rooms: [], sessions })).items, picks = l => l.filter(x => x.pick).map(x => x.id);
  try {
    setIgnored({ id: 'off' }); setIgnored({ project: 'web' });
    const l = await plan(); assert.deepEqual(picks(l), ['new']); assert.deepEqual(l.map(x => x.id), ['new', 'rest', 'stale'], '고르지 않은 것도 목록에서 더할 수 있다');
    setTimes({ rest: 1 }); assert.deepEqual(picks(await plan()), ['new', 'rest']);
  } finally { rmSync(join(ROOT, 'tags.json'), { force: true }); }
});
test('고른 대화만 정리한다. 20개보다 많이 고르면 빼지 않고 나눠서 맡긴다', async () => {
  const sessions = Array.from({ length: 23 }, (_, i) => ({ id: `cc:p${i}`, unseen: i > 0, canReply: true, title: 't', status: 'idle', since: i + 1, reply: { text: `답${i}.`, ts: i + 1 } })), asked = [];
  const ai = async p => { asked.push(p); return JSON.stringify({ items: [...p.matchAll(/답(\d+)\./g)].map((m, i) => ({ n: i + 1, line: `줄${m[1]}` })) }); };
  const one = await briefing({ ai, rooms: [], sessions, ids: ['cc:p0', '없는 것'] }); assert.deepEqual(one.items.map(x => [x.id, x.line]), [['cc:p0', '줄0']]); assert.equal(asked.length, 1); assert.doesNotMatch(asked[0], /답1\./);
  const all = await briefing({ ai, rooms: [], sessions, ids: sessions.map(x => x.id) }); assert.deepEqual([all.items.length, all.more, asked.length], [23, 0, 3]); for (const x of all.items) assert.equal(x.line, `줄${x.id.slice(4)}`);
  assert.deepEqual(await briefing({ ai: never, rooms: [], sessions, ids: [] }), { items: [], todos: [], more: 0 });
});

test('답장은 그 방·세션으로, "머지해"는 바로 머지', async () => {
  const sent = [], opt = { send: (d, t) => sent.push([d, t]), sendSession: async (i, t) => sent.push([i, t]) };
  await reply({ kind: 'room', id: 'r1' }, ' 응 ', opt); await reply({ kind: 'session', id: 'tmux:%1' }, '고', opt);
  assert.deepEqual(sent, [[join(ROOT, 'r1'), '응'], ['tmux:%1', '고']]);
  assert.equal(roomInfo('r1').unseen, false, '답하면 본 것이다');
  for (const id of ['../r1', '없음', '..']) await assert.rejects(reply({ kind: 'room', id }, '응', opt), koRe('err.noRoom'));
  await assert.rejects(reply({ kind: 'room', id: 'r1' }, ' ', opt), koRe('err.nothingToSay'));

  const repo = join(tmp, 'repo'); mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  for (const k of ['AUTHOR', 'COMMITTER']) { process.env[`GIT_${k}_NAME`] = 't'; process.env[`GIT_${k}_EMAIL`] = 't@t'; }
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'init');
  const dir = room('w1', repo, '끝'), st = loadState(dir);
  st.worktree = makeWorktree(repo, 'w1'); st.cwd = st.worktree.path; saveState(dir, st);
  writeFileSync(join(st.cwd, 'b.txt'), 'x'); for (const a of [['add', '-A'], ['commit', '-qm', 'b']]) execFileSync('git', ['-C', st.cwd, ...a], { stdio: 'pipe' });
  assert.match(await reply({ kind: 'room', id: 'w1' }, '머지해줘', opt), MERGED);
  assert.ok(existsSync(join(repo, 'b.txt'))); assert.equal(sent.length, 2);
  // 부작용: 채팅과 작업 폴더는 남고(새 요구 R1), 방 기록에 머지가 남고, 본 것으로 친다
  assert.equal(loadState(dir).worktree.done, undefined); assert.ok(existsSync(st.cwd));
  const last = loadHistory(dir).at(-1);
  assert.deepEqual([last.kind, last.event], ['system', 'merge']); assert.match(last.text, MERGED);
  assert.equal(roomInfo('w1').unseen, false);
});

test('번호 답장과 시각 읽기', () => {
  assert.deepEqual(parseReplies('1/ 응 커밋해 3/테스트 1/2만\n4. 그래', 5), [{ n: 1, text: '응 커밋해' }, { n: 3, text: '테스트 1/2만' }, { n: 4, text: '그래' }]);
  assert.deepEqual(parseReplies('응 그렇게 해', 1), [{ n: 1, text: '응 그렇게 해' }]);
  for (const t of ['응 그렇게 해', '9/ 응', '일단 1/ 응', '']) assert.deepEqual(parseReplies(t, 3), []);
  assert.deepEqual(['9', '9시', '09:30', '9시 반', '21시 5분', '25시', '아침', '9:70'].map(parseTime), ['09:00', '09:00', '09:30', '09:30', '21:05', null, null, null]);
  const at = h => new Date(2026, 0, 2, h);
  assert.deepEqual([isDue({ time: '09:00' }, at(8)), isDue({ time: '09:00', last: '2026-01-01' }, at(11)), isDue({ time: '09:00', last: '2026-01-02' }, at(11)), isDue({}, at(11)), isDue(null, at(11))], [false, true, false, false, false]);
});

// ---------- 모으기: 넣는 것과 빼는 것 ----------
const sess = (id, o = {}) => ({ id, unseen: true, canReply: true, title: id, status: 'idle', since: 1, projectName: 'api', reply: { text: `${id} 답`, ts: 1 }, ...o });
const lines = n => JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({ n: i + 1, line: `정리 ${i + 1}`, ask: false, draft: '응 그렇게 해' })) });
const nothing = { items: [], todos: [], more: 0 };

test('한 번에 최근 20개까지 정리한다', async t => {
  // [L2·BV] README "한 번에 최근 20개까지 정리한다"
  for (const [count, items, more] of [[19, 19, 0], [20, 20, 0], [21, 20, 1]]) {
    await t.test(`입력 대기 ${count}개 → ${items}개 정리, ${more}개 넘침`, async () => {
      const sessions = Array.from({ length: count }, (_, i) => sess(`cc:bv${count}-${i}`, { since: i + 1, reply: { text: 'x', ts: i + 1 } }));
      const b = await briefing({ ai: async () => '{}', rooms: [], sessions });
      assert.deepEqual([b.items.length, b.more], [items, more]);
      assert.equal(b.items[0].id, `cc:bv${count}-${count - 1}`, '최근 것부터');
    });
  }
});

test('안 읽은 토론 결론은 정리에 넣고, 읽은 토론은 넣지 않는다', async () => {
  // [L1·EP][L3·Neg] README "입력 대기인 대화(보관한 것은 빼고)와 안 읽은 토론 결론을 읽고"
  const cwd = join(tmp, 'cache-app'); mkdirSync(cwd, { recursive: true });
  const dir = join(ROOT, 'deb1');
  createRoom(dir, { cwd, title: '세션 저장소 토론', mode: 'debate', with: 'claude,codex' });
  await new Promise(r => setTimeout(r, 5));
  appendHistory(dir, [], { kind: 'user', text: 'redis vs memcached' });
  appendHistory(dir, loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text: 'redis가 낫다' });
  appendHistory(dir, loadHistory(dir), { kind: 'end', status: 'consensus', text: '합의했습니다', proposal: { id: 1, name: '제안', text: '세션 저장소는 redis로 한다' } });
  const info = roomInfo('deb1');
  assert.deepEqual([info.mode, info.unseen, info.status === 'waiting'], ['debate', true, false], '토론은 입력 대기가 아니지만 안 읽은 결론이 있다');
  let asked = '';
  const b = await briefing({ ai: async p => { asked = p; return lines(1); }, rooms: [info], sessions: [] });
  assert.deepEqual(b.items.map(x => [x.kind, x.id, x.line]), [['room', 'deb1', '정리 1']]);
  assert.match(asked, /합의했습니다\n세션 저장소는 redis로 한다/, '결론 문안까지 읽힌다');
  markSeen(dir);
  assert.deepEqual(await briefing({ ai: never, rooms: [roomInfo('deb1')], sessions: [] }), nothing);
});

test('삭제한 프로젝트의 대화는 정리에 넣지 않고, 되살리면 다시 넣는다', async () => {
  // [L3·Neg] README "프로젝트 삭제 … 브리핑(Discord 포함)에 나오지 않는다"
  const sessions = [sess('cc:gone', { projectName: 'gone-proj' })];
  removeProject('gone-proj');
  try { assert.deepEqual(await briefing({ ai: never, rooms: [], sessions }), nothing); }
  finally { removeProject('gone-proj', false); }
  assert.deepEqual((await briefing({ ai: async () => lines(1), rooms: [], sessions })).items.map(x => x.id), ['cc:gone']);
});

test('보관한 세션과 일하는 중인 세션은 정리에 넣지 않는다', async t => {
  // [L3·Neg] README "입력 대기인 대화(보관한 것은 빼고)"
  for (const [name, o] of [['자동 보관', { archived: 'auto' }], ['직접 보관', { archived: true }], ['일하는 중', { status: 'working' }], ['답이 없는 쉬는 세션', { reply: null, wait: false }]]) {
    await t.test(name, async () => assert.deepEqual(await briefing({ ai: never, rooms: [], sessions: [sess('cc:skip', o)] }), nothing));
  }
});

test('할 일 정리(todo)를 켜지 않으면 프로젝트의 TODO.md를 읽지 않는다', async () => {
  // [L3·Neg] 꺼져 있으면 보낼 내용을 읽지도 않는다 (TODO.md는 Discord 아침 브리핑에서만 쓴다)
  const proj = join(tmp, 'todo-proj'); mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'TODO.md'), '- 릴리스 노트 쓰기');
  const sessions = [sess('cc:todo', { project: proj, projectName: 'todo-proj' })];
  let asked = '';
  const ai = async p => { asked = p; return JSON.stringify({ items: [{ n: 1, line: '정리', ask: false, draft: '' }], todos: [{ n: 1, line: '릴리스 노트 쓰기' }] }); };
  const off = await briefing({ ai, rooms: [], sessions });
  assert.doesNotMatch(asked, /<할일 번호=|릴리스 노트/);
  assert.deepEqual(off.todos, [], 'AI가 지어 보내도 싣지 않는다');
  const on = await briefing({ ai, rooms: [], sessions, todo: true });
  assert.match(asked, /<할일 번호="1" 프로젝트="todo-proj">\n- 릴리스 노트 쓰기/);
  assert.deepEqual(on.todos, [{ projectName: 'todo-proj', line: '릴리스 노트 쓰기' }]);
});

test('정리만 해서는 초안이 어디에도 보내지지 않는다', async () => {
  // [Inv] AGENTS "초안은 사용자가 확인한 뒤에만 보낸다"
  const dir = room('inv1', join(tmp, 'inv-app'), '다 고쳤어. 커밋할까?'), before = loadHistory(dir).length, seen = seenAt(dir);
  const b = await briefing({ ai: async () => JSON.stringify({ items: [{ n: 1, line: '커밋할지 물음', ask: true, draft: '응 커밋해' }] }), rooms: [roomInfo('inv1')], sessions: [] });
  assert.deepEqual(b.items.map(x => [x.id, x.ask, x.draft]), [['inv1', true, '응 커밋해']]);
  assert.equal(hasInbox(dir), false, '방 대기열에 들어간 글이 없다');
  assert.equal(loadHistory(dir).length, before);
  assert.equal(seenAt(dir), seen, '본 것으로 치지도 않는다');
  assert.equal(roomInfo('inv1').status, 'waiting');
});

test('저장(save)을 켜지 않으면 brief.json을 쓰지 않는다', async () => {
  // [L3·Neg]
  const f = join(ROOT, 'brief.json'); rmSync(f, { force: true });
  await briefing({ ai: async () => lines(1), rooms: [], sessions: [sess('cc:nosave')] });
  assert.equal(existsSync(f), false);
  await briefing({ ai: async () => lines(1), rooms: [], sessions: [sess('cc:nosave')], save: true });
  assert.deepEqual(Object.keys(savedLines()), ['cc:nosave']);
  rmSync(f, { force: true });
});

test('머지 대기 파일 수는 머지 대기인 답에만 붙여 AI에게 넘긴다', async () => {
  // [Assumption] 프롬프트 표시. AGENTS "근거 없이 머지를 권하는 초안이 나오지 않는지"의 재료다
  room('mg1', join(tmp, 'mg-app'), '랭킹 정렬을 고쳤어.'); room('mg2', join(tmp, 'mg-app'), '문서를 고쳤어.');
  let asked = '';
  await briefing({ ai: async p => { asked = p; return lines(2); }, sessions: [], rooms: [{ ...roomInfo('mg1'), status: 'merge', files: 2 }, { ...roomInfo('mg2'), status: 'waiting', files: 0 }] });
  assert.match(asked, /제목="mg1 제목" 머지대기파일="2">/);
  assert.match(asked, /제목="mg2 제목">/);
});

test('같은 답이라도 머지 대기로 바뀌면 다시 정리한다', async () => {
  // [ST][Assumption] 저장된 정리는 상태와 답이 같을 때만 쓴다
  rmSync(join(ROOT, 'brief.json'), { force: true });
  room('sv1', join(tmp, 'sv-app'), '랭킹 정렬을 고쳤어.');
  const info = roomInfo('sv1'); let calls = 0;
  const run = o => briefing({ ai: async () => { calls++; return lines(1); }, save: true, sessions: [], rooms: [{ ...info, ...o }] });
  await run({ status: 'waiting', files: 0 }); await run({ status: 'waiting', files: 0 }); assert.equal(calls, 1);
  await run({ status: 'merge', files: 2 }); assert.equal(calls, 2);
  await run({ status: 'merge', files: 2 }); assert.equal(calls, 2);
  rmSync(join(ROOT, 'brief.json'), { force: true });
});

// ---------- 답장: 머지할지 글로 보낼지 ----------
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
// 워크트리에서 a.txt를 고쳐 둔 작업 방 → { dir, repo, wt }
function taskRoom(id) {
  const repo = join(tmp, `repo-${id}`); mkdirSync(repo);
  writeFileSync(join(repo, 'a.txt'), '처음\n'); git(repo, 'init', '-q'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'init');
  const dir = room(id, repo, '고쳤어. 머지할까?'), st = loadState(dir);
  st.worktree = makeWorktree(repo, id); st.cwd = st.worktree.path; saveState(dir, st);
  writeFileSync(join(st.cwd, 'a.txt'), '작업에서 고침\n');
  return { dir, repo, wt: st.worktree };
}
const outbox = () => { const sent = []; return { sent, opt: { send: (d, t) => sent.push([d, t]), sendSession: async (i, t) => sent.push([i, t]) } }; };

test('머지하지 말라는 말, 묻는 말, 다른 일이 섞인 말은 머지하지 않고 그 AI에게 글로 보낸다', async t => {
  // [L3·Neg] README '작업 방에 "머지해"라고만 보내면 lycao가 직접 머지한다'
  const { dir, repo } = taskRoom('neg1');
  for (const text of ['머지하지 마', '머지할까?', '머지해도 돼?', '머지하고 푸시해', '테스트 돌리고 머지해', '머지해\n그리고 브랜치도 지워']) {
    await t.test(JSON.stringify(text), async () => {
      const { sent, opt } = outbox();
      assert.equal(await reply({ kind: 'room', id: 'neg1' }, text, opt), ko('srv.sent'));
      assert.deepEqual(sent, [[dir, text]]);
      assert.ok(!loadState(dir).worktree.done, '작업이 닫히지 않는다');
      assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), '처음\n', '원래 폴더는 그대로다');
      assert.ok(!loadHistory(dir).some(e => e.event === 'merge'));
    });
  }
});

test('열린 세션에 "머지해"라고 답하면 lycao가 머지하지 않고 그 세션에 글로 보낸다', async () => {
  // [DT] 세션 × 머지 말
  const { sent, opt } = outbox();
  assert.equal(await reply({ kind: 'session', id: 'tmux:%9' }, '머지해', opt), ko('srv.sent'));
  assert.deepEqual(sent, [['tmux:%9', '머지해']]);
});

test('워크트리가 없는 방에 "머지해"라고 답하면 그 AI에게 글로 보낸다', async () => {
  // [DT] 머지할 작업 없음 × 머지 말
  const dir = room('nowt', join(tmp, 'nowt-app'), '끝'), { sent, opt } = outbox();
  assert.equal(await reply({ kind: 'room', id: 'nowt' }, '머지해', opt), ko('srv.sent'));
  assert.deepEqual(sent, [[dir, '머지해']]);
  assert.ok(!loadHistory(dir).some(e => e.event === 'merge'));
});

test('이미 머지한 작업 방에 또 "머지해"라고 답하면 그 AI에게 글로 보낸다', async () => {
  // [DT][Seq] 머지 → 머지
  const { dir, repo } = taskRoom('twice'), { sent, opt } = outbox(); git(loadState(dir).cwd, 'commit', '-qam', 'work');
  assert.match(await reply({ kind: 'room', id: 'twice' }, '머지해', opt), MERGED);
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), '작업에서 고침\n');
  assert.deepEqual(sent, []);
  assert.equal(await reply({ kind: 'room', id: 'twice' }, '머지해', opt), ko('srv.sent'));
  assert.deepEqual(sent, [[dir, '머지해']]);
  assert.equal(loadHistory(dir).filter(e => e.event === 'merge').length, 1);
});

test('충돌이 나서 머지하지 못하면 그 채팅의 AI에게 해결을 맡기고, 머지했다는 기록은 남기지 않는다', async () => {
  // [L2·EP·invalid] 사용자가 정한 것: 충돌하면 그 채팅에 해결하라고 바로 올린다 (lib/conflict.mjs)
  const { dir, repo } = taskRoom('conflict'), { sent, opt } = outbox(); git(loadState(dir).cwd, 'commit', '-qam', 'work');
  writeFileSync(join(repo, 'a.txt'), '원래 폴더에서 고침\n'); git(repo, 'commit', '-qam', 'main change');
  assert.match(await reply({ kind: 'room', id: 'conflict' }, '머지해', opt), koRe('conflict.asked'));
  assert.equal(sent.length, 1); assert.match(JSON.stringify(sent), /a\.txt/);
  assert.ok(!loadState(dir).worktree.done);
  assert.ok(!loadHistory(dir).some(e => e.event === 'merge'));
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), '원래 폴더에서 고침\n');
});

test('방도 세션도 아닌 곳에는 답장하지 않는다', async t => {
  // [L2·EP·invalid]
  room('kind1', join(tmp, 'kind-app'), '끝');
  for (const kind of ['debate', 'new', undefined, null, '']) {
    await t.test(`kind: ${JSON.stringify(kind)}`, async () => {
      const { sent, opt } = outbox();
      await assert.rejects(reply({ kind, id: 'kind1' }, '응', opt), koRe('err.noRoom'));
      assert.deepEqual(sent, []);
    });
  }
});

// ---------- 번호 답장 ----------
test('브리핑 DM에 번호를 붙여 답하면 번호마다 나뉜다', async t => {
  const p = (text, count) => parseReplies(text, count).map(x => [x.n, x.text]);
  await t.test('README의 예: "1/ 응 그렇게 해 2/ 머지해"', () => {
    // [L1·EP] README "그 DM에 `1/ 응 그렇게 해 2/ 머지해`처럼 답장하면 번호마다 그 방이나 세션으로 간다"
    assert.deepEqual(p('1/ 응 그렇게 해 2/ 머지해', 2), [[1, '응 그렇게 해'], [2, '머지해']]);
  });
  await t.test('항목 수와 같은 번호까지만 번호다', () => {
    // [L2·BV] count, count+1
    assert.deepEqual(p('1/ 응 3/ 그래', 3), [[1, '응'], [3, '그래']]);
    assert.deepEqual(p('1/ 응 4/ 그래', 3), [[1, '응 4/ 그래']]);
    assert.deepEqual(p('0/ 응', 3), []);
  });
  await t.test('항목이 없으면 어디로도 가지 않는다', () => {
    // [L2·BV] count 0
    assert.deepEqual(p('응 그렇게 해', 0), []); assert.deepEqual(p('1/ 응', 0), []);
  });
  await t.test('번호만 있고 말이 없는 항목은 버린다', () => {
    // [L2·EP·invalid]
    assert.deepEqual(p('1/ 2/ 응', 2), [[2, '응']]); assert.deepEqual(p('1/', 2), []);
  });
  await t.test('거꾸로 나온 번호는 앞 번호의 글이다', () => {
    // [Seq] 2/ → 1/
    assert.deepEqual(p('2/ 응 1/ 그래', 3), [[2, '응 1/ 그래']]);
  });
  await t.test('항목이 하나면 소수("1.5배")로 시작하는 글도 통째로 그 항목에 간다', () => {
    // [L3·Neg] "1."은 뒤에 빈칸이 있어야 번호다
    assert.deepEqual(p('1.5배로 늘려', 1), [[1, '1.5배로 늘려']]);
  });
});
test('글 속의 분수("2/3")는 번호가 아니다', () => {
  // [L3·Neg] 구현 주석 "글 속의 1/2를 번호로 보지 않게", README의 번호 답장
  assert.deepEqual(parseReplies('1/ 진행은 2/3 정도까지만 해', 3), [{ n: 1, text: '진행은 2/3 정도까지만 해' }]);
});

// ---------- 매일 받을 시각 ----------
test('시각은 0시부터 23시 59분까지만 읽는다', async t => {
  // [L2·BV] README "`!브리핑 9시`"
  for (const [input, want] of [['0시', '00:00'], ['0', '00:00'], ['23', '23:00'], ['23:59', '23:59'], ['23시 59분', '23:59'], ['9시30분', '09:30'], [' 9시 ', '09:00'],
    ['24', null], ['24시', null], ['23:60', null], ['12시 60분', null], ['9:5', null], ['-1', null], ['9.5', null], ['', null], ['9시쯤', null]]) {
    await t.test(`${JSON.stringify(input)} → ${want}`, () => assert.equal(parseTime(input), want));
  }
});

test('정한 시각이 되면 보내고, 1분 전에는 보내지 않는다', () => {
  // [L2·BV] README "매일 그 시각에 보내고"
  const at = (h, m) => new Date(2026, 0, 2, h, m);
  assert.deepEqual([isDue({ time: '09:30' }, at(9, 29)), isDue({ time: '09:30' }, at(9, 30)), isDue({ time: '09:30' }, at(9, 31))], [false, true, true]);
  // [L3·Neg] 오늘 이미 보냈으면 그 시각이 지났어도 다시 보내지 않는다
  assert.equal(isDue({ time: '09:30', last: '2026-01-02' }, at(23, 59)), false);
  assert.equal(isDue({ time: '00:00', last: '2026-01-01' }, at(0, 0)), true, '자정으로 정해도 날이 바뀌면 보낸다');
});
