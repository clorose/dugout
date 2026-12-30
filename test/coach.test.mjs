// 프로젝트 코치 (lib/coach.mjs). AI와 실제 세션은 부르지 않는다.   node --test
// 근거: 승인된 시안 shared/design/project-coach (그 프로젝트만 본다, 말을 걸 때와 맡긴 일이 끝났을 때만 AI를 쓴다), 원래 폴더는 사용자 것이라 읽기만 한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-coach-'))), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent' });
const C = await import('../lib/coach.mjs'), R = await import('../lib/room.mjs'), D = await import('../lib/dashboard.mjs'), { postRelay, runRelays } = await import('../lib/relay.mjs'), { numberTalks } = await import('../lib/numbers.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const farm = join(tmp, 'farm'); mkdirSync(farm);
const chat = (id, title, cwd = farm) => { const dir = join(root, id); R.createRoom(dir, { title, cwd, mode: 'solo', with: 'claude' }); R.appendHistory(dir, [], { kind: 'user', text: '해 줘' }); R.appendHistory(dir, R.loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text: `${title} 답` }); return dir; };

test('코치는 프로젝트마다 하나고, 원래 폴더를 읽기만 하고, 목록과 검색에 나오지 않는다', () => {
  chat('model', '모델'); const id = C.openCoach('farm', farm), dir = join(root, id), st = R.loadState(dir);
  assert.deepEqual([st.coach, st.mode, st.cwd, st.members[0].perm, st.worktree ?? null], ['farm', 'solo', farm, 'read', null]);
  assert.equal(C.openCoach('farm', farm), id); assert.deepEqual(readdirSync(farm), []);
  R.touchRoom(dir); assert.deepEqual(D.indexedRooms().map(r => r.id), ['model']); assert.deepEqual(D.searchRooms('').rooms.map(r => r.id), ['model']);
  assert.equal(C.coaches().farm.id, id);
  assert.throws(() => C.openCoach('none', join(tmp, '없음')), koRe('coach.noFolder'));
});

test('권한을 바꾸라고 해도, 다른 AI로 바꿔도 읽기만이다', () => {
  const dir = join(root, C.openCoach('farm', farm)), st = R.loadState(dir), who = st.members[0].id;
  R.postControl(dir, 'perm', who, null, { perm: 'full' }); R.applyControlIfIdle(dir); assert.equal(R.loadState(dir).members[0].perm, 'read');
  R.postControl(dir, 'swap', who, null, { cli: 'codex' }); R.applyControlIfIdle(dir); const m = R.loadState(dir).members[0]; assert.deepEqual([m.cli ?? m.id, m.perm], ['codex', 'read']);
});

test('코치는 읽기만이어도 자기 프로젝트의 채팅에 시킬 수 있고, 다른 프로젝트의 채팅에는 못 시킨다', async () => {
  const id = C.openCoach('farm', farm), dir = join(root, id), talks = [{ id: 'model', title: '모델', project: 'farm', canTell: true }, { id: 'web', title: '웹', project: 'web', canTell: true }], back = [], said = [];
  R.appendHistory(dir, R.loadHistory(dir), { kind: 'user', text: '모델 방에 호박 시켜 줘' });
  const run = () => runRelays({ talks: async () => talks, back: async (i, t) => back.push(t), say: async (i, t) => said.push([i, t]) });
  postRelay(id, { op: 'tell', to: 'model', text: '호박 만들기' }); await run(); assert.equal(said.length, 1); assert.equal(said[0][0], 'model'); assert.match(said[0][1], /호박 만들기/); assert.deepEqual(back, []);
  postRelay(id, { op: 'tell', to: 'web', text: '고쳐' }); await run(); assert.equal(said.length, 1); assert.match(back[0], /web/);
  postRelay(id, { op: 'tell', to: 'model', text: 'git push 해' }); await run(); assert.equal(said.length, 1); assert.match(back[1], koRe('relay.held')); // 시키지 않은 푸시는 코치도 못 시킨다
});

test('붙여 주는 상황: 화면 순서대로 채팅의 번호와 제목과 일하는 중인지만 적고, 그 프로젝트의 채팅만 들어간다', async () => {
  chat('field', '밭'); chat('other', '남의 일', (mkdirSync(join(tmp, 'web'), { recursive: true }), join(tmp, 'web'))); for (const i of ['model', 'field', 'other']) R.touchRoom(join(root, i));
  const dir = join(root, C.openCoach('farm', farm)), at = s => s.match(/^\d+\. [^ ]+/gm);
  numberTalks(['field', 'other', 'model']); C.noteShown(dir, ['field', 'model']); const a = await C.coachNow(dir); assert.deepEqual(at(a), ['1. 밭', '3. 모델']); assert.match(a, /ID: field/); assert.doesNotMatch(a, /남의 일/);
  assert.doesNotMatch(a, /답|커밋|워크트리|서버/); // 시킨 일과 상관없는 것은 싣지 않는다
  C.noteShown(dir, ['model', 'field']); assert.deepEqual(at(await C.coachNow(dir)), ['3. 모델', '1. 밭']);
  assert.ok(existsSync(join(dir, 'shown.json'))); assert.match(C.nowText({ talks: [] }), koRe('coach.noTalks'));
});

test('꺼내 보기: 적은 것만 가져오고, 한 채팅만 보면 길게, 여러 채팅이면 끝부분만 싣는다. 다른 프로젝트의 채팅은 없다', async () => {
  const dir = join(root, C.openCoach('farm', farm)), f = join(root, 'field'); R.appendHistory(f, R.loadHistory(f), { kind: 'ai', id: 'claude', label: 'Claude', text: '앞'.repeat(3000) + '끝말' }); R.touchRoom(f);
  const all = await C.coachLook(dir, [{ what: 'replies', id: '' }]), one = await C.coachLook(dir, [{ what: 'replies', id: 'field' }]);
  assert.match(all, /모델 답/); assert.match(all, /끝말/); assert.ok(all.length < 2500); assert.doesNotMatch(all, /남의 일|서버|git/); assert.ok(one.length > 3000); assert.doesNotMatch(one, /모델 답/);
  assert.match(await C.coachLook(dir, [{ what: 'left', id: '' }]), koRe('commit.noGit')); assert.match(await C.coachLook(dir, [{ what: '__proto__', id: '' }]), koRe('coach.noLook'));
});
