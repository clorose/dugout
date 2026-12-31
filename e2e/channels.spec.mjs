// 왼쪽 메뉴와 목록: 안 본 답 배지와 읽음 판정, 태그·보관, 채널 삭제와 휴지통, 프로젝트 삭제와 되살리기.
import { test, expect } from '@playwright/test';
import { existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, openProject, refreshNow, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app;
const row = (page, id) => page.locator(`#dashList .dr[data-id="${id}"]`);
const talk = (text, at) => [{ kind: 'user', ts: ago(at + 60_000), text: '진행 상황 알려줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(at), text }];

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api', 'gamma-cli', 'delta-docs'], seed(app) {
    // 안 본 답: 마지막으로 본 때(seen)보다 답이 나중이다
    app.seedRoom('room-unseen', { title: '로그 정리 작업', cwd: app.proj('alpha-web'), history: talk('로그 정리를 마쳤습니다.', 120_000), seen: ago(600_000) });
    app.seedRoom('room-seen', { title: '이미 본 대화', cwd: app.proj('alpha-web'), history: talk('이미 읽은 답입니다.', 300_000), seen: Date.now() });
    app.seedRoom('room-tag', { title: '태그 붙일 대화', cwd: app.proj('beta-api'), history: talk('태그 시험용 답입니다.', 400_000), seen: Date.now() });
    app.seedRoom('room-del', { title: '지울 대화', cwd: app.proj('beta-api'), history: talk('지워도 되는 답입니다.', 500_000), seen: Date.now() });
    app.seedRoom('room-keep', { title: '남길 대화', cwd: app.proj('beta-api'), history: talk('남겨 둘 답입니다.', 550_000), seen: Date.now() });
    app.seedRoom('room-gamma', { title: '감마 대화', cwd: app.proj('gamma-cli'), history: talk('감마 쪽은 끝났습니다. 다음은 무엇을 할까요?', 200_000), seen: Date.now() });
    app.seedTrash('room-old-1', { title: '예전에 지운 대화 하나', cwd: app.proj('alpha-web') });
    app.seedTrash('room-old-2', { title: '예전에 지운 대화 둘', cwd: app.proj('alpha-web') });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('안 본 답: 프로젝트에 빨간 배지가 붙고, 창이 앞에 있을 때 열어 봐야 사라진다', async ({ page }) => {
  // [ST][Inv] ARCHITECTURE "읽음 판정": 본 것으로 적는 건 탭이 보이고 창이 앞에 있을 때뿐이다. 서버가 답을 읽어 주는 것만으로 본 것이 되지 않는다
  const seenFile = () => Number(app.rootJson('room-unseen/seen', 0));
  const before = seenFile();
  await gotoApp(page, app);
  const badge = page.locator('#projects [data-p="alpha-web"] .nb');
  await expect(badge).toHaveText('1');
  await expect(page.locator('#projects [data-p="beta-api"] .nb')).toHaveCount(0); // 빨간 배지는 안 본 답이 있는 프로젝트에만
  await openProject(page, 'alpha-web');
  await expect(row(page, 'room-unseen')).toHaveClass(/unseen/);
  await expect(row(page, 'room-seen')).not.toHaveClass(/unseen/);
  // 배지가 센 줄만 빨갛다. 본 대화까지 빨가면 배지 1이 어느 것인지 알 수 없다
  await expect.poll(() => row(page, 'room-unseen').locator('.pill-st').evaluate(e => getComputedStyle(e).color === getComputedStyle(document.querySelector('.nb')).backgroundColor)).toBe(true); // 그 순간 다시 그려지면 떼어진 줄을 읽는다
  await expect(row(page, 'room-seen').locator('.pill-st')).toHaveCount(0); // 읽고 둔 답은 시각만 보인다
  await expect(row(page, 'room-seen').locator('.fc .dot')).toHaveCount(0);
  await expect(page.locator('#filters [data-f="active"] .nb')).toHaveText('1');

  // 1) 창이 뒤에 있는 채로 대화가 열려 있을 때: 답은 화면에 왔지만 본 것으로 적지 않는다
  await page.evaluate(() => { document.hasFocus = () => false; });
  await row(page, 'room-unseen').click();
  await expect(page.locator('#log')).toContainText('로그 정리를 마쳤습니다.');
  await refreshNow(page);
  expect(seenFile()).toBe(before);
  await expect(badge).toHaveText('1');

  // 2) 창이 앞으로 오면 본 것으로 적고 배지가 사라진다
  await page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
  await expect(badge).toHaveCount(0);
  expect(seenFile()).toBeGreaterThan(before);
  await expect(row(page, 'room-unseen')).not.toHaveClass(/unseen/);
});

test('테두리 색: 한 프로젝트에 같은 AI가 여럿이면 모두 서로 다르게 두르고, 하나뿐이면 없고, 프로젝트가 섞인 진행 중에는 없다. 새로 고쳐도 그대로다', async ({ page }) => {
  await gotoApp(page, app);
  const colors = async (project, ids) => { await openProject(page, project); return Promise.all(ids.map(id => row(page, id).locator('.av').evaluate(e => e.className.match(/v[1-3]/)?.[0] ?? ''))); };
  const beta = await colors('beta-api', ['room-tag', 'room-del', 'room-keep']);
  expect([...beta].sort()).toEqual(['v1', 'v2', 'v3']);
  expect(await colors('gamma-cli', ['room-gamma'])).toEqual(['']);
  await page.locator('[data-f="active"]').first().click(); await expect(row(page, 'room-keep')).toBeVisible(); await expect(page.locator('#dash .dr .av:is(.v1, .v2, .v3)')).toHaveCount(0);
  await page.locator('[data-f="hq"]').first().click(); await expect(page.locator('#dashList .hqh').first()).toBeVisible(); await expect(page.locator('#dashList .av:is(.v1, .v2, .v3)')).toHaveCount(0); // 브리핑도 섞인 화면이다
  await gotoApp(page, app);
  expect(await colors('beta-api', ['room-tag', 'room-del', 'room-keep'])).toEqual(beta);
});

test('진행 중: 활동 중(새 답 먼저, 그다음 일하는 중)과 대기 중으로 나뉘고, 읽은 답은 30분 뒤에 옮겨 가고, 한참 멈춘 대화는 접혀 있고, 안 읽음으로 되돌릴 수 있다', async ({ page }) => {
  app.seedRoom('room-new', { title: '방금 온 답', cwd: app.proj('delta-docs'), history: talk('방금 끝냈습니다.', 60_000), seen: ago(600_000) });
  app.seedRoom('room-old', { title: '어제 읽은 대화', cwd: app.proj('delta-docs'), history: talk('어제 끝냈습니다.', 26 * 3600_000), seen: ago(25 * 3600_000) });
  app.seedRoom('room-read', { title: '아까 읽은 답', cwd: app.proj('delta-docs'), history: talk('아까 끝냈습니다.', 30_000), seen: ago(10_000) });
  app.seedRoom('room-rest', { title: '읽고 둔 답', cwd: app.proj('delta-docs'), history: talk('끝냈습니다.', 40 * 60_000), seen: ago(31 * 60_000) });
  app.seedRoom('room-oldnew', { title: '어제 온 안 읽은 답', cwd: app.proj('delta-docs'), history: talk('어제 끝냈습니다.', 27 * 3600_000), seen: ago(28 * 3600_000) });
  await gotoApp(page, app);
  const nav = page.locator('#filters [data-f="active"]'), view = k => page.locator(`#actSeg [data-act-view="${k}"]`);
  await nav.click();
  const order = () => page.locator('#dashList > .dr').evaluateAll(l => l.map(e => e.dataset.id)), stale = page.locator('#dashList [data-stale]');
  await expect(row(page, 'room-new')).toContainText('delta-docs');
  await expect(row(page, 'room-oldnew')).toBeVisible(); // 오래됐어도 안 읽었으면 접지 않는다
  await expect(stale).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, 'room-old')).toHaveCount(0);
  // 칸 순서와 들어가는 것: 방금 읽은 것(30분 안)은 활동 중에, 30분이 지난 것은 대기 중에
  const groupOf = id => page.locator('#dashList').evaluate((l, id) => { let g = null; for (const e of l.children) { if (e.dataset.actGroup) g = e.dataset.actGroup; if (e.dataset.id === id) return g; } }, id);
  const groups = await page.locator('#dashList [data-act-group]').evaluateAll(l => l.map(e => e.dataset.actGroup));
  expect(groups).toEqual(['live', 'waiting']);
  expect([await groupOf('room-new'), await groupOf('room-oldnew'), await groupOf('room-read'), await groupOf('room-rest')]).toEqual(['live', 'live', 'live', 'waiting']);
  const nums = await page.locator('#actSeg [data-act-view] i').evaluateAll(l => l.map(e => Number(e.textContent))); expect(nums[0]).toBe(nums[1] + nums[2]); // 한참 멈춘 대화까지 더해 전체와 맞는다
  const before = await order();

  // 읽으면 빨간 표시만 사라지고 자리는 그대로다. 다른 대화를 열어도 30분 동안은 옮겨 가지 않는다
  await expect(nav.locator('.nb')).toHaveText('2');
  await row(page, 'room-new').click();
  await expect(row(page, 'room-new')).not.toHaveClass(/unseen/);
  expect(await order()).toEqual(before);
  await row(page, 'room-seen').click(); await refreshNow(page);
  expect(await order()).toEqual(before);

  // 안 읽음으로 표시하면 다시 빨개지고, 새로 고쳐도 남는다
  await row(page, 'room-new').click({ button: 'right' });
  await page.locator('.ctx [data-act="unread"]').click();
  await expect(row(page, 'room-new')).toHaveClass(/unseen/);
  await gotoApp(page, app); await nav.click();
  await expect(row(page, 'room-new')).toHaveClass(/unseen/);

  // 활동 중만 보기: 안 읽은 것 둘과 방금 읽은 것
  await view('live').click();
  const inNew = async () => (await order()).filter(id => ['room-new', 'room-oldnew', 'room-read', 'room-rest'].includes(id)).sort();
  expect(await inNew()).toEqual(['room-new', 'room-oldnew', 'room-read']);
  await view('waiting').click();
  expect(await inNew()).toEqual(['room-rest']);

  // 읽고 30분이 지나면 열어 두었어도 제 칸으로 간다 (방금 온 답은 대기 중, 오래된 답은 접힌 칸). 대화 화면은 그대로다
  const age = id => { const t = ago(31 * 60_000) / 1000; utimesSync(join(app.root, id, 'seen'), t, t); };
  await view('all').click();
  await row(page, 'room-new').click();
  await expect(nav.locator('.nb')).toHaveText('1');
  age('room-new'); await refreshNow(page);
  expect(await groupOf('room-new')).toBe('waiting');
  await row(page, 'room-oldnew').click();
  await expect(nav.locator('.nb')).toHaveCount(0);
  age('room-oldnew'); await refreshNow(page);
  await expect(row(page, 'room-oldnew')).toHaveCount(0); await expect(page.locator('#log')).toContainText('어제 끝냈습니다.');

  // 펼친 것은 새로 고쳐도 펼쳐져 있다
  await stale.click();
  await expect(row(page, 'room-old')).toBeVisible();
  await gotoApp(page, app); await nav.click();
  await expect(stale).toHaveAttribute('aria-expanded', 'true');
  // 브리핑에서도 로고가 제목을 덮지 않는다 (대기 중인 것은 설정에서 켜야 나온다)
  await page.evaluate(() => saveTime('rest', 1));
  await page.locator('#filters [data-f="hq"]').click(); await page.locator('#dashList [data-hqstale="delta-docs"]').click();
  const old = row(page, 'room-old'), box = q => old.locator(q).first().evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.right, (r.top + r.bottom) / 2]; });
  await expect(old).toBeVisible(); const [logo, title] = [await box('.fc .av'), await box('.tt')]; expect(logo[1]).toBeLessThanOrEqual(title[0]); expect(Math.abs(logo[2] - title[2])).toBeLessThan(3);
  // 한참 멈춘 대화는 열어 보기만 하면 그 안에 그대로 있고, 말을 걸면 활동 중으로 올라간다
  const inStale = page.locator('#dashList .dsec.stale .dr[data-id="room-old"]');
  await old.click(); await expect(inStale).toHaveClass(/sel/); await refreshNow(page); await expect(inStale).toBeVisible();
  app.appendHistory('room-old', { kind: 'user', text: '이어서 해 줘', ts: Date.now() }); app.appendHistory('room-old', { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, text: '다시 했습니다.', ts: Date.now() + 1 }); await refreshNow(page);
  await expect(inStale).toHaveCount(0); await expect(page.locator('#dashList .dr[data-id="room-old"]')).toBeVisible();
});

test('목록을 나누는 시간을 설정에서 바꾸면 바로 적용되고 새로 고쳐도 남는다', async ({ page }) => {
  app.seedRoom('room-4h', { title: '네 시간 둔 답', cwd: app.proj('delta-docs'), history: talk('끝냈습니다.', 4 * 3600_000), seen: ago(3.5 * 3600_000) });
  await gotoApp(page, app); await page.locator('#filters [data-f="active"]').click(); await expect(row(page, 'room-4h')).toBeVisible();
  const pick = async (k, v) => { await page.locator('#setBtn').click(); await page.locator('#setTab-brief').click(); await page.locator(`[data-time="${k}"]`).selectOption(v); };
  await pick('stale', '3'); await page.keyboard.press('Escape'); await expect(row(page, 'room-4h')).toHaveCount(0);
  await page.reload(); await page.locator('#filters [data-f="active"]').click(); await expect(page.locator('#dashList [data-stale]')).toBeVisible(); await expect(row(page, 'room-4h')).toHaveCount(0);
  await pick('stale', '6'); await expect(page.locator('#timeErr')).toBeEmpty(); await page.keyboard.press('Escape'); await expect(row(page, 'room-4h')).toBeVisible();
});

test('우클릭 태그: 색 태그를 붙이면 왼쪽 태그 목록에 모이고, 이름을 바꿀 수 있고, 다시 누르면 떨어진다', async ({ page }) => {
  // [ST] README "태그": 붙이기 → 태그 목록 → 이름 바꾸기 → 떼기. [L2·BV] 이름은 20자까지
  await gotoApp(page, app);
  await openProject(page, 'beta-api');
  const nav = page.locator('#tagnav [data-f="tag-red"]');
  await expect(nav.locator('.tx')).toHaveText(ko('tag.red'));
  await expect(nav.locator('.c')).toHaveText('0');
  await row(page, 'room-tag').click({ button: 'right' });
  await page.locator('.ctx [data-tag="red"]').click();
  await expect(nav.locator('.c')).toHaveText('1');
  expect(app.rootJson('tags.json').tags).toEqual({ 'room-tag': 'red' });
  await nav.click();
  await expect(page.locator('#listTitle')).toHaveText(ko('nav.tagSuffix', { name: ko('tag.red') }));
  await expect(page.locator('#dashList .dr')).toHaveCount(1);
  await expect(row(page, 'room-tag')).toBeVisible();

  // 이름 바꾸기 (우클릭 → 입력칸). 20자를 넘는 이름은 잘라서 저장한다
  await nav.click({ button: 'right' });
  await page.locator('.ctx button', { hasText: ko('act.rename') }).click();
  const rn = page.locator('#tagnav input.rn');
  await expect(rn).toBeFocused();
  await rn.evaluate(el => el.removeAttribute('maxlength')); // 화면 제한을 풀고 넣어도 서버가 자른다
  await rn.fill('급한일'.repeat(9));
  await rn.press('Enter');
  await expect(page.locator('#tagnav [data-f="tag-red"]')).toContainText('급한일');
  expect(app.rootJson('tags.json').names.red).toBe('급한일'.repeat(9).slice(0, 20));
  await refreshNow(page);
  await expect(page.locator('#listTitle')).toHaveText(ko('nav.tagSuffix', { name: '급한일'.repeat(9).slice(0, 20) }));

  // 같은 색을 다시 누르면 떨어진다
  await row(page, 'room-tag').click({ button: 'right' });
  await expect(page.locator('.ctx [data-tag="red"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.ctx [data-tag="red"]').click();
  await expect(page.locator('#tagnav [data-f="tag-red"] .c')).toHaveText('0');
  expect(app.rootJson('tags.json').tags).toEqual({});
});

test('보관: 회색 태그를 붙인 대화는 진행 중과 브리핑에서 빠지고 보관됨에 모인다', async ({ page }) => {
  // [ST] README "보관": 진행 중 → 보관됨 → (보관 해제) → 진행 중
  await gotoApp(page, app);
  await expect(page.locator('#dashList')).toContainText('감마 대화');
  await openProject(page, 'gamma-cli');
  await row(page, 'room-gamma').click({ button: 'right' });
  await page.locator('.ctx [data-tag="gray"]').click();
  await page.locator('#filters [data-f="kept"]').click();
  await expect(page.locator('#listTitle')).toHaveText(ko('nav.kept'));
  await expect(row(page, 'room-gamma')).toBeVisible();
  await page.locator('#filters [data-f="active"]').click();
  await expect(page.locator('#listTitle')).toHaveText(ko('nav.active'));
  await expect(row(page, 'room-gamma')).toHaveCount(0);
  await page.locator('#filters [data-f="hq"]').click();
  await expect(page.locator('#dashList')).not.toContainText('감마 대화');

  // 보관을 풀면 다시 진행 중으로 돌아온다
  await page.locator('#filters [data-f="kept"]').click();
  await row(page, 'room-gamma').click({ button: 'right' });
  await page.locator('.ctx [data-tag="gray"]').click();
  await page.locator('#filters [data-f="active"]').click();
  await expect(row(page, 'room-gamma')).toBeVisible();
});

test('채널 삭제: 확인을 취소하면 그대로, 확인하면 휴지통으로 가고 복구 전까지 목록에 없다', async ({ page }) => {
  // [L3·Neg][ST] README "채널 삭제 → 휴지통(30일)". 화면의 메뉴 글자는 "삭제"다 (README는 [채널 삭제]라고 적는다, 불일치 2)
  const pop = page.locator('dialog.askbox');
  await gotoApp(page, app);
  await openProject(page, 'beta-api');

  await row(page, 'room-del').click({ button: 'right' });
  await page.locator('.ctx [data-act="delete"]').click();
  await expect(pop).toContainText('지울 대화');
  await expect(pop).toContainText(ko('ctx.confirmDelete', { title: '지울 대화' }).split('\n')[1]);
  await pop.locator('[data-no]').click();
  await expect(pop).toHaveCount(0);
  await refreshNow(page);
  await expect(row(page, 'room-del')).toBeVisible();
  expect(existsSync(app.roomDir('room-del'))).toBe(true);

  await row(page, 'room-del').click({ button: 'right' });
  await page.locator('.ctx [data-act="delete"]').click();
  await pop.locator('[value=ok]').click();
  await expect(row(page, 'room-del')).toHaveCount(0);
  await expect(row(page, 'room-keep')).toBeVisible(); // 다른 대화는 그대로
  expect(existsSync(app.roomDir('room-del'))).toBe(false);
  expect(existsSync(`${app.root}/.trash/room-del/history.jsonl`)).toBe(true); // 기록째 휴지통으로
  await page.locator('#filters [data-f="trash"]').click();
  await expect(page.locator('#dashList .dr[data-trash="room-del"]')).toContainText('지울 대화');
});

test('휴지통: 영구 삭제와 비우기는 한 번 더 눌러야 하고, 확인을 기다리는 줄은 갱신에도 그대로다', async ({ page }) => {
  // [ST] 영구 삭제 → 정말 삭제(확인 대기) → 지워짐. AGENTS.md: 갱신해도 누르는 중인 버튼이 바뀌지 않는다 (확인 대기 상태)
  await gotoApp(page, app);
  await page.locator('#filters [data-f="trash"]').click();
  const one = page.locator('#dashList .dr[data-trash="room-old-1"]'), del = one.locator('[data-tr-del]');
  await expect(del).toContainText(ko('trash.deleteForever'));
  await del.click();
  await expect(del).toHaveText(ko('common.confirm'));
  await refreshNow(page);
  await expect(del).toHaveText(ko('common.confirm')); // 갱신이 지나가도 확인 대기 그대로
  expect(existsSync(`${app.root}/.trash/room-old-1`)).toBe(true); // 아직 지우지 않았다
  await del.click();
  await expect(one).toHaveCount(0);
  expect(existsSync(`${app.root}/.trash/room-old-1`)).toBe(false);
  expect(existsSync(`${app.root}/.trash/room-old-2`)).toBe(true);

  const empty = page.locator('[data-tr-empty]');
  await empty.click();
  await expect(empty).toHaveText(ko('trash.confirmEmpty'));
  expect(existsSync(`${app.root}/.trash/room-old-2`)).toBe(true);
  await empty.click();
  await expect(page.locator('#dashList')).toContainText(ko('trash.emptyTitle'));
  expect(existsSync(`${app.root}/.trash/room-old-2`)).toBe(false);
  expect(existsSync(app.roomDir('room-keep'))).toBe(true); // 휴지통 밖의 대화는 건드리지 않는다
});

test('폴더 열기: 이름 옆 아이콘과 우클릭 메뉴에서 그 프로젝트의 폴더를 연다. 브리핑과 찾기에서는 아이콘이 없다', async ({ page }) => {
  // 진짜 Finder가 뜨지 않게 요청을 가로챈다
  const asked = []; await page.route('**/api/projects/open', r => { asked.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await gotoApp(page, app); const btn = page.locator('#projOpen');
  await expect(btn).toBeHidden();
  await page.locator('#projects [data-p="gamma-cli"]').click({ button: 'right' });
  await expect(page.locator('.ctx button svg')).toHaveCount(3); await page.locator('.ctx button', { hasText: ko('act.openFolder') }).click();
  await expect.poll(() => asked).toEqual([{ name: 'gamma-cli' }]);
  await openProject(page, 'gamma-cli'); await expect(btn).toHaveAccessibleName(ko('act.openFolder')); await btn.click();
  await expect.poll(() => asked.length).toBe(2); expect(asked[1]).toEqual({ name: 'gamma-cli' });
  await page.locator('#dashQ').fill('감마'); await expect(page.locator('#listTitle')).not.toHaveText('gamma-cli'); await expect(btn).toBeHidden();
});

test('프로젝트 삭제: lycao에서만 빠지고 폴더와 대화는 남는다. +로 같은 폴더를 다시 추가하면 돌아온다', async ({ page }) => {
  // [ST] README "프로젝트 삭제": 보임 → 삭제(메뉴·브리핑에서 빠짐) → 되살리기. [L3·Neg] 확인을 취소하면 그대로
  const pop = page.locator('dialog.askbox');
  await gotoApp(page, app);
  const nav = page.locator('#projects [data-p="gamma-cli"]');
  await nav.click({ button: 'right' });
  await page.locator('.ctx button', { hasText: ko('act.removeProj') }).click();
  await page.keyboard.press('Escape'); // Esc도 취소다
  await expect(pop).toHaveCount(0);
  await refreshNow(page);
  await expect(nav).toHaveCount(1); // 취소했다

  await nav.click({ button: 'right' });
  await page.locator('.ctx button', { hasText: ko('act.removeProj') }).click();
  await pop.locator('[value=ok]').click();
  await expect(nav).toHaveCount(0);
  await expect(page.locator('#dashList')).not.toContainText('gamma-cli');
  expect(app.rootJson('project-order.json').removed).toEqual(['gamma-cli']);
  expect(existsSync(app.proj('gamma-cli'))).toBe(true); // 폴더는 그대로
  expect(app.history('room-gamma').length).toBe(2); // 대화 파일도 그대로

  // 되살리기: + 로 같은 폴더를 다시 추가한다
  await page.locator('#projAddBtn').click();
  await page.locator('#cwdQ').fill('gamma-cli');
  await expect(page.locator('#fList [data-sel]', { hasText: 'gamma-cli' }).first()).toBeVisible();
  await page.locator('#cwdQ').press('Enter');
  await expect(page.locator('#projects [data-p="gamma-cli"]')).toHaveCount(1);
  await expect(page.locator('#listTitle')).toHaveText('gamma-cli');
  await expect(row(page, 'room-gamma')).toBeVisible();
  expect(app.rootJson('project-order.json').removed).toEqual([]);
});

test('제목 바꾸기: 폴더 / 제목 옆의 ✎로 고치고, 5초 갱신에도 쓰던 글이 남고, Esc는 취소, 비우면 원래 제목', async ({ page }) => {
  app.seedRoom('room-name', { title: '처음 한 말', cwd: app.proj('delta-docs'), history: talk('네.', 60_000), seen: Date.now() });
  await gotoApp(page, app); await openProject(page, 'delta-docs');
  await row(page, 'room-name').click();
  const head = page.locator('#title'), name = head.locator('.ht'), pen = head.locator('[data-rename]'), box = head.locator('input');
  await expect(head.locator('.pjn')).toHaveText('delta-docs'); await expect(name).toHaveText('처음 한 말');
  await pen.click(); await expect(box).toHaveValue('처음 한 말');
  await box.fill('쓰는 중'); await refreshNow(page); await page.evaluate(() => applyView(lastView));
  await expect(box).toHaveValue('쓰는 중');
  await box.press('Escape');
  await expect(name).toHaveText('처음 한 말'); await expect(page.locator('#chat')).toBeVisible();
  await pen.click(); await box.fill('지휘 <b>방</b>'); await box.press('Enter');
  await expect(name).toHaveText('지휘 <b>방</b>'); await expect(row(page, 'room-name')).toContainText('지휘 <b>방</b>');
  await gotoApp(page, app); await openProject(page, 'delta-docs'); await row(page, 'room-name').click();
  await expect(name).toHaveText('지휘 <b>방</b>');
  await pen.click(); await box.fill(''); await expect(box).toHaveAttribute('placeholder', '처음 한 말'); await box.press('Enter');
  await expect(name).toHaveText('처음 한 말'); await expect(row(page, 'room-name')).toContainText('처음 한 말');
  expect(app.rootJson('titles.json')).toEqual({});
});
