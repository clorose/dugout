// 문서에 적힌 화면 요구사항: AI 답은 esc·md를 거친다(AGENTS.md 품질·안전), 5초마다 다시 그려도 쓰던 글·누르는 중인 버튼·줄 위치가 바뀌지 않는다(AGENTS.md),
// 화면이 새로 바뀌면 보던 곳을 되살리고 쓰던 글은 지우지 않는다, 데스크톱(1440px)에서 가로로 넘치지 않는다.
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, refreshNow, overflowX, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app;
const XSS_TITLE = '<img src=x onerror="window.__xss=1">제목';
const XSS_ANSWER = [
  '<script>window.__xss = 2</script>',
  '<img src=x onerror="window.__xss=3"> 그림 태그',
  '**굵은 글** 과 `코드<b>` 그리고 [링크](javascript:window.__xss=4)',
  '- 목록 <iframe src="javascript:window.__xss=5"></iframe>',
  '```html\n<svg onload="window.__xss=6"></svg>\n```',
  '<b onmouseover="window.__xss=7">이대로 진행할까요?</b>',
].join('\n');
const claude = [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }];

test.beforeAll(async () => {
  app = await launch({
    projects: ['alpha-web', 'beta-api'],
    seed(app) {
      app.seedRoom('room-xss', { title: XSS_TITLE, cwd: app.proj('beta-api'), members: claude, history: [
        { kind: 'user', ts: ago(120_000), text: '<img src=x onerror="window.__xss=8"> 내 글' },
        { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: XSS_ANSWER },
      ] });
      // 긴 대화: 줄 위치 시험용
      const long = [];
      for (let i = 1; i <= 40; i++) long.push({ kind: 'user', ts: ago((90 - i * 2) * 60_000), text: `질문 ${i}번: 배포 순서를 다시 알려줘` }, { kind: 'ai', id: 'claude', label: 'Claude', turn: i, ts: ago((89 - i * 2) * 60_000), text: `답 ${i}번입니다.\n\n1. 빌드한다\n2. 검사한다\n3. 올린다` });
      app.seedRoom('room-long', { title: '배포 순서 정리', cwd: app.proj('alpha-web'), members: claude, history: long });
      // 목록이 화면보다 길어지게 채팅 30개
      for (let i = 1; i <= 30; i++) app.seedRoom(`room-list-${String(i).padStart(2, '0')}`, { title: `목록 채널 ${String(i).padStart(2, '0')}`, cwd: app.proj('alpha-web'), members: claude, history: [
        { kind: 'user', ts: ago((200 + i) * 60_000), text: '상태 알려줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago((199 + i) * 60_000), text: `${i}번 작업은 끝났습니다.` },
      ] });
    },
  });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('스크립트·태그가 든 제목과 답은 글자로만 보이고 실행되지 않는다 (브리핑·목록·대화)', async ({ page }) => {
  // [Inv][L3·Neg] AGENTS.md: "AI 답을 화면에 넣을 때는 esc나 md를 거친다". 로그인이 없는 화면이라 답에 든 스크립트가 돌면 안 된다
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
  const planted = () => page.evaluate(() => ({ xss: window.__xss ?? null, bad: document.querySelectorAll('img[src="x"], iframe, #log script, #dashList script, #hqLogs script, [onerror], [onload], [onmouseover], a[href^="javascript"]').length }));

  await gotoApp(page, app);
  await expect(page.locator('#dashList')).toContainText('<script>window.__xss = 2</script>'); // 브리핑: 답의 한 줄이 글자 그대로
  expect(await planted()).toEqual({ xss: null, bad: 0 });

  await openProject(page, 'beta-api');
  const row = page.locator('#dashList .dr[data-id="room-xss"]');
  await expect(row).toContainText('<img src=x onerror="window.__xss=1">제목'); // 목록: 제목이 글자 그대로
  expect(await planted()).toEqual({ xss: null, bad: 0 });

  await row.click();
  await expect(page.locator('#chat')).toBeVisible();
  const answer = page.locator('#log .m:not(.me) .text').last();
  await expect(answer).toContainText('<script>window.__xss = 2</script>');
  await expect(answer).toContainText('<img src=x onerror="window.__xss=3"> 그림 태그');
  await expect(page.locator('#log .m.me')).toContainText('<img src=x onerror="window.__xss=8"> 내 글');
  await expect(page.locator('#title')).toContainText('<img src=x onerror="window.__xss=1">제목');
  // 링크는 http(s) 주소만 만든다. javascript: 주소는 글자로 남는다
  await expect(answer.locator('strong')).toHaveText('굵은 글');
  await expect(answer.locator('code')).toHaveText('코드<b>');
  await expect(answer.locator('pre')).toContainText('<svg onload="window.__xss=6"></svg>');
  await expect(answer.locator('li')).toContainText('<iframe');
  await expect(answer.locator('a, b, svg:not([data-copycode] > svg), iframe, img')).toHaveCount(0);
  await answer.locator('p').last().hover(); // onmouseover가 살아 있었다면 여기서 돈다
  expect(await planted()).toEqual({ xss: null, bad: 0 });
  expect(dialogs).toEqual([]);
});

test('답의 표·링크·인용·들여쓴 목록이 그려지고, 표 칸과 링크로도 스크립트가 들어가지 않는다', async ({ page }) => {
  await gotoApp(page, app);
  const r = await page.evaluate(() => {
    const box = document.createElement('div'); box.className = 'text'; document.body.append(box);
    const draw = s => { box.innerHTML = md(s); return box; }, texts = q => [...box.querySelectorAll(q)].map(e => e.textContent), out = {};
    draw('앞글\n| 어디서 | 되나 | 수 |\n|---|:-:|--:|\n| **채널** | `a \\| b` | 1 |\n| <img src=x onerror="window.__xss=20"> | 됩니다 |\n\n뒷글');
    out.table = { th: texts('th'), td: texts('td'), p: texts('p'), right: box.querySelectorAll('.r').length, bold: texts('td strong'), code: texts('td code'), img: box.querySelectorAll('img').length };
    draw('a | b\n그냥 글'); out.notTable = [box.querySelectorAll('table').length, texts('p')];
    draw('[문서](https://a.test/x_(1)?a=1&b=2) http://localhost:4747로 여세요. **https://b.test/z.** `https://c.test` [나쁨](javascript:window.__xss=21) [깨기](https://d.test/"onmouseover="window.__xss=22)');
    out.links = [...box.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href'), a.target]); out.attrs = [...box.querySelectorAll('a')].flatMap(a => a.getAttributeNames()).filter(n => !['href', 'target', 'rel'].includes(n)); out.linkText = box.textContent;
    draw('> 인용 1\n> 인용 2\n\n---\n\n- 하나\n  - 둘\n    - 셋'); out.etc = { q: texts('blockquote').length, hr: box.querySelectorAll('hr').length, li: [...box.querySelectorAll('li')].map(l => l.className) };
    box.remove(); out.xss = window.__xss ?? null; return out;
  });
  expect(r.table).toEqual({ th: ['어디서', '되나', '수'], td: ['채널', 'a | b', '1', '<img src=x onerror="window.__xss=20">', '됩니다', ''], p: ['앞글', '뒷글'], right: 3, bold: ['채널'], code: ['a | b'], img: 0 });
  expect(r.notTable).toEqual([0, ['a | b그냥 글']]);
  expect(r.links.slice(0, 3)).toEqual([['문서', 'https://a.test/x_(1)?a=1&b=2', '_blank'], ['http://localhost:4747', 'http://localhost:4747', '_blank'], ['https://b.test/z', 'https://b.test/z', '_blank']]);
  expect(r.attrs).toEqual([]); expect(r.linkText).toContain('[나쁨](javascript:window.__xss=21)');
  expect(r.etc).toEqual({ q: 1, hr: 1, li: ['', 'in1', 'in2'] }); expect(r.xss).toBe(null);
});

test('5초 갱신: 쓰던 글이 지워지지 않는다 (대화 입력칸에 새 답이 와도, 목록 검색칸, 브리핑 지시칸)', async ({ page }) => {
  // [Inv] AGENTS.md: "5초마다 다시 그려도 쓰던 글 … 이 바뀌지 않아야 한다"
  await gotoApp(page, app);
  await page.locator('#cmdIn').fill('1. alpha-web: 테스트 돌려줘');
  await refreshNow(page); await refreshNow(page);
  await expect(page.locator('#cmdIn')).toHaveValue('1. alpha-web: 테스트 돌려줘');
  await page.locator('#cmdIn').fill('');

  await openProject(page, 'alpha-web');
  const shown = () => page.locator('#dashList .dr').evaluateAll(els => els.map(e => e.dataset.id));
  await page.locator('#dashQ').fill('배포 순서');
  await expect.poll(shown).toEqual(['room-long']);
  await refreshNow(page);
  await expect(page.locator('#dashQ')).toHaveValue('배포 순서');
  expect(await shown()).toEqual(['room-long']); // 검색 결과도 그대로다
  await page.locator('#dashQ').fill('');

  await openRoomRow(page, '배포 순서 정리');
  const input = page.locator('#input');
  await input.click();
  await page.keyboard.type('검사 단계에서 실패하면');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  const caret = await input.evaluate(el => el.selectionStart);
  await refreshNow(page);
  app.appendHistory('room-long', { kind: 'ai', id: 'claude', label: 'Claude', turn: 41, ts: Date.now(), text: '쓰는 도중에 도착한 새 답입니다.' });
  await expect(page.locator('#log')).toContainText('쓰는 도중에 도착한 새 답입니다.'); // 새 답이 와서 대화를 다시 그린 뒤에도
  await refreshNow(page);
  await expect(input).toHaveValue('검사 단계에서 실패하면');
  await expect(input).toBeFocused();
  expect(await input.evaluate(el => el.selectionStart)).toBe(caret); // 커서 자리도 그대로
  await page.keyboard.type(' 어떻게');
  await expect(input).toHaveValue('검사 단계에서 실패 어떻게하면');
});

test('5초 갱신: 읽던 줄 위치가 움직이지 않는다 (대화 중간, 긴 목록)', async ({ page }) => {
  // [Inv] AGENTS.md: "5초마다 다시 그려도 … 줄 위치가 바뀌지 않아야 한다"
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  const names = () => page.locator('#dashList .dr').evaluateAll(els => els.map(e => e.dataset.id));
  const target = page.locator('#dashList .dr[data-id="room-list-20"]');
  await target.evaluate(el => el.scrollIntoView({ block: 'center' })); // 목록은 갱신마다 새로 그려져서 '멈출 때까지 기다리는' 스크롤을 쓰지 않는다
  const before = { y: (await target.boundingBox()).y, order: await names() };
  expect(before.order.length).toBe(31);
  await refreshNow(page); await refreshNow(page);
  expect({ y: (await target.boundingBox()).y, order: await names() }).toEqual(before);

  await page.locator('#dashList .dr[data-id="room-long"]').click();
  await expect(page.locator('#chat')).toBeVisible();
  const line = page.locator('#log .m', { hasText: '질문 12번' });
  await line.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.locator('#log').evaluate(el => { el.scrollTop -= 60; });
  await expect.poll(() => page.locator('#log').evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(400); // 맨 아래가 아니라 중간을 읽는 중
  const y = (await line.boundingBox()).y;
  app.appendHistory('room-long', { kind: 'ai', id: 'claude', label: 'Claude', turn: 42, ts: Date.now(), text: '읽는 도중에 도착한 답입니다.' });
  await expect(page.locator('#log')).toContainText('읽는 도중에 도착한 답입니다.');
  await refreshNow(page);
  expect((await line.boundingBox()).y).toBe(y);
});

// [Inv] AGENTS.md: "5초마다 다시 그려도 … 누르는 중인 버튼 … 이 바뀌지 않아야 한다".
//   버튼을 누른 채(mousedown) 갱신이 한 번 지나가고 손을 떼도(mouseup) 그 버튼이 눌려야 한다
for (const [name, press, done] of [
  ['왼쪽 메뉴의 휴지통', page => page.locator('#filters [data-f="trash"]'), page => expect(page.locator('#listTitle')).toHaveText(ko('nav.trash'))],
  ['목록의 채널 줄', page => page.locator('#dashList .dr[data-id="room-list-03"]'), page => expect(page.locator('#chat')).toBeVisible()],
]) {
  test(`5초 갱신: 누르는 중인 버튼이 그대로 눌린다 (${name})`, async ({ page }) => {
    await gotoApp(page, app);
    await openProject(page, 'alpha-web');
    const target = press(page);
    await target.hover(); // 누르기 전에 목록이 한 번 더 그려질 수 있어서, 자리를 재지 않고 줄이 멈출 때까지 기다리는 hover를 쓴다
    await page.mouse.down();
    await refreshNow(page);
    await page.mouse.up();
    await done(page);
  });
}

test('5초 갱신: 한 줄만 바뀌면 그 줄만 고치고 나머지 줄은 그대로 둔다 (목록이 깜빡이지 않게)', async ({ page }) => {
  await gotoApp(page, app); await page.evaluate(() => { pickFilter('active'); });
  const rows = page.locator('#dashList .dr'); await expect(rows.first()).toBeVisible();
  // [Inv] 어떻게 바뀌든 통째로 다시 그린 것과 결과가 같고, 있던 줄은 새로 만들지 않는다
  const r = await page.evaluate(() => {
    const list = document.querySelector('#dashList'), html = lastDashHtml, out = []; const same = (a, h) => { const d = a.cloneNode(false); d.innerHTML = h; return a.isEqualNode(d); }; const t = document.createElement('template'); t.innerHTML = html;
    const try_ = (name, f) => { const c = t.content.cloneNode(true), l = [...c.querySelectorAll('.dr')]; f(l, c); const d = document.createElement('div'); d.append(c); const want = d.innerHTML;
      syncHtml(list, html); const was = new Set(list.querySelectorAll('.dr')); syncHtml(list, want); out.push([name, same(list, want), [...list.querySelectorAll('.dr')].filter(x => !was.has(x)).length]); };
    try_('그대로', () => {}); try_('글자 하나', l => { l[1].querySelector('*:last-child').append('새 글'); }); try_('클래스', l => { l[0].classList.add('unseen'); l[0].removeAttribute('title'); });
    try_('맨 아래가 맨 위로', l => l[0].before(l.at(-1))); try_('뒤집기', l => { for (const x of l) x.parentNode.prepend(x); }); try_('하나 빼기', l => l[0].remove()); try_('다 빼기', (l, c) => c.replaceChildren());
    try_('새 줄', l => { const n = l[0].cloneNode(true); n.dataset.id = n.dataset.agent = 'new'; l[0].before(n); });
    syncHtml(list, html); return { n: list.querySelectorAll('.dr').length, out };
  });
  expect(r.n).toBeGreaterThan(2);
  expect(r.out).toEqual([['그대로', true, 0], ['글자 하나', true, 0], ['클래스', true, 0], ['맨 아래가 맨 위로', true, 0], ['뒤집기', true, 0], ['하나 빼기', true, 0], ['다 빼기', true, 0], ['새 줄', true, 1]]);
});

test('화면이 새로 바뀌면: 쓰던 글이 없으면 새로고침해 보던 대화로 돌아오고, 쓰던 글이 있으면 알림만 띄운다', async ({ page }) => {
  // [ST] ui/index.html checkUi (CHANGELOG "화면이 바뀌면 새로고침"): 서버의 화면 버전이 달라졌을 때의 두 갈래
  let ver = null;
  await page.route('**/api/dashboard', async route => {
    const res = await route.fetch(), body = await res.json();
    if (ver) body.ui = ver;
    await route.fulfill({ response: res, json: body });
  });
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, '목록 채널 05');

  // 1) 쓰던 글이 있을 때: 새로고침하지 않고 알림만. 글은 그대로다
  await page.locator('#input').fill('아직 보내지 않은 글');
  await page.evaluate(() => { window.__alive = true; });
  ver = 'e2e-새-화면-1';
  await refreshNow(page);
  await expect(page.locator('#uiNew')).toContainText(ko('common.uiUpdated'));
  expect(await page.evaluate(() => window.__alive)).toBe(true);
  await expect(page.locator('#input')).toHaveValue('아직 보내지 않은 글');
  await refreshNow(page);
  await expect(page.locator('#uiNew')).toHaveCount(1); // 알림은 하나만

  // 2) 알림의 [새로고침]: 새로 읽고, 보던 대화가 다시 열린다
  await page.locator('#uiNew button').click();
  await expect.poll(() => page.evaluate(() => window.__alive ?? null)).toBe(null);
  await expect(page.locator('#chat')).toBeVisible();
  await expect(page.locator('#title')).toContainText('목록 채널 05');
  await expect(page.locator('#uiNew')).toHaveCount(0);

  await expect(page.locator('#input')).toHaveValue('아직 보내지 않은 글'); // 쓰던 글도 돌아온다
  await page.locator('#input').fill('');

  // 3) 쓰던 글이 없을 때: 묻지 않고 바로 새로고침, 보던 대화로 돌아온다
  await page.evaluate(() => { window.__alive = true; });
  ver = 'e2e-새-화면-2';
  await refreshNow(page).catch(() => {}); // 새로고침되면서 끊길 수 있다
  await expect.poll(() => page.evaluate(() => window.__alive ?? null).catch(() => 'loading')).toBe(null);
  await expect(page.locator('#title')).toContainText('목록 채널 05');
  await expect(page.locator('#input')).toHaveValue('');
});

test('데스크톱(1440px): 브리핑·목록·대화·새 채널 화면이 가로로 넘치지 않는다', async ({ page }) => {
  // [Inv] AGENTS.md: "데스크톱(1440px)과 폰(390px) 둘 다 확인한다". 긴 제목·긴 코드 줄이 있어도 넘치지 않아야 한다
  await gotoApp(page, app);
  expect(await overflowX(page)).toBe(0);
  await openProject(page, 'beta-api');
  expect(await overflowX(page)).toBe(0);
  await page.locator('#dashList .dr[data-id="room-xss"]').click();
  await expect(page.locator('#chat')).toBeVisible();
  expect(await overflowX(page)).toBe(0);
  await page.locator('#newBtn').click();
  await expect(page.locator('#newView')).toBeVisible();
  expect(await overflowX(page)).toBe(0);
});
