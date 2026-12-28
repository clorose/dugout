// 그룹 채팅: 있는 채팅을 골라 만들고, 모두 읽고 할 말 있는 AI만 답하고, @로 부르고, 초대하고 내보낸다. 원래 채팅은 바뀌지 않는다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';

let app;
const AI = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
const CHATS = [['alarm', 'claude', '알림 만들기', '알림 화면을 만들고 있습니다.'], ['data', 'codex', '계절 자료 정리', '화분 24종을 정리했습니다.'], ['words', 'agy', '화면 문구', '짧은 말이 좋습니다.'], ['photo', 'claude', '화분 이미지', '이미지를 줄였습니다.']];
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    const cwd = a.proj('garden');
    CHATS.forEach(([id, cli, title, text], i) => a.seedRoom(id, { title, cwd, members: [{ id: cli, cli, label: AI[cli] }], history: [{ kind: 'user', ts: ago(900_000 + i * 60_000), text: `${title} 해 줘` }, { kind: 'ai', id: cli, cli, label: AI[cli], turn: 1, ts: ago(840_000 + i * 60_000), text }], seen: Date.now() }));
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const say = async (page, text) => { await page.locator('#input').fill(text); await page.locator('#send').click(); };
const shot = (page, name) => process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}/group-${name}.png` }) : null;
const pickRow = (page, title) => page.locator('#guestList .adi', { hasText: title });

for (const [s, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) test(`채팅을 골라 만들고, 모두 읽고, @로 부르고, 초대하고 내보낸다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size); const before = Object.fromEntries(CHATS.map(([id]) => [id, app.history(id)]));
  app.rules([
    { tool: 'codex', match: '두 번 보내면', reply: '여름에는 두 번이 필요한 화분이 있습니다.' },
    { tool: 'claude', match: '두 번 보내면', reply: '[[pass]]' },
    { tool: 'agy', match: '두 번 보내면', hold: `hold-${s}`, reply: '아침 한 번이면 충분해 보입니다.' },
    { tool: 'claude', match: '문구는 누가', reply: '화분마다 횟수를 고르게 하겠습니다. @Antigravity 버튼 문구를 어떻게 쓸까요?' },
    { tool: 'agy', match: '버튼 문구를 어떻게', reply: '`하루 한 번` / `하루 두 번`이 좋습니다.' },
  ]);
  app.hold(`hold-${s}`);
  await gotoApp(page, app); await page.evaluate(() => openNew('', 'solo'));
  await page.locator('#modeSeg [data-mode="group"]').click(); await expect(page.locator('#create')).toBeDisabled(); await expect(page.locator('#cwdBtn')).toBeHidden();
  await page.locator('#guestList .gq').fill('자료'); await expect(page.locator('#guestList .adi')).toHaveCount(1); await pickRow(page, '계절 자료 정리').click(); await expect(page.locator('#create')).toBeDisabled();
  await page.locator('#guestList .gq').fill(''); await pickRow(page, '알림 만들기').click(); await pickRow(page, '화면 문구').click(); await expect(page.locator('#guestOn .gchip')).toHaveCount(3); await shot(page, `new-${s}`);
  await page.locator('#newForm [name="text"]').fill('물 주기 알림을 하루에 두 번 보내면 귀찮을까?'); await page.locator('#create').click();
  const log = page.locator('#log');
  await expect(log).toContainText('여름에는 두 번이 필요한', { timeout: 12_000 }); await expect(log.locator('.passln')).toHaveText('Claude 읽고 넘김', { timeout: 12_000 });
  await expect(page.locator('#typing')).toHaveText('Antigravity(화면 문구) 읽는 중', { timeout: 12_000 }); app.release(`hold-${s}`);
  await expect(log).toContainText('아침 한 번이면', { timeout: 12_000 }); await expect(page.locator('#stop')).toBeHidden({ timeout: 12_000 });
  // @: 이름을 고르고, 부른 AI만 답하고, AI가 부른 AI가 이어서 답한다
  const n = app.aiCalls().length; await page.locator('#input').pressSequentially('@Cla'); await expect(page.locator('#slash .sl')).toHaveCount(1); await shot(page, `call-${s}`);
  await page.locator('#input').press('Enter'); await expect(page.locator('#input')).toHaveValue('@Claude '); await page.locator('#input').pressSequentially('그럼 문구는 누가 정해?'); await page.locator('#send').click();
  await expect(log).toContainText('하루 두 번이 좋습니다', { timeout: 12_000 }); await expect(page.locator('#stop')).toBeHidden({ timeout: 12_000 }); expect(app.aiCalls().slice(n).map(c => c.tool)).toEqual(['claude', 'agy']);
  await expect(log.locator('b.at')).toHaveText(['@Claude', '@Antigravity']); await shot(page, `talk-${s}`);
  // 원래 채팅은 그대로다
  for (const [id] of CHATS) expect(app.history(id)).toEqual(before[id]);
  // 대화상대: 초대하고 내보낸다
  await expect(page.locator('#peopleBtn .cnt')).toHaveText('4명'); await page.locator('#peopleBtn').click(); await page.locator('#invite .adi', { hasText: '화분 이미지' }).click();
  await expect(page.locator('#inRoom .person')).toHaveCount(4); await expect(page.locator('#inRoom')).toContainText('Claude 2'); await shot(page, `people-${s}`);
  for (let i = 4; i > 2; i--) { await page.locator('#inRoom [data-leave]').last().click(); await expect(page.locator('#inRoom .person')).toHaveCount(i - 1); } await expect(page.locator('#inRoom [data-leave]')).toHaveCount(0);
  await page.locator('#closePeople').click(); if (s === '1440') { await page.evaluate(() => { FILTER = 'active'; renderDash(); }); await expect(page.locator('#dashList .dr', { hasText: '물 주기 알림' }).first()).toContainText('그룹 채팅'); await shot(page, `list-${s}`); }
  // 토론 목록에는 없다. 감독이 보는 브리핑에도 없다
  expect((await (await fetch(`${app.url}/api/search?q=&mode=debate`)).json()).total).toBe(0);
});
