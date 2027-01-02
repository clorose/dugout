// 휴지통의 줄을 누르면 내용이 나온다: 삭제한 채팅은 대화, 버린 파일은 목록과 파일 내용. 지어낸 데이터만 쓴다.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';

let app; const FILES = 'files-20260101000000-abcd';
const N = 130, name = i => `docs/page-${String(i).padStart(3, '0')}.js`;
test.beforeAll(async () => {
  app = await launch({ projects: ['alpha-web'], seed(app) {
    app.seedTrash('room-old', { title: '지운 그룹 채팅', mode: 'group', cwd: app.proj('alpha-web') });
    const say = (id, label, text, t) => ({ kind: 'ai', id, cli: id, label, turn: 1, ts: ago(t), text });
    writeFileSync(join(app.root, '.trash/room-old/history.jsonl'), [{ kind: 'user', ts: ago(90_000), text: '첫 질문 Q1' }, say('claude', 'Claude', '답 A1', 80_000), say('codex', 'Codex', '답 A2', 70_000), { kind: 'system', event: 'did', id: 'codex', label: 'Codex', ts: ago(60_000), steps: [{ text: '하다 만 말 A3' }] }].map(e => JSON.stringify(e) + '\n').join(''));
    const put = (f, t) => { const p = join(app.root, '.trash', FILES, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); };
    put('files.json', JSON.stringify({ kind: 'files', top: app.proj('alpha-web'), project: 'alpha-web', list: [{ file: 'README.md', status: 'M' }, ...Array.from({ length: N }, (_, i) => ({ file: name(i), status: 'A' }))] }));
    put('files/README.md', '# DOC1\n'); put(`files/${name(129)}`, 'const last = 129;\n'); put('deleted-at', String(ago(1000)));
  } });
});
test.afterAll(async () => { const { left } = await app.stop(); expect(left).toEqual([]); });
const bin = async page => { await gotoApp(page, app); if (page.viewportSize().width < 700) await page.evaluate(() => screen('nav')); await page.locator('#filters [data-f="trash"]').click(); };
const line = (page, id) => page.locator(`#dashList .dr[data-trash="${id}"]`);

test('삭제한 채팅을 누르면 대화가 나온다. AI마다 이름이 붙고 지우기·답장은 없다', async ({ page }) => {
  await bin(page); await line(page, 'room-old').click();
  for (const t of ['첫 질문 Q1', '답 A1', '답 A2', '하다 만 말 A3']) await expect(page.locator('#turns')).toContainText(t);
  await expect(page.locator('#turns .head .name')).toHaveText(['Claude', 'Codex']);
  await expect(line(page, 'room-old')).toHaveClass(/sel/);
  await expect(page.locator('#agentView .tdel')).toHaveCount(0); await expect(page.locator('#agentIn')).toBeHidden();
});

for (const [at, width, height] of [['PC', 1440, 900], ['폰', 390, 844]]) test(`버린 파일을 누르면 목록이 나오고, 파일을 누르면 내용이 나온다 (${at})`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await bin(page); await line(page, FILES).click();
  const rows = page.locator('#binList [data-binfile]'); await expect(rows).toHaveCount(100);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/trash-list-${width}.png` });
  await page.locator(`[data-binpage="2"]`).click(); await expect(rows).toHaveCount(N + 1 - 100);
  await page.locator(`[data-binfile="${name(129)}"]`).click();
  await expect(page.locator('.fview .fvs')).toContainText('const last = 129;');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/trash-file-${width}.png` });
  await page.keyboard.press('Escape'); await expect(page.locator('.fview')).toHaveCount(0); await expect(rows).toHaveCount(N + 1 - 100); // 보던 쪽으로 돌아온다
  await page.locator('#binQ').fill('readme'); await expect(rows).toHaveCount(1); await rows.click();
  await expect(page.locator('.fview .fvdoc h1')).toHaveText('DOC1');
  await page.locator('[data-fvback]').click(); await expect(page.locator('#binQ')).toHaveValue('readme');
});

test('보던 것을 영구 제거하면 닫힌다', async ({ page }) => {
  await bin(page); await line(page, FILES).click(); await expect(page.locator('#binQ')).toBeVisible();
  const del = line(page, FILES).locator('[data-tr-del]'); await del.click(); await expect(page.locator('#binQ')).toBeVisible(); await del.click();
  await expect(line(page, FILES)).toHaveCount(0); await expect(page.locator('#agentView')).toBeHidden();
});
