// 채팅에서 다른 채팅에 묻기 ([[ask: 대화 | 물음]]): 물은 채팅에는 상자, 답한 채팅에는 한 줄. 답한 채팅은 새 답 표시도 기록도 바뀌지 않는다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, refreshNow, ago } from './_server.mjs';
import { ko, koRe, koPart, promptPart } from '../test/_ko.mjs';

let app;
const talk = (q, a, label = 'Claude', id = 'claude') => [{ kind: 'user', ts: ago(300_000), text: q }, { kind: 'ai', id, cli: id, label, turn: 1, ts: ago(240_000), text: a }];
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    const cwd = a.proj('garden');
    for (const s of ['1440', '390', 'x']) {
      a.seedRoom(`alarm-${s}`, { title: `알림 만들기 ${s}`, cwd, history: talk('화분마다 물 주는 알림을 넣자', '알림 화면을 만들고 있습니다.'), seen: Date.now() });
      a.seedRoom(`words-${s}`, { title: `화면 문구 ${s}`, cwd, members: [{ id: 'agy', cli: 'agy', label: 'Antigravity' }], history: talk('화면 문구를 봐 줘', '짧은 말이 좋습니다.', 'Antigravity', 'agy'), seen: Date.now() });
    }
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const go = async (page, id) => { await gotoApp(page, app); await page.evaluate(id => open(id), id); await expect(page.locator('#log .m').first()).toBeVisible(); };
const say = async (page, text) => { await page.locator('#input').fill(text); await page.locator('#input').press('Enter'); };
const status = async id => (await (await fetch(`${app.url}/api/dashboard`)).json()).rooms?.find?.(r => r.id === id) ?? Object.values(await (await fetch(`${app.url}/api/dashboard`)).json()).flat().find(r => r?.id === id);

for (const [s, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) test(`묻고 답을 받아 이어서 한다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size);
  app.rules([
    { tool: 'claude', match: koPart('ask.doneMsg'), reply: '고쳐 준 문구로 넣었습니다. `하루 한 번`, `하루 두 번` 중에 고릅니다.' },
    { tool: 'claude', match: '문구를 화면 문구 채팅에 물어봐', reply: `문구가 괜찮은지 물어보겠습니다.\n\n[[ask: 화면 문구 ${s} | 화분마다 알림 횟수를 고르는 버튼입니다. \`1회\` / \`2회\`로 쓰면 어떤가요?]]` },
    { tool: 'agy', match: '알림 횟수', hold: `hold-${s}`, reply: '`하루 한 번` / `하루 두 번`이 좋습니다. 숫자만 있으면 하루인지 한 주인지 알 수 없습니다.\n\n[[merge: 하지 말아야 할 것]]' },
  ]);
  app.hold(`hold-${s}`); const other = app.history(`words-${s}`);
  await go(page, `alarm-${s}`); await say(page, '문구를 화면 문구 채팅에 물어봐');
  const box = page.locator('#log .qtalk');
  await expect(box).toHaveCount(1); await expect(box.locator('summary')).toHaveText(ko('ask.out', { who: `Antigravity(화면 문구 ${s})` }), { timeout: 12_000 });
  await expect(box).toContainText(ko('ask.waiting', { ai: 'Antigravity' })); await expect(page.locator('#log')).not.toContainText('[[ask');
  expect((await status(`alarm-${s}`)).status).toBe('working'); expect((await status(`words-${s}`)).status).not.toBe('working');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ask-wait-${s}.png` });
  app.release(`hold-${s}`);
  await expect(box).toContainText('숫자만 있으면', { timeout: 12_000 }); await expect(box).not.toContainText('[[merge');
  await expect(page.locator('#log')).toContainText('고쳐 준 문구로 넣었습니다', { timeout: 12_000 });
  await expect(page.locator('#log')).not.toContainText('[lycao]'); // 깨운 말은 상자에 답이 있어 보이지 않는다
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ask-done-${s}.png` });
  await box.locator('summary').click(); await expect(box.locator('.qa').first()).toBeHidden(); await page.evaluate(() => refresh()); await page.waitForTimeout(500); await expect(box.locator('.qa').first()).toBeHidden(); // 접은 것은 그대로
  expect(app.history(`words-${s}`)).toEqual(other); expect((await status(`words-${s}`)).unseen).toBe(false);
  await go(page, `words-${s}`); const one = page.locator('#log .qtalk.in'); await expect(one.locator('summary')).toHaveText(ko('ask.in', { who: `Claude(알림 만들기 ${s})` })); await expect(one.locator('.qa').first()).toBeHidden();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ask-in-${s}.png` });
  await one.locator('summary').click(); await expect(one).toContainText('화분마다 알림 횟수'); 
});

test('취소하면 더 기다리지 않고, 늦게 온 답은 버린다. 없는 채팅이면 이유가 보인다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '물어보고 취소', reply: '[[ask: 화면 문구 x | 천천히 답해 줘]]' }, { tool: 'claude', match: '없는 채팅', reply: '[[ask: 달나라 이야기 | 있어?]]' }, { tool: 'claude', match: koPart('ask.noTalk'), reply: '그런 채팅이 없습니다.' }, { tool: 'agy', match: '천천히', hold: 'hold-x', reply: '늦은 답' }]);
  app.hold('hold-x'); await go(page, 'alarm-x'); await say(page, '물어보고 취소');
  await expect(page.locator('#log')).toContainText(ko('ask.only')); await expect(page.locator('#log .qw')).toContainText(ko('ask.waiting', { ai: 'Antigravity' }), { timeout: 12_000 });
  await page.locator('#log [data-askx]').click(); await expect(page.locator('#log .qw')).toHaveText(ko('ask.cancelled')); expect((await status('alarm-x')).status).not.toBe('working');
  app.release('hold-x'); await page.waitForTimeout(1500); await expect(page.locator('#log')).not.toContainText('늦은 답');
  await say(page, '없는 채팅에 물어봐'); await expect(page.locator('#log .qw.bad')).toHaveText(ko('ask.failed', { msg: ko('ask.noTalk') }), { timeout: 12_000 });
});
