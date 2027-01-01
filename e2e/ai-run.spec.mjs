// AI를 실제로 부르는 흐름. 서버의 PATH에는 가짜 claude·codex만 있고(e2e/_server.mjs), 불린 기록을 파일로 확인한다.
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, openProject, openRoomRow, FAKE_TOOLS, ago } from './_server.mjs';
import { ko, koRe, koPart, promptPart } from '../test/_ko.mjs';

let app, mgr, mgrStarted;
const post = (page, path, data) => page.request.post(app.url + path, { data });
async function newRoom(page, body) { const r = await post(page, '/api/rooms', body); expect(r.status()).toBe(201); return (await r.json()).id; }

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api'] });
  // 감독 시험용 서버: 감독이 고를 입력 대기 대화가 하나 있고, 감독은 꺼져 있다(기본)
  mgr = await launch({ projects: ['gamma-cli'], seed(a) {
    a.seedRoom('room-wait', { title: '배포 스크립트 점검', cwd: a.proj('gamma-cli'), history: [
      { kind: 'user', ts: ago(120_000), text: '배포 스크립트를 점검해줘' },
      { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: '점검을 마쳤습니다. 스테이징에 배포할까요?' },
    ] });
  } });
  mgrStarted = Date.now();
});
test.afterAll(async () => { for (const a of [app, mgr]) { const { left } = await a.stop(); expect(left).toEqual([]); } });

test('안전: 서버가 이름으로 부르는 실행 파일은 모두 가짜이고, 1:1 채널에 보낸 글은 가짜 Claude에게만 간다', async ({ page }) => {
  // [Inv] 이 파일의 다른 테스트가 실제 AI CLI에 닿지 않는다는 전제. PATH = 가짜 폴더 + /usr/bin:/bin, HOME = 임시 폴더
  expect(app.env.PATH.split(':')).toEqual([`${app.base}/bin`, '/usr/bin', '/bin']);
  expect(app.env.HOME).toBe(app.home);
  expect(app.where).toEqual(FAKE_TOOLS.map(t => `${app.base}/bin/${t}`));
  for (const cli of ['claude', 'codex', 'opencode', 'agy']) expect(existsSync(`/usr/bin/${cli}`) || existsSync(`/bin/${cli}`)).toBe(false);

  // [L1·EP] README "1:1 채널": 글을 보내면 그 AI가 답한다
  app.rules([{ tool: 'claude', match: '재시도 횟수를 알려줘', reply: '재시도는 최대 3회입니다.' }]);
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '재시도 횟수 확인', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, '재시도 횟수 확인');
  expect(app.aiCalls()).toEqual([]); // 글을 보내기 전에는 AI를 부르지 않는다

  await page.locator('#input').fill('재시도 횟수를 알려줘');
  await page.locator('#send').click();
  await expect(page.locator('#log .m.me')).toContainText('재시도 횟수를 알려줘');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('재시도는 최대 3회입니다.');
  await expect(page.locator('#input')).toHaveValue('');

  // 부작용: 가짜 Claude가 한 번 불렸고 다른 AI는 안 불렸다. 방 기록에 사용자 글과 답이 남았다
  const calls = app.aiCalls();
  expect(calls.map(c => c.tool)).toEqual(['claude']);
  expect(calls[0].prompt).toContain('재시도 횟수를 알려줘');
  expect(calls[0].cwd).toBe(app.proj('alpha-web'));
  expect(app.history(id).filter(e => e.kind === 'user' || e.kind === 'ai').map(e => [e.kind, e.text])).toEqual([['user', '재시도 횟수를 알려줘'], ['ai', '재시도는 최대 3회입니다.']]);
});

test('일하는 동안 보낸 말은 대기 중으로 쌓였다가 차례대로 들어간다', async ({ page }) => {
  // [ST][Seq] README "대기 중인 말": 작업 중 → 대기 1 → 앞 답이 끝나면 다음 말이 들어간다
  app.rules([{ tool: 'claude', match: '두 번째 부탁', reply: '두 번째 답입니다.' }, { tool: 'claude', match: '첫 번째 부탁', hold: 'hold-queue', reply: '첫 번째 답입니다.' }]);
  app.hold('hold-queue');
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '차례대로 보내기', seats: [{ cli: 'claude' }] });
  const before = app.aiCalls().length;
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, '차례대로 보내기');
  await page.locator('#input').fill('첫 번째 부탁');
  await page.locator('#input').press('Enter');
  await expect(page.locator('#log .live .now')).toContainText(ko('room.working')); // 진행 상황 자리에 걸린 시간과 함께 나온다
  await expect(page.locator('#stop')).toBeVisible();
  await expect(page.locator('#input')).toBeEnabled(); // 일하는 중에도 쓸 수 있다

  await page.locator('#input').fill('두 번째 부탁');
  await page.locator('#input').press('Enter');
  await expect(page.locator('#roomQ .qi')).toHaveCount(1);
  await expect(page.locator('#roomQ .qi')).toContainText('두 번째 부탁');
  expect(app.aiCalls().length - before).toBe(1); // 두 번째 말로는 아직 AI를 부르지 않았다

  app.release('hold-queue');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('두 번째 답입니다.');
  await expect(page.locator('#roomQ')).toBeHidden();
  await expect(page.locator('#typing')).toHaveText('');
  await expect(page.locator('#log .live')).toHaveCount(0);
  await expect(page.locator('#stop')).toBeHidden();
  expect(app.history(id).filter(e => e.kind === 'user' || e.kind === 'ai').map(e => e.text)).toEqual(['첫 번째 부탁', '첫 번째 답입니다.', '두 번째 부탁', '두 번째 답입니다.']);
  expect(app.aiCalls().length - before).toBe(2);
});

test('채널 대기열: 열린 세션처럼 번호를 바꾸고 언제 보낼지 고르고 지금 보낼 수 있다. 다음 번호는 앞 묶음을 끝낸 뒤에 간다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '큰일', hold: 'hold-group', reply: '큰일 답' }, { tool: 'claude', match: '나중', reply: '나중 답' }, { tool: 'claude', match: '먼저', reply: '먼저 답' }]);
  app.hold('hold-group');
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '묶음 보내기', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '묶음 보내기');
  const say = async t => { await page.locator('#input').fill(t); await page.locator('#input').press('Enter'); }, q = t => page.locator('#roomQ .qi', { hasText: t });
  await say('큰일'); await expect(page.locator('#stop')).toBeVisible();
  await say('나중 일'); await say('먼저 할 일');
  await expect(page.locator('#roomQ .qi')).toHaveCount(2);
  await expect(q('먼저').locator('[data-qop="now"]')).toBeVisible();
  await page.locator('#roomQ [data-qwhen="end"]').click(); await expect(page.locator('#roomQ [data-qwhen="end"]')).toHaveAttribute('aria-pressed', 'true');
  await q('나중').locator('[data-qg]').selectOption('2');
  await expect(page.locator('#roomQ .qi').last()).toContainText('나중 일'); await expect(q('나중').locator('[data-qg]')).toHaveValue('2');
  // 혼자 쓰는 번호에는 골라도 그대로인 새 번호가 없다. 꺼내서 고쳐도 번호와 자리가 그대로다
  await expect(q('나중').locator('[data-qg] option')).toHaveText([1, 2].map(n => ko('queue.groupN', { n })));
  await say('셋째 일'); await q('셋째').locator('[data-qg]').selectOption('3'); await expect(page.locator('#roomQ .qi').last()).toContainText('셋째 일');
  await q('나중').locator('[data-qop="edit"]').click(); await expect(page.locator('#input')).toHaveValue('나중 일'); await say('나중 일');
  await expect(page.locator('#roomQ .qi .qt')).toHaveText(['먼저 할 일', '나중 일', '셋째 일']); await expect(q('나중').locator('[data-qg]')).toHaveValue('2');
  await q('셋째').locator('[data-qop="drop"]').click(); await expect(page.locator('#roomQ .qi')).toHaveCount(2);
  app.release('hold-group');
  await expect.poll(() => app.history(id).filter(e => ['user', 'ai'].includes(e.kind)).map(e => e.text)).toEqual(['큰일', '큰일 답', '먼저 할 일', '먼저 답', '나중 일', '나중 답']);
});

test('일하는 중에 한 말은 접지 않고 순서대로 보이고, 새 말을 읽기 전까지 한 일은 그 말 위에 남는다', async ({ page }) => {
  const steps = [{ think: '살펴보자' }, { tool: 'run', what: 'ls' }, { text: '중간에 한 말' }, { tool: 'read', what: 'a.js' }];
  app.seedRoom('room-did', { title: '끼어든 대화', cwd: app.proj('beta-api'), seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '첫 부탁' }, { kind: 'system', event: 'did', id: 'claude', label: 'Claude', ts: ago(8e4), text: '', steps }, { kind: 'user', ts: ago(8e4), text: '끼어든 말' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(7e4), text: '마지막 답', steps: [{ text: '알겠습니다' }] }] });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '끼어든 대화');
  const m = page.locator('#log .m'); await expect(m).toHaveCount(4);
  await expect(m.nth(1).locator('.said')).toBeVisible(); await expect(m.nth(1).locator('.did > summary')).toHaveText([`${ko('step.did', { n: '1' })} · ${ko('agent.thinkCount', { n: '1' })}`, ko('step.did', { n: '1' })]); await expect(m.nth(1).locator('.macts')).toHaveCount(0);
  await expect(m.nth(2)).toContainText('끼어든 말'); await expect(m.nth(3).locator('.said')).toHaveText('알겠습니다');
  await m.nth(3).hover(); await m.nth(3).locator('[data-quote]').click(); await expect.poll(() => page.evaluate(() => document.querySelector('#input').value)).toMatch(/^> [^]*마지막 답/); expect(await page.evaluate(() => document.querySelector('#input').value)).not.toContain('알겠습니다');
});

test('맨 아래를 보고 있으면 입력칸이 길어져도 마지막 말이 가려지지 않고, 위를 읽고 있으면 그 줄이 그대로 있다', async ({ page }) => {
  // [Inv] 높이를 재려고 입력칸을 잠깐 줄일 때 밀린 스크롤을 사용자가 올린 것으로 알면 안 된다
  app.seedRoom('room-long', { title: '긴 대화', cwd: app.proj('beta-api'), seen: Date.now(), history: Array.from({ length: 40 }, (_, i) => ({ kind: i % 2 ? 'ai' : 'user', ...(i % 2 && { id: 'claude', label: 'Claude', turn: i }), ts: ago(9e6 - i * 1000), text: `${i}번째 말` })) });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '긴 대화'); await expect(page.locator('#log')).toContainText('39번째 말');
  const gap = () => page.locator('#log').evaluate(l => Math.round(l.scrollHeight - l.scrollTop - l.clientHeight)), input = page.locator('#input');
  await expect.poll(gap).toBeLessThan(2); await input.click();
  for (let i = 0; i < 12; i++) { await input.pressSequentially(`줄${i}`); await input.press('Shift+Enter'); await page.waitForTimeout(30); expect(await gap(), `${i}번째 줄`).toBeLessThan(2); }
  await input.fill(''); await expect.poll(gap).toBeLessThan(2);
  await page.locator('#log').evaluate(l => { l.scrollTop = 200; }); await page.waitForTimeout(100);
  for (let i = 0; i < 6; i++) { await input.press('Shift+Enter'); await page.waitForTimeout(30); } expect(await page.locator('#log').evaluate(l => l.scrollTop)).toBe(200);
});

test('일하는 동안 한 일이 늘어도 높이가 그대로이고, 끝난 뒤에도 같은 모양이다', async ({ page }) => {
  // [Inv] 한 줄씩 늘었다가 접히면 화면이 위아래로 튄다
  app.rules([{ tool: 'claude', match: '튀지 않기', hold: 'hold-jump', reply: '끝' }]); app.hold('hold-jump');
  await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '튀지 않기', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '튀지 않기'); await page.locator('#input').fill('튀지 않기'); await page.locator('#input').press('Enter');
  await expect(page.locator('#log .live .now')).toBeVisible();
  const draw = n => page.evaluate(n => { onProgress({ ...PROG, steps: [{ text: '먼저 볼게요.' }, ...Array.from({ length: n }, (_, i) => i % 4 === 3 ? { think: `생각 ${i}\n둘째 줄` } : { tool: 'run', what: `명령 ${i}` })] }); return document.querySelector('#log .live').offsetHeight; }, n);
  const first = await draw(1), all = []; for (let n = 2; n <= 20; n++) all.push(await draw(n)); expect(new Set(all)).toEqual(new Set([first]));
  const did = page.locator('#log .live .did'); await expect(did).toHaveCount(1); await expect(did.locator('> summary')).toContainText(`${ko('step.did', { n: '15' })} · ${ko('agent.thinkCount', { n: '5' })}`); await expect(did.locator('> summary span')).toContainText('둘째 줄');
  await did.locator('> summary').click(); await draw(21); await expect(did).toHaveAttribute('open', ''); await expect(did.locator('.st')).toHaveCount(16); // 펼쳐 두면 새 일이 와도 펼친 채로 있다
  app.release('hold-jump'); await expect(page.locator('#log .live')).toHaveCount(0);
});

test('새 말이 와도 앞의 말은 다시 만들지 않고, 복사하면 체크와 말풍선이 잠깐 나온다', async ({ page }) => {
  // [Inv] 대화 전체를 다시 그리면 대화가 길수록 화면이 멈춘다. 바뀐 말만 갈아 끼운다
  app.rules([{ tool: 'claude', match: '다음 말', reply: '다음 답입니다.' }, { tool: 'claude', match: '먼저 한 말', reply: '먼저 온 답입니다.' }]);
  await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '바뀐 말만 그리기', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '바뀐 말만 그리기');
  const say = async (t, a) => { await page.locator('#input').fill(t); await page.locator('#input').press('Enter'); await expect(page.locator('#log .m:not(.me)').last()).toContainText(a); await expect(page.locator('#stop')).toBeHidden(); };
  await say('먼저 한 말', '먼저 온 답입니다.');
  await page.evaluate(() => { for (const m of document.querySelectorAll('#log .m')) m.dataset.old = '1'; });
  await say('다음 말', '다음 답입니다.');
  await expect(page.locator('#log .m')).toHaveCount(4);
  expect(await page.locator('#log .m').evaluateAll(l => l.map(m => !!m.dataset.old))).toEqual([true, true, false, false]);
  await expect(page.locator('#log > .last')).toHaveCount(1); await expect(page.locator('#log > .last')).toContainText('다음 답입니다.');

  const b = page.locator('#log > .last .cpy'), icon = await b.innerHTML(), tip = page.locator('.tip');
  await b.click();
  await expect(tip).toHaveText(new RegExp(`^(${ko('act.copied')}|${ko('common.copyFail')})$`)); // 시험 브라우저는 클립보드가 막혀 있을 수 있다
  if (await tip.textContent() === '복사됨') expect(await b.innerHTML()).not.toBe(icon);
  await expect(tip).toBeHidden(); expect(await b.innerHTML()).toBe(icon);
});

test('Hook 앞뒤의 답이 다 보이고, 맨 아래로 버튼은 가운데에서 입력칸과 인용을 덮지 않는다', async ({ page }) => {
  const ai = (text, turn, ts) => ({ kind: 'ai', id: 'claude', label: 'Claude', turn, ts, text });
  app.seedRoom('room-hook', { title: 'Hook 걸린 대화', cwd: app.proj('beta-api'), seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '물음' }, ai('긴 줄\n\n'.repeat(80) + '진짜 답입니다.', 1, ago(8e4)), { kind: 'system', event: 'hook', ts: ago(7e4), text: 'Hook', why: '다시 <b>보기</b>' }, ai('이상 없습니다.', 2, ago(6e4))] });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, 'Hook 걸린 대화');
  await expect(page.locator('#log .m:not(.me)').first()).toContainText('진짜 답입니다.'); await expect(page.locator('#log .m:not(.me)').last()).toContainText('이상 없습니다.');
  const hook = page.locator('#log .hookln'); await expect(hook).toHaveText('Stop hook feedback: 다시 <b>보기</b>'); await expect(hook.locator('details')).toHaveCount(0);
  await page.evaluate(() => { document.querySelector('#log').scrollTop = 0; insertQuote('인용한 말', true); }); await page.locator('#input').pressSequentially('가나다라');
  await expect(page.locator('#logEnd')).toBeVisible(); // 스크롤을 알아챈 뒤에 나온다
  const end = await page.locator('#logEnd').boundingBox(), foot = await page.locator('#chat > footer').boundingBox(), log = await page.locator('#log').boundingBox();
  expect(end.y + end.height).toBeLessThanOrEqual(foot.y); expect(Math.abs(end.x + end.width / 2 - log.x - log.width / 2)).toBeLessThan(2);
  await page.locator('#chat .picq button').click(); await expect(page.locator('#input')).toHaveValue('가나다라');
  await page.locator('#logEnd').click(); await expect(page.locator('#logEnd')).toBeHidden();
});

test('답 도착 알림: 켠 뒤에 새로 온 답만, 보고 있지 않을 때 한 번 알리고, 누르면 브리핑에서 그 대화가 열린다', async ({ page }) => {
  const ai = (text, ts) => ({ kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts, text }), user = { kind: 'user', ts: ago(9e4), text: '물음' };
  const seed = (...h) => app.seedRoom('room-note', { title: '알림 볼 대화', cwd: app.proj('beta-api'), seen: ago(8.5e4), history: [user, ...h] });
  seed(ai('먼저 와 있던 답', ago(8e4)));
  await page.addInitScript(() => { window.away = true; document.hasFocus = () => !window.away; window.notes = []; window.Notification = class { static permission = 'default'; static async requestPermission() { return this.permission = 'granted'; } constructor(title, o) { Object.assign(this, { title, ...o }); window.notes.push(this); } close() { this.closed = true; } }; });
  await gotoApp(page, app); const notes = () => page.evaluate(() => window.notes.map(n => [n.title, n.body]));
  await page.locator('#setBtn').click(); await page.locator('#setTab-app').click(); await expect(page.locator('#noteSeg [data-note="0"]')).toHaveAttribute('aria-pressed', 'true'); // 기본은 꺼짐
  await page.locator('#noteSeg [data-note="1"]').click(); await expect(page.locator('#noteSeg [data-note="1"]')).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Escape');
  await page.evaluate(() => refresh()); expect(await notes()).toEqual([]);
  seed(ai('먼저 와 있던 답', ago(8e4)), ai('새로 온 답', ago(1000))); await page.evaluate(() => refresh()); await page.evaluate(() => refresh());
  expect(await notes()).toEqual([['beta-api / 알림 볼 대화', '새로 온 답']]);
  await page.locator('#filters [data-f="debates"]').click(); await page.evaluate(() => { window.away = false; window.notes[0].onclick(); });
  await expect(page.locator('#log')).toContainText('새로 온 답'); await expect(page.locator('#filters [data-f="hq"]')).toHaveAttribute('aria-current', 'true');
  seed(ai('보고 있을 때 온 답', Date.now())); await page.evaluate(() => refresh()); expect((await notes()).length).toBe(1);
});

test('생각은 한 일과 함께 접혀 있고 펼친 것은 다시 그려도 펼쳐진 채다. 답이 끝나도 백그라운드 명령은 보인다', async ({ page }) => {
  app.seedRoom('room-think', { title: '생각 보기', cwd: app.proj('beta-api'), seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '물음' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: '답', steps: [{ think: '첫 줄 생각\n<b>끝 줄</b>' }, { tool: 'run', what: 'ls' }] }] });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '생각 보기');
  const did = page.locator('#log .did'), tho = did.locator('.tho'), bg = page.locator('#roomBg');
  await expect(did.locator('> summary')).toHaveText(`${ko('step.did', { n: '1' })} · ${ko('agent.thinkCount', { n: '1' })}`); await expect(tho).toBeHidden(); await expect(bg).toBeHidden();
  await did.locator('> summary').click(); await expect(tho.locator('summary')).toContainText('<b>끝 줄</b>'); await expect(tho.locator('p')).toBeHidden(); await tho.locator('summary').click(); await expect(tho.locator('p')).toContainText('첫 줄 생각');
  await page.evaluate(() => { const v = structuredClone(lastView); v.alive = true; v.state.tasks = [{ what: '<i>빌드</i>', at: Date.now() - 65_000 }]; applyView(v); drawBg(); });
  await expect(tho.locator('p')).toBeVisible(); await expect(bg).toHaveText(ko('bg.count', { n: '1' })); // 하나여도 접혀 있다
  await page.evaluate(() => { const v = structuredClone(lastView); v.state.tasks.push({ what: '둘째', at: Date.now() }); applyView(v); drawBg(); }); await expect(bg).toHaveText(ko('bg.count', { n: '2' }));
  await bg.locator('button').click(); await expect(bg).toContainText('<i>빌드</i>'); await expect(bg).toContainText('1:0'); await page.waitForTimeout(1200); await expect(bg.locator('[data-bg]')).toHaveAttribute('aria-expanded', 'true'); // 시간이 바뀌어도 펼친 채다
  await expect(bg.locator('[data-bgstop]')).toHaveCount(0); let asked = null; await page.route('**/stop-task', r => { asked = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); }); // ID를 모르는 것은 끌 수 없다
  await page.evaluate(() => { const v = structuredClone(lastView); v.state.tasks[0].id = 'b1'; applyView(v); drawBg(); }); await page.screenshot({ path: test.info().outputPath('bg.png') });
  await bg.getByRole('button', { name: ko('bg.stopAria', { what: '<i>빌드</i>' }) }).click(); await expect(bg.locator('[data-bgstop]')).toBeDisabled(); await expect.poll(() => asked).toEqual({ task: 'b1' });
  await bg.locator('[data-bg]').click(); await expect(bg).toHaveText(ko('bg.count', { n: '2' }));
  await page.evaluate(() => { applyView({ ...lastView, alive: false }); drawBg(); }); await expect(bg).toBeHidden(); // AI가 꺼졌으면 돌던 것도 없다
});

test('컨텍스트 링: 답에 붙은 사용량(더한 값)으로 채우지 않고, 누르면 항목별로 나온다', async ({ page }) => {
  app.seedRoom('room-ctx', { title: '컨텍스트 보기', cwd: app.proj('beta-api'), seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '물음' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: '답', usage: { model: 'claude-opus-5-6', input: 4_055_194, cached: 0, output: 10 } }] });
  await page.route('**/api/rooms/*/context?*', r => r.fulfill({ json: { total: 120_500, max: 400_000, parts: [{ id: 'free_space', name: 'F', n: 246_400 }, { id: 'messages', name: 'M', n: 83_600 }, { id: 'brand_new', name: '<i>New</i>', n: 400 }], later: [{ id: 'system_tools_deferred', name: 'S', n: 21_000 }] } }));
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '컨텍스트 보기');
  const ring = page.locator('#roomCtx'), box = page.locator('.cu'); await expect(page.locator('#log')).toContainText('답'); await expect(ring).toBeHidden();
  await page.evaluate(() => { lastView.ring = { input: 120_500, model: 'claude-opus-5-6', cap: 400_000 }; roomRing(lastView); });
  await expect(ring).toHaveAttribute('aria-label', /30%/); await ring.click();
  await expect(box).toContainText('120.5k/400k (30%)'); await expect(box.locator('.cu-r')).toHaveText([`${ko('ctxu.free_space')}61.6%`, `${ko('ctxu.messages')}20.9%`, '<i>New</i>0.1%', `${ko('ctxu.system_tools_deferred')}21k`]);
  await page.keyboard.press('Escape'); await expect(box).toHaveCount(0); await expect(ring).toBeFocused(); await expect(page.locator('#chat')).toBeVisible();
});

test('Rot 신호등: 위쪽 `현재` 옆에 단계마다 다른 색으로 늘 보이고, 누르면 까닭이 나온다. 다른 채팅으로 가면 지워지고, 설정에서 끈다', async ({ page }) => {
  const hist = [{ kind: 'user', ts: ago(9e4), text: '물음' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: '답', usage: { model: 'claude-opus-5-6', input: 3000, cached: 0, output: 10 } }]; for (const x of ['가', '나']) app.seedRoom(`room-rot-${x === '가' ? 1 : 2}`, { title: `신호등 ${x}`, cwd: app.proj('beta-api'), seen: Date.now(), history: hist });
  let rot = { score: 10, level: 'ok', why: [] }; const asked = []; await page.route('**/api/rooms/*/context?*', r => { asked.push(r.request().url()); return r.fulfill({ json: { rot } }); });
  await page.clock.install(); await gotoApp(page, app); await page.evaluate(() => open('room-rot-1')); await expect(page.locator('#log')).toContainText('답');
  const dot = page.locator('#rotRoom'), ring = (n, cli) => page.evaluate(([n, cli]) => { if (cli) lastView.state.members[0].id = lastView.state.members[0].cli = cli; lastView.ring = { input: n, model: 'claude-opus-5-6', cap: 400_000 }; roomRing(lastView); }, [n, cli]), color = () => dot.evaluate(e => getComputedStyle(e, '::after').backgroundColor);
  await ring(1000); await page.clock.runFor(10); await expect(dot).toHaveClass(/\bok\b/); const green = await color(); expect(asked).toHaveLength(1); expect(asked[0]).toContain('only=rot');
  rot = { score: 40, level: 'early', why: [{ k: 'compact', n: 2 }] }; await ring(1000); await ring(2000); await ring(3000); await page.clock.runFor(5000); expect(asked).toHaveLength(1); // 일하는 동안 자주 묻지 않는다
  await page.clock.runFor(11_000); await expect(dot).toHaveClass(/early/); const yellow = await color(); expect(asked).toHaveLength(2);
  if (process.env.SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await page.setViewportSize({ width: w, height: h }); await page.screenshot({ path: `${process.env.SHOTS}/rot-${w}.png` }); }
  await page.setViewportSize({ width: 1440, height: 900 }); const now = await page.locator('#tokNow').boundingBox(), at = await dot.boundingBox(); expect(at.x - (now.x + now.width)).toBeLessThan(8); expect(Math.abs(at.y + at.height / 2 - now.y - now.height / 2)).toBeLessThan(4); await dot.click(); await expect(page.locator('#tokOpen')).toHaveAttribute('aria-expanded', 'false'); await page.clock.runFor(10); await expect(page.locator('.cu-rot')).toContainText(ko('rot.why.compact', { n: 2 })); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rot-open.png` }); await page.keyboard.press('Escape');
  rot = { score: 80, level: 'bad', why: [] }; await ring(4000); await page.clock.runFor(16_000); await expect(dot).toHaveClass(/bad/); expect(new Set([green, yellow, await color()]).size).toBe(3);
  await page.evaluate(() => document.querySelector('#rotSeg [data-rotlight="0"]').click()); await expect(dot).toBeHidden(); await expect(page.locator('#roomCtx')).toBeVisible(); await page.evaluate(() => document.querySelector('#rotSeg [data-rotlight="1"]').click()); await expect(dot).toBeVisible();
  rot = null; await page.evaluate(() => open('room-rot-2')); await expect.poll(() => page.evaluate(() => lastView?.state?.title)).toBe('신호등 나'); await ring(1000); await page.clock.runFor(10); await expect(dot).toBeHidden();
});

test('컨텍스트 링: agy는 서버가 준 ring으로만 그리고 위쪽 `현재`는 어느 AI든 쓴 양이다', async ({ page }) => {
  // [DT] R5: AI(agy·claude·opencode) × ring 있음/없음
  for (const [cli, input] of [['agy', 4_050_000], ['claude', 4_050_000], ['opencode', 50_000]]) app.seedRoom(`room-ring-${cli}`, { title: `링 ${cli}`, cwd: app.proj('beta-api'), seen: Date.now(), members: [{ id: cli, cli, label: cli }],
    history: [{ kind: 'user', ts: ago(9e4), text: '물음' }, { kind: 'ai', id: cli, label: cli, turn: 1, ts: ago(8e4), text: `${cli}의 답`, usage: { model: `${cli}-model`, input, cached: 0, output: 10 } }] });
  await gotoApp(page, app); await openProject(page, 'beta-api');
  const ring = page.locator('#roomCtx'), now = page.locator('#tokNow');
  const open = async cli => { await openRoomRow(page, `링 ${cli}`); await expect(page.locator('#log')).toContainText(`${cli}의 답`); };
  const give = () => page.evaluate(() => { lastView.ring = { input: 130_000, model: 'm', window: 1_000_000 }; roomRing(lastView); });

  await open('agy'); await expect(now).toHaveText(ko('tok.now', { n: '405만' })); await expect.soft(ring).toBeHidden();
  await give(); await expect(ring).toHaveAttribute('aria-label', /13%.*13만/); await expect.soft(now).toHaveText(ko('tok.now', { n: '405만' }));
  await open('claude'); await expect(now).toHaveText(ko('tok.now', { n: '405만' })); await expect(ring).toBeHidden();
  await give(); await expect(ring).toHaveAttribute('aria-label', /13%.*13만/); await expect(now).toHaveText(ko('tok.now', { n: '405만' }));
  await open('opencode'); await expect(now).toHaveText(ko('tok.now', { n: '5만' })); await expect(ring).toHaveAttribute('aria-label', /5만/);
});

test('쓰던 글은 채널마다 따로 남는다: 다른 채널을 열면 그 채널의 것으로 바뀌고, 돌아오면 그대로 있다', async ({ page }) => {
  for (const title of ['쓰던 채널', '옆 채널']) await newRoom(page, { mode: 'solo', cwd: app.proj('beta-api'), title, seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'beta-api');
  const input = page.locator('#input');
  await openRoomRow(page, '쓰던 채널'); await input.fill('여기에만 보낼 말');
  await openRoomRow(page, '옆 채널'); await expect(input).toHaveValue(''); await expect(page.locator('#send')).toBeDisabled();
  await openRoomRow(page, '쓰던 채널'); await expect(input).toHaveValue('여기에만 보낼 말'); await expect(page.locator('#send')).toBeEnabled();
  await page.reload(); await openProject(page, 'beta-api'); await openRoomRow(page, '옆 채널'); await expect(input).toHaveValue('');
  await openRoomRow(page, '쓰던 채널'); await expect(input).toHaveValue('여기에만 보낼 말'); // 새로고침해도 남는다
  await input.fill(''); await page.reload(); await openProject(page, 'beta-api'); await openRoomRow(page, '쓰던 채널'); await expect(page.locator('#log')).toBeVisible(); await expect(input).toHaveValue('');
});

test('중단: 일하는 AI를 멈추면 답이 기록되지 않고 다시 보낼 수 있다', async ({ page }) => {
  // [ST] 작업 중 → (중단) → 멈춤 → 다시 보내기
  app.rules([{ tool: 'claude', match: '다시 보낸 부탁', reply: '다시 보낸 부탁의 답입니다.' }, { tool: 'claude', match: '멈출 부탁', hold: 'hold-stop', reply: '나오면 안 되는 답' }]);
  app.hold('hold-stop');
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '중단 시험', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app);
  await openProject(page, 'alpha-web');
  await openRoomRow(page, '중단 시험');
  await page.locator('#input').fill('멈출 부탁');
  await page.locator('#send').click();
  await expect(page.locator('#stop')).toBeVisible();
  await expect.poll(() => app.aiCalls().filter(c => c.prompt.includes('멈출 부탁')).length).toBe(1);
  await page.locator('#stop').click();
  await expect(page.locator('#stop')).toBeHidden();
  await expect(page.locator('#typing')).toHaveText('');
  await expect.poll(() => app.history(id).findLast(e => e.kind === 'end')?.status).toBe('aborted');
  app.release('hold-stop');
  expect(app.history(id).filter(e => e.kind === 'ai')).toEqual([]);
  await expect(page.locator('#log')).not.toContainText('나오면 안 되는 답');

  await page.locator('#input').fill('다시 보낸 부탁');
  await page.locator('#send').click();
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('다시 보낸 부탁의 답입니다.');
});

test('중단하면 대기 중인 말도 보내지 않고 남기고, 지금 보내기를 누르면 이어서 간다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '남겨 둘 말', reply: '남겨 둔 말의 답입니다.' }, { tool: 'claude', match: '오래 걸릴 부탁', hold: 'hold-held', reply: '나오면 안 되는 답' }]);
  app.hold('hold-held');
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '멈춤 대기열', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '멈춤 대기열');
  const say = async t => { await page.locator('#input').fill(t); await page.locator('#input').press('Enter'); }, q = page.locator('#roomQ .qi');
  await say('오래 걸릴 부탁'); await expect.poll(() => app.aiCalls().filter(c => c.prompt.includes('오래 걸릴 부탁')).length).toBe(1);
  await say('남겨 둘 말'); await expect(q).toHaveCount(1); await expect(page.locator('#roomQ .qhold')).toHaveCount(0);
  await page.locator('#stop').click(); await expect(page.locator('#stop')).toBeHidden();
  await expect(page.locator('#roomQ .qhold')).toBeVisible(); await expect(q).toContainText('남겨 둘 말');
  app.release('hold-held'); await page.waitForTimeout(3000); // 서버는 2초마다 남은 말을 찾아 다시 켠다
  expect(app.aiCalls().filter(c => c.prompt.includes('남겨 둘 말'))).toEqual([]); await expect(page.locator('#stop')).toBeHidden(); await expect(q).toHaveCount(1);
  await q.locator('[data-qop="now"]').click();
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('남겨 둔 말의 답입니다.'); await expect(page.locator('#roomQ')).toBeHidden();
  expect(app.history(id).filter(e => e.kind === 'ai').length).toBe(1);
});

test('토론: 모두 찬성하면 합의로 끝나고, 결론 정리를 누르면 작업 폴더에 문서가 생긴다', async ({ page }) => {
  // [ST] README "토론": 제안 → 찬반 → 전원 찬성 = 합의 → 결론 정리(문서 저장). Claude와 Codex 가짜가 번갈아 답한다
  const fence = o => '```json\n' + JSON.stringify(o) + '\n```';
  app.rules([
    { tool: 'claude', match: promptPart('debate-doc'), reply: '# 캐시는 메모리로 시작\n\n## 질문\n캐시를 어디에 둘까\n\n## 결론\n처음에는 프로세스 메모리에 둔다.\n\n## 근거\n- 인스턴스가 하나다\n\n## 할 일\n- [ ] 캐시 인터페이스 만들기\n- [ ] 만료 시간 정하기' },
    { tool: 'claude', match: ko('dbt.noProposal').split('\n').at(-1), reply: `인스턴스가 하나라 메모리로 충분합니다.\n\n${fence({ proposal: '처음에는 프로세스 메모리에 캐시를 둔다', vote: null })}` },
    { tool: 'claude', reply: `다른 의견을 들어도 그대로입니다.\n\n${fence({ proposal: null, vote: '찬성' })}` },
    { tool: 'codex', reply: `교체하기 쉽게 인터페이스만 나눠 두면 됩니다.\n\n${fence({ proposal: null, vote: '찬성' })}` },
  ]);
  const before = app.aiCalls().length;
  const id = await newRoom(page, { mode: 'debate', cwd: app.proj('beta-api'), title: '캐시 위치 정하기', seats: [{ cli: 'claude' }, { cli: 'codex' }], text: '캐시를 어디에 둘까' });
  await gotoApp(page, app);
  await openProject(page, 'beta-api');
  await page.locator('#dashList [data-ptab="debate"]').click(); await openRoomRow(page, '캐시 위치 정하기');

  await expect.poll(() => app.history(id).findLast(e => e.kind === 'end')?.status, { timeout: 20_000 }).toBe('consensus');
  await expect(page.locator('#log')).toContainText('처음에는 프로세스 메모리에 캐시를 둔다');
  await expect(page.locator('#log')).toContainText('교체하기 쉽게 인터페이스만 나눠 두면 됩니다.');
  await expect(page.locator('#log')).not.toContainText('"vote"'); // 찬반 JSON 블록은 본문에 보이지 않는다
  // 순서: Claude(제안) → Codex(찬성) → Claude(찬성). 제안자도 다시 찬성해야 합의다
  expect(app.aiCalls().slice(before).map(c => c.tool)).toEqual(['claude', 'codex', 'claude']);
  expect(app.history(id).filter(e => e.kind === 'ai').map(e => [e.id, e.vote ?? null])).toEqual([['claude', '제안 등록'], ['codex', '찬성'], ['claude', '찬성']]);

  // 결론 정리: 누르기 전에는 문서가 없다 → 누르면 작업 폴더의 docs/debate에 생긴다
  const docs = () => { try { return readdirSync(`${app.proj('beta-api')}/docs/debate`); } catch { return []; } };
  expect(docs()).toEqual([]);
  await page.locator('#log [data-doc="go"]').click();
  await expect(page.locator('#log [data-doc="open"]')).toBeVisible({ timeout: 15_000 });
  expect(docs()).toHaveLength(1);
  expect(docs()[0]).toMatch(/^\d{4}-\d{2}-\d{2}-.+\.md$/);
  expect(readFileSync(`${app.proj('beta-api')}/docs/debate/${docs()[0]}`, 'utf8')).toContain('- [ ] 캐시 인터페이스 만들기');
  expect(app.aiCalls().slice(before).map(c => c.tool)).toEqual(['claude', 'codex', 'claude', 'claude']); // 정리는 제안한 Claude가 한다

  await page.locator('#log [data-doc="open"]').click();
  await expect(page.locator('#docDlg')).toBeVisible();
  await expect(page.locator('#docBody')).toContainText('처음에는 프로세스 메모리에 둔다.');
  await expect(page.locator('#docBody')).toContainText('만료 시간 정하기');
});

test('자율 감독이 꺼져 있으면 입력 대기 대화가 있어도 AI를 부르지 않는다 (직접 점검을 누를 때만 부른다)', async ({ page }) => {
  test.setTimeout(60_000);
  // [Inv][L3·Neg] AGENTS.md: 켜지 않은 자동 기능은 일하지 않는다. 감독은 15초마다 돌므로(ui/server.mjs) 그보다 오래 켜 둔 서버로 본다
  const wait = 16_500 - (Date.now() - mgrStarted);
  if (wait > 0) await new Promise(r => setTimeout(r, wait)); // 서버 안의 15초 타이머라 시계를 돌릴 수 없다. 다른 테스트가 도는 동안 대부분 지나간다
  await gotoApp(page, mgr);
  await expect(page.locator('#mgrSeg [data-mode="off"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#dashList')).toContainText('배포 스크립트 점검'); // 감독이 고를 만한 입력 대기 대화가 있다
  expect(mgr.aiCalls()).toEqual([]);
  expect(mgr.rootJson('manager.json')).toBe(null); // 설정 파일도 만들지 않았다
  expect(mgr.history('room-wait').length).toBe(2);

  // 대조: 사용자가 [점검]을 직접 누르면 그 대화를 읽고 가짜 Claude에게 판단을 묻는다. 감독이 구단주에게 넘기면(escalate) 대화에는 아무것도 보내지 않는다
  mgr.rules([{ tool: 'claude', match: promptPart('manager'), reply: JSON.stringify({ action: 'escalate', reply: '배포해', report: '배포는 구단주가 정해야 해.' }) }]);
  await page.locator('#mgrShow').click(); await page.locator('#mgrTickBtn').click();
  await expect.poll(() => mgr.aiCalls().length).toBe(1);
  expect(mgr.aiCalls()[0].prompt).toContain('스테이징에 배포할까요?');
  await expect(page.locator('#hqLogs')).toContainText('배포는 구단주가 정해야 해.', { timeout: 10_000 });
  expect(mgr.history('room-wait').length).toBe(2); // 보류했으므로 대화는 그대로다
  expect(mgr.aiCalls().length).toBe(1);
});

test('채팅으로 시켜서 기다리기: 기다리는 것이 입력칸 위에 보이고, 다른 대화가 끝나면 AI가 깨어나 이어서 한다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: koPart('watch.doneMsg'), reply: '빌드 결과를 받았습니다.\n\n[[done: 빌드 맡긴 대화]]' }, { tool: 'claude', match: '빌드 돌려줘', hold: 'hold-watch', reply: '빌드가 끝났습니다. 오류 0개.' }, { tool: 'claude', match: '끝나면 받아서', reply: '기다리겠습니다.\n\n[[wait: 빌드 맡긴 대화 | 결과 확인하기]]' }]);
  app.hold('hold-watch');
  const mk = title => newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title, seats: [{ cli: 'claude' }] });
  const work = await mk('빌드 맡긴 대화'), wait = await mk('답 기다리는 대화');
  await post(page, `/api/rooms/${work}/message`, { text: '빌드 돌려줘' });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '답 기다리는 대화');
  const more = page.locator('#roomMore'), menu = page.locator('.ctx'), chip = page.locator('#roomW .wchip');

  // 열고 닫기: 다시 누르면 닫히고, Esc는 메뉴만 닫고 ⋯로 돌아온다
  await more.click(); await expect(menu.locator('[data-act="pin"], [data-act="delete"]')).toHaveCount(2); await expect(menu.locator('[data-act="extra"]')).toHaveCount(3);
  await more.click(); await expect(menu).toHaveCount(0);
  await more.click(); await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(more).toBeFocused(); await expect(page.locator('#chat')).toBeVisible();
  await more.click(); await menu.locator('[data-act="pin"]').click();
  await expect(page.locator(`#dashList .dr[data-id="${wait}"] .pin-ic`)).toHaveCount(1);

  const ask = async () => { await post(page, `/api/rooms/${wait}/message`, { text: '빌드 끝나면 받아서 확인해 줘' }); await expect(chip).toContainText('빌드 맡긴 대화', { timeout: 15000 }); };
  await ask(); await expect(page.locator('#log .m:not(.me)').last()).toContainText('기다리겠습니다.'); await expect(page.locator('#log')).not.toContainText('[[wait');
  await expect(chip).toContainText(ko('watch.goal')); await expect(chip).toHaveAttribute('title', '결과 확인하기');
  await chip.locator('[data-wx]').click(); await expect(chip).toHaveCount(0);
  await ask(); await expect(chip).toContainText(ko('status.working'), { timeout: 8000 });

  app.release('hold-watch');
  await expect(page.locator('#log .m.me').last()).toContainText('빌드가 끝났습니다. 오류 0개.', { timeout: 15000 });
  await expect(page.locator('#log .m.me').last()).toContainText('결과 확인하기');
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('빌드 결과를 받았습니다.', { timeout: 15000 });
  await expect(chip).toHaveCount(0);
  // 토론은 받는 쪽이 될 수 없다
  const d = await newRoom(page, { mode: 'debate', cwd: app.proj('alpha-web'), title: '토론 방', seats: [{ cli: 'claude' }, { cli: 'codex' }] });
  expect((await post(page, `/api/rooms/${d}/watch`, { subject: work })).status()).toBe(400);
});

test('⋯ 메뉴로 기다리기와 넘기기: 대화를 고르고 할 일을 적으면 입력칸 위에 보이고, 끝나면 받은 AI가 일한다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '넘겨받아 배포 노트 쓰기', reply: '배포 노트를 썼습니다.\n\n[[done: 검사 맡긴 대화]]' }, { tool: 'claude', match: '검사 결과 정리하기', reply: '검사 결과를 정리했습니다.\n\n[[done: 검사 맡긴 대화]]' }, { tool: 'claude', match: '검사 돌려줘', hold: 'hold-btn', reply: '검사가 끝났습니다. 실패 0개.' }]);
  app.hold('hold-btn');
  const mk = title => newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title, seats: [{ cli: 'claude' }] });
  const work = await mk('검사 맡긴 대화'), wait = await mk('정리하는 대화'), next = await mk('노트 쓰는 대화');
  await newRoom(page, { mode: 'debate', cwd: app.proj('alpha-web'), title: '받지 못하는 토론', seats: [{ cli: 'claude' }, { cli: 'codex' }] });
  await post(page, `/api/rooms/${work}/message`, { text: '검사 돌려줘' });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '정리하는 대화');
  const dlg = page.locator('#watchDlg'), chip = page.locator('#roomW .wchip'), pick = async (item, name, task) => {
    await page.locator('#roomMore').click(); await page.locator('.ctx [data-act="extra"]', { hasText: item }).click(); await expect(dlg).toBeVisible(); await expect(dlg.locator('#wdGo')).toBeDisabled();
    await dlg.locator('#wdQ').fill(name); await dlg.locator('[data-pick]', { hasText: name }).click(); await dlg.locator('#wdTask').fill(task); await dlg.locator('#wdGo').click(); await expect(dlg).toBeHidden(); };
  await pick(ko('act.watch'), '검사 맡긴', '검사 결과 정리하기');
  await expect(chip).toContainText(ko('watch.goal')); await expect(chip).toContainText('검사 맡긴 대화'); await expect(chip).toHaveAttribute('title', '검사 결과 정리하기');
  // 넘기기: 토론은 고를 수 없다
  await openRoomRow(page, '검사 맡긴 대화'); await page.locator('#roomMore').click(); await page.locator('.ctx [data-act="extra"]', { hasText: ko('act.give') }).click();
  await dlg.locator('#wdQ').fill('받지 못하는'); await expect(dlg.locator('[data-pick]')).toHaveCount(0); await dlg.locator('#wdClose').click();
  await pick(ko('act.give'), '노트 쓰는', '넘겨받아 배포 노트 쓰기'); await expect(chip).toContainText(ko('watch.giving')); await expect(chip).toContainText('노트 쓰는 대화');
  await chip.locator('[data-wx]').click(); await expect(chip).toHaveCount(0);
  await pick(ko('act.give'), '노트 쓰는', '넘겨받아 배포 노트 쓰기'); await expect(chip).toHaveCount(1);
  app.release('hold-btn');
  await expect(chip).toHaveCount(0, { timeout: 15000 });
  await openRoomRow(page, '정리하는 대화'); await expect(page.locator('#log .m:not(.me)').last()).toContainText('검사 결과를 정리했습니다.', { timeout: 15000 });
  await openRoomRow(page, '노트 쓰는 대화'); await expect(page.locator('#log .m:not(.me)').last()).toContainText('배포 노트를 썼습니다.', { timeout: 15000 });
});

test('Rot 지수: 링을 누르면 까닭이 함께 나오고, 새 대화로 넘기면 새 AI가 앞 대화를 읽고 이어 간다', async ({ page }) => {
  const app = await launch({ projects: ['beta-api'], sessions: true }); try {
  const cwd = app.proj('beta-api'), sid = 'rot-1'; // 압축 여섯 번, 40만 중 28만
  app.seedRoom('room-rot', { title: '아주 긴 대화', cwd, seen: Date.now(), history: [{ kind: 'user', ts: ago(9e4), text: '포트는 4321로 하자' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: '네, 4321입니다.' }], state: { members: [{ id: 'claude', cli: 'claude', label: 'Claude', sessionId: sid }] } });
  const real = realpathSync(cwd), d = join(app.claudeDir, 'projects', real.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, `${sid}.jsonl`), [...Array(6)].map((_, i) => ({ type: 'system', subtype: 'compact_boundary', uuid: `c${i}`, cwd: real })).concat({ type: 'assistant', cwd: real, timestamp: new Date().toISOString(), message: { id: 'm', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: '네' }], usage: { input_tokens: 700_000, output_tokens: 1 } } }).map(x => JSON.stringify(x)).join('\n') + '\n');
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '아주 긴 대화');
  await page.locator('#roomCtx').click();
  const rot = page.locator('.cu .cu-rot'); await expect(rot).toHaveClass(/warn/, { timeout: 20000 });
  await expect(rot.locator('.cu-h')).toHaveText(`${ko('rot.title')}${ko('rot.warn')} · 55`); await expect(rot.locator('li')).toHaveText([ko('rot.why.compact', { n: '6' }), ko('rot.why.full', { n: '70' })]);
  app.rules([{ tool: 'claude', match: '포트가 몇 번이었지', reply: '4321번입니다.' }]);
  await rot.locator('[data-fresh]').click();
  await expect(page.locator('.cu')).toHaveCount(0); await expect(page.locator('#log')).toContainText(ko('adopt.originRoom')); await expect(page.locator('#log')).toContainText('네, 4321입니다.');
  await expect(page.locator('#dashList .dr[data-id="room-rot"]:not(.kept)')).toHaveCount(0);
  await page.locator('#input').fill('포트가 몇 번이었지'); await page.locator('#send').click();
  await expect(page.locator('#log .m:not(.me)').last()).toContainText('4321번입니다.');
  const c = app.aiCalls().findLast(x => x.prompt?.includes('포트가 몇 번이었지')); expect(c.prompt).toContain('포트는 4321로 하자'); expect(c.args?.includes(sid) ?? false).toBe(false);
  } finally { expect((await app.stop()).left).toEqual([]); }
});

test('선택지로 묻기: 고르는 동안 다시 그려도 고른 것이 남고, 고른 답과 말로 쓴 답이 AI에게 간다', async ({ page }) => {
  const ask = { tool: 'AskUserQuestion', input: { questions: [{ question: '어느 DB로 할까요?', header: 'DB', options: [{ label: 'SQLite', description: '<b>파일</b> 하나' }, { label: 'PostgreSQL', description: '서버가 필요' }] }, { question: '무엇을 넣을까요?', multiSelect: true, options: [{ label: '검색' }, { label: '백업' }, { label: '통계' }] }] } };
  app.rules([{ tool: 'claude', match: 'DB를 정하자', ask, reply: '그렇게 하겠습니다.', denied: '말씀대로 하겠습니다.' }]);
  const id = await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: 'DB 고르기', seats: [{ cli: 'claude' }] }), answered = () => app.calls('claude').filter(c => c.request?.answered).map(c => c.request.answered);
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, 'DB 고르기');
  const say = async t => { await page.locator('#input').fill(t); await page.locator('#send').click(); }, form = page.locator('#log .att.form.open'), op = t => form.locator('.op', { hasText: t }), go = form.locator('[data-ask]');
  await say('DB를 정하자'); await expect(form).toContainText('어느 DB로 할까요?'); await expect(op('SQLite')).toContainText('<b>파일</b> 하나'); await expect(go).toBeDisabled();
  await expect(page.locator(`#dashList .dr[data-id="${id}"] .pill-st`)).toHaveText(ko('status.askYou'), { timeout: 8000 });
  await op('SQLite').click(); await op('PostgreSQL').click(); await expect(op('SQLite')).toHaveAttribute('aria-checked', 'false'); await expect(go).toBeDisabled();
  await op('통계').click(); await op('검색').click(); await op('백업').click(); await op('백업').click();
  await page.evaluate(() => applyView(lastView)); await expect(op('PostgreSQL')).toHaveAttribute('aria-checked', 'true'); await expect(op('백업')).toHaveAttribute('aria-checked', 'false');
  await go.click(); await expect(form).toHaveCount(0); await expect(page.locator('#log .m:not(.me)').last()).toContainText('그렇게 하겠습니다.');
  expect(answered().at(-1).updatedInput.answers).toEqual({ '어느 DB로 할까요?': 'PostgreSQL', '무엇을 넣을까요?': '검색, 통계' });
  const done = page.locator('#log .att.form .qq'); await expect(done.locator('summary')).toHaveText(['어느 DB로 할까요?PostgreSQL', '무엇을 넣을까요?검색, 통계']);
  // 답한 물음을 펼치면 고르지 않은 것까지 나오고, 다시 그려도 펼친 채로 있다
  await expect(done.nth(0).locator('li').first()).toBeHidden(); await done.nth(0).locator('summary').click(); await done.nth(1).locator('summary').click(); await page.evaluate(() => { document.querySelector('#log').parts = []; document.querySelector('#log').innerHTML = ''; applyView(lastView); });
  await expect(done.nth(0).locator('li b')).toHaveText(['SQLite', 'PostgreSQL']); await expect(done.nth(0).locator('li').first()).toBeVisible(); await expect(done.nth(0).locator('li').first()).toContainText('<b>파일</b> 하나'); await expect(done.nth(0).locator('li.on')).toHaveText('✓PostgreSQL서버가 필요'); await expect(done.nth(1).locator('li.on b')).toHaveText(['검색', '통계']);
  await say('다시 DB를 정하자'); await expect(form).toBeVisible(); await say('MySQL로 해'); await expect(page.locator('#log .m:not(.me)').last()).toContainText('말씀대로 하겠습니다.'); expect(answered().at(-1).message).toContain('MySQL로 해');
});
test('계획 먼저: 계획을 읽고 승인하면 바꾸기 전 권한으로 돌아간다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '로그인 고쳐줘', ask: { tool: 'ExitPlanMode', input: { plan: '## 할 일\n1. 토큰 확인\n2. 테스트' } }, reply: '시작했습니다.' }]);
  await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '계획 시험', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '계획 시험');
  const perm = page.locator('#roomPerm'); await perm.click(); await page.locator('.mp [data-perm="plan"]').click(); await expect(perm).toHaveAttribute('aria-label', new RegExp(ko('perm.plan')));
  await page.locator('#input').fill('로그인 고쳐줘'); await page.locator('#send').click();
  const form = page.locator('#log .att.form.open'); await expect(form.locator('.plan li')).toHaveText(['토큰 확인', '테스트']);
  await form.locator('[data-allow]').click(); await expect(page.locator('#log .m:not(.me)').last()).toContainText('시작했습니다.'); await expect(perm).toHaveAttribute('aria-label', new RegExp(ko('perm.edit')));
});

test('옮겨 온 채널: 맨 위로 올리면 앞 대화가 이어 붙고 보던 줄은 움직이지 않는다', async ({ page }) => {
  const cwd = app.proj('beta-api'), talk = (a, b) => Array.from({ length: b - a }, (_, i) => [{ kind: 'user', ts: ago(9e6 - (a + i) * 1000), text: `물음 ${a + i}번` }, { kind: 'ai', id: 'claude', label: 'Claude', turn: a + i + 1, ts: ago(9e6 - (a + i) * 1000 - 500), text: `답 ${a + i}번` }]).flat();
  const old = app.seedRoom('room-before', { title: '옮기기 전', cwd, seen: Date.now(), history: talk(0, 80) });
  app.seedRoom('room-after', { title: '옮겨 온 대화', cwd, seen: Date.now(), history: talk(70, 80), state: { from: { chat: 'room-before', file: join(old, 'history.jsonl'), start: 140 } } });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '옮겨 온 대화');
  const log = page.locator('#log'); await expect(log).toContainText('답 79번'); await expect(log).not.toContainText('답 0번'); await expect.poll(() => log.evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(5);
  const line = log.locator('.m.me', { hasText: /물음 70번$/ });
  await log.evaluate(e => { e.scrollTop = 300; }); await expect(log).toContainText('물음 41번'); await page.waitForTimeout(200); const y = (await line.boundingBox()).y; expect(y).toBeGreaterThan(-600); expect(y).toBeLessThan(900);
  await expect.poll(async () => { await log.evaluate(e => { e.scrollTop = 0; }); return log.locator('.m.me').first().textContent(); }).toContain('물음 0번'); await expect(log.locator('.early')).toHaveCount(0); expect(await log.locator('.m.me').count()).toBe(80);
  await page.evaluate(() => applyView(lastView)); expect(await log.locator('.m.me').count()).toBe(80); // 새로 그려도 남는다
});

test('답하다가 대화를 압축하는 동안에는 작업 중이 아니라 압축하는 중과 그 시간이 나온다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: '압축 시험', hold: 'hold-pack', reply: '끝' }]); app.hold('hold-pack');
  await newRoom(page, { mode: 'solo', cwd: app.proj('alpha-web'), title: '압축 시험', seats: [{ cli: 'claude' }] });
  await gotoApp(page, app); await openProject(page, 'alpha-web'); await openRoomRow(page, '압축 시험'); await page.locator('#input').fill('압축 시험'); await page.locator('#input').press('Enter');
  const now = page.locator('#log .live .now span'); await expect(now).toContainText(ko('room.working'));
  await page.evaluate(() => { applyView({ ...lastView, state: { ...lastView.state, packing: Date.now() - 65_000 } }); tickLive(); }); await expect(now).toHaveText(new RegExp(`^${ko('room.packing')} · 1:0\\d$`));
  await page.evaluate(() => { applyView({ ...lastView, state: { ...lastView.state, packing: null } }); tickLive(); }); await expect(now).toContainText(ko('room.working')); app.release('hold-pack'); await expect(page.locator('#log')).toContainText('끝');
});

test('걸린 시간: 이름 줄에 늘 보이고, 이어서 한 답에도 보이고, 모르는 0초는 보이지 않는다', async ({ page }) => {
  const ai = (at, text, took) => ({ kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(at), text, took });
  app.seedRoom('room-took', { title: '시간 재기', cwd: app.proj('beta-api'), seen: Date.now(), history: [{ kind: 'user', ts: ago(3e5), text: '재 줘' }, ai(2e5, '첫 답', 211), ai(19e4, '이어서 한 답', 31), ai(18e4, '예전에 0초로 남은 답', 0), ai(17e4, '긴 답', 3900)] });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '시간 재기');
  const m = t => page.locator('#log .m', { has: page.locator('.text', { hasText: t }) }).locator('.took');
  await expect(m('첫 답')).toHaveText(`${ko('time.min', { n: 3 })} ${ko('time.sec', { n: 31 })}`); await expect(m('이어서 한 답')).toHaveText(ko('time.sec', { n: 31 })); await expect(m('긴 답')).toHaveText(`${ko('time.hour', { n: 1 })} ${ko('time.min', { n: 5 })}`); await expect(m('예전에')).toHaveCount(0);
  await expect(page.locator('#log')).not.toContainText('undefined'); if (process.env.SHOT) await page.screenshot({ path: '/tmp/dgbrief/took-pc.png' });
  await page.setViewportSize({ width: 390, height: 844 }); await expect(m('첫 답')).toBeVisible(); if (process.env.SHOT) await page.screenshot({ path: '/tmp/dgbrief/took-phone.png' });
});

test('긴 채널: 마지막 말만 그리고, 위로 올리면 앞쪽이 이어 나오고 보던 줄은 움직이지 않는다', async ({ page }) => {
  // [Inv] 처음부터 다 그리면 열 때와 창 크기를 바꿀 때 화면이 멈춘다
  app.seedRoom('room-huge', { title: '이백 번 말한 채널', cwd: app.proj('beta-api'), seen: Date.now(), history: Array.from({ length: 200 }, (_, i) => [{ kind: 'user', ts: ago(9e6 - i * 2000), text: `물음 ${i}번` }, { kind: 'ai', id: 'claude', label: 'Claude', turn: i + 1, ts: ago(9e6 - i * 2000 - 900), text: `답 ${i}번` }]).flat() });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '이백 번 말한 채널');
  const log = page.locator('#log'), n = () => log.locator('.m').count(), gap = () => log.evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
  await expect(log).toContainText('답 199번'); await expect.poll(gap).toBeLessThan(3); expect(await n()).toBeLessThan(130); await expect(log).not.toContainText('물음 0번');
  const top = await log.locator('.m.me').first().textContent(), line = log.locator('.m.me', { hasText: top.match(/물음 \d+번/)[0] }), y = async () => Math.round((await line.boundingBox()).y);
  await log.evaluate(e => { e.scrollTop = 400; }); await expect.poll(n).toBeGreaterThan(130 - 60); await page.waitForTimeout(150); const at = await y(); await page.evaluate(() => applyView(lastView)); expect(Math.abs(await y() - at)).toBeLessThan(3);
  for (let i = 0; i < 12 && !(await log.textContent()).includes('물음 0번'); i++) { await log.evaluate(e => { e.scrollTop = 0; }); await page.waitForTimeout(80); }
  await expect(log.locator('.m.me').first()).toContainText('물음 0번'); expect(await log.locator('.m.me').count()).toBe(200);
  // 맨 아래로 돌아와 새 말이 오면 다시 마지막 것만 남고, 맨 아래에 있는다
  await log.evaluate(e => { e.scrollTop = e.scrollHeight; }); await page.waitForTimeout(150); await page.evaluate(() => applyView({ ...lastView, history: [...lastView.history, { kind: 'user', ts: Date.now(), text: '새로 온 말' }] }));
  await expect(log).toContainText('새로 온 말'); expect(await n()).toBeLessThan(130); await expect.poll(gap).toBeLessThan(3);
  // 앞쪽에 아직 기다리는 물음이 있으면 그려진 곳 밖이어도 보인다
  await page.evaluate(() => { const h = [...lastView.history]; h.splice(3, 0, { kind: 'system', event: 'ask', ask: 'old', ts: h[3].ts, tool: 'Bash', text: '오래된 허락', what: 'ls' }); applyView({ ...lastView, state: { ...lastView.state, asking: [{ id: 'old', who: 'claude' }] }, history: h }); });
  await expect(log.locator('.att.ask.open')).toContainText('오래된 허락'); expect(await n()).toBeLessThan(130);
});

test('그림이 늦게 떠도 맨 아래에 있고, 위쪽을 읽고 있으면 그 줄이 그대로 있다', async ({ page }) => {
  const img = i => `[이미지: /tmp/x/uploads/20261223-0000${String(i).padStart(2, '0')}-abcdef12.png]`, wide = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="800" height="200" fill="teal"/></svg>'; // 240×60으로 줄어 보인다
  let show; const ready = new Promise(r => { show = r; }); await page.route('**/api/upload/*', async r => { await ready; await r.fulfill({ contentType: 'image/svg+xml', body: wide.replace('height="200"', r.request().url().includes('-000019-') ? 'height="900"' : 'height="200"') }); });
  app.seedRoom('room-pics', { title: '그림 많은 대화', cwd: app.proj('beta-api'), seen: Date.now(), history: Array.from({ length: 20 }, (_, i) => [{ kind: 'user', ts: ago(9e6 - i * 1000), text: `그림 ${i}번 ${img(i)}` }, { kind: 'ai', id: 'claude', label: 'Claude', turn: i + 1, ts: ago(9e6 - i * 1000 - 500), text: `본 것 ${i}번` }]).flat() });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '그림 많은 대화');
  const log = page.locator('#log'), gap = () => log.evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)), line = log.locator('.m.me', { hasText: '그림 12번' }), y = async () => Math.round((await line.boundingBox()).y);
  await expect(log).toContainText('본 것 19번'); await expect.poll(gap).toBeLessThan(3);
  show(); await expect.poll(() => log.locator('img[data-up*="-000019-"]').evaluate(e => e.naturalWidth)).toBe(800); await expect.poll(gap).toBeLessThan(3);
  // 가운데를 읽는 동안: 위쪽 그림이 그제야 떠도, 다시 그려도 보던 줄은 움직이지 않는다
  await line.evaluate(e => e.scrollIntoView()); await page.waitForTimeout(400); const at = await y();
  await page.evaluate(() => { for (const i of document.querySelectorAll('#log img[data-up]')) i.loading = 'eager'; }); await expect.poll(() => log.locator('img[data-up]').evaluateAll(l => l.every(i => i.naturalWidth && i.style.width))).toBe(true); expect(Math.abs(await y() - at)).toBeLessThan(3);
  for (let i = 0; i < 3; i++) { await page.evaluate(() => applyView(lastView)); expect(Math.abs(await y() - at)).toBeLessThan(3); }
  // 입력칸이 커져도 맨 아래를 보고 있으면 맨 아래에 있는다
  await page.locator('#logEnd').click(); await expect.poll(gap).toBeLessThan(3); await page.locator('#input').fill('가\n나\n다\n라\n마\n바'); await expect.poll(gap).toBeLessThan(3);
});

test('맨 아래로 버튼은 내려가는 길에 그림이 떠도 한 번에 끝까지 가고, 진행 상황이 줄었다 바로 늘어도 따라간다', async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="700"><rect width="800" height="700" fill="teal"/></svg>';
  await page.route('**/api/upload/*', r => r.fulfill({ contentType: 'image/svg+xml', body: svg }));
  app.seedRoom('room-long', { title: '긴 대화', cwd: app.proj('beta-api'), seen: Date.now(), history: Array.from({ length: 150 }, (_, i) => [{ kind: 'user', ts: ago(9e6 - i * 1000), text: `물음 ${i}번 [이미지: /tmp/x/uploads/20261223-00${String(i).padStart(4, '0')}-abcdef12.png]` }, { kind: 'ai', id: 'claude', label: 'Claude', turn: i + 1, ts: ago(9e6 - i * 1000 - 500), text: `답 ${i}번\n\n둘째 줄\n\n셋째 줄` }]).flat() });
  await gotoApp(page, app); await openProject(page, 'beta-api'); await openRoomRow(page, '긴 대화');
  const log = page.locator('#log'), gap = () => log.evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
  await expect(log).toContainText('답 149번'); await expect.poll(gap).toBeLessThan(3);
  for (const at of [0, 0.4]) { await log.evaluate((e, at) => { e.scrollTop = e.scrollHeight * at; }, at); await page.waitForTimeout(200); await page.locator('#logEnd').click(); await page.waitForTimeout(2000); expect(await gap()).toBeLessThan(3); }
  const prog = l => page.evaluate(async l => { lastView = { ...lastView, running: true }; for (const n of l) onProgress({ who: 'claude', turn: 999, at: 1, steps: Array.from({ length: n }, (_, i) => ({ text: `한 말 ${i}` })) }); }, l);
  await prog([20]); await page.waitForTimeout(200); expect(await gap()).toBeLessThan(3);
  await prog([2, 12]); await page.waitForTimeout(200); await prog([30]); await page.waitForTimeout(200); expect(await gap()).toBeLessThan(3);
  // 직접 올렸으면 따라가지 않는다
  await log.hover(); await page.mouse.wheel(0, -900); await page.waitForTimeout(300); const up = await gap(); expect(up).toBeGreaterThan(300); await prog([40]); await page.waitForTimeout(200); expect(await gap()).toBeGreaterThan(up);
});
