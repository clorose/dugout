// ---------- 붙인 그림 ----------
// 입력칸에는 "[이미지 #1]"로 짧게 적고, 그 글자 위에 뱃지를 덮고, 입력칸 위에 작은 그림이 뜬다. 코드가 읽는 ta.value는 늘 경로가 든 원래 글이다 (보내기·쓰던 글 저장·지시 나누기가 그대로 쓴다)
//   그래서 화면에 보이는 글의 자리(selectionStart)는 ta.value가 아니라 ta.shown에 맞춘다
const PIC_TAG = /\[(?:이미지|Image|画像|图片): [^\]\s]*\/uploads\/(\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp))\]/g;
// 글자 사이에 보이지 않는 이음표를, #앞에 붙는 칸을 넣어 줄 끝에서 갈라지지 않게 한다. 그래서 사용자가 손으로 친 "[이미지 #1]"과도 섞이지 않는다
const picMark = (word, n) => `[${[...word].join('\u2060')}\u00a0#${n}]`, PIC_NO = new RegExp(['이미지', 'Image', '画像', '图片'].map(w => picMark(w, '(\\d+)').replace('[', '\\[')).join('|'), 'g'), picNo = m => Number(m.slice(1).find(Boolean));
const QUOTE_LINE = /^>(?!>)/, hasQuote = t => t.split('\n').some(l => QUOTE_LINE.test(l)); // 인용한 줄. '>>>'(파이썬)는 아니다
// 글을 인용 묶음과 나머지로 나눈다 → [{ q, a, b }] (a~b는 글 속의 자리, 줄 끝의 줄바꿈은 뺀다)
function quoteParts(t) {
  const out = []; let at = 0;
  for (const l of t.split('\n')) { const q = QUOTE_LINE.test(l), p = out.at(-1), b = at + l.length; if (p?.q === q) p.b = b; else out.push({ q, a: at, b }); at = b + 1; }
  return out;
}
const PIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5L6 20"/></svg>';
const TA_VALUE = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
// keep = 그림 줄이 생기거나 없어질 때 보던 대화 자리를 지키는 { low, down }
function picBox(ta, keep) {
  let pics = new Map(), html = ''; // 번호 → { tag: 경로가 든 원래 글, name: 파일 이름 }
  const bar = document.createElement('div'); bar.className = 'thumbs'; bar.hidden = true; ta.before(bar);
  // 뱃지: 글자와 똑같은 글을 투명하게 겹쳐 놓고, 그림 자리에만 뱃지를 칠한다. 입력칸(textarea)에는 글자만 들어가서다
  const wrap = document.createElement('div'), over = document.createElement('div'); wrap.className = 'picin'; over.className = 'picov'; over.hidden = true; over.setAttribute('aria-hidden', 'true'); ta.before(wrap); wrap.append(ta, over);
  const shown = () => TA_VALUE.get.call(ta);
  // 이미 붙은 그림은 번호가 그대로고, 새 그림은 다음 번호를 받는다
  const shorten = text => {
    const next = new Map(), no = new Map(); let max = Math.max(0, ...[...text.matchAll(PIC_NO)].map(picNo));
    for (const [tag, name] of text.matchAll(PIC_TAG)) for (const [n, p] of pics) if (p.name === name) { no.set(name, n); next.set(n, { tag, name }); max = Math.max(max, n); }
    const out = text.replace(PIC_TAG, (tag, name) => { if (!no.has(name)) { no.set(name, ++max); next.set(max, { tag, name }); } return picMark(tr('chat.imageTag'), no.get(name)); });
    pics = next; return out;
  };
  const marks = (t = shown()) => pics.size ? [...t.matchAll(PIC_NO)].map(m => ({ a: m.index, b: m.index + m[0].length, n: picNo(m) })).filter(m => pics.has(m.n)) : []; // 붙인 그림의 자리
  // 너비는 소수점까지 맞춘다. clientWidth는 반올림한 값이라 폰에서 입력칸보다 넓어지고, 줄 끝에 걸리는 글자가 다른 줄로 가서 뱃지가 밀린다
  const fit = () => {
    if (over.hidden) return; const s = getComputedStyle(ta);
    for (const k of ['font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'padding', 'textAlign', 'textIndent', 'tabSize', 'wordBreak', 'overflowWrap', 'lineBreak']) over.style[k] = s[k];
    over.style.width = `calc(100% - ${ta.offsetWidth - ta.clientWidth}px)`; over.style.height = `${ta.clientHeight}px`; over.scrollTop = ta.scrollTop;
  };
  const cover = l => {
    const t = shown(), qs = hasQuote(t); over.hidden = !l.length && !qs; ta.classList.toggle('q', qs); over.classList.toggle('q', qs); if (over.hidden) return over.replaceChildren();
    const text = (a, b) => { let at = a, h = ''; for (const m of l) if (m.a >= a && m.b <= b) { h += `${esc(t.slice(at, m.a))}<span class="picb">${esc(t.slice(m.a, m.b))}<i>${PIC_ICON}${esc(tr('chat.imageTag'))} ${m.n}</i></span>`; at = m.b; } return h + esc(t.slice(at, b)); };
    // 묶음마다 상자 하나. 마지막 줄이 비었으면 줄바꿈을 하나 더 넣어야 그 줄이 자리를 차지한다
    over.innerHTML = (qs ? quoteParts(t) : [{ a: 0, b: t.length }]).map(p => `<div${p.q ? ' class="picq"' : ''}>${text(p.a, p.b)}${p.a === p.b || t[p.b - 1] === '\n' ? '\n' : ''}${p.q ? `<button type="button" tabindex="-1" data-noquote="${p.a}" title="${esc(tr('act.cancelQuote'))}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}</div>`).join(''); fit();
  };
  // ×: 그 인용만 뺀다. 아래에 쓴 답은 남긴다
  over.onmousedown = e => e.preventDefault();
  over.onclick = e => {
    const b = e.target.closest('[data-noquote]'); if (!b) return; const t = shown(), p = quoteParts(t).find(p => p.q && p.a === Number(b.dataset.noquote)); if (!p) return;
    ta.setRangeText('', p.a, p.b + (t.slice(p.b).match(/^\n+/)?.[0].length ?? 0), 'preserve'); ta.dispatchEvent(new Event('input')); ta.focus();
  };
  let was = '', from = null; // 앞에 그린 글, 골라 둔 채 고치면 그 시작
  const draw = () => {
    was = shown(); from = null; const on = marks(); cover(on);
    const l = [...new Set(on.map(m => m.n))].sort((a, b) => a - b);
    const now = l.map(n => { const u = esc(apiUrl(`/api/upload/${pics.get(n).name}`)); return `<span class="th"><button type="button" data-pic="${u}" aria-label="${esc(tr('chat.picOpen', { n }))}"><img src="${u}" alt=""><b>#${n}</b></button><button type="button" class="thx" data-nopic="${n}" aria-label="${esc(tr('chat.picRemove', { n }))}" title="${esc(tr('chat.picRemove', { n }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>`; }).join('');
    if (now === html) return;
    const end = keep?.low(); bar.innerHTML = html = now; bar.hidden = !l.length; if (end) keep.down();
  };
  Object.defineProperty(ta, 'shown', { get: shown });
  Object.defineProperty(ta, 'value', { get: () => shown().replace(PIC_NO, (...m) => pics.get(picNo(m.slice(0, 5)))?.tag ?? m[0]), set: v => { TA_VALUE.set.call(ta, shorten(String(v ?? ''))); draw(); } });
  // 뱃지의 글자가 일부만 지워지거나 사이에 글이 끼면 남은 조각도 지운다. 폰 자판은 지우기를 keydown으로 알려 주지 않아서 바뀐 글로 안다
  const mend = () => {
    const now = shown(), c = ta.selectionStart, end = was.length - (now.length - c); if (end < 0 || !was.endsWith(now.slice(c))) return false;
    let s = 0; while (s < Math.min(c, end, from ?? c) && was[s] === now[s]) s++;
    const cut = []; for (const m of marks(was)) if (m.a < s ? m.b > s : m.a < end && m.b > end) { if (m.a < s) cut.push([m.a, s]); if (m.b > end) cut.push([c + Math.max(0, m.a - end), c + m.b - end]); }
    if (!cut.length) return false;
    let t = now, at = c; for (const [a, b] of cut.reverse()) { t = t.slice(0, a) + t.slice(b); if (a < c) at -= b - a; }
    TA_VALUE.set.call(ta, t); ta.setSelectionRange(at, at); return true;
  };
  ta.addEventListener('beforeinput', () => { from = ta.selectionStart === ta.selectionEnd ? null : ta.selectionStart; });
  ta.addEventListener('input', e => { const fix = marks(was).length > 0 && mend(); draw(); if (fix) { e.stopImmediatePropagation(); ta.dispatchEvent(new Event('input')); } });
  ta.addEventListener('scroll', () => { over.scrollTop = ta.scrollTop; }); new ResizeObserver(fit).observe(ta);
  // 커서는 뱃지 속에 서지 않는다. 화살표로 지나가면 건너편으로, 누르면 가까운 쪽으로 간다
  let last = 0;
  document.addEventListener('selectionchange', () => {
    if (document.activeElement !== ta || composing) return; const p = ta.selectionStart; if (p !== ta.selectionEnd) return;
    const m = marks().find(m => m.a < p && p < m.b), to = !m ? p : last === m.a ? m.b : last === m.b ? m.a : p - m.a < m.b - p ? m.a : m.b;
    last = to; if (to !== p) ta.setSelectionRange(to, to);
  });
  // "[이미지 #1]"은 한 번에 지운다. 한 글자씩 지우면 남은 조각이 AI에게 간다
  ta.addEventListener('keydown', e => {
    const a = ta.selectionStart; if (!['Backspace', 'Delete'].includes(e.key) || e.isComposing || a !== ta.selectionEnd) return;
    const m = marks().find(m => a === (e.key === 'Delete' ? m.a : m.b)); if (m) ta.setSelectionRange(m.a, m.b);
  });
  bar.onclick = e => {
    const b = e.target.closest('button'); if (!b) return; if (b.dataset.pic) return openPic(b.dataset.pic, tr('chat.pastedImage'));
    const { tag } = pics.get(Number(b.dataset.nopic)); ta.value = ta.value.replaceAll(`${tag} `, '').replaceAll(tag, ''); ta.dispatchEvent(new Event('input')); ta.focus();
  };
}
picBox($('#input'), { low: () => logLow(), down: () => logDown() });
picBox($('#agentIn'), { low: () => agentLow(), down: () => agentDown() });
picBox($('#cmdIn'));

// 그림 크게 보기: 브라우저로 내보내지 않고 이 화면 위에 띄운다. 그림을 누르면 원래 크기와 화면에 맞춘 크기를 오가고, 바깥이나 ×, Esc로 닫는다
//   ⌘/Ctrl을 누르고 누르면 새 탭이다
function openPic(src, alt) {
  const d = $('#picDlg'), i = $('#picImg'); d.classList.remove('full', 'can'); i.src = src; i.alt = alt; d.showModal();
  const fit = () => d.classList.toggle('can', i.naturalWidth > i.clientWidth + 1); i.onload = fit; if (i.complete) fit();
}
document.addEventListener('click', e => {
  const a = e.target.closest?.('a.upimg'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); openPic(a.href, a.querySelector('img').alt);
});
$('#picDlg').onclick = e => { const d = $('#picDlg'); if (e.target.id !== 'picImg') return d.close(); if (d.classList.contains('can')) d.classList.toggle('full'); };
$('#picDlg').addEventListener('close', () => $('#picImg').removeAttribute('src'));
