// 채팅 탭: 연 채팅이 쌓이고, 쓰던 글이 채팅마다 남고, 닫아도 채팅은 지워지지 않는다
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, refreshNow, ago } from './_server.mjs';

let app;
const N = 120, id = n => `tab-${String(n).padStart(3, '0')}`, row = (page, n) => page.locator(`#dashList .dr[data-id="${id(n)}"]`), tab = (page, n) => page.locator(`.tab[data-tab="${id(n)}"]`);
const talk = (text, at) => [{ kind: 'user', ts: ago(at + 60_000), text: '해 줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(at), text }];
const ids = page => page.locator('.tab').evaluateAll(l => l.map(e => e.dataset.tab));
const start = async page => { await gotoApp(page, app); await page.locator('#filters [data-f="active"]').click(); };
test.beforeAll(async () => { app = await launch({ projects: ['garden'], seed(app) { for (let n = 1; n <= N; n++) app.seedRoom(id(n), { title: `화분 채팅 ${n}`, cwd: app.proj('garden'), history: talk(`${n}번 답입니다.`, n * 1000 + 60_000), seen: Date.now() }); } }); });
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('누를 때마다 쌓이고, 있는 채팅은 그 탭으로 가고, 쓰던 글이 남고, 새로고침해도 그대로다', async ({ page }) => {
  await start(page);
  await row(page, 1).click(); await expect(page.locator('#log')).toContainText('1번 답입니다.'); expect(await ids(page)).toEqual([id(1)]); await expect(page.locator('#tabs')).toBeVisible(); // 하나뿐이어도 탭이다
  await page.locator('#input').fill('쓰던 글');
  await row(page, 2).click(); await row(page, 3).click(); expect(await ids(page)).toEqual([1, 2, 3].map(id));
  await row(page, 1).click(); expect(await ids(page)).toEqual([1, 2, 3].map(id)); await expect(tab(page, 1)).toHaveClass(/on/); await expect(page.locator('#input')).toHaveValue('쓰던 글');
  await tab(page, 2).click(); await expect(page.locator('#log')).toContainText('2번 답입니다.'); await expect(page.locator('#input')).toHaveValue('');
  await page.reload(); await page.locator('#filters [data-f="active"]').click(); expect(await ids(page)).toEqual([1, 2, 3].map(id));
  await tab(page, 1).click(); await expect(page.locator('#input')).toHaveValue('쓰던 글');
});

test('닫으면 옆 탭으로 가고 채팅은 남는다. 지운 채팅은 탭에서도 빠진다', async ({ page }) => {
  await start(page); for (const n of [1, 2, 3, 4]) await row(page, n).click();
  await tab(page, 2).hover(); await tab(page, 2).locator('.tcl').click(); expect(await ids(page)).toEqual([1, 3, 4].map(id)); await expect(tab(page, 4)).toHaveClass(/on/); // 다른 탭을 닫으면 보던 것은 그대로
  await tab(page, 4).locator('.tcl').click(); await expect(tab(page, 3)).toHaveClass(/on/); await expect(page.locator('#log')).toContainText('3번 답입니다.');
  await page.keyboard.press('Escape'); await expect(page.locator('#chat')).toBeHidden(); expect(await ids(page)).toEqual([1, 3].map(id)); await expect(page.locator('.tab.on')).toHaveCount(0); // Esc와 머리의 ×는 화면만 비우고 탭은 둔다
  await page.locator('#filters [data-f="hq"]').click(); await expect(page.locator('#hqView')).toBeVisible(); await tab(page, 3).click(); await page.locator('#chat [data-pane-close]').click(); await expect(page.locator('#hqView')).toBeVisible(); expect(await ids(page)).toEqual([1, 3].map(id)); // 브리핑에서는 감독으로
  await page.locator('#filters [data-f="active"]').click(); await tab(page, 3).click(); await tab(page, 3).locator('.tcl').click(); await expect(page.locator('#log')).toContainText('1번 답입니다.'); await tab(page, 1).locator('.tcl').click(); await expect(page.locator('#tabs')).toBeHidden(); await row(page, 1).click(); // 다 닫으면 줄도 없다
  for (const n of [2, 3, 4]) { await expect(row(page, n)).toBeVisible(); expect(existsSync(join(app.root, id(n), 'state.json'))).toBe(true); }
  await row(page, 5).click(); await row(page, 6).click(); await page.evaluate(i => takeOut(i, `/api/rooms/${i}/delete`), id(6)); expect(await ids(page)).toEqual([1, 5].map(id)); await expect(tab(page, 5)).toHaveClass(/on/);
});

test('J와 K로 훑는 동안에는 탭 하나만 바뀐다', async ({ page }) => {
  await start(page); await row(page, 1).click(); await page.locator('#title').click();
  for (let i = 0; i < 4; i++) await page.keyboard.press('j');
  expect((await ids(page)).length).toBe(2); expect((await ids(page))[0]).toBe(id(1));
});

test('100개가 넘어도 빠르고, 화면 밖의 새 답은 끝에서 알려 준다', async ({ page }) => {
  await start(page);
  await page.evaluate(l => { for (const i of l) addTab(i); }, Array.from({ length: N - 6 }, (_, i) => id(i + 7))); await row(page, 7).click();
  expect((await ids(page)).length).toBe(N - 6);
  expect(await page.evaluate(() => { const t = performance.now(); for (let i = 0; i < 20; i++) { tabHtmlWas = ''; drawTabs(); } return (performance.now() - t) / 20; })).toBeLessThan(50);
  const kept = await tab(page, 7).elementHandle();
  app.appendHistory(id(100), { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, ts: Date.now(), text: '새로 온 답입니다.' }); await refreshNow(page);
  await expect(page.locator('#tabR')).toContainText('1'); expect(await kept.evaluate(e => e.isConnected)).toBe(true); // 다시 그려도 같은 탭이 남는다
  await page.locator('#tabR').click(); await expect(page.locator('#log')).toContainText('새로 온 답입니다.'); await expect(tab(page, 100)).toBeInViewport(); await expect(page.locator('#tabR')).toBeHidden();
});

test('폰: 목록으로 나갔다가 다른 채팅을 열어도 쌓이고, 가로로 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await gotoApp(page, app); await page.evaluate(() => pickFilter('active'));
  for (const n of [1, 2, 3, 4, 5]) { await row(page, n).click(); if (n < 5) await page.locator('#back').click(); }
  expect((await ids(page)).length).toBe(5); await expect(tab(page, 5)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('탭이 넘치면 끝까지 밀리고 그 자리에 머문다. 끝에서 더 당기면 끝 표시가 나왔다가 놓으면 사라진다', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'ko-KR' }), page = await ctx.newPage();
  try {
    await gotoApp(page, app); for (let n = 21; n <= 26; n++) await page.evaluate(i => open(i), id(n)); await expect(page.locator('.tab')).toHaveCount(6);
    const row = page.locator('#tabRow'), left = () => row.evaluate(b => Math.round(b.scrollWidth - b.clientWidth - b.scrollLeft)), c = await ctx.newCDPSession(page), touch = (type, x) => c.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y: 24 }] });
    for (const [end, at, from, to] of [['r', 9999, 300, 60], ['l', 0, 60, 300]]) {
      await row.evaluate((b, x) => { b.scrollLeft = x; }, at); await page.evaluate(() => new Promise(r => setTimeout(r, 100))); expect(await left() <= 1).toBe(end === 'r');
      await touch('touchStart', from); for (let i = 1; i <= 8; i++) await touch('touchMove', from + (to - from) * i / 8);
      await expect(page.locator('#tabs')).toHaveClass(/pulled/); await expect(page.locator('#tabs')).toHaveAttribute('data-end', end);
      await touch('touchEnd'); await expect(page.locator('#tabs')).not.toHaveClass(/pulled/); expect(await left() <= 1).toBe(end === 'r');
    }
  } finally { await ctx.close(); }
});
