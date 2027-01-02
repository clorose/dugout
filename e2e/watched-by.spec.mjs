// 보는 중: 이 채팅이 끝나기를 기다리는 채팅이 위쪽에 얼굴로 뜨고, 누르면 무엇을 하려고 기다리는지 나오고, 고르면 그 채팅으로 간다 (ui/app/watch.js의 drawWatchers)
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, openProject, openRoomRow, watchErrors, overflowX, ago } from './_server.mjs';

let app;
const AI = { claude: { id: 'claude', cli: 'claude', label: 'Claude' }, codex: { id: 'codex', cli: 'codex', label: 'Codex' }, agy: { id: 'agy', cli: 'agy', label: 'Antigravity' } };
const ROOMS = [['r-ui', '로그인 화면 만들기', 'codex', 'API가 끝나면 화면에 연결하기'], ['r-doc', '사용 설명서 쓰기', 'agy', '바뀐 주소를 설명서에 적기'], ['r-ship', '배포 점검', 'claude', ''], ['r-log', '기록 정리', 'claude', '바뀐 것을 적기']];
// seen을 먼 뒤로 두어 서버가 이미 끝난 것으로 보고 AI를 깨우지 않게 한다
const wait = n => writeFileSync(join(app.env.LYCAO_ROOT, 'watches.json'), JSON.stringify(ROOMS.slice(0, n).map(([id, , , task], i) => ({ id: `w${i}`, watcher: id, subject: 'r-api', title: '로그인 API 만들기', once: true, at: Date.now(), busy: false, task, seen: Date.now() + 1e9 }))));
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], seed(a) {
    const room = (id, title, ai) => a.seedRoom(id, { title, cwd: a.proj('alpha-web'), members: [AI[ai]], history: [{ kind: 'user', ts: ago(120_000), text: '시작해' }, { kind: 'ai', id: ai, label: AI[ai].label, turn: 1, ts: ago(60_000), text: `${title} 답입니다.` }] });
    room('r-api', '로그인 API 만들기', 'claude'); for (const [id, t, ai] of ROOMS) room(id, t, ai);
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

for (const [name, size] of [['PC', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 보는 중이 떴다가 사라지고, 누르면 그 채팅으로 간다`, async ({ page }) => {
  const errors = watchErrors(page); await page.setViewportSize(size); wait(0);
  await gotoApp(page, app); if (name === '폰') await page.evaluate(() => open('r-api')); else { await openProject(page, 'alpha-web'); await openRoomRow(page, '로그인 API 만들기'); }
  const btn = page.locator('#peopleBtn'), seen = btn.locator('.seen.by'), rows = page.locator('#watchBy [data-watcher]');
  await expect(btn).toBeVisible(); await expect(seen).toBeHidden(); await expect(btn.locator('.cnt')).toHaveText('1');
  wait(3); await expect(seen.locator('.faces > *')).toHaveCount(3); await expect(btn).toHaveAttribute('aria-label', /3/);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/by-${name}-shut.png` });
  wait(4); await expect(seen.locator('.more')).toHaveText('+1'); expect(await overflowX(page)).toBe(0);
  await btn.click(); await expect(rows).toHaveCount(4); await expect(rows.first()).toContainText('로그인 화면 만들기'); await expect(rows.first()).toContainText('API가 끝나면 화면에 연결하기');
  await expect(rows.nth(2).locator('small')).not.toHaveText('');
  if (process.env.SHOT) { await page.screenshot({ path: `${process.env.SHOT}/by-${name}-open.png` }); await page.emulateMedia({ colorScheme: 'dark' }); await page.screenshot({ path: `${process.env.SHOT}/by-${name}-dark.png` }); }
  await rows.first().click(); await expect(page.locator('#title')).toContainText('로그인 화면 만들기'); await expect(page.locator('#log')).toContainText('로그인 화면 만들기 답입니다.');
  await expect(seen).toBeHidden(); await expect(page.locator('#watchBy')).toBeHidden(); expect(app.aiCalls()).toEqual([]);
  await page.evaluate(() => open('r-api')); await expect(seen).toBeVisible(); wait(0); await expect(seen).toBeHidden(); expect(errors).toEqual([]);
});
