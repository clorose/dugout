// 채팅 탭 옮기기: 마우스는 바로, 손가락은 꾹 누른 뒤 끈다. 키보드는 Alt+←/→
import { test, expect } from '@playwright/test';
import { launch, gotoApp, watchErrors, ago } from './_server.mjs';

const T = ['로그인 고치기', '디자인 시안', '배포 준비', '문서 정리', '검색 속도', '알림 버그'], ID = i => `t-${i}`;
const seed = a => T.forEach((title, i) => a.seedRoom(ID(i), { title, cwd: a.proj('garden'), seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: `${title} 답` }] }));
const order = page => page.locator('#tabRow .tab').evaluateAll(l => l.map(e => e.dataset.tab.slice(2)).join('')), kept = page => page.evaluate(() => JSON.parse(localStorage.getItem('dugout:tabs')).map(t => t.id.slice(2)).join(''));
const mid = async (page, i) => { const b = await page.locator(`#tabRow .tab[data-tab="${ID(i)}"]`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b.width]; };
const start = async (page, app, n) => { await gotoApp(page, app); await page.evaluate(n => { for (let i = 0; i < n; i++) open(`t-${i}`); }, n); await expect(page.locator('#tabRow .tab')).toHaveCount(n); };
const shot = (page, name) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${name}.png` });

test('마우스로 끌면 옮겨지고, 보던 채팅과 쓰던 글은 그대로고, 새로고침해도 남는다', async ({ page }) => {
  const app = await launch({ projects: ['garden'], seed }), errors = watchErrors(page);
  try {
    await start(page, app, 5); await page.locator('#input').fill('쓰던 글'); const [x, y, w] = await mid(page, 0), [to] = await mid(page, 2);
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 20, y, { steps: 4 }); await page.evaluate(() => refresh()); await expect(page.locator('.tab.sortable-fallback')).toHaveCount(1); await page.mouse.move(to + w / 3, y + 3, { steps: 14 }); await page.waitForTimeout(200); await shot(page, 'tabmove-1440'); await page.mouse.up();
    await expect.poll(() => order(page)).toBe('12034'); expect(await kept(page)).toBe('12034'); expect(await page.evaluate(() => current)).toBe('t-4'); await expect(page.locator('#input')).toHaveValue('쓰던 글'); await expect(page.locator('.sortable-fallback')).toHaveCount(0);
    await page.evaluate(() => refresh()); expect(await order(page)).toBe('12034'); await page.locator('.tab[data-tab="t-0"] .tgo').click(); await expect.poll(() => page.evaluate(() => current)).toBe('t-0'); // 누르면 전처럼 열린다
    await page.locator('.tab[data-tab="t-0"] .tcl').click(); await expect.poll(() => order(page)).toBe('1234'); // ×도 그대로다
    await page.reload(); await expect.poll(() => order(page)).toBe('1234');
    // 키보드
    await page.locator('.tab[data-tab="t-1"] .tgo').focus(); await page.keyboard.press('Alt+ArrowRight'); await expect.poll(() => order(page)).toBe('2134'); await expect(page.locator('.tab[data-tab="t-1"] .tgo')).toBeFocused(); await page.keyboard.press('Alt+ArrowLeft'); await page.keyboard.press('Alt+ArrowLeft'); expect(await order(page)).toBe('1234');
    await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+ArrowRight'); expect(await order(page)).toBe('2341'); expect(await kept(page)).toBe('2341'); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
test('잠깐 끊겨 감춰 둔 탭은 옮겨도 사라지지 않고 제자리에 있는다', async ({ page }) => {
  const app = await launch({ projects: ['garden'], seed });
  try {
    await start(page, app, 3); expect(await page.evaluate(() => { TABS.splice(1, 0, { id: 'cc:gone', s: 1, gone: Date.now() }); moveTab('t-2', 't-0'); return TABS.map(t => t.id).join(' '); })).toBe('t-2 t-0 cc:gone t-1');
  } finally { await app.stop(); }
});
test.describe('폰', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('꾹 누른 뒤 끌면 옮겨지고 끝에서는 줄이 넘어간다. 그냥 밀면 줄만 넘어가고, 짧게 누르면 열린다', async ({ page }) => {
    const app = await launch({ projects: ['garden'], seed });
    try {
      await start(page, app, 6); const cdp = await page.context().newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), left = () => page.locator('#tabRow').evaluate(b => b.scrollLeft);
      const slide = async (a, b, y) => { for (let i = 1; i <= 12; i++) { await touch('touchMove', a + (b - a) * i / 12, y); await page.waitForTimeout(16); } };
      await page.locator('#tabRow').evaluate(b => { b.scrollLeft = 0; }); await page.waitForTimeout(100);
      // 그냥 민다
      let [x, y] = await mid(page, 1); await touch('touchStart', x, y); await slide(x, x - 120, y); await touch('touchEnd'); await page.waitForTimeout(400); expect(await order(page)).toBe('012345'); expect(await left()).toBeGreaterThan(40);
      await page.locator('#tabRow').evaluate(b => { b.scrollLeft = 0; }); await page.waitForTimeout(100);
      // 꾹 누른 뒤 끈다
      [x, y] = await mid(page, 0); const [to] = await mid(page, 1); await touch('touchStart', x, y); await page.waitForTimeout(400); await shot(page, 'tabmove-390-hold'); await slide(x, to + 30, y); await page.waitForTimeout(200); await shot(page, 'tabmove-390'); await touch('touchEnd');
      await expect.poll(() => order(page)).toBe('102345'); expect(await kept(page)).toBe('102345'); expect(await page.evaluate(() => [current, String(getSelection())])).toEqual(['t-5', '']);
      // 오른쪽 끝에 대고 있으면 줄이 넘어가서 화면 밖으로도 옮긴다
      await page.locator('#tabRow').evaluate(b => { b.scrollLeft = 0; }); await page.waitForTimeout(100); [x, y] = await mid(page, 1); await touch('touchStart', x, y); await page.waitForTimeout(400); await slide(x, 375, y); for (let i = 0; i < 60; i++) { await touch('touchMove', 375 + i % 2, y); await page.waitForTimeout(25); } await touch('touchEnd'); await page.waitForTimeout(200);
      expect((await order(page)).indexOf('1')).toBeGreaterThan(2); expect(await left()).toBeGreaterThan(100);
      // 짧게 누르면 연다
      const vis = (await order(page))[0]; await page.locator('#tabRow').evaluate(b => { b.scrollLeft = 0; }); await page.locator(`.tab[data-tab="t-${vis}"] .tgo`).tap(); await expect.poll(() => page.evaluate(() => current)).toBe(`t-${vis}`); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally { await app.stop(); }
  });
});
