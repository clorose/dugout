// 브리핑: 채팅마다 이어지는 번호와 프로젝트 글자, 감독과의 대화(정하실 것 · 답하기 · 허락 · 합치기), 번호로 시키기, 맡겨 둔 일
import { test, expect } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, refreshNow, ago, overflowX, watchErrors } from './_server.mjs';
import { ko, koPart, koRe, promptPart } from '../test/_ko.mjs';

let app, srvPid, permId, mergeId; const M = 60_000, H = 60 * M;
const FULL = ['원인을 찾았습니다.', '1. 주문 번호가 바뀌었습니다', '2. 재시도가 두 번 갑니다', '번호를 고정할까요?'].join('\n\n');
const sent = id => app.history(id).filter(e => e.kind === 'user').map(e => e.text), lastAi = id => app.history(id).findLast(e => e.kind === 'ai')?.text;
const talk = (id, title, project, at, text, seen, cli = 'claude') => app.seedRoom(id, { title, cwd: app.proj(project), seen, state: { timeout: 60 }, members: [{ id: cli, cli, label: cli }], history: [{ kind: 'user', ts: ago(at + M), text: '해 줘' }, { kind: 'ai', id: cli, label: cli, turn: 1, ts: ago(at), text }] });
const make = async (project, title, text) => (await (await fetch(`${app.url}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'solo', cwd: app.proj(project), title, seats: [{ cli: 'claude', perm: 'ask' }], text }) })).json()).id;
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web', 'beta-api', 'gamma-cli'], gitProjects: ['delta-app'], seed(a) {
    app = a;
    talk('stale-a', '오래된 문의', 'alpha-web', 30 * H, '정리했습니다. 더 할까요?', ago(29 * H));
    talk('pay', '결제 오류', 'beta-api', 20 * M, FULL, Date.now());
    talk('docs', '문서 정리', 'beta-api', 3 * H, '문서를 모두 정리했습니다.', ago(2 * H), 'codex');
    talk('music', '배경 음악', 'gamma-cli', 50 * M, '세 곡을 만들었습니다.\n\n봄 곡을 줄일까요?', Date.now());
    talk('notes', '릴리스 노트', 'gamma-cli', 40 * M, '초안을 썼습니다.', Date.now());
    writeFileSync(join(a.root, 'commander.json'), JSON.stringify([{ id: 'j1', project: 'gamma-cli', target: { kind: 'room', id: 'music', title: '배경 음악' }, ask: '봄 곡을 줄일까요?', by: 'claude:sonnet', status: 'held', reply: '네, 2분으로 줄여 주세요', report: '게임 화면이 2분이면 넘어갑니다', at: Date.now() }]));
    srvPid = a.dummy('devserver'); a.fakeState('lsof.json', { listen: [{ pid: srvPid, port: 5173, cwd: a.proj('beta-api') }] });
  } });
  app.rules([
    { tool: 'claude', match: '빌드해 줘', ask: { tool: 'Bash', input: { command: 'pnpm build' } }, reply: '빌드했습니다.', denied: '하지 않았습니다.' },
    { tool: 'claude', match: koPart('uncommitted.first'), hold: 'commit', reply: '다 만들었습니다.\n\n[[merge: 📝 Docs: 변경 기록 추가]]' },
    { tool: 'claude', match: '마무리해 줘', reply: '다 만들었습니다.\n\n[[merge: 📝 Docs: 변경 기록 추가]]', write: { file: 'NOTE.md', text: '기록\n' } },
    { tool: 'claude', match: '오래 걸리는 일', hold: 'long', reply: '다 했습니다.' },
    { tool: 'codex', match: '확인해', reply: '이어서 했습니다.\n\n[[done: 긴 작업]]' }, { tool: 'codex', reply: '이어서 했습니다.' }, { tool: 'claude', reply: '했습니다.' },
  ]);
  app.hold('commit'); permId = await make('delta-app', '빌드 확인', '빌드해 줘'); mergeId = await make('delta-app', '변경 기록', '마무리해 줘');
  const n = koPart('uncommitted.first'), asked = () => app.aiCalls().some(c => c.prompt.includes(n)); await expect.poll(asked, { timeout: 20_000 }).toBe(true); // 커밋해야 머지를 묻는다
  const at = app.state(mergeId).worktree.path; app.git(at, 'add', '-A'); app.git(at, 'commit', '-qm', '📝 Docs: 변경 기록 추가'); app.release('commit');
  await expect.poll(() => app.history(mergeId).filter(e => e.kind === 'ai').length, { timeout: 20_000 }).toBe(2);
  await expect.poll(() => app.history(permId).some(e => e.event === 'ask'), { timeout: 20_000 }).toBe(true);
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

const open = async page => { await gotoApp(page, app); await page.evaluate(() => pickFilter('hq')); };
const ask = (page, title) => page.locator('#hqLogs > .m', { hasText: title }).last(), row = (page, id) => page.locator(`#dashList .dr[data-id="${id}"]`), chips = page => page.locator('#cmdTo .tochip');
const no = async (page, id) => Number(await row(page, id).locator('.no').first().innerText()), letter = (page, name) => page.locator('#dashList .hqh', { hasText: name }).locator('b').innerText();
const shot = (page, name) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test('활동 중인 채팅만 나오고 번호도 거기에만 붙는다. 대기 중인 것은 설정에서 켜야 나오고, 찾으면 나온다', async ({ page }) => {
  await open(page); const live = ['pay', 'music', 'notes', permId, mergeId], tabs = page.locator('#hqFilter');
  await expect(page.locator('#dashList .dr')).toHaveCount(5); for (const id of ['docs', 'stale-a']) await expect(row(page, id)).toHaveCount(0); await expect(tabs).toBeHidden(); await expect(page.locator('[data-hqstale]')).toHaveCount(0);
  expect((await Promise.all(live.map(id => no(page, id)))).sort()).toEqual([1, 2, 3, 4, 5]); expect(await page.evaluate(() => Object.keys(DASHDATA.nos).length)).toBe(5); await shot(page, 'live');
  await expect(page.locator('#dashList .hqq [data-n]')).toContainText('alpha-web'); // 활동 중인 채팅이 없는 프로젝트도 새 채팅은 시킬 수 있다
  await page.locator('#hqQ').fill('문서 정리'); await expect(row(page, 'docs')).toBeVisible(); await page.locator('#hqQ').fill('');
  await page.locator('#setBtn').click(); await page.locator('#setTab-brief').click(); const on = n => page.locator(`#restSeg [data-rest="${n}"]`); await expect(on(0)).toHaveAttribute('aria-pressed', 'true'); await on(1).scrollIntoViewIfNeeded(); await shot(page, 'set');
  await on(1).click(); await expect(on(1)).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Escape'); await expect(row(page, 'docs')).toBeVisible(); await expect(tabs).toBeVisible(); await expect(row(page, 'docs').locator('.no')).toHaveText('6');
  await page.reload(); await expect(row(page, 'docs')).toBeVisible(); // 뒤의 시험은 켠 채로 본다
});

test('번호는 프로젝트와 상관없이 하나로 이어지고, 순서가 바뀌거나 새로고침해도 그대로다', async ({ page }) => {
  const errs = watchErrors(page); await open(page);
  await expect(page.locator('#dashList .hqh > b')).toHaveText(['B', 'C', 'D', 'A']); /* 멈춘 것만 있는 프로젝트는 아래로 가도 글자는 그대로다 */ await expect(page.locator('#dashList')).not.toContainText(/\d-\d/);
  await page.locator('[data-hqstale]').click(); await expect(row(page, 'stale-a')).toBeVisible(); await expect(row(page, 'stale-a').locator('.no')).toHaveCount(0); // 접힌 것에는 번호가 없다
  const ids = ['pay', 'docs', 'music', 'notes', permId, mergeId], nos = () => Promise.all(ids.map(id => no(page, id))), was = await nos();
  expect([...was].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  app.appendHistory('docs', { kind: 'ai', id: 'codex', label: 'codex', turn: 2, ts: Date.now(), text: '한 줄 더 고쳤습니다.' }); await refreshNow(page); await expect(row(page, 'docs')).toContainText('한 줄 더 고쳤습니다.');
  expect(await nos()).toEqual(was); await page.reload(); await expect(row(page, 'stale-a')).toBeVisible(); expect(await nos()).toEqual(was); // 펼친 것도 그대로다
  await page.locator('#hqQ').fill(String(was[0])); await expect(page.locator('#dashList .dr')).toHaveCount(1); await expect(row(page, 'pay')).toBeVisible();
  await page.locator('#hqQ').fill('없는 채팅'); await expect(page.locator('#dashList')).toContainText(ko('list.notFoundTitle')); await page.locator('#hqQ').fill('');
  await expect(page.locator('#dashList .hqh', { hasText: 'beta-api' }).locator('.sv')).toHaveAttribute('title', /5173/); await shot(page, 'briefing'); expect(errs).toEqual([]);
});

test('AI가 물은 것이 차례로 나오고, 직접 답하면 마지막 답 전문이 보이고, 번호로 써도 나뉘지 않고 그 채팅에 간다', async ({ page }) => {
  await open(page); const m = ask(page, '결제 오류'); await expect(m).toContainText('번호를 고정할까요?'); await expect(ask(page, '릴리스 노트')).toHaveCount(0); await expect(m).not.toContainText('주문 번호가 바뀌었습니다');
  await expect(page.locator('#hqLogs')).not.toContainText('오래된 문의'); // 한참 멈춘 것은 정하실 것이 아니다
  await m.getByRole('button', { name: ko('hq.answer') }).click(); for (const line of ['원인을 찾았습니다.', '주문 번호가 바뀌었습니다', '재시도가 두 번 갑니다', '번호를 고정할까요?']) await expect(m).toContainText(line);
  expect(await m.getByText('번호를 고정할까요?').count()).toBe(1); await expect(page.locator('#cmdRcv')).toContainText(ko('hq.toTalk', { who: '결제 오류' })); await expect(page.locator('#cmdIn')).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.locator('#cmdRcv')).toContainText(ko('hq.toTalk', { who: ko('mgr.title') })); await expect(page.locator('#hqView')).toBeVisible();
  await m.getByRole('button', { name: ko('hq.answer') }).click(); await page.locator('#cmdIn').fill('1/ 네 고정해\n2/ 재시도는 한 번만'); await expect(page.locator('#cmdTo')).toBeHidden(); await shot(page, 'answer');
  await refreshNow(page); await expect(page.locator('#cmdIn')).toHaveValue('1/ 네 고정해\n2/ 재시도는 한 번만'); await page.keyboard.press('Enter');
  await expect.poll(() => sent('pay')).toEqual(['해 줘', '1/ 네 고정해\n2/ 재시도는 한 번만']); await expect(page.locator('#cmdPlan .plan')).toHaveCount(0); await expect(page.locator('#cmdIn')).toHaveValue('');
  await expect(page.locator('#hqLogs .hfme')).toContainText('재시도는 한 번만'); await expect(page.locator('#hqLogs')).toContainText('번호를 고정할까요?'); await expect(page.locator('#cmdRcv')).toContainText(ko('hq.toTalk', { who: ko('mgr.title') }));
  await expect.poll(() => lastAi('pay')).toBe('했습니다.'); await page.reload(); await page.waitForFunction(() => DASHDATA); await expect(page.locator('#hqLogs .hfme')).toContainText('재시도는 한 번만');
});

test('감독의 제안은 물음 바로 밑에 있고, 누르면 입력칸에 들어가며, 보내야 간다', async ({ page }) => {
  await open(page); const m = ask(page, '배경 음악'); await expect(m).toContainText('네, 2분으로 줄여 주세요'); await expect(m).toContainText('게임 화면이 2분이면 넘어갑니다');
  await m.getByRole('button', { name: ko('hq.useTip') }).click(); await expect(page.locator('#cmdIn')).toHaveValue('네, 2분으로 줄여 주세요'); await expect(page.locator('#cmdRcv')).toContainText(ko('hq.toTalk', { who: '배경 음악' })); expect(sent('music')).toEqual(['해 줘']); await shot(page, 'tip');
  const old = JSON.stringify(app.rootJson('commander.json'));
  await page.locator('#cmdGo').click(); await expect.poll(() => sent('music')).toEqual(['해 줘', '네, 2분으로 줄여 주세요']); await expect(ask(page, '배경 음악').getByRole('button', { name: ko('hq.useTip') })).toHaveCount(0);
  await expect.poll(() => (app.rootJson('commander.json') ?? []).length).toBe(0);
  await expect.poll(() => lastAi('music')).toBe('했습니다.'); app.appendHistory('music', { kind: 'ai', id: 'claude', label: 'claude', turn: 3, ts: Date.now(), text: '여름 곡도 만들었습니다.\n\n가을 곡도 만들까요?' }); writeFileSync(join(app.root, 'commander.json'), old);
  await refreshNow(page); await page.reload(); await expect(ask(page, '가을 곡도')).toBeVisible(); await expect(page.locator('#hqLogs .hftip')).toHaveCount(0); // 앞의 물음에 한 제안은 새 물음에 붙지 않는다
});

test('허락과 합치기는 그 자리에서 바로 된다', async ({ page }) => {
  await open(page); const p = ask(page, '빌드 확인'); await expect(p).toContainText('pnpm build'); await shot(page, 'asks'); expect(lastAi(permId)).toBeUndefined();
  await p.getByRole('button', { name: ko('act.allow'), exact: true }).click(); await expect.poll(() => lastAi(permId), { timeout: 15_000 }).toBe('빌드했습니다.'); await expect(page.locator('#hqLogs .hfn').first()).toBeVisible();
  const g = ask(page, '변경 기록'); await expect(g).toContainText('📝 Docs: 변경 기록 추가'); expect(existsSync(join(app.proj('delta-app'), 'NOTE.md'))).toBe(false);
  await g.getByRole('button', { name: ko('hq.mergeIn') }).click(); await expect.poll(() => existsSync(join(app.proj('delta-app'), 'NOTE.md')), { timeout: 15_000 }).toBe(true); await expect(page.locator('#hqLogs').getByRole('button', { name: ko('hq.mergeIn') })).toHaveCount(0); await shot(page, 'done');
});

test('번호 지시: AI 없이 나뉘고, 받는 곳이 먼저 보이고, 취소하면 아무 데도 안 가고, 확인하면 그 채팅에 간다', async ({ page }) => {
  await open(page); const n = await no(page, 'notes'), d = await no(page, 'docs'), calls = app.aiCalls().length, before = sent('notes'); await expect(page.locator('#cmdGo')).toBeDisabled();
  await page.locator('#cmdIn').fill(`${n}번 커밋해, ${d}/ 다시 봐 줘`); await expect(chips(page)).toHaveCount(2); await expect(chips(page).nth(0)).toContainText('릴리스 노트'); await expect(chips(page).nth(1)).toContainText('문서 정리'); await page.keyboard.press('Enter');
  const item = page.locator('#cmdPlan .pi'); await expect(item).toHaveCount(2); await expect(item.nth(0).locator('input[data-i="0"]')).toHaveValue('커밋해'); await expect(item.nth(0)).toContainText('릴리스 노트'); await expect(page.locator('#cmdPlan')).toBeInViewport(); await shot(page, 'plan');
  expect(app.aiCalls().length).toBe(calls); expect(sent('notes')).toEqual(before);
  await page.locator('#cmdPlan [data-cancel]').click(); await expect(page.locator('#cmdPlan .plan')).toHaveCount(0); await expect(page.locator('#cmdIn')).toHaveValue(`${n}번 커밋해, ${d}/ 다시 봐 줘`); expect(sent('notes')).toEqual(before);
  await page.locator('#cmdIn').fill(`${n}번 커밋해`); await page.keyboard.press('Enter'); await page.locator('#cmdPlan [data-send]').click(); await expect.poll(() => sent('notes')).toEqual([...before, '커밋해']); expect(sent('docs')).toEqual(['해 줘']);
  await expect(page.locator('#hqLogs')).toContainText(koRe('hq.sentAll')); await expect(page.locator('#hqLogs .hfme').last()).toHaveText(`${n}번 커밋해`); await expect(page.locator('#cmdIn')).toHaveValue(''); await expect.poll(() => lastAi('notes'), { timeout: 15_000 }).toBe('했습니다.');
});

test('없는 번호로는 보낼 수 없다', async ({ page }) => {
  await open(page); const calls = app.aiCalls().length; await page.locator('#cmdIn').fill('99/ 전부 지워 줘'); await expect(chips(page)).toHaveClass(/no/); await page.locator('#cmdGo').click();
  await expect(page.locator('#cmdPlan')).toContainText(ko('plan.noTalkNumber', { n: 99 })); await expect(page.locator('#cmdPlan [data-send]')).toBeDisabled(); expect(app.aiCalls().length).toBe(calls);
  await page.locator('#cmdPlan [data-cancel]').click(); await page.locator('#cmdIn').fill('');
});

test('글자로 쓰면 그 프로젝트의 새 채팅으로 간다', async ({ page }) => {
  await open(page); const l = await letter(page, 'alpha-web'); await page.locator('#dashList .hqh', { hasText: 'alpha-web' }).click(); await expect(page.locator('#cmdIn')).toHaveValue(`${l}/ `); await expect(page.locator('#cmdIn')).toBeFocused();
  await page.locator('#cmdIn').pressSequentially('할 일을 정리해 줘'); await expect(chips(page)).toContainText('alpha-web'); await page.keyboard.press('Enter'); await page.locator('#cmdPlan [data-send]').click();
  await expect(page.locator('#hqLogs')).toContainText('할 일을 정리해 줘'); const id = await page.locator('#hqLogs [data-talk]').last().getAttribute('data-talk'); expect(['stale-a', 'pay', 'docs', 'music', 'notes']).not.toContain(id); await expect.poll(() => sent(id)).toEqual(['할 일을 정리해 줘']); expect(sent('stale-a')).toEqual(['해 줘']);
  await refreshNow(page); expect(await no(page, id)).toBe(7); // 새 채팅은 다음 번호
});

test('"3번 끝나면 4번에 …"는 맡겨 둔 일로 남고, 취소할 수 있고, 끝나면 간다', async ({ page }) => {
  app.hold('long'); const long = await make('alpha-web', '긴 작업', '오래 걸리는 일'); await expect.poll(() => app.aiCalls().some(c => c.prompt.includes('오래 걸리는 일'))).toBe(true);
  await open(page); const a = await no(page, long), b = await no(page, 'docs'), c = await no(page, 'notes'), w = page.locator('#hqWaits'), before = sent('notes'); await expect(w).toBeHidden();
  const put = async text => { await page.locator('#cmdIn').fill(text); await page.keyboard.press('Enter'); await page.locator('#cmdPlan [data-send]').click(); await expect(page.locator('#cmdPlan .plan')).toHaveCount(0); await refreshNow(page); };
  await put(`${a}번 끝나면 ${b}번에 이어서 해`); await expect(w).toContainText('긴 작업'); await expect(w).toContainText('이어서 해'); await put(`${a}번 끝나면 ${b}번에 확인해`); await expect(w).toContainText(/이어서 해\s+확인해/); // 또 맡겨도 앞의 것이 남는다
  await put(`${a}번 끝나면 ${c}번에 커밋해`); await expect(w.locator('[data-w]')).toHaveCount(0); await w.locator('[data-waits]').click(); await expect(w.locator('[data-w]')).toHaveCount(2); await shot(page, 'waits');
  await w.locator('[data-w]', { hasText: '커밋해' }).locator('[data-unwait]').click(); await expect(w.locator('[data-w]')).toHaveCount(1); expect(sent('docs')).toEqual(['해 줘']);
  app.release('long'); await expect.poll(() => sent('docs').length, { timeout: 30_000 }).toBe(2); await expect.poll(() => app.aiCalls().some(c => c.prompt.includes('이어서 해') && c.prompt.includes('확인해'))).toBe(true); /* 기록에 적힌 뒤에 AI를 부른다 */ await expect.poll(async () => { await refreshNow(page); return w.isVisible(); }, { timeout: 15_000 }).toBe(false); /* AI가 [[done]]을 적어야 대기가 끝난다 */ expect(sent('notes')).toEqual(before);
});

test('채팅을 열면 오른쪽에 열리고, 닫으면 쓰던 지시가 남은 감독과의 대화로 돌아온다', async ({ page }) => {
  await open(page); await page.locator('#cmdIn').fill('1/ 린트'); await row(page, 'docs').click(); await expect(page.locator('#chat')).toBeVisible(); await expect(page.locator('#log')).toContainText('문서를 모두 정리했습니다.'); await expect(page.locator('#hqView')).toBeHidden(); await expect(row(page, 'docs')).toHaveClass(/sel/); await expect(page.locator('#dashList .hqh > b').first()).toHaveText(/^[A-D]$/);
  await page.locator('#log').click(); await page.keyboard.press('k'); await expect(row(page, 'docs')).not.toHaveClass(/sel/); await expect(page.locator('#dashList .dr.sel')).toHaveCount(1);
  await page.locator('#hqFilter [data-hf="live"]').click(); await expect(page.locator('#chat')).toBeVisible(); await page.locator('#hqFilter [data-hf="all"]').click();
  await page.locator('#chat [data-pane-close]').click(); await expect(page.locator('#hqView')).toBeVisible(); await expect(page.locator('#cmdIn')).toHaveValue('1/ 린트');
  await row(page, 'docs').click(); await page.locator('#mgrRow button').click(); await expect(page.locator('#hqView')).toBeVisible(); await page.reload(); await expect(page.locator('#cmdIn')).toHaveValue('1/ 린트'); await page.locator('#cmdIn').fill('');
});

test('요약: 누르면 AI를 부르지 않고 무엇이 들어가는지 보여 주고, 빼거나 더한 것만 받는다', async ({ page }) => {
  app.rules([{ tool: 'claude', match: promptPart('briefing'), reply: '{"items":[{"n":1,"line":"정리한 한 줄","ask":true,"draft":"응 그렇게 해"}]}' }]);
  const asked = () => app.aiCalls().filter(c => c.prompt.includes(promptPart('briefing'))), dlg = page.locator('#briefDlg'), box = dlg.locator('input[type=checkbox]');
  expect((await page.request.post(app.url + '/api/briefing', { data: {}, headers: { origin: app.url } })).ok()).toBe(false);
  await open(page); await page.locator('#hqBrief').click(); await expect(box.first()).toBeVisible(); expect(await box.count()).toBeGreaterThan(1); await expect(page.locator('#briefSum')).toContainText(/\d/); await shot(page, 'pick');
  for (const x of await dlg.locator('input:checked').all().then(l => l.reverse())) await x.uncheck();
  await expect(page.locator('#briefGo')).toBeDisabled(); await box.last().check(); const id = await box.last().inputValue(); expect(asked()).toHaveLength(0);
  await page.locator('#briefGo').click(); await expect(dlg.locator('.bd')).toHaveCount(1, { timeout: 15_000 }); await expect(dlg.locator('.bd')).toContainText('정리한 한 줄'); await expect(dlg.locator('.bd')).toContainText('응 그렇게 해'); expect(asked()).toHaveLength(1);
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('#briefGo').click(); await expect(box.first()).toBeVisible(); await expect(dlg.locator(`label:has(input[value="${id}"])`)).toContainText(ko('brief.saved'));
  expect(await overflowX(page)).toBe(0); await page.keyboard.press('Escape'); await expect(dlg).toBeHidden(); expect(asked()).toHaveLength(1);
});

test('폰: 목록 → 감독 → 채팅 → 뒤로가 되고 넘치지 않는다', async ({ page }) => {
  app.appendHistory('music', { kind: 'ai', id: 'claude', label: 'claude', turn: 9, ts: Date.now(), text: '가을 곡도 만들었습니다.\n\n겨울 곡도 만들까요?' }); await page.setViewportSize({ width: 390, height: 844 }); await open(page); await refreshNow(page); await expect(page.locator('#hqLogs')).toContainText('겨울 곡도 만들까요?'); await expect(page.locator('#list')).toBeVisible(); await shot(page, 'phone-list'); await page.locator('#mgrRow button').click(); await expect(page.locator('#cmdIn')).toBeInViewport(); await expect(page.locator('#list')).not.toBeInViewport(); await expect(page.locator('#hqLogs [data-fa=pick]').first()).toBeInViewport();
  await page.locator('#cmdIn').fill(`${await page.evaluate(() => DASHDATA.nos.docs)}/ 커밋해 88/ 확인`); await expect(chips(page)).toHaveCount(2); expect(await overflowX(page)).toBe(0); await shot(page, 'phone-manager'); await page.locator('#cmdIn').fill('');
  await page.locator('#mgrShow').click(); await expect(page.locator('#mgrMenu')).toBeInViewport({ ratio: 1 }); await shot(page, 'phone-menu'); await page.locator('#mgrShow').click();
  await page.locator('#hqBack').click(); await expect(page.locator('#dashList')).toBeInViewport(); await row(page, 'docs').click(); await expect(page.locator('#input')).toBeInViewport(); await page.locator('#back').click(); await expect(row(page, 'docs')).toBeInViewport(); expect(await overflowX(page)).toBe(0);
});

test('켜진 서버: 포트를 연 프로세스가 그 프로젝트의 서버로 보인다 (목록 표시까지)', async ({ page }) => {
  await open(page); await expect(page.locator('#projects [data-p="beta-api"] .up')).toHaveCount(1); await expect(page.locator('#projects [data-p="alpha-web"] .up')).toHaveCount(0);
  await page.locator('#filters [data-f="servers"]').click(); await expect(page.locator('#listTitle')).toHaveText(ko('nav.servers')); const r = page.locator('#dashList .dr.srv'); await expect(r).toHaveCount(1); await expect(r).toHaveClass(/\bon\b/); await expect(r).toContainText('5173'); await expect(r).toContainText('beta-api'); expect(app.calls('lsof').length).toBeGreaterThan(0);
});
