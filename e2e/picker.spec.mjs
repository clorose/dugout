// 모델·노력 수준 고르기 창(ui/app/picker.js): 1:1 방, 열린 Claude 세션, 토론 참가자 카드, 설정의 내 모델.
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, refreshNow, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app, sess;
const post = (page, path, data) => page.request.post(app.url + path, { data });
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], sessions: true, seed(a) {
    const cwd = a.proj('alpha-web'), pid = a.dummy('claude');
    sess = { pid, id: 'sess-pick-0001', cwd, name: '모델 바꿀 세션' };
    a.claudeSession({ ...sess, turns: [{ role: 'user', text: '안녕', perm: 'bypassPermissions', ts: ago(60_000) }, { role: 'ai', text: '안녕하세요.', ts: ago(50_000) }] });
    a.fakeState('tmux.json', { panes: [{ paneId: '%1', session: 'work', pid, cwd, title: '', screen: '' }, ...['codex', 'agy'].map((c, i) => ({ paneId: `%${i + 2}`, session: c, pid: a.dummy(c), cwd, title: '', screen: '' }))] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('1:1 방: 노력 수준과 모델을 고르면 다음 차례에 그 인자로 부르고, 다른 AI로 바꾸면 앞 대화를 받는다', async ({ page }) => {
  app.rules([{ tool: 'claude', reply: '첫 답입니다.' }, { tool: 'codex', reply: '이어받았습니다.' }]);
  const r = await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: '고르기 시험', seats: [{ cli: 'claude' }] }), { id } = await r.json();
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '고르기 시험');
  const btn = page.locator('#roomModel'), pick = page.locator('.mp');
  await expect(btn).toContainText(ko('common.defaultModel'));
  await btn.click();
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await pick.getByRole('radio', { name: ko('effort.xhigh') }).click();
  await expect(btn).toContainText(ko('effort.xhigh'));
  await expect.poll(() => app.state(id).members[0].model).toBe('opus@xhigh');
  await refreshNow(page);
  await expect(pick.getByRole('radio', { name: ko('effort.xhigh') })).toBeFocused(); // 5초 갱신이 창을 건드리지 않는다
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); // 옮기기만 해서는 바뀌지 않는다
  await expect(pick.getByRole('radio', { name: ko('effort.medium') })).toBeFocused();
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
  await expect(pick.locator('.mp-f')).toContainText(ko('pick.swapNote', { name: 'Codex' }));
  await pick.locator('.mp-m', { hasText: ko('common.defaultModel') }).click();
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
  await expect(pick.locator('.mp-m', { hasText: ko('common.defaultModel') })).toHaveCount(0);
  await pick.getByRole('radio', { name: ko('effort.high'), exact: true }).click();
  await expect(btn).toContainText(ko('effort.high'));
  await expect.poll(pasted).toEqual(['/effort high']);
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await expect.poll(pasted).toEqual(['/effort high', '/model opus']);
  await expect(btn).toContainText('Opus');
});

test('열린 Codex·Antigravity 터미널: 그 CLI가 받는 한 줄로 바꾼다', async ({ page }) => {
  await page.route('**/api/models/agy', r => r.fulfill({ json: [{ id: 'gemini-helium-high', name: 'Gemini Helium (High)' }, { id: 'gemini-helium-low', name: 'Gemini Helium (Low)' }] }));
  await page.route('**/api/models/codex', r => r.fulfill({ json: [{ id: 'gpt-lab', name: 'GPT Lab', efforts: ['low', 'high'] }] }));
  await gotoApp(page, app); await openProject(page, 'alpha-web'); const btn = page.locator('#agentModel'), pick = page.locator('.mp'), last = () => app.calls('tmux').filter(c => c.op === 'paste').at(-1)?.text;
  await page.locator('#dashList .dr[data-agent="tmux:%2"]').click(); await expect(btn).toBeEnabled({ timeout: 15_000 }); await btn.click(); await pick.locator('.mp-m', { hasText: 'GPT Lab' }).click(); await expect.poll(last).toBe('/model gpt-lab');
  await pick.getByRole('radio', { name: ko('effort.high'), exact: true }).click(); await expect.poll(last).toBe('/model gpt-lab --reasoning=high'); await page.keyboard.press('Escape');
  await page.locator('#dashList .dr[data-agent="tmux:%3"]').click(); await expect(btn).toBeEnabled({ timeout: 15_000 }); await btn.click(); await pick.locator('.mp-m', { hasText: 'Helium (Low)' }).click(); await expect.poll(last).toBe('/model gemini-helium-low');
});

test('권한: 1:1 방에서 고르면 켜 둔 AI에 신호로 바꾸고, 토론에는 없고, 열린 세션은 보여 주기만 한다', async ({ page }) => {
  app.rules([{ tool: 'claude', reply: '했습니다.' }]);
  const r = await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: '권한 시험', seats: [{ cli: 'claude' }] }), { id } = await r.json();
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '권한 시험');
  const btn = page.locator('#roomPerm'), menu = page.getByRole('menu', { name: ko('perm.title') });
  await expect(btn).toHaveAccessibleName(`${ko('perm.title')}: ${ko('perm.edit')}`);
  await btn.click();
  await expect(menu.getByRole('menuitemradio')).toHaveText([koRe('perm.read'), koRe('perm.plan'), koRe('perm.ask'), koRe('perm.edit'), koRe('perm.auto'), koRe('perm.full')]);
  await expect(menu.getByRole('menuitemradio', { name: ko('perm.edit') })).toBeFocused();
  await refreshNow(page);
  await page.keyboard.press('ArrowUp'); await expect(menu.getByRole('menuitemradio', { name: ko('perm.ask') })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(btn).toBeFocused();
  expect(app.state(id).members[0].perm).toBeUndefined(); // 옮기기만 해서는 바뀌지 않는다
  await btn.click(); await menu.getByRole('menuitemradio', { name: ko('perm.full') }).click();
  await expect(menu).toHaveCount(0); await expect(btn).toHaveAccessibleName(`${ko('perm.title')}: ${ko('perm.full')}`);
  await expect.poll(() => app.state(id).members[0].perm).toBe('full');
  await page.locator('#input').fill('고쳐줘'); await page.locator('#send').click();
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('했습니다.');
  const first = app.aiCalls().at(-1); expect(first.args.join(' ')).toContain('--permission-mode bypassPermissions');
  await btn.click(); await menu.getByRole('menuitemradio', { name: ko('perm.read') }).click();
  await expect.poll(() => app.state(id).members[0].perm).toBe('read');
  await page.locator('#input').fill('봐줘'); await page.locator('#send').click();
  await expect.poll(() => app.aiCalls().at(-1).prompt).toContain('봐줘');
  // 새로 띄우지 않고 같은 프로세스에 신호로 바꿨다. 바뀐 것은 다음 말에 알림으로도 적힌다
  expect(app.aiCalls().at(-1).pid).toBe(first.pid); expect(app.aiCalls().at(-1).prompt).toContain(`${ko('perm.full')} → ${ko('perm.read')}`);
  expect(app.calls('claude').filter(c => c.request?.subtype === 'set_permission_mode').map(c => c.request.mode)).toEqual(['default']);

  await page.locator('#dashList .dr[data-agent="tmux:%1"]').click();
  const open1 = page.locator('#agentPerm');
  await expect(open1).toHaveAccessibleName(`${ko('perm.title')}: ${ko('perm.full')}`);
  await open1.click(); await expect(menu.getByRole('menuitemradio')).toHaveCount(1); await expect(menu).toContainText(ko('perm.elsewhere'));
  await page.keyboard.press('Escape');

  const d = await (await post(page, '/api/rooms', { mode: 'debate', title: '권한 없는 토론', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }, { cli: 'codex' }] })).json();
  await page.evaluate(x => { open(x); }, d.id);
  await expect(page.locator('#title')).toContainText('권한 없는 토론'); await expect(btn).toBeHidden();
  expect((await post(page, `/api/rooms/${d.id}/perm`, { who: 'claude', perm: 'full' })).status()).toBe(400);
});

test('승인 요청: AI가 물으면 목록과 방에 보이고, 허락·거절이 그 AI에게 간다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '지워', ask: { tool: 'Bash', input: { command: 'rm old.txt' } }, reply: '지웠습니다.' }, { tool: 'claude', match: '고쳐', ask: { tool: 'Edit', input: { file_path: 'a.js', old_string: 'let a', new_string: 'const a' } }, reply: '고쳤습니다.', denied: '안 고쳤습니다.' }]);
  const { id } = await (await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: '허락 시험', seats: [{ cli: 'claude' }] })).json();
  expect((await post(page, `/api/rooms/${id}/answer`, { ask: 'x', allow: true })).status()).toBe(400);
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '허락 시험');
  const log = page.locator('#log'), card = log.locator('.att.ask.open');
  await page.locator('#input').fill('지워줘'); await page.locator('#send').click();
  await expect(card).toContainText(ko('ask.run')); await expect(card).toContainText('rm old.txt'); await expect(page.locator('#typing')).toContainText(ko('room.askingYou', { name: 'Claude' }));
  await refreshNow(page); await expect(page.locator('#dashList .dr', { hasText: '허락 시험' })).toContainText(ko('status.blocked'));
  await card.getByRole('button', { name: ko('act.allow') }).click();
  await expect(log.locator('.att.ask.yes')).toContainText(ko('ask.allowed')); await expect(log.locator('.att.ask.yes')).toContainText('rm old.txt'); await expect(log.locator('.sys', { hasText: ko('ask.allowed') })).toHaveCount(0); await expect(log.locator('.m:not(.me)').last()).toContainText('지웠습니다.'); await expect(card).toHaveCount(0);
  await page.locator('#input').fill('고쳐줘'); await page.locator('#send').click();
  await expect(card.locator('.del')).toHaveText('-let a'); await expect(card.locator('.add')).toHaveText('+const a');
  await card.getByRole('button', { name: ko('act.deny') }).click();
  await expect(log.locator('.m:not(.me)').last()).toContainText('안 고쳤습니다.'); await expect(log.locator('.att.ask.no')).toContainText(ko('ask.denied'));
  const [a, b] = app.aiCalls().slice(-2); expect([a.prompt, b.prompt].map(p => /지워줘|고쳐줘/.exec(p)[0])).toEqual(['지워줘', '고쳐줘']); expect(a.pid).toBe(b.pid);
});

test('토론 참가자 카드와 설정의 내 모델에서도 노력 수준을 고른다', async ({ page }) => {
  const r = await post(page, '/api/rooms', { mode: 'debate', title: '토론 시험', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }, { cli: 'codex' }] }), { id } = await r.json();
  await gotoApp(page, app); await page.evaluate(x => { open(x); }, id);
  await page.evaluate(() => showProfile('claude', document.querySelector('#roomTitle') ?? document.body));
  await page.locator('.profile .mp-btn').click();
  await expect(page.locator('.mp').getByRole('tab')).toHaveCount(0); // 토론에서는 초대하고 내보낸다
  await page.locator('.mp').getByRole('radio', { name: ko('effort.max') }).click();
  await expect.poll(() => app.state(id).members[0].model).toBe('@max');
  await expect(page.locator('.profile .mp-btn')).toContainText(ko('effort.max'));
  await page.keyboard.press('Escape');

  await page.locator('#setBtn').click(); await page.locator('#setPane-models [data-fold="claude"]').click();
  const row = page.locator('#setPane-models .mdls li', { hasText: 'Sonnet' });
  await row.locator('select').selectOption('high');
  await expect.poll(() => app.rootJson('models.json').models.map(m => m.id)).toContain('claude:sonnet@high');
  await page.locator('#setTab-fns').click();
  await expect(page.locator('#fbase')).toContainText('Sonnet'); await expect(page.locator('#fbase .ef')).toHaveText(ko('effort.high'));
});

// Safari는 누른 단추에 초점을 주지 않아서, 고른 뒤에는 초점이 문서 전체에 있다
test('모델을 고른 뒤 초점이 창 밖에 있어도 Esc는 모델 창만 닫고 대화는 그대로 둔다', async ({ page }) => {
  const r = await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: 'Esc 시험', seats: [{ cli: 'claude' }] }), { id } = await r.json();
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await page.locator('#roomModel').click(); await page.locator('.mp .mp-m', { hasText: 'Opus' }).click(); await expect.poll(() => app.state(id).members[0].model).toMatch(/^opus/);
  await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Escape'); await expect(page.locator('.mp')).toHaveCount(0); await expect(page.locator('#chat')).toBeVisible();
});

// 근거: 사용자 요구. 노력 수준을 고르지 않았으면 기본이 무엇인지 보이고, 고르면 고른 것만 보인다
test('채팅의 모델 버튼: 고르지 않은 노력 수준은 기본이 무엇인지 보인다', async ({ page }) => {
  const r = await post(page, '/api/rooms', { mode: 'solo', cwd: app.proj('alpha-web'), title: '기본 노력', seats: [{ cli: 'claude', model: 'opus' }] }), { id } = await r.json();
  const ef = page.locator('#roomModel .ef'), dft = ko('effort.defaultOf', { level: ko('effort.medium') });
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(ef).toHaveText(dft);
  await page.locator('#roomModel').click(); await expect(page.locator('.mp-e .v')).toHaveText(dft);
  await page.locator('.mp-s [data-e="high"]').click(); await expect(ef).toHaveText(ko('effort.high'));
  await page.locator('.mp-e [data-e=""]').click(); await expect(ef).toHaveText(dft);
});

// 근거: 사용자 요구. 기본 모델이면 무엇이 켜지는지 이름이 보여야 한다. 그 AI의 설정에 적힌 것이고, 모르면 이름 없이 '기본 모델'이다
test('새 채널: 기본 모델 옆에 실제로 켜지는 모델 이름이 나온다', async ({ page }) => {
  await page.route('**/api/adapters', async r => { const l = await (await r.fetch()).json(), of = id => l.find(a => a.id === id); of('claude').usual = { model: 'opus', effort: null }; of('codex').usual = { model: 'gpt-7-test', effort: 'low' }; await r.fulfill({ json: l }); });
  await gotoApp(page, app); await page.evaluate(() => openNew('', 'solo')); const btn = page.locator('#seatBtn0'), first = page.locator('.mp .mp-m').first();
  await expect(btn).toContainText('Opus 5.6'); await btn.click(); await expect(first).toContainText(ko('set.follow', { name: 'Opus 5.6' }));
  await page.locator('.mp [data-tab="codex"]').click(); await expect(first).toContainText(ko('set.follow', { name: `gpt-7-test · ${ko('effort.low')}` })); await page.locator('.mp [data-tab="agy"]').click(); await expect(first).toHaveText(ko('common.defaultModel'));
});
