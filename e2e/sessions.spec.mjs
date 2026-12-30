// 열린 세션(터미널에서 켠 AI): 대화 보기, 답장, 기다리는 말, 읽기 전용, 세션 끝내기.
// 세션은 지어낸 것이다: 가짜 tmux(e2e/_server.mjs)의 칸 + 임시 폴더의 Claude Code 기록 + 테스트가 띄운 더미 프로세스. 사용자의 tmux·~/.claude에는 닿지 않는다.
import { test, expect } from '@playwright/test';
import { launch, gotoApp, openProject, refreshNow, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app;
const S = {}; // 세션들 { pid, id, cwd, name, pane }
const LONG_ANSWER = [
  '로그인 폼 검증을 세 군데 고쳤습니다.',
  ...Array.from({ length: 24 }, (_, i) => `${i + 1}. 항목 ${i + 1}: 입력값 ${i + 1}번 규칙을 서버와 같은 정규식으로 맞췄습니다. 실패하면 칸 아래에 이유를 한 줄로 보여 줍니다.`),
  '```js\nexport const isEmail = v => /^[^@\\s]+@[^@\\s]+$/.test(v);\n```',
  '마지막 줄: 비밀번호 확인 칸은 그대로 뒀습니다. 이대로 커밋할까요?',
].join('\n\n');
const panes = () => Object.values(S).filter(s => s.pane).map(s => ({ paneId: s.pane, session: s.tmux, pid: s.pid, cwd: s.cwd, title: '', screen: `⏺ ${s.name} 화면` }));
const tmuxOps = pane => app.calls('tmux').filter(c => c.op && c.pane === pane).map(c => c.op === 'paste' ? `paste:${c.text}` : c.op === 'key' ? `key:${c.key}` : c.op);
const openSession = async (page, s) => {
  await gotoApp(page, app);
  await page.locator('#projects [data-p="alpha-web"]').click({ position: { x: 22, y: 16 } }); // 줄 가운데에는 '새 채팅(+)' 버튼이 올 수 있어서 앞쪽을 누른다
  await page.locator(`#dashList .dr[data-agent="${s.pane ? `tmux:${s.pane}` : `cc:${s.id}`}"]`).click();
  await expect(page.locator('#agentView')).toBeVisible();
  await expect(page.locator('#agentTitle .ht')).toHaveText(s.name);
};

test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], sessions: true, seed(app) {
    const cwd = app.proj('alpha-web');
    const add = (key, id, name, pane, status, turns) => {
      const pid = app.dummy('claude');
      S[key] = { pid, id, cwd, name, pane, tmux: `work-${key}` };
      app.claudeSession({ pid, id, cwd, name, status, turns });
    };
    add('reply', 'sess-reply-0001', '로그인 폼 검증 수정', '%1', 'idle', [
      { role: 'user', text: '로그인 폼 검증을 서버 규칙과 맞춰줘', ts: ago(600_000) },
      { role: 'think', text: '먼저 서버 쪽 정규식을 확인해야 한다.', ts: ago(590_000) },
      { role: 'think', text: '클라이언트 검증 함수 세 개를 고친다.', ts: ago(580_000) },
      { role: 'ai', text: LONG_ANSWER, ts: ago(570_000) },
    ]);
    add('busy', 'sess-busy-0002', '이미지 압축 스크립트', '%2', 'busy', [
      { role: 'user', text: '이미지 압축 스크립트를 만들어줘', ts: ago(120_000) },
      { role: 'ai', text: '폴더를 훑는 중입니다.', ts: ago(110_000) },
    ]);
    add('close', 'sess-close-0003', '끝낼 세션', '%3', 'idle', [
      { role: 'user', text: '린트 돌려줘', ts: ago(900_000) }, { role: 'ai', text: '린트 통과했습니다.', ts: ago(890_000) },
    ]);
    add('view', 'sess-view-0004', '터미널 밖에서 켠 세션', null, 'idle', [
      { role: 'user', text: '의존성 버전 알려줘', ts: ago(300_000) }, { role: 'tool', name: 'Read', input: { file_path: '/w/package.json' }, ts: ago(299_000) }, { role: 'think', text: '목록을 확인한다.', ts: ago(298_000) },
      { role: 'tool', name: 'Bash', input: { command: 'pnpm outdated' }, ts: ago(296_000) }, { role: 'ai', text: '의존성은 모두 최신입니다.', ts: ago(235_000), end: true },
    ]);
    app.fakeState('tmux.json', { panes: panes() });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

test('답장하는 곳에 그 AI의 마지막 답 전문이 같이 보인다 (긴 답도 줄이지 않는다)', async ({ page }) => {
  // [Inv] AGENTS.md 품질·안전: "답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다"
  await openSession(page, S.reply);
  const last = page.locator('#agentBody .turn:not(.mine) .text').last();
  await expect(last).toContainText('로그인 폼 검증을 세 군데 고쳤습니다.');
  for (let i = 1; i <= 24; i++) await expect(last).toContainText(`항목 ${i}: 입력값 ${i}번 규칙`); // 중간이 잘리지 않는다
  await expect(last.locator('pre')).toContainText('export const isEmail');
  await expect(last).toContainText('마지막 줄: 비밀번호 확인 칸은 그대로 뒀습니다. 이대로 커밋할까요?');
  await expect(last).not.toContainText('…');
  // 답의 끝과 답장 칸이 한 화면에 있다 (열면 맨 아래를 보여 준다)
  await expect(last.locator('p').last()).toBeInViewport();
  await expect(page.locator('#agentIn')).toBeInViewport();
  await expect(page.locator('#agentIn')).toBeEnabled();
  await expect(page.locator('#agentIn')).toBeFocused();
  // 내가 시킨 말도 같이 보인다
  await expect(page.locator('#agentBody .turn.mine')).toContainText('로그인 폼 검증을 서버 규칙과 맞춰줘');
  // 5초 갱신 뒤에도 전문과 위치가 그대로다
  await refreshNow(page);
  await expect(last.locator('p').last()).toBeInViewport();
  // 코드블록의 복사 버튼은 그 안의 글만 복사한다
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await last.locator('[data-copycode]').first().click(); await expect(last.locator('[data-copycode]').first()).toHaveClass(/done/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await last.locator('pre').first().textContent()).replace(/\n$/, ''));
});

test('열린 세션의 답은 라이카오 채팅과 같은 모양이다: 로고와 이름은 AI가 말을 시작할 때 한 번, 생각과 답은 같은 줄에 맞는다', async ({ page }) => {
  await openSession(page, S.reply); const t = page.locator('#turns .turn.m');
  await expect(t).toHaveCount(2); await expect(t.locator('.gut .av')).toHaveCount(1); await expect(t.first()).toContainText('Claude'); await expect(t.first().locator('details.think')).toHaveCount(1); await expect(t.locator('.head')).toHaveCount(1);
  const x = l => l.evaluate(e => Math.round(e.getBoundingClientRect().left)); expect(await x(t.first().locator('.think'))).toBe(await x(t.last().locator('.text')));
  await page.locator('#agentBody').evaluate(e => { e.scrollTop = 0; }); await page.screenshot({ path: test.info().outputPath('session.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('#agentBody').evaluate(e => { e.scrollTop = 0; }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: test.info().outputPath('session-phone.png') });
});

test('AI의 생각은 접혀 있고, 펼친 것은 갱신해도 펼쳐진 채다', async ({ page }) => {
  // [ST] README "열린 세션": 생각은 접어서 보여 준다. 접힘 → 펼침 → (갱신) 펼침 유지
  await openSession(page, S.reply);
  const think = page.locator('#agentBody details.think');
  await expect(think).toHaveCount(1); // 이어진 생각 둘은 한 묶음
  await expect(think.locator('summary')).toContainText(ko('agent.thinkCount', { n: '2' }));
  await expect(think).not.toHaveAttribute('open', '');
  await expect(think.locator('p').first()).toBeHidden();
  await think.locator('summary').click();
  await expect(think.locator('p').first()).toHaveText('먼저 서버 쪽 정규식을 확인해야 한다.');
  // 새 말이 와서 대화를 다시 그려도 펼친 채다
  app.claudeTurn(S.reply, { role: 'user', text: '터미널에서 직접 친 말' });
  await refreshNow(page);
  await expect(page.locator('#agentBody .turn.mine').last()).toContainText('터미널에서 직접 친 말');
  await expect(page.locator('#agentBody details.think')).toHaveAttribute('open', '');
});

test('한 일과 걸린 시간: 채널처럼 접혀 있고, 이름 옆에 그 차례에 걸린 시간이 적힌다', async ({ page }) => {
  await openSession(page, S.view); const f = page.locator('#agentBody details.think');
  await expect(f).toHaveCount(1); await expect(f.locator('> summary')).toContainText(`${ko('step.did', { n: '2' })} · ${ko('agent.thinkCount', { n: '1' })}`); await expect(f.locator('> summary')).toContainText(`${ko('step.run')} pnpm outdated`);
  await expect(page.locator('#turns .took')).toHaveText([`${ko('time.min', { n: '1' })} ${ko('time.sec', { n: '5' })}`]);
  await f.locator('> summary').click(); await expect(f.locator('.st')).toHaveText([/package\.json/, /pnpm outdated/]);
  await page.screenshot({ path: test.info().outputPath('did.png') });
});

test('답장: 쉬는 세션에는 그 tmux 칸에 붙여 넣고 Enter를 보낸다', async ({ page }) => {
  // [L1·EP][Seq] README "열린 세션에 답장": 붙여 넣기 → Enter 순서, 다른 칸에는 가지 않는다
  await openSession(page, S.reply);
  await page.locator('#agentIn').fill('응, 커밋해줘\n메시지는 한 줄로');
  await expect(page.locator('#agentSend')).toBeEnabled();
  await page.locator('#agentIn').press('Shift+Enter'); // Shift+Enter는 줄만 바꾼다
  expect(tmuxOps('%1')).toEqual([]);
  await page.locator('#agentIn').press('Enter');

  await expect(page.locator('#agentHint')).toHaveText(ko('agent.sent'));
  await expect(page.locator('#agentIn')).toHaveValue('');
  // 화면 글자: README는 "○○가 답하는 중…"
  await expect(page.locator('#agentBody .replying')).toHaveText(ko('agent.replyingBy', { who: 'Claude' }));
  await expect.poll(() => tmuxOps('%1')).toEqual(['paste:응, 커밋해줘\n메시지는 한 줄로', 'key:Enter']);
  expect(tmuxOps('%2')).toEqual([]);
  expect(tmuxOps('%3')).toEqual([]);
  expect(app.rootJson('queue.json', {})[`tmux:%1`]?.items ?? []).toEqual([]); // 대기열을 거치지 않았다
  expect(app.aiCalls()).toEqual([]); // 열린 세션에 보내는 일은 AI CLI를 새로 띄우지 않는다

  // 그 세션이 답하면 대화에 이어 붙고 "답하는 중"이 사라진다
  app.claudeTurn(S.reply, { role: 'user', text: '응, 커밋해줘\n메시지는 한 줄로' });
  app.claudeTurn(S.reply, { role: 'ai', text: '커밋했습니다: 로그인 폼 검증 맞춤' });
  await refreshNow(page);
  await expect(page.locator('#agentBody .turn:not(.mine) .text').last()).toHaveText('커밋했습니다: 로그인 폼 검증 맞춤');
  await expect(page.locator('#agentBody .replying')).toHaveCount(0);
});

test('일하는 중은 활동 중 칸에서 새 답 아래에 놓이고, 일이 끝나면 열어 두었어도 일하는 중 표시가 바로 빠진다', async ({ page }) => {
  await gotoApp(page, app);
  await page.locator('#filters [data-f="active"]').click();
  const at = s => page.locator(`#dashList .dr[data-agent="tmux:${s.pane}"]`), live = page.locator('#actSeg [data-act-view="live"]');
  const until = (s, st, on) => { app.claudeStatus(s, st); return expect(async () => { await refreshNow(page); await expect(at(s)).toHaveClass(on ? /working/ : /waiting/, { timeout: 300 }); }).toPass(); };
  const n = await page.locator('#listCount').textContent();
  await until(S.reply, 'busy', true);
  await expect(at(S.reply)).toContainText(ko('status.working'));
  const groups = await page.locator('#dashList [data-act-group]').evaluateAll(l => l.map(e => e.dataset.actGroup)); expect(groups).toEqual(['live', 'waiting'].filter(k => groups.includes(k))); expect(groups).toContain('live');
  await at(S.close).click(); await refreshNow(page);
  await expect(at(S.reply)).toBeVisible(); // 다른 대화를 열어도 그대로 있다
  await expect(page.locator('#listCount')).toHaveText(n);
  await live.click();
  const order = await page.locator('#dashList .dr').evaluateAll(l => l.map(e => e.classList.contains('working'))); expect(order).toEqual([...order].sort()); expect(order).toContain(true); // 새 답이 먼저, 일하는 중이 그 아래
  await at(S.reply).click();
  app.claudeStatus(S.reply, 'idle'); await expect(async () => { await refreshNow(page); await expect(page.locator(`#dashList .dr.working[data-agent="tmux:${S.reply.pane}"]`)).toHaveCount(0, { timeout: 300 }); }).toPass();
  await expect(page.locator('#agentView')).toBeVisible(); // 대화 화면은 그대로다
  await page.locator('#actSeg [data-act-view="all"]').click();
});

test('열린 세션도 제목을 바꿀 수 있다 (lycao에서 보이는 이름만)', async ({ page }) => {
  await openSession(page, S.close);
  const head = page.locator('#agentTitle'), at = page.locator(`#dashList .dr[data-agent="tmux:${S.close.pane}"]`);
  await head.locator('[data-rename]').click(); await head.locator('input').fill('바꾼 이름'); await head.locator('input').press('Enter');
  await expect(head.locator('.ht')).toHaveText('바꾼 이름'); await expect(at).toContainText('바꾼 이름');
  await head.locator('[data-rename]').click(); await head.locator('input').fill(''); await page.locator('#agentIn').click(); // 다른 곳을 눌러도 저장된다
  await expect(head.locator('.ht')).toHaveText(S.close.name); await expect(at).toContainText(S.close.name);
});

test('말에 시각이 없는 대화(Orca의 Antigravity)도 답이 오면 "답하는 중…"이 사라지고, 확대한 칸의 안내는 번역된 글이다', async ({ page }) => {
  const bare = [{ at: 0, role: 'user', text: '안녕', ts: null }, { at: 1, role: 'ai', text: '네, 안녕하세요', ts: null }]; let items = bare;
  await page.route(/\/api\/sessions\/tmux%3A%251$/, async r => { const res = await r.fetch(), d = await res.json(); await r.fulfill({ json: { ...d, working: false, turns: { key: 'agy', start: 0, items } } }); });
  await page.route(/\/api\/sessions\/tmux%3A%251\/message$/, r => r.fulfill({ json: { ok: true, queued: false, queue: [], when: 'gap' } })); // 다른 시험이 같은 칸에 보낸 말에 기대지 않는다
  await openSession(page, S.reply);
  await expect(page.locator('#agentBody .turn')).toHaveCount(2);
  await page.locator('#agentView [data-big]').click(); await expect(page.locator('#agentView .bighint')).toHaveText(/(⌘|Ctrl).*Enter/); await page.locator('#agentView [data-big]').click();
  await page.locator('#agentIn').fill('시각 없이 답해 줘'); await page.locator('#agentIn').press('Enter');
  await expect(page.locator('#agentBody .replying')).toBeVisible();
  items = [...bare, { at: 2, role: 'user', text: '시각 없이 답해 줘', ts: null }]; await refreshNow(page); await expect(page.locator('#agentBody .turn')).toHaveCount(3); await expect(page.locator('#agentBody .replying')).toBeVisible();
  items = [...items, { at: 3, role: 'ai', text: '답했습니다', ts: null }]; await refreshNow(page);
  await expect(page.locator('#agentBody .replying')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('답장 칸의 안내 문구는 글이 있는 동안 비어 있다: 새로고침해서 쓰던 글이 돌아와도, 한글을 조합하는 중에도', async ({ page }) => {
  // [Inv] WebKit에서 친 글과 안내 문구가 겹쳐 보였다
  await openSession(page, S.reply);
  const ta = page.locator('#agentIn'), hint = ko('common.replyPlaceholder');
  await expect(ta).toHaveAttribute('placeholder', hint);
  await ta.fill('그리고 옆에'); await expect(ta).toHaveAttribute('placeholder', '');
  await page.reload(); await openSession(page, S.reply);
  await expect(ta).toHaveValue('그리고 옆에'); await expect(ta).toHaveAttribute('placeholder', '');
  await expect(page.getByRole('textbox', { name: hint })).toBeVisible(); // 문구를 비워도 칸 이름은 남는다
  // 조합 중에 잠깐 빈 칸이 되는 것 (WebKit은 글자를 확정할 때 지웠다가 다시 넣는다)
  const mid = await ta.evaluate(e => { const go = (t, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: t })); return e.placeholder; };
    e.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); const r = [go('insertCompositionText', '그'), go('deleteCompositionText', ''), go('insertFromComposition', '그')]; e.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); return [...r, e.placeholder]; });
  expect(mid).toEqual(['', '', '', '']);
  await ta.fill(''); await expect(ta).toHaveAttribute('placeholder', hint);
});

test('열린 세션의 백그라운드 명령: 하나여도 접혀 있고, 누르면 이름과 시간이 보이고, 하나만 중지한다. 끝나면 사라진다', async ({ page }) => {
  let tasks = [{ id: 'b1', what: '<b>빌드</b>가 끝날 때까지 기다리기', at: Date.now() - 65_000 }], asked = null; const bg = page.locator('#agentBg');
  await page.route(/api\/sessions\/[^/]+$/, async r => { const res = await r.fetch(); return r.fulfill({ response: res, json: { ...await res.json(), tasks } }); });
  await page.route('**/stop-task', r => { asked = [new URL(r.request().url()).pathname, r.request().postDataJSON()]; tasks = []; return r.fulfill({ json: { stopped: true } }); });
  await openSession(page, S.reply);
  await expect(bg).toHaveText(ko('bg.count', { n: '1' })); await bg.locator('[data-bg="cmd"]').click();
  await expect(bg).toContainText('<b>빌드</b>가 끝날 때까지 기다리기'); await expect(bg).toContainText('1:0'); await expect(page.locator('#agentBody .replying')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('bg.png') }); await page.setViewportSize({ width: 390, height: 844 }); await expect(bg.locator('[data-bgstop]')).toBeInViewport(); await page.screenshot({ path: test.info().outputPath('bg-390.png') });
  await bg.locator('[data-bgstop]').click(); await expect.poll(() => asked).toEqual([`/api/sessions/${encodeURIComponent(`tmux:${S.reply.pane}`)}/stop-task`, { task: 'b1' }]); await expect(bg).toBeHidden();
});

test('압축하는 동안에는 답하는 중이 아니라 압축하는 중과 걸린 시간이 나오고, 끝나면 답하는 중으로 돌아온다', async ({ page }) => {
  let at = Date.now() - 65_000, done = false; await page.route(u => decodeURIComponent(u.pathname) === `/api/sessions/tmux:${S.busy.pane}`, async r => { const res = await r.fetch(), d = await res.json(); return r.fulfill({ response: res, json: { ...d, working: !done, ...(at && { packing: at }) } }); });
  await gotoApp(page, app); await openSession(page, S.busy); const w = page.locator('#agentBody .replying');
  const sub = page.locator('#agentSub'); await expect(sub).toContainText(ko('status.packing')); await expect(sub).not.toContainText(ko('status.working')); // 제목 밑도 목록과 같은 말이다
  await expect(w).toHaveText(new RegExp(`^${ko('room.packing')} · 1:0\\d$`)); const was = await w.textContent(); await expect.poll(() => w.textContent()).not.toBe(was); // 1초마다 는다
  at = null; await page.evaluate(() => loadAgent(currentAgent, true)); await expect(w).toHaveText(ko('agent.replyingBy', { who: 'Claude' })); await expect(w).toHaveCount(1); await expect(sub).toContainText(ko('status.working')); await expect(sub).not.toContainText(ko('status.packing'));
  done = true; await page.evaluate(() => loadAgent(currentAgent, true)); await expect(sub).not.toContainText(ko('status.working')); // 열어 둔 채로 끝나도 바뀐다
});

test('목록: 답은 끝났는데 뒤에서 도는 대화는 오른쪽에 백그라운드 뱃지와 시간이 함께 보이고, 일하는 중도 프로젝트 화면에서 같은 뱃지다', async ({ page }) => {
  await page.route(/\/api\/dashboard/, async r => { const res = await r.fetch(), d = await res.json(); for (const x of d.sessions ?? []) if ([S.reply.name, S.close.name].includes(x.title)) x.shell = true; return r.fulfill({ response: res, json: d }); });
  await gotoApp(page, app); const row = s => page.locator('#dashList .dr', { hasText: s.name }), look = async () => {
    await expect(row(S.reply).locator('.pill-st.bg')).toHaveText(ko('bg.badge')); await expect(row(S.close).locator('.pill-st')).toHaveText([ko('bg.badge')]); await expect(row(S.reply).locator('.tm')).not.toHaveText(''); await expect(row(S.busy).locator('.pill-st.working')).toHaveText(ko('status.working')); await expect(row(S.busy)).toContainText(/^(?!.*일하는 중.*일하는 중)/); await expect(row(S.busy).locator('.pill-st')).toHaveCount(1);
    const right = l => l.evaluate(e => e.getBoundingClientRect().right); expect(Math.abs(await right(row(S.busy).locator('.pill-st')) - await right(row(S.close).locator('.tm')))).toBeLessThan(1); // 시간이 없는 줄도 오른쪽 끝이 맞는다
    const [a, b] = await Promise.all([row(S.close).locator('.pill-st'), row(S.busy).locator('.pill-st')].map(l => l.evaluate(e => { const c = getComputedStyle(e); return [c.backgroundColor, c.height]; }))); expect(a[0]).not.toBe('rgba(0, 0, 0, 0)'); expect(b[0]).not.toBe('rgba(0, 0, 0, 0)'); expect(a[0]).not.toBe(b[0]); expect(a[1]).toBe(b[1]); };
  await page.locator('#filters [data-f="active"]').click(); await look(); await page.screenshot({ path: test.info().outputPath('list-active.png') });
  await openProject(page, 'alpha-web'); await look(); await page.screenshot({ path: test.info().outputPath('list-project.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => screen('list')); await expect(row(S.reply).locator('.pill-st.bg')).toBeInViewport({ ratio: 1 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390); await page.screenshot({ path: test.info().outputPath('list-390.png') });
});

test('서브에이전트: 모델·하는 일·시간·토큰이 처음부터 보이고, 명령과 따로 묶이고, 알약을 누르면 접힌다', async ({ page }) => {
  const agent = (o = {}) => ({ model: 'claude-opus-5-6', step: { tool: 'edit', what: '<i>index</i>.html' }, tokens: 82_300, ...o });
  const tasks = [{ id: 'a1', what: '<b>시안</b> B 만들기', at: Date.now() - 245_000, agent: agent() }, { what: '별 이름 데이터를 모아서 빠진 것을 찾고 표로 정리하기', at: Date.now() - 65_000, agent: agent({ model: 'claude-haiku-5-5', step: { tool: 'search', what: '아주 긴 검색어를 넣어도 한 줄을 넘기지 않고 끝이 잘려야 한다' } }) }, { id: 'b1', what: '빌드 기다리기', at: Date.now() - 5000 }];
  await page.route(/api\/sessions\/[^/]+$/, async r => { const res = await r.fetch(); return r.fulfill({ response: res, json: { ...await res.json(), tasks } }); });
  await openSession(page, S.reply); const bg = page.locator('#agentBg'), rows = bg.locator('.bgt');
  await expect(rows).toHaveCount(2); await expect(rows.nth(0)).toContainText('<b>시안</b> B 만들기'); await expect(rows.nth(0)).toContainText(`Opus 5.6 · ${ko('step.edit')} <i>index</i>.html`); await expect(rows.nth(0)).toContainText(/4:\d\d · 82\.3k/); await expect(rows.nth(1)).toContainText(`Haiku 5.5 · ${ko('step.search')}`);
  await expect(bg.locator('.bgps')).toHaveText(ko('bg.count', { n: 1 }) + ko('bg.agents', { n: 2 })); await expect(rows.nth(1).locator('[data-bgstop]')).toHaveCount(0); // 부모가 기다리는 것은 하나만 끌 수 없다
  await page.screenshot({ path: test.info().outputPath('sub.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await expect(rows.nth(0).locator('[data-bgstop]')).toBeInViewport(); expect(await bg.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true); await page.screenshot({ path: test.info().outputPath('sub-390.png') });
  await bg.locator('[data-bg="agent"]').click(); await expect(rows).toHaveCount(0); await bg.locator('[data-bg="cmd"]').click(); await expect(rows).toHaveCount(1); await expect(rows).toContainText('빌드 기다리기'); await page.waitForTimeout(1200); await expect(bg.locator('[data-bg="agent"]')).toHaveAttribute('aria-expanded', 'false');
});

test('빈 글은 보낼 수 없다', async ({ page }) => {
  // [L2·BV] 빈칸·공백만
  await openSession(page, S.close);
  await expect(page.locator('#agentSend')).toBeDisabled();
  await page.locator('#agentIn').fill('   \n ');
  await expect(page.locator('#agentSend')).toBeDisabled();
  await page.locator('#agentIn').press('Enter');
  expect(tmuxOps('%3')).toEqual([]);
});

test('일하는 중인 세션에 보낸 말은 기다렸다가, 일이 끝나면 들어간다 (뺀 말은 안 간다)', async ({ page }) => {
  test.setTimeout(60_000);
  // [ST][Seq] README "대기 중인 말": 일하는 중 → 대기열 → (빼기) → 쉬는 중이 되면 전달
  await openSession(page, S.busy);
  for (const text of ['끝나면 테스트도 돌려줘', '이 말은 뺄 거야']) {
    await page.locator('#agentIn').fill(text);
    await page.locator('#agentIn').press('Enter');
    await expect(page.locator('#agentQ .qi', { hasText: text })).toBeVisible();
  }
  await expect(page.locator('#agentQ .qh')).toContainText(ko('queue.count', { n: '2' }));
  expect(tmuxOps('%2')).toEqual([]); // 아직 그 칸에 아무것도 넣지 않았다
  expect(app.rootJson('queue.json')['tmux:%2'].items.map(x => x.text)).toEqual(['끝나면 테스트도 돌려줘', '이 말은 뺄 거야']);

  // × 로 하나를 뺀다
  await page.locator('#agentQ .qi', { hasText: '이 말은 뺄 거야' }).locator('[data-qop="drop"]').click();
  await expect(page.locator('#agentQ .qi')).toHaveCount(1);
  expect(app.rootJson('queue.json')['tmux:%2'].items.map(x => x.text)).toEqual(['끝나면 테스트도 돌려줘']);

  // 세션이 일을 마친다 → 서버가 남은 말을 그 칸에 넣는다
  app.claudeTurn(S.busy, { role: 'ai', text: '압축 스크립트를 만들었습니다.' });
  app.claudeStatus(S.busy, 'idle');
  await expect.poll(() => tmuxOps('%2'), { timeout: 30_000 }).toEqual(['paste:끝나면 테스트도 돌려줘', 'key:Enter']);
  await refreshNow(page);
  await expect(page.locator('#agentQ .qi')).toHaveCount(0);
  expect(app.rootJson('queue.json', {})['tmux:%2']?.items ?? []).toEqual([]);
});

test('보기만 되는 세션: 답장 칸이 잠기고 이유를 알려 주며, 서버도 보내기를 거절한다', async ({ page }) => {
  // [L3·Neg] README: 터미널 밖에서 켠 Claude Code는 보기만 된다
  await openSession(page, S.view);
  await expect(page.locator('#agentBody .turn:not(.mine) .text').last()).toHaveText('의존성은 모두 최신입니다.'); // 마지막 답은 보인다
  await expect(page.locator('#agentIn')).toBeDisabled();
  await expect(page.locator('#agentIn')).toHaveAttribute('placeholder', ko('agent.readOnlyHint'));
  await expect(page.locator('#agentHint')).toContainText(koRe('agent.readOnlyLong'));
  await page.locator('#agentMore').click();
  await expect(page.locator('#agentActs .amenu')).toBeVisible();
  await expect(page.locator('#agentActs [data-close], #agentActs [data-watch]')).toHaveCount(0); // 못 하는 일은 메뉴에 없다
  await page.keyboard.press('Escape');
  await expect(page.locator('#agentActs .pop')).toHaveCount(0);
  await expect(page.locator('#agentView')).toBeVisible(); // Esc는 메뉴만 닫는다
  await expect(page.locator('#agentKeys')).toBeHidden();
  // 화면을 거치지 않고 보내도 거절한다
  const r = await page.request.post(`${app.url}/api/sessions/${encodeURIComponent(`cc:${S.view.id}`)}/message`, { data: { text: '몰래 보내기' } });
  expect(r.ok()).toBe(false);
  expect((await r.json()).error).toMatch(koRe('err.readOnlyLocal'));
  expect(app.calls('tmux').filter(c => c.op === 'paste' && c.text === '몰래 보내기')).toEqual([]);
  expect(app.calls('osascript')).toEqual([]); // 터미널 앱을 건드리지 않았다
});

test('열린 세션의 ⋯ 메뉴: 보기만 되는 세션도 답을 다른 세션에 넘길 수 있고, 이미 끝나 있으면 바로 들어간다', async ({ page }) => {
  await openSession(page, S.view);
  const dlg = page.locator('#watchDlg'), give = async () => { await page.locator('#agentMore').click(); await page.locator('#agentActs [data-give]').click(); await expect(dlg).toBeVisible(); };
  await give(); await expect(dlg.locator('#wdTask')).toHaveAttribute('placeholder', ko('watch.taskHint')); await expect(dlg.locator('#wdNote')).not.toContainText(ko('watch.say'));
  await dlg.locator('#wdQ').fill('로그인 폼 검증 수정'); await dlg.locator('[data-pick="tmux:%1"]').click(); await dlg.locator('#wdTask').fill('버전 목록을 문서에 적기'); await dlg.locator('#wdGo').click(); await expect(dlg).toBeHidden();
  const got = () => tmuxOps('%1').filter(x => x.includes('버전 목록을 문서에 적기'));
  await expect.poll(() => got().length, { timeout: 20_000 }).toBe(1); expect(got()[0]).toContain('의존성은 모두 최신입니다.');
  await refreshNow(page); await expect(page.locator('#agentW .wchip')).toHaveCount(0);
});

test('키 보내기와 세션 끝내기: 끝내기는 한 번 더 눌러야 실행된다', async ({ page }) => {
  // [ST] 세션 끝내기 → 정말 끝내기(확인 대기) → 끝남. [L1] 선택 창에 답하는 키는 그 칸에만 간다
  await openSession(page, S.close);
  await expect(page.locator('#agentKeys')).toBeVisible();
  await page.locator('#agentKeys [data-key="Escape"]').click();
  await expect.poll(() => tmuxOps('%3')).toEqual(['key:Escape']);

  await page.locator('#agentMore').click();
  const close = page.locator('#agentActs [data-close]');
  await expect(close).toHaveText(ko('act.closeSession'));
  await close.click();
  await expect(close).toHaveText(ko('agent.confirmClose'));
  await expect(close).toHaveClass(/armed/);
  await refreshNow(page); // 확인을 기다리는 동안 갱신이 지나가도 그대로다
  await expect(close).toHaveText(ko('agent.confirmClose'));
  expect(tmuxOps('%3')).toEqual(['key:Escape']); // 아직 끝내지 않았다

  await close.click();
  await expect(page.locator('#agentView')).toBeHidden();
  expect(tmuxOps('%3')).toEqual(['key:Escape', 'kill']);
  await expect(page.locator('#dashList .dr[data-agent="tmux:%3"]')).toHaveCount(0);
  await expect(page.locator('#dashList .dr[data-agent="tmux:%1"]')).toHaveCount(1); // 다른 세션은 그대로
  expect(tmuxOps('%1').includes('kill')).toBe(false);
});

test('말을 보낸 뒤: 기본은 최신 대화로 내려가고, 설정에서 끄면 보던 곳에 그대로 있다', async ({ page }) => {
  await openSession(page, S.reply);
  const body = page.locator('#agentBody'), top = () => body.evaluate(e => Math.round(e.scrollTop)), gap = () => body.evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
  const say = async text => { await body.evaluate(e => { e.scrollTop = 60; }); await page.locator('#agentIn').fill(text); await page.locator('#agentIn').press('Enter'); await expect(page.locator('#agentIn')).toHaveValue(''); app.claudeTurn(S.reply, { role: 'user', text }); app.claudeTurn(S.reply, { role: 'ai', text: `${text} 했습니다` }); await refreshNow(page); await expect(body).toContainText(`${text} 했습니다`); };
  await say('첫째 일');
  await expect.poll(gap).toBeLessThan(5);
  await page.locator('#setBtn').click(); await page.locator('#setTab-look').click();
  await expect(page.locator('#sendSeg [data-down="1"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#sendSeg [data-down="0"]').click(); await page.keyboard.press('Escape');
  await say('둘째 일');
  expect(await top()).toBe(60);
  // 올린 직후, 스크롤 신호가 오기 전에 새로 읽어도 아래로 끌려가지 않는다
  expect(await page.evaluate(async () => { const b = document.querySelector('#agentBody'), frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); b.scrollTop = b.scrollHeight; await frame(); agentPin = { id: currentAgent, down: true }; const low = [agentLow()]; b.scrollTop = 60; low.push(agentLow()); return low; })).toEqual([true, false]);
});

// ---------- 긴 세션의 앞 대화 이어 읽기 ----------
// 한 번에 다 읽히지 않는 세션(말 400개)과 1:1 채팅 하나. 다른 시험의 목록에 섞이지 않게 처음 쓸 때 만든다
const ROOM = '긴 대화에서 넘어갈 채팅', TALK = 400;
const longSession = () => {
  if (S.long) return S.long;
  const pid = app.dummy('claude'), cwd = app.proj('alpha-web');
  S.long = { pid, id: 'sess-long-0009', cwd, name: '아주 긴 대화', pane: null };
  app.claudeSession({ ...S.long, status: 'idle', turns: Array.from({ length: TALK }, (_, i) => ({ role: i % 2 ? 'ai' : 'user', text: `긴 대화 ${i + 1}번째 말`, ts: ago((TALK - i) * 10_000) })) });
  app.seedRoom('long-switch-room', { title: ROOM, cwd, history: [] });
  return S.long;
};
// 앞 대화 요청의 before를 보낸 순서대로 모은다
const olderAsks = (page, s) => {
  const asks = [];
  page.on('request', r => { const u = new URL(r.url()); if (decodeURIComponent(u.pathname) === `/api/sessions/cc:${s.id}/history`) asks.push(u.searchParams.get('before')); });
  return asks;
};
const toTop = page => page.locator('#agentBody').evaluate(e => { e.scrollTop = 0; });
// 맨 처음 말이 보일 때까지 사용자가 계속 위로 올린다
const readToStart = async page => {
  await expect.poll(async () => { await toTop(page); return page.locator('#turns > .tnote').first().textContent(); }, { intervals: [100], timeout: 10_000 }).toBe(ko('agent.startOfChat'));
  await toTop(page);
  await expect(page.locator('#turns .turn').first().locator('.text')).toHaveText('긴 대화 1번째 말');
  await expect(page.locator('#turns .turn').first()).toBeInViewport();
  await expect(page.locator('#turns .turn')).toHaveCount(TALK); // 빠지거나 겹친 말이 없다
};

test('긴 세션은 위로 올리면 앞 대화를 처음까지 이어 읽고 멈춘다 (같은 곳을 두 번 부르지 않는다)', async ({ page }) => {
  const s = longSession(), asks = olderAsks(page, s);
  await openSession(page, s);
  await expect(page.locator('#turns .turn').last()).toContainText(`긴 대화 ${TALK}번째 말`);
  await expect(page.locator('#turns .turn').filter({ hasText: /긴 대화 1번째 말$/ })).toHaveCount(0); // 처음에는 뒤쪽만 온다
  await readToStart(page);
  const n = asks.length;
  expect(n).toBeGreaterThan(1); // 한 번에 다 읽히지 않는 길이다
  await toTop(page);
  await page.waitForTimeout(1000);
  expect(asks.length).toBe(n);
  expect(new Set(asks).size).toBe(asks.length);
});

for (const [where, leave] of [
  ['1:1 채팅', async page => { await page.locator('#dashList .dr', { hasText: ROOM }).click(); await expect(page.locator('#chat')).toBeVisible(); }],
  ['새 채널 화면', async page => { await page.locator('#newBtn').click(); await expect(page.locator('#newView')).toBeVisible(); }],
]) {
  test(`앞 대화를 읽는 중에 ${where}으로 넘어가면 그 세션을 더 부르지 않고, 다시 열면 처음까지 읽는다`, async ({ page }) => {
    const s = longSession(), asks = olderAsks(page, s);
    let release; const held = new Promise(r => { release = r; }); let first = true;
    await page.route(u => u.pathname.endsWith('/history'), async route => {
      if (first) { first = false; await held; }
      await route.continue();
    });
    // 프로젝트를 누르면 코치가 열린다. 그 답이 늦게 오면 새 채널 화면을 덮으므로, 코치가 뜬 뒤에 세션을 연다
    await gotoApp(page, app);
    await openProject(page, 'alpha-web');
    await expect(page.locator('#chat')).toBeVisible();
    const row = page.locator(`#dashList .dr[data-agent="cc:${s.id}"]`);
    await row.click();
    await expect(page.locator('#agentTitle .ht')).toHaveText(s.name);
    await toTop(page);
    await expect.poll(() => asks.length).toBe(1);
    await leave(page);
    await expect(page.locator('#agentView')).toBeHidden();
    const answered = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/history'));
    release();
    await (await answered).finished();
    await page.waitForTimeout(1000);
    expect(asks.length, '넘어간 뒤 1초 동안의 앞 대화 요청 수(이미 보낸 하나 포함)').toBe(1);

    asks.length = 0;
    await row.click();
    await expect(page.locator('#agentTitle .ht')).toHaveText(s.name);
    await expect(page.locator('#turns .turn').last()).toContainText(`긴 대화 ${TALK}번째 말`);
    await readToStart(page);
    expect(new Set(asks).size).toBe(asks.length);
  });
}
