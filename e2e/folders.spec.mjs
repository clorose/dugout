// 프로젝트 폴더 등록: 처음 쓰는 사람이 화면에서 폴더를 등록하고 그 안의 프로젝트를 고른다. 1440px·390px
import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

for (const width of [1440, 390]) test(`${width}px: 등록 전에는 안내만 보이고, 등록하면 안쪽 저장소까지 찾고, 해제하면 빠진다`, async ({ page }, info) => {
  const app = await launch({ projects: ['alpha'], register: false, seed: a => { mkdirSync(join(a.work, 'team', 'deep-repo', '.git'), { recursive: true }); mkdirSync(join(a.home, 'Documents', 'x'), { recursive: true }); } });
  try {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(app.url);
    if (width < 721) await page.locator('#listBack').click();
    await page.locator('#projAddBtn').click();
    const dlg = page.locator('#cwdDlg'), root = page.locator('#fRoots');
    if (width < 721) await root.getByText(ko('cwd.reg')).click();
    else { await expect(dlg).toContainText(koRe('cwd.regEmpty')); await page.screenshot({ path: info.outputPath('empty.png') }); await page.locator('#fList [data-reg]').click(); }
    await expect(dlg).toContainText(ko('cwd.regTitle'));
    await expect(page.locator('[data-regthis]')).toBeDisabled();
    await page.locator('#fList [data-sel="~/work"]').click();
    await page.screenshot({ path: info.outputPath('pick.png') });
    await page.locator('[data-regthis]').click();
    await expect(page.locator('#fList [data-sel="~/work/alpha"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath('done.png') });
    expect(readFileSync(join(app.root, '.env'), 'utf8')).toMatch(/^LYCAO_PROJECTS=~\/work$/m);
    // 이름으로 거르면 더 안쪽의 저장소도 나온다
    await page.locator('#cwdQ').fill('deep-repo');
    await expect(page.locator('#fList [data-sel="~/work/team/deep-repo"]')).toBeVisible();
    await page.locator('#cwdQ').fill('');
    await page.locator('#tidyBtn').click();
    await page.screenshot({ path: info.outputPath('tidy.png') });
    await page.locator('[data-unreg="~/work"]').click();
    await expect(root.getByText('work')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await app.stop(); }
});
