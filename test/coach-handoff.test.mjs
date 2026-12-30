// 마지막 답 고르기(lib/room.mjs lastAnswer)와 시키기+기다리기(lib/relay.mjs)의 회귀 시험. AI와 실제 세션은 부르지 않는다.   node --test
// 근거: Stop Hook 뒤의 한 줄이 진짜 답을 가리던 것, 시키는 말을 못 보냈는데 "끝나면 이어서 하기"만 걸리던 것
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-handoff-')), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { postRelay, hasRelays, runRelays } = await import('../lib/relay.mjs');
const { roomAnswer, watchesOf, addWatch } = await import('../lib/watch.mjs');
const E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
test.beforeEach(() => rmSync(join(root, 'relays'), { recursive: true, force: true })); // 앞 시험이 남긴 것이 섞이지 않게

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const repo = () => { const d = realpathSync(mkdtempSync(join(tmp, 'repo-'))); git(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'a.txt'), 'a\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', '처음'); return d; };
let n = 0;
const chan = (src, title) => { const { dir } = E.openRoom({ key: `h${++n}`, cwd: src, seats: [{ cli: 'claude', model: null }], title, task: true }); return { dir, id: basename(dir), cwd: R.loadState(dir).cwd }; };
let clock = Date.now();
const add = (c, e) => R.appendHistory(c.dir, R.loadHistory(c.dir), { ts: ++clock, ...e }), ai = (c, text, more) => add(c, { kind: 'ai', id: 'claude', text, ...more }), user = (c, text) => add(c, { kind: 'user', text });
const talk = (c, title, more) => ({ id: c.id, title, project: 'game', cwd: c.cwd, ai: 'Claude', working: false, canTell: true, ...more });

// ---------- 1. 마지막 답 ----------
const u = text => ({ kind: 'user', text }), a = text => ({ kind: 'ai', id: 'claude', text }), hook = { kind: 'system', event: 'hook', text: 'Stop hook' };

// [Reg][L1] 저장된 기록을 거쳐 roomAnswer까지 같은 글이 나온다
test('마지막 답: Stop hook 뒤의 한 줄만이 아니라 앞의 진짜 답도 순서대로 함께 준다', () => {
  const c = chan(repo(), '답'); user(c, '원인을 알려 줘'); ai(c, '진짜 답'); add(c, hook); ai(c, '이상 없습니다.');
  assert.equal(R.lastAnswer(R.loadHistory(c.dir)), '진짜 답\n\n이상 없습니다.');
  assert.equal(roomAnswer(c.id).text, '진짜 답\n\n이상 없습니다.');
});

// [BV] hook 반복
test('마지막 답: hook이 두 번이면 세 답을 모두 순서대로 준다', () => {
  assert.equal(R.lastAnswer([u('해'), a('진짜 답'), hook, a('고쳤습니다'), hook, a('이상 없습니다.')]), '진짜 답\n\n고쳤습니다\n\n이상 없습니다.');
});

// [Neg] 붙이면 안 되는 답
test('마지막 답: hook 없이 도중에 한 말, 사용자 말과 /clear 앞의 답은 넣지 않는다', () => {
  assert.equal(R.lastAnswer([u('해'), a('살펴보겠습니다'), a('끝냈습니다')]), '끝냈습니다');
  assert.equal(R.lastAnswer([u('해'), a('살펴보겠습니다'), a('진짜 답'), hook, a('이상 없습니다.')]), '진짜 답\n\n이상 없습니다.');
  assert.equal(R.lastAnswer([u('해'), a('옛 답'), hook, u('또 해'), a('새 답')]), '새 답');
  assert.equal(R.lastAnswer([u('해'), a('지운 답'), hook, { kind: 'system', event: 'cleared', text: '비움' }, a('새 답')]), '새 답');
});

// [EP] 오류·중단, 답 없음
test('마지막 답: 끝이 오류·중단이면 그 글, 답이 없으면 빈 글', () => {
  assert.equal(R.lastAnswer([u('해'), a('도중 말'), { kind: 'end', text: '중단했습니다' }]), '중단했습니다');
  for (const h of [[], [u('해')], [u('해'), a('옛 답'), { kind: 'system', event: 'cleared', text: '비움' }]]) assert.equal(R.lastAnswer(h), '');
});

// [Prio] 요구사항 "마지막이 end면 그 글"을 글자대로 본다
test('마지막 답: hook 뒤에 오류로 끝나도 그 오류 글만 준다', () => {
  assert.equal(R.lastAnswer([u('해'), a('진짜 답'), hook, { kind: 'end', text: '오류로 멈췄습니다' }]), '오류로 멈췄습니다');
});

// ---------- 2. 시키기 + 기다리기 ----------
const NO_WAIT = koRe('relay.noWait');
const ORDERS = [['tell', 'wait'], ['wait', 'tell']];
const post = (from, order, { to = '게임', waitTo = to, text = 'm.txt를 넣어 줘' } = {}) => { for (const op of order) postRelay(from, op === 'tell' ? { op, to, text } : { op, to: waitTo, text: '확인하기' }); };
// 서버처럼 여러 번 처리하고 그동안 간 말을 모은다
const drain = async (talks, say) => { const back = [], said = []; for (let i = 0; i < 3; i++) await runRelays({ talks: async () => talks, back: async (id, t) => back.push([id, t]), say: say ?? (async (id, t) => said.push([id, t])) }); assert.equal(hasRelays(), false, '남은 것 없이 처리한다'); return { back, said }; };
const subjects = id => watchesOf(id).map(w => w.subject).sort();
const scene = () => { const src = repo(), me = chan(src, '모델'), you = chan(src, '게임'); user(me, '게임 방에 시키고 끝나면 확인해'); ai(me, '네'); return { src, me, you, talks: [talk(me, '모델'), talk(you, '게임')] }; };

// [L1][Seq]
test('시키고 기다리기: 보냈으면 적은 순서와 상관없이 기다리기도 걸린다', async () => {
  for (const order of ORDERS) {
    const { me, you, talks } = scene(); post(me.id, order);
    const r = await drain(talks);
    assert.deepEqual([r.said.map(x => x[0]), r.back], [[you.id], []], order.join('>'));
    assert.deepEqual(watchesOf(me.id).map(w => [w.subject, w.task]), [[you.id, '확인하기']], order.join('>'));
  }
});

// [DT][Reg] 못 보낸 까닭마다 따로 본다
const FAILS = [
  ['시키지 않은 위험한 일', koRe('relay.held'), () => ({ ...scene(), opt: { text: '합치고 푸시해' } })],
  ['받는 대화를 하나로 못 고름', koRe('relay.which'), () => { const s = scene(); s.talks.push(talk(chan(s.src, '게임'), '게임')); return s; }],
  ['say 실패', koRe('relay.notSent', { msg: '연결 끊김' }), () => ({ ...scene(), say: async () => { throw new Error('연결 끊김'); } })],
  ['읽기 전용', koRe('relay.readOnly'), () => { const s = scene(), st = R.loadState(s.me.dir); st.members[0].perm = 'read'; R.saveState(s.me.dir, st); return s; }],
  ['자기 변경이 안 합쳐짐', /\[\[merge: /, () => { const s = scene(); writeFileSync(join(s.me.cwd, 'm.txt'), 'm\n'); return s; }],
  ['합치다 충돌', koRe('relay.notSent'), () => { const s = scene(); writeFileSync(join(s.me.cwd, 'a.txt'), '저쪽\n'); writeFileSync(join(s.src, 'a.txt'), '이쪽\n'); git(s.src, 'commit', '-qam', '이쪽'); ai(s.me, '끝', { merge: { title: 'x' } }); return s; }],
];
for (const [name, why, make] of FAILS) {
  test(`못 보내면 기다리지도 않는다 (${name}): 까닭과 안내가 한 번에 간다`, async () => {
    for (const order of ORDERS) {
      const { me, talks, opt, say } = make(); post(me.id, order, opt);
      const r = await drain(talks, say), label = order.join('>');
      assert.deepEqual(r.said, [], label);
      assert.deepEqual(r.back.map(x => x[0]), [me.id], label);
      assert.match(r.back[0][1], why, label); assert.match(r.back[0][1], NO_WAIT, label);
      assert.deepEqual(watchesOf(me.id), [], label);
    }
  });
}

// [EP][Seq] 지시를 못 받는 대화를 시킬 때는 ID, 기다릴 때는 제목으로 적었다. 가리키는 대화는 같다
test('못 보내면 기다리지도 않는다 (지시를 못 받는 대화를 서로 다른 이름으로 적음)', async () => {
  for (const order of ORDERS) {
    const { me, you } = scene(); post(me.id, order, { to: you.id, waitTo: '게임' });
    const r = await drain([talk(me, '모델'), talk(you, '게임', { canTell: false })]);
    assert.deepEqual(r.said, []); assert.deepEqual(watchesOf(me.id), [], order.join('>'));
    assert.equal(r.back.length, 1, order.join('>')); assert.match(r.back[0][1], NO_WAIT, order.join('>'));
  }
});

// [Neg][Inv]
test('못 보내도 다른 대화를 기다리는 것, 다른 대화가 건 것, 이미 걸린 기다리기는 그대로다', async () => {
  const { src, me, you, talks } = scene(), sound = chan(src, '소리'), other = chan(src, '문서'), old = chan(src, '옛일');
  user(other, '게임 끝나면 알려 줘'); ai(other, '네'); addWatch(me.id, old.id, { task: '전부터' }); addWatch(me.id, you.id, { task: '전에 맡긴 일' });
  const before = watchesOf(me.id).map(w => [w.subject, w.task]).sort();
  post(me.id, ['wait', 'tell'], { text: '합치고 푸시해', waitTo: '소리' }); postRelay(other.id, { op: 'wait', to: '게임', text: '문서 쓰기' });
  const r = await drain([...talks, talk(sound, '소리'), talk(other, '문서'), talk(old, '옛일')]);
  assert.deepEqual(r.back.map(x => x[0]), [me.id]); assert.doesNotMatch(r.back[0][1], NO_WAIT);
  assert.deepEqual(watchesOf(me.id).map(w => [w.subject, w.task]).sort(), [...before, [sound.id, '확인하기']].sort());
  assert.deepEqual(subjects(other.id), [you.id]);
});

// [Neg] tell 없이
test('함께 건 wait이 없으면 안내가 없고, tell 없는 wait은 그대로 걸린다', async () => {
  const s = scene(); post(s.me.id, ['tell'], { text: '합치고 푸시해' });
  const r = await drain(s.talks); assert.equal(r.back.length, 1); assert.doesNotMatch(r.back[0][1], NO_WAIT);
  post(s.me.id, ['wait']); assert.deepEqual(await drain(s.talks), { back: [], said: [] }); assert.deepEqual(subjects(s.me.id), [s.you.id]);
});

// [ST][Reg] 돌려보냄 → 같은 것 다시 → 보냄
test('안 합쳐져 돌려보낸 뒤 wait까지 그대로 다시 보내면 이번에는 보내고 기다린다', async () => {
  for (const order of ORDERS) {
    const { me, you, talks } = scene(); writeFileSync(join(me.cwd, 'm.txt'), 'm\n');
    post(me.id, order); const first = await drain(talks);
    assert.deepEqual([first.said, first.back.length, watchesOf(me.id)], [[], 1, []]); assert.match(first.back[0][1], NO_WAIT);
    user(me, first.back[0][1]); ai(me, '합치지 말라고 하셨습니다');
    post(me.id, order); const again = await drain(talks);
    assert.deepEqual([again.said.map(x => x[0]), again.back], [[you.id], []], order.join('>'));
    assert.deepEqual(subjects(me.id), [you.id], order.join('>'));
  }
});
