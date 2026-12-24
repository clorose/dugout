// 붙인 그림: 보내기 전에 작은 그림으로 보이고, AI에게는 경로가 그대로 가고, 누르면 이 화면 위에 크게 뜬다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';

let app; const sent = id => app.history(id).filter(e => e.kind === 'user').map(e => e.text);
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api'], seed(a) { for (const [id, p] of [['pic-a', 'alpha-web'], ['pic-b', 'beta-api']]) a.seedRoom(id, { title: `그림 ${p}`, cwd: a.proj(p), seen: Date.now(), state: { turn: 1 }, history: [{ kind: 'user', ts: ago(9e4), text: '안녕' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: '네' }] }); } });
  app.rules([{ match: '오래 걸리는 일', hold: 'hold-pic', reply: '끝' }, { reply: '봤습니다' }]);
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
// 진짜 그림을 붙여넣는다 (클립보드 대신 paste 신호)
const paste = (page, sel, w, h, color) => page.evaluate(async ([sel, w, h, color]) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h);
  const d = new DataTransfer(); d.items.add(new File([await new Promise(r => c.toBlob(r))], 's.png', { type: 'image/png' }));
  document.querySelector(sel).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
}, [sel, w, h, color]);
const thumbs = page => page.locator('#chat .thumbs .th');

test('붙이면 입력칸 위에 작은 그림이 뜨고, 다른 채널에 갔다 와도 있고, 보내면 AI에게 경로가 간다', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => open('pic-a')); const ta = page.locator('#input'); await ta.fill('이거 봐 끝');
  await ta.evaluate(e => e.setSelectionRange(4, 4)); await paste(page, '#input', 2000, 900, 'teal'); await expect(ta).toHaveValue('이거 봐 [이미지 #1]  끝'); await expect(thumbs(page)).toHaveCount(1);
  await page.keyboard.type('그리고 '); await expect(ta).toHaveValue('이거 봐 [이미지 #1] 그리고  끝'); // 커서는 그림 바로 뒤다
  await paste(page, '#input', 300, 200, 'tomato'); await expect(thumbs(page).locator('b')).toHaveText(['#1', '#2']); await expect.poll(() => thumbs(page).locator('img').evaluateAll(l => l.every(i => i.naturalWidth > 0))).toBe(true);
  await page.screenshot({ path: test.info().outputPath('typing.png') });
  await page.evaluate(() => open('pic-b')); await expect(thumbs(page)).toHaveCount(0); await expect(ta).toHaveValue('');
  await page.evaluate(() => open('pic-a')); await expect(thumbs(page)).toHaveCount(2); await expect(ta).toHaveValue('이거 봐 [이미지 #1] 그리고 [이미지 #2]  끝');
  await page.locator('#send').click(); await expect(thumbs(page)).toHaveCount(0); await expect(ta).toHaveValue('');
  await expect.poll(() => sent('pic-a').at(-1)).toMatch(/^이거 봐 \[이미지: \/\S+\/uploads\/\S+\.png\] 그리고 \[이미지: \/\S+\/uploads\/\S+\.png\] {2}끝$/); await expect(page.locator('#log .upimg img')).toHaveCount(2);
});

test('빼기와 지우기: ×를 누르거나 바로 뒤에서 지우면 그림 하나가 통째로 빠지고, 남은 번호는 그대로다', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => open('pic-b')); const ta = page.locator('#input'); await ta.focus();
  for (const c of ['red', 'green', 'blue']) { const n = await thumbs(page).count(); await paste(page, '#input', 40, 40, c); await expect(thumbs(page)).toHaveCount(n + 1); }
  await page.getByRole('button', { name: '이미지 #1 빼기' }).click(); await expect(ta).toHaveValue('[이미지 #2] [이미지 #3] ');
  await page.keyboard.press('End'); await page.keyboard.press('Backspace'); await expect(thumbs(page)).toHaveCount(2); await page.keyboard.press('Backspace'); await expect(ta).toHaveValue('[이미지 #2] '); await expect(thumbs(page).locator('b')).toHaveText(['#2']);
  await ta.fill('[이미지 #7] 은 내가 쓴 글'); await expect(thumbs(page)).toHaveCount(0); expect(await page.evaluate(() => $('#input').value)).toBe('[이미지 #7] 은 내가 쓴 글'); await ta.fill('');
});

test('누르면 새 탭이 아니라 이 화면 위에 크게 뜨고, Esc는 창만 닫고 일하는 AI를 멈추지 않는다', async ({ page, context }) => {
  app.hold('hold-pic'); await gotoApp(page, app); await page.evaluate(() => open('pic-b')); const dlg = page.locator('#picDlg'), img = page.locator('#picImg');
  await page.locator('#input').fill('오래 걸리는 일 '); await page.keyboard.press('End'); await paste(page, '#input', 2400, 1800, 'purple'); await expect(thumbs(page)).toHaveCount(1);
  await thumbs(page).locator('[data-pic]').click(); await expect(dlg).toBeVisible(); await expect.poll(() => img.evaluate(i => i.naturalWidth)).toBe(2400); await page.mouse.click(5, 400); await expect(dlg).toBeHidden(); // 바깥을 누르면 닫힌다
  await page.locator('#send').click(); await expect(page.locator('#stop')).toBeVisible(); await page.locator('#log .upimg').last().click(); await expect(dlg).toBeVisible(); expect(context.pages()).toHaveLength(1);
  const w = () => img.evaluate(i => i.clientWidth); await expect(dlg).toHaveClass(/can/); expect(await w()).toBeLessThan(1440); await page.screenshot({ path: test.info().outputPath('big.png') });
  await img.click(); expect(await w()).toBe(2400); await img.click({ position: { x: 700, y: 400 } }); expect(await w()).toBeLessThan(1440);
  await page.keyboard.press('Escape'); await expect(dlg).toBeHidden(); await expect(page.locator('#stop')).toBeVisible(); await expect(page.locator('#chat')).toBeVisible();
  await page.locator('#input').fill('다음 '); await page.keyboard.press('End'); await paste(page, '#input', 300, 200, 'orange'); await expect(thumbs(page)).toHaveCount(1); await page.locator('#send').click(); await expect(page.locator('#roomQ .upimg img')).toBeVisible(); await expect(page.locator('#roomQ')).not.toContainText('/uploads/'); await page.screenshot({ path: test.info().outputPath('queue.png') });
  await page.locator('#roomQ [data-qop="edit"]').click(); await expect(page.locator('#input')).toHaveValue('다음 [이미지 #1]'); await expect(thumbs(page)).toHaveCount(1);
  app.release('hold-pic'); await expect(page.locator('#stop')).toBeHidden();
});

test('여러 곳에 지시하는 칸에서도 보이고, 나눌 때 경로가 그대로 간다', async ({ page }) => {
  await gotoApp(page, app); await page.locator('#cmdIn').fill('1/ 이거 고쳐 '); await page.keyboard.press('End'); await paste(page, '#cmdIn', 80, 60, 'navy'); await expect(page.locator('#cmdForm .thumbs .th')).toHaveCount(1); await expect(page.locator('#cmdIn')).toHaveValue('1/ 이거 고쳐 [이미지 #1] ');
  await page.screenshot({ path: test.info().outputPath('cmd.png') }); await page.reload(); await expect(page.locator('#cmdForm .thumbs .th')).toHaveCount(1); await page.locator('#cmdGo').click(); await expect(page.locator('#cmdPlan .pi input[data-i="0"]')).toHaveValue(/^이거 고쳐 \[이미지: \/\S+\/uploads\/\S+\.png\]$/);
});

test('폰: 작은 그림과 크게 보기가 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await gotoApp(page, app); await page.evaluate(() => open('pic-a')); await page.locator('#input').focus();
  for (let i = 0; i < 7; i++) { await paste(page, '#input', 900, 1600, `hsl(${i * 50} 60% 50%)`); await expect(thumbs(page)).toHaveCount(i + 1); }
  await page.screenshot({ path: test.info().outputPath('phone.png') }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await thumbs(page).first().locator('[data-pic]').click(); await expect(page.locator('#picDlg')).toBeVisible(); await expect.poll(() => page.locator('#picImg').evaluate(i => i.naturalWidth)).toBe(900); await page.screenshot({ path: test.info().outputPath('phone-big.png') });
  await page.locator('#picDlg .picx').click(); await expect(page.locator('#picDlg')).toBeHidden(); await page.locator('#input').fill('');
});

test('폰: +를 눌러 고른 사진들이 들어가고, 큰 사진은 줄여 올리고, 올리는 사이 다른 대화로 가도 처음 대화에 남는다', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage(); await gotoApp(page, app); await page.evaluate(() => { for (const k of Object.keys(DRAFTS)) delete DRAFTS[k]; open('pic-a'); }); const ta = page.locator('#input'); await expect(ta).toBeEnabled();
  const shot = (w, h, type, q) => page.evaluate(async ([w, h, type, q]) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d'), d = x.createImageData(w, h); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536)); for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255; x.putImageData(d, 0, 0); const b = new Uint8Array(await (await new Promise(r => c.toBlob(r, type, q))).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); }, [w, h, type, q]).then(s => Buffer.from(s, 'base64'));
  const small = await shot(300, 200, 'image/png'), big = await shot(2400, 1800, 'image/png'); expect(big.length).toBeGreaterThan(10 << 20); // 서버가 받는 10MB를 넘는다
  const pick = async files => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#chat [data-addpic]').tap()]); expect(c.isMultiple()).toBe(true); await c.setFiles(files); };
  let go; const gate = new Promise(r => { go = r; }); await page.route('**/api/upload', async r => { await gate; await r.continue(); });
  await pick([{ name: 'a.png', mimeType: 'image/png', buffer: small }, { name: 'b.png', mimeType: 'image/png', buffer: big }]);
  await expect(ta).toHaveValue(/올리는 중/); await expect(page.locator('#send')).toBeDisabled(); await page.screenshot({ path: test.info().outputPath('plus-uploading.png') });
  await page.evaluate(() => open('pic-b')); await expect(ta).toHaveValue(''); go(); await expect.poll(() => page.evaluate(() => DRAFTS['pic-a'])).toMatch(/^\[이미지: \S+\.png\] \[이미지: \S+\.jpg\] $/); await expect(ta).toHaveValue('');
  await page.evaluate(() => open('pic-a')); await expect(thumbs(page)).toHaveCount(2); await expect(page.locator('#send')).toBeEnabled(); await expect.poll(() => thumbs(page).locator('img').last().evaluate(i => i.naturalWidth)).toBe(2400);
  await page.screenshot({ path: test.info().outputPath('plus.png') }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390); await page.context().close();
});
