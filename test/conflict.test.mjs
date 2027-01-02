// 누른 머지가 충돌하면 그 채팅의 AI에게 맡기고, 해결되면 이어서 머지한다 (lib/conflict.mjs). AI는 부르지 않는다.   node --test
// 근거: 사용자가 정한 것: 충돌하면 채팅에 해결하라고 바로 올린다, 다시 누르지 않아도 머지된다, 어느 쪽을 살릴지 묻고 멈추면 답을 기다린다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-conflict-')), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { mergeOrAsk, settleMerges, pendingMerge, dropMerge } = await import('../lib/conflict.mjs');
const E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
let n = 0, clock = 0; const tickClock = () => (clock = Math.max(clock + 1, Date.now()));
// main과 채팅이 같은 줄을 서로 다르게 바꿔 둔 채 머지를 누른 상태
async function clash(opts = {}) {
  const src = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a\n'); git(src, 'add', '-A'); git(src, 'commit', '-qm', '처음');
  const { dir } = E.openRoom({ key: `k${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title: 't', task: true }), cwd = R.loadState(dir).cwd, said = [], send = (d, t) => said.push(t);
  const add = e => R.appendHistory(dir, R.loadHistory(dir), { ts: tickClock(), ...e }), main = t => { writeFileSync(join(src, 'a.txt'), t); git(src, 'commit', '-qam', 'main'); };
  writeFileSync(join(cwd, 'a.txt'), '채팅\n'); for (const f of opts.skip ?? []) writeFileSync(join(cwd, f), 'x\n'); main('메인\n');
  const r = await mergeOrAsk(dir, { title: 'feat: a', one: true, ...opts }, { send });
  return { src, dir, cwd, said, add, main, r, tick: () => settleMerges({ send }), now: () => readFileSync(join(src, 'a.txt'), 'utf8'),
    solve: t => { assert.match(spawnSync('git', ['-C', cwd, 'merge', 'main'], { encoding: 'utf8' }).stdout, /CONFLICT/); writeFileSync(join(cwd, 'a.txt'), t); git(cwd, 'add', 'a.txt'); git(cwd, 'commit', '-qm', '충돌 해결'); } };
}

test('충돌하면 채팅에 파일 이름과 함께 해결을 부탁하고, 해결하면 다시 누르지 않아도 머지한다', async () => {
  const c = await clash({ skip: ['memo.txt'] });
  assert.equal(c.r.asked, true); assert.equal(c.said.length, 1); assert.match(c.said[0], /^\[lycao\]/); for (const x of ['main', 'a.txt', 'memo.txt', '[[merge:']) assert.ok(c.said[0].includes(x), x);
  assert.equal(c.now(), '메인\n'); assert.equal(git(c.src, 'status', '--porcelain'), ''); // 원래 폴더는 머지 전 그대로
  await c.tick(); assert.equal(c.now(), '메인\n');
  c.solve('메인\n채팅\n'); c.add({ kind: 'ai', id: 'claude', text: '해결했습니다', merge: { title: 'feat: a' } }); await c.tick();
  assert.equal(c.now(), '메인\n채팅\n'); assert.equal(R.loadHistory(c.dir).filter(e => e.event === 'merge').length, 1); assert.equal(pendingMerge(c.dir), null);
  assert.equal(git(c.src, 'ls-files', 'memo.txt'), ''); // 뺀 파일은 끝까지 빠진다
  await c.tick(); assert.equal(c.said.length, 1);
});

test('AI가 묻고 멈추면 기다렸다가, 답을 받아 해결하면 머지한다', async () => {
  const c = await clash(); c.add({ kind: 'ai', id: 'claude', text: '어느 쪽을 살릴까요?' }); await c.tick(); await c.tick();
  assert.equal(c.now(), '메인\n'); assert.ok(pendingMerge(c.dir)); assert.equal(c.said.length, 1);
  c.add({ kind: 'user', text: '채팅 쪽' }); c.solve('채팅\n'); c.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: 'feat: a' } }); await c.tick(); assert.equal(c.now(), '채팅\n');
});

test('AI가 표시를 잊어도 해결했으면 머지하지만, 그사이 사용자가 말했으면 머지하지 않는다', async () => {
  const a = await clash(); a.solve('둘\n'); a.add({ kind: 'ai', id: 'claude', text: '해결' }); await a.tick(); assert.equal(a.now(), '둘\n');
  const b = await clash(); b.add({ kind: 'user', text: '머지하지 마' }); b.solve('둘\n'); b.add({ kind: 'ai', id: 'claude', text: '네' }); await b.tick(); assert.equal(b.now(), '메인\n'); assert.equal(pendingMerge(b.dir), null);
});

test('거두면 머지하지 않고, 해결하는 동안 또 충돌하면 세 번까지만 맡긴다', async () => {
  const a = await clash(); dropMerge(a.dir); a.solve('둘\n'); a.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: 'x' } }); await a.tick(); assert.equal(a.now(), '메인\n');
  const b = await clash(); for (let i = 1; i <= 3; i++) { b.solve(`둘${i}\n`); b.main(`메인${i}\n`); b.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: 'x' } }); await b.tick(); }
  assert.equal(b.said.length, 3); assert.equal(R.loadHistory(b.dir).at(-1).event, 'merge-failed'); assert.equal(pendingMerge(b.dir), null); assert.equal(b.now(), '메인3\n');
});

test('AI가 충돌을 풀다 멈춘 채로 머지를 누르면 충돌 표시를 커밋하지 않고 마저 풀게 한다', async () => {
  const c = await clash(); spawnSync('git', ['-C', c.cwd, 'merge', 'main']); assert.match(readFileSync(join(c.cwd, 'a.txt'), 'utf8'), /<<<<<<</); const head = git(c.cwd, 'rev-parse', 'HEAD');
  const said = [], r = await mergeOrAsk(c.dir, { title: 'x' }, { send: (d, t) => said.push(t) }); assert.equal(r.asked, true); assert.match(said[0], /a\.txt/);
  assert.equal(git(c.cwd, 'rev-parse', 'HEAD'), head); assert.equal(c.now(), '메인\n');
});

// 근거: 사용자가 정한 것: lycao가 남은 변경을 커밋 하나로 묶지 않는다. 커밋 단위·시간·승인은 프로젝트의 규칙이다 (2027-01-01, 파일 70개가 한 커밋에 들어간 일)
function loose() {
  const src = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a\n'); git(src, 'add', '-A'); git(src, 'commit', '-qm', '처음');
  const { dir } = E.openRoom({ key: `k${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title: 't', task: true }), cwd = R.loadState(dir).cwd, said = [], send = (d, t) => said.push(t);
  for (const f of ['b.txt', 'c.txt']) writeFileSync(join(cwd, f), 'x\n');
  const commit = f => { git(cwd, 'add', f); git(cwd, 'commit', '-qm', f); };
  return { src, dir, cwd, said, send, commit, add: e => R.appendHistory(dir, R.loadHistory(dir), { ts: tickClock(), ...e }), tick: () => settleMerges({ send }), log: () => git(src, 'log', '--format=%s').split('\n') };
}
test('커밋하지 않은 파일이 있으면 묶지 않고 AI에게 커밋을 부탁하고, 나눠 커밋하면 그대로 이어서 머지한다', async () => {
  const c = loose(), r = await mergeOrAsk(c.dir, { title: '하나로' }, { send: c.send });
  assert.equal(r.asked, true); assert.match(c.said[0], /^\[lycao\]/); for (const x of ['b.txt', 'c.txt']) assert.ok(c.said[0].includes(x), x);
  assert.deepEqual(c.log(), ['처음']); assert.equal(git(c.cwd, 'log', '--format=%s'), '처음'); // 어디에도 커밋하지 않았다
  c.add({ kind: 'ai', id: 'claude', text: '이렇게 나눌까요?' }); await c.tick(); assert.deepEqual(c.log(), ['처음']); assert.ok(pendingMerge(c.dir)); // 승인을 물으면 기다린다
  c.add({ kind: 'user', text: 'ㅇㅇ' }); c.commit('b.txt'); c.commit('c.txt'); c.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: '끝' } }); await c.tick();
  assert.deepEqual(c.log(), ['c.txt', 'b.txt', '처음']); assert.equal(pendingMerge(c.dir), null); assert.equal(c.said.length, 1);
});
test('AI가 커밋하지 않고 끝내면 세 번까지만 부탁하고, 끝까지 묶지 않는다', async () => {
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send }); for (let i = 0; i < 3; i++) { c.add({ kind: 'ai', id: 'claude', text: '끝', merge: { title: 'x' } }); await c.tick(); }
  assert.equal(c.said.length, 3); assert.deepEqual(c.log(), ['처음']); assert.equal(R.loadHistory(c.dir).at(-1).event, 'merge-failed');
});
test('머지 화면에서 뺀 파일은 커밋하지 않아도 머지하고, 사용자가 하나로 묶겠다고 고르면 묶는다', async () => {
  const a = loose(); a.commit('b.txt'); assert.equal((await mergeOrAsk(a.dir, { skip: ['c.txt'] }, { send: a.send })).asked, undefined); assert.deepEqual(a.log(), ['b.txt', '처음']); assert.equal(a.said.length, 0);
  const b = loose(); await mergeOrAsk(b.dir, { title: '하나로', one: true }, { send: b.send }); assert.deepEqual(b.log(), ['하나로', '처음']);
});

// ---------- 부탁한 횟수, 이유 남기기, 누가 머지했는지 ----------
const { ko, koRe } = await import('./_ko.mjs'), fails = c => R.loadHistory(c.dir).filter(e => e.event === 'merge-failed'), mergeFile = c => join(root, 'merges', `${basename(c.dir)}.json`), DAY = 86_400_000;
const patch = (c, f) => { const m = JSON.parse(readFileSync(mergeFile(c), 'utf8')); f(m); writeFileSync(mergeFile(c), JSON.stringify(m)); };
const done = (c, more = { merge: { title: 'x' } }) => c.add({ kind: 'ai', id: 'claude', text: '끝', ...more });
// loose()에 main과 부딪치는 변경까지 커밋한다. 커밋 부탁 다음에 충돌 부탁이 온다
let k = 0; const bump = c => { writeFileSync(join(c.src, 'a.txt'), `메인 ${++k}\n`); git(c.src, 'commit', '-qam', 'main'); };
const collide = c => { c.commit('b.txt'); c.commit('c.txt'); writeFileSync(join(c.cwd, 'a.txt'), '채팅\n'); c.commit('a.txt'); bump(c); };
const settle = c => { spawnSync('git', ['-C', c.cwd, 'merge', 'main']); writeFileSync(join(c.cwd, 'a.txt'), `둘 ${++k}\n`); git(c.cwd, 'commit', '-qam', '충돌 해결'); };

test('커밋 부탁과 충돌 해결 부탁은 따로 세 번씩 센다', async () => {
  // [L2·BV] [Seq]
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send }); for (let i = 0; i < 2; i++) { done(c); await c.tick(); } assert.equal(c.said.length, 3);
  collide(c); done(c); await c.tick(); assert.equal(c.said.length, 4); assert.match(c.said[3], koRe('conflict.ask')); // 커밋 부탁을 다 썼어도 충돌은 처음이다
  for (let i = 5; i <= 6; i++) { settle(c); bump(c); done(c); await c.tick(); assert.equal(c.said.length, i); } assert.equal(fails(c).length, 0);
  settle(c); bump(c); done(c); await c.tick(); assert.equal(c.said.length, 6); assert.equal(fails(c).length, 1); assert.equal(pendingMerge(c.dir), null);
});
test('부탁한 횟수를 한 수로 적은 예전 파일도 그 종류의 횟수로 읽는다', async () => {
  // [Reg] { tries, commit } = 커밋 부탁, { tries, tip } = 충돌 부탁
  const old = tries => m => { delete m.asked; m.tries = tries; };
  const a = loose(); await mergeOrAsk(a.dir, {}, { send: a.send }); patch(a, old(2)); done(a); await a.tick(); assert.equal(a.said.length, 2); done(a); await a.tick(); assert.equal(a.said.length, 2); assert.equal(fails(a).length, 1);
  const b = loose(); await mergeOrAsk(b.dir, {}, { send: b.send }); patch(b, old(3)); collide(b); done(b); await b.tick(); assert.equal(b.said.length, 2); assert.match(b.said[1], koRe('conflict.ask')); // 커밋 부탁의 횟수는 충돌에 세지 않는다
  const c = await clash(); patch(c, old(3)); c.solve('둘\n'); c.main('또\n'); done(c); await c.tick(); assert.equal(c.said.length, 1); assert.equal(fails(c).length, 1);
});

test('하루가 지나도록 끝나지 않으면 이유를 남기고 그만 기다린다. 하루가 안 됐으면 계속 기다린다', async () => {
  // [L2·BV]
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send }); patch(c, m => { m.at = Date.now() - DAY + 60_000; }); await c.tick(); assert.ok(pendingMerge(c.dir)); assert.equal(fails(c).length, 0);
  patch(c, m => { m.at = Date.now() - DAY - 1000; }); await c.tick(); assert.equal(pendingMerge(c.dir), null); assert.equal(fails(c).length, 1); assert.ok(fails(c)[0].text.includes(ko('merge.waitOver'))); assert.deepEqual(c.log(), ['처음']); await c.tick(); assert.equal(fails(c).length, 1);
});
test('커밋은 끝났는데 사용자가 다른 말을 했고 AI가 머지하자는 줄을 잊었으면 머지하지 않고 이유를 남긴다', async () => {
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send }); c.add({ kind: 'user', text: '점심 먹고 올게' }); c.commit('b.txt'); done(c, {}); await c.tick(); assert.ok(pendingMerge(c.dir)); assert.equal(fails(c).length, 0); // [L3·Neg] 아직 남은 파일이 있다
  c.commit('c.txt'); done(c, {}); await c.tick(); assert.deepEqual(c.log(), ['처음']); assert.equal(pendingMerge(c.dir), null); assert.equal(fails(c).length, 1); assert.ok(fails(c)[0].text.includes(ko('merge.notAsked')));
});
for (const [name, act] of [['머지하지 말라고 함', c => c.add({ kind: 'user', text: '머지하지 마' })], ['직접 머지함', c => mergeOrAsk(c.dir, { title: '하나로', one: true }, { send: c.send })], ['직접 버림', c => E.roomCommand(c.dir, { name: '버리기', args: '' })]]) for (const late of [false, true]) test(`사용자가 그만두게 한 것은 조용히 거둔다 (${name}${late ? ', 하루 지남' : ''})`, async () => {
  // [Prio] 하루가 지난 것보다 사용자가 그만두게 한 것이 먼저다
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send }); c.add({ kind: 'user', text: '점심 먹고 올게' }); await act(c); if (late && pendingMerge(c.dir)) patch(c, m => { m.at = Date.now() - DAY - 1000; }); await c.tick();
  assert.equal(pendingMerge(c.dir), null); assert.equal(fails(c).length, 0); assert.equal(c.said.length, 1);
});

const first = t => t.split('\n')[0], WHO = { manager: 'mgr.title', hq: 'hq.title' };
// 부탁한 말의 첫 줄이 누가 머지했다고 적었는지. by가 없으면 사용자가 눌렀다
const names = (text, kind, by) => { const fill = { n: 2, into: 'main', into2: 'main' }; assert.equal(first(text), by ? ko(`${kind}.askBy`, { ...fill, who: ko(WHO[by]) }) : ko(`${kind}.ask`, fill)); };
for (const by of ['manager', 'hq', undefined]) test(`부탁하는 말에 누가 머지했는지 적는다 (${by ?? '사용자'})`, async () => {
  // [DT] 커밋 부탁과 충돌 부탁, 이어서 다시 부탁할 때도
  const c = loose(); await mergeOrAsk(c.dir, {}, { send: c.send, by }); names(c.said[0], 'uncommitted', by); done(c); await c.tick(); names(c.said[1], 'uncommitted', by); collide(c); done(c); await c.tick(); names(c.said[2], 'conflict', by);
});
test('브리핑의 답장·지시와 감독의 승인은 저마다 자기가 머지했다고 적는다', async () => {
  const { reply } = await import('../lib/briefing.mjs'), { dispatch } = await import('../lib/dispatch.mjs'), C = await import('../lib/commander.mjs');
  const a = loose(); await reply({ kind: 'room', id: basename(a.dir) }, '머지해', { send: a.send }); names(a.said[0], 'uncommitted', 'hq');
  const b = loose(), { results } = await dispatch([{ path: b.src, text: '머지해', merge: true, target: { id: basename(b.dir) } }], { send: b.send, sendSession: async () => assert.fail() }); assert.equal(results[0].ok, true, results[0].text); names(b.said[0], 'uncommitted', 'hq');
  // 켜져 있는 프로세스가 있으면 말은 받은 함에만 들어간다. AI를 띄우지 않게 이 시험이 잠금을 쥔다
  const c = loose(), id = basename(c.dir); writeFileSync(join(c.dir, 'room.lock'), String(process.pid)); C.addJob({ id: 'j1', at: Date.now(), status: 'held', action: 'merge', mark: 'm', target: { kind: 'room', id } }); await C.approve('j1', { read: async () => ({ busy: false, mark: 'm' }) }); names(R.listInbox(c.dir)[0].text, 'uncommitted', 'manager');
});
