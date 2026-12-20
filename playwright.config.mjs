import { defineConfig } from '@playwright/test';

// spec 파일마다 자기 서버를 임시 폴더·빈 포트로 띄운다 (e2e/_server.mjs). 파일끼리는 상태를 나누지 않는다
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  forbidOnly: true, // test.only를 남긴 채 통과시키지 않는다
  use: {
    headless: true,
    locale: 'ko-KR',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /mobile\.spec\.mjs$/ },
    // 폰(390px, 터치). 폰 화면만 보는 시나리오는 mobile.spec.mjs에 둔다
    { name: 'mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, testMatch: /mobile\.spec\.mjs$/ },
  ],
});
