// 감독 상태 한 줄(#mgrNow, #mgrRow .mgrnow): 읽는 중 · 점검함 · 실패 · 꺼짐이 늘 보인다. 켜면 곧 첫 점검을 한다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, refreshNow, overflowX, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app, fake; // fake = 화면이 받는 /api/dashboard의 manager·jobs
const ids = ['now-a', 'now-b', 'now-c'];

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], seed(a) {
    for (const id of ids) a.seedRoom(id, { title: `채팅 ${id}`, cwd: a.proj('alpha-web'), history: [{ kind: 'user', ts: ago(120_000), text: '해 줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: `${id} 작업을 마쳤습니다.` }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

const head = page => page.locator('#mgrNow');
const side = page => page.locator('#mgrRow .mgrnow');
const both = async (page, text) => { await expect(head(page)).toHaveText(text); await expect(side(page)).toHaveText(text); };
const job = (id, o = {}) => ({ id: `j-${id}`, project: 'alpha-web', target: { kind: 'room', id, title: `채팅 ${id}` }, ask: '점검', by: 'claude:sonnet', auto: true, status: 'sent', action: 'done', reply: '', report: `${id}은 끝난 일입니다`, at: Date.now(), ...o });

// → no(n) = 번호가 n인 채팅 id
async function open(page, state = {}) {
  fake = { enabled: true, lastTick: Date.now(), error: null, jobs: [], ...state };
  let nos = {};
  await page.route('**/api/dashboard*', async route => {
    const res = await route.fetch(), body = await res.json(), { jobs, ...m } = fake;
    nos = body.nos;
    body.manager = { ...body.manager, ...m, mode: m.enabled ? 'semi' : 'off' };
    body.jobs = jobs;
    await route.fulfill({ response: res, json: body });
  });
  await gotoApp(page, app);
  await page.evaluate(() => pickFilter('hq'));
  await refreshNow(page);
  expect(Object.values(nos).sort()).toEqual([1, 2, 3]);
  return n => Object.keys(nos).find(id => nos[id] === n);
}
const reading = (no, sec) => new RegExp(`^${ko('mgr.now.reading', { no, t: ko('time.sec', { n: `(${sec})` }) })}$`);
const show = async (page, state) => { Object.assign(fake, state); await refreshNow(page); };
const expectRed = async loc => {
  const red = await loc.evaluate(() => { const e = document.body.appendChild(document.createElement('i')); e.style.color = 'var(--red)'; const c = getComputedStyle(e).color; e.remove(); return c; });
  await expect(loc).toHaveCSS('color', red);
};

test('1. 읽는 중: 번호와 초가 보이고 초가 올라간다. 둘이면 1·3번', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(1), { status: 'working', report: '', at: Date.now() - 6000 })] });
  await both(page, reading('1', '[6-9]|1\\d'));
  const sec = async loc => Number((await loc.textContent()).match(/(\d+)\D*$/)[1]);
  for (const loc of [head(page), side(page)]) {
    const first = await sec(loc);
    await expect.poll(() => sec(loc), { timeout: 2500, intervals: [200] }).toBeGreaterThan(first);
  }
  await show(page, { jobs: [3, 1].map(n => job(no(n), { status: 'working', report: '', at: Date.now() - 6000 })) });
  await both(page, reading('1·3', '\\d+'));
});

test('2. 시킬 일 없음: 누르면 이유가 펼쳐지고 접히며, 채팅 이름을 누르면 그 채팅이 열린다', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(3)), job(no(1))] });
  await both(page, ko('mgr.now.none', { ago: ko('time.now'), no: '1·3' }));
  const why = page.locator('#mgrWhy');
  await expect(why).toBeHidden();
  await head(page).click();
  for (const n of [1, 3]) { await expect(why).toContainText(`${no(n)}은 끝난 일입니다`); await expect(why).toContainText(`채팅 ${no(n)}`); }
  await head(page).click();
  await expect(why).toBeHidden();
  await head(page).click();
  await why.locator(`[data-talk="${no(3)}"]`).click();
  await expect(page.locator('#chat')).toBeVisible();
  await expect(page.locator('#log')).toContainText(`${no(3)} 작업을 마쳤습니다.`);
});

test('2. [점검]을 눌러 읽었고 시킬 일이 없었던 것도 시킬 일 없음이다', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(1), { asked: true })] });
  await both(page, ko('mgr.now.none', { ago: ko('time.now'), no: '1' }));
});

test('3. 읽은 것이 없으면 새 답 없음. 3분이 지났으면 3분 전', async ({ page }) => {
  await open(page);
  await both(page, ko('mgr.now.noNew', { ago: ko('time.now') }));
  await show(page, { lastTick: Date.now() - 3 * 60_000 - 2000 });
  await both(page, ko('mgr.now.noNew', { ago: ko('time.minAgo', { n: 3 }) }));
});

test('3·6. 확인 필요한 것이 있어도 읽은 것이 없으면 새 답 없음', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(2), { auto: false, status: 'held', action: 'escalate', risk: [] })] });
  await expect(page.locator('#hqSum')).toHaveText(ko('hq.sumNeed', { n: '1' }));
  await both(page, ko('mgr.now.noNew', { ago: ko('time.now') }));
});

test('4. 점검 실패: 서버 오류와 목록 채팅의 판단 실패가 빨갛게 보인다', async ({ page }) => {
  const no = await open(page);
  await show(page, { error: '목록을 읽지 못함' });
  await both(page, ko('mgr.now.fail', { why: '목록을 읽지 못함' }));
  await expectRed(head(page)); await expectRed(side(page));
  await show(page, { error: null, jobs: [job(no(2), { status: 'failed', report: '답을 읽지 못함' })] });
  await both(page, ko('mgr.now.fail', { why: '답을 읽지 못함' }));
  await expectRed(head(page)); await expectRed(side(page));
  await show(page, { jobs: [job('not-listed', { status: 'failed', report: '목록에 없는 채팅' })] });
  await both(page, ko('mgr.now.noNew', { ago: ko('time.now') }));
});

test('5. 꺼져 있으면 꺼짐', async ({ page }) => {
  const no = await open(page, { enabled: false });
  await both(page, ko('mgr.mode.off'));
  await show(page, { error: '옛 오류', jobs: [job(no(1))] });
  await both(page, ko('mgr.mode.off'));
});

test('6. 확인 필요 N개와 상태가 같이 나온다', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(2), { status: 'held', action: 'escalate', risk: [] }), job(no(1))] });
  await expect(page.locator('#hqSum')).toHaveText(ko('hq.sumNeed', { n: '1' }));
  await expect(page.locator('#hqSum')).toBeVisible();
  await expect(page.locator('#mgrRow')).toContainText(ko('hq.sumNeed', { n: '1' }));
  await both(page, ko('mgr.now.none', { ago: ko('time.now'), no: '1' }));
});

test('늘 보인다: 켰고 아직 첫 점검 전이어도 상태 한 줄이 있다', async ({ page }) => {
  await open(page, { lastTick: 0 });
  await expect(head(page)).toBeVisible();
  await expect(head(page)).not.toHaveText('');
  await expect(side(page)).not.toHaveText('');
});

test('7. 다시 그려도 펼친 이유, 입력칸의 글과 초점이 그대로다', async ({ page }) => {
  const no = await open(page);
  await show(page, { jobs: [job(no(1))] });
  await head(page).click();
  const input = page.locator('#cmdIn');
  await input.fill('쓰던 글');
  await input.focus();
  await refreshNow(page);
  await show(page, { lastTick: Date.now() - 62_000 }); // 상태 글이 바뀌며 다시 그려진다
  await both(page, ko('mgr.now.none', { ago: ko('time.minAgo', { n: 1 }), no: '1' }));
  await page.waitForResponse(r => r.url().includes('/api/dashboard'), { timeout: 8000 }); // 화면 스스로의 갱신
  await expect(page.locator('#mgrWhy')).toBeVisible();
  await expect(page.locator('#mgrWhy')).toContainText(`${no(1)}은 끝난 일입니다`);
  await expect(head(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(input).toHaveValue('쓰던 글');
  await expect(input).toBeFocused();
});

test('8. 폰(390px)에서 가로로 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const no = await open(page);
  const long = '아주긴이유'.repeat(40) + 'x'.repeat(200);
  await show(page, { jobs: [1, 2, 3].map(n => job(no(n), { report: long })) });
  await expect(side(page)).toContainText(ko('mgr.now.none', { ago: ko('time.now'), no: '1·2·3' }));
  expect(await overflowX(page)).toBe(0);
  await page.locator('#mgrRow [data-mgr]').click();
  await expect(head(page)).toBeVisible();
  await head(page).click();
  await expect(page.locator('#mgrWhy')).toBeVisible();
  const inside = async loc => { const b = await loc.boundingBox(); expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390); };
  const fits = async () => {
    expect(await overflowX(page)).toBe(0);
    for (const sel of ['#mgrNow', '#mgrShow', '#hqBrief']) await inside(page.locator(sel));
  };
  await fits();
  expect(await page.locator('#mgrWhy').evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
  await show(page, { error: long });
  await expect(head(page)).toContainText(koRe('mgr.now.fail'));
  await fits();
});

test('9. 켜면 곧 첫 점검을 하고 15초마다 lastTick이 바뀐다. 꺼진 동안에는 점검하지 않는다', async () => {
  test.setTimeout(120_000);
  const real = await launch({ projects: ['alpha-web'] });
  try {
    const tick = async () => (await (await fetch(`${real.url}/api/dashboard`)).json()).manager.lastTick;
    const mode = async m => expect((await fetch(`${real.url}/api/manager`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: m }) })).status).toBe(200);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    await sleep(16_000); // 첫 15초 주기가 지난다
    expect(await tick()).toBe(0);
    const on = Date.now();
    await mode('semi');
    await expect.poll(tick, { timeout: 6000, intervals: [200] }).toBeGreaterThanOrEqual(on); // 다음 주기(서버 시작 30초)보다 훨씬 앞
    const first = await tick();
    await expect.poll(tick, { timeout: 17_000, intervals: [500] }).toBeGreaterThan(first);
    await mode('off');
    const stopped = await tick();
    await sleep(16_000);
    expect(await tick()).toBe(stopped);
    expect(real.aiCalls()).toHaveLength(0);
  } finally {
    const { left } = await real.stop();
    expect(left).toEqual([]);
  }
});
