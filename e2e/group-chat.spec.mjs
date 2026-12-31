// 그룹 채팅 화면과 서버: 작업 폴더를 정하고 AI를 초대해 만들거나, 1:1 채팅에서 초대해 분기한다. 모두 읽고 할 말 있는 AI만 답하고 @로 부른다.
//   위쪽 토큰 단추 = 사용량 칸, 참가자 단추 = 대화상대 칸. 원래 채팅은 바뀌지 않는다
import { test, expect } from '@playwright/test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app, cwd;
const AI = { claude: 'Claude', codex: 'Codex' };
const SIZES = [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]];
// [id, cli, 제목, 답] · 크기마다 따로 분기한다
const CHATS = [['alarm-1440', 'claude', '알림 만들기 넓게', '알림 화면을 만들고 있습니다.'], ['alarm-390', 'claude', '알림 만들기 좁게', '알림 화면을 만들고 있습니다.'],
  ['use-claude', 'claude', '화분 이미지', '이미지를 줄였습니다.'], ['use-codex', 'codex', '계절 자료 정리', '화분 24종을 정리했습니다.']];
test.beforeAll(async () => {
  app = await launch({ projects: ['garden'], seed(a) {
    cwd = a.proj('garden');
    CHATS.forEach(([id, cli, title, text], i) => a.seedRoom(id, { title, cwd, members: [{ id: cli, cli, label: AI[cli], sessionId: id.startsWith('alarm') ? `orig-${id}` : null }], history: [{ kind: 'user', ts: ago(900_000 + i * 60_000), text: `${title} 해 줘` }, { kind: 'ai', id: cli, cli, label: AI[cli], turn: 1, ts: ago(840_000 + i * 60_000), text, usage: { input: 1200, output: 340 } }], seen: Date.now() }));
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const say = async (page, text) => { await page.locator('#input').fill(text); await page.locator('#send').click(); };
const shot = (page, name) => process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}/group-${name}.png` }) : null;
const openChat = async (page, id) => { await page.evaluate(x => open(x), id); await expect(page.locator('#title')).toContainText(CHATS.find(c => c[0] === id)[2]); };
const idle = page => expect(page.locator('#stop')).toBeHidden({ timeout: 12_000 });
const post = async (path, body) => { const r = await fetch(`${app.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };

for (const [s, size] of SIZES) test(`새 그룹 채팅: 폴더를 정하고 AI를 초대해 만들고, 모두 읽고, @로 부른다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size);
  app.rules([
    { tool: 'codex', match: '두 번 보내면', reply: '여름에는 두 번이 필요한 화분이 있습니다.' },
    { tool: 'claude', match: '두 번 보내면', reply: '[[pass]]' },
    { tool: 'agy', match: '두 번 보내면', hold: `hold-${s}`, reply: '아침 한 번이면 충분해 보입니다.' },
    { tool: 'claude', match: '문구는 누가', reply: '화분마다 횟수를 고르게 하겠습니다. @Antigravity 버튼 문구를 어떻게 쓸까요?' },
    { tool: 'agy', match: '버튼 문구를 어떻게', reply: '`하루 한 번` / `하루 두 번`이 좋습니다.' },
  ]);
  app.hold(`hold-${s}`);
  const chips = page.locator('#seatChips [data-seat]'), pick = page.locator('.mp');
  const openAdd = async () => { await page.locator('#addSeatBtn').click(); await expect(pick).toBeVisible(); };
  await gotoApp(page, app); await page.evaluate(() => openNew('', 'solo'));
  await page.locator('#modeSeg [data-mode="group"]').click();
  await expect(chips).toHaveCount(2); await expect(page.locator('#guestList')).toHaveCount(0); await expect(page.locator('#seatChips .chair-chip')).toHaveCount(0); await expect(page.locator('#styles')).toBeHidden();
  await expect(page.locator('#addSeatBtn')).toBeVisible();
  // + 모델 추가에서 연속으로 모델·노력 수준을 고르면 상단에 하나씩 쌓이고 닫기로 닫는다
  await openAdd();
  await pick.getByRole('tab', { name: 'Claude' }).click();
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await pick.getByRole('radio', { name: ko('effort.xhigh') }).click();
  await expect(chips).toHaveCount(3);
  await expect(chips.nth(2)).toContainText('Opus'); await expect(chips.nth(2)).toContainText(ko('effort.xhigh'));
  await expect(pick).toBeVisible(); // 추가해도 닫기 전까지 열려 있다
  await pick.locator('[data-close]').click(); await expect(pick).toHaveCount(0);
  // x 버튼으로 개별 제거 가능, 2명 미만이면 시작 비활성
  await page.locator('#seatChips .gchip-rm').nth(2).click(); await expect(chips).toHaveCount(2);
  await page.locator('#seatChips .gchip-rm').nth(1).click(); await expect(chips).toHaveCount(1);
  await expect(page.locator('#create')).toBeDisabled();
  // 모두 빼서 0명이어도 다른 종류로 넘어간다
  for (const [mode, n] of [['solo', 0], ['debate', 2]]) {
    await page.locator('#seatChips .gchip-rm').first().click(); if (mode === 'debate') await page.locator('#seatChips .gchip-rm').first().click(); await expect(chips).toHaveCount(0);
    const tab = page.locator(`#modeSeg [data-mode="${mode}"]`); await tab.click(); await expect(tab).toHaveAttribute('aria-selected', 'true'); await expect(chips).toHaveCount(n); if (!n) await expect(page.locator('#seatBtn0')).toBeVisible();
    await page.locator('#modeSeg [data-mode="group"]').click(); await expect(chips).toHaveCount(2);
  }
  await page.evaluate(() => openNew('', 'solo')); await page.locator('#modeSeg [data-mode="group"]').click(); await expect(chips).toHaveCount(2);
  await openAdd();
  await pick.getByRole('tab', { name: 'Antigravity' }).click();
  await pick.locator('.mp-m').first().click();
  await pick.locator('[data-close]').click();
  await expect(chips).toContainText(['Claude', 'Codex', 'Antigravity']);
  await page.evaluate(() => setCwd('')); await expect(page.locator('#create')).toBeDisabled(); await expect(page.locator('#whoNote')).toContainText(koRe('err.groupNeedsCwd'));
  await page.evaluate(p => setCwd(p), cwd); await expect(page.locator('#create')).toBeEnabled(); await expect(page.locator('#whoNote')).toHaveText(ko('new.noteGroup')); await shot(page, `new-${s}`);
  await page.locator('#newForm [name="text"]').fill('물 주기 알림을 하루에 두 번 보내면 귀찮을까?'); await page.locator('#create').click();
  const log = page.locator('#log');
  await expect(log).toContainText('여름에는 두 번이 필요한', { timeout: 12_000 }); await expect(log.locator('.passln')).toHaveText(ko('grp.passed', { names: 'Claude' }), { timeout: 12_000 });
  await expect(page.locator('#typing')).toHaveText(ko('grp.reading', { name: 'Antigravity' }), { timeout: 12_000 }); app.release(`hold-${s}`);
  await expect(log).toContainText('아침 한 번이면', { timeout: 12_000 }); await idle(page);
  await expect(log.locator('.forked')).toHaveCount(0);
  // @: 이름을 고르고, 부른 AI만 답하고, AI가 부른 AI가 이어서 답한다
  const n = app.aiCalls().length; await page.locator('#input').pressSequentially('@Cla'); await expect(page.locator('#slash .sl')).toHaveCount(1); await shot(page, `call-${s}`);
  await page.locator('#input').press('Enter'); await expect(page.locator('#input')).toHaveValue('@Claude '); await page.locator('#input').pressSequentially('그럼 문구는 누가 정해?'); await page.locator('#send').click();
  await expect(log).toContainText('하루 두 번이 좋습니다', { timeout: 12_000 }); await idle(page); expect(app.aiCalls().slice(n).map(c => c.tool)).toEqual(['claude', 'agy']);
  await expect(log.locator('b.at')).toHaveText(['@Claude', '@Antigravity']); await shot(page, `talk-${s}`);
  await expect(page.locator('#peopleBtn .cnt')).toHaveText(ko('grp.count', { n: 4 }));
  if (s === '1440') { await page.evaluate(() => { FILTER = 'active'; renderDash(); }); await expect(page.locator('#dashList .dr', { hasText: '물 주기 알림' }).first()).toContainText(ko('new.modeGroup')); await shot(page, `list-${s}`); }
  expect((await (await fetch(`${app.url}/api/search?q=&mode=debate`)).json()).total).toBe(0);
});

for (const [s, size] of SIZES) test(`1:1 채팅에서 초대하면 분기한 그룹 채팅이 열리고, 거기서 더 초대하면 그 방에 들어온다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size); const id = `alarm-${s}`, title = CHATS.find(c => c[0] === id)[2], before = [app.history(id), app.state(id)], rooms = app.roomIds().length;
  app.rules([{ reply: '[[pass]]', match: '다들 어때' }, { tool: 'codex', match: '이어서 봐', reply: '앞 대화를 읽었습니다.' }]);
  await gotoApp(page, app); await openChat(page, id);
  await page.locator('#peopleBtn').click(); await expect(page.locator('#people')).toHaveClass(/open/); await expect(page.locator('#inviteNote')).toContainText(koRe('grp.inviteNote'));
  const pick = page.locator('.mp');
  await page.locator('#inviteBtn').click(); await expect(pick).toBeVisible();
  await pick.getByRole('tab', { name: 'Codex' }).click();
  await pick.locator('.mp-m').first().click();
  await expect(page.locator('#title')).toContainText(ko('grp.branchTitle', { title })); await expect(page.locator('#log')).toContainText(ko('grp.branched', { title }));
  await expect(page.locator('#log [data-chatgo]')).toHaveText(ko('grp.openChat')); expect(app.roomIds().length).toBe(rooms + 1);
  if (s === '390') { await expect(page.locator('#people')).not.toHaveClass(/open/); await expect(page.locator('#log')).toBeInViewport(); }
  await shot(page, `branch-${s}`);
  const group = app.roomIds().find(x => app.state(x).split?.room === id), n = app.aiCalls().length;
  await say(page, '@Codex 이어서 봐'); await expect(page.locator('#log')).toContainText('앞 대화를 읽었습니다.', { timeout: 12_000 }); await idle(page);
  expect(app.aiCalls()[n].prompt).toContain(`${title} 해 줘`);
  // 원래 AI는 원래 세션을 분기해 켠다
  await say(page, '다들 어때'); await expect(page.locator('#log .passln')).toBeVisible({ timeout: 12_000 }); await idle(page);
  const forks = app.calls('claude').filter(c => c.op === 'turn' && c.args.includes(`orig-${id}`)); expect(forks.length).toBe(1); expect(forks[0].args).toContain('--fork-session'); expect(forks[0].args.join(' ')).toContain('--permission-mode default');
  // 더 초대: 새 방 없이 이 방에 들어온다. 선택창은 닫기 전까지 열려 있고 둘이 될 때까지 내보낸다
  if (!(await page.locator('#people').getAttribute('class'))?.includes('open')) await page.locator('#peopleBtn').click();
  await page.locator('#inviteBtn').click(); await expect(pick).toBeVisible();
  await pick.getByRole('tab', { name: 'Claude' }).click();
  await pick.locator('.mp-m', { hasText: 'Opus' }).click();
  await expect(page.locator('#inRoom .person')).toHaveCount(3); await expect(page.locator('#inRoom')).toContainText('Claude 2');
  await expect(pick).toBeVisible();
  await pick.locator('[data-close]').click(); await expect(pick).toHaveCount(0);
  expect(app.roomIds().length).toBe(rooms + 1); expect(app.state(group).members.length).toBe(3); await shot(page, `people-${s}`);
  await page.locator('#inRoom [data-leave]').last().click(); await expect(page.locator('#inRoom .person')).toHaveCount(2); await expect(page.locator('#inRoom [data-leave]')).toHaveCount(0);
  await page.locator('#closePeople').click();
  expect([app.history(id), app.state(id)]).toEqual(before);
});

test('서버: 폴더·AI 둘이 없으면 그룹 채팅을 만들지 않고, 코치는 분기하지 않는다. 토론에 초대하면 분기하지 않는다', async () => {
  const two = [{ cli: 'claude' }, { cli: 'codex' }], count = app.roomIds().length;
  for (const [why, body] of [['폴더 없음', { seats: two }], ['빈 폴더', { seats: two, cwd: '  ' }], ['없는 폴더', { seats: two, cwd: join(cwd, 'nope') }], ['홈 밖', { seats: two, cwd: '/etc' }], ['AI 하나', { seats: [{ cli: 'claude' }], cwd }], ['AI 없음', { cwd }], ['모르는 AI', { seats: [{ cli: 'claude' }, { cli: 'gpt-clone' }], cwd }]]) {
    const r = await post('/api/rooms', { mode: 'group', text: '가면 안 되는 말', ...body }); expect(r.status, why).toBe(400); expect(r.json.error, why).toBeTruthy();
  }
  expect(app.roomIds().length).toBe(count);
  app.seedRoom('coach-room', { title: '코치', cwd, state: { coach: 'garden' } }); app.seedRoom('debate-room', { title: '색 토론', mode: 'debate', cwd, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }] });
  expect((await post('/api/rooms/coach-room/join', { who: 'codex' })).status).toBe(400);
  const n = app.roomIds().length, r = await post('/api/rooms/debate-room/join', { who: 'codex' }); expect([r.status, r.json]).toEqual([200, { ok: true }]); expect(app.roomIds().length).toBe(n);
});

test('위쪽 단추 둘은 다른 것을 연다: 토큰 = 사용량, 참가자 = 대화상대. 같은 단추는 닫고 다른 단추는 바꾼다', async ({ page }) => {
  await gotoApp(page, app); await openChat(page, 'use-claude');
  const panel = page.locator('#people'), tokBtn = page.locator('#tokOpen'), ppl = page.locator('#peopleBtn');
  const shows = async (view, head) => { await expect(panel).toHaveClass(/open/); await expect(page.locator('#sideH')).toHaveText(head); await expect(page.locator(view === 'use' ? '#usePane' : '#whoPane')).toBeVisible(); await expect(page.locator(view === 'use' ? '#whoPane' : '#usePane')).toBeHidden(); await expect(tokBtn).toHaveAttribute('aria-expanded', String(view === 'use')); await expect(ppl).toHaveAttribute('aria-expanded', String(view === 'who')); };
  await tokBtn.click(); await shows('use', ko('use.title')); await expect(page.locator('#usage tr')).toHaveText([/1,200.*340/s]);
  const sub = page.locator('#subUse'); await expect(sub.locator('.ring')).toHaveCount(2); await expect(sub).toContainText(ko('use.sub')); await expect(sub).toContainText('35%'); await expect(sub).toContainText('88%'); await shot(page, 'use');
  await ppl.click(); await shows('who', ko('chat.people')); await expect(page.locator('#inRoom .person')).toHaveCount(1);
  await ppl.click(); await expect(panel).not.toHaveClass(/open/); await expect(ppl).toHaveAttribute('aria-expanded', 'false');
  await tokBtn.click(); await shows('use', ko('use.title')); await tokBtn.click(); await expect(panel).not.toHaveClass(/open/); await expect(tokBtn).toHaveAttribute('aria-expanded', 'false');
  await ppl.click(); await tokBtn.click(); await shows('use', ko('use.title')); await page.locator('#closePeople').click(); await expect(panel).not.toHaveClass(/open/); await expect(tokBtn).toHaveAttribute('aria-expanded', 'false');
});

for (const [why, id, down] of [['이 AI의 한도를 못 읽음', 'use-codex', false], ['요청이 끊김', 'use-claude', true]]) test(`구독 사용량을 못 읽어도 토큰 표는 보이고 화면이 깨지지 않는다: ${why}`, async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.setViewportSize(SIZES[1][1]); if (down) await page.route('**/api/usage*', r => r.abort());
  await gotoApp(page, app); await openChat(page, id); await page.locator('#tokOpen').click();
  await expect(page.locator('#subUse')).toContainText(koRe('use.failed'), { timeout: 12_000 }); await expect(page.locator('#usage tr').first()).toContainText(ko('tok.nowTitle'));
  await page.locator('#closePeople').click(); await page.locator('#peopleBtn').click(); await expect(page.locator('#inRoom .person')).toHaveCount(1); expect(errors).toEqual([]);
});

for (const [s, size] of SIZES) test(`분기한 방의 \`원래 채팅 열기\`를 누르면 원래 채팅이 열린다 (${s})`, async ({ page }) => {
  await page.setViewportSize(size); const split = `open-split-${s}`, title = CHATS[2][2];
  app.seedRoom(split, { title: `${title} · 그룹 채팅`, mode: 'group', cwd, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }], history: [{ kind: 'system', event: 'branched', ts: ago(1000), text: '분기했습니다' }], state: { split: { room: 'use-claude', title, at: ago(1000) } } });
  await gotoApp(page, app); await page.evaluate(x => open(x), split);
  await page.locator('#log [data-chatgo]').click();
  await expect(page.locator('#log')).toContainText('이미지를 줄였습니다.'); await expect(page.locator('#title')).not.toContainText(ko('new.modeGroup'));
});

// 읽은 채팅은 오래되거나 최근 12개에서 밀리면 대시보드 목록에서 빠진다
test('원래 채팅이 목록에서 빠질 만큼 오래돼도 `원래 채팅 열기`가 보인다', async ({ page }) => {
  app.seedRoom('old-origin', { title: '오래된 채팅', cwd, history: [{ kind: 'user', ts: ago(30 * 864e5), text: '예전 말' }], seen: Date.now() });
  rmSync(join(app.root, '.index', 'old-origin')); // lib/dashboard.mjs가 7일 지난 읽은 방의 표시를 지운 것과 같다
  app.seedRoom('old-split', { title: '오래된 채팅 · 그룹 채팅', mode: 'group', cwd, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }], history: [{ kind: 'system', event: 'branched', ts: ago(1000), text: '분기했습니다' }], state: { split: { room: 'old-origin', title: '오래된 채팅', at: ago(1000) } } });
  await gotoApp(page, app); await page.evaluate(() => open('old-split')); await expect(page.locator('#log')).toContainText('분기했습니다');
  await expect(page.locator('#log [data-chatgo]')).toBeVisible({ timeout: 3000 });
});
