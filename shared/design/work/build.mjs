// 지금 ui/index.html의 색·글꼴·버튼 스타일만 가져와 시안을 만든다 (원본은 고치지 않는다): node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const r = f => readFileSync(new URL(f, import.meta.url), 'utf8'), ui = r('../../../ui/index.html'), css = ui.slice(ui.indexOf('<style>') + 7, ui.indexOf('</style>')), theme = ui.slice(ui.indexOf('<script>'), ui.indexOf('</script>') + 9);
for (const [n, f] of [[1, '1-작업판'], [2, '2-메신저'], [3, '3-하나씩']])
  writeFileSync(new URL(encodeURI(f + '.html'), import.meta.url), `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>dugout 시안 · ${f}</title>${theme}<style>${css}${r('base.css')}${r(n + '.css')}</style></head><body><script>${r('data.js')}${r('base.js')}${r(n + '.js')}</script></body></html>`);
