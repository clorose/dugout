// 다른 채팅과 주고받은 것: 보낸 쪽의 글과 lycao가 알리는 말을 나눠 보이고, 사용자가 한 말처럼 그리지 않는다 (lib/mail.mjs, ui/app/mail.js)
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko } from '../test/_ko.mjs';

const ASK = '안내 문구 두 개를 고쳐 주세요. (1) `water.js`의 알림 문구를 "물 줄 시간입니다"로 바꾸고, 다른 언어도 같은 뜻으로 맞춰 주세요. (2) 관련 테스트를 확인한 뒤 커밋하고 머지해 주세요.', ANSWER = '문구 두 개를 고쳤습니다.\n\n- 알림 문구는 한 문장으로 줄였습니다.\n- 테스트 12개를 통과했습니다.';
let app;
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    const cwd = a.proj('garden'), ai = (text, ts, id = 'claude', label = 'Claude') => ({ kind: 'ai', id, cli: id, label, turn: 1, ts, text }), me = (text, ts) => ({ kind: 'user', ts, text });
    a.seedRoom('words', { title: '화면 문구 담당', cwd, members: [{ id: 'agy', cli: 'agy', label: 'Antigravity' }], seen: Date.now(), history: [
      me('알림 문구 고치는 건 물 주기 채팅에 시켜', ago(500_000)), ai('물 주기 채팅에 요청했습니다. 끝나면 확인하겠습니다.', ago(480_000), 'agy', 'Antigravity'),
      { kind: 'system', event: 'told', ts: ago(470_000), text: ko('relay.told', { title: 'garden · 물 주기', text: ASK }) },
      me(`${ko('watch.doneMsg', { title: 'garden · 물 주기 (water)' })}\n${ko('relay.state', { state: ko('relay.merged', { into: 'main' }) })}\n${ko('relay.task', { task: '고친 문구를 확인하기' })}\n${ko('watch.lastAnswer')}\n${ANSWER}`, ago(300_000)),
      ai('고친 문구를 확인했습니다. 문제없습니다.', ago(280_000), 'agy', 'Antigravity')] });
    a.seedRoom('water', { title: '물 주기', cwd, seen: Date.now(), history: [
      me('물 주는 알림을 만들자', ago(900_000)), ai('알림을 만들었습니다.', ago(880_000)),
      me(`${ko('relay.from', { title: '화면 문구 담당 (words)' })}\n${ASK}\n${ko('relay.mine', { into: 'main' })}`, ago(460_000)), ai('문구 두 개를 고쳤습니다.', ago(320_000)),
      me(`${ko('uncommitted.first', { n: 1 })}\n${ko('uncommitted.files', { files: 'water.js' })}`, ago(310_000)), ai('커밋했습니다.', ago(305_000)), me('고마워', ago(200_000))] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const go = async (page, id) => { await gotoApp(page, app); await page.evaluate(id => open(id), id); await expect(page.locator('#log .m').first()).toBeVisible(); };
const shot = (page, name) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${name}.png` });

for (const [s, size] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) test(`주고받은 것은 한 줄로 접히고, 펼치면 상대의 글과 lycao의 안내가 나뉜다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size); await go(page, 'water'); const log = page.locator('#log'), part = (box, name) => box.locator(`[data-part="${name}"]`);
  const got = log.locator('[data-mail="tell"]'); await expect(got).toBeVisible(); await expect(part(got, 'text')).toBeHidden(); await expect(got.locator('.mpv')).toContainText('안내 문구 두 개를'); await shot(page, `mail-got-${s}`);
  await expect(log.locator('.m.me', { hasText: '안내 문구 두 개를' })).toHaveCount(0); await expect(log.locator('.m.me', { hasText: '고마워' })).toHaveCount(1); // 사용자가 한 말만 사용자의 모양이다
  await got.locator('summary').click(); await expect(part(got, 'text')).toContainText('물 줄 시간입니다'); await expect(part(got, 'text')).not.toContainText('git merge'); await expect(part(got, 'notes')).toContainText('git merge main'); await expect(part(got, 'notes')).not.toContainText('물 줄 시간입니다'); await shot(page, `mail-got-open-${s}`);
  await page.evaluate(() => refresh()); await expect(part(got, 'text')).toBeVisible(); // 다시 그려도 펼친 채로 둔다
  await go(page, 'words'); const sent = log.locator('[data-mail="sent"]'), back = log.locator('[data-mail="done"]'); await expect(sent).toBeVisible(); await expect(part(sent, 'text')).toBeHidden(); await shot(page, `mail-sent-${s}`);
  await sent.locator('summary').click(); await expect(part(sent, 'text')).toContainText('관련 테스트를 확인한 뒤'); await expect(part(sent, 'notes')).toHaveCount(0);
  await back.locator('summary').click(); await expect(part(back, 'text').locator('li')).toHaveCount(2); await expect(part(back, 'text')).not.toContainText('고친 문구를 확인하기'); await expect(part(back, 'notes')).toContainText('고친 문구를 확인하기'); await shot(page, `mail-sent-open-${s}`);
  await expect(log.locator('.m.me')).toHaveCount(1); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
