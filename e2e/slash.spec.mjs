// 1:1 채널의 / 명령 목록, /clear로 비운 화면, 위쪽의 현재·누적 토큰
import { test, expect } from '@playwright/test';
import { launch, gotoApp } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app; test.beforeAll(async () => { app = await launch({ projects: ['alpha-web'] }); }); test.afterAll(async () => { await app.stop(); });
const room = async (page, text = '비밀은 파랑') => {
  const { id } = await (await page.request.post(`${app.url}/api/rooms`, { data: { mode: 'solo', title: '색 이야기', cwd: app.proj('alpha-web'), seats: [{ cli: 'claude' }], text } })).json();
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(page.locator('#log')).toContainText('번째 답입니다'); await expect(page.locator('#stop')).toBeHidden(); return id;
};
const names = page => page.locator('#slash .sl code').allTextContents(), on = page => page.locator('#slash .sl[aria-selected="true"] code');

test('/를 치면 목록이 뜨고, 이어 치면 좁혀지고, 방향키·Tab·Enter·Esc가 듣는다', async ({ page }) => {
  await room(page); const inp = page.locator('#input'), menu = page.locator('#slash');
  await inp.pressSequentially('/'); await expect(menu).toBeVisible(); await expect.poll(() => names(page)).toEqual(['/clear', '/vsc', '/compact', '/context', '/my-skill']);
  const m = await menu.boundingBox(), i = await inp.boundingBox(); expect(m.y + m.height).toBeLessThanOrEqual(i.y); await page.screenshot({ path: test.info().outputPath('menu.png') });
  await expect(on(page)).toHaveText('/clear'); await page.keyboard.press('ArrowDown'); await expect(on(page)).toHaveText('/vsc'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await expect(on(page)).toHaveText('/my-skill');
  await inp.pressSequentially('co'); await expect.poll(() => names(page)).toEqual(['/compact', '/context']);
  await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(inp).toHaveValue('/co'); await expect(page.locator('#chat')).toBeVisible();
  await inp.pressSequentially('m'); await expect(menu).toBeVisible(); const before = app.calls('claude').filter(c => c.op === 'turn').length;
  await page.keyboard.press('Enter'); await expect(inp).toHaveValue('/compact '); await expect(menu).toBeHidden(); expect(app.calls('claude').filter(c => c.op === 'turn')).toHaveLength(before); // 붙일 말이 있으면 채우기만 한다
  for (const t of ['/Users/가', '그냥 / 글', '/compact 짧게']) { await inp.fill(t); await expect(menu, t).toBeHidden(); }
});

test('/clear: 채팅이 텅 비고 새 채팅처럼 시작한다. 누적 토큰은 줄지 않고, 앞 대화는 지난 대화에 따로 남는다', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dugout:toksum', '1')); const id = await room(page), log = page.locator('#log');
  await expect(page.locator('#tokSum')).toHaveText(ko('tok.sum', { n: '1,280' })); await expect(page.locator('#tokNow')).toHaveText(ko('tok.now', { n: '1,280' })); // 비운 적이 없으면 같다
  await page.locator('#input').pressSequentially('/cl'); await expect(page.locator('#slash')).toBeVisible(); await page.keyboard.press('Enter');
  await expect(log).toHaveText(ko('room.startSolo', { name: 'Claude' }), { timeout: 15000 }); // 새 채널과 같은 빈 화면
  await expect(page.locator('#input')).toHaveValue('');
  await expect(page.locator('#tokNow')).toHaveText(ko('tok.now', { n: '0' })); await expect(page.locator('#tokSum')).toHaveText(ko('tok.sum', { n: '1,280' })); await page.screenshot({ path: test.info().outputPath('cleared.png') });
  await page.locator('#input').fill('새 일'); await page.keyboard.press('Enter'); await expect(log).toContainText('번째 답입니다');
  await expect(page.locator('#tokNow')).toHaveText(ko('tok.now', { n: '1,280' })); await expect(page.locator('#tokSum')).toHaveText(ko('tok.sum', { n: '2,560' }));
  const last = app.calls('claude').filter(c => c.op === 'turn').at(-1).prompt; expect(last).toContain('새 일'); expect(last).not.toContain('비밀은 파랑');
  await gotoApp(page, app); await page.evaluate(i => open(i), id); await expect(log).toContainText('새 일'); await expect(log).not.toContainText('비밀은 파랑'); await page.screenshot({ path: test.info().outputPath('after.png') });
  await expect(page.locator('#filters [data-f="archive"]')).toContainText('1'); await page.locator('#filters [data-f="archive"]').click(); const row = page.locator('#dashList [data-arch]'); await expect(row).toHaveCount(1); await expect(row).toContainText('비밀은 파랑'); await page.screenshot({ path: test.info().outputPath('list.png') });
  await row.click(); const past = page.locator('#agentBody'); await expect(past).toContainText('비밀은 파랑'); await expect(past).not.toContainText('새 일'); await page.screenshot({ path: test.info().outputPath('past.png') });
  const del = page.locator('#agentActs [data-archs]'); await del.click(); await del.click(); await expect(row).toHaveCount(0);
});

test('위쪽에는 현재만 보이고, 누적은 설정에서 켠다. 바로 바뀌고 새로 열어도 그대로다', async ({ page }) => {
  // [L1][ST] 사용자가 정한 것: 현재 = 이번 대화에 쓴 합(/clear하면 0), 누적 = 모두 더한 것(/clear해도 그대로, 기본 꺼짐)
  const t = Date.now() - 600_000, use = (input, output) => ({ model: 'm', input, cached: 0, output }), ai = (k, u) => ({ kind: 'ai', id: 'claude', label: 'Claude', turn: k, ts: t + k * 1000, text: `답 ${k}`, usage: u });
  app.seedRoom('room-tok', { title: '토큰 세기', cwd: app.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'system', event: 'cleared', ts: t, text: '비움', used: use(5000, 500) }, { kind: 'user', ts: t + 500, text: '하나' }, ai(1, use(1000, 100)), { kind: 'system', event: 'compacted', ts: t + 1500, from: 333000, to: 20000, text: '압축' }, ai(2, use(2000, 200))] });
  await gotoApp(page, app); await page.evaluate(() => open('room-tok')); const now = page.locator('#tokNow'), sum = page.locator('#tokSum'), rows = page.locator('#usage tr'), seg = n => page.locator(`#sumSeg [data-toksum="${n}"]`);
  await expect(now).toHaveText(ko('tok.now', { n: '3,300' })); await expect(sum).toBeHidden(); await expect(page.locator('#roomTok button')).toHaveCount(1); // 눈 단추가 없다
  await page.evaluate(() => { lastView.ring = { input: 130_000, model: 'm', window: 1_000_000 }; roomRing(lastView); }); await expect(page.locator('#roomCtx')).toHaveAttribute('aria-label', /13%/); await expect(now).toHaveText(ko('tok.now', { n: '3,300' })); // 찬 정도는 동그라미에만
  await page.locator('#tokOpen').click(); await expect(rows).toHaveText([/3,000.*300/s]); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tok3-pc.png` });
  await page.evaluate(() => openSet('chat')); await expect(seg(0)).toHaveAttribute('aria-pressed', 'true'); await seg(1).click(); await expect(seg(1)).toHaveAttribute('aria-pressed', 'true'); await seg(1).scrollIntoViewIfNeeded(); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tok3-setting.png` });
  await page.keyboard.press('Escape'); await expect(sum).toHaveText(ko('tok.sum', { n: '8,800' })); await expect(rows).toHaveText([/3,000.*300/s, /8,000.*800/s]); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tok3-on.png` });
  await gotoApp(page, app); await page.evaluate(() => open('room-tok')); await expect(sum).toHaveText(ko('tok.sum', { n: '8,800' })); await expect(now).toHaveText(ko('tok.now', { n: '3,300' }));
  await page.evaluate(() => openSet('chat')); await seg(0).click(); await page.keyboard.press('Escape'); await expect(sum).toBeHidden(); await expect(now).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); await gotoApp(page, app); await page.evaluate(() => open('room-tok')); await expect(now).toHaveText(ko('tok.now', { n: '3,300' })); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tok3-phone.png` });
});

test('폰: 목록과 토큰이 화면을 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await room(page); await page.locator('#input').pressSequentially('/'); await expect(page.locator('#slash')).toBeVisible(); await expect.poll(async () => (await names(page)).length).toBe(4);
  const m = await page.locator('#slash').boundingBox(); expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x + m.width).toBeLessThanOrEqual(390); await page.screenshot({ path: test.info().outputPath('phone.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('압축한 자리는 가운데 한 줄로 나온다: 직접 한 것과 저절로 한 것을 다르게 적고, 폰에서도 넘치지 않는다', async ({ page }) => {
  const t = Date.now() - 600_000, ai = (k, text) => ({ kind: 'ai', id: 'claude', label: 'Claude', turn: k, ts: t + k * 1000, text });
  app.seedRoom('room-pack', { title: '압축한 대화', cwd: app.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'user', ts: t, text: '하나' }, ai(1, '첫 답'), { kind: 'system', event: 'compacted', ts: t + 2000, from: 333000, to: 20000, asked: true, text: '압축 완료 333k → 20k' }, ai(3, '둘째 답'), { kind: 'system', event: 'compacted', ts: t + 4000, from: 307000, to: 53000, auto: true, idle: true, text: '자동 압축 완료 307k → 53k' }] });
  await gotoApp(page, app); await page.evaluate(() => open('room-pack')); const l = page.locator('#log .sys.pack');
  await expect(l).toHaveText([`${ko('chat.packDone')} 33.3만 → 2만`, `${ko('chat.packAuto')} 30.7만 → 5.3만`]); await expect(l.nth(1)).toHaveAttribute('title', koRe('chat.packedIdle'));
  await page.screenshot({ path: test.info().outputPath('pack.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await expect(l.first()).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); await page.screenshot({ path: test.info().outputPath('pack-phone.png') });
});

test('압축이 끝난 채팅을 누르면 안 읽은 점이 사라진다', async ({ page }) => {
  const t = Date.now() - 60_000;
  app.seedRoom('room-packed', { title: '압축만 한 대화', cwd: app.proj('alpha-web'), seen: t + 1000, history: [{ kind: 'user', ts: t, text: '하나' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: t + 1000, text: '첫 답' }, { kind: 'user', ts: t + 2000, text: '/compact' }, { kind: 'system', event: 'compacted', ts: t + 3000, from: 135000, to: 44000, asked: true, text: '압축 완료 135k → 44k' }] });
  await gotoApp(page, app); await page.locator('#filters [data-f="active"]').click(); const row = page.locator('.dr[data-id="room-packed"]');
  await expect(row).toHaveClass(/unseen/); await row.click(); await expect(row).not.toHaveClass(/unseen/); await expect(page.locator('#projects [data-p="alpha-web"] .nb')).toHaveCount(0);
});

test('쉬는 대화 압축은 켜져 있고, 설정에서 끄면 다시 열어도 꺼져 있다', async ({ page }) => {
  await gotoApp(page, app); const go = async () => { await page.locator('#setBtn').click(); await page.locator('#setTab-models').click(); await page.locator('[data-fold="codex"]').click(); }, on = n => page.locator(`[data-aiset="compactCodex:${n}"]`), rest = page.locator('[data-ai="claude"] [data-aiset="compact:1"]');
  await go(); await expect(on(1)).toHaveAttribute('aria-pressed', 'true'); await page.screenshot({ path: test.info().outputPath('set.png') });
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/times')), on(0).click()]); await expect(on(0)).toHaveAttribute('aria-pressed', 'true'); await expect(rest).toHaveAttribute('aria-pressed', 'true'); /* 끈 AI만 꺼진다 */ await page.reload(); await go(); await expect(on(0)).toHaveAttribute('aria-pressed', 'true'); await expect(rest).toHaveAttribute('aria-pressed', 'true'); await on(1).click(); await expect(on(1)).toHaveAttribute('aria-pressed', 'true');
});

test('목록이 오기 전에 설정을 열어도, 목록이 오면 고른 값이 채워진다', async ({ page }) => {
  let go; const wait = new Promise(r => { go = r; }); await page.route('**/api/dashboard', async r => { await wait; await r.continue(); });
  await page.goto(app.url); await page.locator('#setBtn').click(); await page.locator('#setTab-git').click(); const on = page.locator('#pullSeg [aria-pressed="true"]'); await expect(on).toHaveCount(0);
  go(); await expect(on).toHaveCount(1); await page.locator('#setTab-brief').click(); await expect(page.locator('[data-time="read"]')).toBeEnabled();
});

test('/vsc: 작업 폴더를 여는 요청만 보내고 AI에게는 보내지 않는다', async ({ page }) => {
  const id = await room(page), asked = []; await page.route('**/api/rooms/*/vsc', r => { asked.push(decodeURIComponent(new URL(r.request().url()).pathname)); return r.fulfill({ json: { ok: true } }); }); // 진짜 VS Code를 켜지 않는다
  const turns = () => app.calls('claude').filter(c => c.op === 'turn').length, before = turns();
  await page.locator('#input').pressSequentially('/vs'); await expect(on(page)).toHaveText('/vsc'); await page.keyboard.press('Enter');
  await expect.poll(() => asked).toEqual([`/api/rooms/${id}/vsc`]); await expect(page.locator('#input')).toHaveValue(''); await expect(page.locator('#log .m.me')).toHaveCount(1); expect(turns()).toBe(before);
});
