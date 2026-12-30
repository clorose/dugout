// AI가 말을 안 듣고 직접 푸시하려다 강제로 끝난 차례가 대화에 경고로 보인다 (lib/own-git.mjs, ui/app/room.js)
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, ago } from './_server.mjs';

let app;
const text = 'Claude 강제 종료: 직접 머지·푸시하지 말라는 lycao의 안내를 무시하고 3번 시도했습니다', long = `cd /Users/me/dev/app && git push origin main --force-with-lease && echo ${'a'.repeat(120)}`;
test.beforeAll(async () => { app = await launch({ gitProjects: ['repo-one'], seed(app) { app.seedRoom('room-bad', { title: '말 안 듣는 작업', cwd: app.proj('repo-one'), history: [{ kind: 'user', ts: ago(60_000), text: '머지해' }, { kind: 'end', status: 'error', event: 'defied', ts: ago(50_000), text, cmds: ['git push', '<img src=x onerror=alert(1)>', long] }] }); } }); });
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
for (const [w, h] of [[1440, 900], [390, 844]]) test(`경고와 막은 명령이 보이고 글자로만 보인다 (${w}px)`, async ({ page }, info) => {
  await gotoApp(page, app); await openProject(page, 'repo-one'); await openRoomRow(page, '말 안 듣는 작업'); await page.setViewportSize({ width: w, height: h });
  const box = page.locator('#log .gitg.bad'); await expect(box.locator('b')).toHaveText(text); await expect(box.locator('p code')).toHaveText(['git push', '<img src=x onerror=alert(1)>', long]); await expect(box.locator('img')).toHaveCount(0);
  expect(await page.locator('#log').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1); await page.screenshot({ path: info.outputPath(`warn-${w}.png`) });
});
