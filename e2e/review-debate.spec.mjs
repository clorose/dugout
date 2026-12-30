// 채팅의 [토론으로 리뷰]: 새 토론 창이 열리고, 누가 하는지 보고 시작해야 시작한다. 쓰던 채팅은 그대로다
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

let app;
const lines = id => readFileSync(join(app.root, id, 'history.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const state = id => JSON.parse(readFileSync(join(app.root, id, 'state.json'), 'utf8'));
const rooms = () => readdirSync(app.root).filter(d => existsSync(join(app.root, d, 'state.json')));
const talk = [{ kind: 'user', ts: ago(120_000), text: '화분마다 물 주는 알림을 넣어 줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60_000), text: '알림을 넣었습니다. 하루 한 번 울립니다.' }];

test.beforeAll(async () => {
  app = await launch({ gitProjects: ['garden'], seed(a) {
    const repo = a.proj('garden'), wt = join(a.root, 'worktrees', 'garden', 'chat-a');
    const base = a.git(repo, 'rev-parse', 'HEAD').trim();
    a.git(repo, 'worktree', 'add', '-q', '-b', 'chat-a', wt);
    writeFileSync(join(wt, 'alarm.js'), 'export const times = 1;\n');
    a.seedRoom('chat-a', { title: '알림 만들기', cwd: wt, history: talk, state: { worktree: { repo, path: wt, branch: 'chat-a', base } } });
    a.seedRoom('talk-b', { title: '그냥 토론', mode: 'debate', cwd: repo, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }], history: [{ kind: 'user', ts: ago(90_000), text: '색을 정하자' }, { kind: 'ai', id: 'codex', label: 'Codex', turn: 1, ts: ago(60_000), text: '초록이 좋습니다', proposal: { name: '제안', text: '초록' } }] });
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });

const go = async (page, id) => { await gotoApp(page, app); await page.evaluate(id => open(id), id); await expect(page.locator('#roomMore')).toBeVisible(); };
const menu = async page => { await page.locator('#roomMore').click(); await expect(page.locator('.ctx')).toBeVisible(); };

for (const [name, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) test(`리뷰: 창에서 고르고 시작한다 (${name})`, async ({ page }) => {
  await page.setViewportSize(size); await go(page, 'chat-a');
  await expect(page.locator('#roomActs [data-switch]')).toHaveCount(0);
  const before = rooms().length, was = state('chat-a'), said = lines('chat-a');
  await menu(page); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/menu-${name}.png` });
  await page.locator('.ctx button', { hasText: ko('act.reviewDebate') }).click();
  await expect(page.locator('#newView')).toBeVisible();
  await expect(page.locator('#reviewNote')).toHaveText(ko('new.reviewNote', { title: '알림 만들기' }));
  await expect(page.locator('#seatChips .schip[data-seat]')).toHaveCount(2);
  await expect(page.locator('#rolePlan [data-rn="0"]')).toHaveValue(ko('duty.advocate.name')); await expect(page.locator('#rolePlan [data-rn="1"]')).toHaveValue(ko('duty.prosecutor.name'));
  expect(rooms().length).toBe(before); // 아직 시작하지 않았다
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/new-${name}.png` });
  await expect(page.locator('#create')).toHaveText(koRe('new.createDebate')); await page.locator('#create').click();
  await expect(page.locator('#log')).toContainText(ko('sys.review', { title: '알림 만들기', n: '1' }));
  const id = await page.evaluate(() => current), h = lines(id);
  expect(rooms().length).toBe(before + 1); expect(h[0]).toMatchObject({ event: 'review' }); expect(h[0].diff).toContain('alarm.js'); expect(h[0].recent).toContain('하루 한 번 울립니다');
  expect(state(id)).toMatchObject({ mode: 'debate', title: ko('new.reviewTitle', { title: '알림 만들기' }), review: { room: 'chat-a' } });
  expect(state('chat-a')).toEqual(was); expect(lines('chat-a')).toEqual(said); // 채팅은 그대로
  await expect.poll(() => lines(id).some(e => e.kind === 'end'), { timeout: 20_000 }).toBe(true);
  await menu(page); await expect(page.locator('.ctx button', { hasText: ko('act.switchTask') })).toHaveCount(0);
  await page.locator('.ctx button', { hasText: ko('act.reviewSend') }).click();
  await expect(page.locator('#watchDlg')).toBeVisible(); await expect(page.locator('#wdList [aria-pressed="true"]')).toContainText('알림 만들기'); await expect(page.locator('#wdGo')).toBeEnabled();
});

test('작업으로 전환: 묻고, 취소하면 그대로다', async ({ page }) => {
  await go(page, 'talk-b'); await menu(page); await page.locator('.ctx button', { hasText: ko('act.switchTask') }).click();
  await expect(page.locator('dialog[open]')).toContainText(ko('act.switchAskNote', { name: 'Codex' })); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/switch.png` });
  await page.keyboard.press('Escape'); await page.waitForTimeout(300); expect(state('talk-b').mode).toBe('debate');
  await menu(page); await page.locator('.ctx button', { hasText: ko('act.switchTask') }).click(); await page.locator('dialog[open] button', { hasText: ko('act.switchGo') }).click();
  await expect.poll(() => state('talk-b').mode).toBe('solo'); expect(state('talk-b').members[0].cli).toBe('codex');
});
test('채팅을 토론으로 바꾸는 요청은 받지 않는다', async () => {
  const r = await fetch(`${app.url}/api/rooms/chat-a/switch`, { method: 'POST', headers: { 'content-type': 'application/json', origin: app.url }, body: '{"to":"debate"}' });
  expect(r.status).toBe(400); expect(state('chat-a').mode).toBe('solo');
});
