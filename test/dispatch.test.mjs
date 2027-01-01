// 한 번에 지시: 나누기 결과를 프로젝트·받을 방에 잇고, 보내기는 이어 받거나 새 작업 방을 연다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-dispatch-'));
process.env.HOME = tmp; // 프로젝트 후보를 실제 홈에서 찾지 않게 (홈 아래 3단계까지의 git 저장소를 훑는다)
process.env.PATH = '/usr/bin:/bin'; // 커밋 제목을 지으려고 진짜 AI를 부르지 않게 한다
process.env.DUGOUT_LSOF = '/nonexistent'; // 실제로 켜진 서버를 읽지 않게
for (const k of ['AUTHOR', 'COMMITTER']) { process.env[`GIT_${k}_NAME`] = 't'; process.env[`GIT_${k}_EMAIL`] = 't@t'; } // 머지 커밋에 쓸 이름
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
process.env.DUGOUT_PROJECTS = join(tmp, 'dev');
process.env.DUGOUT_ORCA = process.env.DUGOUT_TMUX = '/nonexistent';
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const { ROOT, createRoom, appendHistory, loadState, saveState, loadHistory } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { plan, dispatch } = await import('../lib/dispatch.mjs');
const { numberTalks, numbers } = await import('../lib/numbers.mjs');
const { waitsFromHq, removeWatch } = await import('../lib/watch.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
const repo = name => { const p = join(tmp, 'dev', name); mkdirSync(p, { recursive: true }); writeFileSync(join(p, 'a.txt'), '1\n'); git(p, 'init', '-q'); git(p, 'add', '-A'); git(p, 'commit', '-qm', 'init'); return p; };
// 별칭 테스트용 (프로젝트 후보 목록은 1분 동안 기억되니 먼저 만들어 둔다)
const BLOGS = [repo('my-blog'), repo('beauty-blog')];
// 아래쪽 테스트가 쓰는 프로젝트 (같은 까닭으로 먼저 만든다)
const APP = repo('app'), SRV = repo('app-server'), MRG = repo('mergeproj'), CONF = repo('conflictproj'), NOTES = join(tmp, 'dev', 'plain-notes');
mkdirSync(NOTES, { recursive: true }); writeFileSync(join(NOTES, 'memo.md'), '메모\n');

test('나누고, 이어 받을 방을 찾고, 보낸다', async () => {
  const wiz = repo('wizord'), mj = repo('augment_mahjong'), blog = repo('blog');
  // wizord: 머지 대기 작업 / 마작: 이어 받을 작업 방 / blog: 방 없음
  const w = join(ROOT, 'w1');
  createRoom(w, { cwd: wiz, title: '랭킹 고치기', mode: 'solo', with: 'claude' });
  appendHistory(w, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '고쳤어' });
  const wt = makeWorktree(wiz, 'w1'); writeFileSync(join(wt.path, 'b.txt'), 'x'); git(wt.path, 'add', '-A'); git(wt.path, 'commit', '-qm', 'b'); // lycao는 커밋한 것만 머지한다
  const ws = loadState(w); ws.worktree = wt; ws.cwd = wt.path; saveState(w, ws);
  const m = join(ROOT, 'm1');
  createRoom(m, { cwd: mj, title: '마작 작업', mode: 'solo', with: 'codex' });
  appendHistory(m, [], { kind: 'ai', id: 'codex', label: 'Codex', text: '끝' });

  let asked = '';
  const ai = async prompt => { asked = prompt; return `나눴어:\n${JSON.stringify([
    { path: '~/없는폴더', text: '뭔가 해', merge: false },
    { path: wiz, text: '커밋해', merge: true },
    { path: mj, text: '테스트 돌려', merge: false },
    { path: blog, text: '글 다듬어서 mdx로', merge: false },
  ])}` };
  const { items } = await plan('1/ wizord 커밋 2/ 마작 테스트 3/ 블로그 글 다듬어 4/ ?', { ai });
  assert.match(asked, /augment_mahjong: /);
  assert.equal(items[0].error, ko('plan.which'));
  assert.ok(items[0].candidates.some(c => c.endsWith('augment_mahjong')), '못 찾으면 최근에 일한 프로젝트를 먼저 보여 준다');
  assert.deepEqual([items[1].name, items[1].merge, items[1].target?.id, items[1].error], ['wizord', true, 'w1', null]);
  assert.deepEqual([items[2].name, items[2].target?.id], ['augment_mahjong', 'm1']);
  assert.deepEqual([items[3].name, items[3].target], ['blog', null]);

  const sent = [];
  const { results } = await dispatch(items.slice(1), { send: (dir, text) => sent.push([dir.split('/').pop(), text]) });
  assert.deepEqual(results.map(r => r.ok), [true, true, true]);
  assert.equal(loadState(w).worktree.done, undefined); assert.ok(existsSync(wt.path), '머지해도 작업 폴더는 남는다');
  const mergeNote = loadHistory(w).at(-1);
  assert.deepEqual([mergeNote.kind, mergeNote.event], ['system', 'merge'], '방 기록에 머지가 남는다');
  assert.equal(git(wiz, 'log', '--oneline').toString().trim().split('\n').length, 2, 'wizord에 합쳐졌다');
  assert.deepEqual(sent[0], ['m1', '테스트 돌려']);
  const nid = results[2].id;
  assert.deepEqual(sent[1], [nid, '글 다듬어서 mdx로']);
  const ns = loadState(join(ROOT, nid));
  assert.equal(ns.mode, 'solo');
  assert.ok(ns.worktree && existsSync(ns.worktree.path), '새 작업은 브랜치를 따로 만든다');
  assert.equal(loadHistory(join(ROOT, nid))[0].event, 'open');

  // 같은 머지를 또 보내면 실패로 알려 준다
  const again = await dispatch([items[1]], { send: () => {} });
  assert.deepEqual([again.results[0].ok, again.results[0].text], [false, ko('plan.noMerge')]);
});

test('블로그가 여럿이면 고르지 않고 묻는다. 별칭을 등록하면 AI보다 먼저 그 프로젝트로 간다', async () => {
  const { saveAlias, loadAliases, resolveAlias } = await import('../lib/aliases.mjs');
  const [a, b] = BLOGS;
  const ai = out => async prompt => { ai.asked = prompt; return JSON.stringify(out); };
  // 애매함: AI가 후보 둘을 돌려준다
  let r = await plan('블로그 글 다듬어', { ai: ai([{ said: '블로그', path: null, candidates: [a, b], text: '글 다듬어', merge: false }]) });
  assert.deepEqual(r.items[0].candidates.map(c => c.split('/').pop()).sort(), ['beauty-blog', 'my-blog']);
  assert.equal(r.items[0].path, null);
  assert.match(r.items[0].error, koRe('plan.manyNamed', { said: '블로그' }));
  assert.equal(r.items[0].ambiguous, true);
  r = await plan('x', { ai: ai([{ said: '블로그', path: null, candidates: [], text: 'x', merge: false }]) });
  assert.equal(r.items[0].error, ko('plan.whichNamed', { said: '블로그' }));
  assert.ok(!r.items[0].ambiguous);
  assert.ok(r.projects.some(p => p.name === 'beauty-blog'), '고를 수 있는 프로젝트 목록도 준다');
  // 별칭 저장 → 다음 나누기에서는 AI가 틀리게 골라도 별칭이 이긴다. 안내문에도 별칭이 들어간다
  saveAlias('뷰티 블로그', b);
  assert.equal(resolveAlias('뷰티  블로그'), b, '공백 차이는 무시');
  r = await plan('뷰티 블로그 글 다듬어', { ai: ai([{ said: '뷰티 블로그', path: a, candidates: [], text: '글 다듬어', merge: false }]) });
  assert.equal(r.items[0].name, 'beauty-blog');
  assert.match(ai.asked, /beauty-blog: .* · 별칭: 뷰티 블로그/);
  // 같은 별칭을 다시 등록하면 바뀌고, 경로 없이 저장하면 지운다
  saveAlias('뷰티 블로그', a); assert.equal(resolveAlias('뷰티 블로그'), a);
  saveAlias('뷰티 블로그', null); assert.deepEqual(loadAliases(), {});
  // 후보가 하나뿐이면 그냥 그 프로젝트
  r = await plan('x', { ai: ai([{ said: '뷰티', path: null, candidates: [b], text: 'x', merge: false }]) });
  assert.equal(r.items[0].name, 'beauty-blog');
});

// ---------- 아래부터는 테스트마다 자기 프로젝트·대화만 쓴다 ----------
const never = () => assert.fail('부르면 안 된다');
const sess = (id, projectName, o = {}) => ({ id, projectName, title: id, agent: 'claude', source: 'orca', status: 'idle', state: 'done', since: Date.now() - 1000, canReply: true, reply: { text: `${id} 답` }, ...o });
const answer = list => async () => JSON.stringify(list);
// 워크트리에서 a.txt를 고쳐 둔(머지 대기) 작업 방
function mergeRoom(id, repoPath, title) {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: repoPath, title, mode: 'solo', with: 'claude' });
  appendHistory(dir, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '고쳤어' });
  const wt = makeWorktree(repoPath, id); writeFileSync(join(wt.path, 'a.txt'), '작업에서 고침\n');
  const st = loadState(dir); st.worktree = wt; st.cwd = wt.path; saveState(dir, st);
  return dir;
}

test('AI의 답에 목록이 없으면 나누지 못했다고 알린다', async () => {
  // [L2·EP·invalid]
  await assert.rejects(plan('app 커밋하고 blog 테스트', { ai: async () => '잘 모르겠어요.', sessions: [] }), koRe('err.dispatchParse'));
});

test('AI가 지시 글이 빈 항목을 돌려주면 그 항목은 버린다', async () => {
  // [L2·EP·invalid] 빈 글을 AI에게 보내지 않는다
  const r = await plan('app 테스트 돌려', { ai: answer([{ said: 'app', path: APP, text: '   ', merge: false }, { said: 'app', path: APP, text: ' 테스트 돌려 ', merge: false }, { said: 'app', path: APP }, null]), sessions: [] });
  assert.deepEqual(r.items.map(i => [i.name, i.text]), [['app', '테스트 돌려']]);
});

test('AI가 후보에 없는 폴더를 골라도 그 폴더로는 보내지 않고 사용자에게 묻는다', async () => {
  // [L3·Neg] 나누는 AI가 아무 폴더에서나 작업 방을 열게 하면 안 된다
  const outside = join(tmp, 'outside-secret'); mkdirSync(outside, { recursive: true });
  const r = await plan('비밀 폴더 정리해', { ai: answer([{ said: '비밀 폴더', path: outside, candidates: [outside, '/etc'], text: '정리해', merge: false }]), sessions: [] });
  assert.deepEqual([r.items[0].path, r.items[0].name, r.items[0].target], [null, null, null]);
  assert.match(r.items[0].error, koRe('plan.whichNamed', { said: '비밀 폴더' }));
  assert.ok(!r.items[0].candidates.includes(outside) && !r.items[0].candidates.includes('/etc'), '고르라고 보여 주는 후보에도 없다');
});

test('번호 뒤에 쓴 프로젝트 이름은 긴 이름부터 맞추고, 이름으로 시작만 하는 낱말은 이름이 아니다', async () => {
  // [Prio] README "번호 뒤에 프로젝트 이름을 또 쓰면(`1/ my-app은 커밋해`) 이름을 따른다"
  const rows = [{ n: 1, name: 'app' }, { n: 2, name: 'app-server' }];
  const r = await plan('A/ app-server는 테스트 돌려\nB/ app은 문서 고쳐\nB/ apple 로고로 바꿔\nA/ app-server 로그 봐줘', { ai: never, sessions: [], rows });
  assert.deepEqual(r.items.map(i => [i.name, i.text]), [['app-server', '테스트 돌려'], ['app', '문서 고쳐'], ['app-server', 'apple 로고로 바꿔'], ['app-server', '로그 봐줘']]);
});

test('화면에 보이던 프로젝트의 폴더를 못 찾으면 보내지 않고 고르라고 한다', async () => {
  // [L2·EP·invalid]
  const r = await plan('A/ 테스트 돌려', { ai: never, sessions: [], rows: [{ n: 1, name: 'ghost-proj' }] });
  assert.deepEqual([r.items[0].path, r.items[0].target], [null, null]);
  assert.match(r.items[0].error, koRe('plan.folderMissing', { name: 'ghost-proj' }));
});

test('채팅 번호면 "커밋해"도 "머지해"도 그 채팅에 시키고, 프로젝트 글자면 그 프로젝트의 머지 대기 작업을 lycao가 직접 머지한다', async () => {
  // [Prio] README `"머지해"는 머지할 작업이 있으면 lycao가 직접 한다`, 구현 주석 `열린 세션에 "커밋해"는 그 AI에게 하는 말이다`
  mergeRoom('mrg1', MRG, '결제 고치기');
  const sessions = [sess('s-mrg', 'mergeproj')], rows = [{ n: 1, name: 'mergeproj' }]; number('s-mrg');
  const r = await plan('1/ 커밋해\n1/ 머지해\nA/ 머지해', { ai: never, sessions, rows });
  assert.deepEqual(r.items.map(i => [i.text, i.merge, i.target?.id, i.error]), [['커밋해', false, 's-mrg', null], ['머지해', false, 's-mrg', null], ['머지해', true, 'mrg1', null]]);
  const alone = await plan('A/ 커밋해', { ai: never, sessions: [], rows });
  assert.deepEqual([alone.items[0].merge, alone.items[0].target?.id], [true, 'mrg1']);
});

test('AI가 받을 대화를 고를 때: 별칭이 가장 먼저, 그다음 고른 대화, 그다음 고른 폴더', async t => {
  // [Prio] 구현 머리말 "등록된 별칭은 AI 판단보다 먼저 쓴다", README "받을 대화를 골라 둔다"
  const { saveAlias } = await import('../lib/aliases.mjs');
  const sessions = [sess('talk-app', 'app'), sess('talk-blog', 'my-blog')];
  const rows = [{ n: 1, name: 'app', target: { id: 'talk-app' }, talks: [{ id: 'talk-app', title: '로그인', line: '커밋할까요?' }] }, { n: 2, name: 'my-blog', target: { id: 'talk-blog' }, talks: [{ id: 'talk-blog', title: '글', line: '다듬었어' }] }];
  const one = async o => (await plan('커밋 내용 확인하고 답해', { ai: answer([{ said: null, path: null, candidates: [], text: '커밋 내용 확인하고 답해', merge: false, talk: null, why: '까닭', ...o }]), sessions, rows })).items[0];
  await t.test('고른 대화가 고른 폴더와 다르면 대화의 프로젝트로 간다', async () => {
    const it = await one({ path: BLOGS[0], talk: 'talk-app' });
    assert.deepEqual([it.name, it.target?.id, it.guess, it.why], ['app', 'talk-app', true, '까닭']);
  });
  await t.test('고른 대화가 화면에 없는 id면 고른 폴더를 따른다', async () => {
    const it = await one({ path: BLOGS[0], talk: 'no-such-talk' });
    assert.deepEqual([it.name, it.target?.id], ['my-blog', 'talk-blog']);
  });
  await t.test('대화도 폴더도 못 고르면 보내지 않고 묻는다', async () => {
    const it = await one({ talk: 'no-such-talk', path: '~/no-such-folder' });
    assert.deepEqual([it.path, it.target], [null, null]); assert.match(it.error, koRe('plan.which'));
  });
  await t.test('사용자가 부른 말이 별칭이면 AI가 다른 대화를 골라도 별칭의 프로젝트로 간다', async () => {
    saveAlias('쇼핑몰', SRV);
    try { assert.equal((await one({ said: '쇼핑몰', path: BLOGS[0], talk: 'talk-app' })).name, 'app-server'); }
    finally { saveAlias('쇼핑몰', null); }
  });
});

test('AI에게 넘기는 대화의 마지막 말은 240자까지다', async t => {
  // [L2·BV] README "허들 대화의 제목과 마지막 말(대화마다 240자까지)을 읽고"
  for (const [len, cut] of [[239, false], [240, false], [241, true]]) await t.test(`${len}자 → ${cut ? '240자로 자른다' : '그대로'}`, async () => {
    let asked = '';
    const rows = [{ n: 1, name: 'app', talks: [{ id: 'talk-long', title: '긴 답', line: '가'.repeat(len) }] }];
    await plan('확인하고 답해', { ai: async p => { asked = p; return '[]'; }, sessions: [sess('talk-long', 'app')], rows });
    const got = asked.match(/- talk-long · app · 긴 답 · (가+)(…?)\n/);
    assert.deepEqual([got[1].length, got[2]], [Math.min(len, 240), cut ? '…' : '']);
  });
});

test('받을 곳이나 지시가 빈 항목은 보내지 않고, 그 뒤의 항목은 그대로 보낸다', async () => {
  // [L2·EP·invalid][Inv] 한 항목이 실패해도 나머지는 간다. 결과는 항목 순서다
  const sent = [];
  const { results } = await dispatch([
    { path: null, text: '테스트 돌려', target: { kind: 'new' } },
    { path: APP, text: '   ', target: { kind: 'session', id: 'x2', title: 'x2' } },
    { path: APP, text: ' 테스트 돌려 ', target: { kind: 'session', id: 'x3', title: '로그인' } },
  ], { send: never, sendSession: async (id, text) => { sent.push([id, text]); return { queued: false }; }, commander: never });
  assert.deepEqual(results.map(r => [r.ok, r.text]), [[false, ko('err.dispatchEmpty')], [false, ko('err.dispatchEmpty')], [true, ko('plan.sentTo', { title: '로그인' })]]);
  assert.deepEqual(sent, [['x3', '테스트 돌려']]);
  assert.deepEqual([results[2].id, results[2].kind], ['x3', 'session']);
});

test('감독에게 맡겼는데 읽을 대화가 없거나 모르는 감독이면 보내지 않고 이유를 알린다', async () => {
  // [L2·EP·invalid] 실제 assign이 AI를 부르기 전에 거절한다
  const { results } = await dispatch([
    { path: APP, text: '알아서 답해줘', by: 'haiku', target: null },
    { path: APP, text: '알아서 답해줘', by: 'haiku', target: { kind: 'new' } },
    { path: APP, text: '알아서 답해줘', by: 'gpt-9', target: { kind: 'session', id: 'x9', title: 'x9' } },
  ], { send: never, sendSession: never });
  assert.deepEqual(results.map(r => r.ok), [false, false, false]);
  assert.match(results[0].text, koRe('err.noTalkToAssign')); assert.match(results[1].text, koRe('err.noTalkToAssign')); assert.match(results[2].text, koRe('err.unknownManager'));
});

test('받을 대화를 정하지 않으면 그 프로젝트의 안 끝난 작업 방이 받고, 새 대화를 고르면 열린 작업 방이 있어도 새로 연다', async () => {
  // [L1·EP] README "열린 세션이나 안 끝난 작업 방으로 가고, 둘 다 없으면 새 작업 방(git 저장소면 워크트리)을 연다"
  const open = join(ROOT, 'srv-open');
  createRoom(open, { cwd: SRV, title: '서버 작업', mode: 'solo', with: 'claude' });
  appendHistory(open, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '끝' });
  const sent = [], send = (dir, text) => sent.push([dir.split('/').pop(), text]);
  const a = await dispatch([{ path: SRV, text: '로그 정리해' }], { send, sendSession: never });
  assert.deepEqual([a.results[0].ok, a.results[0].id, sent[0]], [true, 'srv-open', ['srv-open', '로그 정리해']]);
  const b = await dispatch([{ path: SRV, text: '캐시 붙여', target: { kind: 'new' } }], { send, sendSession: never });
  assert.equal(b.results[0].ok, true);
  assert.notEqual(b.results[0].id, 'srv-open');
  assert.deepEqual(sent[1], [b.results[0].id, '캐시 붙여']);
  const st = loadState(join(ROOT, b.results[0].id));
  assert.equal(st.mode, 'solo'); assert.ok(st.worktree && existsSync(st.worktree.path), 'git 저장소라 워크트리에서 연다');
});

test('토론 방을 받을 대화로 넘겨도 토론에는 지시를 넣지 않는다', async () => {
  // [L3·Neg] 지시는 열린 세션과 1:1 작업 방으로만 간다
  const deb = join(ROOT, 'deb-app');
  createRoom(deb, { cwd: APP, title: '설계 토론', mode: 'debate', with: 'claude,codex' });
  appendHistory(deb, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '의견' });
  const before = loadHistory(deb).length, sent = [];
  const { results } = await dispatch([{ path: APP, text: '테스트 돌려', target: { kind: 'room', id: 'deb-app' } }], { send: (dir, text) => sent.push([dir.split('/').pop(), text]), sendSession: never });
  assert.ok(!sent.some(([id]) => id === 'deb-app'));
  assert.equal(loadHistory(deb).length, before);
  // [Assumption] 대신 그 프로젝트에 새 작업 방을 연다
  assert.equal(results[0].ok, true); assert.notEqual(results[0].id, 'deb-app');
  assert.equal(loadState(join(ROOT, results[0].id)).mode, 'solo');
});

test('git 저장소가 아닌 폴더는 워크트리 없이 그 폴더에서 새 작업 방을 연다', async () => {
  // [L1·EP] README "git 저장소가 아니면 작업 폴더를 바로 고친다"
  const sent = [];
  const { results } = await dispatch([{ path: NOTES, text: '메모 정리해' }], { send: (dir, text) => sent.push(text), sendSession: never });
  assert.deepEqual([results[0].ok, results[0].text], [true, ko('plan.sentNewRoom')]);
  const st = loadState(join(ROOT, results[0].id));
  assert.deepEqual([st.mode, !!st.worktree], ['solo', false]);
  assert.ok(st.cwd.endsWith('/dev/plain-notes'));
  assert.deepEqual(sent, ['메모 정리해']);
});

test('충돌이 나서 머지하지 못하면 그 채팅의 AI에게 해결을 맡기고 작업을 닫지 않는다', async () => {
  // [L2·EP·invalid] 사용자가 정한 것: 충돌하면 그 채팅에 해결하라고 바로 올린다 (lib/conflict.mjs)
  const sent = [], dir = mergeRoom('conf1', CONF, '충돌 작업'); git(loadState(dir).cwd, 'commit', '-qam', 'work');
  writeFileSync(join(CONF, 'a.txt'), '원래 폴더에서 고침\n'); git(CONF, 'commit', '-qam', 'main change');
  const { results } = await dispatch([{ path: CONF, text: '머지해', merge: true, target: { id: 'conf1' } }], { send: (d, t) => sent.push([d, t]), sendSession: never });
  assert.equal(results[0].ok, true); assert.match(results[0].text, koRe('conflict.asked')); assert.equal(sent.length, 1); assert.equal(sent[0][0], dir); assert.match(sent[0][1], /a\.txt/);
  assert.ok(!loadState(dir).worktree.done);
  assert.ok(!loadHistory(dir).some(e => e.event === 'merge'));
});

// ---------- 채팅 번호 (lib/numbers.mjs) ----------
const seat = (n, name, ...ids) => ({ n, name, talks: ids.map(id => ({ id, no: numbers().get(id), title: id, line: '' })) });
const number = (...ids) => { rmSync(join(ROOT, 'numbers.json'), { force: true }); numberTalks(ids); };
test('숫자는 그 번호의 채팅이, 글자는 그 프로젝트의 새 채팅이 받는다. 없는 번호는 다른 곳으로 보내지 않고 없다고 한다', async () => {
  number('위', '최근', '보기만', '혼자');
  const sessions = [sess('위', 'app', { since: 1, reply: { text: '', ts: 1 } }), sess('최근', 'app'), sess('보기만', 'app', { canReply: false }), sess('혼자', null)], rows = [seat(1, 'app', '위', '최근')];
  const r = (await plan('1/ 가\n2/ 나\nA/ 다\n4/ 라\n3/ 마\n9/ 바\nC/ 사', { ai: never, sessions, rows })).items;
  assert.deepEqual(r.map(i => [i.no, i.target?.id ?? i.target?.kind ?? null, i.path != null, i.error]), [['1', '위', true, null], ['2', '최근', true, null], ['A', 'new', true, null], ['4', '혼자', false, null], ['3', null, false, ko('plan.cantTell', { n: '3' })], ['9', null, false, ko('plan.noTalkNumber', { n: '9' })], ['C', null, false, ko('plan.noProject', { n: 'C' })]]);
  const gone = await plan('2/ 나', { ai: never, sessions: sessions.slice(0, 1), rows }); assert.deepEqual([gone.items[0].target, gone.items[0].error], [null, ko('plan.noTalkNumber', { n: '2' })]); // 그사이 닫힌 대화
  const sent = []; const { results } = await dispatch([r[3]], { send: never, sendSession: async (id, t) => { sent.push([id, t]); } }); assert.deepEqual([sent, results[0].ok], [[['혼자', '라']], true]); // 프로젝트가 없는 채팅에도 간다
});
test('"1/ 커밋해"와 "1번 커밋해"는 그 채팅의 AI에게 간다. 그 채팅에 합칠 것이 있으면 lycao가 합친다', async () => {
  const d = join(ROOT, 'commit-room'); createRoom(d, { cwd: SRV, title: '커밋할 방', mode: 'solo', with: 'claude' }); appendHistory(d, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '커밋할까요?' });
  mergeRoom('merge-top', SRV, '합칠 것'); number('commit-room', 'merge-top'); const rows = [seat(1, 'app-server', 'commit-room', 'merge-top')];
  const r = (await plan('1/ 커밋해\n2/ 커밋해\n1/ 머지해\nA/ 머지해', { ai: never, sessions: [], rows })).items;
  assert.deepEqual(r.map(i => [i.merge, i.target?.id ?? null, i.error]), [[false, 'commit-room', null], [true, 'merge-top', null], [false, 'commit-room', null], [true, 'merge-top', null]]);
  assert.deepEqual((await plan('1번 커밋해, 2번은 머지해', { ai: never, sessions: [], rows })).items.map(i => [i.merge, i.target?.id]), [[false, 'commit-room'], [true, 'merge-top']]);
});
test('풀어 쓴 번호: AI가 읽은 번호대로 간다. 글에 없는 번호를 지어내면 따르지 않는다', async () => {
  number('위', '아래'); const sessions = [sess('위', 'app'), sess('아래', 'app')], rows = [seat(1, 'app', '위', '아래'), seat(2, 'my-blog')]; let asked = '';
  const go = (text, list) => plan(text, { ai: async p => { asked = p; return JSON.stringify(list); }, sessions, rows }).then(r => r.items);
  const r = await go('1번에 커밋하라 하고 2번은 테스트 돌려', [{ said: null, path: null, text: '커밋해', merge: true, num: '1' }, { said: null, path: null, text: '테스트 돌려', num: '2', after: '1' }]);
  assert.match(asked, /- A: app \(/); assert.match(asked, /- 2: 아래/); assert.match(asked, /- B: my-blog/); assert.match(asked, /1번에 커밋하라 하고/);
  assert.deepEqual(r.map(i => [i.text, i.target?.id, i.merge, i.guess, i.after?.id]), [['커밋해', '위', false, undefined, undefined], ['테스트 돌려', '아래', false, undefined, '위']]);
  const [x] = await go('커밋 확인해', [{ said: null, path: null, text: '커밋 확인해', num: '1' }]); assert.equal(x.path, null);
  const [y] = await go('11번이 뭐였지, 봐줘', [{ said: null, path: null, text: '봐줘', num: '1' }]); assert.notEqual(y.target?.id, '위');
});
test('"1번 끝나면 2번에 …"는 지금 보내지 않고 지켜보기로 걸어 둔다. 브리핑에서 맡긴 것으로 남는다', async () => {
  number('위', '아래'); const sessions = [sess('위', 'app'), sess('아래', 'app')], rows = [seat(1, 'app', '위', '아래')];
  const [i] = (await plan('1번 끝나면 2번에 머지해', { ai: never, sessions, rows })).items; assert.deepEqual([i.after, i.target.id, i.merge], [{ id: '위', title: '위', no: 1 }, '아래', false]);
  const { results } = await dispatch([i], { send: never, sendSession: never }); assert.equal(results[0].ok, true);
  const [w] = waitsFromHq(); assert.deepEqual([w.watcher, w.subject, w.task], ['아래', '위', '머지해']); removeWatch('아래', w.id); assert.deepEqual(waitsFromHq(), []);
  assert.equal((await plan('7번 끝나면 2번에 해', { ai: never, sessions, rows })).items[0].error, ko('plan.noTalkNumber', { n: '7' }));
});
test('쓰는 동안 받을 곳만 볼 때는 AI를 부르지 않는다', async () => {
  number('위'); const o = { ai: never, sessions: [sess('위', 'app')], rows: [seat(1, 'app', '위')], preview: true };
  assert.deepEqual((await plan('1/', o)).items.map(i => i.target?.id), ['위']); assert.deepEqual((await plan('이것도 봐\n1/ 가', o)).items.map(i => i.text), ['가']); assert.deepEqual((await plan('번호 없는 말', o)).items, []);
});
