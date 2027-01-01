// 코드 탭: 폴더를 고르고, 파일을 고쳐 저장하고, AI가 바꾼 곳과 겹치면 골라서 저장한다
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, ago } from './_server.mjs';

const BASE = "// 화분마다 다음에 물 줄 날을 정한다\nimport { plants } from './plants.js';\n\nconst DAY = 24 * 60 * 60 * 1000;\n\nexport function nextWater(plant, now = Date.now()) {\n  const gap = plant.days * DAY;\n  return Math.max(now, plant.last + gap);\n}\n\nexport function dueToday() {\n  return plants.filter(p => nextWater(p) <= Date.now());\n}\n\nexport const message = name => `${name}에 물을 주세요`;\n";
for (const [name, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['폰', { width: 390, height: 844 }]]) test(`${name}: 워크트리의 파일을 고치고, 겹친 곳은 골라서 저장한다`, async ({ browser }) => {
  const app = await launch({ gitProjects: ['plant-water'], projects: ['plant-water'] }), phone = viewport.width < 500, page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone }), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) }), errs = []; page.on('pageerror', e => errs.push(e.message));
  try {
    const repo = app.proj('plant-water'), wt = join(app.home, 'wt', 'fern'), file = join(wt, 'src', 'water.js'); mkdirSync(join(repo, 'src')); writeFileSync(join(repo, 'src', 'water.js'), BASE); writeFileSync(join(repo, 'src', 'plants.js'), 'export const plants = [];\n'); writeFileSync(join(repo, '.gitignore'), '.env\nnode_modules/\n'); mkdirSync(join(repo, 'node_modules')); writeFileSync(join(repo, 'node_modules', 'x.js'), '');
    app.git(repo, 'add', '.'); app.git(repo, 'commit', '-q', '-m', 'x'); writeFileSync(join(repo, '.env'), 'HOUR=9\n'); app.git(repo, 'worktree', 'add', '-q', '-b', 'quiet-fern', wt); app.git(repo, 'worktree', 'add', '-q', '-b', 'old-moss', join(app.home, 'wt', 'moss'));
    app.seedRoom('r-a', { title: '알림 문구 바꾸기', cwd: wt, seen: Date.now(), history: [{ kind: 'user', ts: ago(65000), text: '해 줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ago(60000), text: '했습니다.' }] });
    const dir = w => page.locator('#dashList .cdf', { hasText: w }), row = f => page.locator(`#dashList [data-codefile="${f}"]`), ta = page.locator('#codeBody .cdbx textarea'), save = page.locator('#codeSave'), view = page.locator('#codeView'), list = async () => { if (phone) await page.locator('#codeBack').click(); };
    await gotoApp(page, app); await page.evaluate(() => pickFilter(null, 'plant-water')); await page.locator('[data-ptab="code"]').click(); await expect(page.locator('#dashList .idle li')).toHaveCount(3); await shot('1-folders');
    await dir('quiet-fern').click(); await page.locator('[data-codeopen="src/"]').click(); await shot('2-tree'); await row('src/water.js').click(); await expect(ta).toHaveValue(BASE); await expect(save).toBeDisabled(); await expect(page.locator('#codeBody .fvs .hljs-keyword').first()).toBeVisible();
    // 고쳐서 저장한다. 글자와 뒤에 그린 색이 같은 자리에 있어야 한다
    await ta.evaluate(t => { t.focus(); t.setSelectionRange(0, 0); }); await page.keyboard.type('// 머리말\n'); await expect(view).toHaveAttribute('data-dirty', 'true'); await expect(page.locator('#codeBody .fvs')).toContainText('머리말'); await shot('3-edit');
    expect(await page.evaluate(() => { const a = document.querySelector('.cdbx .fvs'), b = document.querySelector('.cdbx textarea'), g = e => { const s = getComputedStyle(e); return [s.fontFamily, s.fontSize, s.lineHeight, s.letterSpacing, s.paddingLeft, s.tabSize].join(); }; return [g(a) === g(b), b.scrollHeight <= b.clientHeight + 1, b.scrollWidth <= b.clientWidth + 1, document.documentElement.scrollWidth <= innerWidth]; })).toEqual([true, true, true, true]);
    await page.keyboard.press('ControlOrMeta+s'); await expect(view).toHaveAttribute('data-dirty', 'false'); expect(readFileSync(file, 'utf8')).toBe('// 머리말\n' + BASE);
    // 보는 동안 AI가 바꾸면 따라 바뀌고, 쓰던 것이 있으면 그대로 둔다
    writeFileSync(file, BASE); await page.evaluate(() => pollCode()); await expect(ta).toHaveValue(BASE);
    const mine = BASE.replace('plant.days * DAY', 'plant.days * 2 * DAY').replace('물을 주세요', '물 줄 시간이에요'), ai = BASE.replace('plant.days * DAY', '(plant.days + rain) * DAY').replace('물을 주세요', '물 주는 날입니다').replace("import { plants } from './plants.js';", "import { plants } from './plants.js';\nimport { rain } from './rain.js';");
    await ta.fill(mine); writeFileSync(file, ai); await page.evaluate(() => pollCode()); await expect(ta).toHaveValue(mine); await expect(page.locator('#codeNote')).toBeVisible(); await shot('4-newer');
    await save.click(); await expect(page.locator('#codeBody .bk')).toHaveCount(2); await expect(save).toBeDisabled(); expect(readFileSync(file, 'utf8')).toBe(ai); await shot('5-clash');
    await page.locator('#codeBody .bk').nth(0).locator('[data-clash="mine"]').click(); await page.locator('[data-clashgo="1"]').click(); await page.locator('#codeBody .bk').nth(1).locator('[data-clash="hand"]').click(); await page.locator('[data-hand]').fill('export const message = name => name;'); await shot('6-picked');
    await save.click(); await expect(ta).toBeVisible(); await expect(view).toHaveAttribute('data-dirty', 'false'); expect(readFileSync(file, 'utf8')).toBe(ai.replace('(plant.days + rain) * DAY', 'plant.days * 2 * DAY').replace(/export const message.*\n/, 'export const message = name => name;\n'));
    // 쓰던 글은 다른 데 다녀와도 남는다. 되돌리기는 다시 물릴 수 있다
    await ta.fill('쓰는 중'); await list(); await expect(row('src/water.js').locator('.cddot')).toBeVisible(); await row('src/plants.js').click(); await expect(ta).toHaveValue('export const plants = [];\n'); await list(); await row('src/water.js').click(); await expect(ta).toHaveValue('쓰는 중'); await page.locator('#codeUndo').click(); await expect(view).toHaveAttribute('data-dirty', 'false');
    // 원래 폴더: git이 관리하는 것은 보기만, .env는 고친다. node_modules는 없다
    await list(); await page.locator('[data-codeback]').click(); await dir('main').click(); await expect(row('.env')).toBeVisible(); await expect(page.locator('[data-codeopen]')).toHaveCount(1); await page.locator('[data-codeopen="src/"]').click(); await row('src/water.js').click(); await expect(ta).toHaveJSProperty('readOnly', true); await expect(save).toBeHidden(); await shot('7-home');
    await list(); await row('.env').click(); await expect(ta).toHaveValue('HOUR=9\n'); await ta.fill('HOUR=8\n'); await save.click(); await expect(view).toHaveAttribute('data-dirty', 'false'); expect(readFileSync(join(repo, '.env'), 'utf8')).toBe('HOUR=8\n');
    // 설정을 끄면 목록만 남는다
    await list(); await page.evaluate(async () => { await saveTime('code', 0); renderDash(); }); await expect(page.locator('#dashList .idle li')).toHaveCount(3); await expect(page.locator('#dashList button.cdf')).toHaveCount(0);
    expect(errs).toEqual([]);
  } finally { await page.close(); await app.stop(); }
});
