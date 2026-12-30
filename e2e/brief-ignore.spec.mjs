// 브리핑에 표시할 채팅과 제외: 브리핑 줄·우클릭 메뉴·설정에서 빼고 되돌린다. 요약도 같은 설정을 따른다 (ui/app/ignore.js)
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago, watchErrors, overflowX, refreshNow } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 브리핑에서 제외하고 되돌린다`, async ({ page }) => {
  await page.setViewportSize(viewport); const errors = watchErrors(page), pc = viewport.width > 720, app = await launch({ projects: ['alpha-web', 'beta-api'] });
  try {
    const seed = (id, title, proj, min, seen) => app.seedRoom(id, { title, cwd: app.proj(proj), seen, state: { project: app.proj(proj) }, history: [{ kind: 'user', ts: ago(min * 6e4 + 5e3), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(min * 6e4), text: `${title} 끝났습니다.` }] });
    seed('new-a', '쿠폰 화면', 'alpha-web', 5); seed('new-b', '배너 정리', 'alpha-web', 6); seed('new-c', '결제 오류', 'beta-api', 7); seed('rest-a', '예전 문의', 'alpha-web', 300, ago(200 * 6e4));
    const row = id => page.locator(`#dashList .dr[data-id="${id}"]`), count = page.locator('#dashList [data-ignset]'), box = page.locator('#ignList .igr'), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) }), hq = async () => { await page.evaluate(() => { pickFilter('hq'); screen('list'); }); await refreshNow(page); };
    await gotoApp(page, app); await hq(); await expect(row('new-a')).toBeVisible(); await expect(row('rest-a')).toHaveCount(0); await expect(count).toHaveCount(0);
    // 채팅 하나: PC는 눈 아이콘, 폰은 메뉴. 폰에는 아이콘이 안 보인다
    const eye = page.locator('#dashList .hqr', { has: page.locator('.dr[data-id="new-b"]') }).locator('.ign');
    if (pc) { await expect(eye).toBeHidden(); await row('new-b').hover(); await expect(eye).toBeVisible(); await shot('hover'); await eye.click(); }
    else { await row('new-b').dispatchEvent('contextmenu', { clientX: 120, clientY: 200 }); await shot('menu'); await page.locator('.ctx [data-act="ignore"]').click(); }
    await expect(row('new-b')).toHaveCount(0); await expect(row('new-a')).toBeVisible(); await expect(count).toHaveText(ko('ign.count', { n: '1' })); await expect(page.locator('#chat')).toBeHidden();
    // 프로젝트째: 이름 줄 메뉴
    await page.locator('#dashList .hqh[data-n]', { hasText: 'beta-api' }).dispatchEvent('contextmenu', { clientX: 120, clientY: 200 }); await page.locator('.ctx button', { hasText: ko('act.ignore') }).click(); await expect(row('new-c')).toHaveCount(0); await expect(page.locator('#dashList')).not.toContainText('beta-api'); await expect(count).toHaveText(ko('ign.count', { n: '2' })); await shot('list');
    // 진행 중에는 그대로 나온다
    await page.evaluate(() => pickFilter('active')); await expect(row('new-b')).toBeVisible(); await expect(row('new-c')).toBeVisible(); await hq();
    // 요약: 표시하는 것만 골라져 있고, 제외한 것은 없다
    await page.locator('#hqBrief').evaluate(b => b.click()); const picks = page.locator('#briefBody input'); await expect(picks).toHaveCount(2); await expect(page.locator('#briefBody input:checked')).toHaveCount(1); await page.locator('#briefAll').click(); await expect(page.locator('#briefBody input:checked')).toHaveCount(2); await expect(page.locator('#briefAll')).toHaveText(ko('brief.allOff')); await shot('brief'); await page.locator('#briefAll').click(); await expect(page.locator('#briefGo')).toBeDisabled(); await page.locator('#briefClose').click();
    // 설정: 되돌리고, 여기서도 뺀다. 표시 범위를 바꾸면 대기 중도 나온다
    await count.click(); await expect(box).toHaveCount(2); await expect(box.nth(1)).toContainText('배너 정리'); await shot('set'); expect(await overflowX(page)).toBe(0);
    await box.nth(1).locator('button').click(); await expect(box).toHaveCount(1); await box.first().locator('button').click(); await expect(box).toHaveCount(0);
    await page.locator('#ignAdd').selectOption('c:new-a'); await expect(box).toHaveText(/쿠폰 화면/); await page.locator('#restSeg [data-rest="1"]').click(); await expect(page.locator('#restSeg [data-rest="1"]')).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Escape');
    await hq(); for (const id of ['new-b', 'new-c', 'rest-a']) await expect(row(id)).toBeVisible(); await expect(row('new-a')).toHaveCount(0); await page.reload(); await hq(); await expect(row('new-b')).toBeVisible(); await expect(row('new-a')).toHaveCount(0); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
