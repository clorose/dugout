// 짝 기기(WSL 등)의 1:1 채널을 이 기기에서 그대로 쓴다: 목록, 대화, 답장, 그림, 중단. 토론·코치·삭제·권한은 넘어오지 않는다
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import { launch, gotoApp, ago } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

const port = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const SECRET = 'ab12cd34'.repeat(8), FAR = 'p:win:far-solo';
let near, far, at;
test.beforeAll(async () => {
  at = await port(); const talk = (q, a) => [{ kind: 'user', ts: ago(9e4), text: q }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(8e4), text: a }];
  far = await launch({ projects: ['minecraft'], seed(a) {
    writeFileSync(join(a.root, 'peer.json'), JSON.stringify({ on: true, bind: '127.0.0.1', port: at, address: '127.0.0.1', secret: SECRET }));
    a.seedRoom('far-solo', { title: '블록 놓기', cwd: a.proj('minecraft'), seen: Date.now(), state: { turn: 1 }, history: talk('안녕', '저쪽 기기의 답입니다.') });
    a.seedRoom('far-debate', { title: '저쪽 토론', mode: 'debate', cwd: a.proj('minecraft'), seen: Date.now(), state: { turn: 1, mode: 'debate' }, history: talk('토론', '의견') });
  } });
  near = await launch({ projects: ['alpha-web', 'minecraft'], seed(a) {
    writeFileSync(join(a.root, 'peers.json'), JSON.stringify([{ name: 'win', url: `http://127.0.0.1:${at}`, secret: SECRET }]));
    a.seedRoom('near-solo', { title: '이쪽 대화', cwd: a.proj('alpha-web'), seen: Date.now(), state: { turn: 1 }, history: talk('이쪽', '이쪽 기기의 답입니다.') });
  } });
  far.rules([{ tool: 'claude', match: '허락받을 일', ask: { tool: 'Bash', input: { command: 'echo hi' } }, reply: '허락받고 했습니다.', denied: '하지 않았습니다.' }, { match: '오래 걸리는 일', hold: 'far-hold', reply: '끝' }, { reply: '저쪽에서 받았습니다.' }]);
});
test.afterAll(async () => { for (const a of [near, far]) { const { left } = await a.stop(); expect(left).toEqual([]); } });
const said = () => far.history('far-solo').filter(e => e.kind === 'user').map(e => e.text);

test('목록에 함께 나오고, 열어서 말하면 그쪽 AI가 답하고, 중단한 답에도 얼굴과 이름이 있다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await gotoApp(page, near); await page.evaluate(() => pickFilter('active'));
  const row = page.locator(`#dashList [data-id="${FAR}"]`); await expect(row).toContainText('블록 놓기'); await expect(row).toContainText('win-'); await expect(row).not.toContainText(ko('common.readOnly'));
  await expect(page.locator('#dashList')).toContainText('이쪽 대화'); await expect(page.locator('#dashList')).not.toContainText('저쪽 토론');
  await row.click(); await expect(page.locator('#log')).toContainText('저쪽 기기의 답입니다.'); await expect(page.locator('#title')).toContainText('블록 놓기');
  await expect(page.locator('#roomPerm')).toBeHidden();
  await page.locator('#input').fill('맥에서 보낸 말'); await page.locator('#send').click(); await expect(page.locator('#log .m:not(.me)').last()).toContainText('저쪽에서 받았습니다.'); expect(said().at(-1)).toBe('맥에서 보낸 말');
  await page.screenshot({ path: test.info().outputPath('far.png') });
  far.hold('far-hold'); await page.locator('#input').fill('오래 걸리는 일'); await page.locator('#send').click(); await expect(page.locator('#stop')).toBeVisible(); await page.waitForTimeout(600); await page.locator('#stop').click(); await expect(page.locator('#log .sys.end')).toContainText(ko('end.aborted')); await expect(page.locator('#stop')).toBeHidden(); far.release('far-hold');
  await page.locator('#roomMore').click(); await expect(page.locator('.ctx')).toContainText(koRe('ctx.farDelete')); await expect(page.locator('.ctx [data-act="delete"]')).toHaveCount(0); await page.keyboard.press('Escape');
});

test('붙인 그림은 그쪽 기기로 가서, 그쪽에서 열 수 있는 경로로 AI에게 간다', async ({ page }) => {
  await gotoApp(page, near); await page.evaluate(id => open(id), FAR); await expect(page.locator('#log')).toContainText('저쪽 기기의 답입니다.');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.locator('#picFile').evaluate(() => {}); const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#chat [data-addpic]').click()]); await c.setFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }]);
  await expect(page.locator('#chat .thumbs .th')).toHaveCount(1); await page.locator('#send').click(); await expect.poll(() => said().at(-1)).toContain('/uploads/');
  const path = said().at(-1).match(/: (\S+)\]/)[1]; expect(path.startsWith(far.root)).toBe(true); expect(existsSync(path)).toBe(true); expect(readFileSync(path).equals(png)).toBe(true); await expect(page.locator('#log .upimg img').last()).toBeVisible();
});

test('브리핑에서 번호로 지시해도 그쪽 채널이 받는다', async ({ page }) => {
  await gotoApp(page, near); const n = await page.evaluate(() => DASHDATA.hq.find(r => r.name === 'minecraft')?.talks[0]?.no); expect(n).toBeGreaterThan(0);
  await page.locator('#cmdIn').fill(`${n}/ 브리핑에서 보낸 말`); await page.locator('#cmdGo').click(); await expect(page.locator('#cmdPlan')).toContainText('블록 놓기'); await page.screenshot({ path: test.info().outputPath('plan.png') });
  await page.locator('#cmdPlan [data-send], #cmdPlan .btn:not(.ghost)').last().click(); await expect.poll(() => said().at(-1)).toBe('브리핑에서 보낸 말');
});

test('비밀 값이 틀리거나 1:1이 아닌 채널, 허락하지 않은 일은 받지 않는다', async () => {
  const call = (path, o = {}) => fetch(`http://127.0.0.1:${at}${path}`, { ...o, headers: { authorization: `Bearer ${o.key ?? SECRET}`, 'content-type': 'application/json' } }).then(r => r.status);
  expect(await call('/peer/rooms', { key: 'x'.repeat(64) })).toBe(401); expect(await call('/peer/rooms')).toBe(200); expect(await call('/peer/rooms/far-solo/context')).toBe(200);
  for (const [p, m] of [['far-debate/context', 'GET'], ['far-debate/message', 'POST'], ['far-solo/delete', 'POST'], ['far-solo/perm', 'POST'], ['far-solo/switch', 'POST'], ['far-solo/doc', 'GET'], ['..%2Ffar-solo/context', 'GET'], ['far-solo/shown', 'GET']]) expect(await call(`/peer/rooms/${p}`, { method: m, ...(m === 'POST' && { body: '{}' }) }), p).toBe(404);
  expect(existsSync(far.roomDir('far-solo'))).toBe(true);
});

test('그쪽 AI가 허락을 물으면 이쪽 폰에서 허락하거나 거절한다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await gotoApp(page, near); await page.evaluate(id => open(id), FAR);
  const say = async t => { await page.locator('#input').fill(t); await page.locator('#send').click(); }, last = page.locator('#log .m:not(.me)').last(), ok = page.locator('#log [data-ask][data-allow]'), no = page.locator('#log [data-ask]:not([data-allow])');
  await say('허락받을 일'); await expect(ok).toBeVisible(); await page.screenshot({ path: test.info().outputPath('ask.png') });
  await ok.click(); await expect(last).toContainText('허락받고 했습니다.'); await expect(ok).toHaveCount(0);
  await say('허락받을 일 한 번 더'); await expect(no).toBeVisible(); await no.click(); await expect(last).toContainText('하지 않았습니다.');
});
test('그쪽 기기가 꺼져 있으면 연결할 수 없다고 알리고, 이쪽 목록은 그대로 뜬다', async ({ page }) => {
  await gotoApp(page, near); await page.evaluate(id => open(id), FAR); await expect(page.locator('#log')).toContainText('저쪽 기기의 답입니다.');
  writeFileSync(join(near.root, 'peers.json'), JSON.stringify([{ name: 'win', url: `http://127.0.0.1:${await port()}`, secret: SECRET }]));
  await page.evaluate(id => { logOf = null; open(id); }, FAR); await expect(page.locator('#typing')).toContainText(koRe('chat.farDown', { host: 'win-mac' })); await page.locator('#input').fill('갔나'); await page.locator('#send').click(); await expect(page.locator('#log')).toContainText(koRe('err.peerDown', { name: 'win' })); await expect(page.locator('#input')).toHaveValue('갔나');
  const t = Date.now(); expect((await page.request.get(`${near.url}/api/dashboard`)).ok()).toBe(true); expect(Date.now() - t).toBeLessThan(3000);
});
