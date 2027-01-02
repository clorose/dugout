// 목적을 이룰 때까지 기다리기 (lib/watch.mjs의 goal, lib/relay.mjs). AI와 실제 세션은 부르지 않는다.   node --test
// 근거: 사용자가 정한 것: 일하는 쪽에 목적을 한 번 알리고, 이뤘다는 말([[done]])이 오면 깨워 확인한다. 모자라면 3번까지 다시 요청한다. 턴 수를 정했으면 먼저 닿는 쪽에서 끝난다. lycao 밖의 세션에는 아무 말도 넣지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-goal-')), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { takeMarks } = await import('../lib/marks.mjs'), { postRelay, runRelays, wakeText, landedFor } = await import('../lib/relay.mjs'), { checkWatches, watchedRooms, roomAnswer, watchesOf } = await import('../lib/watch.mjs');
const { readMail } = await import('../lib/mail.mjs'), E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const src = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a\n'); git(src, 'add', '-A'); git(src, 'commit', '-qm', '처음');
const FILE = join(root, 'watches.json'), stored = id => JSON.parse(readFileSync(FILE, 'utf8')).filter(w => w.watcher === id), nap = () => new Promise(r => setTimeout(r, 3)); // 같은 밀리초에 겹치지 않게
let n = 0, clock = 0; const stamp = () => (clock = Math.max(clock + 1, Date.now()));
const add = (c, e) => R.appendHistory(c.dir, R.loadHistory(c.dir), { ts: stamp(), ...e }), user = (c, text) => add(c, { kind: 'user', text });
// 채팅의 상태. run = 답하는 중, tasks = 백그라운드로 도는 것. 켜져 있는 프로세스는 이 시험이 대신한다
const set = (c, run, tasks = []) => { writeFileSync(join(c.dir, 'room.lock'), String(process.pid)); R.saveState(c.dir, { ...R.loadState(c.dir), status: run ? 'running' : 'idle', tasks }); };
const BG = [{ id: 'b1', what: '학습', at: 1 }], work = c => set(c, true);
// AI가 답을 마쳤다. 답 끝의 줄은 진짜로 떼어서 맡긴다
const answer = (c, raw, tasks = []) => { const m = takeMarks(raw); add(c, { kind: 'ai', id: 'claude', text: m.text }); for (const r of m.relays ?? []) postRelay(c.id, r); set(c, false, tasks); };
// 일하는 채팅 a, 기다리는 채팅 b, 상관없는 채팅 c
function trio() {
  for (const f of [FILE, join(root, 'relays')]) rmSync(f, { recursive: true, force: true }); // 앞 시험이 남긴 기다리기에 기대지 않는다
  const chan = title => { const { dir } = E.openRoom({ key: `k${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title: `${title}${n}`, task: true }); return { dir, id: basename(dir), cwd: R.loadState(dir).cwd, title: `${title}${n}` }; };
  const a = chan('모델'), b = chan('게임'), c = chan('소리'), far = { id: `orca:${n}`, title: `바깥${n}` }; let seen = { status: 'idle', state: 'done' };
  const talks = () => [a, b, c, far].map(x => ({ id: x.id, title: x.title, project: 'game', cwd: x.cwd ?? src, ai: 'Claude', working: false, canTell: true }));
  // 서버가 3초마다 하는 일 → 보낸 것 [[받는 대화, 글]]
  const tick = async (say = async () => {}) => {
    const sent = [], put = async (id, t) => { await say(id, t); sent.push([id, t]); }; await nap();
    await runRelays({ talks: async () => talks(), back: put, say: put }); await nap();
    await checkWatches([{ id: far.id, title: far.title, ...seen }, ...watchedRooms()], { detail: async id => roomAnswer(id) ?? { text: '바깥의 답' }, say: put, ask: wakeText, over: landedFor }); await nap(); return sent;
  };
  return { a, b, c, far, tick, orca: (status, at) => { seen = { status, state: status === 'working' ? 'working' : 'done', at }; } };
}
const to = (sent, c) => sent.filter(([id]) => id === c.id).map(x => x[1]), doneFor = c => `[[done: ${c.id}]]`, tellFor = c => `[[tell: ${c.id} |`;
const GOAL = '모델 파일 세 개를 내보낸다';
// b가 a를 기다리고, a가 그 목적을 들은 상태
async function told(tail = ` | goal: ${GOAL}`) {
  const t = trio(); user(t.b, '저 채팅이 끝나면 이어서 해'); answer(t.b, `기다립니다.\n[[wait: ${t.a.id} | 게임에 넣기${tail}]]`); work(t.a); const sent = await t.tick(); assert.equal(to(sent, t.a).length, 1); assert.equal(sent.length, 1); return { ...t, heard: to(sent, t.a)[0] };
}

// ---------- 목적을 알린다 ----------
test('일하는 중인 채팅에 목적과 이루면 적을 줄을 한 번만 알린다. 쉬고 있으면 일을 시작할 때 알린다', async () => {
  // [L1·EP] [Inv]
  const { a, b, tick } = trio(); answer(b, `네.\n[[wait: ${a.title} | 게임에 넣기 | goal: ${GOAL}]]`); assert.deepEqual(await tick(), []); assert.deepEqual(await tick(), []); // a는 아직 쉰다
  work(a); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [a.id]); assert.match(sent[0][1], /^\[lycao\]/); for (const x of [GOAL, doneFor(b)]) assert.ok(sent[0][1].includes(x), x);
  assert.ok(!sent[0][1].includes('게임에 넣기')); // 기다리는 쪽이 할 일이다. a가 하면 안 된다
  for (let i = 0; i < 3; i++) assert.deepEqual(await tick(), []); answer(a, '하나 했습니다', BG); work(a); assert.deepEqual(await tick(), []); // 다음 차례에도 다시 알리지 않는다
});
test('목적을 적지 않으면 맡은 일을 모두 마치는 것이 목적이다', async () => {
  const { heard, b } = await told(''); assert.ok(heard.includes(ko('relay.goalAll'))); assert.ok(heard.includes(doneFor(b))); // [EP] 기본값
});
test('목적을 알리지 못했으면 다음에 다시 알린다', async () => {
  // [L2·EP·invalid] 한 번 실패했다고 a가 영영 모르면 Done이 오지 않는다
  const { a, b, tick } = trio(); answer(b, `네.\n[[wait: ${a.id} | 넣기]]`); work(a); await tick(async () => { throw new Error('꺼짐'); }); assert.deepEqual((await tick()).map(x => x[0]), [a.id]); assert.deepEqual(await tick(), []);
});

// ---------- 이뤘다 ----------
test('이뤘다고 적으면 백그라운드 작업이 남아 있어도 깨워 확인하게 하고, 기다리던 쪽이 적으면 끝난다', async () => {
  const { a, b, tick } = await told(); answer(a, '아직 학습 중입니다', BG); assert.deepEqual(await tick(), []); // [L3·Neg] 적지 않았고 백그라운드가 돈다
  work(a); answer(a, `내보냈습니다.\n${doneFor(b)}`, BG); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id]); // [L1·EP]
  for (const x of [GOAL, '게임에 넣기', '내보냈습니다.', doneFor(a), tellFor(a)]) assert.ok(sent[0][1].includes(x), x); assert.match(sent[0][1], koRe('relay.goalMet'));
  assert.deepEqual(await tick(), []); assert.equal(watchesOf(b.id).length, 1); // 확인하기 전에는 끝나지 않는다
  work(b); answer(b, `맞습니다.\n${doneFor(a)}`); assert.deepEqual(await tick(), []); assert.deepEqual(watchesOf(b.id), []);
  work(a); answer(a, `또 했습니다.\n${doneFor(b)}`); assert.deepEqual(await tick(), []); // [L3·Neg] 끝난 뒤의 Done은 아무도 깨우지 않는다
});
test('이뤘다고 적어 깨운 뒤 남은 백그라운드 작업이 끝나도 또 깨우지 않는다', async () => {
  // [Seq] 요구사항 A4: 멈췄다고 깨우는 것은 Done이 없을 때다. Done이 왔으면 다음 Done까지 깨우지 않는다
  const { a, b, tick } = await told(); answer(a, `내보냈습니다.\n${doneFor(b)}`, BG); assert.equal((await tick()).length, 1); assert.deepEqual(await tick(), []); set(a, false); assert.deepEqual(await tick(), []); assert.equal(watchesOf(b.id).length, 1);
});
test('답하는 중에 적은 것은 그 답을 마친 뒤에 본다', async () => {
  const { a, b, tick } = await told(); answer(a, `끝.\n${doneFor(b)}`); work(a); assert.deepEqual(await tick(), []); set(a, false, BG); assert.deepEqual((await tick()).map(x => x[0]), [b.id]); // [Seq]
});

// ---------- 적지 않고 멈췄다 ----------
test('적지 않고 백그라운드까지 모두 멈추면 한 번만 깨우고, 그 뒤에는 이뤘다고 하거나 다시 요청한 뒤에만 깨운다', async () => {
  // [ST]
  const { a, b, tick } = await told(); answer(a, '색을 정해 주세요', BG); assert.deepEqual(await tick(), []); set(a, false); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id]);
  assert.match(sent[0][1], koRe('relay.goalIdle')); for (const x of [GOAL, '색을 정해 주세요', doneFor(a), tellFor(a)]) assert.ok(sent[0][1].includes(x), x);
  for (let i = 0; i < 2; i++) { work(a); assert.deepEqual(await tick(), []); answer(a, `또 멈춤 ${i}`); assert.deepEqual(await tick(), []); } assert.equal(watchesOf(b.id).length, 1);
  work(b); answer(b, `모자랍니다.\n[[tell: ${a.id} | 둘째 파일이 없다]]`); assert.deepEqual((await tick()).map(x => x[0]), [a.id]); work(a); assert.deepEqual(await tick(), []); answer(a, '무슨 말인지 모르겠습니다'); assert.deepEqual((await tick()).map(x => x[0]), [b.id]); // 다시 요청하면 다시 한 번
  work(a); answer(a, '또'); assert.deepEqual(await tick(), []); work(a); answer(a, `이제 됐습니다.\n${doneFor(b)}`); assert.deepEqual((await tick()).map(x => x[0]), [b.id]);
});

// ---------- 다시 요청하기 ----------
// b가 모자라다고 하고, 보냈으면 a가 고쳐서 이뤘다고 한다 → b가 모자라다고 했을 때 나간 것
async function again({ a, b, tick }, text, mark = '') {
  work(b); answer(b, `모자랍니다.\n[[tell: ${a.id} | ${text}]]${mark}`); const sent = await tick(); if (!to(sent, a).length) return sent;
  work(a); assert.deepEqual(await tick(), []); answer(a, `고쳤습니다.\n${doneFor(b)}`); assert.deepEqual((await tick()).map(x => x[0]), [b.id]); return sent;
}
const firstDone = async t => { answer(t.a, `했습니다.\n${doneFor(t.b)}`); assert.equal((await t.tick()).length, 1); return t; }, stops = c => R.loadHistory(c.dir).filter(e => e.event === 'relay-stopped');
// 네 번째: 보내지 않고, 끝내고, b의 기록에만 알린다
async function refused(t, mark) { assert.deepEqual(await again(t, '네 번째 요청', mark), []); assert.deepEqual(watchesOf(t.b.id), []); assert.equal(stops(t.b).length, 1); assert.match(stops(t.b)[0].text, koRe('relay.askLimit')); assert.ok(stops(t.b)[0].text.includes(t.a.title)); assert.equal(stops(t.a).length, 0); work(t.a); answer(t.a, `끝.\n${doneFor(t.b)}`); assert.deepEqual(await t.tick(), []); }

test('모자란 점은 세 번까지 보내고, 네 번째는 보내지 않고 끝내며 사용자가 볼 알림을 남긴다', async () => {
  // [L2·BV] 3은 되고 4는 안 된다
  const t = await firstDone(await told()); for (const x of ['첫째 파일이 없다', '둘째 파일이 없다', '셋째 파일이 없다']) { const [[id, text], ...rest] = await again(t, x); assert.equal(id, t.a.id); assert.equal(rest.length, 0); for (const y of [x, doneFor(t.b)]) assert.ok(text.includes(y), y); assert.equal(stops(t.b).length, 0); }
  await refused(t);
});
test('사용자가 기다리던 채팅에 새로 말하면 횟수를 다시 세고, lycao가 넣은 말로는 다시 세지 않는다', async () => {
  // [ST] [L3·Neg]
  const t = await firstDone(await told()); for (let i = 1; i <= 3; i++) await again(t, `요청 ${i}`); user(t.b, '계속 시켜 봐'); for (let i = 4; i <= 6; i++) assert.equal(to(await again(t, `요청 ${i}`), t.a).length, 1, `${i}`);
  user(t.b, '[lycao] 저쪽이 끝났습니다'); await refused(t);
});
test('다시 요청하면서 기다리기를 또 적어도 횟수는 이어서 센다', async () => {
  // [Seq] 사용자가 말했을 때만 다시 센다. AI가 줄을 하나 더 적는 것으로 끝없이 시키면 안 된다
  const t = await firstDone(await told()), mark = `\n[[wait: ${t.a.id} | 게임에 넣기 | goal: ${GOAL}]]`; for (let i = 1; i <= 3; i++) assert.equal(to(await again(t, `요청 ${i}`, mark), t.a).length, 1, `${i}`); await refused(t, mark);
});

// ---------- 턴 수 ----------
test('턴 수만 정하면 저쪽에 아무 말도 하지 않고, 그 수만큼 끝나는 즉시 깨우고 끝낸다', async () => {
  // [L2·BV] 2턴: 1은 안 되고 2는 된다. 백그라운드 작업은 기다리지 않는다
  const { a, b, tick } = trio(); answer(b, `네.\n[[wait: ${a.id} | 구경하기 | turns: 2]]`); await tick(); work(a); assert.deepEqual(await tick(), []); answer(a, '하나'); assert.deepEqual(await tick(), []); work(a); assert.deepEqual(await tick(), []); answer(a, '둘', BG);
  const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id]); assert.ok(sent[0][1].includes('둘')); assert.ok(!sent[0][1].includes('[[done:')); assert.deepEqual(watchesOf(b.id), []); work(a); answer(a, '셋'); assert.deepEqual(await tick(), []);
});
for (const tail of [` | goal: ${GOAL} | turns: 2`, ` | turns: 2 | goal: ${GOAL}`]) test(`목적과 턴 수를 함께 정하면 먼저 닿는 쪽을 따른다 (${tail.includes('turns: 2 |') ? '턴 수를 먼저' : '목적을 먼저'} 적음)`, async () => {
  // [DT] 적은 순서는 상관없다
  const x = await told(tail); assert.ok(x.heard.includes(GOAL)); answer(x.a, '하나', BG); assert.deepEqual(await x.tick(), []); work(x.a); answer(x.a, '둘', BG); const sent = await x.tick();
  assert.deepEqual(sent.map(y => y[0]), [x.b.id]); assert.ok(sent[0][1].includes(ko('relay.turnsUp', { n: 2 }))); assert.deepEqual(watchesOf(x.b.id), []); assert.deepEqual(await x.tick(), []); // 턴이 먼저
  const y = await told(tail); answer(y.a, `이뤘습니다.\n${doneFor(y.b)}`, BG); const met = await y.tick(); assert.deepEqual(met.map(z => z[0]), [y.b.id]); assert.match(met[0][1], koRe('relay.goalMet')); assert.equal(watchesOf(y.b.id).length, 1); // 목적이 먼저
  answer(y.b, `맞습니다.\n${doneFor(y.a)}`); await y.tick(); work(y.a); answer(y.a, '둘'); assert.deepEqual(await y.tick(), []);
});

// ---------- lycao 밖의 세션 ----------
test('lycao 밖에서 연 세션에는 아무 말도 넣지 않고 멈출 때마다 깨우며, 적은 목적은 깨우는 말에 들어간다', async () => {
  // [EP] [L3·Neg]
  for (const text of [`게임에 넣기 | goal: ${GOAL}`, `goal: ${GOAL}`]) {
    const { b, far, tick, orca } = trio(); answer(b, `네.\n[[wait: ${far.id} | ${text}]]`); await tick();
    for (let i = 1; i <= 3; i++) { orca('working', i); for (let k = 0; k < 2; k++) assert.deepEqual(await tick(), []); orca('idle', Date.now() + i * 1000); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id], `${i}번째`); for (const x of [GOAL, '바깥의 답']) assert.ok(sent[0][1].includes(x), x); assert.deepEqual(await tick(), []); }
    answer(b, `맞습니다.\n[[done: ${far.id}]]`); await tick(); assert.deepEqual(watchesOf(b.id), []);
  }
  const { b, far, tick, orca } = trio(); answer(b, `네.\n[[wait: ${far.id} | 넣기 | goal: ${GOAL} | turns: 1]]`); await tick(); orca('working', 1); assert.deepEqual(await tick(), []); orca('idle', Date.now() + 1000); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id]); assert.ok(sent[0][1].includes(GOAL)); assert.deepEqual(watchesOf(b.id), []); // [Pair] 턴 수까지
});

// ---------- 다른 기다리기 ----------
test('한 채팅을 둘이 기다리면 저마다의 목적으로 따로 깨우고, 한쪽의 Done·재요청·끝내기가 다른 쪽을 바꾸지 않는다', async () => {
  // [Inv]
  const { a, b, c, far, tick } = await told(); answer(c, `네.\n[[wait: ${a.id} | 소리 붙이기 | goal: 소리 파일을 만든다]]\n[[wait: ${far.id} | 딴 일]]`); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [a.id]); for (const x of ['소리 파일을 만든다', doneFor(c)]) assert.ok(sent[0][1].includes(x), x); await tick();
  const same = stored(c.id); answer(a, `했습니다.\n${doneFor(b)}`, BG); assert.deepEqual((await tick()).map(x => x[0]), [b.id]); assert.deepEqual(stored(c.id).map(w => [w.subject, w.goal, w.met]), same.map(w => [w.subject, w.goal, undefined]));
  work(b); answer(b, `모자랍니다.\n[[tell: ${a.id} | 둘째가 없다]]`); await tick(); work(a); await tick(); assert.deepEqual(stored(c.id).map(w => [w.id, w.asks]), same.map(w => [w.id, undefined]));
  answer(b, `됐습니다.\n${doneFor(a)}`); await tick(); assert.deepEqual(watchesOf(b.id), []); assert.deepEqual(stored(c.id).map(w => w.id), same.map(w => w.id));
  answer(a, `소리도 했습니다.\n${doneFor(c)}`); assert.deepEqual((await tick()).map(x => x[0]), [c.id]);
});
test('기다리는 채팅이 없는데 적은 Done과 시킨 일은 기다리기를 만들거나 깨우지 않는다', async () => {
  const { a, b, c, tick } = await told(), was = stored(b.id); answer(c, `끝.\n${doneFor(b)}\n[[tell: ${b.id} | 봐 줘]]`); assert.deepEqual((await tick()).filter(([, x]) => !x.includes('봐 줘')), []); // [L3·Neg] c는 b가 기다리는 채팅이 아니다
  assert.deepEqual(stored(b.id).map(w => [w.id, w.met, w.asks]), was.map(w => [w.id, undefined, undefined])); assert.equal(watchesOf(a.id).length + watchesOf(c.id).length, 0);
});
test('예전에 저장한 기다리기는 전처럼 저쪽에 말하지 않고 멈출 때마다 깨운다', async () => {
  // [Reg] 목적 칸이 없는 watches.json
  const { a, b, tick } = trio(); writeFileSync(FILE, JSON.stringify([{ id: 'aaaaaaaaaaaa', watcher: b.id, subject: a.id, title: '모델', once: true, at: Date.now() - 1000, busy: false, task: '게임에 넣기', cwd: a.cwd, seen: 0 }]));
  for (let i = 1; i <= 3; i++) { work(a); assert.deepEqual(await tick(), []); answer(a, `답 ${i}`, BG); assert.deepEqual(await tick(), []); set(a, false); const sent = await tick(); assert.deepEqual(sent.map(x => x[0]), [b.id], `${i}`); for (const x of [`답 ${i}`, '게임에 넣기', doneFor(a)]) assert.ok(sent[0][1].includes(x), x); }
  answer(b, `끝.\n${doneFor(a)}`); await tick(); assert.deepEqual(watchesOf(b.id), []);
});

// ---------- 시키면서 기다리기 ----------
for (const [name, tail, goal] of [['목적을 적음', ` | goal: ${GOAL}`, GOAL], ['목적을 안 적음', '', null]]) for (const flip of [false, true]) test(`시키면서 기다리면 저쪽이 받는 말은 하나이고 그 안에 이루면 적을 줄이 있다 (${name}, ${flip ? '기다리기' : '시키기'} 먼저)`, async () => {
  // [Pair] [Seq]
  const { a, b, tick } = trio(), marks = [`[[tell: ${a.id} | 모델을 깎아 줘]]`, `[[wait: ${a.id} | 게임에 넣기${tail}]]`]; user(b, '시키고 기다려'); answer(b, `네.\n${(flip ? marks.reverse() : marks).join('\n')}`);
  const sent = [...await tick(), ...await tick()]; work(a); sent.push(...await tick(), ...await tick()); assert.deepEqual(sent.map(x => x[0]), [a.id]); for (const x of ['모델을 깎아 줘', doneFor(b), goal].filter(Boolean)) assert.ok(sent[0][1].includes(x), x);
  const m = readMail(sent[0][1]); assert.equal(sent[0][1].slice(...m.at), '모델을 깎아 줘'); assert.ok(m.notes.includes(doneFor(b))); // 화면은 시킨 말과 lycao의 안내를 나눠 보인다
  answer(a, `깎았습니다.\n${doneFor(b)}`, BG); assert.deepEqual((await tick()).map(x => x[0]), [b.id]);
});
test('시키면서 턴 수만 정해 기다리면 이루면 적으라는 말을 붙이지 않는다', async () => {
  const { a, b, tick } = trio(); user(b, '시키고 한 턴만 봐'); answer(b, `네.\n[[tell: ${a.id} | 깎아 줘]]\n[[wait: ${a.id} | 보기 | turns: 1]]`); const sent = await tick(); work(a); sent.push(...await tick()); assert.equal(sent.length, 1); assert.ok(!sent[0][1].includes('[[done:')); answer(a, '깎음', BG); assert.deepEqual((await tick()).map(x => x[0]), [b.id]); assert.deepEqual(watchesOf(b.id), []); // [L3·Neg]
});
