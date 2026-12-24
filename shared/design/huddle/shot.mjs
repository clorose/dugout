// 시안 찍기: node shot.mjs a   → /tmp/dghuddle/a/*.png
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const d = process.argv[2], out = `/tmp/dghuddle/${d}`, b = await chromium.launch(); mkdirSync(out, { recursive: true });
for (const [name, w, h, q, dark] of [['pc', 1208, 900, ''], ['pc-dark', 1208, 900, '', 1], ['pc-empty', 1208, 900, 'empty'], ['pc-one', 1208, 900, 'one'], ['pc-many', 1208, 900, 'many'], ['pc-huge', 1208, 900, 'huge'], ['phone', 390, 844, ''], ['phone-many', 390, 844, 'many']]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 500 }); p.on('pageerror', e => console.log(name, '오류', e.message)); p.on('console', m => m.type() === 'error' && console.log(name, '콘솔', m.text()));
  if (dark) await p.addInitScript(() => addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = ':root{--text:#ececef;--tx-2:#b3b4bc;--muted:#8d8f99;--bg:#17181b;--raise:#1f2024;--soft:#26272c;--line-2:rgba(255,255,255,.14);--accent:#8b8df5;--accent-bg:rgba(139,141,245,.16);--green:#4cc38a;--red:#f0716b;--amber:#e0a33f;color-scheme:dark}'; document.head.append(s); }));
  const t = Date.now(); await p.goto(new URL(`${d}/index.html${q ? `?size=${q}` : ''}`, import.meta.url).href); await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${name}.png` });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); console.log(name, `${Date.now() - t}ms`, over > 0 ? `가로로 ${over}px 넘침` : '');
  await p.close();
}
await b.close();
