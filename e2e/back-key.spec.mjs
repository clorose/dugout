// 되돌아가는 키: 탭에서 Backspace/Delete는 닫지 않고, ⌘W·Ctrl+W는 닫고, 파일 화면에서 Backspace·뒤로 가기는 채팅으로 온다
import { test, expect, webkit } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors, ago } from './_server.mjs';

let app;
const id = n => `bk-${n}`, tab = (page, n) => page.locator(`.tab[data-tab="${id(n)}"]`);
const ids = page => page.locator('.tab').evaluateAll(l => l.map(e => e.dataset.tab));
const talk = (n, last) => Array.from({ length: 30 }, (_, i) => i % 2
  ? { kind: 'ai', id: 'claude', label: 'Claude', turn: i, ts: ago(9e5 - i * 1000), text: i === 29 ? last : `${n}번 답 ${i}\n\n둘째 줄\n\n셋째 줄` }
  : { kind: 'user', ts: ago(9e5 - i * 1000), text: `물음 ${i}` });
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    const cwd = a.proj('garden');
    writeFileSync(join(cwd, 'one.md'), '# 하나\n\n[안쪽 문서](two.md)\n'); writeFileSync(join(cwd, 'two.md'), '# 둘\n');
    for (const n of [1, 2, 3]) a.seedRoom(id(n), { title: `키 채팅 ${n}`, cwd, seen: Date.now(), history: talk(n, `${n}번 끝 답\n\n- [첫 파일](one.md)\n- [둘째 파일](two.md)`) });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

// 채팅 1, 2, 3을 탭으로 연다 (보는 것은 3)
async function start(page) {
  await gotoApp(page, app);
  for (const n of [1, 2, 3]) { await page.evaluate(i => open(i), id(n)); await expect(page.locator('#log')).toContainText(`${n}번 끝 답`); }
  expect(await ids(page)).toEqual([1, 2, 3].map(id));
}

test('초점이 탭에 있을 때 Backspace·Delete는 닫지 않는다. 화살표·×·가운데 클릭은 그대로다', async ({ page }) => {
  await start(page);
  await tab(page, 2).locator('.tgo').click(); await expect(page.locator('#log')).toContainText('2번 끝 답'); await expect(tab(page, 2).locator('.tgo')).toBeFocused();
  for (const key of ['Backspace', 'Delete']) {
    await page.keyboard.press(key); await page.waitForTimeout(200);
    expect(await ids(page), key).toEqual([1, 2, 3].map(id)); await expect(tab(page, 2)).toHaveClass(/on/); await expect(page.locator('#log')).toContainText('2번 끝 답'); await expect(page.locator('#chat')).toBeVisible();
  }
  // 화살표는 초점만 옮기고 끝에서 돌아온다
  for (const [key, n] of [['ArrowRight', 3], ['ArrowRight', 1], ['ArrowLeft', 3], ['ArrowLeft', 2]]) { await page.keyboard.press(key); await expect(tab(page, n).locator('.tgo')).toBeFocused(); }
  await expect(tab(page, 2)).toHaveClass(/on/);
  await tab(page, 1).click({ button: 'middle' }); await expect.poll(() => ids(page)).toEqual([2, 3].map(id)); await expect(tab(page, 2)).toHaveClass(/on/);
  await tab(page, 3).hover(); await tab(page, 3).locator('.tcl').click(); await expect.poll(() => ids(page)).toEqual([id(2)]); await expect(tab(page, 2)).toHaveClass(/on/);
});

for (const key of ['Meta+w', 'Control+w']) test(`${key}: 보던 탭을 닫고 옆 탭으로 간다. 입력칸에서도 된다`, async ({ page }) => {
  const errors = watchErrors(page); await start(page);
  await page.locator('#input').fill('쓰던 글'); await expect(page.locator('#input')).toBeFocused();
  await page.keyboard.press(key); await expect.poll(() => ids(page)).toEqual([1, 2].map(id)); await expect(tab(page, 2)).toHaveClass(/on/); await expect(page.locator('#log')).toContainText('2번 끝 답');
  await page.locator('#title').click(); await page.keyboard.press(key); await expect.poll(() => ids(page)).toEqual([id(1)]); await expect(page.locator('#log')).toContainText('1번 끝 답');
  await page.keyboard.press(key); await expect.poll(() => ids(page)).toEqual([]); await expect(page.locator('#chat')).toBeHidden();
  expect(errors).toEqual([]);
});

test('떠 있는 창이 있으면 그 창만 닫는다. closeKey()는 닫았으면 true, 닫을 것이 없으면 false다', async ({ page }) => {
  await start(page);
  const open = page.locator('dialog[open]');
  for (const key of ['Meta+w', 'Control+w']) {
    await page.evaluate(() => openSet('look')); await expect(open).toHaveCount(1);
    await page.keyboard.press(key); await expect(open).toHaveCount(0); await page.waitForTimeout(200);
    expect(await ids(page), key).toEqual([1, 2, 3].map(id)); await expect(tab(page, 3)).toHaveClass(/on/);
  }
  await page.evaluate(() => openSet('look')); expect(await page.evaluate(() => closeKey())).toBe(true); await expect(open).toHaveCount(0); expect(await ids(page)).toEqual([1, 2, 3].map(id));
  for (const left of [[1, 2], [1], []]) { expect(await page.evaluate(() => closeKey())).toBe(true); await expect.poll(() => ids(page)).toEqual(left.map(id)); }
  const screen = () => page.evaluate(() => [location.href, history.length, document.body.innerText]);
  await page.waitForTimeout(500); const before = await screen();
  expect(await page.evaluate(() => closeKey())).toBe(false);
  for (const key of ['Meta+w', 'Control+w']) await page.keyboard.press(key);
  await page.waitForTimeout(300); expect(await screen()).toEqual(before);
});

async function fileBack(page) {
  const errors = watchErrors(page), view = page.locator('.fview'), h1 = view.locator('h1'), log = page.locator('#log');
  // 앱 앞에 다른 방문 기록이 있어야 '페이지를 떠남'이 실제로 일어날 수 있다
  await page.goto(app.url + '/api/dashboard'); await gotoApp(page, app);
  await page.evaluate(i => { window.__mark = 1; open(i); }, id(1)); await expect(log).toContainText('1번 끝 답');
  const first = log.locator('.flk', { hasText: '첫 파일' }), second = log.locator('.flk', { hasText: '둘째 파일' });
  await first.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  const url = page.url(), top = await log.evaluate(e => e.scrollTop), tabs = await ids(page);
  const openFile = async (link, title) => { await link.click(); await expect(h1).toHaveText(title); };
  const stayed = async how => {
    await expect(view, how).toHaveCount(0); await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__mark), how).toBe(1); expect(page.url(), how).toBe(url);
    await expect(page.locator('#chat')).toBeVisible(); await expect(log).toContainText('1번 끝 답'); expect(await ids(page), how).toEqual(tabs);
    expect(Math.abs(await log.evaluate(e => e.scrollTop) - top), how).toBeLessThan(2);
  };
  const ways = {
    Backspace: () => page.keyboard.press('Backspace'),
    '초점 없는 Backspace': async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Backspace'); },
    goBack: () => page.goBack(),
    'history.back': () => page.evaluate(() => history.back()),
    '‹ 채팅': () => page.locator('.fvback').click(),
    Esc: () => page.keyboard.press('Escape'),
  };
  for (const how of ['Backspace', '초점 없는 Backspace', 'goBack', 'history.back']) { await openFile(first, '하나'); await ways[how](); await stayed(how); }
  // 버튼·Esc로 닫은 뒤 다른 파일을 열고 다시 뒤로
  for (const close of ['‹ 채팅', 'Esc']) for (const back of ['Backspace', 'goBack', 'history.back']) {
    await openFile(first, '하나'); await ways[close](); await stayed(close);
    await openFile(second, '둘'); await ways[back](); await stayed(`${close} 뒤 ${back}`);
  }
  // 파일 안의 링크로 옮겨 간 뒤
  await openFile(first, '하나'); await openFile(view.locator('.flk'), '둘'); await ways.goBack(); await stayed('안쪽 링크 뒤 goBack');
  // 입력칸의 Backspace는 글자만 지운다
  await openFile(first, '하나'); const input = page.locator('#input'); await input.fill('가나'); await input.press('End');
  for (const left of ['가', '', '']) { await page.keyboard.press('Backspace'); await expect(input).toHaveValue(left); await page.waitForTimeout(200); await expect(h1).toHaveText('하나'); }
  await ways['‹ 채팅'](); await stayed('입력 뒤 닫기');
  // 여러 번 여닫아도 방문 기록이 늘지 않는다
  const length = await page.evaluate(() => history.length);
  for (const how of Object.keys(ways)) for (let i = 0; i < 2; i++) { await openFile(first, '하나'); await ways[how](); await stayed(how); }
  expect(await page.evaluate(() => history.length)).toBe(length);
  expect(errors).toEqual([]);
}

test('chromium: 파일 화면에서 Backspace·뒤로 가기는 채팅으로 돌아온다', async ({ page }) => { test.setTimeout(90_000); await fileBack(page); });
test('webkit: 파일 화면에서 Backspace·뒤로 가기는 채팅으로 돌아온다', async () => {
  test.setTimeout(90_000);
  const browser = await webkit.launch();
  try { await fileBack(await browser.newPage({ locale: 'ko-KR', viewport: { width: 1440, height: 900 } })); } finally { await browser.close(); }
});
