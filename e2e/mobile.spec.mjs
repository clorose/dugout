// 폰(390px, 터치). playwright.config.mjs의 mobile 프로젝트만 이 파일을 돌린다.
// AGENTS.md 품질·안전: "데스크톱(1440px)과 폰(390px) 둘 다 확인한다", "답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다"
import { test, expect } from '@playwright/test';
import { launch, gotoApp, overflowX, refreshNow, ago } from './_server.mjs';

let app;
const LONG_URL = 'https://example.invalid/' + 'very-long-path-segment-'.repeat(12) + 'end';
const LONG_TITLE = '아주긴제목이줄바꿈없이이어질때화면밖으로밀려나지않는지확인하는채널이름입니다'.repeat(2);
const ANSWER = [
  '배포 전에 확인할 것을 정리했습니다.',
  `주소: ${LONG_URL}`,
  '```sh\n' + 'pnpm --filter very-long-workspace-package-name run build --mode production --verbose --no-cache && echo done' + '\n```',
  ...Array.from({ length: 10 }, (_, i) => `- 확인 ${i + 1}: 환경 변수 ${i + 1}번이 운영 값과 같은지 봅니다.`),
  '끝 줄: 이대로 배포를 시작할까요?',
].join('\n\n');

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api'], seed(app) {
    app.seedRoom('room-m1', { title: LONG_TITLE, cwd: app.proj('alpha-web'), history: [
      { kind: 'user', ts: ago(300_000), text: `배포 전에 볼 것 알려줘 ${LONG_URL}` },
      { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(240_000), text: ANSWER, usage: { input: 3100, output: 420, model: 'claude-sonnet-4-5' } },
    ] });
    app.seedRoom('room-m2', { title: '토론: 로그 보관 기간', mode: 'debate', cwd: app.proj('beta-api'), members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }], history: [
      { kind: 'user', ts: ago(900_000), text: '로그를 며칠 보관할까' },
      { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(800_000), text: '30일이면 충분합니다.' },
      { kind: 'ai', id: 'codex', label: 'Codex', turn: 2, ts: ago(700_000), text: '감사 대응을 생각하면 90일이 낫습니다.' },
    ] });
    app.seedTrash('room-m3', { title: LONG_TITLE, cwd: app.proj('alpha-web') });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('폰: 브리핑·메뉴·목록·대화·새 채널·휴지통이 긴 제목과 긴 줄이 있어도 가로로 넘치지 않는다', async ({ page }) => {
  // [Inv][L2·BV] 줄바꿈 없는 긴 제목·주소·코드 줄
  expect(page.viewportSize().width).toBe(390);
  const at = async name => expect(await overflowX(page), `${name} 화면 가로 넘침(px)`).toBe(0);
  await gotoApp(page, app);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list'); await at('브리핑');
  await page.locator('#mgrRow button').tap(); await expect(page.locator('#cmdIn')).toBeInViewport(); await at('감독'); await page.locator('#hqBack').tap();
  await page.locator('#listBack').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'nav');
  await at('메뉴');
  await page.locator('#projects [data-p="alpha-web"]').tap({ position: { x: 22, y: 16 } });
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');
  await expect(page.locator('#dashList .dr[data-id="room-m1"]')).toBeVisible();
  await at('목록');
  await page.locator('#dashList .dr[data-id="room-m1"]').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'detail');
  await expect(page.locator('#log')).toContainText('끝 줄: 이대로 배포를 시작할까요?');
  await at('대화');
  // 긴 코드 줄은 그 블록 안에서만 옆으로 밀린다
  const pre = page.locator('#log pre').first();
  expect(await pre.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);

  await page.locator('#back').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');
  await page.locator('#listBack').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'nav');
  await page.locator('#filters [data-f="trash"]').tap();
  await expect(page.locator('#dashList .dr[data-trash="room-m3"]')).toBeVisible();
  await at('휴지통');
  await page.locator('#listBack').tap();
  await page.locator('#newBtn').tap();
  await expect(page.locator('#newView')).toBeVisible();
  await at('새 채널');
  await page.locator('#newBack').tap();
  await expect(page.locator('#newView')).toBeHidden();
});

test('폰: 대화를 열면 마지막 답의 끝과 답장 칸이 한 화면에 있고, 위로 올리면 답 전문을 읽을 수 있다', async ({ page }) => {
  // [Inv] 답장하는 곳에 마지막 답 전문이 같이 보인다 (폰에서는 한 화면에 다 못 담으므로: 끝이 보이고, 줄임 없이 이어 읽힌다)
  await gotoApp(page, app);
  await page.locator('#listBack').tap();
  await page.locator('#projects [data-p="alpha-web"]').tap({ position: { x: 22, y: 16 } });
  await page.locator('#dashList .dr[data-id="room-m1"]').tap();
  const answer = page.locator('#log .m:not(.me) .text').last();
  await expect(answer.locator('p').last()).toHaveText('끝 줄: 이대로 배포를 시작할까요?');
  await expect(answer.locator('p').last()).toBeInViewport();
  await expect(page.locator('#input')).toBeInViewport();
  await expect(page.locator('#send')).toBeInViewport();
  for (let i = 1; i <= 10; i++) await expect(answer).toContainText(`확인 ${i}: 환경 변수 ${i}번`);
  await expect(answer).toContainText(LONG_URL);
  await answer.locator('p').first().scrollIntoViewIfNeeded();
  await expect(answer.locator('p').first()).toBeInViewport();
  // 위쪽을 읽는 중에 갱신이 지나가도 그 자리다
  const y = (await answer.locator('p').first().boundingBox()).y;
  await refreshNow(page);
  expect((await answer.locator('p').first().boundingBox()).y).toBe(y);
});

test('폰: 토론 대화와 참가자 패널을 열고 닫아도 넘치지 않는다', async ({ page }) => {
  // [L1] 폰에서 참가자 보기
  await gotoApp(page, app);
  await page.locator('#listBack').tap();
  await page.locator('#projects [data-p="beta-api"]').tap({ position: { x: 22, y: 16 } });
  await page.locator('#dashList [data-ptab="debate"]').tap(); // 토론은 따로 탭에 있다
  await page.locator('#dashList .dr[data-id="room-m2"]').tap();
  await expect(page.locator('#log')).toContainText('감사 대응을 생각하면 90일이 낫습니다.');
  await page.locator('#peopleBtn').tap();
  await expect(page.locator('#people')).toHaveClass(/open/);
  await expect(page.locator('#inRoom')).toContainText('Codex');
  expect(await overflowX(page)).toBe(0);
});

test('폰: 새로 누른 대화가 늦게 와도 앞에서 보던 대화가 남아 있지 않는다', async ({ page }) => {
  await gotoApp(page, app); await page.locator('#listBack').tap();
  await page.locator('#projects [data-p="beta-api"]').tap({ position: { x: 22, y: 16 } }); await page.locator('#dashList [data-ptab="debate"]').tap(); await page.locator('#dashList .dr[data-id="room-m2"]').tap();
  const log = page.locator('#log'); await expect(log).toContainText('감사 대응을 생각하면 90일이 낫습니다.'); await page.locator('#back').tap(); await page.locator('#listBack').tap();
  let go; const held = new Promise(r => { go = r; }); await page.route('**/api/rooms/room-m1/events*', async r => { await held; await r.continue(); });
  await page.locator('#projects [data-p="alpha-web"]').tap({ position: { x: 22, y: 16 } }); await page.locator('#dashList .dr[data-id="room-m1"]').tap();
  await expect(page.locator('#title')).toContainText(LONG_TITLE.slice(0, 20)); await expect(log).not.toContainText('감사 대응'); await expect(log.locator('.dload')).toBeVisible(); await expect(page.locator('#peopleBtn')).toBeHidden(); await expect(page.locator('#roomActs [data-switch]')).toHaveCount(0); await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath('loading.png') });
  go(); await expect(log).toContainText('끝 줄: 이대로 배포를 시작할까요?'); await expect(log.locator('.dload')).toHaveCount(0); await expect(page.locator('#peopleBtn')).toBeVisible(); await expect(page.locator('#roomActs [data-switch]')).toHaveCount(1);
});

// 시험은 늘 빠른 연결로 돌아서 느릴 때만 보이는 문제를 놓친다. 응답을 붙들어 두고 서로 오간다
test('폰: 오는 중인 대화를 나와 다른 대화를 열면, 늦게 온 앞 대화가 그려지지 않는다', async ({ page }) => {
  await gotoApp(page, app); await page.locator('#listBack').tap(); const log = page.locator('#log'), row = id => page.locator(`#dashList .dr[data-id="${id}"]`), proj = async n => page.locator(`#projects [data-p="${n}"]`).tap({ position: { x: 22, y: 16 } });
  let go; const held = new Promise(r => { go = r; }); await page.route('**/api/rooms/room-m2/events*', async r => { await held; await r.continue().catch(() => {}); });
  await proj('beta-api'); await page.locator('#dashList [data-ptab="debate"]').tap(); await row('room-m2').tap(); await expect(log.locator('.dload')).toBeVisible(); await page.locator('#back').tap(); await page.locator('#listBack').tap();
  await proj('alpha-web'); await row('room-m1').tap(); await expect(log).toContainText('끝 줄: 이대로 배포를 시작할까요?'); go(); await page.waitForTimeout(400);
  await expect(log).not.toContainText('감사 대응'); await expect(page.locator('#title')).toContainText(LONG_TITLE.slice(0, 20));
});
