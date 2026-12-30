// 답 속 파일 링크: 이름만 보이고, 누르면 대화 칸을 덮어 열리고, 닫으면 보던 자리로 돌아온다
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors } from './_server.mjs';
import { ko, koRe } from '../test/_ko.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const seed = a => {
  const cwd = a.proj('alpha-web'), ts = Date.now() - 36e5; mkdirSync(join(cwd, 'docs'), { recursive: true }); mkdirSync(join(cwd, 'ui'), { recursive: true });
  writeFileSync(join(cwd, 'ui/app.css'), Array.from({ length: 300 }, (_, i) => `.r${i + 1} { color: red; }`).join('\n') + '\n');
  writeFileSync(join(cwd, 'docs/rules.md'), '# 게임 규칙\n\n<script>window.bad=1</script>\n\n## 준비\n\n| 행동 | 비용 |\n| --- | --- |\n| 뽑기 | 1 |\n\n![판](board.png)\n\n[다음 문서](next.md)\n'); writeFileSync(join(cwd, 'docs/next.md'), '# 다음\n\n[밖](../../../root/x)\n');
  writeFileSync(join(cwd, 'docs/board.png'), PNG); writeFileSync(join(cwd, 'demo.html'), '<p id="p">시안</p><script>fetch("/api/dashboard").then(()=>p.textContent="뚫림",()=>p.textContent="막힘")</script>'); writeFileSync(join(cwd, '.env'), 'TOKEN=abc');
  const text = `고쳤습니다.\n\n- [ui/app.css](file://${cwd}/ui/app.css#L104-L116)\n- [\`규칙\` 문서](docs/rules.md)\n- [시안](demo.html)\n- [설정](.env)\n- [밖](/etc/hosts)\n- [사이트](https://example.com/a.md)`;
  a.seedRoom('room-f', { title: '파일 대화', cwd, seen: Date.now(), history: Array.from({ length: 30 }, (_, i) => i % 2 ? { kind: 'ai', id: 'claude', label: 'Claude', turn: i, ts: ts + i * 1000, text: i === 15 ? text : `답 ${i}\n\n둘째 줄\n\n셋째 줄` } : { kind: 'user', ts: ts + i * 1000, text: `물음 ${i}` }) });
};
for (const width of [1440, 390]) test(`${width}px: 누르면 그 줄이 열리고, 닫으면 보던 자리다`, async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed }), errors = watchErrors(page);
  try {
    await page.setViewportSize({ width, height: 900 }); await gotoApp(page, app); await page.evaluate(() => open('room-f'));
    const link = page.locator('#log .flk', { hasText: 'ui/app.css' }), view = page.locator('.fview'), path = page.locator('.fvpath'); await expect(page.locator('#log .flk')).toHaveCount(5); await expect(page.locator('#log')).not.toContainText('file://');
    await link.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); const top = await page.locator('#log').evaluate(x => x.scrollTop);
    await link.click(); await expect(path).toHaveText('ui/app.css:104-116');
    const seen = await page.locator('.fvbody').evaluate(b => { const m = b.querySelector('.fvcode i').getBoundingClientRect(), r = b.getBoundingClientRect(); return [m.top >= r.top && m.bottom <= r.bottom, m.height]; }); expect(seen).toEqual([true, 260]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/fv-code-${width}.png` });
    // 보는 동안 다시 그려도 그대로고, 입력칸에 쓸 수 있고, 새 답이 오면 알린다
    const y = await page.locator('.fvbody').evaluate(b => b.scrollTop); await page.locator('#input').fill('이어서 해 줘'); await expect(page.locator('.fvback em')).toBeHidden();
    app.appendHistory('room-f', { kind: 'ai', id: 'claude', label: 'Claude', turn: 99, ts: Date.now(), text: '새로 온 답' }); await expect(page.locator('.fvback em')).toHaveText(ko('wait.new')); await page.evaluate(() => refresh());
    expect(await page.locator('.fvbody').evaluate(b => b.scrollTop)).toBe(y); await expect(page.locator('#input')).toHaveValue('이어서 해 줘');
    await page.locator('.fvback').click(); await expect(view).toHaveCount(0); expect(Math.abs(await page.locator('#log').evaluate(x => x.scrollTop) - top)).toBeLessThan(2); await page.locator('#input').fill('');
    // 문서: 글로 그리고, 안에 든 링크와 그림은 그 문서의 폴더에서 찾는다. 스크립트는 돌지 않는다
    await page.locator('#log .flk', { hasText: '규칙' }).click(); await expect(view.locator('h1')).toHaveText('게임 규칙'); await expect(view.locator('td').first()).toHaveText('뽑기'); await expect.poll(() => view.locator('img').evaluate(i => i.naturalWidth)).toBe(1); expect(await page.evaluate(() => window.bad)).toBeUndefined();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/fv-doc-${width}.png` });
    await view.locator('.flk').click(); await expect(view.locator('h1')).toHaveText('다음'); await view.locator('.flk').click(); await expect(view.locator('.fvno')).toContainText(koRe('file.no.outside')); await page.keyboard.press('Escape'); await expect(view).toHaveCount(0); await expect(page.locator('#chat')).toBeVisible();
    // HTML은 가둬서 띄우고, 비밀값 파일과 폴더 밖은 열지 않는다
    await page.locator('#log .flk', { hasText: '시안' }).click(); await expect(page.frameLocator('.fview iframe').locator('#p')).toHaveText('막힘'); await page.keyboard.press('Escape');
    for (const [t, no] of [['설정', ko('file.no.secret')], ['밖', ko('file.no.outside')]]) { await page.locator('#log .flk', { hasText: t }).click(); await expect(view.locator('.fvno')).toContainText(no); await page.locator('.fvback').click(); }
    // 브리핑 카드에 펼친 답에서 누르면 그 대화가 열리고 파일이 보인다
    await page.evaluate(() => { showDash(); PICKED = 'room-f'; document.body.insertAdjacentHTML('beforeend', `<div class="hffull" style="position:fixed;top:0;left:0;z-index:99;background:#fff">${md('[카드 링크](docs/next.md)')}</div>`); });
    await page.locator('.hffull .flk').click(); await expect(page.locator('#chat .fview h1')).toHaveText('다음'); await page.evaluate(() => { document.querySelector('.hffull').remove(); PICKED = null; }); await page.locator('.fvback').click();
    // 다른 화면으로 옮기면 닫힌다
    await link.click(); await expect(view).toHaveCount(1); await page.evaluate(() => showDash()); await expect(view).toHaveCount(0); expect(await page.locator('#log').evaluate(x => x.inert)).toBe(false); expect(errors.filter(e => !/Content Security Policy/.test(e))).toEqual([]); // 가둔 HTML이 막힌 것은 뺀다
  } finally { await app.stop(); }
});
// 글자 크기를 바꾸면 줄 높이도 바뀐다. 칠한 곳을 20px로 못박으면 뒤로 갈수록 밀린다
for (const size of ['s', 'l']) test(`글자 크기 ${size}: 가리킨 줄에 딱 맞게 칠해지고, 파일 화면은 코드 에디터 글꼴로 나온다`, async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], seed });
  try {
    await page.addInitScript(size => { localStorage.setItem('dugout:fontsize', size); localStorage.setItem('dugout:codefont', 'Code Font'); localStorage.setItem('dugout:editfont', 'Edit Font'); }, size);
    await gotoApp(page, app); await page.evaluate(() => open('room-f')); await page.locator('#log .flk', { hasText: 'ui/app.css' }).click(); await expect(page.locator('.fvcode i')).toBeVisible();
    const r = await page.locator('.fvbody').evaluate(b => {
      const t = b.querySelector('.fvn').firstChild, at = n => { const i = t.data.split('\n').slice(0, n - 1).join('\n').length + 1, g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + 1); return g.getBoundingClientRect(); }, m = b.querySelector('.fvcode i').getBoundingClientRect(), v = b.getBoundingClientRect(), a = at(104), z = at(116);
      return { first: m.top <= a.top + 1 && a.top - m.top < a.height, last: z.bottom <= m.bottom + 1 && m.bottom - z.bottom < z.height, seen: m.top >= v.top && m.bottom <= v.bottom, font: getComputedStyle(b.querySelector('.fvs')).fontFamily };
    });
    expect(r).toMatchObject({ first: true, last: true, seen: true }); expect(r.font).toMatch(/^"?Edit Font"?,/);
  } finally { await app.stop(); }
});

test('터미널에서 켠 세션의 답에서도 그 세션의 폴더 안 파일이 열린다', async ({ page }) => {
  const app = await launch({ projects: ['alpha-web'], sessions: true, seed: a => {
    const cwd = a.proj('alpha-web'), id = '11111111-2222-4333-8444-555555555555'; writeFileSync(join(cwd, 'note.md'), '# 메모\n');
    a.claudeSession({ pid: a.dummy('claude'), id, cwd, name: '메모 세션', turns: [{ role: 'user', text: '적어 줘', ts: Date.now() - 9e4 }, { role: 'ai', text: `[note.md](file://${cwd}/note.md)에 적었습니다. [밖](/etc/hosts)`, end: true, ts: Date.now() - 8e4 }] });
  } });
  try {
    await gotoApp(page, app); await page.evaluate(() => openAgent('cc:11111111-2222-4333-8444-555555555555'));
    await page.locator('#agentBody .flk', { hasText: 'note.md' }).click(); await expect(page.locator('#agentView .fview h1')).toHaveText('메모'); await page.keyboard.press('Escape');
    await expect(page.locator('.fview')).toHaveCount(0); await page.locator('#agentBody .flk', { hasText: '밖' }).click(); await expect(page.locator('.fvno')).toContainText(koRe('file.no.outside'));
  } finally { await app.stop(); }
});
test('코드는 종류에 맞게 색이 들어가고, 코드 속 태그는 글자로만 보인다. 모르는 종류는 색 없이 보인다', async ({ page }) => {
  const js = `// 로그인 확인\nimport { hash } from './hash.mjs';\n\nexport class Session {\n  static MAX = 30;\n  async check(user, pass) {\n    if (!user || pass.length < 8) return null; // 짧은 것은 거절\n    const tag = '<img src=x onerror="window.bad=1">';\n    return (await hash(\`\${user}:\${pass}\`)) === user.key ? { ok: true, tag } : null;\n  }\n}\n`;
  const app = await launch({ projects: ['alpha-web'], seed: a => {
    const cwd = a.proj('alpha-web'); writeFileSync(join(cwd, 'login.mjs'), js); writeFileSync(join(cwd, 'memo.xyz'), 'const a = 1;\n'); writeFileSync(join(cwd, 'Dockerfile'), 'FROM node\n# 메모\n');
    a.seedRoom('room-c', { title: '색', cwd, seen: Date.now(), history: [{ kind: 'user', ts: Date.now() - 9e4, text: '보여줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: Date.now() - 8e4, text: '[login.mjs](login.mjs#L6-L7) [memo.xyz](memo.xyz) [도커](./Dockerfile)' }] });
  } });
  try {
    const got = []; page.on('request', r => { if (r.url().includes('highlight')) got.push(1); }); await gotoApp(page, app); await page.evaluate(() => open('room-c')); await expect(page.locator('#log .flk')).toHaveCount(3); expect(got).toEqual([]); // 코드를 열기 전에는 불러오지 않는다
    const code = page.locator('.fvs'), color = s => code.locator(s).first().evaluate(x => getComputedStyle(x).color);
    await page.locator('#log .flk', { hasText: 'login' }).click(); await expect(code.locator('.hljs-comment').first()).toHaveText('// 로그인 확인'); expect(await code.textContent()).toBe(js); expect(await page.evaluate(() => window.bad)).toBeUndefined();
    const seen = [];
    for (const t of ['light', 'dark']) { await page.evaluate(x => setTheme(x), t); const c = await Promise.all(['.hljs-keyword', '.hljs-string', '.hljs-comment', '.hljs-number'].map(color)); expect(new Set(c).size).toBe(4); seen.push(...c); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/fv-hl-${t}.png` }); } expect(new Set(seen).size).toBe(8);
    await page.locator('.fvback').click(); await page.locator('#log .flk', { hasText: 'memo' }).click(); await expect(code).toHaveText('const a = 1;'); await expect(code.locator('span')).toHaveCount(0);
    await page.locator('.fvback').click(); await page.locator('#log .flk', { hasText: '도커' }).click(); await expect(code.locator('.hljs-comment')).toHaveText('# 메모'); expect(got).toHaveLength(1);
  } finally { await app.stop(); }
});
