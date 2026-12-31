// 설정의 스킬: AI마다 켜고 끄기, 받은 파일을 보고 설치, 업데이트, 두 번 눌러 삭제 (ui/app/skills.js). 임시 홈과 가짜 gh만 쓴다
import { test, expect } from '@playwright/test';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors, overflowX } from './_server.mjs';

const skill = (dir, desc) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), `---\nname: x\ndescription: ${desc}\n---\n본문\n`); };
// 이름을 안 주면 목록, 주면 그 폴더에 받는다. 본문은 <임시>/fake/body의 글
const GH = base => `#!/bin/sh
[ -n "$4" ] || { printf 'pdf-tools\\tPDF를 읽고 나눕니다\\nnotes\\t회의록을 정리합니다\\n'; exit; }
[ "$3" = "bad/repo" ] && { echo 'repository not found' >&2; exit 1; }
mkdir -p "$6/$4"; printf -- '---\\nname: x\\ndescription: PDF를 읽고 나눕니다\\nmetadata:\\n  github-repo: https://github.com/some/repo\\n  github-path: skills/%s\\n---\\n%s\\n' "$(basename "$4")" "$(cat ${base}/fake/body)" > "$6/$4/SKILL.md"; echo 'echo 1' > "$6/$4/split.sh"
`;
for (const width of [1440, 390]) test(`스킬 ${width}px: AI마다 켜고 끄고, 받은 파일을 보고 설치하고, 업데이트하고, 두 번 눌러 지운다`, async ({ page }) => {
  const app = await launch({ seed(a) {
    skill(join(a.home, '.claude/skills/review-notes'), '코드 리뷰를 정해 둔 순서로 하고 결과를 표로 정리합니다. 설명이 길어도 표가 넘치지 않아야 합니다.'); skill(join(a.home, '.agents/skills/both'), '여러 AI가 함께 봅니다');
    writeFileSync(join(a.base, 'fake/body'), '1'); const f = join(a.base, 'bin/gh'); writeFileSync(f, GH(a.base).replace('$6/$4"; printf', '$6/$(basename "$4")"; printf').replaceAll('"$6/$4/', '"$6/$(basename "$4")/')); chmodSync(f, 0o755);
  } });
  try {
    await page.setViewportSize({ width, height: 900 }); const errors = watchErrors(page), on = (ai, n) => page.locator(`[data-skon="${ai}:${n}"]`), row = n => page.locator(`[data-skill="${n}"]`), at = (...p) => join(app.home, ...p), shot = n => page.screenshot({ path: test.info().outputPath(`${n}.png`) });
    await gotoApp(page, app); await page.evaluate(() => openSet('skills')); await expect(row('review-notes')).toBeVisible(); await expect(on('claude', 'review-notes')).toBeChecked(); await expect(on('codex', 'both')).toBeDisabled();
    await on('agy', 'review-notes').check(); await expect.poll(() => existsSync(at('.gemini/config/skills/review-notes/SKILL.md'))).toBe(true);
    await on('claude', 'review-notes').uncheck(); await expect.poll(() => existsSync(at('.claude/skills/review-notes'))).toBe(false); await expect(on('opencode', 'review-notes')).toBeEnabled(); await expect(on('agy', 'review-notes')).toBeChecked(); await shot('list'); expect(await overflowX(page)).toBe(0);
    await page.locator('[data-skadd]').click(); await page.locator('#skUrl').fill('아무말'); await page.locator('#skUrl').press('Enter'); await expect(page.locator('#setPane-skills [role=alert]')).toBeVisible(); await expect(page.locator('#skUrl')).toHaveValue('아무말');
    await page.locator('#skUrl').fill('https://github.com/some/repo'); await page.locator('[data-sklook]').click(); await page.locator('#skPick').selectOption('pdf-tools'); await page.locator('[data-skget]').click();
    const box = page.locator('[data-skcheck="pdf-tools"]'); await expect(box.locator('li.run')).toHaveCount(1); expect(existsSync(at('.claude/skills/pdf-tools'))).toBe(false); await expect(box.locator('[data-skai="claude"]')).toBeChecked(); await expect(box.locator('[data-skai="agy"]')).toBeChecked(); await box.locator('[data-skai="agy"]').uncheck(); await shot('check'); expect(await overflowX(page)).toBe(0);
    await box.locator('[data-skput]').click(); await expect(row('pdf-tools')).toBeVisible(); await expect(on('claude', 'pdf-tools')).toBeChecked(); await expect(on('agy', 'pdf-tools')).not.toBeChecked();
    const up = page.locator('[data-skup="pdf-tools"]'), md = () => readFileSync(at('.claude/skills/pdf-tools/SKILL.md'), 'utf8'); await up.click(); await expect(page.locator('#setPane-skills [role=status]')).toBeVisible(); await expect(box).toHaveCount(0);
    writeFileSync(join(app.base, 'fake/body'), '새 본문'); await up.click(); await expect(box).toBeVisible(); expect(md()).not.toContain('새 본문'); await box.locator('[data-skput]').click(); await expect.poll(md).toContain('새 본문');
    const del = page.locator('[data-skdel="pdf-tools"]'); await del.click(); await shot('delete'); expect(existsSync(at('.claude/skills/pdf-tools'))).toBe(true); await del.click(); await expect(row('pdf-tools')).toHaveCount(0); expect(existsSync(at('.claude/skills/pdf-tools'))).toBe(false);
    expect(errors.filter(e => !/400/.test(e))).toEqual([]);
  } finally { await app.stop(); }
});
