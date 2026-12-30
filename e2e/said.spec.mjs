// 대화 내용 검색: 저장을 켜면 지금 채팅과 지난 대화의 말을 찾고, 누르면 그 말이 있는 자리가 열린다
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, overflowX, watchErrors } from './_server.mjs';

const T = Date.now() - 86_400_000;
const talk = (mark, n = 200) => Array.from({ length: n }, (_, i) => i % 2 ? { kind: 'ai', id: 'claude', label: 'Claude', turn: i, ts: T + i * 1000, text: `답 ${i}입니다. ${'설명을 조금 덧붙입니다. '.repeat(6)}` } : { kind: 'user', ts: T + i * 1000, text: i === 40 ? `환불은 ${mark} 영수증으로 처리해` : `부탁 ${i}` });
test.setTimeout(15_000);
for (const width of [1440, 390]) test(`대화 내용 검색 ${width}px: 채팅과 지난 대화의 그 말이 있는 자리로 간다`, async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed: a => {
    const d = join(a.root, '.past', 'old-1'); mkdirSync(d, { recursive: true }); const h = talk('파란');
    writeFileSync(join(d, 'history.jsonl'), h.map(e => JSON.stringify(e) + '\n').join('')); writeFileSync(join(d, 'meta.json'), JSON.stringify({ room: '예전 방', project: 'alpha-web', cli: 'claude', label: 'Claude', title: '비운 대화', first_at: h[0].ts, last_at: h.at(-1).ts, n: h.length, size: 1 }));
  } });
  try {
    await page.setViewportSize({ width, height: 900 }); const errors = watchErrors(page), q = page.locator(width < 721 ? '#hqQ' : '#dashQ') /* 폰은 브리핑의 검색칸, PC는 목록의 검색칸 */, hits = page.locator('[data-said]'), back = async () => { if (width < 721) await page.evaluate(() => screen('list')); };
    app.seedRoom('room-pay', { title: '결제 붙이기', cwd: app.proj('alpha-web'), seen: Date.now(), history: talk('초록') });
    await gotoApp(page, app); if (width > 720) await page.locator('#filters [data-f="active"]').click(); await q.fill('영수증으로'); await expect(page.locator('#dashList [data-archset]')).toBeVisible(); await expect(hits).toHaveCount(0); // 꺼져 있으면 켜는 단추만
    expect((await page.request.post(new URL('/api/archive', page.url()).href, { data: { on: true }, headers: { origin: new URL(page.url()).origin } })).ok()).toBe(true);
    await expect.poll(async () => { await q.fill(''); await q.fill('영수증으로'); await page.waitForTimeout(400); return hits.count(); }).toBe(2);
    await expect(hits.locator('mark')).toHaveText(['영수증으로', '영수증으로']); await page.screenshot({ path: test.info().outputPath('list.png') }); expect(await overflowX(page)).toBe(0);
    await hits.filter({ hasText: '초록' }).click(); await expect(page.locator('#log .found')).toBeInViewport(); await expect(page.locator('#log .found')).toContainText('초록'); await page.screenshot({ path: test.info().outputPath('room.png') });
    await back(); await hits.filter({ hasText: '파란' }).click(); await expect(page.locator('#turns .found')).toBeInViewport(); await expect(page.locator('#turns .found')).toContainText('파란'); await page.screenshot({ path: test.info().outputPath('past.png') });
    await expect(page.locator('#turns')).not.toContainText('답 199입니다'); await expect.poll(async () => { await page.locator('#agentBody').evaluate(b => { b.scrollTop = b.scrollHeight; }); return page.locator('#turns').textContent(); }).toContain('답 199입니다'); // 내리면 끝까지 이어진다
    expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
