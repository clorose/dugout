// 긴 채팅 열기: 앞쪽 말은 줄여 받고 위로 올릴 때 채운다. 다시 열면 보던 것이 바로 나오고 늘어난 것만 받는다 (lib/lite-history.mjs)
import { test, expect } from '@playwright/test';
import { launch, gotoApp, watchErrors, ago } from './_server.mjs';

let app; const long = (n, w) => `${w} ${n}번 ${'길게 쓴 말입니다. '.repeat(30)}끝${n}`;
const talk = n => Array.from({ length: n }, (_, i) => [{ kind: 'user', ts: ago(9e6 - i * 2000), text: long(i, '물음') }, { kind: 'ai', id: 'claude', label: 'Claude', turn: i + 1, ts: ago(9e6 - i * 2000 - 900), text: long(i, '답'), steps: [{ kind: 'say', text: '한 일 '.repeat(200) }], usage: { input: 100, output: 10 } }]).flat();
test.beforeAll(async () => { app = await launch({ projects: ['garden'], seed(a) {
  const cwd = a.proj('garden'); for (const n of ['long-pc', 'long-phone', 'fail']) a.seedRoom(n, { title: `긴 ${n}`, cwd, seen: Date.now(), history: talk(150) });
  a.seedRoom('short', { title: '짧은 채팅', cwd, seen: Date.now(), history: talk(2) });
} }); });
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const log = page => page.locator('#log'), go = (page, id) => page.evaluate(i => open(i), id), low = page => log(page).evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));

for (const [name, size] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) test(`위로 올리면 앞쪽 전문이 차례로 채워지고, 다시 열면 바로 보이며 늘어난 것만 받는다 (${name})`, async ({ page }) => {
  const errors = watchErrors(page), id = `long-${name}`; await page.setViewportSize(size); await gotoApp(page, app); await go(page, id);
  await expect(log(page)).toContainText('끝149'); await expect.poll(() => low(page)).toBeLessThan(3);
  expect(await page.evaluate(() => lastView.history.filter(e => e.lite).length)).toBe(220); expect(await page.evaluate(() => sumUsage(lastView.history).input)).toBe(15_000);
  // 위로 올려도 보던 줄은 그대로다
  await log(page).evaluate(e => { e.scrollTop = 500; }); const line = log(page).locator('.m.me', { hasText: '끝120' }), y = async () => Math.round((await line.boundingBox()).y), at = await y();
  await expect(log(page)).toContainText('끝95'); await page.waitForTimeout(200); expect(Math.abs(await y() - at)).toBeLessThan(3);
  for (let i = 0; i < 40 && !(await log(page).textContent()).includes('물음 0번'); i++) { await log(page).evaluate(e => { e.scrollTop = 0; }); await page.waitForTimeout(100); }
  for (const n of [0, 40, 80, 149]) await expect(log(page).locator('.m.me', { hasText: new RegExp(`끝${n}$`) })).toHaveCount(1); // 잘린 말이 남지 않는다
  expect(await page.evaluate(() => lastView.history.some(e => e.lite))).toBe(false); await expect(log(page).locator('.early')).toHaveCount(0);
  // 다른 채팅에 갔다 오는 사이 온 말
  await go(page, 'short'); await expect(log(page)).not.toContainText('끝149'); app.appendHistory(id, { kind: 'user', ts: Date.now(), text: '그사이 온 말' });
  const shown = await page.evaluate(i => { open(i); return document.querySelector('#log').textContent.includes('끝149'); }, id); expect(shown).toBe(true); // 서버의 답을 기다리지 않는다
  await expect(log(page)).toContainText('그사이 온 말'); await expect.poll(() => low(page)).toBeLessThan(3);
  expect(await page.evaluate(() => [lastView.from >= 300, lastView.history.length, lastView.history.some(e => e.lite)])).toEqual([true, 301, false]); expect(errors).toEqual([]);
});

test('앞쪽을 못 받으면 다시 불러오는 버튼이 나오고, 누르면 이어진다', async ({ page }) => {
  let down = true; await page.route('**/part?*', r => down ? r.abort() : r.continue()); await gotoApp(page, app); await go(page, 'fail'); await expect(log(page)).toContainText('끝149');
  await log(page).evaluate(e => { e.scrollTop = 0; }); const again = log(page).locator('[data-early]'); await expect(again).toBeVisible(); down = false; await again.click(); await expect(log(page)).toContainText('끝100');
});
