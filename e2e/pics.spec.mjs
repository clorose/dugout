// 붙인 그림: 보내기 전에 작은 그림으로 보이고, AI에게는 경로가 그대로 가고, 누르면 이 화면 위에 크게 뜬다
import { test, expect } from '@playwright/test';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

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
// 입력칸에 든 글. 그림 자리는 보이지 않는 글자라 [#번호]로 바꿔 읽는다
const read = ta => ta.evaluate(e => e.shown.replace(PIC_NO, (...m) => `[#${picNo(m)}]`)), shows = (ta, text) => expect.poll(() => read(ta)).toBe(text);
const seatOf = (ta, n) => ta.evaluate((e, n) => { const m = [...e.shown.matchAll(PIC_NO)].find(m => picNo(m) === n); return [m.index, m.index + m[0].length]; }, n);
const thumbs = page => page.locator('#chat .thumbs .th');

test('붙이면 입력칸 위에 작은 그림이 뜨고, 다른 채널에 갔다 와도 있고, 보내면 AI에게 경로가 간다', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => open('pic-a')); const ta = page.locator('#input'); await ta.fill('이거 봐 끝');
  await ta.evaluate(e => e.setSelectionRange(4, 4)); await paste(page, '#input', 2000, 900, 'teal'); await shows(ta, '이거 봐 [#1]  끝'); await expect(thumbs(page)).toHaveCount(1);
  await page.keyboard.type('그리고 '); await shows(ta, '이거 봐 [#1] 그리고  끝'); // 커서는 그림 바로 뒤다
  await paste(page, '#input', 300, 200, 'tomato'); await expect(thumbs(page).locator('b')).toHaveText(['#1', '#2']); await expect.poll(() => thumbs(page).locator('img').evaluateAll(l => l.every(i => i.naturalWidth > 0))).toBe(true);
  await page.screenshot({ path: test.info().outputPath('typing.png') });
  await page.evaluate(() => open('pic-b')); await expect(thumbs(page)).toHaveCount(0); await expect(ta).toHaveValue('');
  await page.evaluate(() => open('pic-a')); await expect(thumbs(page)).toHaveCount(2); await shows(ta, '이거 봐 [#1] 그리고 [#2]  끝');
  await page.locator('#send').click(); await expect(thumbs(page)).toHaveCount(0); await expect(ta).toHaveValue('');
  await expect.poll(() => sent('pic-a').at(-1)).toMatch(/^이거 봐 \[이미지: \/\S+\/uploads\/\S+\.png\] 그리고 \[이미지: \/\S+\/uploads\/\S+\.png\] {2}끝$/); await expect(page.locator('#log .upimg img')).toHaveCount(2);
});

test('빼기와 지우기: ×를 누르거나 바로 뒤에서 지우면 그림 하나가 통째로 빠지고, 남은 번호는 그대로다', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => open('pic-b')); const ta = page.locator('#input'); await ta.focus();
  for (const c of ['red', 'green', 'blue']) { const n = await thumbs(page).count(); await paste(page, '#input', 40, 40, c); await expect(thumbs(page)).toHaveCount(n + 1); }
  await page.getByRole('button', { name: ko('chat.picRemove', { n: 1 }) }).click(); await shows(ta, '[#2] [#3] ');
  await page.keyboard.press('End'); await page.keyboard.press('Backspace'); await expect(thumbs(page)).toHaveCount(2); await page.keyboard.press('Backspace'); await shows(ta, '[#2] '); await expect(thumbs(page).locator('b')).toHaveText(['#2']);
  await ta.fill('[이미지 #7] 은 내가 쓴 글'); await expect(thumbs(page)).toHaveCount(0); expect(await page.evaluate(() => $('#input').value)).toBe('[이미지 #7] 은 내가 쓴 글'); await ta.fill('');
});

test('뱃지: 붙인 그림의 글자에만 딱 맞게 덮이고, 줄이 바뀌거나 스크롤해도 따라간다. 커서는 속에 서지 않고, 일부만 지워도 통째로 빠진다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await gotoApp(page, app); await page.evaluate(() => open('pic-b')); const ta = page.locator('#input'), b = page.locator('#chat .picb i'), at = () => ta.evaluate(e => e.selectionStart);
  await ta.fill('손으로 친 [이미지 #1] 은 글자다 '); await expect(b).toHaveCount(0); await page.keyboard.press('End'); await paste(page, '#input', 90, 60, 'teal'); await expect(b).toHaveText([`${ko('chat.imageTag')} 1`]);
  await page.keyboard.type('그리고 이 줄은 길어서 다음 줄로 넘어가야 하고 '); await paste(page, '#input', 90, 60, 'plum'); await page.keyboard.type('끝'); await expect(b).toHaveText(['이미지 1', '이미지 2']);
  // 덮은 글과 입력칸의 글이 같은 높이로 접혀야 자리가 맞는다. 뱃지는 한 줄이다
  const same = () => page.evaluate(() => { const o = $('#chat .picov'), t = $('#input'), h = t.style.height; t.style.height = '0'; const a = t.scrollHeight; t.style.height = h; const c = o.cloneNode(true); c.style.height = '0'; o.after(c); c.textContent = t.shown; const d = c.scrollHeight; c.remove(); return [Math.abs(a - d) <= 1, ...[...o.querySelectorAll('.picb')].map(x => x.getClientRects().length === 1)]; });
  expect(await same()).toEqual([true, true, true]); await page.screenshot({ path: test.info().outputPath('badge.png') });
  for (let w = 300; w < 420; w += 7) { await page.setViewportSize({ width: w, height: 844 }); await expect.poll(same, { message: `너비 ${w}`, timeout: 1500 }).toEqual([true, true, true]); }
  // 커서: 화살표는 뱃지를 건너뛰고, 속을 누르면 가까운 끝으로 간다
  const [a1, b1] = await seatOf(ta, 1); await ta.evaluate((e, n) => e.setSelectionRange(n, n), b1); await page.waitForTimeout(50);
  await page.keyboard.press('ArrowLeft'); await expect.poll(at).toBe(a1); await page.keyboard.press('ArrowRight'); await expect.poll(at).toBe(b1); await ta.evaluate(e => e.setSelectionRange(0, 0)); await page.waitForTimeout(50); await ta.evaluate((e, n) => e.setSelectionRange(n, n), a1 + 2); await expect.poll(at).toBe(a1);
  await page.keyboard.press('Delete'); await expect(b).toHaveText(['이미지 2']); await expect(ta).toHaveValue(new RegExp('^손으로 친 \\[이미지 #1\\] 은 글자다 {2}그리고'));
  // 폰 자판처럼 한 글자만 지워진 때
  await ta.evaluate((e, i) => { e.setRangeText('', i - 1, i, 'end'); e.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward' })); }, (await seatOf(ta, 2))[1]); await expect(b).toHaveCount(0); await expect(ta).toHaveValue(/하고 {1,2}끝$/); await expect(thumbs(page)).toHaveCount(0); expect(await page.evaluate(() => DRAFTS['pic-b'])).not.toMatch(/[\u2060\u2064]/);
  // 뱃지를 고른 채 "["로 시작하는 글을 써도 친 글이 남는다
  await ta.fill(''); await paste(page, '#input', 90, 60, 'gold'); await expect(b).toHaveCount(1); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('[이'); await expect(ta).toHaveValue('[이'); await expect(b).toHaveCount(0);
  await ta.fill('줄\n'.repeat(20)); await page.keyboard.press('ControlOrMeta+End'); await paste(page, '#input', 90, 60, 'navy'); await expect(b).toHaveCount(1); // 글과 뱃지는 한 상자에서 같이 움직인다. 스크롤한 바로 그 순간(다음 그림을 그리기 전)에도 글에서 떨어져 있지 않다
  const gap = top => ta.evaluate((e, top) => { e.box.scrollTop = top; const y = x => Math.round(x.getBoundingClientRect().top); return [y(document.querySelector('#chat .picov')) - y(e), e.scrollTop, e.box.scrollTop > 0]; }, top);
  expect(await gap(1e6)).toEqual([0, 0, true]); expect(await gap(40)).toEqual([0, 0, true]);
  // 줄을 늘리면 커서가 있는 끝이 보이고, 위로 옮기면 따라 올라간다. 너비가 바뀌어 줄이 늘어도 잘리지 않는다
  const low = () => ta.evaluate(e => Math.round(e.box.scrollHeight - e.box.clientHeight - e.box.scrollTop)), whole = () => ta.evaluate(e => e.scrollHeight - e.clientHeight);
  await page.keyboard.press('ControlOrMeta+End'); for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Enter'); await page.keyboard.type('끝줄'); await expect.poll(low).toBeLessThan(8); expect((await ta.boundingBox()).height).toBeGreaterThan(400); expect(await ta.evaluate(e => e.box.clientHeight)).toBeLessThanOrEqual(200);
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp'); await expect.poll(() => ta.evaluate(e => e.box.scrollTop)).toBeLessThan(12);
  await page.keyboard.type('긴 글이 좁아지면 줄이 늘어난다 '.repeat(6)); await page.setViewportSize({ width: 320, height: 844 }); await expect.poll(whole).toBeLessThanOrEqual(1); await expect.poll(same).toEqual([true, true]);
  await ta.fill('');
});

// 폰은 1px 선을 더 가늘게 그려 입력칸 너비가 소수점이 된다. 덮는 글의 너비를 반올림하면 줄 끝에 걸린 글자가 다른 줄로 가서 뱃지가 밀린다
test('뱃지: 입력칸 너비가 소수점이어도 덮는 글의 너비가 똑같다', async ({ page }) => {
  await page.setViewportSize({ width: 384, height: 700 }); await gotoApp(page, app); await page.evaluate(() => open('pic-b')); await page.addStyleTag({ content: '#chat .picin { margin-right:-.578px }' }); await paste(page, '#input', 60, 60, 'teal'); await expect(page.locator('#chat .picb')).toHaveCount(1);
  const w = await page.evaluate(() => [$('#input'), $('#chat .picov')].map(e => e.getBoundingClientRect().width)); expect(w[0] % 1).toBeGreaterThan(0); expect(w[1]).toBe(w[0]); await page.locator('#input').fill('');
});
// 안드로이드 크롬이 입력칸 글자만 키워 그려 뱃지 끝으로 ']'가 새어 나온 적이 있다. 밑에 보이는 글자가 없으면 어긋나도 새지 않는다
test('뱃지: 밑에 보이는 글자가 없고, 뱃지 글이 다 들어가고, 입력칸의 글자 크기를 브라우저가 바꾸지 못한다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 }); await gotoApp(page, app); await page.evaluate(() => { for (const k of Object.keys(DRAFTS)) delete DRAFTS[k]; open('pic-b'); }); for (let i = 1; i <= 12; i++) { await paste(page, '#input', 60, 60, `hsl(${i * 30} 60% 50%)`); await expect(page.locator('#chat .picb')).toHaveCount(i); }
  await page.locator('#input').pressSequentially('이부분 누르면'); await page.locator('#chat .composer').screenshot({ path: test.info().outputPath('ink.png') }); expect(await page.locator('#input').evaluate(e => e.shown.replace(/[\s\u00a0\u2060\u200c\u2064]/g, ''))).toBe('이부분누르면');
  expect(await page.locator('#chat .picb i').evaluateAll(l => l.every(e => e.scrollWidth <= e.clientWidth && e.parentNode.getClientRects().length === 1))).toBe(true); expect(await page.evaluate(() => [$('#input'), $('#chat .picov')].map(e => getComputedStyle(e).textSizeAdjust))).toEqual(['100%', '100%']);
  expect(await page.locator('#input').evaluate(e => (e.value.match(/\/uploads\//g) ?? []).length)).toBe(12); await page.locator('#input').fill('');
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
  await page.locator('#roomQ [data-qop="edit"]').click(); await shows(page.locator('#input'), '다음 [#1]'); await expect(thumbs(page)).toHaveCount(1);
  app.release('hold-pic'); await expect(page.locator('#stop')).toBeHidden();
});

test('여러 곳에 지시하는 칸에서도 보이고, 나눌 때 경로가 그대로 간다', async ({ page }) => {
  await gotoApp(page, app); await page.locator('#cmdIn').fill('1/ 이거 고쳐 '); await page.keyboard.press('End'); await paste(page, '#cmdIn', 80, 60, 'navy'); await expect(page.locator('#cmdForm .thumbs .th')).toHaveCount(1); await shows(page.locator('#cmdIn'), '1/ 이거 고쳐 [#1] ');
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
  await page.evaluate(() => { const fit = fitUpload, gate = new Promise(r => { window.goUp = r; }); fitUpload = async f => { await gate; return fit(f); }; }); // 요청을 page.route로 붙잡으면 WebKit에서 새로 만든 Blob의 본문이 빈 채로 간다. 시험 도구 탓이라 화면 안에서 늦춘다
  await pick([{ name: 'a.png', mimeType: 'image/png', buffer: small }, { name: 'b.png', mimeType: 'image/png', buffer: big }]);
  await expect(ta).toHaveValue(koRe('chat.uploadingMark')); await expect(page.locator('#send')).toBeDisabled(); await page.screenshot({ path: test.info().outputPath('plus-uploading.png') });
  await page.evaluate(() => open('pic-b')); await expect(ta).toHaveValue(''); await page.evaluate(() => goUp()); await expect.poll(() => page.evaluate(() => DRAFTS['pic-a'])).toMatch(/^\[이미지: \S+\.png\] \[이미지: \S+\.jpg\] $/); await expect(ta).toHaveValue('');
  await page.evaluate(() => open('pic-a')); await expect(thumbs(page)).toHaveCount(2); await expect(page.locator('#send')).toBeEnabled(); await expect.poll(() => thumbs(page).locator('img').last().evaluate(i => i.naturalWidth)).toBe(2400);
  await page.screenshot({ path: test.info().outputPath('plus.png') }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390); await page.context().close();
});
