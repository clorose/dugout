// 프로젝트 화면의 코치: 누르면 AI를 부르지 않고 뜨고, 채팅의 상황을 알고 답하고, 맡긴 일은 앞의 채팅이 끝난 뒤 다음 채팅에 넘어간다
import { test, expect } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';
import { t } from '../lib/i18n.mjs';

const talk = (a, q, t = 60000) => [{ kind: 'user', ts: ago(t + 5000), text: q }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(t), text: a }];
const start = () => launch({ projects: ['moon-farm'], gitProjects: ['moon-farm'], seed(a) {
  const cwd = a.proj('moon-farm'); a.git(cwd, 'commit', '-q', '--allow-empty', '-m', 'x'); a.git(cwd, 'worktree', 'add', '-q', '-b', 'feat/fishing', join(a.home, 'wt', 'fishing'));
  a.seedRoom('r-model', { title: '작물 모델 깎기', cwd, seen: Date.now(), state: { timeout: 60 }, members: [{ id: 'codex', cli: 'codex', label: 'Codex' }], history: talk('당근 모델을 만들었습니다.', '당근 모델 만들어 줘', 60000).map(e => e.id ? { ...e, id: 'codex', label: 'Codex' } : e) });
  a.seedRoom('r-field', { title: '밭 심기와 수확', cwd, seen: Date.now(), state: { timeout: 60 }, history: talk('심기까지 됐습니다. 수확은 모델이 있어야 합니다.', '심고 거두게 해 줘', 120000) });
  a.seedRoom('r-music', { title: '농장 배경 음악', cwd, seen: Date.now(), history: talk('아침과 밤 두 곡을 골랐습니다. 어느 쪽으로 할까요?', '음악 골라 줘', 700000) });
} });
const shot = (page, n) => page.screenshot({ path: test.info().outputPath(`${n}.png`) });
const ko = (key, params) => t('ko', key, params); // AI에게 가는 말은 번역 파일에서 불러온다. 문구를 고쳐도 테스트가 깨지지 않는다
const onCoach = page => expect.poll(() => page.evaluate(() => isCoach(current))).toBe(true); // 오른쪽에 코치가 열려 있다
const go = async (page, app) => { await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'moon-farm')); };

test('프로젝트를 누르면 코치가 먼저 나온다. AI는 부르지 않고, 탭으로 서버와 워크트리를 본다', async ({ page }) => {
  const app = await start(); try {
    await page.setViewportSize({ width: 1440, height: 900 }); await go(page, app);
    await onCoach(page); await expect(page.locator('#title')).toContainText('moon-farm');
    await expect(page.locator('#log .cempty')).toBeVisible(); await expect(page.locator('[data-coach]')).toHaveClass(/sel/); await expect(page.locator('[data-coach]')).toHaveAttribute('data-asks', '1');
    await expect(page.locator('.dsec.talks .dr')).toHaveCount(3); await expect(page.locator('.dsec.talks .no')).toHaveText(['1', '2', '3']); await expect(page.locator('[data-ptab="tree"]')).toHaveAttribute('data-n', '1');
    await expect(page.locator('#roomPerm')).toBeHidden(); await expect(page.locator('#roomMore')).toHaveCount(0); await shot(page, 'coach');
    await page.locator('[data-ptab="tree"]').click(); await expect(page.locator('.plist li')).toContainText('feat/fishing'); await shot(page, 'trees');
    await page.locator('[data-ptab="server"]').click(); await expect(page.locator('.plist [data-addsrv]')).toBeVisible(); await shot(page, 'servers');
    await page.locator('[data-ptab="chat"]').click(); await page.locator('.dr[data-id="r-music"]').click(); await expect(page.locator('#title')).toContainText('농장 배경 음악'); await expect(page.locator('[data-coach]')).not.toHaveClass(/sel/);
    await page.locator('#chat [data-pane-close]').click(); await onCoach(page); // 닫으면 코치로 돌아온다
    // 코치는 채팅이 아니다: 목록·브리핑·검색에 없다
    const d = await page.evaluate(() => api('/api/dashboard').then(r => r.json())); expect(JSON.stringify([d.waiting, d.recent, d.working, d.hq])).not.toContain(d.coaches['moon-farm'].id);
    expect(app.aiCalls()).toHaveLength(0);
  } finally { await app.stop(); }
});

test('맡겨 둔 일: 앞의 채팅이 끝나면 코치가 깨어나 다음 채팅에 시킨다. 기다리는 동안은 AI를 부르지 않는다', async ({ page }) => {
  test.setTimeout(60000);
  const app = await start(); try {
    writeFileSync(join(app.base, 'fake', 'hold'), '');
    app.fakeState('rules.json', [
      { match: '모델 끝나면', reply: '네. [작물 모델 깎기](talk:r-model)가 끝나면 시키겠습니다.\n[[wait: r-model | 밭 심기와 수확에 수확 만들기를 시키기]]' },
      { match: ko('watch.doneMsg', { title: '작물 모델 깎기' }), reply: '모델이 끝나서 [밭 심기와 수확](talk:r-field)에 시켰습니다.\n[[tell: r-field | 작물 모델이 들어왔습니다. 수확을 만들어 주세요.]]\n[[done: r-model]]' },
      { tool: 'codex', match: '호박도', hold: 'hold', reply: '호박까지 만들었습니다.' },
      { match: '수확을 만들어 주세요', reply: '수확을 만들었습니다.' },
    ]);
    await page.setViewportSize({ width: 1440, height: 900 }); await go(page, app); await onCoach(page);
    await page.evaluate(() => api('/api/rooms/r-model/message', { json: { text: '호박도 만들어 줘' } }));
    await expect(page.locator('.dr.working[data-id="r-model"]')).toBeVisible({ timeout: 10000 });
    await page.locator('#input').fill('모델 끝나면 수확 이어서 만들게 해'); await page.locator('#send').click();
    const step = page.locator('#roomW .step'); await expect(step).toContainText('밭 심기와 수확에 수확 만들기를 시키기', { timeout: 15000 }); await expect(step.locator('[data-talk]')).toHaveAttribute('data-talk', 'r-model'); await expect(step).toHaveAttribute('data-st', 'waiting');
    const asked = app.aiCalls().find(c => c.prompt.includes('모델 끝나면')); expect(asked.prompt).toContain(ko('coach.now')); expect(asked.prompt).toContain('[[commit: all]]'); expect(asked.prompt).not.toContain(ko('dbt.newRules')); expect(asked.prompt).toContain(`1. 작물 모델 깎기 · Codex · ${ko('coach.st.working')} | ID: r-model`); expect(asked.prompt).not.toContain('심기까지 됐습니다'); expect(asked.prompt).not.toContain('feat/fishing');
    await expect(page.locator('[data-coach]')).toHaveAttribute('data-asks', '1');
    const n = app.aiCalls().length; await page.waitForTimeout(4000); expect(app.aiCalls()).toHaveLength(n); await expect(step).toHaveCount(1); await shot(page, 'waiting'); // 기다리는 동안 AI를 부르지 않는다
    rmSync(join(app.base, 'fake', 'hold'));
    await expect(page.locator('#log')).toContainText('에 시켰습니다', { timeout: 20000 }); await expect(page.locator('.cnote summary')).toContainText('작물 모델 깎기'); await expect(page.locator('#log .m.me')).toHaveCount(1); expect(app.aiCalls().some(c => c.prompt.includes(ko('watch.doneMsg', { title: '작물 모델 깎기' })) && c.prompt.includes('호박까지 만들었습니다.'))).toBe(true); await expect(step).toHaveCount(0);
    await expect.poll(() => app.aiCalls().filter(c => c.prompt.includes('수확을 만들어 주세요')).length, { timeout: 15000 }).toBeGreaterThan(0); await shot(page, 'done');
    await page.locator('#log .tlk', { hasText: '밭 심기와 수확' }).click(); await expect(page.locator('#title')).toContainText('밭 심기와 수확'); await expect(page.locator('#log')).toContainText('수확을 만들었습니다.', { timeout: 15000 });
  } finally { await app.stop(); }
});

test('커밋 시키기: 남은 작업이 있는 채팅만 위에 나오고, 거기에만 시키고, 됐는지 lycao가 확인해 적는다', async ({ page }) => {
  test.setTimeout(60000);
  const app = await launch({ projects: ['moon-farm'], gitProjects: ['moon-farm'], seed(a) {
    const cwd = a.proj('moon-farm'); a.git(cwd, 'commit', '-q', '--allow-empty', '-m', 'x');
    for (const [id, title, dirty] of [['r-model', '작물 모델 깎기', 1], ['r-field', '밭 심기와 수확', 0]]) { const path = join(a.home, 'wt', id); a.git(cwd, 'worktree', 'add', '-q', '-b', id, path); if (dirty) writeFileSync(join(path, 'pumpkin.txt'), 'x'); a.seedRoom(id, { title, cwd: path, seen: Date.now(), state: { timeout: 60 }, history: talk('했습니다.', '해 줘') }); }
  } }); try {
    app.fakeState('rules.json', [
      { match: '어디까지', reply: '[[look: replies]]' }, { match: ko('coach.looked'), reply: '둘 다 답을 마쳤습니다.' },
      { match: '커밋시켜', reply: '남은 작업이 있는 채팅에 시킵니다.\n[[commit: all]]' }, { match: ko('commit.doMerge', { into: 'main' }), reply: '덜 끝나서 그대로 두었습니다.' }, { match: '이제 해', reply: '합쳤습니다.' }]);
    await page.setViewportSize({ width: 1440, height: 900 }); await go(page, app); const w = page.locator('#roomW'), rows = w.locator('.step');
    await expect(rows).toHaveCount(1); await expect(rows.locator('[data-talk]')).toHaveAttribute('data-talk', 'r-model'); await expect(rows).toHaveAttribute('data-files', '1'); expect(app.aiCalls()).toHaveLength(0); await shot(page, 'left');
    const told = id => app.aiCalls().filter(c => c.prompt.includes(ko('commit.doMerge', { into: 'main' })) && c.cwd?.includes(id)).length, coachTurns = () => app.aiCalls().filter(c => c.cwd?.endsWith('/moon-farm')).length; // 채팅은 워크트리에서, 코치는 원래 폴더에서 돈다
    const say = async t => { await page.locator('#input').fill(t); await page.locator('#send').click(); };
    await say('어디까지 됐어?'); await expect(page.locator('#log')).toContainText('둘 다 답을 마쳤습니다', { timeout: 15000 }); await expect(page.locator('#log')).not.toContainText('look'); await expect(page.locator('#log')).not.toContainText(ko('coach.looked'));
    await say('커밋 안 한 애들 커밋시켜'); await expect.poll(() => told('r-model'), { timeout: 15000 }).toBe(1);
    await expect(page.locator('#log .chk.no')).toHaveAttribute('data-talk', 'r-model', { timeout: 20000 }); await expect(w.locator('.step[data-st="doing"]')).toHaveCount(1); await shot(page, 'still');
    const wt = join(app.home, 'wt', 'r-model'), n = coachTurns(); expect(n).toBeGreaterThan(0); app.git(wt, 'add', '-A'); app.git(wt, 'commit', '-q', '-m', 'feat: 호박'); app.git(app.proj('moon-farm'), 'merge', '-q', 'r-model');
    await page.evaluate(() => api('/api/rooms/r-model/message', { json: { text: '이제 해' } }));
    await expect(page.locator('#log .chk:not(.no)')).toHaveAttribute('data-talk', 'r-model', { timeout: 20000 }); await expect(w.locator('.cdone')).toBeVisible({ timeout: 8000 }); await expect(rows).toHaveCount(0); expect(coachTurns()).toBe(n); await shot(page, 'done');
    expect(told('r-field')).toBe(0);
    await page.locator('#log .chk:not(.no)').click(); await expect(page.locator('#title')).toContainText('작물 모델 깎기');
  } finally { await app.stop(); }
});

test('폰: 목록에서 코치를 눌러야 넘어가고, 뒤로 가면 목록이다', async ({ page }) => {
  const app = await start(); try {
    await page.setViewportSize({ width: 390, height: 844 }); await go(page, app);
    await expect(page.locator('[data-coach]')).toBeVisible(); await expect(page.locator('#chat')).toBeHidden(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await shot(page, 'phone-list');
    await page.locator('[data-coach]').click(); await onCoach(page); await expect(page.locator('#input')).toBeVisible(); await shot(page, 'phone-coach');
    await page.locator('#back').click(); await expect(page.locator('[data-coach]')).toBeVisible();
  } finally { await app.stop(); }
});
