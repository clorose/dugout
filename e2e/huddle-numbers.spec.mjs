// 허들: 대화마다 번호(1-1, 1-2), 쓰는 동안 누가 받는지, 한 줄로 줄인 대기 중, 맨 아래로 내린 오래 멈춘 프로젝트, 접힌 감독 칸
import { test, expect } from '@playwright/test';
import { launch, gotoApp, refreshNow, ago } from './_server.mjs';

let app, srvPid; const H = 3600_000, sent = id => app.history(id).filter(e => e.kind === 'user').map(e => e.text);
const talk = (id, title, project, at, text, seen, cli = 'claude') => app.seedRoom(id, { title, cwd: app.proj(project), seen, members: [{ id: cli, cli, label: cli }], history: [{ kind: 'user', ts: ago(at + 6e4), text: '해 줘' }, { kind: 'ai', id: cli, label: cli, turn: 1, ts: ago(at), text }] });
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api', 'gamma-cli'], seed(a) {
    app = a;
    talk('stale-a', '오래된 문의', 'alpha-web', 30 * H, '지난번에 정리했습니다.', ago(29 * H));
    talk('new-b', '결제 오류', 'beta-api', 6e4, '원인을 찾았습니다.\n\n고칠까요?', Date.now());
    talk('rest-b', '문서 정리', 'beta-api', 3 * H, '문서를 모두 정리했습니다.', ago(2 * H), 'codex');
    talk('new-g', '릴리스 노트', 'gamma-cli', 2 * 6e4, '초안을 썼습니다.', Date.now());
    srvPid = a.dummy('devserver'); a.fakeState('lsof.json', { listen: [{ pid: srvPid, port: 5173, cwd: a.proj('beta-api') }] });
  } });
  app.rules([{ tool: 'claude', reply: '커밋했습니다.' }, { tool: 'codex', reply: '고쳤습니다.' }]);
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const chips = page => page.locator('#cmdTo .tochip');

test('대화마다 번호가 붙고, 대기 중은 한 줄이고, 오래 멈춘 프로젝트는 맨 아래로 가고, 감독 칸은 접혀 있다', async ({ page }) => {
  await gotoApp(page, app); const rows = page.locator('#hqRows');
  await expect(rows.locator('.hq > .no')).toHaveText(['2', '3', '1']); // 번호는 왼쪽 순서 그대로고, 멈춘 것만 있는 1번이 아래로
  await expect(rows.locator('.hql:has([data-go="new-b"]) .kn')).toHaveText('2-1'); await expect(rows.locator('.hql:has([data-go="rest-b"]) .kn')).toHaveText('2-2');
  const rest = rows.locator('[data-go="rest-b"]'); await expect(rest).toContainText('문서 정리'); await expect(rest).not.toContainText('문서를 모두 정리했습니다.'); await expect(rest).toHaveAttribute('title', '문서를 모두 정리했습니다.');
  await expect(rows.locator('[data-go="new-b"]')).toContainText('고칠까요?'); await expect(rows.locator('.av:is(.v1, .v2, .v3)')).toHaveCount(0);
  await expect(rows.getByText('5173')).toBeHidden(); await rows.locator('.sv').hover(); await expect(rows.getByText('5173')).toBeVisible();
  await expect(page.locator('#hqAside')).toBeHidden(); await page.mouse.move(0, 0); await page.screenshot({ path: test.info().outputPath('huddle.png') });
  await page.getByRole('button', { name: '감독 꺼짐' }).click(); await expect(page.locator('#hqAside')).toBeVisible(); await page.getByRole('button', { name: '감독 꺼짐' }).click(); await expect(page.locator('#hqAside')).toBeHidden();
});

test('쓰는 동안 누가 받는지 보이고, 그사이 새 답이 와서 순서가 바뀌어도 번호는 그대로다', async ({ page }) => {
  await gotoApp(page, app); const calls = app.aiCalls().length;
  await page.locator('#cmdIn').fill('2/'); await expect(chips(page)).toHaveCount(1); await expect(chips(page)).toContainText('결제 오류');
  await page.locator('#cmdIn').fill('2/ 커밋해 2-2/ 다시 봐줘 3/ 확인 2-9/ 없는 것'); await expect(chips(page)).toHaveCount(4);
  await expect(chips(page).nth(1)).toContainText('문서 정리'); await expect(chips(page).nth(2)).toContainText('릴리스 노트'); await expect(chips(page).nth(3)).toContainText('2-9번 대화가 없습니다'); await expect(chips(page).nth(3)).toHaveClass(/no/);
  await page.screenshot({ path: test.info().outputPath('writing.png') });
  app.appendHistory('rest-b', { kind: 'ai', id: 'codex', label: 'codex', turn: 2, ts: Date.now(), text: '급합니다. 봐 주실래요?' }); await refreshNow(page); await expect(page.locator('[data-go="rest-b"]')).toContainText('봐 주실래요?');
  await expect(page.locator('.hql:has([data-go="rest-b"]) .kn')).toHaveText('2-2'); await expect(page.locator('.hql:has([data-go="new-b"]) .kn')).toHaveText('2-1');
  await page.reload(); await expect(page.locator('#cmdIn')).toHaveValue(/2-9/); await expect(page.locator('.hql:has([data-go="rest-b"]) .kn')).toHaveText('2-2'); // 새로고침해도
  await page.locator('#cmdIn').fill('번호 없이'); await expect(page.locator('#cmdTo')).toBeHidden(); expect(app.aiCalls().length).toBe(calls);
  await page.locator('#cmdIn').fill('');
});

test('번호를 누르면 그 대화 번호가 들어가고, "커밋해"는 보여 준 그 대화의 AI에게 간다', async ({ page }) => {
  await gotoApp(page, app); const kn = page.locator('.hql:has([data-go="new-g"]) .kn'); await kn.click(); await expect(page.locator('#cmdIn')).toHaveValue('3-1/ ');
  await page.locator('#cmdIn').pressSequentially('커밋해'); await expect(chips(page)).toContainText('릴리스 노트'); await page.keyboard.press('Enter');
  await expect(page.locator('#cmdPlan .pi')).toContainText('릴리스 노트'); await expect(page.locator('#cmdPlan')).not.toContainText('머지할 작업이 없습니다'); await expect(page.locator('#cmdTo')).toBeHidden();
  await page.locator('#cmdPlan [data-send]').click(); await expect.poll(() => sent('new-g')).toEqual(['해 줘', '커밋해']); expect(sent('new-b')).toEqual(['해 줘']);
  await expect.poll(() => app.history('new-g').findLast(e => e.kind === 'ai')?.text, { timeout: 15_000 }).toBe('커밋했습니다.');
});

test('브리핑이 쓴 답장 초안을 누르면 그 대화의 번호로 들어간다 (맨 위 대화가 아니어도)', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => { const t = DASHDATA.hq.flatMap(r => r.talks).filter(t => ['new-b', 'rest-b'].includes(t.id)); for (const x of t) x.draft = `${x.title} 초안`; renderHq(); });
  for (const id of ['new-b', 'rest-b']) { const box = page.locator(`#hqRows .hql:has([data-go="${id}"])`), n = await box.locator('.kn').innerText(); await box.locator('.hqd').click(); await expect(page.locator('#cmdIn')).toHaveValue(new RegExp(`(^|\\n)${n}/ .+ 초안$`)); }
  await page.locator('#cmdIn').fill('');
});

test('브리핑: 누르면 AI를 부르지 않고 무엇이 들어가는지 보여 주고, 빼거나 더한 것만 받는다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '돌아온 사용자가 빨리', reply: '{"items":[{"n":1,"line":"정리한 한 줄","ask":true,"draft":"응 그렇게 해"}]}' }]);
  const asked = () => app.aiCalls().filter(c => c.prompt.includes('돌아온 사용자가 빨리')), dlg = page.locator('#briefDlg'), box = dlg.locator('input[type=checkbox]');
  expect((await page.request.post(app.url + '/api/briefing', { data: {}, headers: { origin: app.url } })).ok()).toBe(false);
  await gotoApp(page, app); await page.evaluate(() => pickFilter('hq')); await page.locator('#hqBrief').click(); await expect(box.first()).toBeVisible(); expect(await box.count()).toBeGreaterThan(1);
  await expect(dlg.locator('input:checked')).not.toHaveCount(0); await expect(page.locator('#briefSum')).toContainText('자'); await page.screenshot({ path: test.info().outputPath('pick.png') });
  for (const x of await dlg.locator('input:checked').all().then(l => l.reverse())) await x.uncheck();
  await expect(page.locator('#briefGo')).toBeDisabled(); await box.last().check(); const id = await box.last().inputValue(); expect(asked()).toHaveLength(0);
  await page.locator('#briefGo').click(); await expect(dlg.locator('.bd')).toHaveCount(1, { timeout: 15_000 }); await expect(dlg.locator('.bd')).toContainText('정리한 한 줄'); await expect(dlg.locator('.bd')).toContainText('응 그렇게 해'); expect(asked()).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath('done.png') }); await page.setViewportSize({ width: 390, height: 844 }); await page.locator('#briefGo').click(); await expect(box.first()).toBeVisible(); await expect(dlg.locator(`label:has(input[value="${id}"])`)).toContainText('요약해 둠');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: test.info().outputPath('pick-phone.png') }); await page.keyboard.press('Escape'); await expect(dlg).toBeHidden(); expect(asked()).toHaveLength(1);
});

test('폰: 번호와 받는 곳이 화면을 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await gotoApp(page, app); await page.evaluate(() => pickFilter('hq')); await page.locator('#cmdIn').fill('2/ 커밋해 3/ 확인'); await expect(chips(page)).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: test.info().outputPath('phone.png') }); await page.locator('#cmdIn').fill('');
});
