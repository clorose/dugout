// 열어 둔 채팅 안에서 찾기(⌘F): 최근 것부터 오래된 것으로 가고, 아주 긴 채팅에서도 그 앞뒤만 그린다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, overflowX, watchErrors } from './_server.mjs';

const T = Date.now() - 86_400_000, N = 6000, HIT = { 10: '이끼는 **그늘**에 둡니다', 3000: '이끼 화분을 옮겨 주세요', 5990: '`이끼`에 물을 줬습니다' };
const talk = Array.from({ length: N }, (_, i) => ({ ts: T + i * 1000, text: HIT[i] ?? `말 ${i}. ${'화분 설명을 덧붙입니다. '.repeat(8)}`, ...(i % 2 ? { kind: 'user' } : { kind: 'ai', id: 'claude', label: 'Claude', turn: i }) }));
for (const width of [1440, 390]) test(`채팅에서 찾기 ${width}px`, async ({ browser }) => {
  const app = await launch({ projects: ['alpha-web'] }), phone = width < 721, page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: phone, isMobile: phone });
  try {
    const errors = watchErrors(page), bar = page.locator('#chatFind'), q = page.locator('#chatFq'), log = page.locator('#log'), at = i => log.locator(`[data-said-at="${T + i * 1000}"]`), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) }), marks = () => page.evaluate(() => [CSS.highlights.get('chat-find-at')?.size ?? 0, CSS.highlights.get('chat-find')?.size ?? 0]);
    app.seedRoom('room-moss', { title: '이끼 키우기', cwd: app.proj('alpha-web'), seen: Date.now(), history: talk }); await gotoApp(page, app); await page.evaluate(() => open('room-moss')); await expect(at(N - 1)).toBeInViewport();
    if (phone) { await page.locator('#roomMore').tap(); await page.locator('.ctx button, [role="menuitem"]').first().tap(); } else await page.keyboard.press('ControlOrMeta+f'); await expect(q).toBeFocused();
    await q.fill('이끼'); await expect(bar).toHaveAttribute('data-hits', '3'); await expect(at(5990)).toBeInViewport(); await expect.poll(marks).toEqual([1, 0]); await shot('1-new');
    await q.press('Enter'); await expect(at(3000)).toBeInViewport(); await q.press('Enter'); await expect(at(10)).toBeInViewport(); await shot('2-old'); expect(await log.locator('.m').count()).toBeLessThan(150); await expect(page.locator('#logEnd')).toBeVisible();
    await q.press('Enter'); await expect(at(5990)).toBeInViewport(); await q.press('Shift+Enter'); await expect(at(10)).toBeInViewport();
    await q.fill('그늘에 둡'); await expect(bar).toHaveAttribute('data-hits', '1'); await expect.poll(marks).toEqual([1, 0]); expect(await overflowX(page)).toBe(0); // 굵은 글자와 이어진 말
    // 내리면 이어서 그리고, 맨 아래로를 누르면 지금 대화로 돌아온다
    await log.evaluate(l => { l.scrollTop = l.scrollHeight; }); await expect(at(90)).toBeAttached(); await q.press('Escape'); await expect(bar).toBeHidden(); await expect(page.locator('#chat')).toBeVisible(); expect(await marks()).toEqual([0, 0]);
    await page.locator('#logEnd').click(); await expect(at(N - 1)).toBeInViewport(); expect(await log.locator('.m').count()).toBeLessThan(150); expect(errors).toEqual([]);
  } finally { await page.close(); await app.stop(); }
});
