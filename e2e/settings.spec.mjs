// 설정 창과 첫 실행 안내: 모델 등록·빼기, 기능별 모델, 로그인 풀림 알림, 등록한 모델이 지시 바·새 채널·감독 설정에 나오는지.
import { test, expect } from '@playwright/test';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors, overflowX, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

const saved = app => app.rootJson('models.json');
const seedRoom = app => app.seedRoom('room-a', { title: '결제 고치기', cwd: app.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'user', ts: ago(400_000), text: '고쳐줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(300_000), text: '고쳤습니다. 커밋할까요?' }] });
const unfold = (page, ...ids) => ids.reduce((p, id) => p.then(() => page.locator(`#setPane-models [data-fold="${id}"]`).click()), Promise.resolve()); // 접힌 AI를 펼친다
const openSettings = async (page, tab = 'models') => { await page.locator('#setBtn').click(); await page.locator(`#setTab-${tab}`).click(); };

for (const width of [1440, 390]) test(`첫 실행 ${width}px: 연결 안내 → 모델 고르기 → 시작. 새로고침해도 다시 뜨지 않는다`, async ({ page }) => {
  const app = await launch({ first: true, seed: a => a.fakeState('login.json', { claude: false, codex: false, agy: false, opencode: false }) });
  try {
    await page.setViewportSize({ width, height: 900 });
    const errors = watchErrors(page), view = page.locator('#firstView');
    await gotoApp(page, app);
    await expect(view.locator('h1')).toHaveText(ko('first.connect'));
    await expect(view.locator('[data-ai="codex"] code')).toHaveText('codex login');
    await expect(view.getByRole('button', { name: ko('first.start') })).toBeDisabled();

    // 터미널에서 로그인하고 돌아오면(창이 다시 앞으로 오면) 스스로 다시 확인하고 모델 목록을 편다
    app.fakeState('login.json', { codex: false, agy: false, opencode: false });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(view.locator('h1')).toHaveText(ko('first.choose'));
    await view.locator('[data-ai="claude"] label', { hasText: 'Opus' }).click();
    await expect(view.locator('.first-foot')).toContainText(ko('first.picked', { n: '1' }));
    expect(await overflowX(page)).toBe(0);
    expect(saved(app)).toMatchObject({ models: [{ id: 'claude:opus' }], base: 'claude:opus', fns: {} });

    await view.getByRole('button', { name: ko('first.start') }).click();
    await expect(page.locator('#hqView')).toBeVisible();
    await gotoApp(page, app);
    await expect(page.locator(width < 721 ? '#mgrRow' : '#hqView')).toBeVisible();
    await expect(view).toBeHidden();
    expect(errors).toEqual([]);
    expect(app.aiCalls()).toEqual([]); // 상태만 보고 AI는 부르지 않는다
  } finally { await app.stop(); }
});

test('첫 실행: 건너뛰면 빈 목록으로 남고, 방을 만든 뒤에도 고르지 않은 모델이 끼어들지 않는다', async ({ page }) => {
  const app = await launch({ first: true, projects: ['alpha-web'] });
  try {
    await gotoApp(page, app);
    await page.locator('#firstView').getByRole('button', { name: ko('first.skip') }).click();
    await expect(page.locator('#hqView')).toBeVisible();
    await expect.poll(() => saved(app)).toEqual({ models: [], base: null, fns: {} });
    seedRoom(app);
    await gotoApp(page, app);
    await expect(page.locator('#firstView')).toBeHidden();
    await openSettings(page, 'fns');
    await expect(page.locator('#setPane-fns')).toContainText(ko('common.pickModel'));
  } finally { await app.stop(); }
});

test('쓰던 사람은 첫 실행 안내 없이, 쓰던 모델이 이미 등록된 채로 시작한다', async ({ page }) => {
  const app = await launch({ first: true, projects: ['alpha-web'], seed: seedRoom });
  try {
    await gotoApp(page, app);
    await expect(page.locator('#hqView')).toBeVisible();
    await expect(page.locator('#firstView')).toBeHidden();
    await openSettings(page); await expect(page.locator('#setPane-models .ai-b:visible')).toHaveCount(0); await unfold(page, 'claude');
    await expect(page.locator('#setPane-models .mdls .nm')).toHaveText(['Sonnet', 'Haiku']);
    expect(saved(app)).toBeNull(); // 보기만 해서는 파일을 만들지 않는다
  } finally { await app.stop(); }
});

test('내 모델: 구독 한도를 얼마나 썼는지 원으로 보인다. 못 읽은 AI는 그렇다고 적고, 로그아웃한 AI에는 없다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed(a) { seedRoom(a); a.fakeState('login.json', { codex: false }); } });
  try {
    const errors = watchErrors(page), ai = id => page.locator(`#setPane-models [data-ai="${id}"]`); await gotoApp(page, app); await openSettings(page); await unfold(page, 'claude');
    await expect(ai('claude').locator('.use1')).toHaveText([new RegExp(`^${ko('use.5h')} 35%${koRe('use.reset').source}$`), `${ko('use.week')} 88%`]); await expect(ai('claude').locator('.ring.hot')).toHaveCount(1); // 88%는 빨강
    await expect(ai('claude').locator('.ring svg')).toHaveCount(2); await expect(ai('codex').locator('.ai-use')).toHaveCount(0);
    expect(errors).toEqual([]); expect(app.aiCalls()).toEqual([]);
  } finally { await app.stop(); }
});

test('모델 등록: 검색·직접 입력으로 더하고, 쓰는 모델은 한 번 더 눌러야 빠지고, 등록한 것만 다른 화면에 나온다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed(a) { seedRoom(a); a.fakeState('models.json', { opencode: Array.from({ length: 1200 }, (_, i) => `provider/model-${String(i + 1).padStart(4, '0')}`) }); } });
  try {
    const errors = watchErrors(page), pane = page.locator('#setPane-models'), fns = page.locator('#setPane-fns');
    await gotoApp(page, app);
    await openSettings(page); await unfold(page, 'codex', 'opencode');

    // 목록이 비어 있어도 이름을 직접 적어 더한다
    await pane.locator('[data-pick="codex"]').click();
    await expect(pane.locator('[data-sq="codex"]')).toBeFocused();
    await page.keyboard.type('gpt-6-luna');
    await pane.locator('[data-addm]').click();
    await expect(pane.locator('[data-ai="codex"] .mdls .nm')).toHaveText('gpt-6-luna');

    // 1,200개에서 찾기. 고른 뒤에도 찾던 글과 결과가 그대로다
    await pane.locator('[data-pick="opencode"]').click();
    await pane.locator('[data-sq="opencode"]').fill('0777');
    await expect(pane.locator('[data-ai="opencode"] [data-n]')).toHaveText(`1 / ${ko('set.count', { n: '1,200' })}`);
    await pane.locator('[data-m="opencode:provider/model-0777"]').check();
    await expect(pane.locator('[data-ai="opencode"] .mdls')).toContainText('model-0777');
    await expect(pane.locator('[data-sq="opencode"]')).toHaveValue('0777');

    // 기능별 모델
    await page.locator('#setTab-fns').click();
    await fns.locator('#f-briefing').click(); await page.locator('.mp [role="tab"][data-tab="codex"]').click(); await page.locator('.mp [data-m="gpt-6-luna"]').click();
    await expect.poll(() => saved(app).fns.briefing).toBe('codex:gpt-6-luna');
    await expect(fns.locator('#f-briefing')).toContainText('gpt-6-luna'); await expect(page.locator('.mp')).toBeVisible(); // 노력 수준을 이어서 고를 수 있게 열려 있다
    await page.keyboard.press('Escape'); await expect(page.locator('.mp')).toHaveCount(0); await expect(page.locator('#setDlg')).toBeVisible();
    await fns.locator('#f-split').click(); await page.locator('.mp [data-follow]').click();
    await expect.poll(() => saved(app).fns.split).toBeUndefined();
    await fns.locator('#f-split').click(); await expect(page.locator('.mp')).toHaveCount(0); // 다시 그린 버튼을 눌러도 닫힌다
    // 등록하지 않은 모델도 바로 고르고, 다른 것으로 바꾸면 목록에 쌓이지 않는다
    await fns.locator('#f-roles').click(); await page.locator('.mp-q').fill('model-0042'); await page.locator('.mp [data-cli="opencode"]').click();
    await expect.poll(() => saved(app).fns.roles).toBe('opencode:provider/model-0042');
    await page.locator('.mp-q').fill(''); await page.locator('.mp [data-follow]').click(); await expect.poll(() => saved(app).fns.roles).toBeUndefined(); expect(saved(app).models.map(m => m.id)).not.toContain('opencode:provider/model-0042');
    await page.keyboard.press('Escape');

    // 쓰는 모델은 첫 번째 누름에 무엇이 바뀌는지 보여 주고, 다른 곳을 누르면 취소된다
    await page.locator('#setTab-models').click();
    const drop = pane.locator('[data-drop="codex:gpt-6-luna"]');
    await drop.click();
    await expect(pane.locator('li.arm')).toContainText(ko('set.dropFn', { list: ko('set.fn.briefing') }));
    await pane.locator('.set-lead').click();
    await expect(pane.locator('li.arm')).toHaveCount(0);
    expect(saved(app).models.map(m => m.id)).toContain('codex:gpt-6-luna');

    // 등록한 모델만 지시 바에 나온다. 새 채널과 감독 모델은 기능별 모델처럼 모두에서 고른다
    await page.locator('#setClose').click();
    const names = ['Sonnet', 'Haiku', 'gpt-6-luna', 'model-0777'];
    await page.locator('#cmdHow').click();
    await expect(page.locator('#cmdHowMenu [data-how]:not([data-how=""])')).toHaveText(names);
    await page.locator('#cmdHowMenu [data-how="codex:gpt-6-luna"]').click();
    await expect(page.locator('#cmdHint')).toContainText(ko('hq.cmdHintTo', { to: 'OpenAI' }));
    await page.locator('#mgrShow').click(); await page.locator('#hqMgr').click();
    await expect(page.locator('#mgrBy')).toContainText(ko('set.follow', { name: 'Claude · Sonnet' })); await page.locator('#mgrBy').click();
    await page.locator('.mp [role="tab"][data-tab="codex"]').click(); await page.locator('.mp [data-m="gpt-6-luna"]').click(); await page.keyboard.press('Escape');
    await expect(page.locator('#mgrBy')).toContainText('gpt-6-luna'); expect(saved(app).fns.manager).toBeUndefined(); // 저장해야 바뀐다
    await page.locator('#mgrSave').click();
    await expect(page.locator('#mgrMdl')).toContainText('gpt-6-luna');
    expect(saved(app).fns.manager).toBe('codex:gpt-6-luna');
    await page.locator('#newBtn').click();
    await page.locator('[data-menu="seat0"]').click();
    await expect(page.locator('.mp .mp-m', { hasText: 'Opus' })).toBeVisible(); await page.keyboard.press('Escape');

    // 두 번 눌러 빼면 쓰던 기능이 기본 모델로 돌아가고, 지시 바에서도 빠진다
    await openSettings(page);
    await drop.click(); await drop.click();
    await expect.poll(() => saved(app).models.map(m => m.id)).toEqual(['claude:sonnet', 'claude:haiku', 'opencode:provider/model-0777']);
    expect(saved(app).fns).toEqual({});
    await expect(page.locator('#cmdHow')).toContainText(ko('hq.cmdAsIs'));
    expect(errors).toEqual([]);
    expect(app.aiCalls()).toEqual([]);
  } finally { await app.stop(); }
});

test('설정 창: Esc와 바깥 누르기로 닫히고, Tab이 창 밖으로 나가지 않고, 닫으면 있던 자리로 돌아온다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed: seedRoom });
  try {
    await gotoApp(page, app); const dlg = page.locator('#setDlg'), inside = () => page.evaluate(() => document.querySelector('#setDlg').contains(document.activeElement));
    await openSettings(page, 'fns');
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); expect(await inside()).toBe(true); }
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Shift+Tab'); expect(await inside()).toBe(true); }
    await page.keyboard.press('Escape'); await expect(dlg).toBeHidden(); await expect(page.locator('#setBtn')).toBeFocused();
    await openSettings(page, 'fns'); await page.mouse.click(5, 5); await expect(dlg).toBeHidden(); await expect(page.locator('#setScrim')).toBeHidden();
  } finally { await app.stop(); }
});

test('시간 표시: 24시간제로 바꾸면 열어 둔 대화의 시각이 바로 바뀌고, 이어지는 말의 시각은 본문과 겹치지 않는다', async ({ page }) => {
  const at = new Date(); at.setDate(at.getDate() - 1); at.setHours(23, 56, 0, 0); const ts = at.getTime();
  const app = await launch({ projects: ['alpha-web'], seed: a => a.seedRoom('room-late', { title: '밤 대화', cwd: a.proj('alpha-web'), seen: Date.now(), history: [{ kind: 'user', ts, text: '고쳐줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ts + 1000, text: '첫 답' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 2, ts: ts + 2000, text: '이어지는 답' }] }) });
  try {
    await gotoApp(page, app); await page.evaluate(() => open('room-late')); const time = page.locator('#log .m:not(.me) .time').first(), gut = page.locator('#log .m.cont:not(.me) .gut').last();
    const fits = () => gut.evaluate(g => { const r = document.createRange(); r.selectNodeContents(g); return r.getBoundingClientRect().right <= g.nextElementSibling.getBoundingClientRect().left && g.scrollWidth <= g.clientWidth; });
    await expect(time).toHaveText('오후 11:56'); await expect(gut).toHaveText('11:56'); expect(await fits()).toBe(true);
    await openSettings(page, 'look'); await expect(page.locator('#clockSeg [data-clock="12"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#clockSeg [data-clock="24"]').click(); await expect(page.locator('#clockSeg [data-clock="24"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(time).toHaveText('23:56'); await expect(gut).toHaveText('23:56'); expect(await fits()).toBe(true);
    await gotoApp(page, app); await page.evaluate(() => open('room-late')); await expect(time).toHaveText('23:56'); // 새로고침해도 남는다
  } finally { await app.stop(); }
});

for (const width of [1440, 390]) test(`글꼴과 글자 크기 ${width}px: 고르면 바로 바뀌고 새로고침해도 남는다. 없는 글꼴은 알리고, 되돌리면 기기 기본으로 돌아온다`, async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed: seedRoom });
  try {
    await page.setViewportSize({ width, height: 900 }); const errors = watchErrors(page); await gotoApp(page, app);
    const look = () => page.evaluate(() => { const s = getComputedStyle(document.body); return { font: s.fontFamily, size: parseFloat(s.fontSize), code: getComputedStyle(document.documentElement).getPropertyValue('--mono') }; }), base = await look();
    const show = () => page.evaluate(() => openSet('look')), size = s => page.locator(`#sizeSeg [data-size="${s}"]`);
    await show(); await expect(page.locator('#fontSel')).toHaveValue(''); await expect(page.locator('#codeSel')).toHaveValue(''); await expect(size('m')).toHaveAttribute('aria-pressed', 'true');

    await size('l').click(); expect((await look()).size).toBeGreaterThan(base.size); expect(await overflowX(page)).toBe(0);
    await page.locator('#codeSel').selectOption('*'); await page.locator('#codeOwn').fill('monospace'); await page.locator('#codeOwn').press('Tab');
    await page.locator('#fontSel').selectOption('*'); await page.locator('#fontOwn').fill('세상에 없는 "글꼴";'); await page.locator('#fontOwn').press('Tab');
    await expect(page.locator('#fontErr')).toHaveText(ko('set.fontMissing')); expect((await look()).font).toMatch(/^"세상에 없는 글꼴", system-ui/);

    const kept = await look(); await gotoApp(page, app); expect(await look()).toEqual(kept);
    await show(); await expect(page.locator('#fontOwn')).toHaveValue('세상에 없는 글꼴'); await expect(size('l')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#fontSel').selectOption(''); await page.locator('#codeSel').selectOption(''); await size('m').click();
    await expect(page.locator('#fontOwn')).toBeHidden(); await expect(page.locator('#fontErr')).toHaveText(''); expect(await look()).toEqual(base); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});

test('코드 에디터 글꼴과 터미널 글꼴: 고르지 않으면 코드 글꼴을 따르고, 고르면 그것만 바뀌고, 새로고침해도 남는다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed: seedRoom });
  try {
    const errors = watchErrors(page); await gotoApp(page, app);
    const fonts = () => page.evaluate(() => Object.fromEntries(['mono', 'mono-edit', 'mono-term'].map(k => { const s = document.createElement('span'); s.style.fontFamily = `var(--${k})`; document.body.append(s); const f = getComputedStyle(s).fontFamily.split(',')[0].replaceAll('"', ''); s.remove(); return [k, f]; })));
    const pick = async (k, name) => { await page.locator(`#${k}Sel`).selectOption('*'); await page.locator(`#${k}Own`).fill(name); await page.locator(`#${k}Own`).press('Tab'); };
    await page.evaluate(() => openSet('look')); expect(await fonts()).toEqual({ mono: 'ui-monospace', 'mono-edit': 'ui-monospace', 'mono-term': 'ui-monospace' });
    await pick('code', 'Code Font'); expect(await fonts()).toEqual({ mono: 'Code Font', 'mono-edit': 'Code Font', 'mono-term': 'Code Font' });
    await pick('term', 'Term Font'); expect(await fonts()).toEqual({ mono: 'Code Font', 'mono-edit': 'Code Font', 'mono-term': 'Term Font' });
    await pick('edit', 'Edit Font'); await gotoApp(page, app); expect(await fonts()).toEqual({ mono: 'Code Font', 'mono-edit': 'Edit Font', 'mono-term': 'Term Font' });
    await page.evaluate(() => openSet('look')); await page.locator('#termSel').selectOption(''); expect(await fonts()).toEqual({ mono: 'Code Font', 'mono-edit': 'Edit Font', 'mono-term': 'Code Font' }); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});

test('로그인이 풀린 AI: 메뉴에 알리고, 그 모델을 쓰는 기능에서 로그인 방법으로 이어진다', async ({ page }) => {
  const app = await launch({ seed: a => { seedRoom({ ...a, proj: () => a.work }); a.fakeState('login.json', { claude: false }); } });
  try {
    await gotoApp(page, app);
    await expect(page.locator('#setAlert')).toBeVisible();
    await openSettings(page, 'fns');
    await page.locator('#setPane-fns .fn.base .fn-warn button').click();
    await expect(page.locator('#setPane-models [data-ai="claude"] code')).toHaveText('claude auth login');
    app.fakeState('login.json', {});
    await page.locator('#setPane-models [data-recheck]').click();
    await expect(page.locator('#setPane-models [data-ai="claude"] .ai-st')).toHaveText(ko('set.on'));
    await expect(page.locator('#setAlert')).toBeHidden();
  } finally { await app.stop(); }
});

test('대화 저장: 지난 대화의 저장 설정이 설정 창의 그 칸을 열고, 켜면 저장된다', async ({ page }) => {
  const app = await launch();
  try {
    await gotoApp(page, app);
    await page.locator('#filters [data-f="archive"]').click();
    await page.locator('[data-archset]').click();
    await expect(page.locator('#setPane-arch')).toBeVisible();
    const on = page.locator('#archForm input[name="on"]');
    await expect(page.locator('#archForm [data-pg]:visible')).toHaveCount(0); await expect(page.locator('#archDb')).toBeHidden(); // SQLite만 고른다
    await expect(on).not.toBeChecked();
    await on.check();
    await page.locator('#archGo').click();
    await expect(page.locator('#archOk')).toHaveText(ko('set.saved'));
    expect(app.rootJson('archive.json')).toEqual({ on: true, db: null }); await page.screenshot({ path: test.info().outputPath('arch.png') }); await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: test.info().outputPath('arch-phone.png') });
    await page.locator('#setClose').click();
    await expect(page.locator('[data-archset]')).toHaveText(ko('arch.settings'));
  } finally { await app.stop(); }
});

for (const width of [1440, 390]) test(`설정 찾기 ${width}px: 탭을 넘어 맞는 줄만 나오고, 접힌 AI의 설정도 찾고, 지우면 보던 탭으로 돌아온다`, async ({ page }) => {
  const app = await launch();
  try {
    await page.setViewportSize({ width, height: 900 }); const errors = watchErrors(page), find = page.locator('#setFind'), rows = page.locator('#setBody :is(.set-row, .fn, .ai):visible'); await gotoApp(page, app);
    await page.evaluate(() => openSet()); await expect(page.locator('#setBody')).toBeVisible({ visible: width > 720 }); // 폰은 탭 목록부터
    await find.fill(ko('set.font')); await expect(page.locator('#fontSel')).toBeVisible(); await expect(page.locator('#termSel')).toBeVisible(); await expect(page.locator('#langSel')).toBeHidden();
    await find.fill(ko('set.pack')); await expect(page.locator('[data-aiset="compact:1"]')).toBeVisible(); await expect(page.locator('[data-ai="glm"]')).toBeHidden(); await expect(page.locator('#fontSel')).toBeHidden(); expect(await overflowX(page)).toBe(0);
    await find.fill('zzz'); await expect(rows).toHaveCount(0); await expect(page.locator('#setNone')).toBeVisible();
    await find.fill(''); await expect(page.locator('#setNone')).toBeHidden(); await expect(page.locator('#setTab-models')).toHaveAttribute('aria-selected', 'true');
    if (width < 721) { await page.locator('#setTab-look').click(); await expect(page.locator('#fontSel')).toBeVisible(); await expect(page.locator('#setTab-look')).toBeHidden(); await page.locator('#setBack').click(); await expect(page.locator('#setTab-look')).toBeVisible(); }
    expect(errors).toEqual([]);
  } finally { await app.stop(); }
});

test('AI 업데이트: 새 버전이 있는 AI만 알리고, 누르면 그 AI가 답을 마친 뒤 업데이트하고, 안 되면 까닭을 남긴다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed(a) { a.fakeState('versions.json', { claude: '2.1.0', codex: '0.9.0', agy: '1.6.7', opencode: '2.4.1' }); a.fakeState('latest.json', { claude: '2.1.10', codex: '0.10.0', agy: '1.6.7', opencode: '2.4.0' }); a.rules([{ tool: 'claude', hold: 'hold' }]); a.hold('hold'); } });
  try {
    const errors = watchErrors(page), go = id => page.locator(`[data-updai="${id}"]`), ran = tool => app.calls(tool).filter(x => x.op === 'update').length; await gotoApp(page, app);
    const id = await page.evaluate(async cwd => (await (await api('/api/rooms', { json: { mode: 'solo', title: '일', text: '해줘', seats: [{ cli: 'claude' }], cwd } })).json()).id, app.proj('alpha-web')); await expect.poll(() => app.calls('claude').filter(x => x.op === 'turn').length).toBe(1);
    await openSettings(page); await unfold(page, 'claude', 'codex', 'agy', 'opencode'); await expect(go('claude')).toBeEnabled(); await expect(go('codex')).toBeEnabled(); await expect(go('agy')).toHaveCount(0); await expect(go('opencode')).toHaveCount(0);
    await go('claude').click(); await expect(go('claude')).toBeDisabled(); await page.waitForTimeout(1500); expect(ran('claude')).toBe(0); // 답하는 중에는 하지 않는다
    app.release('hold'); await expect.poll(() => ran('claude'), { timeout: 15_000 }).toBe(1); await expect(go('claude')).toHaveCount(0, { timeout: 10_000 }); await expect(page.locator('[data-ai="claude"] .ver')).toContainText('2.1.10');
    app.fakeState('latest.json', { claude: '2.1.10', codex: 'bad' }); await go('codex').click(); await expect(page.locator('[data-ai="codex"] .err-text')).toContainText('가짜 업데이트 실패'); await expect(page.locator('[data-ai="codex"] .ver')).toContainText('0.9.0');
    await expect(page.locator('[data-aiset="updClaude:0"]')).toHaveAttribute('aria-pressed', 'true'); // 자동 업데이트는 기본이 꺼짐
    expect(id).toBeTruthy(); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});

for (const width of [1440, 390]) test(`커밋 형식 ${width}px: 파일은 심링크의 원본을 읽어 보여 주고, 직접 입력과 없음으로 바꿔도 다시 열면 그대로다`, async ({ page }) => {
  const app = await launch({ seed: a => { mkdirSync(join(a.home, 'dotfiles')); writeFileSync(join(a.home, 'dotfiles/commit.txt'), '# <이모지> <Type>: <제목>\n# 예) ✨ Feat: 로그인 추가\n'); symlinkSync(join(a.home, 'dotfiles/commit.txt'), join(a.home, 'commit.txt')); } });
  try {
    await page.setViewportSize({ width, height: 900 }); const errors = watchErrors(page), pick = m => page.locator(`#fmtSeg [data-fmt="${m}"]`), save = page.locator('#fmtForm [type=submit]'), conf = () => app.rootJson('commit-format.json');
    const toSet = async () => { if (width < 721) await page.locator('#listBack').click(); await openSettings(page, 'git'); };
    await gotoApp(page, app); await toSet(); await expect(pick('off')).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('#fmtForm')).toBeHidden();
    await pick('file').click(); await expect(page.locator('#fmtPath')).toBeFocused(); expect(conf()).toBeNull(); // 적기 전에는 바뀌지 않는다
    await page.locator('#fmtPath').fill('~/none.txt'); await save.click(); await expect(page.locator('#fmtErr')).not.toBeEmpty(); expect(conf()).toBeNull();
    await page.locator('#fmtPath').fill('~/commit.txt'); await save.click(); await expect(page.locator('#fmtBody')).toContainText('✨ Feat'); await expect(page.locator('#fmtReal')).toContainText('~/dotfiles/commit.txt'); expect(conf().mode).toBe('file');
    await page.locator('#fmtForm').scrollIntoViewIfNeeded(); await page.screenshot({ path: test.info().outputPath('file.png') }); expect(await overflowX(page)).toBe(0);
    await pick('text').click(); await page.locator('#fmtText').fill('<Type>: <제목>'); await save.click(); await expect.poll(() => conf().mode).toBe('text'); await page.screenshot({ path: test.info().outputPath('text.png') });
    await page.reload(); await toSet(); await expect(pick('text')).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('#fmtText')).toHaveValue('<Type>: <제목>');
    await pick('off').click(); await expect.poll(() => conf().mode).toBe('off'); await expect(page.locator('#fmtForm')).toBeHidden(); await pick('file').click(); await expect.poll(() => conf().mode).toBe('file');
    expect(errors.filter(e => !/400/.test(e))).toEqual([]);
  } finally { await app.stop(); }
});
