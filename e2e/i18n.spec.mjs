// 다국어: 한국어가 아닌 언어에서는 화면 어디에도 한글이 남지 않는다.
// 예시 데이터의 제목·본문은 로마자로만 쓰고, 기록에 저장되는 한국어 기준 값(역할 이름, 표결, 제안 이름, 의장)은 그대로 넣어
// 화면이 그 값을 고른 언어로 바꿔 보여 주는지 본다 (ARCHITECTURE.md "다국어").
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, openRoomRow, watchErrors, overflowX, ago, pickLang } from './_server.mjs';
import { DUTIES } from '../lib/roles.mjs';
import { ko } from '../test/_ko.mjs';

let app;
const LOCALES = ['en', 'ja', 'zh-CN'];
const PAIR = [
  { id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet', role: { name: '설계자', duty: DUTIES['설계자'] } },
  { id: 'codex', cli: 'codex', label: 'Codex', role: { name: '회의론자', duty: DUTIES['회의론자'] } },
];
const role = m => ({ name: m.role.name, duty: m.role.duty });

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api'], seed(app) {
    app.seedRoom('room-solo', { title: 'Log cleanup', cwd: app.proj('alpha-web'), seen: ago(600_000), history: [
      { kind: 'user', ts: ago(300_000), text: 'Clean up the logs' },
      { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(240_000), took: 12, text: 'Done. Should I also rotate the old files?', usage: { input: 3100, output: 420, model: 'claude-sonnet-4-5' } },
    ] });
    app.seedRoom('room-debate', { title: 'Log retention', mode: 'debate', status: 'done', cwd: app.proj('beta-api'), seen: Date.now(), members: PAIR,
      state: { style: '토론', turn: 4, proposal: { id: 2, name: '수정안 2', by: 'codex', text: 'Keep logs for 90 days.' }, votes: { claude: 'agree', codex: 'agree' } },
      history: [
        { kind: 'user', ts: ago(900_000), text: 'How long should we keep logs?' },
        { kind: 'ai', id: 'claude', cli: 'claude', label: 'Claude', turn: 1, ts: ago(860_000), took: 9, role: role(PAIR[0]), text: 'Thirty days is enough.', proposal: { name: '제안', text: 'Keep logs for 30 days.' }, vote: '제안 등록' },
        { kind: 'chair', id: 'chair', label: '의장', ts: ago(850_000), next: 'codex', nextLabel: 'Codex', text: 'Next: Codex', took: 2 },
        { kind: 'ai', id: 'codex', cli: 'codex', label: 'Codex', turn: 2, ts: ago(800_000), took: 14, role: role(PAIR[1]), text: 'Audits need ninety days.', proposal: { name: '수정안 2', text: 'Keep logs for 90 days.' }, vote: '수정안 2 등록' },
        { kind: 'system', event: 'reset', ts: ago(790_000), text: 'Votes were reset.' },
        { kind: 'ai', id: 'claude', cli: 'claude', label: 'Claude', turn: 3, ts: ago(700_000), took: 7, role: role(PAIR[0]), text: 'Not convinced yet.', vote: '반대' },
        { kind: 'ai', id: 'claude', cli: 'claude', label: 'Claude', turn: 4, ts: ago(650_000), took: 6, role: role(PAIR[0]), text: 'Fine, ninety days.', vote: '찬성' },
        { kind: 'ai', id: 'codex', cli: 'codex', label: 'Codex', turn: 5, ts: ago(640_000), took: 5, role: role(PAIR[1]), text: 'Agreed.', vote: '형식 오류' },
        { kind: 'chair', id: 'chair', label: '의장', ts: ago(630_000), ended: true, text: 'Closing the debate.', took: 2 },
        { kind: 'end', status: 'stopped', ts: ago(600_000), text: 'Stopped.', proposal: { id: 2, name: '수정안 2', text: 'Keep logs for 90 days.' }, tally: 'Agree: Claude / Pending: Codex' },
      ] });
    app.seedTrash('room-gone', { title: 'Old notes', cwd: app.proj('alpha-web') });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

// 문서 전체(가려진 요소 포함)의 글자와 title·aria-label·placeholder·alt에서 한글을 모은다.
//   가려진 요소까지 보는 이유: 폰에서만 보이는 버튼, 아직 열지 않은 대화상자의 글도 같은 문서에 있다.
//   언어 고르기 칸의 '한국어'와 업데이트 노트 본문(CHANGELOG.md 원문)은 번역 대상이 아니다.
const hangulIn = page => page.evaluate(() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE']), skipId = new Set(['langSel', 'changelogBody']);
  const found = [], path = el => el.id ? `#${el.id}` : `${el.parentElement ? path(el.parentElement) + ' ' : ''}${el.tagName.toLowerCase()}${el.classList[0] ? '.' + el.classList[0] : ''}`;
  const walk = node => {
    if (node.nodeType === 3) { const m = node.nodeValue.match(/[가-힣ㄱ-ㅎ]+[^\n]{0,30}/); if (m) found.push(`${path(node.parentElement)} | ${m[0]}`); return; }
    if (node.nodeType !== 1 || SKIP.has(node.tagName) || skipId.has(node.id)) return;
    for (const a of ['title', 'aria-label', 'placeholder', 'alt', 'data-tip']) { const v = node.getAttribute(a); if (v && /[가-힣]/.test(v)) found.push(`${path(node)} [${a}] | ${v.slice(0, 40)}`); }
    for (const c of node.childNodes) walk(c);
  };
  walk(document.body);
  return [...new Set(found)];
});

async function setLang(page, locale) {
  const got = page.waitForResponse(r => new URL(r.url()).pathname === '/api/i18n' && r.request().method() === 'POST');
  await pickLang(page, locale);
  await got;
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

for (const locale of LOCALES) {
  for (const [name, size] of [['데스크톱', { width: 1440, height: 900 }], ['폰 너비', { width: 390, height: 844 }]]) {
    test(`${locale} · ${name}: 브리핑·목록·대화·토론·새 채널·메뉴 화면에 한글이 없고 가로로 넘치지 않는다`, async ({ page }) => {
      await page.setViewportSize(size);
      const errors = watchErrors(page), phone = size.width < 600;
      // 번역한 글이 길어져도 화면이 가로로 넘치지 않는지도 같이 본다
      const clean = async where => { expect(await hangulIn(page), `${where} 화면에 남은 한글`).toEqual([]); expect(await overflowX(page), `${where} 화면 가로 넘침(px)`).toBe(0); };
      const nav = async () => { if (phone && await page.locator('body').getAttribute('data-screen') !== 'nav') await page.evaluate(() => screen('nav')); };
      await gotoApp(page, app);
      await setLang(page, locale);
      await clean('브리핑'); if (phone) { await page.locator('#mgrRow button').click(); await clean('감독'); }

      // 왼쪽 메뉴의 목록 화면을 하나씩 연다
      const filters = await page.evaluate(() => FILTERS.map(f => f[0]).filter(k => k !== 'hq'));
      for (const f of filters) {
        await nav();
        await page.locator(`#filters [data-f="${f}"]`).click();
        await expect(page.locator(`#filters [data-f="${f}"]`)).toHaveAttribute('aria-current', 'true');
        await clean(`목록(${f})`);
      }

      // 1:1 대화
      await nav();
      await openProject(page, 'alpha-web');
      await clean('프로젝트 목록');
      await openRoomRow(page, 'Log cleanup');
      await expect(page.locator('#chat')).toContainText('rotate the old files');
      await clean('1:1 대화');

      // 토론: 역할 이름, 표결, 제안 이름, 의장, 끝난 표시
      await nav();
      await openProject(page, 'beta-api');
      await page.locator('#dashList [data-ptab="debate"]').click(); await openRoomRow(page, 'Log retention');
      await expect(page.locator('#chat')).toContainText('Fine, ninety days.');
      await clean('토론');

      // 새 채널: 토론을 고르면 역할 고르기가 나온다
      await nav();
      await page.locator('#newBtn').click();
      await expect(page.locator('#newView')).toBeVisible();
      await page.locator('#modeSeg [data-mode="debate"]').click();
      await clean('새 채널(토론)');
      await page.locator('#modeSeg [data-mode="solo"]').click();
      await clean('새 채널(1:1)');

      // 설정 창
      await nav();
      await page.locator('#setBtn').click();
      for (const t of ['models', 'fns', 'app', 'look', 'chat', 'brief', 'git', 'arch']) {
        if (await page.locator('#setBack').isVisible()) await page.locator('#setBack').click(); // 폰은 탭 목록으로 돌아가서 고른다
        await page.locator(`#setTab-${t}`).click();
        if (t === 'models') for (const id of ['claude', 'codex', 'agy', 'opencode']) await page.locator(`#setPane-models [data-fold="${id}"][aria-expanded="false"]`).click();
        await expect(page.locator(`#setPane-${t}`)).toBeVisible();
        if (t === 'models') await expect(page.locator('#setPane-models [data-recheck]')).toBeEnabled({ timeout: 10_000 });
        await clean(`설정(${t})`);
        expect(await page.locator('#setBody').evaluate(e => e.scrollWidth - e.clientWidth), `설정(${t}) 가로 넘침(px)`).toBe(0);
      }

      expect(errors).toEqual([]);
    });
  }
}

test('한국어로 되돌리면 기준 값이 원래 글자로 보인다', async ({ page }) => {
  await gotoApp(page, app);
  await setLang(page, 'en');
  await openProject(page, 'beta-api');
  await page.locator('#dashList [data-ptab="debate"]').click(); await openRoomRow(page, 'Log retention');
  await expect(page.locator('#chat')).not.toContainText(ko('duty.architect.name'));
  await setLang(page, 'ko');
  await expect(page.locator('#chat')).toContainText(ko('duty.architect.name'));
  await expect(page.locator('#chat')).toContainText(ko('prop.revision', { n: '2' }));
});

test('이미지 첨부 태그가 고른 언어로 들어가고 4개 언어 태그 모두 썸네일로 바뀐다', async ({ page }) => {
  const errors = watchErrors(page);
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, 'Log cleanup');

  const expected = [['ko', '이미지'], ['en', 'Image'], ['ja', '画像'], ['zh-CN', '图片']];
  let uploadedPath = '';
  for (const [locale, tag] of expected) {
    await setLang(page, locale);
    await page.evaluate(() => { $('#input').value = ''; });
    await page.evaluate(async () => {
      const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      await addImages($('#input'), [new File([png], 'shot.png', { type: 'image/png' })]);
    });
    await expect(page.locator('#input')).toHaveValue(/^\u2064[\u2060\u200c]+\u00a0+\u2064 $/); await expect(page.locator('#chat .picb i')).toHaveText(`${tag} 1`); expect(await page.locator('#chat .picb i').evaluate(e => e.scrollWidth <= e.clientWidth), `${locale} 뱃지에 글이 다 들어간다`).toBe(true); // 보이는 글은 짧고, 보낼 글에는 경로가 있다
    const val = await page.evaluate(() => $('#input').value);
    expect(val, `${locale} 입력칸 태그`).toMatch(new RegExp(`^\\[${tag}: [^\\]\\s]+/uploads/\\d{8}-\\d{6}-[0-9a-f]{8}\\.png\\] $`));
    if (locale !== 'ko') expect(val, `${locale} 입력칸에 한글 없음`).not.toMatch(/[가-힣]/);
    if (!uploadedPath) uploadedPath = val.match(/: ([^\]]+)\]/)[1];
  }

  // 기존 한국어([이미지: ...]) 포함 4개 언어 태그 모두 어느 언어에서든 썸네일 링크로 변환된다
  await setLang(page, 'en');
  const rendered = await page.evaluate(p =>
    ['이미지', 'Image', '画像', '图片'].map(t => withImgs(`[${t}: ${p}]`)), uploadedPath);
  for (const html of rendered) {
    expect(html).toContain('<a class="upimg" href="/api/upload/');
    expect(html).toContain('alt="Attached image"');
    expect(html).not.toMatch(/[가-힣]/);
  }
  expect(errors).toEqual([]);
});
