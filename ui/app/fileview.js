// ---------- 답 속 파일 열기 ----------
// 답의 파일 링크(core.js의 md가 만든 .flk)를 누르면 대화 칸을 덮고 그 파일을 보여 준다. 입력칸은 그대로 남아 보면서 말할 수 있다
//   대화는 뒤에 그대로 두어서(inert) 닫으면 보던 자리다. 파일은 서버가 그 대화의 폴더 안에서만 찾아 준다 (lib/files.mjs)
let FV = null; // { id, base, box, full, at, back }   full = 연 파일의 경로, at = 열 때 마지막 답의 시각, back = 누른 링크
const FLINE = n => `calc(var(--fl)*${n})`; // 코드 n줄의 높이. 한 줄(--fl)은 app.css의 .fvcode가 정하고, 글자 크기 설정을 따라 바뀐다
const fileLines = p => { const m = p.match(/#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i) ?? p.match(/:(\d+)(?::\d+)?(?:-(\d+))?$/); return m ? { path: p.slice(0, m.index), a: Number(m[1]), b: Math.max(Number(m[1]), Number(m[2]) || 0) } : { path: p }; };
const fileAt = () => (current ? lastView?.history?.findLast(e => e.kind === 'ai')?.ts : HIST?.items?.findLast(x => x.role === 'ai')?.at) ?? 0;
const fileUrl = (path, from, raw) => `${FV.base}?path=${encodeURIComponent(path)}${from ? `&from=${encodeURIComponent(from)}` : ''}${raw ? '&raw=1' : ''}`;

// 코드 색: highlight.js(ui/vendor)를 처음 코드를 열 때 한 번만 불러온다. 모르는 종류이거나 너무 길거나 못 불러오면 색 없이 보인다. 색은 app.css의 .fvs
const HL_MAX = 400_000, HL_AS = { vue: 'xml', svelte: 'xml', astro: 'xml', jsonl: 'json', json5: 'json', webmanifest: 'json', conf: 'ini', cfg: 'ini', env: 'ini', editorconfig: 'ini', npmrc: 'ini', gitconfig: 'ini', fish: 'bash', command: 'bash', dockerfile: 'bash', containerfile: 'bash', brewfile: 'ruby', gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby', makefile: 'makefile', zshrc: 'bash', zprofile: 'bash', zshenv: 'bash', bashrc: 'bash', bash_profile: 'bash', profile: 'bash' };
let hlReady = null;
const loadHl = () => hlReady ??= new Promise(ok => { const s = document.createElement('script'); s.src = apiUrl('/vendor/highlight.min.js'); s.onload = () => ok(true); s.onerror = () => { hlReady = null; s.remove(); ok(false); }; document.head.append(s); });
function langOf(name, text) {
  const n = name.toLowerCase().replace(/\.(?:example|sample|template)$/, ''), base = n.replace(/^\./, ''), ext = n.split('.').pop();
  const run = text.match(/^#!.*?\b(node|bash|zsh|sh|python|ruby|perl|php|deno|bun)/)?.[1];
  return [HL_AS[base], HL_AS[ext], n.includes('.') && ext, { node: 'javascript', deno: 'typescript', bun: 'typescript' }[run] ?? run].find(l => l && hljs.getLanguage(l));
}
async function codeHtml(name, text) {
  if (text.length > HL_MAX || !await loadHl()) return esc(text);
  try { const language = langOf(name, text); return language ? hljs.highlight(text, { language, ignoreIllegals: true }).value : esc(text); } catch { return esc(text); }
}

async function openFile(target, from = '') {
  const bin = trashFiles(), id = current ?? currentAgent ?? bin; if (!id) return;
  const { path, a, b } = bin && !from ? { path: target } : fileLines(target), log = current ? $('#log') : $('#agentBody'), old = FV;
  if (!old) { const v = document.createElement('section'); v.className = 'fview'; v.tabIndex = -1; log.after(v); log.inert = true; FV = { box: v, log, at: fileAt(), back: document.activeElement }; if (!history.state?.file) history.pushState({ file: 1 }, ''); }
  const me = FV = { ...FV, id, base: `/api/${bin ? 'trash' : current ? 'rooms' : 'sessions'}/${encodeURIComponent(id)}/file`, full: null };
  const name = path.replace(/#[^/]*$/, '').split('/').pop(), draw = (label, title, html) => {
    me.box.setAttribute('aria-label', label);
    me.box.innerHTML = `<div class="fvbar"><button type="button" class="fvback" data-fvback><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>${esc(tr(bin ? 'trash.fileList' : 'file.back'))}<em hidden>${esc(tr('wait.new'))}</em></button><span class="fvpath" title="${esc(title)}"><bdi dir="ltr">${esc(label)}</bdi></span></div><div class="fvbody" tabindex="0"></div>`;
    me.box.querySelector('.fvbody').innerHTML = html; fileNews();
  };
  draw(name, name, '<div class="dskel"></div><div class="dskel"></div>'); me.box.focus({ preventScroll: true });
  const r = isFar(id) ? { no: 'far' } : await api(fileUrl(path, from)).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (FV !== me) return; // 그사이 닫았거나 다른 것을 열었다
  if (r.error || r.no) return draw(r.path ?? name, r.full ?? name, `<div class="fvno" role="alert">${esc(r.error ?? tr(`file.no.${r.no}`))}</div>`);
  me.full = r.full; const raw = esc(apiUrl(fileUrl(r.full, '', true))), body = () => me.box.querySelector('.fvbody');
  if (r.kind === 'image') return draw(r.path, r.full, `<div class="fvimg"><img src="${raw}" alt="${esc(r.name)}"></div>`);
  if (r.kind === 'audio' || r.kind === 'video') return draw(r.path, r.full, `<div class="fvimg"><${r.kind} src="${raw}" controls playsinline preload="metadata" aria-label="${esc(r.name)}"></${r.kind}></div>`);
  if (r.kind === 'html') return draw(r.path, r.full, `<iframe src="${raw}" title="${esc(r.name)}" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>`);
  if (r.kind === 'md') {
    draw(r.path, r.full, `<div class="text fvdoc">${md(r.text.replace(/\r\n?/g, '\n'), { doc: true })}</div>`);
    for (const i of body().querySelectorAll('img[data-fimg]')) { i.onerror = () => i.replaceWith(i.alt); i.src = apiUrl(fileUrl(i.dataset.fimg, r.full, true)); }
    return;
  }
  const lines = r.text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n'), n = lines.length, on = a && a <= n, z = Math.min(b, n), code = await codeHtml(r.name, lines.join('\n'));
  if (FV !== me) return;
  draw(on ? `${r.path}:${a}${z > a ? `-${z}` : ''}` : r.path, r.full, `<div class="fvcode">${on ? `<i style="top:${FLINE(a - 1)};height:${FLINE(z - a + 1)}"></i>` : ''}<pre class="fvn" aria-hidden="true">${lines.map((_, i) => i + 1).join('\n')}</pre><pre class="fvs">${code}\n</pre></div>`);
  if (on) body().scrollTop = Math.max(0, body().querySelector('.fvcode i').offsetTop - body().clientHeight / 4);
}
// 닫았으면 true. look = 대화가 다시 보이니 새 답을 읽은 것으로 적는다 (다른 화면으로 옮기는 중이면 false)
function closeFile(seen = true) {
  if (!FV) return false;
  const { box, log, back } = FV; FV = null; for (const m of box.querySelectorAll('video, audio')) { m.pause(); m.removeAttribute('src'); m.load(); } box.remove(); log.inert = false;
  if (seen) { if (back?.isConnected && log.contains(back)) back.focus({ preventScroll: true }); look(); }
  return true;
}
// 뒤로 가기(마우스의 뒤로 버튼, 폰의 뒤로 밀기)도 채팅으로 돌아간다. 열 때 방문 기록을 한 칸 만들고, 그 칸은 다음 파일이 다시 쓴다. 백스페이스는 브라우저마다 달라서 직접 받는다
addEventListener('popstate', () => closeFile());
document.addEventListener('keydown', e => { if (e.key === 'Backspace' && FV && !typing(e.target) && !document.querySelector('dialog[open]')) { e.preventDefault(); closeFile(); } });
// 보는 동안 새 답이 오면 `‹ 채팅` 옆에 알린다
function fileNews() { const m = FV?.box.querySelector('.fvback em'); if (m) m.hidden = !(fileAt() > FV.at); }
document.addEventListener('click', e => {
  if (e.target.closest('[data-fvback]')) return closeFile();
  const b = e.target.closest('.flk'); if (!b) return;
  if (b.closest('.fview')) return openFile(b.dataset.file, FV.full);
  if (b.closest('.hffull') && PICKED) goTalk(PICKED); else if (!b.closest('#log, #agentBody:not(.arch)')) return; // 브리핑 카드의 답은 그 대화를 열고 보여 준다
  openFile(b.dataset.file);
});
