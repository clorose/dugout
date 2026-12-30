// 프로젝트 서버 탭: 이 컴퓨터 → 서버 → 포트로 이어지는 목록 (ui/app/coach.js의 projServer)
import { test, expect } from '@playwright/test';
import { launch, gotoApp } from './_server.mjs';

const NOW = Date.now(), base = { project: 'acme-app', label: null, starting: false, dir: '~/dev/acme-app', log: false };
const LIST = [
  { ...base, id: 'key:k-sh', key: 'k-sh', name: 'scripts/start.sh', script: 'scripts/start.sh', on: false, ports: [], cmd: "/bin/sh 'scripts/start.sh'" },
  { ...base, id: 'pid:101', key: 'k-dev', name: 'dev:all', script: 'dev:all', on: true, ports: [3000, 8080], portRoles: { 3000: '화면', 8080: '백엔드' }, role: '백엔드 + 화면', since: NOW - 3600_000, by: 'lycao', cmd: 'pnpm run dev:all' },
  { ...base, id: 'pid:202', key: null, name: 'fix-login', on: true, ports: [4790], since: NOW - 600_000, by: 'claude', worktree: 'fix-login', cmd: 'node server.mjs --port 4790', temp: true },
];
// 서버 목록과 켜기·끄기·이름 요청을 흉내 낸다. sent = 보낸 요청
async function openTab(page, app, list, size = [1440, 900]) {
  const sent = [];
  await page.route('**/api/repos/acme-app/servers**', async route => {
    const req = route.request(), act = new URL(req.url()).pathname.split('/servers')[1].slice(1);
    if (req.method() === 'POST') { const b = req.postDataJSON(); sent.push([act, b]); if (act === 'rename') { const s = list.find(x => x.key === b.key); s.label = s.customLabel = b.label || null; } return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: act ? { text: '' } : { servers: list } });
  });
  await page.setViewportSize({ width: 1440, height: 900 }); await gotoApp(page, app);
  await page.evaluate(() => pickFilter(null, 'acme-app')); await page.locator('[data-ptab="server"]').click(); await page.setViewportSize({ width: size[0], height: size[1] });
  return sent;
}
const row = (page, id) => page.locator(`#dashList .sn[data-sid="${id}"]`);
let app;
test.beforeAll(async () => { app = await launch({ projects: ['acme-app'], gitProjects: ['acme-app'] }); });
test.afterAll(async () => { await app.stop(); });

test('켜진 서버가 먼저 나오고 포트마다 주소로 가며, 임시로 켜진 것은 접혀 있다', async ({ page }) => {
  await openTab(page, app, structuredClone(LIST));
  await expect(page.locator('#dashList .sn')).toHaveCount(2);
  expect(await page.locator('#dashList .sn').evaluateAll(l => l.map(x => x.dataset.sid))).toEqual(['pid:101', 'key:k-sh']);
  const up = row(page, 'pid:101'), off = row(page, 'key:k-sh');
  expect(await up.locator('a.sn-no').evaluateAll(l => l.map(a => a.getAttribute('href')))).toEqual(['http://localhost:3000', 'http://localhost:8080']);
  await expect(up.locator('a.sn-ib')).toHaveAttribute('href', 'http://localhost:3000'); // 열기는 화면 포트로 간다
  await expect(up.locator('[data-rowsrv="stop"]')).toHaveCount(1); await expect(off.locator('[data-rowsrv="start"]')).toHaveCount(1); await expect(off.locator('[data-rowsrv="restart"], a')).toHaveCount(0);
  await page.locator('.srv-temp .sectog').click(); await expect(page.locator('.srv-temp .sn')).toHaveAttribute('data-sid', 'pid:202');
  await up.locator('.sn-p').first().click({ position: { x: 150, y: 10 } });
  await expect(page.locator('#srvActs [data-srv="restart"]')).toBeVisible(); await expect(page.locator('#srvActs [data-srv="stop"]')).toBeVisible();
});

for (const size of [[1440, 900], [390, 844]]) test(`이름을 눌러 고치면 저장되고, Esc는 그만두며, 다시 그려도 쓰던 글이 남는다 (${size[0]}px)`, async ({ page }) => {
  const sent = await openTab(page, app, structuredClone(LIST), size), up = row(page, 'pid:101'), box = up.locator('[data-srvin]');
  await up.locator('[data-srvname]').click(); await expect(box).toBeFocused();
  await box.fill('쇼핑몰'); await page.evaluate(() => loadServers()); await expect(box).toHaveValue('쇼핑몰'); await expect(box).toBeFocused();
  await box.press('Escape'); await expect(box).toHaveCount(0); expect(sent).toEqual([]);
  await up.locator('[data-srvname]').click(); await box.fill('쇼핑몰'); await box.press('Enter');
  await expect(up.locator('[data-srvname]')).toHaveText('쇼핑몰'); expect(sent).toEqual([['rename', { key: 'k-dev', label: '쇼핑몰' }]]);
  expect(await page.locator('.srv-pane').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test('재시작은 바로, 끄기는 한 번 더 눌러야 보내고, 줄의 단추는 로그를 열지 않는다', async ({ page }) => {
  const sent = await openTab(page, app, structuredClone(LIST)), up = row(page, 'pid:101');
  await up.locator('[data-rowsrv="restart"]').click(); await expect.poll(() => sent.length).toBe(1); await expect(up.locator('[data-rowsrv="restart"]')).toBeEnabled();
  await up.locator('[data-rowsrv="stop"]').click(); await expect(up.locator('[data-rowsrv="stop"]')).toHaveClass(/armed/); expect(sent.length).toBe(1);
  await up.locator('[data-rowsrv="stop"]').click(); await expect.poll(() => sent).toEqual([['restart', { id: 'pid:101' }], ['stop', { id: 'pid:101' }]]);
  await expect(page.locator('#srvView')).toBeHidden();
});

test('서버가 6개 이상이면 이름·포트로 찾고 켜진 것만 볼 수 있다', async ({ page }) => {
  await openTab(page, app, [
    { ...base, id: 'pid:1', key: 'k1', name: 'pnpm dev', on: true, ports: [3000], since: NOW - 60_000, cmd: 'pnpm dev' },
    { ...base, id: 'pid:2', key: 'k2', name: 'billing-api', on: true, ports: [8081], since: NOW - 60_000, cmd: './gradlew bootRun' },
    ...Array.from({ length: 6 }, (_, i) => ({ ...base, id: `key:off${i}`, key: `off${i}`, name: `worker-${i}`, on: false, ports: [], cmd: `node w${i}.mjs` })),
  ]);
  const rows = page.locator('#dashList .sn'); await expect(rows).toHaveCount(8);
  await page.locator('[data-srvonly]').click(); await expect(rows).toHaveCount(2);
  await page.locator('#srvQ').fill('8081'); await expect(rows).toHaveCount(1); await expect(rows).toHaveAttribute('data-sid', 'pid:2');
});
