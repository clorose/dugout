// 뒤처진 채팅의 main 받기: 목록은 상태 배지만 두고, 열린 채팅의 입력칸 상단 스트립(C안)에서 목록을 보거나 바로 받는다. 충돌하면 받지 않고 AI에게 맡긴다 (ui/app/pull.js)
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago, watchErrors, overflowX, refreshNow } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 입력칸 상단 스트립으로 받고, 충돌하면 AI에게 맡긴다`, async ({ page }) => {
  await page.setViewportSize(viewport); const errors = watchErrors(page), app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), put = (f, t) => { writeFileSync(join(repo, f), t); app.git(repo, 'add', '-A'); app.git(repo, 'commit', '-q', '-m', `feat: ${f} 추가`); };
    mkdirSync(join(app.home, 'wt'), { recursive: true });
    const seed = (id, title) => { const path = join(app.home, 'wt', id), base = app.git(repo, 'rev-parse', 'HEAD').trim(); app.git(repo, 'worktree', 'add', '-q', '-b', `work/${id}`, path);
      app.seedRoom(id, { title, cwd: path, seen: Date.now(), state: { worktree: { repo, path, branch: `work/${id}`, base }, project: repo }, history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '답' }] }); return path; };
    const one = seed('r-one', '쿠폰 화면'), two = seed('r-two', '배너 정리'); writeFileSync(join(two, 'banner.js'), 'AI\n'); put('coupon.js', '1\n'); put('banner.js', '2\n');
    const head = d => app.git(d, 'rev-parse', 'HEAD').trim(), was = head(one), tip = head(repo);
    const dlg = page.locator('#pullDlg'), rp = page.locator('#roomPull'), badge = id => page.locator(`#dashList [data-id="${id}"] .behind`);
    await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'alpha-web'));
    await expect(async () => { await refreshNow(page); await expect(badge('r-one')).toHaveText('main +2', { timeout: 300 }); }).toPass({ timeout: 9000 });
    await expect(page.locator('#dashList [data-pull]')).toHaveCount(0);

    // 1) 일반 뒤처짐 채팅(r-one): 입력칸 상단 일체형 스트립 표시, 목록 펼침·개별 자동 받기 토글
    await page.evaluate(() => open('r-one'));
    await expect(rp).toBeVisible();
    await expect(rp.locator('.rp-dock b')).toHaveText('main +2');
    await expect(rp.locator('[data-rp-go]')).toHaveText(ko('pull.take'));
    expect(head(one)).toBe(was); expect(await overflowX(page)).toBe(0);
    await rp.locator('[data-rp-list]').click();
    await expect(rp.locator('.rp-commits li')).toHaveCount(2);
    await expect(page.locator('#rpAuto')).not.toBeChecked();
    await page.screenshot({ path: test.info().outputPath('pull-strip.png') }); expect(await overflowX(page)).toBe(0);

    // 개별 자동 받기 켜고 접으면 스트립이 숨고, ⋯ → 새 커밋 받기에서 상태를 그대로 보며 끌 수 있다
    await page.locator('#rpAuto').check(); await expect(page.locator('#rpAuto')).toBeChecked(); expect(head(one)).toBe(was);
    await rp.locator('[data-rp-list]').click(); await expect(rp).toBeHidden();
    await page.evaluate(() => openPull('r-one')); await expect(dlg).toBeVisible(); await expect(page.locator('#pullAuto')).toBeChecked();
    await page.locator('#pullAuto').uncheck(); await page.locator('#pullClose').click(); await expect(dlg).toBeHidden();
    await expect(rp).toBeVisible();

    // 2) 설정(켬·끔·개별 설정): 켬이면 일반 채팅 스트립·배지가 숨고, 충돌 채팅은 유지된다
    const pick = async v => { await page.evaluate(() => openSet()); await page.locator('#setTab-look').click(); await page.locator(`#pullSeg [data-pullset="${v}"]`).click(); await expect(page.locator('#pullSeg [aria-pressed="true"]')).toHaveAttribute('data-pullset', String(v)); await page.evaluate(() => $('#setDlg').close()); };
    await pick(1); await refreshNow(page);
    await expect(rp).toBeHidden(); await expect(badge('r-one')).toHaveCount(0);
    await page.evaluate(() => open('r-two'));
    await expect(rp.locator('.rp-dock.conflict b')).toHaveText(ko('pull.conflict', { into: 'main' }));
    await expect(rp.locator('[data-rp-go]')).toHaveText(ko('pull.toAi'));

    for (const [v, shown] of [[0, false], [2, true]]) {
      await pick(v);
      await page.evaluate(() => openPull('r-two')); await expect(dlg).toBeVisible(); await expect(page.locator('#pullAuto')).toBeVisible({ visible: shown }); await page.locator('#pullClose').click();
    }

    // 3) r-one에서 바로 받기(원클릭, 모달 없음) → HEAD 갱신 후 스트립·배지 사라짐
    await page.evaluate(() => open('r-one')); await expect(rp).toBeVisible();
    await rp.locator('[data-rp-go]').click();
    await expect(rp).toBeHidden(); await expect(dlg).toBeHidden(); expect(head(one)).toBe(tip);
    await refreshNow(page); await expect(badge('r-one')).toHaveCount(0);
    await page.locator('#roomMore').click(); await page.getByRole('button', { name: ko('pull.menu') }).click();
    await expect(dlg).toContainText(koRe('pull.none')); await expect(page.locator('#pullGo')).toBeHidden();
    await page.locator('#pullClose').click();

    // 4) 충돌 채팅(r-two): 목록에 겹친 파일 표시, '/' 슬래시 팝오버 가림 없음, AI에게 맡기기 전송
    await page.evaluate(() => open('r-two')); await expect(rp.locator('.rp-dock.conflict')).toBeVisible();
    await rp.locator('[data-rp-list]').click(); await expect(rp.locator('.rp-files li')).toHaveText(['banner.js']);
    await page.screenshot({ path: test.info().outputPath('stuck-strip.png') }); expect(await overflowX(page)).toBe(0);
    expect([head(two), readFileSync(join(two, 'banner.js'), 'utf8')]).toEqual([was, 'AI\n']);
    await page.locator('#input').fill('/'); await expect(page.locator('#slash')).toBeVisible();
    await page.locator('#input').fill(''); await expect(page.locator('#slash')).toBeHidden();
    await rp.locator('[data-rp-go]').click(); await expect(rp).toBeHidden();
    await expect.poll(() => readFileSync(join(app.root, 'r-two', 'history.jsonl'), 'utf8')).toContain(ko('pull.askAi', { into: 'main' }));
    expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
