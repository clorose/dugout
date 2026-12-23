// 허들: 프로젝트별 번호와 입력 대기 대화, 번호로 쓰는 지시(나누기 → 확인 → 보내기), 켜진 서버 표시.
import { test, expect } from '@playwright/test';
import { existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, refreshNow, ago } from './_server.mjs';

let app, roomA, srvPid;
const ANSWER_B = ['배포 준비를 마쳤습니다.', '1. 빌드 통과', '2. 마이그레이션 확인', '운영에 올릴까요?'].join('\n\n');
const sent = id => app.history(id).filter(e => e.kind === 'user').map(e => e.text);

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api'], seed(app) {
    app.seedRoom('room-b', { title: '배포 준비', cwd: app.proj('beta-api'), seen: Date.now(), history: [
      { kind: 'user', ts: ago(400_000), text: '배포 준비해줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(300_000), text: ANSWER_B },
    ] });
    // 켜진 서버: 가짜 lsof가 알려 주는 것 (테스트가 띄운 더미 프로세스가 alpha-web 폴더에서 5173 포트를 연 것처럼)
    srvPid = app.dummy('devserver');
    app.fakeState('lsof.json', { listen: [{ pid: srvPid, port: 5173, cwd: app.proj('alpha-web') }] });
  } });
  // 지시를 받을 대화는 서버로 만든다 (AI는 가짜). 답이 물음으로 끝나서 입력 대기가 된다
  app.rules([{ tool: 'claude', match: '린트도 돌려줘', reply: '린트를 돌렸습니다. 경고는 없습니다.' }, { tool: 'claude', reply: '테스트를 모두 고쳤습니다. 커밋할까요?' }]);
  const r = await fetch(`${app.url}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'solo', cwd: app.proj('alpha-web'), title: '테스트 고치기', seats: [{ cli: 'claude' }], text: '깨진 테스트를 고쳐줘' }) });
  roomA = (await r.json()).id;
  await expect.poll(() => app.history(roomA).some(e => e.kind === 'ai'), { timeout: 15_000 }).toBe(true);
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('허들: 프로젝트마다 번호가 붙고 입력 대기 대화의 마지막 말이 보이며, 줄을 누르면 답 전문과 답장 칸이 열린다', async ({ page }) => {
  // [L1·EP] README "허들". [Inv] AGENTS.md: 답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보인다
  await gotoApp(page, app);
  const rows = page.locator('#hqRows .hq');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('button.no')).toHaveText('1');
  await expect(rows.nth(1).locator('button.no')).toHaveText('2');
  await expect(page.locator(`#hqRows .hqt[data-go="${roomA}"]`)).toContainText('테스트를 모두 고쳤습니다. 커밋할까요?');
  const b = page.locator('#hqRows .hqt[data-go="room-b"]');
  await expect(b).toContainText('배포 준비');
  await expect(b).toContainText('운영에 올릴까요?'); // 허들 줄에는 묻는 줄만 온다 (전문은 열어서 본다)
  await b.click();
  await expect(page.locator('#chat')).toBeVisible();
  const answer = page.locator('#log .m:not(.me) .text').last();
  for (const line of ['배포 준비를 마쳤습니다.', '빌드 통과', '마이그레이션 확인', '운영에 올릴까요?']) await expect(answer).toContainText(line);
  await expect(answer).toBeInViewport();
  await expect(page.locator('#input')).toBeInViewport();
  await expect(page.locator('#input')).toBeEnabled();
});

test('번호 지시: AI 없이 번호대로 나뉘고, 취소하면 아무 데도 가지 않으며, 확인한 뒤에만 그 대화로 간다', async ({ page }) => {
  // [ST][Seq] README "한 번에 지시": 쓰기 → 나누기(확인 화면) → 취소 | 보내기. 번호로 시작하면 AI 없이 화면의 번호대로 나눈다 (lib/dispatch.mjs)
  await gotoApp(page, app);
  const calls = app.aiCalls().length, before = sent(roomA);
  const n = await page.locator('#hqRows .hq', { has: page.locator(`.hqt[data-go="${roomA}"]`) }).locator('button.no').innerText();
  await expect(page.locator('#cmdGo')).toBeDisabled(); // 빈 지시는 나눌 수 없다
  await page.locator('#cmdIn').fill(`${n}/ 린트도 돌려줘`);
  await page.locator('#cmdGo').click();
  const item = page.locator('#cmdPlan .plan .pi');
  await expect(item).toHaveCount(1);
  await expect(item.locator('input[data-i="0"]')).toHaveValue('린트도 돌려줘'); // 번호는 떼고 보낼 말만
  await expect(item).toContainText('테스트 고치기'); // 받을 대화
  await expect(page.locator('#cmdPlan [data-send]')).toHaveText('1개 보내기');
  expect(app.aiCalls().length).toBe(calls); // 나누는 데 AI를 쓰지 않았다
  expect(sent(roomA)).toEqual(before); // 확인 전에는 보내지 않는다

  await page.locator('#cmdPlan [data-cancel]').click();
  await expect(page.locator('#cmdPlan .plan')).toHaveCount(0);
  await expect(page.locator('#cmdIn')).toHaveValue(`${n}/ 린트도 돌려줘`); // 취소해도 쓴 글은 남는다
  await refreshNow(page);
  expect(sent(roomA)).toEqual(before);
  expect(app.aiCalls().length).toBe(calls);

  await page.locator('#cmdGo').click();
  await page.locator('#cmdPlan [data-send]').click();
  await expect(page.locator('#cmdPlan .res .ok')).toContainText('alpha-web');
  await expect(page.locator('#cmdIn')).toHaveValue('');
  await expect.poll(() => sent(roomA)).toEqual([...before, '린트도 돌려줘']);
  await expect.poll(() => app.history(roomA).findLast(e => e.kind === 'ai')?.text, { timeout: 15_000 }).toBe('린트를 돌렸습니다. 경고는 없습니다.');
  expect(app.aiCalls().length).toBe(calls + 1); // 그 대화의 AI만 한 번
  expect(sent('room-b')).toEqual(['배포 준비해줘']); // 다른 프로젝트에는 가지 않았다
});

test('허들에서 대화를 열면 허들이 왼쪽 목록이 되어 옆 대화로 넘어가고, 읽으면서 번호로 지시를 모은다', async ({ page }) => {
  await gotoApp(page, app);
  await page.locator('#cmdIn').fill('1/ 린트');
  await page.locator('#hqRows .hqt[data-go="room-b"]').click();
  const list = page.locator('#dashList'), rowB = list.locator('.dr[data-id="room-b"]'), rowA = list.locator(`.dr[data-id="${roomA}"]`);
  await expect(page.locator('#chat')).toBeVisible(); await expect(list.locator('.hqh .no')).toHaveText(['1', '2']); // 번호와 프로젝트로 묶인 채다
  await expect(rowB).toHaveClass(/sel/); await expect(rowB).toContainText('운영에 올릴까요?'); await expect(rowB.locator('.l2 b')).toHaveCount(0); // 로고가 있으니 이름을 또 적지 않는다
  await expect(rowB.locator('.fc')).toHaveAttribute('aria-label', 'Claude');
  await expect(page.locator('#cmdIn')).toBeVisible(); await expect(page.locator('#cmdIn')).toHaveValue('1/ 린트'); // 쓰던 지시가 남는다
  await page.locator('#log').click(); await page.keyboard.press('k');
  await expect(rowA).toHaveClass(/sel/); await expect(page.locator('#log')).toContainText('깨진 테스트를 고쳐줘');
  await list.locator('.no').nth(1).click(); await expect(page.locator('#cmdIn')).toHaveValue('1/ 린트\n2/ '); await expect(page.locator('#cmdIn')).toBeFocused(); await expect(page.locator('#chat')).toBeVisible();
  await refreshNow(page); await expect(page.locator('#cmdIn')).toBeFocused();
  { const t = Date.now() / 1000 - 1860; await expect.poll(() => existsSync(join(app.root, 'room-b', 'seen'))).toBe(true); utimesSync(join(app.root, 'room-b', 'seen'), t, t); await refreshNow(page); } // 읽고 30분이 지나면 대기 중이다
  await page.locator('#hqFilter [data-hf="live"]').click(); await expect(rowB).toHaveCount(0); await expect(page.locator('#chat')).toBeVisible();
  await page.locator('#hqFilter [data-hf="waiting"]').click(); await expect(rowB).toBeVisible(); // 단추로 고른 칸만 나오고, 열어 둔 대화라고 끼워 넣지 않는다
  await page.locator('#hqFilter [data-hf="all"]').click();
  await page.locator('#chat [data-pane-close]').click();
  await expect(page.locator('#hqView')).toBeVisible(); await expect(page.locator('#hqView #cmdIn')).toHaveValue('1/ 린트\n2/ '); await expect(page.locator('#list')).toBeHidden();
});

test('없는 번호로 쓴 지시는 보낼 수 없다', async ({ page }) => {
  // [L3·Neg][L2·BV] 화면에 없는 번호
  await gotoApp(page, app);
  const calls = app.aiCalls().length, a = sent(roomA), b = sent('room-b');
  await page.locator('#cmdIn').fill('9/ 전부 지워줘');
  await page.locator('#cmdGo').click();
  await expect(page.locator('#cmdPlan .plan .pi')).toHaveCount(1);
  await expect(page.locator('#cmdPlan .plan')).toContainText('9번 프로젝트가 없습니다');
  await expect(page.locator('#cmdPlan [data-send]')).toBeDisabled();
  await expect(page.locator('#cmdPlan [data-send]')).toHaveText('0개 보내기');
  expect(app.aiCalls().length).toBe(calls);
  expect([sent(roomA), sent('room-b')]).toEqual([a, b]);
});

test('쓰던 지시는 새로고침해도 남고, 그사이 프로젝트 순서가 바뀌어도 쓸 때의 번호 그대로다', async ({ page }) => {
  await gotoApp(page, app); const first = () => page.evaluate(() => hqRows().filter(r => r.n).map(r => [r.n, r.name]));
  const was = await first(); await page.locator('#cmdIn').fill('1/ 테스트 돌려줘');
  const move = (name, before) => page.evaluate(b => api('/api/projects/move', { json: b }).then(r => r.status), { name, before });
  expect(await move(was[1][1], was[0][1])).toBe(200);
  await page.reload(); await expect(page.locator('#cmdIn')).toHaveValue('1/ 테스트 돌려줘'); await expect(page.locator('#cmdGo')).toBeEnabled(); expect(await first()).toEqual(was);
  await page.locator('#cmdIn').fill(''); expect((await first())[0][1]).toBe(was[1][1]); // 비우면 지금 순서로 돌아간다
  await page.reload(); await page.waitForFunction(() => DASHDATA); await expect(page.locator('#cmdIn')).toHaveValue('');
  expect(await move(was[0][1], was[1][1])).toBe(200);
});

test('켜진 서버: 포트를 연 프로세스가 그 프로젝트의 서버로 보인다 (목록 표시까지)', async ({ page }) => {
  // [L1·EP] README "서버": 어느 프로젝트에서 무엇이 켜져 있는지. 켜기·끄기는 여기서 하지 않는다
  await gotoApp(page, app);
  await expect(page.locator('#projects [data-p="alpha-web"] .up')).toHaveCount(1);
  await expect(page.locator('#projects [data-p="beta-api"] .up')).toHaveCount(0);
  await page.locator('#filters [data-f="servers"]').click();
  await expect(page.locator('#listTitle')).toHaveText('켜진 서버');
  const row = page.locator('#dashList .dr.srv');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveClass(/\bon\b/);
  await expect(row).toContainText('5173');
  await expect(row).toContainText('alpha-web');
  expect(app.calls('lsof').length).toBeGreaterThan(0); // 가짜 lsof에게 물었다
});
