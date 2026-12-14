// 한 번에 지시: 나누기 결과를 프로젝트·받을 방에 잇고, 보내기는 이어 받거나 새 작업 방을 연다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-dispatch-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
process.env.DUGOUT_PROJECTS = join(tmp, 'dev');
process.env.DUGOUT_ORCA = process.env.DUGOUT_TMUX = '/nonexistent';
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const { ROOT, createRoom, appendHistory, loadState, saveState, loadHistory } = await import('../lib/room.mjs');
const { makeWorktree } = await import('../lib/worktree.mjs');
const { plan, dispatch } = await import('../lib/dispatch.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
const repo = name => { const p = join(tmp, 'dev', name); mkdirSync(p, { recursive: true }); writeFileSync(join(p, 'a.txt'), '1\n'); git(p, 'init', '-q'); git(p, 'add', '-A'); git(p, 'commit', '-qm', 'init'); return p; };
// 별칭 테스트용 (프로젝트 후보 목록은 1분 동안 기억되니 먼저 만들어 둔다)
const BLOGS = [repo('my-blog'), repo('beauty-blog')];

test('나누고, 이어 받을 방을 찾고, 보낸다', async () => {
  const wiz = repo('wizord'), mj = repo('augment_mahjong'), blog = repo('blog');
  // wizord: 머지 대기 작업 / 마작: 이어 받을 작업 방 / blog: 방 없음
  const w = join(ROOT, 'w1');
  createRoom(w, { cwd: wiz, title: '랭킹 고치기', mode: 'solo', with: 'claude' });
  appendHistory(w, [], { kind: 'ai', id: 'claude', label: 'Claude', text: '고쳤어' });
  const wt = makeWorktree(wiz, 'w1'); writeFileSync(join(wt.path, 'b.txt'), 'x');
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
  assert.equal(items[0].error, '어느 프로젝트인가요? 골라 주세요.');
  assert.ok(items[0].candidates.some(c => c.endsWith('augment_mahjong')), '못 찾으면 최근에 일한 프로젝트를 먼저 보여 준다');
  assert.deepEqual([items[1].name, items[1].merge, items[1].target?.id, items[1].error], ['wizord', true, 'w1', null]);
  assert.deepEqual([items[2].name, items[2].target?.id], ['augment_mahjong', 'm1']);
  assert.deepEqual([items[3].name, items[3].target], ['blog', null]);

  const sent = [];
  const { results } = await dispatch(items.slice(1), { send: (dir, text) => sent.push([dir.split('/').pop(), text]) });
  assert.deepEqual(results.map(r => r.ok), [true, true, true]);
  assert.equal(loadState(w).worktree.done, 'merged');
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
  assert.deepEqual([again.results[0].ok, again.results[0].text], [false, '머지할 작업이 없습니다.']);
});

test('블로그가 여럿이면 고르지 않고 묻는다. 별칭을 등록하면 AI보다 먼저 그 프로젝트로 간다', async () => {
  const { saveAlias, loadAliases, resolveAlias } = await import('../lib/aliases.mjs');
  const [a, b] = BLOGS;
  const ai = out => async prompt => { ai.asked = prompt; return JSON.stringify(out); };
  // 애매함: AI가 후보 둘을 돌려준다
  let r = await plan('블로그 글 다듬어', { ai: ai([{ said: '블로그', path: null, candidates: [a, b], text: '글 다듬어', merge: false }]) });
  assert.deepEqual(r.items[0].candidates.map(c => c.split('/').pop()).sort(), ['beauty-blog', 'my-blog']);
  assert.equal(r.items[0].path, null);
  assert.match(r.items[0].error, /"블로그"가 여러 개입니다/);
  assert.equal(r.items[0].ambiguous, true);
  r = await plan('x', { ai: ai([{ said: '블로그', path: null, candidates: [], text: 'x', merge: false }]) });
  assert.equal(r.items[0].error, '"블로그"가 어느 프로젝트인가요? 골라 주세요.');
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
