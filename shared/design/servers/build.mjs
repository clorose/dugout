// 지금 ui/index.html을 읽어 시안을 다시 만든다 (원본은 고치지 않는다): node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url), r = f => readFileSync(new URL(f, here), 'utf8');
let h = r('../../../ui/index.html');
h = h.replace('<title>dugout</title>', () => '<title>dugout 시안 · 서버</title>').replace('</style>', () => r('servers.css') + '</style>');
h = h.replace('<script>\nconst $ =', () => `<script>\n${r('data.js')}</script>\n<script>\nconst $ =`).replace('</body>', () => `<script>\n${r('servers.js')}</script>\n</body>`);
writeFileSync(new URL('index.html', here), h);
