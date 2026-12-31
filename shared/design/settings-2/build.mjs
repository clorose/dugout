// 시안 묶기: node shared/design/settings-2/build.mjs <나갈 파일>. 앱의 CSS와 설정 줄을 넣어 파일 하나로 만든다
import { readFileSync, writeFileSync } from 'node:fs';
const read = f => readFileSync(new URL(f, import.meta.url), 'utf8'), html = read('../../../ui/index.html'), ko = JSON.parse(read('../../../locales/ko.json'));
const put = { ROWS: html.slice(html.indexOf('<div id="setPane-look"'), html.indexOf('<div id="setPane-orca"')), CSS: read('../../../ui/app.css'), FNS: JSON.stringify(['briefing', 'split', 'roles', 'manager', 'coach'].map(k => [ko[`set.fn.${k}`], ko[`set.fn.${k}Desc`]])) };
writeFileSync(process.argv[2], read('page.html').replace(/<!--(ROWS|CSS|FNS)-->/g, (_, k) => put[k]));
