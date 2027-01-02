// 프로젝트 화면의 코드 탭에 있는 워크트리: 열린 채팅이 없는 것과 쓰는 것을 나누고, 남은 변경이 보이고, 채팅 열기를 누르면 그 폴더에서 바로 일하는 채널이 생긴다
import { test, expect } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 탭을 누르고, 그 폴더에서 채팅을 연다`, async ({ page }) => {
  await page.setViewportSize(viewport);
  const app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), wt = n => join(app.home, 'wt', n), add = (n, b) => app.git(repo, 'worktree', 'add', '-q', '-b', b, wt(n));
    app.git(repo, 'commit', '-q', '--allow-empty', '-m', 'x'); add('one', 'feat/one'); add('two', 'fix/two'); add('talk', 'feat/talk'); writeFileSync(join(wt('two'), 'a.txt'), '1');
    app.seedRoom('r-a', { title: '메인', cwd: repo, seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    app.seedRoom('r-b', { title: '워크트리', cwd: wt('talk'), seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    const go = () => page.evaluate(() => pickFilter(null, 'alpha-web')), tab = page.locator('[data-ptab="code"]'), again = () => page.evaluate(() => { IDLE.clear(); return refresh(); }), box = page.locator('#dashList [data-codeidle]'), used = page.locator('#dashList [data-codeused]');
    await gotoApp(page, app); await go(); await expect(tab).toBeVisible(); await expect(box.locator('li')).toHaveCount(0);
    await expect(page.locator('#dashList .talks .dr')).toHaveCount(2); // 워크트리에서 하는 대화도 원래 프로젝트에 묶인다
    await tab.click(); await expect(box.locator('li')).toHaveCount(2); await expect(used.locator('li')).toHaveCount(1); await expect(used.locator('li')).toContainText('feat/talk'); await expect(box.locator('li').first()).toContainText('fix/two'); await expect(box.locator('li').first()).toHaveAttribute('data-files', '1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.evaluate(() => refresh()); await expect(box.locator('li')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('open.png') });
    await box.locator('li').first().locator('[data-wtopen]').click(); await expect(page.locator('#newForm')).toBeVisible(); await page.screenshot({ path: test.info().outputPath('new.png') });
    await page.locator('#newForm [name="text"]').fill('이어서 해줘'); await page.locator('#create').click(); await expect(page.locator('#log')).toContainText('번째 답입니다', { timeout: 15000 });
    const id = await page.evaluate(() => current), st = app.state(id); expect([st.cwd, st.worktree ?? null, st.mode]).toEqual([wt('two'), null, 'solo']); expect(app.git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(4); expect(app.git(wt('two'), 'status', '--porcelain')).toContain('a.txt');
    await go(); await again(); await page.locator('[data-ptab="chat"]').click(); await expect(page.locator(`#dashList .talks .dr[data-id="${id}"]`)).toContainText('fix/two');
    await tab.click(); await expect(box.locator('li')).toHaveCount(1); await box.locator('[data-wtdel]').click(); await expect(page.locator('dialog[open]')).toBeVisible(); await page.screenshot({ path: test.info().outputPath('del.png') }); await page.locator('dialog[open] button').last().click(); await expect(box.locator('li')).toHaveCount(0); expect(existsSync(wt('one'))).toBe(false); expect(app.git(repo, 'branch', '--list', 'feat/one')).toContain('feat/one');
    await expect(used.locator('li')).toHaveCount(2); await used.locator('li', { hasText: 'feat/talk' }).locator('[data-codetalk]').click(); await expect.poll(() => page.evaluate(() => current)).toBe('r-b'); // 쓰는 워크트리는 그 채팅을 연다
  } finally { await app.stop(); }
});
