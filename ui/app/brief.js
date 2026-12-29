// ---------- 브리핑 창 ----------
// 누르자마자 AI를 부르지 않는다. 무엇이 들어가는지 먼저 보여 주고, 빼거나 더한 뒤 [브리핑 받기]를 눌러야 부른다 (lib/briefing.mjs의 briefPlan)
let BRIEF = null; // { items, model, picks: Set, busy, done: 받은 것 }
const briefDlg = $('#briefDlg'), briefErr = $('#briefErr');
const briefCall = json => api('/api/briefing', json ? { json } : undefined).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const briefName = x => `${x.projectName ? `<b>${esc(x.projectName)}</b> ` : ''}${esc(x.title ?? '')}`;
function drawBrief() {
  const b = BRIEF; if (!b) return;
  const on = b.items.filter(x => b.picks.has(x.id)), fresh = on.filter(x => !x.saved), chars = fresh.reduce((n, x) => n + x.chars, 0);
  $('#briefSum').textContent = b.done ? (b.done.length ? tr('brief.doneSum', { n: b.done.length }) : '') : !on.length ? tr('brief.pickNone') : !fresh.length ? tr('brief.costNone', { n: on.length }) : tr('brief.cost', { n: on.length, chars: chars.toLocaleString(), model: b.model ?? '' });
  $('#briefGo').textContent = b.done ? tr('brief.again') : b.busy ? tr('hq.briefing') : tr('brief.go');
  $('#briefGo').disabled = !!b.busy || !b.done && !on.length; $('#briefGo').classList.toggle('ghost', !!b.done);
  for (const x of $('#briefBody').querySelectorAll('input')) x.disabled = !!b.busy;
  $('#briefAll').hidden = !!b.done || b.items.length < 2; $('#briefAll').disabled = !!b.busy; $('#briefAll').textContent = tr(b.items.every(x => b.picks.has(x.id)) ? 'brief.allOff' : 'brief.all');
}
function listBrief() {
  const b = BRIEF, row = x => `<label class="mf bf"><input type="checkbox" value="${esc(x.id)}"${b.picks.has(x.id) ? ' checked' : ''}><span class="t">${briefName(x)}</span><small>${esc(x.saved ? tr('brief.saved') : ago(x.at))}</small></label>`;
  const part = (k, l) => l.length ? `<div><div class="mh"><b>${esc(tr(k))}</b><small>${l.length}</small></div>${l.map(row).join('')}</div>` : '';
  $('#briefBody').innerHTML = b.done ? b.done.map(x => `<button type="button" class="bd" data-bgo="${esc(x.id)}" data-k="${esc(x.kind)}"><span class="t">${briefName(x)}</span><span class="l">${esc(x.line)}</span>${x.draft ? `<span class="d">${esc(tr('brief.draft'))} ${esc(x.draft)}</span>` : ''}</button>`).join('')
    : part('brief.need', b.items.filter(x => x.need)) + part('brief.more', b.items.filter(x => !x.need)) || `<p class="mn">${esc(tr('brief.empty'))}</p>`;
  drawBrief();
}
async function openBrief() {
  const b = BRIEF = { items: [], picks: new Set(), busy: true }; briefErr.textContent = ''; $('#briefBody').innerHTML = `<p class="mn">${esc(tr('brief.loading'))}</p>`; $('#briefSum').textContent = ''; $('#briefGo').textContent = tr('brief.go'); $('#briefGo').disabled = true; $('#briefGo').classList.remove('ghost'); if (!briefDlg.open) briefDlg.showModal();
  const r = await briefCall(); if (BRIEF !== b) return;
  b.busy = false; if (r.error) { $('#briefBody').innerHTML = ''; briefErr.textContent = r.error; return; }
  Object.assign(b, r, { picks: new Set(r.items.filter(x => x.pick).map(x => x.id)) }); listBrief();
}
$('#briefBody').onchange = e => { const b = BRIEF; if (!b || !e.target.value) return; if (e.target.checked) b.picks.add(e.target.value); else b.picks.delete(e.target.value); drawBrief(); };
$('#briefAll').onclick = () => { const b = BRIEF; if (!b || b.busy) return; b.picks = new Set(b.items.every(x => b.picks.has(x.id)) ? [] : b.items.map(x => x.id)); for (const x of $('#briefBody').querySelectorAll('input')) x.checked = b.picks.has(x.value); drawBrief(); };
$('#briefForm').onsubmit = async e => {
  e.preventDefault(); const b = BRIEF; if (!b || b.busy) return;
  if (b.done) return openBrief();
  if (!b.picks.size) return;
  b.busy = true; briefErr.textContent = ''; drawBrief();
  const r = await briefCall({ ids: [...b.picks] }); if (BRIEF !== b) return refresh();
  b.busy = false; if (r.error) briefErr.textContent = r.error; else { b.done = r.items; listBrief(); $('#briefBody').scrollTop = 0; }
  drawBrief(); refresh();
};
$('#briefBody').addEventListener('click', e => { const g = e.target.closest('[data-bgo]'); if (!g) return; briefDlg.close(); if (g.dataset.k === 'room') open(g.dataset.bgo); else openAgent(g.dataset.bgo); });
$('#briefClose').onclick = () => briefDlg.close();
briefDlg.addEventListener('close', () => { BRIEF = null; });
briefDlg.addEventListener('mousedown', e => { if (e.target === briefDlg) briefDlg.close(); });
$('#hqBrief').onclick = openBrief;
