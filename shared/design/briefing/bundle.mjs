// 시안마다 파일 하나로 묶는다: node bundle.mjs <넣을 폴더>. 더글의 답 안에 띄우면 폰에서도 눌러 볼 수 있다
//   답 안의 HTML은 다른 파일이나 틀을 부르지 못해서(lib/visuals.mjs) 스타일, 데이터, 로고를 글로 넣는다
import { readFileSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
const at = p => join(import.meta.dirname, p), text = p => readFileSync(at(p), 'utf8'), out = process.argv[2];
const sub = (s, a, b) => { if (s.split(a).length !== 2) throw new Error(`한 번만 나와야 한다: ${a.slice(0, 60)}`); return s.split(a).join(b); };
const logos = Object.fromEntries(['claude', 'codex', 'agy', 'glm'].map(a => [a, `data:image/png;base64,${readFileSync(at(`../../../discord/avatars/${a}.png`)).toString('base64')}`]));
const data = sub(text('../huddle/data.js'), 'logo: ai => `../../../../discord/avatars/${ai}.png`', `logo: ai => (${JSON.stringify(logos)})[ai]`);
let shell = text('shell.js');
shell = sub(shell, `document.write('<script src="../../huddle/data.js"><\\/script>');\n`, '');
shell = sub(shell, '<link rel="stylesheet" href="../../../../ui/app.css">', '');
shell = shell.replace(/^\{ const q = new URLSearchParams.*$/m, ''); // 밝게·어둡게는 더글이 정한다
// 답 안에서는 틀의 높이가 내용에 맞춰지므로 정해 준다. 크게 보면 창에 맞는다
const FIT = '<style>html { overflow:hidden; } body { height:max(100dvh, 620px); }</style>';
const head = `<style>${text('../../../ui/app.css')}</style>${FIT}`, frame = `<script>${data}</script>\n<script>${shell}</script>`;
for (const d of ['b2', 'c2', 'd2', 'e']) {
  let s = text(`${d}/index.html`); s = sub(s, '</head>', `${head}</head>`); s = sub(s, '<script src="../shell.js"></script>', '\u0000'); s = s.split('\u0000').join(frame);
  writeFileSync(join(out, `briefing-${d}.html`), s);
}
// A안의 안쪽은 스타일 이름이 더글과 겹쳐서 따로 가둔다 (shadow root). 폭은 왼쪽 메뉴까지 더해 잰다
{
  const s = text('a/inner.html'), css = s.match(/<style>([^]*?)<\/style>/)[1].replace(/:root(\[data-theme="dark"\])? \{/g, (_, d) => d ? ':host-context([data-theme="dark"]) {' : ':host {').replace(/^ {2}:host-context[^]*?\}$/m, '').replace('  body { margin: 0;', '  :host { display: block; flex: 1; min-height: 0;').replace('height: 100vh; height: 100dvh; }', 'height: 100%; }').replace('(max-width: 660px)', '(max-width: 960px)').replace('display: block; flex: 1;', 'flex: 1; display: block;');
  const body = s.match(/<body>([^]*?)<script src=/)[1], js = s.match(/<script>\n(const \$ =[^]*?)<\/script>/)[1].replaceAll('document.querySelector(', 'R.querySelector(').replaceAll('document.addEventListener(', 'R.addEventListener(').replace("parent.postMessage({ states: H.talks.map(t => [t.id, t.state]) }, '*');", 'D.side();');
  writeFileSync(join(out, 'briefing-a.html'), `<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>브리핑 시안 A</title>\n${head}<style>#mgrShow, #hqBrief { display:none; }</style></head>\n<body>\n${frame}\n<script>\nconst host = document.createElement('div'); host.style.cssText = 'flex:1;min-height:0'; document.querySelector('#stage').append(host); const R = host.attachShadow({ mode: 'open' });\nR.innerHTML = ${JSON.stringify(`<style>${css}</style>${body}`).replaceAll('</', '<\\/')};\n${js}</script>\n</body>\n</html>\n`);
}
