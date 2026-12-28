// ---------- 붙인 그림 ----------
// 입력칸에는 보이지 않는 칸만 넣고, 그 위에 뱃지를 덮고, 입력칸 위에 작은 그림이 뜬다. 코드가 읽는 ta.value는 늘 경로가 든 원래 글이다 (보내기·쓰던 글 저장·지시 나누기가 그대로 쓴다)
//   그래서 화면에 보이는 글의 자리(selectionStart)는 ta.value가 아니라 ta.shown에 맞춘다
const PIC_TAG = /\[(?:이미지|Image|画像|图片): [^\]\s]*\/uploads\/(\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp))\]/g;
// 그림 자리: 보이지 않는 글자로 번호를 적고 빈칸(줄이 안 갈라지는 칸)으로 뱃지 너비를 채운다. 뱃지가 조금 어긋나도 밑에서 새어 나올 글자가 없다
const PIC_MARK = (n, gaps) => `\u2064${n.toString(2).replace(/0/g, '\u2060').replace(/1/g, '\u200c')}${'\u00a0'.repeat(gaps)}\u2064`, PIC_NO = /\u2064([\u2060\u200c]+)\u00a0+\u2064/g, picNo = m => parseInt(m[1].replace(/\u2060/g, '0').replace(/\u200c/g, '1'), 2);
const QUOTE_LINE = /^>(?!>)/, hasQuote = t => t.split('\n').some(l => QUOTE_LINE.test(l)); // 인용한 줄. '>>>'(파이썬)는 아니다
// 글을 인용 묶음과 나머지로 나눈다 → [{ q, a, b }] (a~b는 글 속의 자리, 줄 끝의 줄바꿈은 뺀다). 코드블록 안은 인용이 아니다
function quoteParts(t) {
  const out = []; let at = 0, code = false;
  for (const l of t.split('\n')) { const q = !code && QUOTE_LINE.test(l), p = out.at(-1), b = at + l.length; if (/^\s*```/.test(l)) code = !code; if (p?.q === q) p.b = b; else out.push({ q, a: at, b }); at = b + 1; }
  return out;
}
// 인용 말풍선 자리: 입력칸에는 보이지 않는 글자로 두세 줄을 비워 두고, 그 위에 말풍선을 덮는다. 첫 줄의 보이지 않는 글자가 번호다. 마지막 줄바꿈까지 한 덩어리라 아랫줄 맨 앞에서 지우면 말풍선이 통째로 빠진다
const Q_MARK = (n, lines) => `\u2063${n.toString(2).replace(/0/g, '\u200b').replace(/1/g, '\u200c')}\u2063${'\n\u2060'.repeat(lines)}\n`, Q_NO = /\u2063([\u200b\u200c]+)\u2063(?:\n\u2060){1,2}\n/g, qNo = s => parseInt(s.replace(/\u200b/g, '0').replace(/\u200c/g, '1'), 2);
// 글의 너비. 맥 앱(WebKit)의 캔버스는 직접 설치한 글꼴을 못 써서 화면 요소로 잰다
const textWide = (font, text) => { const s = document.createElement('span'); s.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre'; s.style.font = font; s.textContent = text; document.body.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; };
const PIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5L6 20"/></svg>';
const TA_VALUE = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
// keep = 그림 줄이 생기거나 없어질 때 보던 대화 자리를 지키는 { low, down }
function picBox(ta, keep) {
  let pics = new Map(), html = ''; // 번호 → { tag: 경로가 든 원래 글, name: 파일 이름 }
  const bar = document.createElement('div'); bar.className = 'thumbs'; bar.hidden = true; ta.before(bar);
  // 뱃지: 글자와 똑같은 글을 투명하게 겹쳐 놓고, 그림 자리에만 뱃지를 칠한다. 입력칸(textarea)에는 글자만 들어가서다
  const wrap = document.createElement('div'), over = document.createElement('div'); wrap.className = 'picin'; over.className = 'picov'; over.hidden = true; over.setAttribute('aria-hidden', 'true'); ta.before(wrap); wrap.append(ta, over);
  const shown = () => TA_VALUE.get.call(ta);
  // 스크롤은 글과 뱃지를 함께 담은 상자(wrap)가 한다. 입력칸은 늘 글 높이만큼 다 펴 둔다. 따로 움직이면 뱃지가 한 박자 늦게 따라온다
  //   ta.scrollTop = 줄이 늘어 커서를 보이려고 브라우저가 입력칸 속을 먼저 올린 만큼. 그만큼 상자를 올린다
  let wide = 0; ta.box = wrap;
  ta.fitText = () => {
    const top = wrap.scrollTop + ta.scrollTop, was = ta.offsetHeight; ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; ta.scrollTop = 0;
    wrap.scrollTop = ta.offsetHeight > was && document.activeElement === ta && ta.selectionEnd === shown().length ? wrap.scrollHeight : top; // 끝에 쓰다가 늘어난 줄은 WebKit이 보여 주지 않는다
    wide = ta.clientWidth; fit();
  };
  // 뱃지(.picb i: 글자 .82배, 아이콘 1em, 사이 .28em)가 들어갈 만큼의 칸 수
  const gaps = n => { const s = getComputedStyle(ta), size = parseFloat(s.fontSize) || 14, w = (font, t) => textWide(`${font} ${s.fontFamily}`, t); return Math.ceil((w(`600 ${size * .82}px`, `${tr('chat.imageTag')} ${n}`) + size * 1.75) / w(`${s.fontWeight} ${size}px`, '\u00a0')); };
  // 이미 붙은 그림은 번호가 그대로고, 새 그림은 다음 번호를 받는다
  const shorten = text => {
    const next = new Map(), no = new Map(); let max = Math.max(0, ...[...text.matchAll(PIC_NO)].map(picNo));
    for (const [tag, name] of text.matchAll(PIC_TAG)) for (const [n, p] of pics) if (p.name === name) { no.set(name, n); next.set(n, { tag, name }); max = Math.max(max, n); }
    const out = text.replace(PIC_TAG, (tag, name) => { if (!no.has(name)) { no.set(name, ++max); next.set(max, { tag, name }); } return PIC_MARK(no.get(name), gaps(no.get(name))); });
    pics = next; return out;
  };
  const picsIn = t => pics.size ? [...t.matchAll(PIC_NO)].map(m => ({ a: m.index, b: m.index + m[0].length, n: picNo(m) })).filter(m => pics.has(m.n)) : []; // 붙인 그림의 자리
  // 인용: 번호 → '> '로 시작하는 원래 글. 되돌리기(⌘Z)로 돌아올 수 있어 뺀 것도 지우지 않는다
  const quotes = new Map(), quotesIn = t => quotes.size ? [...t.matchAll(Q_NO)].map(m => ({ a: m.index, b: m.index + m[0].length, n: qNo(m[1]), q: true })).filter(m => quotes.has(m.n)) : [];
  const marks = (t = shown()) => [...picsIn(t), ...quotesIn(t)].sort((x, y) => x.a - y.a);
  // 원래 글 → 입력칸의 글. 말풍선 앞뒤의 빈 줄은 말풍선이 대신한다. 말풍선 사이에는 답을 쓸 줄이 늘 하나 있다
  const seat = text => {
    const l = quoteParts(text); if (!l.some(p => p.q)) return text;
    return l.map((p, i) => {
      let t = text.slice(p.a, p.b);
      if (p.q) { const n = quotes.size + 1, say = unquote(t); quotes.set(n, t); const font = `${12.5 * (Number(getComputedStyle(document.documentElement).getPropertyValue('--fz')) || 1)}px ${getComputedStyle(ta).fontFamily}`; return Q_MARK(n, say.includes('\n') || textWide(font, say) > (ta.clientWidth || 320) - 84 ? 2 : 1); }
      if (l[i - 1]) t = t.replace(/^\n/, ''); return l[i + 1] ? `${t.replace(/\n$/, '')}\n` : t;
    }).join('');
  };
  const unquote = t => t.split('\n').map(x => x.replace(/^>\s?/, '')).join('\n').trim();
  // 입력칸의 글 → 원래 글
  const full = t => {
    let out = '', at = 0; for (const m of quotesIn(t)) { const say = t.slice(at, m.a).replace(/\n$/, ''); out += `${at || say ? `${say}\n\n` : ''}${quotes.get(m.n)}\n\n`; at = m.b; }
    return (out + t.slice(at)).replace(PIC_NO, (...m) => pics.get(picNo(m))?.tag ?? m[0]);
  };
  const fit = () => {
    if (over.hidden) return; const s = getComputedStyle(ta);
    for (const k of ['font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'padding', 'textAlign', 'textIndent', 'tabSize', 'wordBreak', 'overflowWrap', 'lineBreak']) over.style[k] = s[k];
    over.style.height = `${ta.offsetHeight}px`;
  };
  const cover = l => {
    over.hidden = !l.length; if (!l.length) return over.replaceChildren();
    // 말풍선마다 상자 하나, 그 사이의 글도 상자 하나. 끝에 줄바꿈을 하나 더 넣어야 마지막 빈 줄이 자리를 차지한다
    const t = shown(); let at = 0, h = '<div>';
    for (const m of l) {
      h += esc(t.slice(at, m.a)); at = m.b; const own = esc(t.slice(m.a, m.b));
      h += m.q ? `</div><div class="picq">${own}<i class="qbar">${QUOTE_SVG}<span class="qt" style="-webkit-line-clamp:${own.split('\n').length - 2}">${esc(unquote(quotes.get(m.n)))}</span><button type="button" class="qx" tabindex="-1" data-noquote="${m.a}" title="${esc(tr('act.cancelQuote'))}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></i></div><div>`
        : `<span class="picb">${own}<i>${PIC_ICON}${esc(tr('chat.imageTag'))} ${m.n}</i></span>`;
    }
    over.innerHTML = `${h}${esc(t.slice(at))}\n</div>`; fit();
  };
  // ×: 그 인용만 뺀다. 아래에 쓴 답은 남긴다
  over.onmousedown = e => { if (e.target.closest('button')) e.preventDefault(); };
  over.onclick = e => {
    const b = e.target.closest('[data-noquote]'), m = b && quotesIn(shown()).find(m => m.a === Number(b.dataset.noquote)); if (!m) return;
    ta.setRangeText('', m.a, m.b, 'preserve'); ta.dispatchEvent(new Event('input')); ta.focus();
  };
  // 말풍선은 늘 새 줄에서 시작하고, 앞 말풍선과의 사이에 빈 줄이 있다. 붙어 버렸으면 줄을 넣는다. 한글을 조합하는 동안에는 건드리지 않는다
  const tidy = () => {
    const l = quotesIn(shown()).reverse(); if (composing || !l.length) return;
    for (const m of l) if (m.a && (shown()[m.a - 1] !== '\n' || quotesIn(shown()).some(o => o.b === m.a))) { const c = ta.selectionStart, e = ta.selectionEnd; ta.setRangeText('\n', m.a, m.a, 'preserve'); ta.setSelectionRange(c + (c > m.a), e + (e > m.a)); }
  };
  ta.addEventListener('compositionend', () => setTimeout(() => { const t = shown(); tidy(); if (t !== shown()) ta.dispatchEvent(new Event('input')); }));
  // 복사·잘라내기에는 원래 글이 가고, 붙여넣은 인용은 다시 말풍선이 된다
  const carry = e => {
    const a = ta.selectionStart, b = ta.selectionEnd, t = shown().slice(a, b); if (!quotesIn(t).length) return;
    e.preventDefault(); e.clipboardData.setData('text/plain', full(t).trim()); if (e.type === 'cut') { ta.setRangeText('', a, b, 'end'); ta.dispatchEvent(new Event('input')); }
  };
  ta.addEventListener('copy', carry); ta.addEventListener('cut', carry);
  ta.addEventListener('paste', e => {
    const t = e.clipboardData?.getData('text/plain').replace(/\r\n/g, '\n') ?? ''; if (e.defaultPrevented || !quoteParts(t).some(p => p.q)) return;
    e.preventDefault(); ta.setRangeText(seat(t), ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input'));
  });
  let last = 0, was = '', from = null; // 앞에 그린 글, 골라 둔 채 고치면 그 시작
  const draw = () => {
    tidy(); was = shown(); from = null; const on = marks(); cover(on);
    const l = [...new Set(on.filter(m => !m.q).map(m => m.n))].sort((a, b) => a - b);
    const now = l.map(n => { const u = esc(apiUrl(`/api/upload/${pics.get(n).name}`)); return `<span class="th"><button type="button" data-pic="${u}" aria-label="${esc(tr('chat.picOpen', { n }))}"><img src="${u}" alt=""><b>#${n}</b></button><button type="button" class="thx" data-nopic="${n}" aria-label="${esc(tr('chat.picRemove', { n }))}" title="${esc(tr('chat.picRemove', { n }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>`; }).join('');
    if (now === html) return;
    const end = keep?.low(); bar.innerHTML = html = now; bar.hidden = !l.length; if (end) keep.down();
  };
  Object.defineProperty(ta, 'shown', { get: shown });
  Object.defineProperty(ta, 'value', { get: () => full(shown()), set: v => { TA_VALUE.set.call(ta, shorten(seat(String(v ?? '')))); draw(); } });
  // 뱃지의 글자가 일부만 지워지거나 사이에 글이 끼면 남은 조각도 지운다. 폰 자판은 지우기를 keydown으로 알려 주지 않아서 바뀐 글로 안다
  const mend = () => {
    const now = shown(), c = ta.selectionStart, end = was.length - (now.length - c); if (end < 0 || !was.endsWith(now.slice(c))) return false;
    let s = 0; while (s < Math.min(c, end, from ?? c) && was[s] === now[s]) s++;
    // 커서가 아직 말풍선 줄에 있을 때 글자가 들어왔으면 말풍선은 두고 글자만 옆 줄로 옮긴다
    const at0 = s === end && quotesIn(was).find(m => m.a < s && s < m.b);
    if (at0) { const add = now.slice(s, c), to = at0.a && last >= at0.b ? at0.a - 1 : at0.b; TA_VALUE.set.call(ta, was.slice(0, to) + add + was.slice(to)); ta.setSelectionRange(to + add.length, to + add.length); return true; }
    const cut = []; for (const m of marks(was)) if (m.a < s ? m.b > s : m.a < end && m.b > end) { if (m.a < s) cut.push([m.a, s]); if (m.b > end) cut.push([c + Math.max(0, m.a - end), c + m.b - end]); }
    if (!cut.length) return false;
    let t = now, at = c; for (const [a, b] of cut.reverse()) { t = t.slice(0, a) + t.slice(b); if (a < c) at -= b - a; }
    TA_VALUE.set.call(ta, t); ta.setSelectionRange(at, at); return true;
  };
  ta.addEventListener('beforeinput', () => { from = ta.selectionStart === ta.selectionEnd ? null : ta.selectionStart; });
  ta.addEventListener('input', e => { const fix = marks(was).length > 0 && mend(); draw(); if (fix) { e.stopImmediatePropagation(); ta.dispatchEvent(new Event('input')); } });
  new ResizeObserver(() => requestAnimationFrame(() => { if (ta.clientWidth !== wide) ta.fitText(); else fit(); })).observe(ta); // 너비가 바뀌면 줄 수도 바뀐다. 알림을 받은 자리에서 바로 크기를 바꾸면 브라우저가 오류를 낸다
  // 커서는 뱃지 속에 서지 않는다. 화살표로 지나가면 건너편으로, 누르면 가까운 쪽으로 간다
  const snap = () => {
    if (document.activeElement !== ta || composing) return; const p = ta.selectionStart; if (p !== ta.selectionEnd) return;
    // 말풍선의 앞은 그 윗줄 끝이다. 말풍선 줄에 서면 커서가 가려진다
    const m = marks().find(m => (m.q && m.a ? m.a <= p : m.a < p) && p < m.b), up = m?.q && m.a ? m.a - 1 : m?.a, to = !m ? p : m.q ? m.a && last >= m.b ? up : m.b : last === m.a ? m.b : last === m.b ? m.a : p - m.a < m.b - p ? m.a : m.b;
    last = to; if (to !== p) ta.setSelectionRange(to, to);
  };
  document.addEventListener('selectionchange', snap);
  // 누르기 직전의 자리. WebKit은 코드로 옮긴 커서를 selectionchange로 늦게 알린다. 마우스로 누르면 방향이 없어 말풍선 아랫줄로 간다
  ta.addEventListener('keydown', () => { snap(); last = ta.selectionStart; }); // 화살표 바로 뒤에 글자를 쳐도 말풍선 속에 들어가지 않게 먼저 바로잡는다
  ta.addEventListener('pointerdown', () => { last = -1; });
  // 그림 자리는 한 번에 지운다. 한 글자씩 지우면 남은 조각이 AI에게 간다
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
