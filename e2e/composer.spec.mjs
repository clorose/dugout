// 입력칸 아랫줄의 자리와 단축키: 모델은 늘 가운데, Esc는 일하는 중에만 중단, ⌘,는 설정
import { test, expect } from '@playwright/test';
import { launch, gotoApp } from './_server.mjs';

let app; test.beforeAll(async () => { app = await launch({ projects: ['alpha-web'] }); }); test.afterAll(async () => { await app.stop(); });
const start = async (page, hold) => {
  app.rules([{ match: '오래 걸리는 일', hold, reply: '다 했습니다' }]); app.hold(hold);
  const { id } = await (await page.request.post(`${app.url}/api/rooms`, { data: { mode: 'solo', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }], text: '오래 걸리는 일' } })).json();
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(page.locator('#stop')).toBeVisible(); return id;
};
const box = (page, s) => page.locator(s).boundingBox();

test('Esc: 일하는 중이면 중단하고, 바로 또 눌러도 대화는 그대로다. 멈춘 뒤 입력칸에서는 아무 일도 없고, 칸 밖에서만 대화를 닫는다', async ({ page }) => {
  await start(page, 'hold-esc'); await page.locator('#input').fill('쓰던 글');
  await page.locator('#roomModel').click(); await expect(page.locator('.mp')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('.mp')).toHaveCount(0); await expect(page.locator('#stop')).toBeVisible(); // 떠 있는 창이 먼저다
  await page.locator('#input').focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(page.locator('#stop')).toBeHidden(); await expect(page.locator('#chat')).toBeVisible(); await expect(page.locator('#input')).toHaveValue('쓰던 글'); app.release('hold-esc');
  await page.waitForTimeout(1600); await page.locator('#input').focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(page.locator('#input')).toBeFocused(); await expect(page.locator('#chat')).toBeVisible(); await page.locator('#input').blur(); await page.keyboard.press('Escape'); await expect(page.locator('#chat')).toBeHidden();
});
test('⌘, · Ctrl+,: 어디서든 설정이 열린다', async ({ page }) => {
  await gotoApp(page, app); for (const k of ['Meta+Comma', 'Control+Comma']) { await page.keyboard.press(k); await expect(page.locator('#setDlg')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('#setDlg')).toBeHidden(); }
});
for (const [name, width] of [['데스크톱', 1440], ['폰', 390]]) test(`${name}: 모델이 가운데 있고, 중단이 없어져도 움직이지 않고, 넘치지 않는다`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 }); await start(page, `hold-${width}`); const bar = await box(page, '#chat .bar.tri'), mid = async () => { const a = await box(page, '#roomModel'), c = await page.locator('#roomCtx').isVisible() ? await box(page, '#roomCtx') : a; return (a.x + c.x + c.width) / 2; };
  const was = await mid(); expect(Math.abs(was - (bar.x + bar.width / 2))).toBeLessThan(width < 721 ? 20 : 3); // 폰은 모델 이름이 잘리지 않게 양쪽 단추 사이의 가운데에 둔다
  await page.screenshot({ path: test.info().outputPath('work.png') });
  const [p, m, s] = [await box(page, '#roomPerm'), await box(page, '#roomModel'), await box(page, '#stop')]; expect(m.x - (p.x + p.width)).toBeGreaterThan(4); expect(s.x - (m.x + m.width)).toBeGreaterThan(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); app.release(`hold-${width}`); await expect(page.locator('#stop')).toBeHidden(); await expect(page.locator('#log')).toContainText('다 했습니다');
  expect(Math.abs((await box(page, '#roomModel')).x - m.x)).toBeLessThan(width < 721 ? 24 : 14); await page.locator('#chat [data-big]').click(); await page.screenshot({ path: test.info().outputPath('big.png') }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
for (const width of [360, 384]) test(`폰 ${width}: 손가락에 맞춰 커진 단추들이 서로 가리지 않는다`, async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true }), page = await c.newPage(); await start(page, `touch-${width}`);
  const l = await page.locator('#chat .bar.tri').evaluate(b => [...b.querySelectorAll('button')].filter(x => x.offsetWidth).map(x => { const r = x.getBoundingClientRect(); return { id: x.id || x.className, a: r.left, b: r.right }; }).sort((x, y) => x.a - y.a));
  expect(l.map(x => x.id)).toEqual(expect.arrayContaining(['roomPerm', 'roomModel', 'stop'])); for (let i = 1; i < l.length; i++) expect(l[i].a - l[i - 1].b, `${l[i - 1].id} | ${l[i].id}`).toBeGreaterThanOrEqual(2); expect(l.at(-1).b).toBeLessThan(width);
  await page.screenshot({ path: test.info().outputPath('touch.png') }); app.release(`touch-${width}`); await expect(page.locator('#stop')).toBeHidden(); await c.close();
});
test('중단한 답에도 얼굴과 이름이 남는다. 끝까지 한 답 바로 뒤에 멈춘 것은 이어 붙인다', async ({ page }) => {
  const steps = [{ think: '살펴보자' }, { text: '기록을 찾아보겠습니다.' }], t = Date.now() - 9e4;
  app.seedRoom('cut', { title: '멈춘 대화', cwd: app.proj('alpha-web'), seen: Date.now(), state: { turn: 1 }, history: [{ kind: 'user', ts: t, text: '물음' }, { kind: 'end', status: 'aborted', ts: t + 5000, text: '중단됨', proposal: null, steps }, { kind: 'user', ts: t + 9000, text: '다시' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, ts: t + 12000, text: '답' }, { kind: 'end', status: 'aborted', ts: t + 15000, text: '중단됨', proposal: null, steps }] });
  await gotoApp(page, app); await page.evaluate(() => open('cut')); const m = page.locator('#log .m:not(.me)', { hasText: '기록을 찾아보겠습니다.' }); await expect(m).toHaveCount(2);
  await expect(m.first().locator('.av')).toBeVisible(); await expect(m.first()).toContainText('Claude'); await expect(m.last()).toHaveClass(/cont/); await expect(page.locator('#log .sys.end')).toHaveCount(2); await page.screenshot({ path: test.info().outputPath('cut.png') });
});
