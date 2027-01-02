// 새 채널 만들기와 1:1 작업의 워크트리: 만들기, 합칠지 묻기, 머지 화면, 되돌리기.
import { test, expect } from '@playwright/test';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { launch, gotoApp, openProject, refreshNow, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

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
  await expect(page.locator('#create')).toHaveText(ko('new.createPlain'));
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
  app = await launch({ projects: ['plain-notes', 'no-commit'], gitProjects: ['repo-one'], seed(app) {
    // 왼쪽 메뉴에 프로젝트가 보이도록 끝난 대화를 하나씩 둔다
    app.seedRoom('room-old', { title: '지난 작업', cwd: app.proj('repo-one'), seen: Date.now(), history: [{ kind: 'user', ts: ago(7200_000), text: '설명서 확인' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(7100_000), text: '확인했습니다.' }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('1:1 채널이 어디서 고치는지 알려 준다: 커밋이 없거나 git 저장소가 아니면 원래 폴더다', async ({ page }) => {
  await gotoApp(page, app); const note = page.locator('#whoNote'), at = dir => page.evaluate(d => openNew(d, 'solo'), dir);
  app.git(app.proj('no-commit'), 'init', '-q');
  await at(app.proj('no-commit')); await expect(note).toContainText(koRe('new.noteEmpty')); await expect(note).toContainText(koRe('new.noteEmpty'));
  await at(app.proj('plain-notes')); await expect(note).toContainText(koRe('new.noteNoGit'));
  await at(app.proj('repo-one')); await expect(note).toContainText(koRe('new.noteSolo'));
});

test('프로젝트 줄의 +: 글 없이 만들면 AI를 부르지 않고, git 저장소면 작업용 워크트리와 브랜치가 따로 생긴다', async ({ page }) => {
  // [L1·EP] README "1:1 작업": 원래 폴더를 건드리지 않게 워크트리(새 브랜치)에서 고친다
  await gotoApp(page, app);
  const before = app.roomIds();
  await page.locator('#projects [data-p="repo-one"]').hover();
  await page.locator('#projects [data-newp="repo-one"]').click();
  await expect(page.locator('#newHead')).toHaveText(ko('new.headSoloTo', { name: 'Claude' }));
  await expect(page.locator('#modeSeg [data-mode="solo"]')).toHaveClass(/on/);
  await expect(page.locator('#whoNote')).toContainText(ko('new.noteSolo', { cwd: '~/work/repo-one' }));
  await expect(page.locator('#create')).toHaveText(ko('new.createPlain')); // 첫 글이 없으면 빈 채널만 만든다
  await page.locator('#create').click();
  await expect(page.locator('#chat')).toBeVisible();
  await expect(page.locator('#input')).toBeEnabled();

  const id = newest(before), st = app.state(id);
  expect(st.mode).toBe('solo');
  expect(st.members.map(m => m.cli)).toEqual(['claude']);
  expect(st.worktree.path).toBe(`${app.root}/worktrees/repo-one/${st.worktree.branch}`);
  expect(st.cwd).toBe(st.worktree.path); // AI는 워크트리에서 일한다
  expect(existsSync(`${st.worktree.path}/README.md`)).toBe(true);
  expect(branches()).toContain(st.worktree.branch);
  expect(st.worktree.branch).toMatch(/^[a-z]+-[a-z]+$/);
  expect([st.title, st.autoTitle]).toEqual([st.worktree.branch, true]); await expect(page.locator('#title')).toContainText(st.worktree.branch); // 이름을 안 지으면 브랜치와 같은 임시 제목
  expect(app.history(id)).toEqual([]);
  expect(app.aiCalls()).toEqual([]);
});

test('1:1 작업: 파일이 바뀐 것만으로는 아무것도 안 뜨고, AI가 끝났다고 하면 답 아래에서 물어 머지 화면을 연다', async ({ page }) => {
  // [ST] 새 채널 → 고침(아무것도 안 뜬다) → 다 끝났다(묻는다) → 머지 화면 → 합침(끝남). 합치기 전에는 원래 폴더가 그대로다
  app.rules([
    { tool: 'claude', match: '마무리해줘', reply: '다 만들고 확인했습니다.\n\n[[merge: 📝 Docs: 변경 기록 추가]]' },
    { tool: 'claude', match: '변경 기록 파일을 만들어줘', reply: 'CHANGES.md를 만들었습니다.', write: { file: 'CHANGES.md', text: '# 변경 기록\n- 첫 줄\n' } }]);
  await gotoApp(page, app);
  const id = await makeSolo(page), repo = app.proj('repo-one'), log = page.locator('#log');
  await say(page, '변경 기록 파일을 만들어줘');
  await expect(log.locator('.m:not(.me)').last()).toContainText('CHANGES.md를 만들었습니다.');
  await expect.poll(() => app.history(id).some(e => e.event === 'changes')).toBe(true); // Discord에 알리려고 기록에는 남긴다
  await openProject(page, 'repo-one'); await refreshNow(page);
  await expect(page.locator(`#dashList .dr[data-id="${id}"]`)).toBeVisible();
  await expect(page.locator(`#dashList .dr[data-id="${id}"] [data-act], #dashList .dr[data-id="${id}"] .pill-st.merge, #roomActs [data-act], #log .mask`)).toHaveCount(0);

  await page.locator(`#dashList .dr[data-id="${id}"]`).click(); await expect(log).toContainText('CHANGES.md를 만들었습니다.'); // 프로젝트를 누르면 오른쪽이 코치로 바뀐다
  const at = app.state(id).worktree.path; app.git(at, 'add', '-A'); app.git(at, 'commit', '-qm', '📝 Docs: 첫 기록'); // 커밋해야 묻는다
  await say(page, '마무리해줘');
  const ask = log.locator('.mask'); await expect(ask).toContainText(ko('merge.ask')); await expect(ask).toContainText('📝 Docs: 변경 기록 추가'); await expect(log).not.toContainText('[[merge');
  expect(existsSync(`${repo}/CHANGES.md`)).toBe(false); // 묻기만 했다
  appendFileSync(`${at}/CHANGES.md`, '- 둘째 줄\n'); writeFileSync(`${at}/SKIP.md`, '아직\n'); // 물은 뒤에 더 고쳤다
  await ask.locator('button').click();
  const dlg = page.locator('#mergeDlg'); await expect(dlg).toBeVisible(); await expect(page.locator('#mergeH')).toHaveText(ko('merge.head', { into: 'main' })); await expect(page.locator('#mergeTitleBox')).toBeHidden(); await expect(page.locator('#mergeHow')).toBeVisible(); await page.locator('#mergeOne').check(); await expect(page.locator('#mergeHow')).toBeHidden(); await expect(page.locator('#mergeTitle')).toHaveValue('📝 Docs: 변경 기록 추가');
  await expect(dlg.locator('.mf .n')).toHaveText(['CHANGES.md', 'SKIP.md']);
  await dlg.locator('[data-mdiff="CHANGES.md"]').click(); await expect(dlg.locator('.m-diffbox')).toContainText('- 둘째 줄');
  await dlg.locator('#mergeAll').click(); await expect(page.locator('#mergeCount')).toHaveText('0/2');
  await dlg.locator('#mergeAll').click(); await expect(page.locator('#mergeCount')).toHaveText('2/2');
  await dlg.locator('.mf', { hasText: 'SKIP.md' }).click(); await expect(page.locator('#mergeCount')).toHaveText('1/2'); await expect(page.locator('#mergeLeft')).toBeVisible();
  await refreshNow(page); await expect(dlg.locator('.mf', { hasText: 'SKIP.md' }).locator('input')).not.toBeChecked(); // 갱신이 지나가도 고른 것이 그대로다
  await page.locator('#mergeTitle').fill('📝 Docs: 변경 기록'); await page.locator('#mergeGo').click();
  await expect(dlg).toBeHidden(); await expect(log.locator('.mask:not(.done)')).toHaveCount(0); await expect(log.locator('.mask.done')).toContainText(ko('merge.requested')); await expect(log.locator('.gitg')).toContainText(ko('git.merged', { into: 'main' }));
  expect(app.git(repo, 'log', '-1', '--format=%s').trim()).toBe('📝 Docs: 변경 기록'); expect(readFileSync(`${repo}/CHANGES.md`, 'utf8')).toBe('# 변경 기록\n- 첫 줄\n- 둘째 줄\n'); expect(existsSync(`${repo}/SKIP.md`)).toBe(false);
  expect(existsSync(`${app.state(id).worktree.path}/SKIP.md`)).toBe(true); // 뺀 파일은 이 대화에 남는다

  // 사용자가 먼저 합칠 때는 ⋯ 메뉴에서 연다. 적어 둔 제목이 없으면 AI가 짓고, 못 지으면 파일 이름으로 채운다
  await refreshNow(page); await page.locator('#roomMore').click(); await page.locator('.ctx .ex', { hasText: ko('merge.open') }).click();
  await expect(dlg).toBeVisible(); await expect(page.locator('#mergeOne')).not.toBeChecked(); await page.locator('#mergeOne').check(); await expect(page.locator('#mergeTitle')).toHaveValue(ko('merge.titleOne', { file: 'SKIP.md' }), { timeout: 10_000 });
  await page.locator('#mergeGo').click(); await expect(dlg).toBeHidden();
  await expect.poll(() => existsSync(`${repo}/SKIP.md`)).toBe(true); expect(app.git(repo, 'status', '--porcelain')).toBe('');
  expect(existsSync(app.state(id).worktree.path)).toBe(true); expect(branches()).toContain(app.state(id).worktree.branch); expect(app.state(id).worktree.done).toBeFalsy(); // 합친 뒤에도 이 폴더에서 이어 간다
});

test('물어 둔 작업을 다른 곳에서 합치면 물음과 실패 표시가 사라지고 합쳤다고 나온다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '소개 파일을 만들어줘', reply: '만들었습니다.\n\n[[merge: 📝 Docs: 소개]]' }]);
  await gotoApp(page, app); const id = await makeSolo(page), repo = app.proj('repo-one'), log = page.locator('#log'), at = app.state(id).worktree.path;
  writeFileSync(`${at}/ABOUT.md`, '소개\n'); app.git(at, 'add', '-A'); app.git(at, 'commit', '-qm', '소개');
  await say(page, '소개 파일을 만들어줘'); await expect(log.locator('.mask')).toContainText('📝 Docs: 소개');
  appendFileSync(`${app.root}/${id}/history.jsonl`, JSON.stringify({ ts: Date.now(), kind: 'system', event: 'merge-failed', text: '합치지 못했습니다: 충돌', git: { why: '충돌이 나서 합치지 않았습니다' } }) + '\n');
  await expect(log.locator('.gitg.bad')).toContainText('충돌이 나서'); await expect(log.locator('.mask')).toHaveCount(1);
  app.git(repo, 'merge', '-q', app.state(id).worktree.branch);
  await expect(log.locator('.gitg')).toHaveText(ko('git.elsewhere', { into: 'main' }), { timeout: 20_000 }); await expect(log.locator('.mask')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test('바꾼 파일 되돌리기: 무엇이 되돌아가는지 먼저 묻고, 그만두면 그대로다. 되돌려도 원래 폴더는 바뀌지 않는다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '실험 파일을 만들어줘', reply: '실험 파일을 만들었습니다.', write: { file: 'EXPERIMENT.md', text: '되돌릴 내용\n' } }]);
  await gotoApp(page, app);
  const id = await makeSolo(page), file = `${app.state(id).worktree.path}/EXPERIMENT.md`;
  await say(page, '실험 파일을 만들어줘');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('실험 파일을 만들었습니다.');
  const head = app.git(app.proj('repo-one'), 'rev-parse', 'HEAD');
  await expect.poll(() => app.history(id).some(e => e.event === 'changes')).toBe(true); // 답이 보인 뒤에 바뀐 파일을 센다
  await refreshNow(page); await page.locator('#roomMore').click(); await page.locator('.ctx .ex', { hasText: ko('merge.open') }).click();
  await expect(page.locator('#mergeUndo')).toHaveText(ko('merge.undoFiles')); await page.locator('#mergeUndo').click();
  const box = page.locator('.askbox'); await expect(box).toContainText(koRe('undo.confirm', { n: 1, repo: 'repo-one' }));
  await box.locator('[data-no]').click(); expect(existsSync(file)).toBe(true); await expect(page.locator('#mergeDlg')).toBeVisible();
  await page.locator('#mergeUndo').click(); await box.locator('[value=ok]').click();
  await expect(page.locator('#mergeDlg')).toBeHidden(); await expect(page.locator('#log')).toContainText(ko('eng.taskDiscarded', { repo: '~/work/repo-one' }).replace(/^\S+ /, ''));
  expect(existsSync(file)).toBe(false); expect(branches()).not.toContain(app.state(id).worktree.branch);
  expect(existsSync(`${app.proj('repo-one')}/EXPERIMENT.md`)).toBe(false); expect(app.git(app.proj('repo-one'), 'rev-parse', 'HEAD')).toBe(head); expect(app.git(app.proj('repo-one'), 'status', '--porcelain')).toBe('');
});

test('새 채널(토론): 참가자를 더하고 빼고, 글 없이 만들면 자리만 잡고 AI를 부르지 않는다', async ({ page }) => {
  // [L1][L2·BV] 토론은 둘 이상. 같은 AI를 또 넣을 수 있다 (README "토론")
  await gotoApp(page, app);
  const calls = app.aiCalls().length, before = app.roomIds();
  await page.locator('#newBtn').click(); await page.locator('#modeSeg [data-mode="debate"]').click();
  await expect(page.locator('#newHead')).toHaveText(ko('new.headDebate'));
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(2);
  // 둘뿐이면 뺄 수 없다
  await page.locator('#seatChips [data-menu="seat1"]').click();
  await expect(page.locator('.mp [data-drop]')).toBeDisabled();
  await page.keyboard.press('Escape');
  // 같은 AI를 한 명 더
  await page.locator('#seatChips [data-menu="add"]').click();
  await page.locator('#seatChips .pop [data-add="claude"]').click();
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(3);
  await expect(page.locator('#seatChips [data-seat="2"]')).toContainText('Claude 2');
  await expect(page.locator('#whoNote')).toContainText(koRe('new.orderSeats', { order: 'Claude 1 → Codex → Claude 2' }));
  // 가운데(Codex)를 뺀다
  await page.locator('#seatChips [data-menu="seat1"]').click();
  await page.locator('.mp [data-drop]').click();
  await expect(page.locator('#seatChips [data-seat]')).toHaveCount(2);
  // 의장 없음으로 (찬반으로 끝낸다)
  await page.locator('#seatChips [data-menu="chair"]').click();
  await page.locator('#seatChips .pop [data-chair=""]').click();
  await expect(page.locator('#seatChips .chair-chip')).toContainText(ko('new.noChair'));

  await expect(page.locator('#create')).toHaveText(ko('new.createPlain'));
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
    [{ mode: 'solo', seats: [{ cli: 'claude' }], text: '폴더 없이' }, ko('err.soloNeedsCwd')],
    [{ mode: 'solo', cwd: '/etc', seats: [{ cli: 'claude' }], text: '홈 밖' }, ko('err.folderOutsideHome', { path: '' }).trim()],
    [{ mode: 'solo', cwd: `${app.home}/../outside`, seats: [{ cli: 'claude' }], text: '.. 로 나가기' }, ko('err.folderOutsideHome', { path: '' }).trim()],
    [{ mode: 'debate', cwd: `${app.home}/work/no-such-folder`, text: '없는 폴더' }, ko('err.folderMissing', { path: '' }).trim()],
    [{ mode: 'debate', seats: [{ cli: 'claude' }, { cli: 'nobody' }], text: '모르는 참가자' }, ko('err.unknownMemberNamed', { name: 'nobody' })],
  ]) {
    const r = await post(page, body);
    expect(r.status(), JSON.stringify(body)).toBe(400);
    expect((await r.json()).error).toContain(error);
  }
  expect(app.roomIds()).toEqual(before);
  expect(branches()).toEqual(wt);
  expect(app.aiCalls().filter(c => /폴더 없이|홈 밖|나가기|없는 폴더|모르는 참가자/.test(c.prompt))).toEqual([]);
});

test('새 채널: 등록하지 않은 모델과 노력 수준을 바로 골라 그것으로 시작하고, 다른 AI로도 바꾼다', async ({ page }) => {
  app.fakeState('models.json', { agy: ['gemini-helium-high\tGemini Helium (High)', 'gemini-helium-low\tGemini Helium (Low)'] });
  await gotoApp(page, app); const pick = page.locator('.mp'), seat = page.locator('#seatBtn0');
  await page.evaluate(cwd => openNew(cwd, 'solo'), app.proj('repo-one'));
  await seat.click(); await pick.locator('.mp-m', { hasText: 'Opus' }).click(); await pick.getByRole('radio', { name: ko('effort.high'), exact: true }).click(); // 고를 때마다 자리를 새로 그려도 창은 남는다
  await expect(seat).toContainText(new RegExp(`Opus.* · ${ko('effort.high')}`)); await expect(seat).toHaveAttribute('aria-expanded', 'true');
  await pick.getByRole('tab', { name: 'Antigravity' }).click(); await expect(pick.locator('.mp-f')).toBeHidden(); // 넘겨받을 대화가 없으니 넘긴다는 말도 없다
  await pick.locator('.mp-m', { hasText: 'Helium (High)' }).click(); await expect(page.locator('#newHead')).toContainText('Antigravity'); await expect(seat).toContainText('Gemini Helium (High)');
  await pick.getByRole('tab', { name: 'Claude' }).click(); await pick.locator('.mp-m', { hasText: 'Opus' }).click(); await pick.getByRole('radio', { name: ko('effort.high'), exact: true }).click();
  await page.keyboard.press('Escape'); await expect(pick).toHaveCount(0); await expect(seat).toBeFocused();
  const before = app.roomIds(); await page.locator('#create').click(); await expect.poll(() => app.roomIds().length).toBe(before.length + 1);
  const id = app.roomIds().find(i => !before.includes(i)); expect(app.state(id).members.map(m => [m.cli, m.model])).toEqual([['claude', 'opus@high']]);
  expect(app.rootJson('models.json').models.map(m => m.id)).toEqual(['claude:sonnet', 'claude:haiku']); // 고른다고 내 모델에 쌓이지 않는다
});

for (const key of ['Meta+Enter', 'Control+Enter']) test(`새 채널: ${key}로 하나만 만들고 글을 그대로 보낸다. Enter만 누르면 줄이 바뀌고, 만들 수 없으면 아무 일도 없다`, async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(async () => { openNew('', 'solo'); await loadFolders(); }); const text = page.locator('#newForm [name="text"]'), before = app.roomIds();
  await page.evaluate(() => setCwd('')); await text.fill('첫 줄'); await expect(page.locator('#create')).toBeDisabled(); await text.press(key); await expect(text).toBeFocused();
  await page.evaluate(cwd => setCwd(cwd), app.proj('repo-one')); await text.press('Enter'); await expect(text).toHaveValue('첫 줄\n'); expect(app.roomIds()).toEqual(before);
  await text.pressSequentially('둘째 줄');
  const cdp = await page.context().newCDPSession(page); await cdp.send('Input.imeSetComposition', { text: '봐', selectionStart: 1, selectionEnd: 1 }); // 마지막 글자가 아직 조합 중이다
  await page.keyboard.press(key); await expect.poll(() => app.roomIds().length).toBe(before.length + 1);
  await page.waitForTimeout(400); expect(app.roomIds().length).toBe(before.length + 1);
  await expect(page.locator('#log')).toContainText('둘째 줄봐');
});

test('새 채널: 버튼은 채팅으로 열고, 누르면 바로 만드는 중으로 바뀌며, 연결이 끊기면 글을 둔 채 되돌아온다', async ({ page }) => {
  await gotoApp(page, app); await page.locator('#newBtn').click(); await expect(page.locator('#modeSeg [data-mode="solo"]')).toHaveAttribute('aria-selected', 'true');
  const text = page.locator('#newForm [name="text"]'), btn = page.locator('#create'); await expect(btn.locator('kbd')).toBeVisible();
  await page.evaluate(() => setCwd('')); await text.fill('이어서'); await text.press('Meta+Enter'); await expect(page.locator('#whoNote')).toHaveClass(/nudge/);
  await page.evaluate(cwd => setCwd(cwd), app.proj('repo-one')); await expect(page.locator('#whoNote')).not.toHaveClass(/nudge/);
  let drop; const held = new Promise(r => { drop = r; }); let calls = 0;
  await page.route('**/api/rooms', async r => { if (r.request().method() !== 'POST') return r.fallback(); calls++; await held; await r.abort(); });
  await text.press('Meta+Enter'); await expect(btn).toHaveAttribute('aria-busy', ''); await expect(btn.locator('.spin')).toBeVisible();
  await page.evaluate(() => { renderSeats(); $('#newForm').requestSubmit(); }); await expect(btn).toBeDisabled(); expect(calls).toBe(1);
  drop(); await expect(page.locator('#newErr')).toHaveText(ko('common.netError')); await expect(btn).toBeEnabled(); await expect(btn).not.toHaveAttribute('aria-busy'); await expect(text).toHaveValue('이어서'); await expect(text).toBeFocused();
});
