// 새 버전 확인 화면 (ui/app/update.js): 맥 앱은 앱에 부탁하고, npm으로 깐 곳은 명령을 보여 주고, 저장소를 받아 쓰는 곳에는 아무것도 없다
// 근거: "새 버전 확인" 요구사항 4. 앱의 답은 updateSay를 직접 불러 흉내 내고, /api/update는 가짜 답을 준다 (npm에 닿지 않는다)
import { test, expect } from '@playwright/test';
import { launch, gotoApp, overflowX, watchErrors } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app;
test.beforeAll(async () => { app = await launch(); });
test.afterAll(async () => { await app?.stop(); });

// lycao: 주소로 가려는 시도를 적는다 (앱이 받는 부탁)
const asApp = (page, { version = '0.1.3' } = {}) => page.addInitScript(v => {
  window.LYCAO_APP = 'k3y'; if (v) window.LYCAO_UPDATE = v; window.__asked = [];
  navigation.addEventListener('navigate', e => { if (e.destination.url.startsWith('lycao:')) window.__asked.push(e.destination.url); });
}, version);
const asked = (page, what) => page.evaluate(w => window.__asked.filter(u => w ? u === `lycao:${w}?key=k3y` : u.startsWith('lycao:update-')).length, what);
const say = (page, m) => page.evaluate(m => window.updateSay(m), m);
// 앱은 lycao: 주소를 모르는 브라우저의 불평만 뺀다
const errorsOf = errors => errors.filter(e => !/lycao:|registered handler/.test(e));
const npmRoute = async page => {
  const calls = [];
  await page.route('**/api/update', route => {
    const method = route.request().method(); calls.push(method);
    const base = { how: 'npm', version: '0.1.3', command: 'npm i -g lycao@latest' };
    return route.fulfill({ json: method === 'POST' ? { ...base, latest: '0.1.4' } : base });
  });
  return calls;
};
const openLook = page => page.evaluate(() => openSet('app'));
// 창이 화면 안에 있고, 창 안에서도 가로로 넘치지 않는다
const fits = async (page, sel) => {
  const r = await page.locator(sel).evaluate(el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, inner: el.scrollWidth - el.clientWidth, view: document.documentElement.clientWidth }; });
  expect(r.left, sel).toBeGreaterThanOrEqual(0); expect(r.right, sel).toBeLessThanOrEqual(r.view); expect(r.inner, `${sel} 안쪽 넘침`).toBeLessThanOrEqual(0);
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
};

test('저장소를 받아 쓰는 서버를 보통 브라우저로 열면 버튼도 설정 칸도 없다', async ({ page }) => {
  const errors = watchErrors(page);
  const got = page.waitForResponse(r => new URL(r.url()).pathname === '/api/update');
  await gotoApp(page, app);
  expect((await (await got).json()).how).toBe(null);
  await openLook(page); await expect(page.locator('#langSel')).toBeVisible();
  await expect(page.locator('#updBtn')).toBeHidden(); await expect(page.locator('#updRow')).toBeHidden();
  expect(errors).toEqual([]);
});

test('맥 앱: 켜면 한 번 확인하고, 창에서 눌러야 한 번만 설치를 부탁한다. 비율과 실패 까닭이 보이고 다시 누를 수 있다', async ({ page }) => {
  const errors = watchErrors(page);
  await asApp(page); await gotoApp(page, app);
  await expect.poll(() => asked(page, 'update-check')).toBe(1);
  await expect(page.locator('#updBtn')).toBeHidden();
  await say(page, { state: 'new', version: '0.1.4' });
  await expect(page.locator('#updBtn')).toBeVisible(); await expect(page.locator('#updBtn')).toHaveText(ko('upd.btn', { v: '0.1.4' }));
  await page.locator('#updBtn').click(); await expect(page.locator('#updDlg')).toBeVisible();
  expect(await asked(page, 'update-install')).toBe(0);
  await page.evaluate(() => { document.querySelector('#updGo').click(); document.querySelector('#updGo').click(); });
  await expect.poll(() => asked(page, 'update-install')).toBe(1);
  await say(page, { state: 'getting', pct: 37 });
  await expect(page.locator('#updLead')).toContainText('37%'); await expect(page.locator('#updBar')).toHaveAttribute('value', '37'); await expect(page.locator('#updGo')).toBeHidden();
  await say(page, { state: 'putting' }); await expect(page.locator('#updLead')).toContainText(koRe('upd.putting')); await expect(page.locator('#updGo')).toBeHidden();
  expect(await asked(page, 'update-install')).toBe(1);
  await say(page, { state: 'failed', text: '서명이 맞지 않습니다' });
  await expect(page.locator('#updErr')).toContainText('서명이 맞지 않습니다'); await expect(page.locator('#updGo')).toBeEnabled();
  await page.locator('#updGo').click(); await expect.poll(() => asked(page, 'update-install')).toBe(2);
  expect(errorsOf(errors)).toEqual([]);
});

test('LYCAO_UPDATE가 없는 예전 앱에는 아무것도 부탁하지 않고 안 보인다', async ({ page }) => {
  await asApp(page, { version: null });
  const got = page.waitForResponse(r => new URL(r.url()).pathname === '/api/update');
  await gotoApp(page, app); await (await got).finished();
  await openLook(page); await expect(page.locator('#langSel')).toBeVisible();
  await expect(page.locator('#updRow')).toBeHidden(); await expect(page.locator('#updBtn')).toBeHidden();
  expect(await asked(page)).toBe(0);
});

test('설정에서 끄면 버튼이 사라지고 새로고침해도 꺼진 채 확인을 부탁하지 않는다. 다시 켤 수 있다', async ({ page }) => {
  await asApp(page); await gotoApp(page, app);
  await expect.poll(() => asked(page, 'update-check')).toBe(1); // 적는 장치가 도는지도 여기서 확인된다
  await say(page, { state: 'new', version: '0.1.4' }); await expect(page.locator('#updBtn')).toBeVisible();
  await openLook(page); await page.locator('#updSeg [data-upd="0"]').click();
  await expect(page.locator('#updBtn')).toBeHidden(); await expect(page.locator('#updSeg [data-upd="0"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload(); await page.waitForFunction(() => !document.querySelector('#updRow').hidden);
  await openLook(page);
  await expect(page.locator('#updSeg [data-upd="0"]')).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('#updBtn')).toBeHidden();
  expect(await asked(page)).toBe(0);
  await page.locator('#updSeg [data-upd="1"]').click();
  await expect(page.locator('#updSeg [data-upd="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => asked(page, 'update-check')).toBe(1);
  await say(page, { state: 'new', version: '0.1.4' }); await expect(page.locator('#updBtn')).toBeVisible();
});

// 코드만 갈아 끼우기: 서버가 받아 두면 앱의 지킴이가 새 코드로 다시 켠다. 여기서는 답만 흉내 낸다 (실제로 바뀌는 것은 test/code-pack.test.mjs)
for (const width of [1440, 390]) test(`코드 묶음 ${width}px: 새 커밋이 오면 바로 버튼이 뜨고, 누르면 새 코드가 켜진 뒤 새로고침된다. 실패하면 까닭이 보이고 다시 누를 수 있다`, async ({ page }) => {
  let at = 100, code = 0, failed = null, next = 'fail', got = 0, down = false; const puts = [];
  await page.route('**/api/dashboard', async r => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...await res.json(), code } }); });
  await page.route('**/api/update', async r => {
    const me = { how: 'code', version: '0.1.3', id: `c${at}`, at, got, failed, command: null }; if (down) return r.fulfill({ status: 502, body: 'bad gateway' }); if (r.request().method() === 'GET') return r.fulfill({ json: me });
    const b = r.request().postDataJSON(); if (!b.install) return r.fulfill({ json: { ...me, ...(code > at && { latest: '0.1.3', id: 'new', n: 3 }) } });
    puts.push(b); got = 60; await new Promise(w => setTimeout(w, 1000)); await r.fulfill({ json: { ok: true, id: 'new' } });
    setTimeout(() => { if (next === 'fail') failed = { at: 5, why: 'start' }; else { down = true; setTimeout(() => { down = false; at = code; }, 1200); } }, 900);
  });
  await page.setViewportSize({ width, height: 844 }); await gotoApp(page, app); await page.waitForFunction(() => UPD.how === 'code' && UPD.state === 'none'); await expect(page.locator('#updBtnTx')).toBeHidden();
  code = 200; await page.evaluate(() => refresh()); await expect(page.locator('#updBtnTx')).toHaveText(ko('upd.btnMain', { n: '3' }));
  await page.evaluate(() => document.querySelector('#updBtn').click()); await expect(page.locator('#updGo')).toHaveText(ko('upd.goCode')); await expect(page.locator('#updNotes')).toBeHidden(); await fits(page, '#updDlg'); await page.screenshot({ path: test.info().outputPath('code.png') });
  await page.locator('#updGo').click(); await expect(page.locator('#updGo')).toBeHidden(); await expect(page.locator('#updErr')).toContainText(koRe('upd.back')); await expect(page.locator('#updGo')).toBeEnabled();
  next = 'ok'; await page.evaluate(() => { window.__old = 1; });
  // 진행도: 받은 양, 지금 버전이 끝나는 단계, 새 버전이 켜지는 단계가 차례로 보이고 숫자는 줄지 않는다
  const seen = []; await page.exposeFunction('__saw', t => { seen.push(t); });
  await page.evaluate(() => { new MutationObserver(() => window.__saw(`${UPD.state} ${document.querySelector('#updBar').value} ${document.querySelector('#updLead').textContent}`)).observe(document.querySelector('#updLead'), { childList: true, characterData: true, subtree: true }); });
  await page.locator('#updGo').click(); await expect(page.locator('#updLead')).toContainText(koRe('upd.applying')); await fits(page, '#updDlg'); await page.screenshot({ path: test.info().outputPath('ending.png') }); await page.waitForFunction(() => !window.__old && typeof UPD !== 'undefined' && UPD.state === 'none'); await expect(page.locator('#updBtnTx')).toBeHidden(); expect(puts).toHaveLength(2);
  const n = seen.map(t => Number(/(\d+)%/.exec(t)?.[1])).filter(x => x >= 0); expect(n).toEqual([...n].sort((a, b) => a - b)); expect(n).toContain(30); expect(n.at(-1)).toBe(100);
  expect(seen.some(t => t.startsWith('starting') && !t.includes('100%'))).toBe(true); for (const t of seen) if (/%/.test(t)) expect(t.split(' ')[1]).toBe(/(\d+)%/.exec(t)[1]);
});

for (const width of [1440, 390]) test(`버전이 얼마나 올랐는지 ${width}px: 커밋만, 끝 숫자, 그 앞 숫자를 다르게 보이고 업데이트 노트를 연다`, async ({ page }) => {
  let latest = '0.1.3', n = 11; const errors = watchErrors(page);
  await page.route('**/api/update', r => { const me = { how: 'code', version: '0.1.3', id: 'a', at: 1, got: 0, failed: null, command: null }; return r.fulfill({ json: r.request().method() === 'GET' ? me : { ...me, latest, id: 'new', n } }); });
  await page.setViewportSize({ width, height: 844 }); await gotoApp(page, app); const btn = page.locator('#updBtn'), lead = page.locator('#updLead'), notes = page.locator('#updNotes');
  const see = async (v, commits, level, name) => {
    latest = v; n = commits; await page.evaluate(() => checkUpd(true)); await expect(btn).toHaveAttribute('data-level', level); await expect(page.locator('#updBtnTx')).toHaveText(name); await page.evaluate(() => { document.querySelector('#listBack')?.click(); }); await page.screenshot({ path: test.info().outputPath(`${v}-${commits}-btn.png`) });
    await page.evaluate(() => document.querySelector('#updBtn').click()); await fits(page, '#updDlg'); await page.screenshot({ path: test.info().outputPath(`${v}-${commits}.png`) });
  };
  const shut = () => page.locator('#updClose').click();
  await see('0.1.3', 11, '', ko('upd.btnMain', { n: '11' })); await expect(lead).toHaveText(ko('upd.foundMain', { n: '11' })); await expect(notes).toBeHidden(); await shut();
  await see('0.1.4', 11, 'patch', ko('upd.btn', { v: '0.1.4' })); await expect(page.locator('#updH')).toHaveText(ko('upd.btn', { v: '0.1.4' })); await expect(lead).toContainText('0.1.3'); await expect(lead).toContainText('11');
  await notes.click(); await expect(page.locator('#changelogBody .cl-rel')).toHaveCount(1); await page.locator('#changelogClose').click(); await shut(); // 이 맥의 것은 앱 안에서 연다
  await see('0.2.1', 0, 'major', ko('upd.btnMajor', { v: '0.2.1' })); await expect(lead).toContainText(ko('upd.majorNote')); await expect(notes).toHaveAttribute('href', /lycao-v0\.2\.1$/); await shut();
  expect(await page.evaluate(() => [['0.9.9', '0.10.0'], ['0.1.9', '1.0.0'], ['0.1.9', '0.1.10'], ['0.1.4', '0.1.4']].map(a => updLevel(...a)))).toEqual(['major', 'major', 'patch', '']); expect(errors).toEqual([]);
});

test('npm으로 깐 곳: 창에 명령이 보이고 설치 버튼은 없다. 끄면 POST를 보내지 않는다', async ({ page }) => {
  const calls = await npmRoute(page);
  await gotoApp(page, app);
  await expect(page.locator('#updBtn')).toHaveText(ko('upd.btn', { v: '0.1.4' }));
  expect(calls.filter(m => m === 'POST')).toHaveLength(1);
  await page.locator('#updBtn').click();
  await expect(page.locator('#updCmd code')).toHaveText('npm i -g lycao@latest'); await expect(page.locator('#updGo')).toBeHidden();
  await page.locator('#updClose').click();
  await openLook(page); await page.locator('#updSeg [data-upd="0"]').click(); await expect(page.locator('#updBtn')).toBeHidden();
  calls.length = 0; await page.reload(); await page.waitForFunction(() => !document.querySelector('#updRow').hidden);
  await page.waitForTimeout(500);
  expect(calls).toContain('GET'); expect(calls).not.toContain('POST'); await expect(page.locator('#updBtn')).toBeHidden();
});

test('앱이 준 version·text의 HTML은 실행되지 않는다', async ({ page }) => {
  await asApp(page); await gotoApp(page, app);
  const bad = '<img src=x onerror="window.__pwn=1">';
  await say(page, { state: 'new', version: bad });
  await expect(page.locator('#updBtn')).toContainText(bad);
  await openLook(page); await expect(page.locator('#updSay')).toContainText(bad);
  await page.locator('#setClose').click(); await page.locator('#updBtn').click();
  await expect(page.locator('#updH')).toContainText(bad);
  await say(page, { state: 'failed', text: bad }); await expect(page.locator('#updErr')).toContainText(bad);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__pwn)).toBeUndefined();
  expect(await page.locator('#updBtn img, #updRow img, #updDlg img').count()).toBe(0);
});

test.describe('폰 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('맥 앱의 설정 칸과 창이 가로로 넘치지 않는다 (긴 실패 까닭 포함)', async ({ page }) => {
    await asApp(page); await gotoApp(page, app);
    await say(page, { state: 'new', version: '0.1.4' });
    await openLook(page); await expect(page.locator('#updRow')).toBeVisible(); await page.locator('#updRow').scrollIntoViewIfNeeded();
    await fits(page, '#updRow'); await fits(page, '#setDlg');
    await page.locator('#setClose').click(); await page.evaluate(() => document.querySelector('#updBtn').click());
    await expect(page.locator('#updDlg')).toBeVisible(); await fits(page, '#updDlg');
    await say(page, { state: 'failed', text: 'error sending request for url (https://github.com/clorose/lycao/releases/latest/download/latest.json)' });
    await expect(page.locator('#updErr')).toContainText('latest.json'); await fits(page, '#updDlg');
    await page.screenshot({ path: test.info().outputPath('app-phone.png') });
  });

  test('npm으로 깐 곳의 창이 가로로 넘치지 않는다', async ({ page }) => {
    await npmRoute(page); await gotoApp(page, app);
    await expect(page.locator('#updBtnTx')).toHaveText(ko('upd.btn', { v: '0.1.4' }));
    await page.evaluate(() => document.querySelector('#updBtn').click());
    await expect(page.locator('#updCmd code')).toBeVisible(); await fits(page, '#updDlg');
  });
});
