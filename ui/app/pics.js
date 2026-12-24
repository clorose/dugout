// ---------- 붙인 그림 ----------
// 입력칸에는 "[이미지 #1]"로 짧게 보이고 그 위에 작은 그림이 뜬다. 코드가 읽는 ta.value는 늘 경로가 든 원래 글이다 (보내기·쓰던 글 저장·지시 나누기가 그대로 쓴다)
//   그래서 화면에 보이는 글의 자리(selectionStart)는 ta.value가 아니라 ta.shown에 맞춘다
const PIC_TAG = /\[(?:이미지|Image|画像|图片): [^\]\s]*\/uploads\/(\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp))\]/g, PIC_NO = /\[(?:이미지|Image|画像|图片) #(\d+)\]/g;
const TA_VALUE = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
// keep = 그림 줄이 생기거나 없어질 때 보던 대화 자리를 지키는 { low, down }
function picBox(ta, keep) {
  let pics = new Map(), html = ''; // 번호 → { tag: 경로가 든 원래 글, name: 파일 이름 }
  const bar = document.createElement('div'); bar.className = 'thumbs'; bar.hidden = true; ta.before(bar);
  const shown = () => TA_VALUE.get.call(ta);
  // 이미 붙은 그림은 번호가 그대로고, 새 그림은 다음 번호를 받는다
  const shorten = text => {
    const next = new Map(), no = new Map(); let max = Math.max(0, ...[...text.matchAll(PIC_NO)].map(m => Number(m[1])));
    for (const [tag, name] of text.matchAll(PIC_TAG)) for (const [n, p] of pics) if (p.name === name) { no.set(name, n); next.set(n, { tag, name }); max = Math.max(max, n); }
    const out = text.replace(PIC_TAG, (tag, name) => { if (!no.has(name)) { no.set(name, ++max); next.set(max, { tag, name }); } return `[${tr('chat.imageTag')} #${no.get(name)}]`; });
    pics = next; return out;
  };
  const draw = () => {
    const l = [...new Set([...shown().matchAll(PIC_NO)].map(m => Number(m[1])))].filter(n => pics.has(n)).sort((a, b) => a - b);
    const now = l.map(n => { const u = esc(apiUrl(`/api/upload/${pics.get(n).name}`)); return `<span class="th"><button type="button" data-pic="${u}" aria-label="${esc(tr('chat.picOpen', { n }))}"><img src="${u}" alt=""><b>#${n}</b></button><button type="button" class="thx" data-nopic="${n}" aria-label="${esc(tr('chat.picRemove', { n }))}" title="${esc(tr('chat.picRemove', { n }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>`; }).join('');
    if (now === html) return;
    const end = keep?.low(); bar.innerHTML = html = now; bar.hidden = !l.length; if (end) keep.down();
  };
  Object.defineProperty(ta, 'shown', { get: shown });
  Object.defineProperty(ta, 'value', { get: () => shown().replace(PIC_NO, (m, n) => pics.get(Number(n))?.tag ?? m), set: v => { TA_VALUE.set.call(ta, shorten(String(v ?? ''))); draw(); } });
  ta.addEventListener('input', draw);
  // "[이미지 #1]"은 한 번에 지운다. 한 글자씩 지우면 남은 조각이 AI에게 간다
  ta.addEventListener('keydown', e => {
    const a = ta.selectionStart; if (e.key !== 'Backspace' || e.isComposing || a !== ta.selectionEnd) return;
    const m = [...shown().slice(0, a).matchAll(PIC_NO)].at(-1); if (m && m.index + m[0].length === a && pics.has(Number(m[1]))) ta.setSelectionRange(m.index, a);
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
