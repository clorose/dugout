// 기다리는 중: 이 채팅이 기다리는 채팅이 위쪽 참가자 단추에 얼굴로 뜨고, 누르면 할 일과 턴 수가 나오고, 거기서 취소한다 (ui/app/watch.js의 drawWaitFor)
import { test, expect } from '@playwright/test';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors, overflowX, ago } from './_server.mjs';
import { ko } from '../test/_ko.mjs';

let app;
const FILE = () => join(app.env.LYCAO_ROOT, 'watches.json'), far = Date.now() + 1e9;
const w = (id, watcher, subject, o = {}) => ({ id, watcher, subject, title: subject, once: true, at: Date.now(), busy: false, task: '', seen: far, ...o });
const ROOMS = [['r-me', '화면 문구 담당', 'agy', 'Antigravity'], ['r-a', '물 주기', 'claude', 'Claude'], ['r-b', '밭 그리기', 'codex', 'Codex'], ['r-c', '날씨 연결', 'claude', 'Claude']];
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    for (const [id, title, cli, label] of ROOMS) a.seedRoom(id, { title, cwd: a.proj('garden'), seen: Date.now(), members: [{ id: cli, cli, label }], history: [{ kind: 'user', ts: ago(120_000), text: '시작해' }, { kind: 'ai', id: cli, label, turn: 1, ts: ago(60_000), text: '네.' }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

for (const [name, size] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) test(`기다리는 것을 보고, 취소하고, 그 채팅으로 간다 (${name})`, async ({ page }) => {
  const shot = s => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/waits-${name}-${s}.png` }), errors = watchErrors(page); await page.setViewportSize(size);
  writeFileSync(FILE(), JSON.stringify([w('w1', 'r-me', 'r-a', { task: '고친 문구 확인하기' }), w('w2', 'r-me', 'r-b', { turns: 3, done: 0 })]));
  await gotoApp(page, app); await page.evaluate(() => open('r-me'));
  const btn = page.locator('#peopleBtn'), waits = btn.locator('.waits'), rows = page.locator('#watchOn [data-w]');
  await expect(waits.locator('.faces > *')).toHaveCount(2); await expect(btn.locator('.by')).toBeHidden(); await expect(page.locator('#roomW')).toBeHidden(); await shot('shut');
  await btn.click(); await expect(rows).toHaveCount(2); await expect(rows.nth(0)).toContainText('고친 문구 확인하기'); await expect(rows.nth(1)).toContainText(ko('watch.turns', { done: 0, n: 3 })); expect(await overflowX(page)).toBe(0); await shot('open');
  await rows.nth(0).locator('[data-wx]').click(); await expect(rows).toHaveCount(1); expect(JSON.parse(readFileSync(FILE(), 'utf8')).map(x => x.id)).toEqual(['w2']);
  await rows.nth(0).locator('[data-go]').click(); await expect(page.locator('#title')).toContainText('밭 그리기'); await expect(waits).toBeHidden(); await expect(btn.locator('.by .faces > *')).toHaveCount(1); // 상대 채팅에는 눈으로 보인다
  // 기다리면서 다른 채팅이 보고 있을 때
  writeFileSync(FILE(), JSON.stringify([w('w3', 'r-me', 'r-a'), w('w4', 'r-me', 'r-b'), w('w5', 'r-c', 'r-me')])); await page.evaluate(() => open('r-me'));
  await expect(waits.locator('.more')).toHaveText('+1'); await expect(btn.locator('.by .faces > *')).toHaveCount(1); expect(await overflowX(page)).toBe(0); await shot('both'); expect(errors).toEqual([]);
});
