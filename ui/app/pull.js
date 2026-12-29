// ---------- 기본 브랜치의 새 커밋 받기 ----------
// 목록 줄의 ↓n이나 채팅 ⋯ 메뉴로 연다. 누를 때만 받고 AI를 부르지 않는다. 겹치면 받지 않고, AI에게 맡길지는 여기서 직접 누른다 (lib/pull.mjs)
let PULL = null; // { id, into, branch, n, commits, files, stuck, blocked, remote, auto, each, busy }
const pullDlg = $('#pullDlg'), pullErr = $('#pullErr'), pullAuto = $('#pullAuto');
const pullNote = m => m.stuck ? tr('pull.stuck') : m.blocked ? tr('pull.blocked', { into: m.into }) : m.remote ? tr('pull.remote', { n: m.remote, into: m.into }) : tr('pull.none');
function drawPull() {
  const m = PULL; if (!m) return; const list = m.commits.map(([h, t]) => `<li title="${esc(t)}"><span>${esc(t)}</span><code>${esc(h)}</code></li>`).join('');
  $('#pullBody').innerHTML = m.stuck ? `<p>${esc(pullNote(m))}</p><ul class="pl-files">${m.files.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : m.n ? `<ol class="m-crail">${list}</ol>` : `<p>${esc(pullNote(m))}</p>`;
  $('#pullFoot').hidden = !m.n; $('#pullGo').textContent = tr(m.busy ? 'pull.going' : m.stuck ? 'pull.toAi' : 'home.pull'); $('#pullGo').disabled = m.busy;
}
async function openPull(id) {
  const m = PULL = { id, commits: [], files: [], busy: false }, r = await mergeCall(id, 'pull'); if (PULL !== m) return;
  if (r.error) { PULL = null; return void popup(r.error); }
  Object.assign(m, r); pullErr.textContent = ''; $('#pullForm .pl-auto').hidden = !r.each; pullAuto.checked = r.auto; pullAuto.disabled = false;
  $('#pullH').textContent = [tr('pull.title', { into: r.into }), r.n ? tr('pull.count', { n: r.n }) : ''].filter(Boolean).join(' · '); $('#pullAutoSub').textContent = tr('pull.autoSub', { into: r.into });
  $('#pullRoute').innerHTML = `<span class="br">${esc(r.into)}</span><span aria-hidden="true">→</span><span class="br">${esc(r.branch)}</span>`;
  m.shown = true; drawPull(); if (!pullDlg.open) pullDlg.show(); (r.n ? $('#pullGo') : $('#pullClose')).focus();
}
$('#pullForm').onsubmit = async e => {
  e.preventDefault(); const m = PULL; if (!m?.n || m.busy) return;
  m.busy = true; pullErr.textContent = ''; drawPull();
  const r = m.stuck ? await mergeCall(m.id, 'message', { text: tr('pull.askAi', { into: m.into }) }) : await mergeCall(m.id, 'pull', {});
  m.busy = false; refresh(); if (PULL !== m) return;
  if (r.error) { pullErr.textContent = r.error; return drawPull(); }
  if (RP.id === m.id) { RP.data = null; RP.open = false; RP.sig = ''; drawRoomPull(); }
  pullDlg.close();
};
pullAuto.onchange = async () => {
  const m = PULL; if (!m) return; const on = pullAuto.checked; pullAuto.disabled = true; pullErr.textContent = '';
  const r = await mergeCall(m.id, 'pull', { auto: on });
  if (!r.error && RP.id === m.id && RP.data) { RP.data.auto = on; drawRoomPull(); }
  if (PULL !== m) return; pullAuto.disabled = false;
  if (r.error) { pullAuto.checked = !on; pullErr.textContent = r.error; }
};
$('#pullClose').onclick = () => pullDlg.close();
pullDlg.addEventListener('close', () => { if (PULL?.shown) PULL = null; }); // 닫힌 신호는 늦게 온다. 그사이 연 다음 창을 지우지 않는다

// ---------- 채팅 입력칸 상단 일체형 스트립 (C안) ----------
const RP = { id: null, sig: '', data: null, open: false, busy: false, err: '' };
const RP_ICO_PULL = '<svg class="rp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14"/></svg>';
const RP_ICO_WARN = '<svg class="rp-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 3.9L1.8 18.2A2 2 0 003.5 21h17a2 2 0 001.7-2.8L13.7 3.9a2 2 0 00-3.4 0z"/></svg>';
function drawRoomPull() {
  const box = $('#roomPull'); if (!box) return;
  const d = RP.data;
  const hide = !d || !d.n || (!d.stuck && (TIMES().pull === 1 || (!RP.open && d.each && d.auto)));
  if (hide) { box.hidden = true; if (box.innerHTML) box.innerHTML = ''; box.drawn = ''; return; }
  const c = !!d.stuck;
  const head = c ? tr('pull.conflict', { into: d.into }) : tr('row.behindShort', { base: d.into, n: d.n });
  const one = c ? (d.files ?? []).join(', ') : (d.commits?.[0]?.[1] ?? '');
  const pop = RP.open ? `<div class="rp-pop">${c
    ? `<p class="rp-note">${esc(tr('pull.stuck'))}</p><ul class="rp-files">${(d.files ?? []).map(f => `<li><code>${esc(f)}</code></li>`).join('')}</ul>`
    : `<ol class="rp-commits">${(d.commits ?? []).map(([h, t]) => `<li title="${esc(t)}"><span>${esc(t)}</span><code>${esc(h)}</code></li>`).join('')}</ol>`}${d.each
    ? `<label class="rp-auto"><input type="checkbox" id="rpAuto"${d.auto ? ' checked' : ''}${RP.busy ? ' disabled' : ''}><span>${esc(tr('pull.auto'))}</span></label>` : ''}</div>` : '';
  const err = RP.err ? `<div class="rp-err" role="alert">${esc(RP.err)}</div>` : '';
  const html = `${pop}<div class="rp-dock${c ? ' conflict' : ''}">${c ? RP_ICO_WARN : RP_ICO_PULL}<b>${esc(head)}</b><span class="rp-one" title="${esc(one)}">${esc(one)}</span><button type="button" class="rp-btn ghost" data-rp-list aria-expanded="${RP.open}">${esc(tr(RP.open ? 'pull.fold' : 'pull.list'))}</button><button type="button" class="rp-btn ${c ? 'red' : 'pri'}" data-rp-go${RP.busy ? ' disabled' : ''}>${esc(tr(RP.busy ? 'pull.going' : c ? 'pull.toAi' : 'pull.take'))}</button></div>${err}`;
  box.hidden = false;
  if (box.drawn !== html) { box.drawn = html; box.innerHTML = html; }
}
async function syncRoomPull(force = false) {
  const id = current, item = id && itemOf(id);
  if (!id || !item?.canPull || !item.behind) {
    RP.id = null; RP.sig = ''; RP.data = null; RP.open = false; RP.err = '';
    return drawRoomPull();
  }
  const sig = `${id}:${item.behind.base}:${item.behind.n}:${TIMES().pull}:${item.pullStuck ? 1 : 0}:${item.mtime ?? 0}`;
  if (!force && RP.sig === sig) return drawRoomPull();
  const prevId = RP.id;
  RP.id = id; RP.sig = sig;
  if (prevId !== id) { RP.data = null; RP.open = false; RP.err = ''; drawRoomPull(); }
  const r = await mergeCall(id, 'pull');
  if (RP.id !== id || current !== id) return;
  if (r.error) { RP.data = null; return drawRoomPull(); }
  RP.data = r; RP.err = '';
  drawRoomPull();
}
$('#roomPull')?.addEventListener('click', async e => {
  if (e.target.closest('[data-rp-list]')) { RP.open = !RP.open; return drawRoomPull(); }
  if (e.target.closest('[data-rp-go]')) {
    const id = RP.id, d = RP.data; if (!id || !d?.n || RP.busy) return;
    RP.busy = true; RP.err = ''; drawRoomPull();
    const r = d.stuck ? await mergeCall(id, 'message', { text: tr('pull.askAi', { into: d.into }) }) : await mergeCall(id, 'pull', {});
    RP.busy = false;
    if (RP.id !== id) return;
    if (r.error) { RP.err = r.error; return drawRoomPull(); }
    RP.data = null; RP.open = false; RP.sig = ''; drawRoomPull();
    await refresh();
  }
});
$('#roomPull')?.addEventListener('change', async e => {
  if (e.target.id !== 'rpAuto' || !RP.id || !RP.data) return;
  const id = RP.id, on = e.target.checked; RP.busy = true; RP.err = ''; drawRoomPull();
  const r = await mergeCall(id, 'pull', { auto: on });
  RP.busy = false;
  if (RP.id !== id || !RP.data) return;
  if (r.error) RP.err = r.error; else RP.data.auto = on;
  drawRoomPull();
});
