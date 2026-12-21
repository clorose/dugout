// 모델·노력 수준 고르기 창(ui/app/picker.js): 1:1 방, 열린 Claude 세션, 토론 참가자 카드, 설정의 내 모델.
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, refreshNow, ago } from './_server.mjs';

let app, sess;
const post = (page, path, data) => page.request.post(app.url + path, { data });
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], sessions: true, seed(a) {
    const cwd = a.proj('alpha-web'), pid = a.dummy('claude');
    sess = { pid, id: 'sess-pick-0001', cwd, name: '모델 바꿀 세션' };
    a.claudeSession({ ...sess, turns: [{ role: 'user', text: '안녕', ts: ago(60_000) }, { role: 'ai', text: '안녕하세요.', ts: ago(50_000) }] });
    a.fakeState('tmux.json', { panes: [{ paneId: '%1', session: 'work', pid, cwd, title: '', screen: '' }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('1:1 방: 노력 수준과 모델을 고르면 다음 차례에 그 인자로 부르고, 다른 AI로 바꾸면 앞 대화를 받는다', async ({ page }) => {
  app.rules([{ tool: 'claude', reply: '첫 답입니다.' }, { tool: 'codex', reply: '이어받았습니다.' }]);
  const r = await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: '고르기 시험', seats: [{ cli: 'claude' }] }), { id } = await r.json();
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '고르기 시험');
  const btn = page.locator('#roomModel'), pick = page.locator('.mp');
  await expect(btn).toContainText('기본 모델');
  await btn.click();
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await pick.getByRole('radio', { name: '매우 높음' }).click();
  await expect(btn).toContainText('매우 높음');
  await expect.poll(() => app.state(id).members[0].model).toBe('opus@xhigh');
  await refreshNow(page);
  await expect(pick.getByRole('radio', { name: '매우 높음' })).toBeFocused(); // 5초 갱신이 창을 건드리지 않는다
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); // 옮기기만 해서는 바뀌지 않는다
  await expect(pick.getByRole('radio', { name: '중간' })).toBeFocused();
  expect(app.state(id).members[0].model).toBe('opus@xhigh');
  await page.keyboard.press('Escape');
  await expect(pick).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(page.locator('#chat')).toBeVisible(); // Esc가 방까지 닫지 않는다

  const send = async (text, reply) => { await page.locator('#input').fill(text); await page.locator('#send').click(); await expect(page.locator('#log .m:not(.me)').last()).toContainText(reply); };
  await send('파란색으로 정하자', '첫 답입니다.');
  const args = app.aiCalls().at(-1).args;
  expect([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]]).toEqual(['opus', 'xhigh']);

  await btn.click();
  await pick.getByRole('tab', { name: 'Codex' }).click();
  await expect(pick.locator('.mp-f')).toContainText('Codex에게 넘깁니다');
  await pick.locator('.mp-m', { hasText: '기본 모델' }).click();
  await expect.poll(() => app.state(id).members.map(m => m.cli)).toEqual(['codex']);
  await page.keyboard.press('Escape');
  await send('이어서 해줘', '이어받았습니다.');
  const call = app.aiCalls().at(-1);
  expect(call.tool).toBe('codex');
  expect(call.prompt).toContain('파란색으로 정하자');
  expect(call.prompt).toContain('첫 답입니다.');
});

test('열린 Claude 세션: 고른 것만 명령으로 보내고, 기록에 남으면 그것을 보인다', async ({ page }) => {
  await gotoApp(page, app); await openProject(page, 'alpha-web');
  await page.locator('#dashList .dr[data-agent="tmux:%1"]').click();
  const btn = page.locator('#agentModel'), pick = page.locator('.mp'), pasted = () => app.calls('tmux').filter(c => c.op === 'paste').map(c => c.text);
  await expect(btn).toContainText('Sonnet 4.5'); // 목록의 별칭이 아니라 실제로 쓰는 버전
  await btn.click();
  await expect(pick.getByRole('tab')).toHaveCount(0); // 열린 세션은 다른 AI로 바꿀 수 없다
  await expect(pick.locator('.mp-m', { hasText: '기본 모델' })).toHaveCount(0);
  await pick.getByRole('radio', { name: '높음', exact: true }).click();
  await expect(btn).toContainText('높음');
  await expect.poll(pasted).toEqual(['/effort high']);
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await expect.poll(pasted).toEqual(['/effort high', '/model opus']);
  await expect(btn).toContainText('Opus');
});

test('토론 참가자 카드와 설정의 내 모델에서도 노력 수준을 고른다', async ({ page }) => {
  const r = await post(page, '/api/rooms', { mode: 'debate', title: '토론 시험', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }, { cli: 'codex' }] }), { id } = await r.json();
  await gotoApp(page, app); await page.evaluate(x => { open(x); }, id);
  await page.evaluate(() => showProfile('claude', document.querySelector('#roomTitle') ?? document.body));
  await page.locator('.profile .mp-btn').click();
  await expect(page.locator('.mp').getByRole('tab')).toHaveCount(0); // 토론에서는 초대하고 내보낸다
  await page.locator('.mp').getByRole('radio', { name: '최대' }).click();
  await expect.poll(() => app.state(id).members[0].model).toBe('@max');
  await expect(page.locator('.profile .mp-btn')).toContainText('최대');
  await page.keyboard.press('Escape');

  await page.locator('#setBtn').click();
  const row = page.locator('#setPane-models .mdls li', { hasText: 'Sonnet' });
  await row.locator('select').selectOption('high');
  await expect.poll(() => app.rootJson('models.json').models.map(m => m.id)).toContain('claude:sonnet@high');
  await page.locator('#setTab-fns').click();
  await expect(page.locator('#fbase option:checked')).toContainText('Sonnet · 높음');
});
