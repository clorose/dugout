// 서버가 잠깐 꺼졌다 켜질 때(main에 머지하면 다시 시작한다)의 화면 요구사항:
// 첫 요청이 실패해도 서버가 답하면 저절로 채워지고, 그동안 글이 키 이름으로 바뀌지 않는다.
// 새 화면으로 새로고침할 때는 서버가 답할 때까지 기다리고, 쓰던 글이 있으면 알림만 띄운다. 요청은 간격을 늘려 가며 되풀이한다.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, refreshNow, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

test.describe.configure({ mode: 'parallel' }); // 케이스끼리 독립이다. 워커마다 beforeAll이 자기 서버를 띄운다
let app;
const claude = [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }];
const KEYS = Object.keys(JSON.parse(readFileSync(new URL('../locales/ko.json', import.meta.url), 'utf8')));

test.beforeAll(async () => {
  app = await launch({
    projects: ['alpha-web'],
    seed(app) {
      app.seedRoom('room-deploy', { title: '배포 순서 정리', cwd: app.proj('alpha-web'), members: claude, history: [
        { kind: 'user', ts: ago(120_000), text: '배포 순서를 알려줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: '빌드하고 검사한 뒤 올립니다.' },
      ] });
      app.seedRoom('room-debate', { title: '캐시 방식 토론', mode: 'debate', cwd: app.proj('alpha-web'), members: [...claude, { id: 'codex', cli: 'codex', label: 'Codex' }] });
      app.seedTrash('trash-1', { title: '지운 채널 하나', cwd: app.proj('alpha-web') });
      app.seedTrash('trash-2', { title: '지운 채널 둘', cwd: app.proj('alpha-web') });
    },
  });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

const isPath = path => url => url.pathname === path;
// 화면에 문구 대신 키 이름이 나온 곳 (보이는 글, 안내 문구, 도움말, 문구 자리)
const leakedKeys = page => page.evaluate(keys => {
  const texts = [document.body.innerText, ...[...document.querySelectorAll('[data-i18n]')].map(e => e.textContent),
    ...[...document.querySelectorAll('[placeholder],[title],[aria-label]')].flatMap(e => ['placeholder', 'title', 'aria-label'].map(a => e.getAttribute(a) ?? ''))];
  const words = new Set(texts.flatMap(t => t.split(/[^A-Za-z0-9_.]+/)));
  return keys.filter(k => words.has(k));
}, KEYS);
// 화면이 다 채워졌다: 판 번호, 프로젝트 줄, 회색 빈 칸 없음, 채팅 줄, 새 채널 화면의 모델
async function expectFilled(page) {
  await expect(page.locator('#verBtn')).toHaveText(/^v\d/, { timeout: 10_000 });
  await expect(page.locator('#projects [data-p="alpha-web"]')).toBeVisible();
  await expect(page.locator('.dskel:visible')).toHaveCount(0);
  await openProject(page, 'alpha-web');
  await expect(page.locator('#dashList .dr', { hasText: '배포 순서 정리' }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => [ADAPTERS.length > 0, MINE.models.length])).toEqual([true, 2]);
  await page.locator('#newBtn').click();
  await expect(page.locator('#soloSeat')).toContainText('Claude'); // AI 고르는 버튼 = AI 목록
  expect(await leakedKeys(page)).toEqual([]);
  await page.evaluate(() => openSet('models'));
  await expect(page.locator('#setPane-models')).toContainText(/sonnet/i); // 설정의 내 모델
  await page.locator('#setClose').click();
}
// 서버를 끄고 켜는 흉내: down이면 문서까지 모든 요청이 연결 거부된다
async function powerSwitch(page) {
  const server = { down: false, refused: [] };
  await page.route('**/*', route => {
    if (!server.down) return route.fallback();
    server.refused.push(new URL(route.request().url()).pathname);
    return route.abort('connectionrefused');
  });
  return server;
}
// 대시보드의 화면 버전을 바꿔 새 화면이 나온 것처럼 한다. seen = 새 버전이 화면에 전달된 횟수
async function screenVersion(page) {
  const v = { next: null, seen: 0 };
  await page.route(isPath('/api/dashboard'), async route => {
    const res = await route.fetch().catch(() => null);
    if (!res) return route.abort('connectionrefused').catch(() => {});
    const body = await res.json();
    if (v.next) { body.ui = v.next; v.seen++; }
    await route.fulfill({ response: res, json: body }).catch(() => {});
  });
  return v;
}
async function openDeployRoom(page) {
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, '배포 순서 정리');
  await page.evaluate(() => { window.__alive = true; }); // 새로고침하면 사라지는 표시
}
const alive = page => page.evaluate(() => window.__alive ?? null).catch(() => 'loading');

test('서버가 꺼진 채 열어도 켜지면 저절로 채워지고, 기다리는 동안 키 이름이 보이지 않으며, 5초 갱신이 돈다', async ({ page }) => {
  // [Reg][ST] 요구 1·2
  let down = true, refused = 0;
  await page.route('**/api/**', route => down ? (refused++, route.abort('connectionrefused')) : route.fallback());
  await page.goto(app.url);
  await expect.poll(() => refused).toBeGreaterThanOrEqual(3);
  expect(await leakedKeys(page)).toEqual([]);
  await expect(page.locator('#newBtn')).toHaveText(/\S/);
  down = false;
  await expectFilled(page);
  await openProject(page, 'alpha-web');
  app.seedRoom('room-late', { title: '켜진 뒤에 생긴 채널', cwd: app.proj('alpha-web'), members: claude, history: [{ kind: 'user', ts: Date.now(), text: '새 일' }] });
  await expect(page.locator('#dashList .dr', { hasText: '켜진 뒤에 생긴 채널' }).first()).toBeVisible({ timeout: 8_000 });
});

for (const [name, path] of [['문구', '/api/i18n'], ['AI 목록', '/api/adapters'], ['모델', '/api/models'], ['채팅 목록', '/api/dashboard']]) {
  test(`${name} 요청(${path})만 몇 번 실패해도 저절로 다시 받아 화면이 채워진다`, async ({ page }) => {
    // [Reg][EP·invalid] 요구 1·2: 실패하는 요청마다 따로 확인한다
    let refused = 0;
    await page.route(isPath(path), route => refused < 3 ? (refused++, route.abort('connectionrefused')) : route.fallback());
    await page.goto(app.url);
    await expect.poll(() => refused).toBeGreaterThanOrEqual(1);
    expect(await leakedKeys(page)).toEqual([]);
    await expect.poll(() => refused, { timeout: 8_000 }).toBe(3);
    await expectFilled(page);
  });
}

test('왼쪽 메뉴 개수 요청(토론·지난 대화·휴지통)이 실패해도 서버가 답하면 개수가 채워진다', async ({ page }) => {
  // [Reg][EP·invalid] 요구 3. 지난 대화는 심기 어려워 진짜 답에 개수만 끼워 넣는다
  let down = true; const refused = new Set();
  for (const path of ['/api/search', '/api/archive', '/api/trash']) await page.route(isPath(path), async route => {
    if (down) { refused.add(path); return route.abort('connectionrefused'); }
    if (path !== '/api/archive') return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...await res.json(), total: 3, projects: [{ name: 'alpha-web', n: 3 }] } });
  });
  const count = f => page.locator(`#filters [data-f="${f}"] .c`);
  await page.goto(app.url);
  await expect.poll(() => refused.size).toBe(3);
  await expect(count('trash')).toHaveText('0');
  down = false;
  await expect(count('debates')).toHaveText('1', { timeout: 8_000 });
  await expect(count('archive')).toHaveText('3', { timeout: 8_000 });
  await expect(count('trash')).toHaveText('2', { timeout: 8_000 });
});

test('새 화면을 알린 뒤 서버가 꺼져 있으면 기다렸다가, 켜지면 새로고침해 보던 대화로 돌아온다', async ({ page }) => {
  // [Reg][ST] 요구 4
  const server = await powerSwitch(page), ver = await screenVersion(page);
  await openDeployRoom(page);
  ver.next = 'e2e-새-화면';
  await refreshNow(page).catch(() => {});
  server.down = true;
  await page.waitForTimeout(4_000);
  expect(server.refused).not.toContain('/'); // 꺼진 서버에서 화면을 다시 읽으려 하지 않았다
  expect(await alive(page)).toBe(true);
  server.down = false;
  await expect.poll(() => alive(page), { timeout: 8_000 }).toBe(null);
  await expect(page.locator('#chat')).toBeVisible();
  await expect(page.locator('#title')).toContainText('배포 순서 정리');
});

test('새로고침을 기다리는 사이에 글을 쓰면 알림만 띄우고 글은 그대로이며, 알림 단추를 누르면 새로고침한다', async ({ page }) => {
  // [ST][Neg] 요구 5
  const server = await powerSwitch(page), ver = await screenVersion(page);
  await openDeployRoom(page);
  ver.next = 'e2e-새-화면';
  await refreshNow(page).catch(() => {});
  server.down = true;
  await page.locator('#input').fill('아직 보내지 않은 글');
  await page.waitForTimeout(1_500);
  server.down = false;
  await expect(page.locator('#uiNew')).toBeVisible({ timeout: 8_000 });
  await page.waitForTimeout(1_500); // 알림 뒤에도 저절로 새로고침하지 않는다
  expect(await alive(page)).toBe(true);
  await expect(page.locator('#input')).toHaveValue('아직 보내지 않은 글');
  await expect(page.locator('#uiNew')).toHaveCount(1);
  await page.locator('#uiNew button').click();
  await expect.poll(() => alive(page), { timeout: 8_000 }).toBe(null);
  await expect(page.locator('#title')).toContainText('배포 순서 정리');
  await expect(page.locator('#input')).toHaveValue('아직 보내지 않은 글');
  await page.locator('#input').fill('');
});

test('계속 못 받는 동안에는 요청 간격이 점점 늘어난다', async ({ page }) => {
  // [BV][Inv] 요구 6: 8초 동안의 요청 수와 간격
  const at = [];
  await page.route(isPath('/api/i18n'), route => { at.push(Date.now()); return route.abort('connectionrefused'); });
  await page.goto(app.url);
  await page.waitForTimeout(8_000);
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  expect(at.length).toBeGreaterThanOrEqual(4); // 그만두지 않는다
  expect(at.length).toBeLessThanOrEqual(8); // 퍼붓지 않는다
  expect(gaps[0]).toBeGreaterThanOrEqual(200);
  expect(gaps.at(-1)).toBeGreaterThan(gaps[0] * 3);
  for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] * 0.8);
});

// 요구 7: 버튼이 있는 자리를 실제로 누른다 (locator.click은 누를 수 있을 때까지 기다려서 '눌러도 안 열림'을 볼 수 없다)
for (const [width, use] of [['PC 1440px', { viewport: { width: 1440, height: 900 } }], ['폰 390px', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
  test.describe(width, () => {
    test.use(use);
    test(`${width}: 첫 요청을 받기 전에는 버튼을 눌러도 안 열리고, 받은 뒤에 연 화면은 저절로 닫히지 않는다`, async ({ page }) => {
      // [ST][Neg] 요구 7
      const phone = !!use.hasTouch;
      const down = new Set(['/api/i18n', '/api/adapters', '/api/models', '/api/dashboard']), refused = {};
      await page.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname;
        if (!down.has(path)) return route.fallback();
        refused[path] = (refused[path] ?? 0) + 1;
        return route.abort('connectionrefused');
      });
      const press = async sel => {
        const b = await page.locator(sel).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
        await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      };
      const nothingOpens = async () => {
        for (const sel of phone ? ['#listBack'] : ['#newBtn', '#setBtn']) await press(sel);
        if (!phone) for (const key of ['Meta+k', 'Control+k', 'Meta+,', 'Control+,']) await page.keyboard.press(key);
        await expect(page.locator('#hqView')).toBeHidden();
        await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');
        await expect(page.locator('#newView')).toBeHidden();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        expect(await leakedKeys(page)).toEqual([]);
      };
      await page.goto(app.url);
      await expect.poll(() => refused['/api/i18n'] ?? 0).toBeGreaterThanOrEqual(1);
      await nothingOpens();
      down.delete('/api/i18n');
      await expect.poll(() => refused['/api/adapters'] ?? 0).toBeGreaterThanOrEqual(1);
      await nothingOpens();
      down.delete('/api/adapters');
      await expect.poll(() => refused['/api/models'] ?? 0).toBeGreaterThanOrEqual(1);
      await nothingOpens();
      down.delete('/api/models');
      // 목록은 아직 못 받은 상태에서 연다. 늦게 온 목록이 연 화면을 닫으면 안 된다
      await expect.poll(() => refused['/api/dashboard'] ?? 0, { timeout: 8_000 }).toBeGreaterThanOrEqual(1);
      if (phone) { await press('#listBack'); await expect(page.locator('body')).toHaveAttribute('data-screen', 'nav'); }
      await press('#newBtn');
      await expect(page.locator('#newView')).toBeVisible();
      down.delete('/api/dashboard');
      await expect(page.locator('#verBtn')).toHaveText(/^v\d/, { timeout: 8_000 });
      await page.waitForTimeout(1_000);
      await expect(page.locator('#newView')).toBeVisible();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'detail');
      if (phone) { await press('#newBack'); await press('#listBack'); }
      await press('#setBtn');
      await expect(page.locator('dialog[open]')).toHaveCount(1);
      expect(await leakedKeys(page)).toEqual([]);
      if (phone) return;
      // 같은 단축키가 받은 뒤에는 열린다
      await page.locator('#setClose').click();
      await page.keyboard.press('Meta+,');
      await expect(page.locator('#setDlg')).toBeVisible();
      await page.locator('#setClose').click();
      await page.keyboard.press('Meta+k');
      await expect(page.locator('#cmdIn')).toBeFocused();
    });
  });
}

test('터미널 세션 AI 목록 요청(/api/sessions/clis)이 처음에 실패해도 서버가 답하면 다시 받아, 열어 둔 새 채널 화면에 나온다', async ({ page }) => {
  // [Reg][EP·invalid] 요구 8. 시험 서버에는 tmux가 없어서 답은 지어낸 것으로 준다
  let down = true, refused = 0;
  await page.route(isPath('/api/sessions/clis'), route => down ? (refused++, route.abort('connectionrefused')) : route.fulfill({ json: { tmux: true, clis: [{ id: 'claude', label: 'Claude' }] } }));
  await gotoApp(page, app);
  await page.locator('#newBtn').click();
  const live = page.locator('#modeSeg [data-mode="live"]');
  await expect.poll(() => refused).toBeGreaterThanOrEqual(2);
  await expect(live).toHaveCount(0);
  down = false;
  await expect(live).toBeVisible({ timeout: 8_000 });
});

// 5초 주기 갱신의 요구사항. 시계를 멈춰 두고 손으로 돌리며, 붙들어 둔 /api/dashboard 요청을 센다
async function holdDashboard(page) {
  await page.clock.install();
  await gotoApp(page, app);
  await openProject(page, 'alpha-web'); // 채팅 줄은 프로젝트를 연 목록에 나온다
  await page.clock.pauseAt(Date.now() + 1_000);
  await settle(page); // 멈추며 돌아간 주기의 답까지 받고 센다
  const held = [];
  await page.route(isPath('/api/dashboard'), route => { held.push(route); });
  return held;
}
// 요청이 나가거나 답이 화면에 닿을 때까지의 진짜 시간 (페이지 시계는 멈춰 있다)
const settle = page => page.waitForTimeout(700);
async function tick(page, ms) { await page.clock.runFor(ms); await settle(page); }
const newRoom = (id, title) => app.seedRoom(id, { title, cwd: app.proj('alpha-web'), members: claude, history: [{ kind: 'user', ts: Date.now(), text: '새 일' }] });
const row = (page, title) => page.locator('#dashList .dr', { hasText: title }).first();

test('서버가 느리면 주기 요청은 하나만 기다리고, 늦게 온 답이 화면에 나온 뒤 5초 주기가 이어진다', async ({ page }) => {
  // [Reg][ST][Inv] 요구 1·2
  const held = await holdDashboard(page);
  await tick(page, 5_000);
  expect(held.length).toBe(1);
  await tick(page, 20_000);
  expect(held.length).toBe(1);
  newRoom('room-slow', '느린 답에 담긴 채널');
  await held[0].continue();
  await expect(row(page, '느린 답에 담긴 채널')).toBeVisible();
  await settle(page);
  await tick(page, 5_000);
  expect(held.length).toBe(2);
});

test('주기 요청의 연결이 끊겨도 다음 5초에 다시 받는다', async ({ page }) => {
  // [EP·invalid][ST] 요구 3. 30초 대비책이 아니라 바로 다음 주기여야 한다
  const held = await holdDashboard(page);
  await tick(page, 5_000);
  for (let n = 1; n <= 3; n++) {
    expect(held.length).toBe(n);
    await held[n - 1].abort('connectionrefused');
    await settle(page);
    await tick(page, 5_000);
  }
  expect(held.length).toBe(4);
});

test('답이 안 오면 30초쯤 뒤에 한 번 다시 받고, 버린 요청이 뒤늦게 끊겨도 새 요청은 하나만 기다린다', async ({ page }) => {
  // [BV][Seq][Inv] 요구 1·4
  const held = await holdDashboard(page);
  await tick(page, 5_000);
  await tick(page, 20_000); // 물은 지 20~25초
  expect(held.length).toBe(1);
  await tick(page, 15_000); // 35~40초
  expect(held.length).toBe(2);
  await held[0].abort('connectionrefused');
  await settle(page);
  await tick(page, 10_000);
  expect(held.length).toBe(2);
  newRoom('room-after-hang', '멈췄다 다시 받은 채널');
  await held[1].continue();
  await expect(row(page, '멈췄다 다시 받은 채널')).toBeVisible();
});

test('주기 요청이 기다리는 중에도 refresh()는 바로 새로 받아 화면에 낸다', async ({ page }) => {
  // [ST][Prio] 요구 5
  const held = await holdDashboard(page);
  await tick(page, 5_000);
  expect(held.length).toBe(1);
  newRoom('room-clicked', '눌러서 바로 받은 채널');
  await page.evaluate(() => { refresh(); }); // 답을 붙들고 있으므로 기다리지 않는다
  await expect.poll(() => held.length).toBe(2); // 시계를 돌리지 않았는데도 나갔다
  await held[1].continue();
  await expect(row(page, '눌러서 바로 받은 채널')).toBeVisible();
});
