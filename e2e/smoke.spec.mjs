import { test, expect } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { launch, dragSelect, pickLang } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

// 서버·임시 폴더·가짜 CLI 준비는 e2e/_server.mjs가 한다 (HOME도 임시 폴더라 실제 홈에 아무것도 만들지 않는다)
let app;
let baseUrl;

test.beforeAll(async () => {
  app = await launch({
    projects: ['alpha-web', 'beta-api', 'gamma-cli'],
    seed(app) {
      const now = Date.now();
      app.seedRoom('room-solo-1', {
        title: '결제 재시도 로직 정리',
        mode: 'solo',
        cwd: app.proj('alpha-web'),
        status: 'done',
        members: [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }],
        history: [
          { kind: 'user', ts: now - 120_000, text: '결제 실패 시 지수 백오프 재시도를 붙여줘' },
          {
            kind: 'ai',
            id: 'claude',
            label: 'Claude',
            turn: 1,
            took: 6,
            ts: now - 60_000,
            text: '지수 백오프 재시도 함수를 추가했습니다. 최대 3회까지 재시도하며 4xx 오류는 즉시 중단합니다. 테스트를 바로 돌려볼까요?',
            usage: { input: 1200, output: 340, model: 'claude-sonnet-4-5' },
          },
        ],
      });
      app.seedRoom('room-gone-1', { title: '폴더가 없어진 대화', mode: 'solo', cwd: '/nonexistent/lost-app', status: 'done', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }],
        history: [{ kind: 'user', ts: now - 200_000, text: '봐줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: now - 190_000, text: '[PR 12](https://example.com/아주/긴/주소) 올렸습니다.' }] });
      app.seedRoom('room-debate-1', {
        title: '캐시 전략 비교 (Redis vs 메모리)',
        mode: 'debate',
        cwd: app.proj('beta-api'),
        status: 'done',
        members: [
          { id: 'claude', cli: 'claude', label: 'Claude', model: 'opus' },
          { id: 'codex', cli: 'codex', label: 'Codex', model: 'gpt-5.4' },
        ],
        history: [
          { kind: 'user', ts: now - 300_000, text: '단일 인스턴스 단계에서 Redis가 필요한가요?' },
          { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, took: 5, ts: now - 240_000, text: '초기에는 인메모리 LRU로 충분하고 인터페이스를 분리해 두는 편이 낫습니다.' },
          { kind: 'ai', id: 'codex', label: 'Codex', turn: 2, took: 4, ts: now - 180_000, text: '동의합니다. 다만 세션 공유가 필요해지는 시점에 바로 교체할 수 있게 어댑터 패턴으로 묶어 둡시다.' },
        ],
      });
      app.seedTrash('room-deleted-1', { title: '삭제된 실험 브랜치 논의', mode: 'solo', cwd: app.proj('alpha-web') });
    },
  });
  baseUrl = app.url;
});

test.afterAll(async () => {
  const { left } = await app.stop();
  expect(left).toEqual([]); // 우리가 띄운 프로세스가 남지 않는다
  // [Reg] 예전에는 실제 홈에 ~/.lycao-e2e-proj-* 를 만들었다. 이제는 만들지 않는다
  expect(readdirSync(homedir()).filter(n => n.startsWith('.lycao-e2e-proj-'))).toEqual([]);
});

test('초기화: 에러 없이 로드되고 브리핑과 버전 배지가 표시된다', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

  await page.goto(baseUrl);
  await expect(page.locator('.brand b')).toHaveText('lycao');
  await expect(page.locator('#verBtn')).toBeVisible();
  await expect(page.locator('#verBtn')).toContainText(/^v\d+\.\d+\.\d+/);
  await expect(page.locator('#hqView')).toBeVisible();
  await expect(page.locator('#projects')).toContainText('alpha-web');
  await expect(page.locator('#projects')).toContainText('beta-api');
  expect(errors).toEqual([]);
});

for (const width of [1440, 390]) test(`업데이트 노트 창 ${width}px: 버전마다 한 페이지이고, 버튼과 목록으로 넘긴다`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await page.goto(baseUrl); await page.waitForFunction(() => /^v\d/.test(document.querySelector('#verBtn')?.textContent ?? '')); await page.evaluate(() => openChangelog());
  const rel = page.locator('#changelogBody .cl-rel'), at = v => expect(rel).toHaveAttribute('data-ver', v), all = await page.evaluate(async () => (await (await api('/api/changelog')).json()).releases.map(r => r.version));
  await expect(rel).toHaveCount(1); await at(all[0]); await page.screenshot({ path: test.info().outputPath('notes.png') });
  await page.locator(`[data-clver="${all[1]}"]`).click(); await at(all[1]); await page.locator(`[data-clver="${all[0]}"]`).click(); await at(all[0]);
  await page.locator('#clPick').selectOption({ index: all.length - 1 }); await at('0.1.0'); await expect(rel).toHaveCount(1); await expect(page.locator('#changelogNav [data-clver]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.locator('#changelogClose').click(); await expect(page.locator('#changelogDlg')).not.toBeVisible();
});
test('프로젝트 추가: + 버튼으로 새 프로젝트를 추가하고 목록을 연다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#projAddBtn').click();
  await expect(page.locator('#cwdDlg')).toBeVisible();

  // 폴더 피커에서 gamma-cli 검색·선택
  await page.locator('#cwdQ').fill('gamma-cli');
  const row = page.locator('#fList [data-sel]', { hasText: 'gamma-cli' }).first();
  await expect(row).toBeVisible();
  await page.locator('#cwdQ').press('Enter');

  await expect(page.locator('#cwdDlg')).not.toBeVisible();
  await expect(page.locator('#projects')).toContainText('gamma-cli');
  await expect(page.locator('#listTitle')).toHaveText('gamma-cli');
});

test('목록: 폴더가 없어진 대화는 작업 폴더 없음으로 적히고, 미리 보기의 링크는 글자만 보인다', async ({ page }) => {
  await page.goto(baseUrl); await page.evaluate(() => pickFilter('active')); const row = page.locator('#dashList .dr', { hasText: '폴더가 없어진 대화' });
  await expect(row).toContainText(ko('row.gone')); await expect(row).toContainText('PR 12 올렸습니다.'); await expect(row).not.toContainText('example.com');
  await expect(page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' })).not.toContainText(ko('row.gone')); await page.screenshot({ path: test.info().outputPath('gone.png') });
});

test('사용량 칸의 토큰은 현재만 나오고 누적은 켰을 때만 나온다. 모델 창은 로고와 이름에서만 열린다', async ({ page }) => {
  await page.goto(baseUrl); await page.evaluate(() => pickFilter('active')); await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click(); await page.locator('#tokOpen').click(); const u = page.locator('#usage');
  await expect(u.locator('tr')).toHaveText([/1,200.*340/s]); await page.screenshot({ path: test.info().outputPath('tok.png') });
  await page.evaluate(() => document.querySelector('#sumSeg [data-toksum="1"]').click()); await expect(u.locator('tr')).toHaveText([/1,200.*340/s, /1,200.*340/s]);
  const gut = page.locator('#log .m:not(.me) .gut').first(), b = await gut.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height - 3); await expect(page.locator('.profile')).toHaveCount(0); // 로고 아래 빈 칸
  await gut.locator('.who').click(); await expect(page.locator('.profile')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('.profile')).toHaveCount(0);
  await page.locator('#log .m:not(.me) .name').first().click(); await expect(page.locator('.profile')).toBeVisible();
});

const said = page => page.evaluate(() => document.querySelector('#input').value); // 보낼 글. Playwright의 toHaveValue는 말풍선 자리에 넣은 보이지 않는 글자를 읽는다
test('채팅 인용: 메시지 인용 버튼과 텍스트 드래그 선택 인용이 동작한다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); // 줄 가운데에는 '새 채팅(+)' 버튼이 올 수 있어서 앞쪽을 누른다
  await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click();

  await expect(page.locator('#chat')).toBeVisible();
  const aiMsg = page.locator('#log .m:not(.me)').first();
  await expect(aiMsg).toContainText('지수 백오프 재시도');

  // 1) 메시지 인용 답장 버튼 클릭 → 인용 카드 표시
  await aiMsg.hover();
  await aiMsg.locator('[data-quote]').click();
  await expect(page.locator('#chat .picq')).toBeVisible(); await expect(page.locator('#send')).toBeDisabled(); // 인용만으로는 못 보낸다
  await expect.poll(() => said(page)).toMatch(/^> [^]*지수 백오프 재시도[^]*\n\n$/);

  // 인용 카드 닫기
  await page.locator('#chat .picq button').click();
  await expect(page.locator('#chat .picq')).toHaveCount(0); await expect.poll(() => said(page)).toBe('');

  // 2) 본문 텍스트 드래그 선택 → "채팅에 추가" 플로팅 버튼 표시 및 클릭
  // [Reg] 버튼은 mouseup에서만 뜬다. selectionchange만 보내면 앞 클릭의 타이머에 기대어 우연히 통과했다 → 실제 마우스로 끈다
  const picked = await dragSelect(page, aiMsg.locator('.text'));
  expect(picked.length).toBeGreaterThan(0);
  await expect(page.locator('#selQuote')).toBeVisible();
  await page.locator('#selQuote').click();
  await expect.poll(() => said(page)).toBe(`${picked.trim().split('\n').map(l => `> ${l}`).join('\n')}\n\n`); // 끌어서 고른 글만 인용된다
  await expect(page.locator('#selQuote')).toBeHidden();
  await expect(page.locator('#input')).toBeFocused();
});

test('답글 여러 개: 입력칸 안에 인용과 쓰던 말이 차례로 놓이고, 하나만 빼고, 새로고침해도 남고, 보이는 그대로 간다', async ({ page }) => {
  await page.goto(baseUrl); await page.waitForFunction(() => DASHDATA);
  await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click();
  await expect(page.locator('#log .m:not(.me)').first()).toContainText('지수 백오프 재시도');
  const input = page.locator('#input'), quotes = page.locator('#chat .picq'), reply = q => page.evaluate(q => insertQuote(q, true), q);
  await input.pressSequentially('먼저 쓴 말'); await reply('첫 글'); await input.pressSequentially('첫 답'); await reply('둘째 글\n이어지는 줄'); await input.pressSequentially('둘째 답');
  await expect.poll(() => said(page)).toBe('먼저 쓴 말\n\n> 첫 글\n\n첫 답\n\n> 둘째 글\n> 이어지는 줄\n\n둘째 답'); await expect(quotes).toHaveCount(2);
  // 덮은 글이 입력칸의 글과 같은 자리에 있다 (높이가 같으면 줄도 같다)
  const fits = () => page.evaluate(() => { const o = document.querySelector('#chat .picov'), t = document.querySelector('#input'); return Math.abs(o.scrollHeight - t.scrollHeight); });
  expect(await fits()).toBeLessThanOrEqual(5);
  const id = await page.evaluate(() => current); await page.reload(); await page.waitForFunction(() => DASHDATA); await page.evaluate(id => open(id), id); await expect(quotes).toHaveCount(2);
  await quotes.first().locator('button').click(); const left = '먼저 쓴 말\n첫 답\n\n> 둘째 글\n> 이어지는 줄\n\n둘째 답'; await expect.poll(() => said(page)).toBe(left);
  // 가운데에 끼워 쓰고, 말풍선 바로 아랫줄 맨 앞에서 지우면 통째로 빠지고, 잘라서 붙이면 다시 말풍선이 된다
  await input.press('ControlOrMeta+a'); await input.press('Delete'); await reply('하나'); await reply('둘'); await expect.poll(() => said(page)).toBe('> 하나\n\n\n\n> 둘\n\n'); await input.press('ArrowUp'); await page.keyboard.type('사이 답'); await expect.poll(() => said(page)).toBe('> 하나\n\n사이 답\n\n> 둘\n\n');
  expect(await fits()).toBeLessThanOrEqual(5); await input.press('Home'); await input.press('Backspace'); await expect.poll(() => said(page)).toBe('사이 답\n\n> 둘\n\n'); await expect(quotes).toHaveCount(1);
  const cut = await page.evaluate(() => { const t = document.querySelector('#input'), d = new DataTransfer(), go = k => t.dispatchEvent(new ClipboardEvent(k, { clipboardData: d, bubbles: true, cancelable: true })); t.select(); go('cut'); const left = t.value; go('paste'); return [left, d.getData('text/plain')]; });
  expect(cut).toEqual(['', '사이 답\n\n> 둘']); await expect(quotes).toHaveCount(1); await page.evaluate(v => { const t = document.querySelector('#input'); t.value = v; t.dispatchEvent(new Event('input')); }, left); await expect.poll(() => said(page)).toBe(left);
  let sent; await page.route('**/message', r => { sent = r.request().postDataJSON().text; return r.fulfill({ json: {} }); });
  await page.locator('#send').click(); await expect.poll(() => said(page)).toBe(''); await expect(quotes).toHaveCount(0); expect(sent).toBe(left);
  const shown = await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = userBubbleHtml('> 하나\n\n답 1\n\n> 둘\n> 이어서\n\n답 <b>2</b>\n```\n> 코드\n```\n>>> 파이썬'); return { q: [...d.querySelectorAll('.mq')].map(x => x.innerText.trim() || x.textContent), t: d.textContent, b: d.querySelectorAll('b').length }; });
  expect(shown).toEqual({ q: ['하나', '둘\n이어서'], t: '하나답 1둘\n이어서답 <b>2</b>\n```\n> 코드\n```\n>>> 파이썬', b: 0 });
});

test('프로젝트 순서 이동: Alt+ArrowDown/Up으로 순서를 바꿀 수 있다', async ({ page }) => {
  await page.goto(baseUrl);
  await expect(page.locator('#projects > .fl[data-p]').first()).toBeVisible();
  const getNames = () => page.locator('#projects > .fl[data-p]').evaluateAll(els => els.map(e => e.dataset.p));
  const before = await getNames();
  expect(before.length).toBeGreaterThanOrEqual(2);

  const first = page.locator(`#projects > .fl[data-p="${before[0]}"]`);
  await first.focus();
  await page.keyboard.press('Alt+ArrowDown');

  await expect.poll(getNames).not.toEqual(before);
  const after = await getNames();
  expect(after[1]).toBe(before[0]);
  // 부작용: 순서가 서버에 저장된다 (다시 열어도 같은 순서)
  expect(app.rootJson('project-order.json').order.slice(0, 2)).toEqual([before[1], before[0]]);

  // [L1] 위로 옮기면 원래 순서로 돌아온다
  await page.locator(`#projects > .fl[data-p="${before[0]}"]`).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(getNames).toEqual(before);

  // [L2·BV] 맨 위에서 위로, 맨 아래에서 아래로는 순서가 그대로다
  await page.locator(`#projects > .fl[data-p="${before[0]}"]`).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.locator(`#projects > .fl[data-p="${before.at(-1)}"]`).focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.reload();
  await expect(page.locator('#projects > .fl[data-p]').first()).toBeVisible();
  expect(await getNames()).toEqual(before);
});

test('휴지통: 삭제된 채널을 확인하고 복구할 수 있다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#filters [data-f="trash"]').click();
  await expect(page.locator('#listTitle')).toHaveText(ko('nav.trash'));

  const row = page.locator('#dashList .dr[data-trash="room-deleted-1"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('삭제된 실험 브랜치 논의');

  await row.locator('[data-tr-restore="room-deleted-1"]').click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('#dashList')).toContainText(ko('trash.emptyTitle'));
});

test('자율 감독: 머리의 단추에서 4단계 모드 전환과 설정 저장이 동작한다', async ({ page }) => {
  // [Reg] 입력 대기 대화가 있는 서버에서 감독을 켜면 15초마다 도는 감독이 AI를 부를 수 있다.
  //   대화가 없는 서버를 따로 띄우고, AI가 한 번도 안 불렸는지까지 본다 (AI는 어차피 가짜다)
  const own = await launch();
  try {
  await page.goto(own.url);
  await expect(page.locator('#mgrMenu')).toBeHidden(); await page.getByRole('button', { name: ko('mgr.auto', { mode: ko('mgr.mode.off') }) }).click(); await expect(page.locator('#mgrMenu')).toBeVisible(); // 늘 있으면 접혀 있다
  await expect(page.locator('#mgrSeg [data-mode="off"]')).toHaveAttribute('aria-pressed', 'true');

  // 원클릭 모드 전환: 반자동 → 자동 → 승인
  await page.locator('#mgrSeg [data-mode="semi"]').click();
  await expect(page.locator('#mgrSeg [data-mode="semi"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mgrDesc')).toHaveText(ko('mgr.desc.semi'));

  await page.locator('#mgrSeg [data-mode="full"]').click();
  await expect(page.locator('#mgrSeg [data-mode="full"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mgrDesc')).toHaveText(ko('mgr.desc.full'));

  // 설정 모달에서 방침·권한 저장
  await page.locator('#hqMgr').click();
  await expect(page.locator('#mgrDlg')).toBeVisible();
  await page.locator('#mgrForm select[name="mode"]').selectOption('approve');
  await page.locator('#mgrForm [data-preset]').first().click();
  await page.locator('#mgrForm input[name="allow"][value="commit"]').check();
  await page.locator('#mgrSave').click();

  await expect(page.locator('#mgrDlg')).not.toBeVisible();
  await expect(page.locator('#mgrSeg [data-mode="approve"]')).toHaveAttribute('aria-pressed', 'true');

  // 감독 프롬프트를 고쳐 저장하고, 다시 열어 기본값으로 되돌린다
  const guide = page.locator('#mgrForm textarea[name="guide"]'), openGuide = async () => { await page.locator('#mgrShow').click(); await page.locator('#hqMgr').click(); await page.locator('#mgrGuide summary').click(); };
  await openGuide();
  await expect(page.locator('#mgrGuideReset')).toBeDisabled();
  const original = await guide.inputValue();
  expect(original).toContain('"escalate"');
  await guide.fill('애매하면 전부 나에게 올려.');
  await expect(page.locator('#mgrGuideTag')).toHaveText(ko('mgr.guideCustom'));
  await page.locator('#mgrSave').click();
  await expect(page.locator('#mgrDlg')).not.toBeVisible();
  expect(own.rootJson('manager.json').guides.ko.text).toBe('애매하면 전부 나에게 올려.');
  await openGuide();
  await expect(guide).toHaveValue('애매하면 전부 나에게 올려.');
  await page.locator('#mgrGuideReset').click();
  await expect(guide).toHaveValue(original);
  await page.locator('#mgrSave').click();
  await expect(page.locator('#mgrDlg')).not.toBeVisible();
  expect(own.rootJson('manager.json').guides).toEqual({});

  // 다른 탭에서 방금 바꾼 설정이 5초 갱신을 기다리지 않고 보이고, 연 뒤에 언어가 바뀌어도 연 언어에 저장된다
  await page.request.post(`${own.url}/api/manager`, { data: { policy: '다른 탭에서 쓴 지침' } });
  await openGuide();
  await expect(page.locator('#mgrForm textarea[name="policy"]')).toHaveValue('다른 탭에서 쓴 지침');
  await page.request.post(`${own.url}/api/i18n`, { data: { locale: 'en' } });
  await guide.fill('한국어 기준');
  await page.locator('#mgrSave').click();
  await expect(page.locator('#mgrDlg')).not.toBeVisible();
  expect(Object.keys(own.rootJson('manager.json').guides)).toEqual(['ko']);
  await page.request.post(`${own.url}/api/i18n`, { data: { locale: 'ko' } });

  // 다시 꺼짐으로 복구
  await page.locator('#mgrShow').click(); await page.locator('#mgrSeg [data-mode="off"]').click();
  await expect(page.locator('#mgrSeg [data-mode="off"]')).toHaveAttribute('aria-pressed', 'true');

  // 부작용: 설정 파일에 꺼짐과 저장한 권한이 남고, 모드를 바꾸는 동안 AI는 불리지 않았다
  await expect.poll(() => own.rootJson('manager.json')?.mode).toBe('off');
  expect(own.rootJson('manager.json').allow).toContain('commit');
  expect(own.aiCalls()).toEqual([]);
  } finally { await own.stop(); }
});

test('모바일(390px): 가로 넘침 없이 메뉴→프로젝트→대화 화면을 오간다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(baseUrl);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');

  const overflowHq = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflowHq).toBe(false);

  // 브리핑 → 메뉴
  await page.locator('#listBack').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'nav');

  // 메뉴 → 프로젝트 목록
  await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); // 줄 가운데에는 '새 채팅(+)' 버튼이 올 수 있어서 앞쪽을 누른다
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');

  // 프로젝트 목록 → 대화 상세
  await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'detail');
  await expect(page.locator('#chat')).toBeVisible();

  const overflowChat = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflowChat).toBe(false);
});

test('다국어(i18n): 언어 전환이 UI에 즉시 반영되고 영어 모드에서 주요 화면에 한글이 남지 않는다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#setBtn').click();
  await page.locator('#setTab-app').click();
  await page.selectOption('#langSel', 'en');
  await page.locator('#setClose').click();
  await expect(page.locator('#listTitle')).toHaveText('Briefing');
  await expect(page.locator('#mgrSeg [data-mode="semi"]')).toHaveText('Semi-Auto');

  // 영어 모드에서 실제 화면(사이드바·브리핑·감독 패널·지시 바)에 한글이 남지 않는지 자동 검사
  const visibleHangul = () => page.evaluate(() => {
    const isVisible = el => {
      if (!el || el.hidden) return false;
      const st = getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden';
    };
    const words = [];
    const walk = node => {
      if (node.nodeType === 1) {
        if (node.id === 'langSel' || node.tagName === 'SCRIPT' || node.tagName === 'STYLE' || !isVisible(node)) return;
        for (const c of node.childNodes) walk(c);
      } else if (node.nodeType === 3) {
        const m = (node.nodeValue || '').match(/[가-힣]+/g);
        if (m) words.push(...m);
      }
    };
    walk(document.body);
    return [...new Set(words)];
  });

  // 브리핑 화면(사이드바+목록 머리+감독+지시바) 중 프로젝트/대화 제목(테스트 픽스처 한글)을 제외한 UI 크롬 검사
  const hqChromeHangul = await page.evaluate(() => {
    const pick = ['#side #filters', '#side #tagnav', '#side .side-foot', '#hqView > header', '#mgrRow', '#hqFilter', '#mgrMenu', '#cmdForm .bar'];
    const txt = pick.map(s => document.querySelector(s)?.innerText || '').join(' ').replace(/한국어/g, '');
    return [...new Set(txt.match(/[가-힣]+/g) || [])];
  });
  expect(hqChromeHangul).toEqual([]);

  // 빈 목록 화면(일하는 중, 켜진 서버)도 한글 0건
  await page.locator('#filters [data-f="servers"]').click();
  await expect(page.locator('#listTitle')).toHaveText('Running Servers');
  expect(await visibleHangul()).toEqual([]);

  await page.reload();
  await expect(page.locator('#langSel')).toHaveValue('en');
  await expect(page.locator('#listTitle')).toHaveText('Briefing');

  await pickLang(page, 'ja');
  await expect(page.locator('#listTitle')).toHaveText('ブリーフィング');

  await pickLang(page, 'zh-CN');
  await expect(page.locator('#listTitle')).toHaveText('简报');

  await pickLang(page, 'auto');
});
