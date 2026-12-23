// 프로젝트 화면의 "열린 채팅 없는 워크트리": 맨 아래에 접혀 있고, 펼치면 남은 변경이 보이고, 채팅 열기를 누르면 그 폴더에서 바로 일하는 채널이 생긴다
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 펼치고, 그 폴더에서 채팅을 연다`, async ({ page }) => {
  await page.setViewportSize(viewport);
  const app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), wt = n => join(app.home, 'wt', n), add = (n, b) => app.git(repo, 'worktree', 'add', '-q', '-b', b, wt(n));
    app.git(repo, 'commit', '-q', '--allow-empty', '-m', 'x'); add('one', 'feat/one'); add('two', 'fix/two'); add('talk', 'feat/talk'); writeFileSync(join(wt('two'), 'a.txt'), '1');
    app.seedRoom('r-a', { title: '메인', cwd: repo, seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    app.seedRoom('r-b', { title: '워크트리', cwd: wt('talk'), seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    const go = () => page.evaluate(() => pickFilter(null, 'alpha-web')), again = () => page.evaluate(() => { IDLE.clear(); return refresh(); }), box = page.locator('#dashList .idle');
    await gotoApp(page, app); await go(); await expect(box.locator('.sectog')).toHaveText('열린 채팅 없는 워크트리 · 2'); await expect(box.locator('li')).toHaveCount(0); await expect(page.locator('#dashList > .dsec').last()).toHaveClass(/idle/);
    await expect(page.locator('#dashList .talks .dr')).toHaveCount(2); // 워크트리에서 하는 대화도 원래 프로젝트에 묶인다
    await box.locator('.sectog').click(); await expect(box.locator('li')).toHaveCount(2); await expect(box.locator('li').first()).toContainText('fix/two'); await expect(box.locator('li').first()).toContainText('커밋 안 한 파일 1개');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.evaluate(() => refresh()); await expect(box.locator('li')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('open.png') });
    await box.locator('li').first().getByRole('button').click(); await expect(page.locator('#whoNote')).toContainText('새 워크트리를 만들지 않고'); await page.screenshot({ path: test.info().outputPath('new.png') });
    await page.locator('#newForm [name="text"]').fill('이어서 해줘'); await page.locator('#create').click(); await expect(page.locator('#log')).toContainText('번째 답입니다', { timeout: 15000 });
    const id = await page.evaluate(() => current), st = app.state(id); expect([st.cwd, st.worktree ?? null, st.mode]).toEqual([wt('two'), null, 'solo']); expect(app.git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(4); expect(app.git(wt('two'), 'status', '--porcelain')).toContain('a.txt');
    await go(); await again(); await expect(page.locator(`#dashList .talks .dr[data-id="${id}"]`)).toContainText('fix/two'); await expect(box.locator('.sectog')).toHaveText('열린 채팅 없는 워크트리 · 1');
  } finally { await app.stop(); }
});
