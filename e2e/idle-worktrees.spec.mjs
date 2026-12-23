// 프로젝트 화면의 "열린 채팅 없는 워크트리": 접힌 한 줄로 알리고, 펼치면 남은 변경이 보이고, 닫으면 새로 생길 때까지 안 뜬다
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 알리고, 펼치고, 닫고, 다시 본다`, async ({ page }) => {
  await page.setViewportSize(viewport);
  const app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), wt = n => join(app.home, 'wt', n), add = (n, b) => app.git(repo, 'worktree', 'add', '-q', '-b', b, wt(n));
    app.git(repo, 'commit', '-q', '--allow-empty', '-m', 'x'); add('one', 'feat/one'); add('two', 'fix/two'); add('talk', 'feat/talk'); writeFileSync(join(wt('two'), 'a.txt'), '1');
    app.seedRoom('r-a', { title: '메인', cwd: repo, seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    app.seedRoom('r-b', { title: '워크트리', cwd: wt('talk'), seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] });
    const go = () => page.evaluate(() => pickFilter(null, 'alpha-web')), again = () => page.evaluate(() => { IDLE.clear(); return refresh(); }), box = page.locator('#dashList .idle');
    await gotoApp(page, app); await go(); await expect(box.locator('.sectog')).toHaveText('열린 채팅 없는 워크트리 2개'); await expect(box.locator('li')).toHaveCount(0);
    await box.locator('.sectog').click(); await expect(box.locator('li')).toHaveCount(2); await expect(box.locator('li').first()).toContainText('fix/two'); await expect(box.locator('li').first()).toContainText('커밋 안 한 파일 1개'); await expect(box.locator('li').last()).toContainText('변경 없음');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.evaluate(() => refresh()); await expect(box.locator('li')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('open.png') });
    await box.locator('[data-wtoff]').click(); await expect(box).toHaveCount(0); await again(); await gotoApp(page, app); await go(); await page.waitForTimeout(500); await expect(box).toHaveCount(0);
    writeFileSync(join(wt('one'), 'b.txt'), '1'); await again(); await expect(box.locator('li').first()).toContainText('feat/one'); // 닫아 둔 것에 변경이 생기면 다시 뜬다
    await box.locator('[data-wtoff]').click(); await expect(box).toHaveCount(0); await page.locator('#projects [data-p="alpha-web"]').dispatchEvent('contextmenu', { clientX: 60, clientY: 300, bubbles: true }); await page.locator('.ctx button', { hasText: '워크트리 보기' }).click(); await expect(box).toHaveCount(1);
  } finally { await app.stop(); }
});
