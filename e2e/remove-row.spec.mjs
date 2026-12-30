// 목록에서 빼기: 숨기기·삭제를 누르면 서버 답이나 5초 갱신을 기다리지 않고 줄이 바로 사라진다. 실패하면 되돌아온다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app; const ids = ['sess-a', 'sess-b', 'sess-c'];
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], sessions: true, seed(app) {
    ids.forEach((id, i) => app.claudeSession({ pid: app.dummy('claude'), id, cwd: app.proj('alpha-web'), name: `보기만 하는 채팅 ${id}`, status: 'idle', turns: [{ role: 'user', text: '버전 알려줘', ts: ago(300_000 + i) }, { role: 'ai', text: '모두 최신입니다.', ts: ago(290_000 + i) }] }));
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const row = (page, id) => page.locator(`#dashList .dr[data-agent="cc:${id}"]`);
const openProject = async page => { await gotoApp(page, app); await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); };
const hide = async (page, id) => { await row(page, id).click({ button: 'right' }); await page.locator('.ctx [data-act="hide"]').click(); };

test('열어 둔 채팅을 숨겨도 줄이 바로 사라진다', async ({ page }) => {
  await openProject(page); await row(page, ids[0]).click(); await expect(page.locator('#agentView')).toBeVisible();
  await hide(page, ids[0]); await expect(row(page, ids[0])).toHaveCount(0, { timeout: 1000 }); await expect(page.locator('#agentView')).toBeHidden();
  await page.reload(); await page.waitForFunction(() => DASHDATA); await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); await expect(row(page, ids[1])).toBeVisible(); await expect(row(page, ids[0])).toHaveCount(0);
});

test('숨긴 채팅은 열린 세션 맨 아래에 접혀 있고, 다시 보이기를 누르면 돌아온다', async ({ page }) => {
  await openProject(page); await hide(page, ids[2]); await expect(row(page, ids[2])).toHaveCount(0);
  const agents = () => page.locator('#side [data-f="agents"]').first().click(), tog = page.locator('#dashList [data-hidden]'), back = page.locator(`#dashList [data-unhide="cc:${ids[2]}"]`);
  await agents(); await expect(tog).toContainText(ko('list.hidden')); await expect(tog).toHaveAttribute('aria-expanded', 'false'); await expect(back).toHaveCount(0);
  await tog.click(); await expect(back).toBeVisible(); await page.screenshot({ path: test.info().outputPath('hidden.png') });
  await page.locator('#side [data-f="active"]').first().click(); await agents(); await expect(back).toHaveCount(0); // 갔다 오면 다시 접힌다
  await tog.click(); await back.click(); await expect(row(page, ids[2])).toBeVisible(); await expect(back).toHaveCount(0);
  await page.evaluate(() => refresh()); await expect(row(page, ids[2])).toBeVisible();
});

test('서버가 늦어도 줄은 바로 빠지고, 그사이 온 옛 목록에 되살아나지 않으며, 실패하면 이유와 함께 되돌아온다', async ({ page }) => {
  await openProject(page); let go; const wait = new Promise(r => { go = r; });
  await page.route('**/hide', async r => { await wait; await r.fulfill({ status: 400, json: { error: '숨기지 못했습니다' } }); });
  await hide(page, ids[1]); await expect(row(page, ids[1])).toHaveCount(0, { timeout: 1000 });
  await page.evaluate(() => refresh()); await expect(row(page, ids[1])).toHaveCount(0);
  go(); await expect(page.getByText('숨기지 못했습니다')).toBeVisible(); await expect(row(page, ids[1])).toBeVisible();
});

test('다른 앱에서 연 채팅의 메뉴에는 삭제가 왜 안 되는지 나오고, 눌러도 아무 일도 없다', async ({ page }) => {
  await openProject(page); await row(page, ids[2]).click({ button: 'right' }); const no = page.locator('.ctx [data-act="none"]');
  await expect(no).toContainText(ko('act.delete')); await expect(no).toContainText(koRe('ctx.noDelete')); await page.screenshot({ path: test.info().outputPath('ctx.png') });
  await no.click({ force: true }); await expect(no).toBeVisible(); await page.keyboard.press('Escape'); await expect(row(page, ids[2])).toBeVisible();
});
