// 1:1 채널의 / 명령 목록, /clear로 비운 화면, 위쪽의 현재·누적 토큰
import { test, expect } from '@playwright/test';
import { launch, gotoApp } from './_server.mjs';

let app; test.beforeAll(async () => { app = await launch({ projects: ['alpha-web'] }); }); test.afterAll(async () => { await app.stop(); });
const room = async (page, text = '비밀은 파랑') => {
  const { id } = await (await page.request.post(`${app.url}/api/rooms`, { data: { mode: 'solo', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }], text } })).json();
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(page.locator('#log')).toContainText('번째 답입니다'); await expect(page.locator('#stop')).toBeHidden(); return id;
};
const names = page => page.locator('#slash .sl code').allTextContents(), on = page => page.locator('#slash .sl[aria-selected="true"] code');

test('/를 치면 목록이 뜨고, 이어 치면 좁혀지고, 방향키·Tab·Enter·Esc가 듣는다', async ({ page }) => {
  await room(page); const inp = page.locator('#input'), menu = page.locator('#slash');
  await inp.pressSequentially('/'); await expect(menu).toBeVisible(); await expect.poll(() => names(page)).toEqual(['/clear', '/compact', '/context', '/my-skill']);
  const m = await menu.boundingBox(), i = await inp.boundingBox(); expect(m.y + m.height).toBeLessThanOrEqual(i.y); await page.screenshot({ path: test.info().outputPath('menu.png') });
  await expect(on(page)).toHaveText('/clear'); await page.keyboard.press('ArrowDown'); await expect(on(page)).toHaveText('/compact'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await expect(on(page)).toHaveText('/my-skill');
  await inp.pressSequentially('co'); await expect.poll(() => names(page)).toEqual(['/compact', '/context']);
  await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(inp).toHaveValue('/co'); await expect(page.locator('#chat')).toBeVisible();
  await inp.pressSequentially('m'); await expect(menu).toBeVisible(); const before = app.calls('claude').filter(c => c.op === 'turn').length;
  await page.keyboard.press('Enter'); await expect(inp).toHaveValue('/compact '); await expect(menu).toBeHidden(); expect(app.calls('claude').filter(c => c.op === 'turn')).toHaveLength(before); // 붙일 말이 있으면 채우기만 한다
  for (const t of ['/Users/가', '그냥 / 글', '/compact 짧게']) { await inp.fill(t); await expect(menu, t).toBeHidden(); }
});

test('/clear: 화면이 비고 현재 토큰이 0이 된다. 누적과 앞 대화는 남아서 펼쳐 볼 수 있고, 다시 열어도 비어 있다', async ({ page }) => {
  const id = await room(page), log = page.locator('#log');
  await expect(page.locator('#tokSum')).toHaveText('누적 1,280'); await expect(page.locator('#tokNow')).toHaveText('현재 —'); // 가짜 AI는 대화 기록이 없다
  await page.locator('#input').pressSequentially('/cl'); await expect(page.locator('#slash')).toBeVisible(); await page.keyboard.press('Enter');
  await expect(log).toContainText('새 대화를 시작했습니다'); await expect(log).not.toContainText('비밀은 파랑'); await expect(log).not.toContainText('명령을 실행했습니다'); await expect(page.locator('#input')).toHaveValue('');
  await expect(page.locator('#tokNow')).toHaveText('현재 0'); await expect(page.locator('#tokSum')).toHaveText('누적 1,280'); await page.screenshot({ path: test.info().outputPath('cleared.png') });
  await log.getByRole('button', { name: '이전 대화 보기' }).click(); await expect(log).toContainText('비밀은 파랑'); await page.screenshot({ path: test.info().outputPath('past.png') });
  await log.getByRole('button', { name: '이전 대화 접기' }).click(); await expect(log).not.toContainText('비밀은 파랑');
  await page.locator('#input').fill('새 일'); await page.keyboard.press('Enter'); await expect(log).toContainText('번째 답입니다');
  const last = app.calls('claude').filter(c => c.op === 'turn').at(-1).prompt; expect(last).toContain('새 일'); expect(last).not.toContain('비밀은 파랑');
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(log).toContainText('새 일'); await expect(log).not.toContainText('비밀은 파랑');
});

test('누적 토큰은 옆 단추로 끄고 켠다. 새로 열어도 그대로다', async ({ page }) => {
  const id = await room(page), sum = page.locator('#tokSum'); await expect(sum).toBeVisible(); await expect(page.locator('#tokNow')).toBeVisible();
  await page.getByRole('button', { name: '누적 숨기기' }).click(); await expect(sum).toBeHidden(); await expect(page.locator('#tokNow')).toBeVisible();
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(page.locator('#tokNow')).toBeVisible(); await expect(sum).toBeHidden();
  await page.getByRole('button', { name: '누적 보기' }).click(); await expect(sum).toBeVisible();
});

test('폰: 목록과 토큰이 화면을 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await room(page); await page.locator('#input').pressSequentially('/'); await expect(page.locator('#slash')).toBeVisible(); await expect.poll(async () => (await names(page)).length).toBe(4);
  const m = await page.locator('#slash').boundingBox(); expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x + m.width).toBeLessThanOrEqual(390); await page.screenshot({ path: test.info().outputPath('phone.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
