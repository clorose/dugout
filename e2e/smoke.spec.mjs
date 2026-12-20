import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function seedRoom(root, id, { title, mode = 'solo', cwd, status = 'done', members, history }) {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  const state = {
    version: 2,
    mode,
    title,
    cwd,
    status,
    maxRounds: 6,
    first: members[0].id,
    members,
    createdAt: Date.now() - 3600_000,
  };
  writeFileSync(join(dir, 'state.json'), JSON.stringify(state, null, 2));
  writeFileSync(join(dir, 'history.jsonl'), history.map(h => JSON.stringify(h)).join('\n') + '\n');
  mkdirSync(join(root, '.index'), { recursive: true });
  writeFileSync(join(root, '.index', id), '');
}

function seedTrash(root, id, { title, mode = 'solo', cwd }) {
  const dir = join(root, '.trash', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    version: 2,
    mode,
    title,
    cwd,
    members: [{ id: 'claude', cli: 'claude', label: 'Claude' }],
  }));
  writeFileSync(join(dir, 'deleted-at'), String(Date.now() - 3600_000));
}

async function waitForServer(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/dashboard`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`서버가 ${timeoutMs}ms 안에 뜨지 않았습니다: ${url}`);
}

let tmpRoot;
let fakeProjBase;
let projAlpha;
let projBeta;
let projGamma;
let serverProc;
let baseUrl;

test.beforeAll(async () => {
  tmpRoot = mkdtempSync(join(tmpdir(), 'duggle-e2e-root-'));
  // checkCwd()는 홈 디렉터리 안의 실제 경로만 허용하므로 홈 아래 임시 폴더가 아니라
  // 프로젝트 추가 테스트용으로 홈 아래 숨김 임시 폴더를 만들었다가 정리한다.
  fakeProjBase = mkdtempSync(join(homedir(), '.duggle-e2e-proj-'));
  projAlpha = join(fakeProjBase, 'alpha-web');
  projBeta = join(fakeProjBase, 'beta-api');
  projGamma = join(fakeProjBase, 'gamma-cli');
  mkdirSync(projAlpha, { recursive: true });
  mkdirSync(projBeta, { recursive: true });
  mkdirSync(projGamma, { recursive: true });

  const now = Date.now();
  seedRoom(tmpRoot, 'room-solo-1', {
    title: '결제 재시도 로직 정리',
    mode: 'solo',
    cwd: projAlpha,
    status: 'done',
    members: [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }],
    history: [
      { kind: 'user', ts: now - 120_000, text: '결제 실패 시 지수 백오프 재시도를 붙여줘' },
      {
        kind: 'ai',
        id: 'claude',
        label: 'Claude',
        turn: 1,
        took: 6,
        ts: now - 60_000,
        text: '지수 백오프 재시도 함수를 추가했습니다. 최대 3회까지 재시도하며 4xx 오류는 즉시 중단합니다. 테스트를 바로 돌려볼까요?',
        usage: { input: 1200, output: 340, model: 'claude-sonnet-4-5' },
      },
    ],
  });

  seedRoom(tmpRoot, 'room-debate-1', {
    title: '캐시 전략 비교 (Redis vs 메모리)',
    mode: 'debate',
    cwd: projBeta,
    status: 'done',
    members: [
      { id: 'claude', cli: 'claude', label: 'Claude', model: 'opus' },
      { id: 'codex', cli: 'codex', label: 'Codex', model: 'gpt-5.4' },
    ],
    history: [
      { kind: 'user', ts: now - 300_000, text: '단일 인스턴스 단계에서 Redis가 필요한가요?' },
      { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, took: 5, ts: now - 240_000, text: '초기에는 인메모리 LRU로 충분하고 인터페이스를 분리해 두는 편이 낫습니다.' },
      { kind: 'ai', id: 'codex', label: 'Codex', turn: 2, took: 4, ts: now - 180_000, text: '동의합니다. 다만 세션 공유가 필요해지는 시점에 바로 교체할 수 있게 어댑터 패턴으로 묶어 둡시다.' },
    ],
  });

  seedTrash(tmpRoot, 'room-deleted-1', {
    title: '삭제된 실험 브랜치 논의',
    mode: 'solo',
    cwd: projAlpha,
  });

  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProc = spawn(process.execPath, ['ui/server.mjs', '--port', String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DUGGLE_ROOT: tmpRoot,
      DUGOUT_PROJECTS: fakeProjBase,
      DUGOUT_ORCA: '/nonexistent',
      DUGOUT_TMUX: '/nonexistent',
      DUGOUT_CLAUDE_DIR: '/nonexistent',
      DUGOUT_CODEX_DIR: '/nonexistent',
      DUGOUT_LSOF: '/nonexistent',
    },
    stdio: 'pipe',
  });
  await waitForServer(baseUrl);
});

test.afterAll(async () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 300));
  }
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
  if (fakeProjBase) rmSync(fakeProjBase, { recursive: true, force: true });
});

test('초기화: 에러 없이 로드되고 허들과 버전 배지가 표시된다', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

  await page.goto(baseUrl);
  await expect(page.locator('.brand b')).toHaveText('duggle');
  await expect(page.locator('#verBtn')).toBeVisible();
  await expect(page.locator('#verBtn')).toContainText(/^v\d+\.\d+\.\d+/);
  await expect(page.locator('#hqView')).toBeVisible();
  await expect(page.locator('#projects')).toContainText('alpha-web');
  await expect(page.locator('#projects')).toContainText('beta-api');
  expect(errors).toEqual([]);
});

test('업데이트 노트 창: 버전 배지 클릭 시 CHANGELOG 내용이 열린다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#verBtn').click();
  await expect(page.locator('#changelogDlg')).toBeVisible();
  await expect(page.locator('#changelogBody')).toContainText('v0.2.0');
  await expect(page.locator('#changelogBody')).toContainText('현재 버전');
  await page.locator('#changelogClose').click();
  await expect(page.locator('#changelogDlg')).not.toBeVisible();
});

test('프로젝트 추가: + 버튼으로 새 프로젝트를 추가하고 목록을 연다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#projAddBtn').click();
  await expect(page.locator('#cwdDlg')).toBeVisible();

  // 폴더 피커에서 gamma-cli 검색·선택
  await page.locator('#cwdQ').fill('gamma-cli');
  const row = page.locator('#fList [data-sel]', { hasText: 'gamma-cli' }).first();
  await expect(row).toBeVisible();
  await page.locator('#cwdQ').press('Enter');

  await expect(page.locator('#cwdDlg')).not.toBeVisible();
  await expect(page.locator('#projects')).toContainText('gamma-cli');
  await expect(page.locator('#listTitle')).toHaveText('gamma-cli');
});

test('채팅 인용: 메시지 인용 버튼과 텍스트 드래그 선택 인용이 동작한다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#projects [data-p="alpha-web"]').click();
  await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click();

  await expect(page.locator('#chat')).toBeVisible();
  const aiMsg = page.locator('#log .m:not(.me)').first();
  await expect(aiMsg).toContainText('지수 백오프 재시도');

  // 1) 메시지 인용 답장 버튼 클릭 → 인용 카드 표시
  await aiMsg.hover();
  await aiMsg.locator('[data-quote]').click();
  await expect(page.locator('#roomQuote')).toBeVisible();
  await expect(page.locator('#roomQuote')).toContainText('지수 백오프 재시도');

  // 인용 카드 닫기
  await page.locator('#roomQuote .qx').click();
  await expect(page.locator('#roomQuote')).toBeHidden();

  // 2) 본문 텍스트 드래그 선택 → "채팅에 추가" 플로팅 버튼 표시 및 클릭
  await page.evaluate(() => {
    const el = document.querySelector('#log .m:not(.me) .text');
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(14, node.textContent.length));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(page.locator('#selQuote')).toBeVisible();
  await page.locator('#selQuote').click();
  await expect(page.locator('#roomQuote')).toBeVisible();
});

test('프로젝트 순서 이동: Alt+ArrowDown/Up으로 순서를 바꿀 수 있다', async ({ page }) => {
  await page.goto(baseUrl);
  await expect(page.locator('#projects > .fl[data-p]').first()).toBeVisible();
  const getNames = () => page.locator('#projects > .fl[data-p]').evaluateAll(els => els.map(e => e.dataset.p));
  const before = await getNames();
  expect(before.length).toBeGreaterThanOrEqual(2);

  const first = page.locator(`#projects > .fl[data-p="${before[0]}"]`);
  await first.focus();
  await page.keyboard.press('Alt+ArrowDown');

  await expect.poll(getNames).not.toEqual(before);
  const after = await getNames();
  expect(after[1]).toBe(before[0]);
});

test('휴지통: 삭제된 채널을 확인하고 복구할 수 있다', async ({ page }) => {
  await page.goto(baseUrl);
  await page.locator('#filters [data-f="trash"]').click();
  await expect(page.locator('#listTitle')).toHaveText('휴지통');

  const row = page.locator('#dashList .dr[data-trash="room-deleted-1"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('삭제된 실험 브랜치 논의');

  await row.locator('[data-tr-restore="room-deleted-1"]').click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('#dashList')).toContainText('휴지통이 비어 있습니다');
});

test('자율 감독: 우측 패널에서 4단계 모드 전환과 설정 저장이 동작한다', async ({ page }) => {
  await page.goto(baseUrl);
  await expect(page.locator('#hqAside')).toBeVisible();
  await expect(page.locator('#mgrSeg [data-mode="off"]')).toHaveAttribute('aria-pressed', 'true');

  // 원클릭 모드 전환: 반오토 → 풀오토 → 승인
  await page.locator('#mgrSeg [data-mode="semi"]').click();
  await expect(page.locator('#mgrSeg [data-mode="semi"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mgrDesc')).toContainText('반오토');

  await page.locator('#mgrSeg [data-mode="full"]').click();
  await expect(page.locator('#mgrSeg [data-mode="full"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mgrDesc')).toContainText('풀오토');

  // 설정 모달에서 방침·권한 저장
  await page.locator('#hqMgr').click();
  await expect(page.locator('#mgrDlg')).toBeVisible();
  await page.locator('#mgrForm select[name="mode"]').selectOption('approve');
  await page.locator('#mgrForm [data-preset]').first().click();
  await page.locator('#mgrForm input[name="allow"][value="commit"]').check();
  await page.locator('#mgrSave').click();

  await expect(page.locator('#mgrDlg')).not.toBeVisible();
  await expect(page.locator('#mgrSeg [data-mode="approve"]')).toHaveAttribute('aria-pressed', 'true');

  // 다시 꺼짐으로 복구
  await page.locator('#mgrSeg [data-mode="off"]').click();
  await expect(page.locator('#mgrSeg [data-mode="off"]')).toHaveAttribute('aria-pressed', 'true');
});

test('모바일(390px): 가로 넘침 없이 메뉴→프로젝트→대화 화면을 오간다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(baseUrl);
  await expect(page.locator('#hqView')).toBeVisible();

  const overflowHq = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflowHq).toBe(false);

  // 허들 → 메뉴
  await page.locator('#hqBack').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'nav');

  // 메뉴 → 프로젝트 목록
  await page.locator('#projects [data-p="alpha-web"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'list');

  // 프로젝트 목록 → 대화 상세
  await page.locator('#dashList .dr', { hasText: '결제 재시도 로직 정리' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'detail');
  await expect(page.locator('#chat')).toBeVisible();

  const overflowChat = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflowChat).toBe(false);
});
