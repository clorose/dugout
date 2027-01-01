// 머지를 눌렀는데 충돌하면 창이 닫히고, 그 채팅이 열려 해결해 달라는 메시지가 올라가 있다 (lib/conflict.mjs)
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago, watchErrors, overflowX } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 머지가 충돌하면 그 채팅에 해결 메시지가 올라간다`, async ({ page }) => {
  await page.setViewportSize(viewport); const errors = watchErrors(page), app = await launch({ gitProjects: ['alpha-web'], projects: ['alpha-web'] });
  try {
    const repo = app.proj('alpha-web'), path = join(app.home, 'wt', 'r-one'), base = app.git(repo, 'rev-parse', 'HEAD').trim(); mkdirSync(join(app.home, 'wt'), { recursive: true });
    app.git(repo, 'worktree', 'add', '-q', '-b', 'work/r-one', path);
    app.seedRoom('r-one', { title: '배너 정리', cwd: path, seen: Date.now(), state: { worktree: { repo, path, branch: 'work/r-one', base }, project: repo }, history: [{ kind: 'user', ts: ago(65000), text: '해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '배너를 바꿨습니다.', merge: { title: 'feat: 배너' } }] });
    writeFileSync(join(path, 'banner.js'), 'AI\n'); writeFileSync(join(repo, 'banner.js'), 'main\n'); app.git(repo, 'add', '-A'); app.git(repo, 'commit', '-q', '-m', 'main');
    await gotoApp(page, app); await page.evaluate(() => openMerge('r-one')); await expect(page.locator('#mergeDlg')).toBeVisible(); await page.locator('#mergeOne').check(); await page.locator('#mergeGo').click();
    await expect(page.locator('#mergeDlg')).toBeHidden(); await expect(page.locator('#chat')).toBeVisible();
    await expect.poll(() => readFileSync(join(app.root, 'r-one', 'history.jsonl'), 'utf8')).toContain(ko('conflict.files', { files: 'banner.js' })); await expect(page.locator('#log')).toContainText(ko('conflict.files', { files: 'banner.js' }));
    expect(readFileSync(join(repo, 'banner.js'), 'utf8')).toBe('main\n'); expect(await overflowX(page)).toBe(0); await page.screenshot({ path: test.info().outputPath('asked.png') }); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
