// 뒤처진 채팅의 받기 버튼: 누를 때만 받고, 충돌하면 받지 않으며, 자동으로 받는 것은 설정에서 켬·끔·개별 설정 중에 고른다 (ui/app/pull.js)
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago, watchErrors, overflowX, refreshNow } from './_server.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: ↓n을 눌러 받고, 충돌하면 AI에게 맡길지 고른다`, async ({ page }) => {
  await page.setViewportSize(viewport); const errors = watchErrors(page), app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), put = (f, t) => { writeFileSync(join(repo, f), t); app.git(repo, 'add', '-A'); app.git(repo, 'commit', '-q', '-m', `feat: ${f} 추가`); };
    mkdirSync(join(app.home, 'wt'), { recursive: true });
    const seed = (id, title) => { const path = join(app.home, 'wt', id), base = app.git(repo, 'rev-parse', 'HEAD').trim(); app.git(repo, 'worktree', 'add', '-q', '-b', `work/${id}`, path);
      app.seedRoom(id, { title, cwd: path, seen: Date.now(), state: { worktree: { repo, path, branch: `work/${id}`, base }, project: repo }, history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] }); return path; };
    const one = seed('r-one', '쿠폰 화면'), two = seed('r-two', '배너 정리'); writeFileSync(join(two, 'banner.js'), 'AI\n'); put('coupon.js', '1\n'); put('banner.js', '2\n');
    const head = d => app.git(d, 'rev-parse', 'HEAD').trim(), was = head(one), tip = head(repo), dlg = page.locator('#pullDlg'), down = id => page.locator(`#dashList [data-pull="${id}"]`);
    await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'alpha-web')); await expect(async () => { await refreshNow(page); await expect(down('r-one')).toHaveText('↓2', { timeout: 300 }); }).toPass({ timeout: 9000 });
    await down('r-one').click(); await expect(dlg).toBeVisible(); await expect(page.locator('#chat')).not.toHaveClass(/open/); await expect(dlg.locator('.m-crail li')).toHaveCount(2); await expect(page.locator('#pullAuto')).not.toBeChecked(); expect(head(one)).toBe(was);
    await page.screenshot({ path: test.info().outputPath('pull.png') }); expect(await overflowX(page)).toBe(0);
    await page.locator('#pullAuto').check(); await expect(page.locator('#pullAuto')).toBeEnabled(); await page.keyboard.press('Escape'); await expect(dlg).toBeHidden(); expect(head(one)).toBe(was);
    await down('r-one').click(); await expect(page.locator('#pullAuto')).toBeChecked(); await page.locator('#pullAuto').uncheck(); await page.locator('#pullGo').click(); await expect(dlg).toBeHidden(); expect(head(one)).toBe(tip);
    await refreshNow(page); await expect(down('r-one')).toHaveCount(0);
    await down('r-two').click(); await expect(dlg.locator('.pl-files li')).toHaveText(['banner.js']); await expect(page.locator('#pullGo')).toHaveText('AI에게 맡기기'); await page.screenshot({ path: test.info().outputPath('stuck.png') });
    expect([head(two), readFileSync(join(two, 'banner.js'), 'utf8')]).toEqual([was, 'AI\n']); await page.locator('#pullClose').click();
    const pick = async v => { await page.evaluate(() => openSet()); await page.locator('#setTab-look').click(); await page.locator(`#pullSeg [data-pullset="${v}"]`).click(); await expect(page.locator('#pullSeg [aria-pressed="true"]')).toHaveAttribute('data-pullset', String(v)); };
    for (const [v, shown] of [[1, false], [0, false], [2, true]]) { await pick(v); if (v === 1) { await page.locator('#pullSeg').scrollIntoViewIfNeeded(); await page.screenshot({ path: test.info().outputPath('set.png') }); expect(await overflowX(page)).toBe(0); }
      await page.evaluate(() => openPull('r-two')); await expect(dlg).toBeVisible(); await expect(page.locator('#pullAuto')).toBeVisible({ visible: shown }); if (v === 1) await page.screenshot({ path: test.info().outputPath('no-check.png') }); await page.locator('#pullClose').click(); }
    await page.evaluate(() => $('#setDlg').close());
    await page.evaluate(() => open('r-one')); await page.locator('#roomMore').click(); await page.getByRole('button', { name: '새 커밋 받기' }).click(); await expect(dlg).toContainText('받을 새 커밋이 없습니다'); await expect(page.locator('#pullGo')).toBeHidden(); await page.screenshot({ path: test.info().outputPath('none.png') });
    await page.locator('#pullClose').click(); await page.evaluate(() => openPull('r-two')); await page.locator('#pullGo').click(); await expect(dlg).toBeHidden();
    await expect.poll(() => readFileSync(join(app.root, 'r-two', 'history.jsonl'), 'utf8')).toContain('main 브랜치를 이 브랜치에 머지하고'); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
