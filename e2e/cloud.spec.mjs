// 로컬과 클라우드 고르기 (ui/app/picker.js, lib/cloud.mjs). 보낼 것을 보고 눌러야 바뀐다. 클라우드로 실제로 보내지는 않는다
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, openProject, openRoomRow } from './_server.mjs';

let app, cwd;
test.beforeAll(async () => { app = await launch({ projects: ['alpha-web'] }); cwd = app.proj('alpha-web'); const git = (...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]); git('init', '-q', '-b', 'main'); writeFileSync(join(cwd, 'a.js'), 'a\n'); git('add', '-A'); git('commit', '-qm', 'a'); });
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('전환: 누르기 전에는 그대로이고, 뺀 새 파일을 기억하며, 로컬로 돌아온다', async ({ page }) => {
  const { id } = await (await page.request.post(`${app.url}/api/rooms`, { data: { mode: 'solo', cwd, title: '클라우드 시험', seats: [{ cli: 'claude' }] } })).json(), cloud = () => app.state(id).members[0].cloud ?? null, at = app.state(id).cwd; writeFileSync(join(at, 'new.txt'), 'n\n'); writeFileSync(join(at, '.env'), 'K=1\n');
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '클라우드 시험'); const btn = page.locator('#roomModel'), pick = page.locator('.mp');
  await btn.click(); await pick.locator('[data-where="cloud"]').click(); const file = pick.locator('[data-fresh="new.txt"]'); await expect(file).toBeChecked(); await expect(pick.locator('[data-fresh=".env"]')).toHaveCount(0);
  await expect(pick.locator('.mp-r [role="tab"]')).toHaveCount(1); await pick.locator('[data-m="opus"]').click(); await file.uncheck(); expect(cloud()).toBeNull(); expect(app.state(id).members[0].model ?? null).toBeNull();
  await pick.locator('[data-cloud="give"]').click(); await expect(pick.locator('.mp-err')).toBeVisible(); // 맡길 말을 쓰지 않았다
  await pick.locator('[data-cloud="move"]').click(); await expect(pick).toHaveCount(0); await expect.poll(cloud).toEqual({ skip: ['new.txt'] }); expect(app.state(id).members[0].model).toBe('opus'); await expect(btn.locator('.cl')).toBeVisible(); await expect(page.locator('#roomPerm')).toBeHidden();
  await btn.click(); await pick.locator('[data-where="local"]').click(); await pick.locator('[data-cloud="home"]').click(); await expect.poll(cloud).toBeNull(); await expect(btn.locator('.cl')).toHaveCount(0);
});

test('새 채팅: 클라우드를 고르면 그 채팅은 처음부터 클라우드다', async ({ page }) => {
  const got = []; await page.route('**/api/rooms', r => { if (r.request().method() === 'POST') got.push(r.request().postDataJSON()); return r.continue(); });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await page.locator('[data-new], #newBtn').first().click(); await page.locator('#modeSeg [data-mode="solo"]').click(); await page.locator('#seatBtn0').click();
  await page.locator('.mp [data-where="cloud"]').click(); await expect(page.locator('.mp-send')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('#seatBtn0 .cl')).toBeVisible();
  await page.locator('#create').click(); await expect.poll(() => got.length).toBe(1); expect(got[0].cloud).toEqual({ skip: [] });
});
