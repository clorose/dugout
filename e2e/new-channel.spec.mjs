// 새 채널 만들기와 1:1 작업의 워크트리: 만들기, 파일을 고치면 머지 대기, 머지, 버리기.
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { launch, gotoApp, openProject, refreshNow, ago } from './_server.mjs';

let app;
const post = (page, data) => page.request.post(`${app.url}/api/rooms`, { data });
const branches = () => app.git(app.proj('repo-one'), 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean);
const newest = before => app.roomIds().find(id => !before.includes(id));
// 프로젝트 줄의 + 로 그 폴더의 1:1 채널을 만든다 → 방 ID
async function makeSolo(page) {
  const before = app.roomIds();
  await page.locator('#projects [data-p="repo-one"]').hover();
  await page.locator('#projects [data-newp="repo-one"]').click();
  await expect(page.locator('#newView')).toBeVisible();
  await expect(page.locator('#create')).toHaveText('만들기');
  await page.locator('#create').click();
  await expect(page.locator('#chat')).toBeVisible();
  await expect.poll(() => newest(before)).toBeTruthy();
  return newest(before);
}
async function say(page, text) {
  await page.locator('#input').fill(text);
  await page.locator('#send').click();
}

test.beforeAll(async () => {
  app = await launch({ projects: ['plain-notes'], gitProjects: ['repo-one'], seed(app) {
    // 왼쪽 메뉴에 프로젝트가 보이도록 끝난 대화를 하나씩 둔다
    app.seedRoom('room-old', { title: '지난 작업', cwd: app.proj('repo-one'), seen: Date.now(), history: [{ kind: 'user', ts: ago(7200_000), text: '설명서 확인' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(7100_000), text: '확인했습니다.' }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('프로젝트 줄의 +: 글 없이 만들면 AI를 부르지 않고, git 저장소면 작업용 워크트리와 브랜치가 따로 생긴다', async ({ page }) => {
  // [L1·EP] README "1:1 작업": 원래 폴더를 건드리지 않게 워크트리(새 브랜치)에서 고친다
  await gotoApp(page, app);
  const before = app.roomIds();
  await page.locator('#projects [data-p="repo-one"]').hover();
  await page.locator('#projects [data-newp="repo-one"]').click();
  await expect(page.locator('#newHead')).toHaveText('Claude에게 무엇을 시킬까요?');
  await expect(page.locator('#modeSeg [data-mode="solo"]')).toHaveClass(/on/);
  await expect(page.locator('#whoNote')).toContainText('repo-one 의 워크트리(git)에서 안전하게 고칩니다.');
  await expect(page.locator('#create')).toHaveText('만들기'); // 첫 글이 없으면 빈 채널만 만든다
  await page.locator('#create').click();
  await expect(page.locator('#chat')).toBeVisible();
  await expect(page.locator('#input')).toBeEnabled();

  const id = newest(before), st = app.state(id);
  expect(st.mode).toBe('solo');
  expect(st.members.map(m => m.cli)).toEqual(['claude']);
  expect(st.worktree.path).toBe(`${app.root}/.worktrees/${id}`);
  expect(st.cwd).toBe(st.worktree.path); // AI는 워크트리에서 일한다
  expect(existsSync(`${st.worktree.path}/README.md`)).toBe(true);
  expect(branches()).toContain(st.worktree.branch);
  expect(st.worktree.branch).toMatch(/^[a-z]+-[a-z]+$/);
  expect(app.history(id)).toEqual([]);
  expect(app.aiCalls()).toEqual([]);
});

test('1:1 작업: AI가 파일을 고치면 머지 대기가 되고, 머지하면 원래 폴더에 들어가며 워크트리와 브랜치는 사라진다', async ({ page }) => {
  // [ST] 새 채널 → 일하는 중 → 머지 대기 → 머지(끝남). 머지 전에는 원래 폴더가 그대로다
  app.rules([{ tool: 'claude', match: '변경 기록 파일을 만들어줘', reply: 'CHANGES.md를 만들었습니다.', write: { file: 'CHANGES.md', text: '# 변경 기록\n- 첫 줄\n' } }]);
  await gotoApp(page, app);
  const id = await makeSolo(page);
  await say(page, '변경 기록 파일을 만들어줘');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('CHANGES.md를 만들었습니다.');
  await expect.poll(() => app.history(id).some(e => e.event === 'changes')).toBe(true); // Discord에 알리려고 기록에는 남긴다
  await refreshNow(page);
  const merge = page.locator('#roomActs [data-act="merge"]');
  await expect(merge).toBeVisible();
  await expect(page.locator('#log')).not.toContainText('답변 완료'); // 웹 채팅에는 안 나온다
  expect(existsSync(`${app.proj('repo-one')}/CHANGES.md`)).toBe(false); // 아직 원래 폴더에는 없다
  expect(existsSync(`${app.root}/.worktrees/${id}/CHANGES.md`)).toBe(true);

  await merge.click();
  await expect(page.locator('#roomActs [data-act="merge"]')).toHaveCount(0);
  await expect.poll(() => existsSync(`${app.proj('repo-one')}/CHANGES.md`)).toBe(true);
  expect(readFileSync(`${app.proj('repo-one')}/CHANGES.md`, 'utf8')).toBe('# 변경 기록\n- 첫 줄\n');
  expect(app.git(app.proj('repo-one'), 'status', '--porcelain')).toBe(''); // 커밋으로 들어갔다
  expect(app.git(app.proj('repo-one'), 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
  expect(existsSync(`${app.root}/.worktrees/${id}`)).toBe(false);
  expect(branches()).not.toContain(app.state(id).worktree.branch);
  expect(app.state(id).worktree.done).toBeTruthy();
});

test('버리기: 한 번 더 눌러야 실행되고(갱신이 지나가도 확인 대기 그대로), 버리면 원래 폴더는 바뀌지 않는다', async ({ page }) => {
  // [ST] 머지 대기 → 버리기 → 정말 버리기(확인 대기) → 버림. [Inv] AGENTS.md: 갱신해도 누르는 중인 버튼이 바뀌지 않는다
  app.rules([{ tool: 'claude', match: '실험 파일을 만들어줘', reply: '실험 파일을 만들었습니다.', write: { file: 'EXPERIMENT.md', text: '버릴 내용\n' } }]);
  await gotoApp(page, app);
  const id = await makeSolo(page);
  await say(page, '실험 파일을 만들어줘');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('실험 파일을 만들었습니다.');
  const head = app.git(app.proj('repo-one'), 'rev-parse', 'HEAD');
  await openProject(page, 'repo-one');
  await refreshNow(page);
  const discard = page.locator(`#dashList .dr[data-id="${id}"] [data-act="discard"]`);
  await expect(discard).toContainText('버리기');
  await discard.click();
  await expect(discard).toContainText('정말 버리기');
  await refreshNow(page); await refreshNow(page);
  await expect(discard).toContainText('정말 버리기');
  expect(existsSync(`${app.root}/.worktrees/${id}/EXPERIMENT.md`)).toBe(true); // 아직 버리지 않았다

  await discard.click();
  await expect(page.locator(`#dashList .dr[data-id="${id}"] [data-act]`)).toHaveCount(0);
  await expect.poll(() => existsSync(`${app.root}/.worktrees/${id}`)).toBe(false);
  expect(branches()).not.toContain(app.state(id).worktree.branch);
  expect(existsSync(`${app.proj('repo-one')}/EXPERIMENT.md`)).toBe(false);
  expect(app.git(app.proj('repo-one'), 'rev-parse', 'HEAD')).toBe(head);
  expect(app.git(app.proj('repo-one'), 'status', '--porcelain')).toBe('');
});

test('새 채널(토론): 참가자를 더하고 빼고, 글 없이 만들면 자리만 잡고 AI를 부르지 않는다', async ({ page }) => {
  // [L1][L2·BV] 토론은 둘 이상. 같은 AI를 또 넣을 수 있다 (README "토론")
  await gotoApp(page, app);
  const calls = app.aiCalls().length, before = app.roomIds();
  await page.locator('#newBtn').click();
  await expect(page.locator('#newHead')).toHaveText('무엇을 토론할까요?');
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(2);
  // 둘뿐이면 뺄 수 없다
  await page.locator('#seatChips [data-menu="seat1"]').click();
  await expect(page.locator('#seatChips [data-rm="1"]')).toBeDisabled();
  await page.keyboard.press('Escape');
  // 같은 AI를 한 명 더
  await page.locator('#seatChips [data-menu="add"]').click();
  await page.locator('#seatChips .pop [data-add="claude"]').click();
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(3);
  await expect(page.locator('#seatChips [data-seat="2"]')).toContainText('Claude 2');
  await expect(page.locator('#whoNote')).toContainText('말하는 순서: Claude 1 → Codex → Claude 2');
  // 가운데(Codex)를 뺀다
  await page.locator('#seatChips [data-menu="seat1"]').click();
  await page.locator('#seatChips [data-rm="1"]').click();
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(2);
  // 의장 없음으로 (찬반으로 끝낸다)
  await page.locator('#seatChips [data-menu="chair"]').click();
  await page.locator('#seatChips .pop [data-chair=""]').click();
  await expect(page.locator('#seatChips .chair-chip')).toContainText('없음');

  await expect(page.locator('#create')).toHaveText('만들기');
  await page.locator('#create').click();
  await expect(page.locator('#chat')).toBeVisible();
  const st = app.state(newest(before));
  expect(st.mode).toBe('debate');
  expect(st.members.map(m => [m.cli, m.label])).toEqual([['claude', 'Claude 1'], ['claude', 'Claude 2']]); // 화면에서 본 이름 그대로
  expect(st.chair ?? null).toBe(null);
  expect(st.worktree ?? null).toBe(null); // 토론은 워크트리를 만들지 않는다
  expect(app.aiCalls().length).toBe(calls);
});

test('만들 수 없는 채널: 폴더 없는 1:1, 홈 밖 폴더, 없는 폴더, 모르는 참가자는 거절하고 아무것도 만들지 않는다', async ({ page }) => {
  // [L3·Neg] ui/server.mjs POST /api/rooms 의 입력 검사 (화면을 거치지 않고 보내도 같다)
  const before = app.roomIds(), wt = branches();
  for (const [body, error] of [
    [{ mode: 'solo', seats: [{ cli: 'claude' }], text: '폴더 없이' }, '1:1 작업은 작업 폴더를 골라야 합니다.'],
    [{ mode: 'solo', cwd: '/etc', seats: [{ cli: 'claude' }], text: '홈 밖' }, '홈 폴더 안의 폴더만 고를 수 있습니다'],
    [{ mode: 'solo', cwd: `${app.home}/../outside`, seats: [{ cli: 'claude' }], text: '.. 로 나가기' }, '홈 폴더 안의 폴더만 고를 수 있습니다'],
    [{ mode: 'debate', cwd: `${app.home}/work/no-such-folder`, text: '없는 폴더' }, '없는 폴더입니다'],
    [{ mode: 'debate', seats: [{ cli: 'claude' }, { cli: 'nobody' }], text: '모르는 참가자' }, '알 수 없는 참가자: nobody'],
  ]) {
    const r = await post(page, body);
    expect(r.status(), JSON.stringify(body)).toBe(400);
    expect((await r.json()).error).toContain(error);
  }
  expect(app.roomIds()).toEqual(before);
  expect(branches()).toEqual(wt);
  expect(app.aiCalls().filter(c => /폴더 없이|홈 밖|나가기|없는 폴더|모르는 참가자/.test(c.prompt))).toEqual([]);
});
