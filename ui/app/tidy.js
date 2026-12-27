// ---------- 원래 폴더의 커밋 안 한 파일 ----------
// 코치 줄의 [정리]로 연다 (coach.js의 homeRow). 보통은 코치에게 맡기고(코치가 [[keep]]·[[drop]]으로 정한다, lib/tidy.mjs), 직접 골라 커밋하거나 버릴 수도 있다 (lib/home-files.mjs)
let TIDY = null; // { p, files, branch, picks: Set, seen: Map(파일 → { diff | image | note }), openRows: Set, filter, busy }
const tidyDlg = $('#tidyDlg'), tidyTitle = $('#tidyTitle'), tidyErr = $('#tidyErr'), tidyFilter = $('#tidyFilter');
const tidyCall = (q, json) => api(`/api/projects/files${q}`, json ? { json } : undefined).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const tidyBody = x => !x ? `<div class="m-dnote">${esc(tr('merge.diffLoading'))}</div>` : x.image ? `<img class="m-dimg" src="${esc(x.image)}" alt="">` : x.note || x.error ? `<div class="m-dnote">${esc(x.note ?? x.error)}</div>` : mergeDiffHtml(x.diff);
const tidyDay = at => { if (!at) return ''; const d = new Date(at), p = n => String(n).padStart(2, '0'); return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}.`}${p(d.getMonth() + 1)}.${p(d.getDate())}`; };
function drawTidy() {
  const m = TIDY; if (!m) return; const q = m.filter.trim().toLowerCase();
  $('#tidyFiles').innerHTML = m.files.filter(f => !q || f.file.toLowerCase().includes(q)).map(f => fileRow(f, { on: m.picks.has(f.file), open: m.openRows.has(f.file), body: () => tidyBody(m.seen.get(f.file)), side: tidyDay(f.at), view: tr('tidy.view') })).join('');
}
function syncTidy() {
  const m = TIDY; if (!m) return; const n = m.picks.size, num = k => tr(k, { n: n || '' }).trim();
  $('#tidyTitleBox').hidden = !n; $('#tidyCount').textContent = n ? `${n}/${m.files.length}` : m.files.length; $('#tidyAll').textContent = tr(n === m.files.length ? 'merge.unselectAll' : 'merge.selectAll');
  $('#tidyDrop').textContent = num('tidy.drop'); $('#tidyKeep').textContent = num('tidy.commit');
  for (const k of ['#tidyDrop', '#tidyKeep']) $(k).disabled = !n || m.busy; for (const k of ['#tidyMove', '#tidyCoach']) $(k).disabled = m.busy;
}
async function openTidy(p) {
  const m = TIDY = { p, files: [], picks: new Set(), seen: new Map(), openRows: new Set(), filter: '', busy: false };
  const r = await tidyCall(`?name=${encodeURIComponent(p)}`); if (TIDY !== m) return;
  if (r.error || !r.files.length) { TIDY = null; tidyDlg.close(); IDLE.delete(p); loadIdle(); return void popup(r.error ?? tr('tidy.none')); }
  Object.assign(m, r); tidyErr.textContent = ''; tidyTitle.value = ''; tidyFilter.value = ''; tidyFilter.hidden = m.files.length <= 8;
  $('#tidyRoute').textContent = [p, r.branch].filter(Boolean).join(' · ');
  drawTidy(); syncTidy(); if (!tidyDlg.open) tidyDlg.show(); $('#tidyClose').focus();
}
async function tidyRun(act, btn, body = {}) {
  const m = TIDY; m.busy = true; tidyErr.textContent = ''; syncTidy();
  const r = await tidyCall('', { name: m.p, do: act, files: [...m.picks], ...body }); m.busy = false; IDLE.delete(m.p); refresh(); loadIdle(); if (TIDY !== m) return;
  syncTidy(); if (r.error) { tidyErr.textContent = r.error; return; }
  if (r.note) await popup(r.note); if (TIDY !== m) return;
  if (m.files.length > (r.n ?? 0)) return openTidy(m.p); tidyDlg.close();
}
$('#tidyForm').onsubmit = e => e.preventDefault();
$('#tidyKeep').onclick = () => { const m = TIDY; if (!m?.picks.size || m.busy) return; const title = tidyTitle.value.trim(); if (!title) { tidyErr.textContent = tr('merge.needTitle'); return tidyTitle.focus(); } tidyRun('keep', $('#tidyKeep'), { title }); };
$('#tidyDrop').onclick = async () => { const m = TIDY; if (!m?.picks.size || m.busy) return; const [msg, note] = tr('tidy.dropAsk', { n: m.picks.size }).split('\n'); if (await popup(msg, { title: tr('tidy.drop', { n: m.picks.size }), note: note ?? '', ok: tr('tidy.drop', { n: m.picks.size }), danger: true }) && TIDY === m) tidyRun('drop', $('#tidyDrop')); };
$('#tidyMove').onclick = () => { const m = TIDY; if (!m || m.busy) return; tidyDlg.close(); goHome(m.p, 'main'); };
// 고른 것이 있으면 그 파일만 맡긴다
$('#tidyCoach').onclick = async () => {
  const m = TIDY; if (!m || m.busy) return; const some = m.picks.size && m.picks.size < m.files.length ? `\n\n${tr('tidy.askSome')}\n${[...m.picks].map(f => `- ${f}`).join('\n')}` : '';
  m.busy = true; syncTidy(); await openCoach(m.p); const id = coachOf(m.p)?.id;
  const r = id ? await api(`/api/rooms/${encodeURIComponent(id)}/message`, { json: { text: tr('tidy.ask') + some, talks: projTalks(m.p).flat().map(x => x.id) } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') })) : { error: tr('common.netError') };
  m.busy = false; if (TIDY === m) { syncTidy(); if (r.error) tidyErr.textContent = r.error; else tidyDlg.close(); } refresh();
};
$('#tidyFiles').onchange = e => { const m = TIDY; if (!m || e.target.type !== 'checkbox') return; e.target.checked ? m.picks.add(e.target.value) : m.picks.delete(e.target.value); syncTidy(); };
$('#tidyFiles').onclick = async e => {
  const f = e.target.closest('[data-mdiff]')?.dataset.mdiff, m = TIDY; if (!f || !m) return;
  if (m.openRows.delete(f)) return drawTidy(); m.openRows.add(f); drawTidy(); if (m.seen.has(f)) return;
  const r = await tidyCall(`?name=${encodeURIComponent(m.p)}&file=${encodeURIComponent(f)}`); if (TIDY !== m) return; m.seen.set(f, r); drawTidy();
};
$('#tidyAll').onclick = () => { const m = TIDY; if (!m || m.busy) return; if (m.picks.size === m.files.length) m.picks.clear(); else m.files.forEach(f => m.picks.add(f.file)); drawTidy(); syncTidy(); };
tidyFilter.oninput = () => { if (TIDY) { TIDY.filter = tidyFilter.value; drawTidy(); } };
$('#tidyClose').onclick = () => tidyDlg.close();
tidyDlg.addEventListener('close', () => { TIDY = null; });
