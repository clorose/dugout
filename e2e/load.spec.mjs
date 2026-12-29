// AI가 낸 소리·CPU 과부하 띠: 어느 화면에서든 맨 위에 보이고, 끄거나 확인하면 사라진다 (ui/app/load.js). 감지는 test/load.test.mjs가 본다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago, watchErrors, overflowX, refreshNow } from './_server.mjs';

for (const width of [1440, 390]) test(`${width}px: 띠가 화면을 가리지 않고 뜨고, 채팅으로 가고, 끄고, 확인할 수 있다`, async ({ page }) => {
  const errors = watchErrors(page), app = await launch({ projects: ['alpha-web'] }), t = Date.now();
  try {
    app.seedRoom('room-a', { title: '영상 재생 시험하는 채팅', cwd: app.proj('alpha-web'), seen: t, history: [{ kind: 'user', ts: ago(6e4), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(5e4), text: '했습니다.' }] });
    let load = { now: [], past: [] }; const sent = [];
    await page.route('**/api/dashboard', async r => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...await res.json(), load } }); });
    await page.route('**/api/load', async r => { const b = r.request().postDataJSON(); sent.push(b); if (b.stop) load = { now: load.now.slice(1), past: [{ ...load.now[0], to: t }, ...load.past] }; else load = { ...load, past: [] }; await r.fulfill({ json: { ok: true } }); });
    await page.setViewportSize({ width, height: 844 }); await gotoApp(page, app); const bar = page.locator('#loadBar'), rows = bar.locator('.lrow'), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) }); await expect(bar).toBeHidden();
    load = { now: [{ id: 's1', kind: 'sound', chat: 'room-a', title: '영상 재생 시험하는 채팅', what: 'Playwright', from: t - 12e4 }, { id: 'c1', kind: 'cpu', chat: 'room-a', title: '영상 재생 시험하는 채팅', what: 'node --test', from: t - 6e4, share: .62, peak: .7 }], past: [] };
    await refreshNow(page); await expect(rows).toHaveCount(2); await expect(rows.nth(1)).toContainText('62%'); expect(await overflowX(page)).toBe(0); await shot('now');
    const under = await page.evaluate(() => { const b = $('#loadBar').getBoundingClientRect().bottom, at = [...document.querySelectorAll('#side, #list, #main')].filter(x => x.offsetWidth).map(x => x.getBoundingClientRect()); return at.every(r => r.top >= b - 1 && r.bottom <= innerHeight + 1); }); expect(under).toBe(true);
    await rows.first().locator('[data-loadgo]').click(); await expect(page.locator('#log')).toContainText('했습니다.'); await expect(rows).toHaveCount(2); await shot('chat');
    await rows.first().locator('[data-loadstop]').click(); await expect(bar.locator('.lrow.on')).toHaveCount(1); expect(sent[0]).toEqual({ stop: 's1' });
    load.now = []; await refreshNow(page); await expect(rows).toHaveCount(1); await shot('past'); await bar.locator('[data-loadok]').click(); await expect(bar).toBeHidden(); expect(sent[1]).toEqual({ ok: true }); expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe('0px');
    expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
