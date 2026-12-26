// 프로젝트 화면의 채팅을 끌어서 순서 바꾸기: 옮긴 자리가 남고, 새 답이 와도 그대로고, 최근 순으로 되돌린다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';

const chat = (a, id, title, min) => a.seedRoom(id, { title, cwd: a.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'user', ts: ago(min * 6e4 + 5000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(min * 6e4), text: `${title} 답` }] });
const seed = a => { chat(a, 'r-a', '가', 1); chat(a, 'r-b', '나', 2); chat(a, 'r-c', '다', 3); };
const order = page => page.locator('#dashList .talks .dr').evaluateAll(l => l.map(x => x.dataset.id).join(' '));
const goProj = async (page, app) => { await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'alpha-web')); await expect(page.locator('#dashList .talks .dr')).toHaveCount(3); };

test('마우스로 끌어 옮기면 그 자리에 남고 대화는 열리지 않는다. 새 답이 와도 그대로, 새 채팅은 맨 위, 단추로 최근 순', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed });
  try {
    await goProj(page, app); expect(await order(page)).toBe('r-a r-b r-c'); await expect(page.locator('[data-byrecent]')).toHaveCount(0);
    const from = await page.locator('.dr[data-id="r-c"] .tt').boundingBox(), to = await page.locator('.dr[data-id="r-a"]').boundingBox();
    await page.mouse.move(from.x + 5, from.y + 8); await page.mouse.down(); await page.mouse.move(from.x + 5, from.y - 20, { steps: 4 }); await page.evaluate(() => refresh()); await expect(page.locator('.sortable-fallback')).toHaveCount(1); await page.mouse.move(to.x + 40, to.y + 4, { steps: 12 }); await page.waitForTimeout(200); await page.mouse.up();
    await expect.poll(() => order(page)).toBe('r-c r-a r-b'); expect(['r-a', 'r-b', 'r-c']).not.toContain(await page.evaluate(() => current)); /* 오른쪽은 코치 그대로다 */ await expect.poll(() => app.rootJson('tags.json')?.orders).toEqual({ 'alpha-web': ['r-c', 'r-a', 'r-b'] });
    app.appendHistory('r-b', { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, ts: Date.now(), text: '새 답' }); await page.evaluate(() => refresh()); await expect(page.locator('.dr[data-id="r-b"]')).toContainText('새 답'); expect(await order(page)).toBe('r-c r-a r-b');
    chat(app, 'r-d', '라', 9); await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'alpha-web')); await expect.poll(() => order(page)).toBe('r-d r-c r-a r-b');
    await page.locator('.dr[data-id="r-c"]').click(); await expect.poll(() => page.evaluate(() => current)).toBe('r-c'); // 누르면 전처럼 열린다
    await page.locator('[data-byrecent]').click(); await expect.poll(() => order(page)).toBe('r-b r-a r-c r-d'); await expect(page.locator('[data-byrecent]')).toHaveCount(0); await expect.poll(() => app.rootJson('tags.json').orders).toEqual({}); // 화면이 먼저 바뀌고 저장은 그 뒤다
  } finally { await app.stop(); }
});
test('키보드 Alt+↑/↓로도 옮기고, 고른 줄이 그대로 남는다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed });
  try {
    await goProj(page, app); await page.locator('.dr[data-id="r-a"]').focus(); await page.keyboard.press('Alt+ArrowDown'); await expect.poll(() => order(page)).toBe('r-b r-a r-c'); await page.keyboard.press('Alt+ArrowDown'); await expect.poll(() => order(page)).toBe('r-b r-c r-a'); await page.keyboard.press('Alt+ArrowDown'); await page.keyboard.press('Alt+ArrowUp'); await expect.poll(() => order(page)).toBe('r-b r-a r-c');
  } finally { await app.stop(); }
});
test.describe('폰', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('꾹 누른 뒤 끌면 옮기고, 그냥 밀면 옮기지 않고, 누른 채 가만히 있으면 메뉴가 뜬다', async ({ page }) => {
    const app = await launch({ projects: ['alpha-web'], seed });
    try {
      await goProj(page, app); const cdp = await page.context().newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const mid = async id => { const b = await page.locator(`.dr[data-id="${id}"]`).boundingBox(); return [b.x + 120, b.y + b.height / 2]; }, slide = async (x, y0, y1) => { for (let i = 1; i <= 12; i++) { await touch('touchMove', x, y0 + (y1 - y0) * i / 12); await page.waitForTimeout(16); } };
      let [x, y] = await mid('r-c'), [, top] = await mid('r-a');
      await touch('touchStart', x, y); await slide(x, y, top); await touch('touchEnd'); expect(await order(page)).toBe('r-a r-b r-c');
      [x, y] = await mid('r-c'); [, top] = await mid('r-a'); await touch('touchStart', x, y); await page.waitForTimeout(380); await slide(x, y, top - 20); await page.waitForTimeout(200); await touch('touchEnd');
      await expect.poll(() => order(page)).toBe('r-c r-a r-b'); await expect(page.locator('.ctx')).toHaveCount(0); expect(await page.evaluate(() => current)).toBeFalsy();
      [x, y] = await mid('r-b'); await touch('touchStart', x, y); await page.waitForTimeout(700); expect(await page.evaluate(() => !!ctxMenu)).toBe(true); await touch('touchEnd'); expect(await order(page)).toBe('r-c r-a r-b');
    } finally { await app.stop(); }
  });
});
