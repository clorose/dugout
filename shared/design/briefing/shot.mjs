// 시안 찍기: node shot.mjs a   → /tmp/dgbriefing/a/*.png
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const d = process.argv[2], out = `/tmp/dgbriefing/${d}`, b = await chromium.launch(); mkdirSync(out, { recursive: true });
for (const [name, w, h, q, dark] of [['pc', 1440, 900, ''], ['pc-dark', 1440, 900, '', 1], ['pc-empty', 1440, 900, 'empty'], ['pc-one', 1440, 900, 'one'], ['pc-many', 1440, 900, 'many'], ['pc-huge', 1440, 900, 'huge'], ['phone', 390, 844, ''], ['phone-many', 390, 844, 'many']]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 500 }); p.on('pageerror', e => console.log(name, '오류', e.message)); p.on('console', m => m.type() === 'error' && console.log(name, '콘솔', m.text()));
  const t = Date.now(); await p.goto(new URL(`${d}/index.html?size=${q || 'some'}&theme=${dark ? 'dark' : 'light'}`, import.meta.url).href); await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${name}.png` });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); console.log(name, `${Date.now() - t}ms`, over > 0 ? `가로로 ${over}px 넘침` : '');
  await p.close();
}
await b.close();
