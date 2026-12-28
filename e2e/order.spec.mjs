// 프로젝트 화면의 채팅 순서: 늘 최근 순이고 고정한 것만 위에 남는다. 끌어서 옮기지 않는다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';

const chat = (a, id, title, min) => a.seedRoom(id, { title, cwd: a.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'user', ts: ago(min * 6e4 + 5000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(min * 6e4), text: `${title} 답` }] });
const seed = a => { chat(a, 'r-a', '가', 1); chat(a, 'r-b', '나', 2); chat(a, 'r-c', '다', 3); };
const order = page => page.locator('#dashList .talks .dr').evaluateAll(l => l.map(x => x.dataset.id).join(' '));
const goProj = async (page, app) => { await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'alpha-web')); await expect(page.locator('#dashList .talks .dr')).toHaveCount(3); };

test('새 답이 온 채팅이 위로 오고, 고정한 채팅은 그보다 위다. 끌어도 옮겨지지 않는다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed });
  try {
    await goProj(page, app); expect(await order(page)).toBe('r-a r-b r-c');
    const from = await page.locator('.dr[data-id="r-c"] .tt').boundingBox(), to = await page.locator('.dr[data-id="r-a"]').boundingBox();
    await page.mouse.move(from.x + 5, from.y + 8); await page.mouse.down(); await page.mouse.move(to.x + 40, to.y + 4, { steps: 12 }); await page.mouse.up(); expect(await order(page)).toBe('r-a r-b r-c');
    app.appendHistory('r-c', { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, ts: Date.now(), text: '새 답' }); await page.evaluate(() => refresh()); await expect.poll(() => order(page)).toBe('r-c r-a r-b');
    await page.evaluate(() => { togglePin('r-b'); lastDashHtml = ''; renderDash(); }); await expect.poll(() => order(page)).toBe('r-b r-c r-a');
  } finally { await app.stop(); }
});
test.describe('폰', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('꾹 누르면 메뉴가 뜬다', async ({ page }) => {
    const app = await launch({ projects: ['alpha-web'], seed });
    try {
      await goProj(page, app); const cdp = await page.context().newCDPSession(page), b = await page.locator('.dr[data-id="r-b"]').boundingBox();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 120, y: b.y + b.height / 2 }] }); await page.waitForTimeout(700); expect(await page.evaluate(() => !!ctxMenu)).toBe(true); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await app.stop(); }
  });
});
