// 지금 ui/index.html을 읽어 시안을 다시 만든다 (원본은 고치지 않는다): node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url), r = f => readFileSync(new URL(f, here), 'utf8');
for (const [v, f, t] of [['side', '1-왼쪽메뉴.html', '왼쪽 메뉴'], ['board', '2-한화면.html', '한 화면'], ['tree', '3-프로젝트뼈대.html', '프로젝트 뼈대']]) {
  let h = r('../../../ui/index.html').replace('<title>dugout</title>', () => `<title>dugout 시안 · ${t}</title>`).replace('</style>', () => r('style.css') + (v === 'tree' ? r('tree.css') : '') + '</style>');
  h = h.replace('<script>\nconst $ =', () => `<script>\n${r('data.js')}</script>\n<script>\nconst $ =`).replace('</body>', () => `<script>\nconst VARIANT = '${v}';\n${r('app.js')}</script>\n</body>`);
  writeFileSync(new URL(encodeURI(f), here), h);
}
