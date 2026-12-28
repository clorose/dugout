// 채팅의 실시간 연결: 서버는 ping을 보내고, 말없이 죽은 연결은 화면이 스스로 다시 잇는다. 보던 것(쓰던 글·초점·스크롤)은 그대로다
import { test, expect, webkit } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, refreshNow, watchErrors, ago } from './_server.mjs';

let app;
const talk = (name, last) => Array.from({ length: 30 }, (_, i) => i % 2
  ? { kind: 'ai', id: 'claude', label: 'Claude', turn: i, ts: ago(9e5 - i * 1000), text: i === 29 && last ? last : `${name} 답 ${i}\n\n둘째 줄\n\n셋째 줄` }
  : { kind: 'user', ts: ago(9e5 - i * 1000), text: `물음 ${i}` });
const rooms = ['real', 'keep', 'early-a', 'early-b', 'again', 'old-a', 'old-b', 'move-a', 'move-b', 'file-c', 'file-w', 'place-a', 'place-b'];
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    const cwd = a.proj('garden');
    writeFileSync(join(cwd, 'one.md'), '# 하나\n');
    for (const n of rooms) a.seedRoom(n, { title: `방 ${n}`, cwd, seen: Date.now(), history: talk(n, n.startsWith('file') ? `${n} 끝 답\n\n- [첫 파일](one.md)` : null) });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

// EventSource를 감싼다. dead = 열린 채(readyState 1) 아무 이벤트도 화면에 닿지 않는다. noPing = ping과 ping 표시만 닿지 않는다(예전 서버).
// Date.now는 __shift만큼 앞당길 수 있다
const spy = () => {
  const Real = window.EventSource, now = Date.now.bind(Date);
  window.__shift = 0; Date.now = () => now() + window.__shift;
  window.__es = [];
  window.EventSource = class extends Real {
    constructor(...a) {
      super(...a); this.pings = 0; this.dead = !!window.__bornDead; this.noPing = !!window.__noPing;
      for (const t of ['open', 'message', 'error', 'ping', 'progress', 'tasks', 'ring', 'offline']) this.addEventListener(t, e => {
        if (this.dead || (t === 'ping' && this.noPing)) e.stopImmediatePropagation(); else if (t === 'ping') this.pings++;
        else if (t === 'message' && this.noPing && e.data.startsWith('{"ping":true,')) { e.stopImmediatePropagation(); this.dispatchEvent(new MessageEvent('message', { data: '{' + e.data.slice(13) })); } // 예전 서버의 대화에는 ping 표시도 없다
      });
      window.__es.push(this);
    }
  };
};
const conns = page => page.evaluate(() => window.__es.filter(e => e.url.includes('/events?tail=1')).map(e => ({ url: e.url, state: e.readyState })));
const openCount = async page => (await conns(page)).filter(c => c.state !== 2).length;
const log = page => page.locator('#log');
const say = (id, text) => app.appendHistory(id, { kind: 'ai', id: 'claude', label: 'Claude', turn: 99, ts: Date.now(), text });
async function openRoom(page, id) { await page.evaluate(i => open(i), id); await expect(log(page)).toContainText(id.startsWith('file') ? `${id} 끝 답` : `${id} 답 29`); }
async function start(page, id) { await page.addInitScript(spy); await gotoApp(page, app); await openRoom(page, id); }
const pinged = page => page.waitForFunction(() => window.__es.filter(e => e.url.includes('/events?tail=1')).at(-1).pings > 0, null, { timeout: 8000 });
const kill = page => page.evaluate(() => { window.__es.filter(e => e.url.includes('/events?tail=1') && e.readyState !== 2).forEach(e => { e.dead = true; }); });
const later = async (page, ms = 40_000) => { await page.evaluate(m => { window.__shift += m; }, ms); await refreshNow(page); };

test('서버는 5초쯤마다 ping 이벤트를 보낸다', async () => {
  const stop = new AbortController(), at = [], t0 = Date.now();
  const res = await fetch(`${app.url}/api/rooms/real/events?tail=1`, { signal: stop.signal, headers: { 'accept-encoding': 'identity' } });
  const timer = setTimeout(() => stop.abort(), 17_000);
  let buf = '';
  try {
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString();
      const blocks = buf.split('\n\n'); buf = blocks.pop();
      for (const b of blocks) if (/^event: ?ping$/m.test(b)) { expect(b).toMatch(/^data:/m); at.push(Date.now() - t0); } // data 줄이 없으면 브라우저는 이벤트를 내지 않는다
    }
  } catch (e) { if (!stop.signal.aborted) throw e; } finally { clearTimeout(timer); }
  expect(at.length, `ping 시각 ${at}`).toBeGreaterThanOrEqual(2);
  for (const [i, t] of at.entries()) { const gap = t - (at[i - 1] ?? 0); expect(gap).toBeGreaterThan(3000); expect(gap).toBeLessThan(7500); }
});

test('진짜 시간: 살아 있으면 다시 잇지 않고, 말없이 죽으면 25초쯤 안에 그 사이 글이 나온다', async ({ page }) => {
  test.setTimeout(120_000);
  let requests = 0; page.on('request', r => { if (r.url().includes('/events?tail=1')) requests++; });
  await start(page, 'real'); await pinged(page);
  const before = requests;
  await page.waitForTimeout(40_000);
  expect(requests, '살아 있는 연결').toBe(before); expect(await openCount(page)).toBe(1);
  await kill(page); const t0 = Date.now(); say('real', '죽은 사이에 온 글');
  await expect(log(page)).toContainText('죽은 사이에 온 글', { timeout: 28_000 });
  test.info().annotations.push({ type: '다시 이은 시간', description: `${Date.now() - t0}ms` }); console.log(`다시 이어 글이 나오기까지 ${Date.now() - t0}ms`);
  expect(requests).toBe(before + 1); expect(await openCount(page)).toBe(1);
});

test('다시 이어도 쓰던 글·초점·읽던 자리가 그대로고, 글은 한 번씩, 연결은 하나다', async ({ page }) => {
  const errors = watchErrors(page);
  await start(page, 'keep'); await pinged(page);
  const input = page.locator('#input');
  await input.fill('쓰던 글입니다'); await input.evaluate(e => e.setSelectionRange(3, 3));
  await log(page).hover(); await page.mouse.wheel(0, -700); await page.waitForTimeout(500);
  const where = () => log(page).evaluate(e => ({ top: e.scrollTop, low: e.scrollHeight - e.scrollTop - e.clientHeight }));
  const at = await where(); expect(at.low, '위로 올린 상태').toBeGreaterThan(300);
  const count = await log(page).locator('.m').count();
  for (const n of [1, 2]) { // 두 번 죽어도 같다
    const made = (await conns(page)).length;
    await kill(page); say('keep', `새로 온 글 ${n}번`); await later(page);
    await expect(log(page)).toContainText(`새로 온 글 ${n}번`);
    await page.waitForTimeout(800);
    expect((await conns(page)).length).toBe(made + 1); expect(await openCount(page)).toBe(1);
    await expect(input).toHaveValue('쓰던 글입니다'); await expect(input).toBeFocused();
    expect(await input.evaluate(e => [e.selectionStart, e.selectionEnd])).toEqual([3, 3]);
    expect(Math.abs((await where()).top - at.top), '읽던 자리').toBeLessThan(2);
    await expect(log(page).locator('.m')).toHaveCount(count + n);
    for (const t of ['물음 28', 'keep 답 29', `새로 온 글 ${n}번`]) await expect(log(page).locator('.m', { hasText: t })).toHaveCount(1);
    await pinged(page);
  }
  expect(errors).toEqual([]);
});

test('ping을 한 번 받기 전에 죽은 연결도 다시 잇는다 (ping을 보내는 서버)', async ({ page }) => {
  await start(page, 'early-a'); await pinged(page);
  await openRoom(page, 'early-b'); await kill(page); // 연 직후, 첫 ping 전
  expect(await page.evaluate(() => window.__es.at(-1).pings)).toBe(0);
  say('early-b', '첫 ping 전에 죽은 뒤 온 글');
  await later(page); await page.waitForTimeout(500); await later(page);
  await expect(log(page)).toContainText('첫 ping 전에 죽은 뒤 온 글', { timeout: 8000 });
});

test('다시 이은 연결이 아무것도 받기 전에 또 죽어도 다시 잇는다', async ({ page }) => {
  await start(page, 'again'); await pinged(page);
  await kill(page); await page.evaluate(() => { window.__bornDead = true; }); await later(page);
  expect((await conns(page)).length).toBe(2);
  await page.evaluate(() => { window.__bornDead = false; }); say('again', '두 번 죽은 뒤 온 글'); await later(page);
  await expect(log(page)).toContainText('두 번 죽은 뒤 온 글', { timeout: 8000 }); expect(await openCount(page)).toBe(1);
});

test('ping을 보내지 않는 예전 서버: 조용해도 다시 잇지 않는다', async ({ page }) => {
  await start(page, 'old-a'); await pinged(page); // ping을 보내는 채팅을 보다가
  await page.evaluate(() => { window.__noPing = true; }); // 예전 서버의 채팅으로 옮긴다
  await openRoom(page, 'old-b');
  const made = (await conns(page)).length;
  for (let i = 0; i < 4; i++) { await later(page, 60_000); await page.waitForTimeout(300); }
  expect((await conns(page)).length).toBe(made); expect(await openCount(page)).toBe(1);
  say('old-b', '예전 서버의 새 글'); await expect(log(page)).toContainText('예전 서버의 새 글');
});

test('다른 채팅으로 옮기면 앞 연결이 닫히고, 채팅을 닫으면 다시 잇지 않는다', async ({ page }) => {
  await start(page, 'move-a'); await pinged(page);
  await openRoom(page, 'move-b'); await pinged(page);
  expect((await conns(page)).map(c => [c.url.includes('move-a'), c.state === 2])).toEqual([[true, true], [false, false]]);
  for (const close of [() => page.locator('#chat [data-pane-close]').click(), () => page.evaluate(async () => { while (closeKey()); })]) {
    await openRoom(page, 'move-a'); await pinged(page);
    await close(); await expect(page.locator('#chat')).toBeHidden();
    expect(await openCount(page)).toBe(0);
    const made = (await conns(page)).length;
    for (let i = 0; i < 3; i++) { await later(page); await page.waitForTimeout(300); }
    expect((await conns(page)).length).toBe(made); expect(await openCount(page)).toBe(0);
  }
});

async function afterFileBack(page, id) {
  const errors = watchErrors(page), view = page.locator('.fview');
  await page.goto(app.url + '/api/dashboard'); await gotoApp(page, app); await openRoom(page, id);
  for (const n of [1, 2]) {
    await log(page).locator('.flk', { hasText: '첫 파일' }).click(); await expect(view.locator('h1')).toHaveText('하나');
    await page.evaluate(() => history.back()); await expect(view).toHaveCount(0);
    await page.waitForTimeout(500);
    say(id, `파일을 닫은 뒤 글 ${n}번`);
    await expect(log(page)).toContainText(`파일을 닫은 뒤 글 ${n}번`, { timeout: 5000 });
  }
  expect(errors).toEqual([]);
}
test('chromium: 파일 화면을 뒤로 가기로 닫은 뒤에도 새 글이 실시간으로 나온다', async ({ page }) => { await afterFileBack(page, 'file-c'); });
test('webkit: 파일 화면을 뒤로 가기로 닫은 뒤에도 새 글이 실시간으로 나온다', async () => {
  const browser = await webkit.launch();
  try { await afterFileBack(await browser.newPage({ locale: 'ko-KR', viewport: { width: 1440, height: 900 } }), 'file-w'); } finally { await browser.close(); }
});

test('keepPlace()를 부르고 새로고침하면 보던 채팅과 쓰던 글이 남는다', async ({ page }) => {
  await gotoApp(page, app); await openRoom(page, 'place-a'); await openRoom(page, 'place-b');
  await page.locator('#input').fill('새로고침 전에 쓰던 글');
  await page.evaluate(() => { window.__mark = 1; keepPlace(); });
  await page.reload();
  await expect(page.locator('#title')).toContainText('방 place-b'); await expect(log(page)).toContainText('place-b 답 29');
  await expect(page.locator('#input')).toHaveValue('새로고침 전에 쓰던 글');
  expect(await page.evaluate(() => window.__mark)).toBeUndefined();
});
