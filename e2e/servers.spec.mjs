// 프로젝트 서버 탭 A안: 켜짐 카드 + 꺼짐 1줄 + 접히는 임시 실행 중 + 검색/필터 + 상세 재시작 버튼
import { test, expect } from '@playwright/test';
import { launch, gotoApp } from './_server.mjs';

const start = () => launch({ projects: ['acme-app'], gitProjects: ['acme-app'] });

const mockServers = (page, list) => page.route('**/api/repos/acme-app/servers', route => {
  if (route.request().method() !== 'GET') return route.continue();
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ servers: list }) });
});

test('켜짐은 카드·꺼짐은 1줄·임시 실행 중은 접힘 섹션으로 구분되고 상세에 재시작 버튼이 나온다', async ({ page }) => {
  const app = await start(); try {
    const now = Date.now();
    await mockServers(page, [
      { id: 'pid:101', key: 'k-dev', project: 'acme-app', name: 'dev:all', script: 'dev:all', label: null, on: true, starting: false, ports: [3000, 8080], since: now - 3600_000, by: 'lycao', cmd: 'pnpm run dev:all', dir: '~/dev/acme-app', log: false },
      { id: 'key:k-sh', key: 'k-sh', project: 'acme-app', name: 'scripts/start.sh', script: 'scripts/start.sh', label: null, on: false, starting: false, ports: [], cmd: "/bin/sh 'scripts/start.sh'", dir: '~/dev/acme-app', log: false },
      { id: 'pid:202', key: null, project: 'acme-app', name: 'fix-login', label: null, on: true, starting: false, ports: [4790], since: now - 600_000, by: 'claude', worktree: 'fix-login', cmd: 'node server.mjs --port 4790', dir: '~/wt/fix-login', log: false, temp: true },
    ]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, app);
    await page.evaluate(() => pickFilter(null, 'acme-app'));
    await page.locator('[data-ptab="server"]').click();

    // 켜짐 카드: 이름 고정 + 다중 포트 2개 + 끄기 버튼
    const card = page.locator('.srv-card');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.srv-nm')).toHaveText('dev:all');
    await expect(card.locator('.srv-port')).toHaveCount(2);
    await expect(card.locator('.srv-port').nth(0)).toContainText(':3000');
    await expect(card.locator('.srv-port').nth(1)).toContainText(':8080');

    // 꺼짐 1줄: 별도 섹션 + 켜기 버튼
    const idle = page.locator('.srv-idle');
    await expect(idle).toHaveCount(1);
    await expect(idle.locator('.srv-nm')).toHaveText('scripts/start.sh');
    await expect(idle.locator('[data-rowsrv="start"]')).toHaveText('켜기');

    // 임시 실행 중: 기본 접힘 → 클릭 시 펼침
    const tempSec = page.locator('.srv-temp');
    await expect(tempSec).toContainText('임시 실행 중 · 1');
    await expect(page.locator('.srv-trow')).toHaveCount(0);
    await tempSec.locator('.sectog').click();
    await expect(page.locator('.srv-trow')).toHaveCount(1);
    await expect(page.locator('.srv-trow')).toContainText('fix-login');
    await expect(page.locator('.srv-trow .srv-port.temp')).toContainText(':4790');

    // 카드 클릭 시 상세 화면에 재시작·끄기 버튼 표시
    await card.click();
    await expect(page.locator('#srvTitle')).toContainText('dev:all');
    await expect(page.locator('#srvActs [data-srv="restart"]')).toHaveText('재시작');
    await expect(page.locator('#srvActs [data-srv="stop"]')).toHaveText('끄기');
  } finally { await app.stop(); }
});

test('서버가 6개 이상이면 검색창과 켜짐만 필터가 나타나고 필터링이 동작한다', async ({ page }) => {
  const app = await start(); try {
    const now = Date.now();
    const list = [
      { id: 'pid:1', key: 'k1', project: 'acme-app', name: 'pnpm dev', on: true, starting: false, ports: [3000], since: now - 60_000, cmd: 'pnpm dev', dir: '~/dev/acme-app', log: false },
      { id: 'pid:2', key: 'k2', project: 'acme-app', name: 'billing-api', on: true, starting: false, ports: [8081], since: now - 60_000, cmd: './gradlew bootRun', dir: '~/dev/acme-app', log: false },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `key:off${i}`, key: `off${i}`, project: 'acme-app', name: `worker-${i}`, on: false, starting: false, ports: [], cmd: `node w${i}.mjs`, dir: '~/dev/acme-app', log: false })),
    ];
    await mockServers(page, list);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, app);
    await page.evaluate(() => pickFilter(null, 'acme-app'));
    await page.locator('[data-ptab="server"]').click();

    await expect(page.locator('#srvQ')).toBeVisible();
    await expect(page.locator('.srv-card')).toHaveCount(2);
    await expect(page.locator('.srv-idle')).toHaveCount(6);

    await page.locator('[data-srvonly]').click();
    await expect(page.locator('.srv-card')).toHaveCount(2);
    await expect(page.locator('.srv-idle')).toHaveCount(0);

    await page.locator('#srvQ').fill('8081');
    await expect(page.locator('.srv-card')).toHaveCount(1);
    await expect(page.locator('.srv-card .srv-nm')).toHaveText('billing-api');
  } finally { await app.stop(); }
});
