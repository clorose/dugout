// 감독 대화(#hqLogs): 스스로 보고 시킬 것이 없던 것과 읽는 중인 것은 숨기고, 한 일·실패·넘긴 것·직접 맡기거나 [점검]한 결과는 보인다
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, refreshNow, ago } from './_server.mjs';

let app, seeded;
const job = (id, o) => ({ id, project: 'alpha-web', target: { kind: 'room', id: `t-${id}`, title: `채팅 ${id}` }, ask: '맡긴 일', by: 'claude:sonnet', status: 'sent', action: 'done', reply: '', report: `보고 ${id}`, at: Date.now(), ...o });
const JOBS = () => [
  job('quiet', { auto: true }),
  job('replied', { auto: true, action: 'reply', reply: '테스트 돌려 줘' }),
  job('merged', { auto: true, action: 'merge', merged: true }),
  job('failed', { auto: true, status: 'failed' }),
  job('held', { auto: true, status: 'held', action: 'escalate', risk: [] }),
  job('mine', {}),
  job('asked', { auto: true, asked: true }),
];
const commander = () => readFileSync(join(app.root, 'commander.json'), 'utf8');

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], seed(a) { seeded = JSON.stringify(JOBS()); writeFileSync(join(a.root, 'commander.json'), seeded); } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

const open = async page => { await gotoApp(page, app); await page.evaluate(() => pickFilter('hq')); };
const msg = (page, key) => page.locator(`#hqLogs [data-id="${key}"]`);

test('스스로 보고 시킬 것이 없던 것은 안 나오고, 한 일·실패·넘긴 것·직접 맡긴 일은 나온다. 기록은 남는다', async ({ page }) => {
  await open(page);
  for (const key of ['j:replied', 'j:merged', 'j:failed', 'h:held', 'j:mine', 'j:asked']) await expect(msg(page, key)).toBeVisible();
  await expect(msg(page, 'j:quiet')).toHaveCount(0);
  await expect(page.locator('#hqLogs')).not.toContainText('채팅 quiet');
  await expect(page.locator('#hqLogs')).not.toContainText('보고 quiet');
  await refreshNow(page);
  await expect(msg(page, 'j:quiet')).toHaveCount(0);
  expect(commander()).toBe(seeded);
});

test('스스로 읽는 중인 것은 안 나오고, 직접 맡긴 일과 [점검]으로 읽는 중인 것은 나온다', async ({ page }) => {
  // 서버를 거치면 working이 실패로 바뀌므로 화면이 받는 jobs만 바꾼다
  await page.route('**/api/dashboard*', async route => {
    const res = await route.fetch(), body = await res.json();
    body.jobs = [job('w-auto', { auto: true }), job('w-mine', {}), job('w-asked', { auto: true, asked: true })].map(j => ({ ...j, status: 'working', report: '' }));
    await route.fulfill({ response: res, json: body });
  });
  await open(page);
  for (const key of ['j:w-mine', 'j:w-asked']) await expect(msg(page, key)).toBeVisible();
  await expect(msg(page, 'j:w-auto')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('[점검]을 누르면 시킬 것이 없다는 결과도 나온다', async ({ page }) => {
  app.rules([{ tool: 'claude', reply: '{"action":"done","reply":"","report":"점검했지만 시킬 것이 없습니다"}' }]);
  app.seedRoom('tick-room', { title: '점검할 채팅', cwd: app.proj('alpha-web'), history: [{ kind: 'user', ts: ago(120_000), text: '해 줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: '다 했습니다.' }] });
  await open(page);
  await expect(page.locator('#dashList .dr[data-id="tick-room"]')).toBeVisible();
  await page.locator('#mgrShow').click();
  await page.locator('#mgrTickBtn').click();
  await expect(page.locator('#hqLogs')).toContainText('점검했지만 시킬 것이 없습니다', { timeout: 15_000 });
  const j = app.rootJson('commander.json').find(x => x.target.id === 'tick-room');
  expect([j.auto, j.asked, j.status, j.reply]).toEqual([true, true, 'sent', '']);
  await expect(msg(page, `j:${j.id}`)).toBeVisible();
  expect(app.aiCalls()).toHaveLength(1);
});
