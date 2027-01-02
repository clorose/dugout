// ---------- 휴지통에서 눌러 보기 ----------
// 삭제한 채팅은 대화를, 버린 파일은 파일 목록을 오른쪽에 보여 준다. 보기만 하고, 복구와 영구 제거는 목록의 버튼으로 한다
//   currentArch = 'trash:<번호>'. 대화는 지난 대화와 같은 길(openArch의 HIST)로 앞쪽을 이어 읽고, 파일 내용은 fileview.js의 openFile이 연다
let BIN = null; // 버린 파일을 볼 때 { id, q, page, n }
const trashFiles = () => BIN && currentArch === `trash:${BIN.id}` ? BIN.id : null;
const binWord = s => tr({ A: 'code.new', M: 'code.edit', D: 'trash.stDeleted', R: 'trash.stRenamed' }[s] ?? 'code.edit');
async function openTrash(id) {
  const x = TRASH.items.find(t => t.id === id), key = `trash:${id}`, body = $('#agentBody'); if (!x) return;
  if (es) { es.close(); es = null; }
  current = null; currentAgent = null; currentSrv = null; showPane('agentView'); currentArch = key; markSel(); screen('detail'); agentLoad++; HIST = null; BIN = null;
  $('#agentView > footer').hidden = true; body.classList.add('arch'); $('#agentErr').textContent = ''; $('#agentActs').innerHTML = ''; $('#agentEnd').hidden = true;
  drawHead('agentTitle', { id: key, project: x.projectName, title: x.files ? tr('trash.filesN', { n: x.files }) : x.title, fixed: true });
  $('#agentSub').textContent = `${tr(x.files ? 'trash.files' : 'trash.chat')} · ${tr('trash.daysLeft', { n: x.daysLeft })}`;
  body.innerHTML = '<div id="turns"><div class="dskel"></div><div class="dskel"></div></div>'; body.scrollTop = 0;
  if (x.files) {
    BIN = { id, q: '', page: 1, n: 0 };
    body.innerHTML = `<div class="tbin"><div class="srv-sbar"><input id="binQ" type="search" placeholder="${esc(tr('trash.find'))}" aria-label="${esc(tr('trash.find'))}" autocomplete="off" spellcheck="false"></div><div id="binList"><div class="dskel"></div></div></div>`;
    return loadBin();
  }
  const r = await api(`/api/archive/turns?id=${encodeURIComponent(key)}`).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (currentArch !== key) return;
  if (r.error) { body.innerHTML = `<div class="err-text">${esc(r.error)}</div>`; return; }
  HIST = { id: key, arch: true, who: r.label, cli: r.cli, key: r.key, items: r.items, start: r.start, end: r.end }; drawTurns(HIST.who);
  body.scrollTop = body.scrollHeight; agentAtEnd = true; syncEnd(body, $('#agentEnd')); olderTurns();
}
async function loadBin() {
  const b = BIN, n = ++b.n, r = await api(`/api/trash/${encodeURIComponent(b.id)}?page=${b.page}&q=${encodeURIComponent(b.q)}`).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (BIN !== b || n !== b.n || !trashFiles()) return; // 그사이 다른 것을 열었거나 더 쳤다
  const el = $('#binList'); if (r.error) { el.innerHTML = `<p class="err-text" role="alert">${esc(r.error)}</p>`; return; }
  b.page = r.page;
  el.innerHTML = r.n ? `<ul>${r.files.map(f => { const i = f.file.lastIndexOf('/') + 1; return `<li><button type="button" data-binfile="${esc(f.file)}" title="${esc(f.was ? `${f.was} → ${f.file}` : f.file)}"><b>${esc(f.file.slice(i))}</b><span><bdi dir="ltr">${esc(f.file.slice(0, i).replace(/\/$/, ''))}</bdi></span><em>${esc(binWord(f.status))}</em></button></li>`; }).join('')}</ul>${r.pages > 1 ? `<nav class="binpg"><button type="button" class="btn ghost sm" data-binpage="${r.page - 1}" ${r.page < 2 ? 'disabled' : ''}>${esc(tr('trash.prev'))}</button><span>${r.page} / ${r.pages}</span><button type="button" class="btn ghost sm" data-binpage="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>${esc(tr('trash.next'))}</button></nav>` : ''}` : `<p class="tnote">${esc(tr('trash.noFile'))}</p>`;
}
// 보던 것을 복구하거나 지웠으면 닫는다
function trashGone() { if (currentArch?.startsWith('trash:') && !TRASH.items.some(x => `trash:${x.id}` === currentArch)) { showDash(); screen('list'); } }
$('#agentBody').addEventListener('input', e => { if (e.target.id === 'binQ' && BIN) { BIN.q = e.target.value; BIN.page = 1; loadBin(); } });
$('#agentBody').addEventListener('click', e => {
  const f = e.target.closest('[data-binfile]'), p = e.target.closest('[data-binpage]');
  if (f) openFile(f.dataset.binfile); else if (p && BIN) { BIN.page = Number(p.dataset.binpage); $('#agentBody').scrollTop = 0; loadBin(); }
});
