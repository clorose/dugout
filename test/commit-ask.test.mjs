// 코치가 시키는 커밋·머지·푸시 (lib/commit-ask.mjs). AI와 실제 세션은 부르지 않는다. 원격은 임시 폴더의 bare 저장소다   node --test
// 근거: 사용자가 정한 것: 남은 작업이 없는 채팅에는 시키지 않는다, 코치에게 푸시를 시켰으면 받는 채팅까지 간다, 시키지 않은 푸시는 못 시킨다, 됐는지는 AI의 말이 아니라 git으로 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-commit-'))), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { takeMarks } = await import('../lib/marks.mjs'), { postRelay, hasRelays, runRelays, wakeText, pushesDone } = await import('../lib/relay.mjs'), { checkWatches, watchedRooms, watchesOf, roomAnswer, addWatch } = await import('../lib/watch.mjs');
const C = await import('../lib/coach.mjs'), E = await import('../lib/engine.mjs'), R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
let n = 0, clock = Date.now();
function farm(remote = false) { // 저장소 하나와 그 프로젝트의 코치
  const name = `farm${++n}`, d = join(tmp, name); mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'a.txt'), 'a\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'x');
  if (remote) { git(tmp, 'init', '-q', '--bare', `${name}.git`); git(d, 'remote', 'add', 'origin', join(tmp, `${name}.git`)); git(d, 'push', '-q', '-u', 'origin', 'main'); }
  const id = C.openCoach(name, d), dir = join(root, id), talks = [];
  const chat = (title, more = {}) => { const c = E.openRoom({ key: `k${++n}`, cwd: d, seats: [{ cli: 'claude', model: null }], title, task: true }).dir, t = { id: basename(c), dir: c, title, project: name, cwd: R.loadState(c).cwd, canTell: true, at: ++clock, ...more }; talks.push(t); return t; };
  const user = text => R.appendHistory(dir, R.loadHistory(dir), { ts: ++clock, kind: 'user', text }), did = (t, text, more) => R.appendHistory(t.dir, R.loadHistory(t.dir), { ts: Math.max(++clock, Date.now() + 5), kind: 'ai', id: 'claude', text, ...more }), commits = (t, m) => { git(t.cwd, 'add', '-A'); git(t.cwd, 'commit', '-qm', m); };
  const run = async () => { const back = [], said = []; await runRelays({ talks: async () => talks, back: async (i, t) => back.push(t), say: async (i, t) => said.push([talks.find(x => x.id === i).title, t]) }); return { back, said }; };
  const ask = (to, text = '') => { postRelay(id, { op: 'commit', to, text }); return run(); };
  const check = async () => { await checkWatches(watchedRooms(), { detail: async i => roomAnswer(i), say: async () => assert.fail('코치의 AI를 깨우면 안 된다'), ask: wakeText }); };
  const notes = () => R.loadHistory(dir).filter(e => ['told', 'checked'].includes(e.event)).map(e => e.text);
  return { d, id, dir, talks, chat, user, did, commits, run, ask, check, notes };
}
const put = (t, f = 'm.txt') => writeFileSync(join(t.cwd, f), 'm\n');

test('코치만 쓰는 줄: 다른 채팅이 적으면 떼지 않는다', () => {
  assert.deepEqual(takeMarks('시킵니다.\n[[commit: all | push]]', { coach: true }), { text: '시킵니다.', relays: [{ op: 'commit', to: 'all', text: 'push' }] });
  assert.deepEqual(takeMarks('시킵니다.\n[[commit: all | push: 푸시 드가자]]', { coach: true }).relays, [{ op: 'commit', to: 'all', text: 'push: 푸시 드가자' }]);
  assert.deepEqual(takeMarks('[[look: replies | a]]\n[[look: left]]', { coach: true }), { text: '', looks: [{ what: 'replies', id: 'a' }, { what: 'left', id: '' }] });
  assert.equal(takeMarks('설명.\n[[commit: all]]').text, '설명.\n[[commit: all]]');
});

test('남은 작업이 있는 채팅에만 시키고, 됐는지는 git으로 확인해 적는다. 덜 됐으면 다음에 다시 본다', async () => {
  const f = farm(), a = f.chat('모델'); f.chat('끝난 방'); f.user('커밋 안 한 애들 커밋하고 머지시켜'); put(a);
  assert.deepEqual((await C.coachLook(f.dir, [{ what: 'left', id: '' }])).includes('모델'), true);
  const { back, said } = await f.ask('all'); assert.deepEqual(back, []); assert.deepEqual(said.map(x => x[0]), ['모델']);
  for (const x of [ko('commit.doMerge', { into: 'main' }), ko('wt.files', { n: 1 }), '[[merge:']) assert.ok(said[0][1].includes(x), x); assert.match(said[0][1], koRe('relay.from')); assert.doesNotMatch(said[0][1], /\[\[push:/);
  assert.deepEqual(watchesOf(f.id).map(w => [w.title, w.check.push]), [['모델', false]]); await f.check(); assert.equal(f.notes().length, 1); // 시키기 전의 답으로는 확인하지 않는다
  f.did(a, '덜 끝났습니다'); await f.check(); assert.match(f.notes().at(-1), koRe('commit.still', { title: '모델' })); assert.match(f.notes().at(-1), koRe('wt.files', { n: 1 })); await f.check(); assert.equal(f.notes().length, 2); assert.equal(watchesOf(f.id).length, 1);
  f.commits(a, 'feat: 모델'); f.did(a, '끝냈습니다', { merge: { title: 'feat: 모델' } }); await f.check(); assert.match(f.notes().at(-1), koRe('commit.merged', { title: '모델', into: 'main' })); assert.deepEqual(watchesOf(f.id), []); assert.equal(git(f.d, 'log', '-1', '--format=%s'), 'feat: 모델');
  const again = await f.ask('all'); assert.deepEqual(again.said, []); assert.match(f.notes().at(-1), koRe('commit.nothing')); assert.equal(hasRelays(), false);
});

test('푸시: 사용자가 시켰을 때만 한다. 채팅에는 커밋과 머지만 시키고, 모두 합쳐지면 lycao가 직접 올린다', async () => {
  const f = farm(true), a = f.chat('모델'), b = f.chat('소리'), far = () => git(join(tmp, `${basename(f.d)}.git`), 'log', '-1', '--format=%s', 'main'); put(a); put(b, 'b.txt'); f.user('커밋하고 머지해');
  const no = await f.ask('all', 'push'); assert.deepEqual(no.said, []); assert.match(no.back[0], koRe('commit.notAsked')); assert.deepEqual(watchesOf(f.id), []);
  f.user('푸시까지 드가자'); assert.match((await f.ask('all', 'push: 배포해')).back[0], koRe('commit.notAsked')); const { said } = await f.ask('all', 'push: 푸시까지 드가자'); // 옮겨 적은 말은 다 합친 뒤 올릴 때까지 따라간다
  assert.deepEqual(said.map(x => x[0]).sort(), ['모델', '소리']); for (const x of said) { assert.match(x[1], koRe('commit.doMerge', { into: 'main' })); assert.doesNotMatch(x[1], koRe('commit.notAsked')); }
  f.commits(a, 'feat: 모델'); f.did(a, '합쳐도 됩니다', { merge: { title: 'feat: 모델' } }); await f.check(); assert.match(f.notes().at(-1), koRe('commit.mergedNoPush')); assert.equal(hasRelays(), false); assert.equal(far(), 'x');
  f.commits(b, 'feat: 소리'); f.did(b, '합쳐도 됩니다', { merge: { title: 'feat: 소리' } }); await f.check(); assert.match(f.notes().at(-1), koRe('commit.merged', { title: '소리', into: 'main' }));
  const p = await f.run(); await pushesDone(); assert.deepEqual([p.said, p.back], [[], []]); assert.equal(git(join(tmp, `${basename(f.d)}.git`), 'rev-parse', 'main'), git(f.d, 'rev-parse', 'main')); assert.equal(hasRelays(), false); assert.match(R.loadHistory(f.dir).at(-1).text, koRe('push.done', { into: 'main' }));
  // 한 번 시킨 것으로 두 번 올리지 않는다. 다시 시켰는데 올릴 것이 없으면 없다고 적는다
  assert.match((await f.ask('all', 'push')).back[0], koRe('commit.notAsked')); f.user('푸시해'); assert.deepEqual((await f.ask('all', 'push')).said, []); assert.match(f.notes().at(-1), koRe('commit.nothingPush'));
});

test('푸시: 채팅이 하나도 없거나 이미 합친 것만 올리라고 해도 코치가 올린다. 못 올리면 까닭을 적는다', async () => {
  const f = farm(true), bare = join(tmp, `${basename(f.d)}.git`), last = () => R.loadHistory(f.dir).at(-1), ok = async p => { await p; await pushesDone(); return last(); };
  git(f.d, 'commit', '-q', '--allow-empty', '-m', '둘'); f.user('푸시해'); assert.equal((await ok(f.ask('all', 'push'))).event, 'pushed'); assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), '둘');
  const a = f.chat('모델'); put(a); git(f.d, 'commit', '-q', '--allow-empty', '-m', '셋'); f.user('합친 것만 푸시해'); postRelay(f.id, { op: 'push', to: '', text: '' }); assert.equal((await ok(f.run())).event, 'pushed'); assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), '셋');
  const g = farm(); g.user('푸시해'); assert.match((await (async () => { await g.ask('all', 'push'); await pushesDone(); return R.loadHistory(g.dir).at(-1); })()).text, koRe('push.noRemote'));
});

test('같은 폴더를 여러 채팅이 쓰면 최근 채팅 하나에만 시킨다. 읽기만 권한인 채팅은 고르지 않는다', async () => {
  const f = farm(), a = f.chat('가'), b = f.chat('나'), c = f.chat('다'); for (const t of [a, b, c]) { const st = R.loadState(t.dir); st.worktree = null; st.cwd = t.cwd = f.d; if (t === c) st.members[0].perm = 'read'; R.saveState(t.dir, st); }
  writeFileSync(join(f.d, 'z.txt'), 'z'); f.user('커밋시켜'); const { said } = await f.ask('all'); assert.deepEqual(said.map(x => x[0]), ['나']); assert.match(said[0][1], koRe('commit.doMain', { into: 'main' })); assert.doesNotMatch(said[0][1], /\[\[merge/);
  git(f.d, 'add', '-A'); git(f.d, 'commit', '-qm', 'z'); f.did(b, '커밋했습니다'); await f.check(); assert.match(f.notes().at(-1), koRe('commit.merged', { title: '나', into: 'main' }));
});

test('채팅 하나만 시키기, 없는 채팅, 다른 일로 기다리던 것은 그대로 남는다', async () => {
  const f = farm(), a = f.chat('모델'), b = f.chat('소리'); put(a); put(b); f.user('소리만 커밋시켜'); addWatch(f.id, b.id, { task: '알리기' });
  assert.deepEqual((await f.ask('소리')).said.map(x => x[0]), ['소리']); assert.equal(watchesOf(f.id).length, 2); assert.match((await f.ask('없는 방')).back[0], koRe('relay.which'));
});
