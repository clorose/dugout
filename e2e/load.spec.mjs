// AI가 낸 소리·CPU 과부하 아이콘: 화면을 밀지 않고 하나만 뜨고, 눌러서 채팅으로 가고, 끄고, 확인할 수 있다 (ui/app/load.js). 감지는 test/load.test.mjs가 본다
import { test, expect } from '@playwright/test';
import { koRe } from '../test/_ko.mjs';
import { launch, gotoApp, ago, watchErrors, overflowX, refreshNow } from './_server.mjs';

for (const width of [1440, 390]) test(`${width}px: 여섯 번이 나도 채팅을 밀거나 가리지 않고, 채팅으로 가고, 끄고, 확인할 수 있다`, async ({ page }) => {
  const errors = watchErrors(page), app = await launch({ projects: ['alpha-web'] }), t = Date.now(), one = { chat: 'room-a', title: '영상 재생 시험하는 채팅' };
  try {
    app.seedRoom('room-a', { title: one.title, cwd: app.proj('alpha-web'), seen: t, history: [{ kind: 'user', ts: ago(6e4), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(5e4), text: '했습니다.' }] });
    app.seedRoom('room-b', { title: '다른 채팅', cwd: app.proj('alpha-web'), seen: t, history: [{ kind: 'user', ts: ago(6e4), text: '여기는' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(5e4), text: '다른 채팅입니다.' }] });
    let load = { now: [], past: [] }; const sent = [];
    await page.route('**/api/dashboard', async r => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...await res.json(), load } }); });
    await page.route('**/api/load', async r => { const b = r.request().postDataJSON(); sent.push(b); if (b.stop) load = { now: load.now.slice(1), past: [{ ...load.now[0], to: t }, ...load.past] }; else load = { ...load, past: [] }; await r.fulfill({ json: { ok: true } }); });
    await page.setViewportSize({ width, height: 844 }); await gotoApp(page, app); const btn = page.locator('.loadbtn:visible'), pop = page.locator('.loadpop'), rows = pop.locator('.lrow'), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) }); await expect(btn).toHaveCount(0);
    const past = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, kind: 'sound', ...one, what: 'Playwright', from: t - i * 6e4 - 9e3, to: t - i * 6e4 })), box = () => page.evaluate(() => { const r = $('#log').getBoundingClientRect(); return [r.top, r.height]; });
    load = { now: [], past }; await refreshNow(page); await expect(btn).toHaveCount(1); await shot('list'); load = { now: [], past: [] }; await refreshNow(page);
    await page.evaluate(() => open('room-b')); await expect(page.locator('#log')).toContainText('다른 채팅입니다.'); const was = await box();
    // 끝난 일 여섯 번: 아이콘 하나, 창에는 한 줄
    load = { now: [], past }; await refreshNow(page); await expect(btn).toHaveCount(1); await expect(btn).not.toHaveClass(/on/); expect(await box()).toEqual(was); await shot('past'); await btn.click(); await expect(rows).toHaveCount(1); await expect(rows).toContainText(koRe('load.soundMany', { count: '6' })); await shot('past-open'); await page.keyboard.press('Escape'); await expect(pop).toHaveCount(0);
    // 지금 벌어지는 일
    load = { now: [{ id: 's1', kind: 'sound', ...one, what: 'Playwright', from: t - 12e4 }, { id: 'c1', kind: 'cpu', ...one, what: 'node --test', from: t - 6e4, share: .62, peak: .7 }], past };
    await refreshNow(page); await expect(btn).toHaveClass(/on/); await btn.click(); await expect(rows).toHaveCount(3); await expect(rows.nth(1)).toContainText('62%'); expect(await overflowX(page)).toBe(0); expect(await box()).toEqual(was); await shot('now-open');
    await rows.first().locator('[data-loadstop]').click(); await expect(pop.locator('.lrow.on')).toHaveCount(1); expect(sent[0]).toEqual({ stop: 's1' }); await expect(rows.last()).toContainText(koRe('load.soundMany', { count: '7' }));
    load.now = []; await refreshNow(page); await expect(rows).toHaveCount(1); await rows.locator('[data-loadgo]').click(); await expect(page.locator('#log')).toContainText('했습니다.'); await expect(pop).toHaveCount(0);
    await btn.click(); await pop.locator('[data-loadok]').click(); await expect(pop).toHaveCount(0); await expect(btn).toHaveCount(0); expect(sent[1]).toEqual({ ok: true });
    expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
