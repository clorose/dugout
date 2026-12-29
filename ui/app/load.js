// ---------- AI가 낸 소리와 CPU 과부하 ----------
// 어느 채팅의 AI가 이 컴퓨터에서 소리를 내거나 CPU를 많이 쓰면 어느 화면에서든 맨 위에 보이고 거기서 끈다. 끝난 일도 확인할 때까지 남는다 (lib/load.mjs)
//   답 도착 알림을 켠 기기에는 벌어지는 순간 알림도 띄운다
const LOAD_MAX = 3, loadNoted = new Set();
const LOAD_ICON = { sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>', cpu: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3"/></svg>' };
const pct = n => Math.round((n ?? 0) * 100), loadWord = x => x.to ? tr(`load.${x.kind}Was`, { n: pct(x.peak), time: hm(x.from), took: tookText(Math.max(1, Math.round((x.to - x.from) / 1000))) }) : tr(`load.${x.kind}`, { n: pct(x.share) });
const loadRow = (x, last) => `<div class="lrow${x.to ? '' : ' on'}">${LOAD_ICON[x.kind]}<p><b>${esc(loadWord(x))}</b><button type="button" data-loadgo="${esc(x.chat)}">${esc(x.title)}</button><small>${esc(x.what ?? '')}</small></p>${last ?? ''}${x.to ? '' : `<button type="button" class="btn ghost sm" data-loadstop="${esc(x.id)}">${esc(tr('bg.stop'))}</button>`}</div>`;
function drawLoad(d) {
  const bar = $('#loadBar'), now = d?.now ?? [], past = d?.past ?? [], all = [...now, ...past], show = all.slice(0, Math.max(LOAD_MAX, now.length)), more = all.length - show.length;
  const ok = `<button type="button" class="btn ghost sm" data-loadok>${esc(tr('act.confirm'))}</button>`;
  syncHtml(bar, show.map((x, i) => loadRow(x, x.to && i === show.length - 1 ? `${more ? `<small>${esc(tr('load.more', { n: more }))}</small>` : ''}${ok}` : '')).join(''));
  bar.hidden = !all.length; document.body.style.setProperty('--loadh', `${bar.offsetHeight}px`);
  for (const x of now) if (!loadNoted.has(x.id)) { loadNoted.add(x.id); if (noteOn() && !(document.visibilityState === 'visible' && document.hasFocus())) showNote({ id: x.chat, title: loadWord(x), note: [x.title, x.what].filter(Boolean).join(' · ') }); }
}
new ResizeObserver(() => document.body.style.setProperty('--loadh', `${$('#loadBar').offsetHeight}px`)).observe($('#loadBar'));
$('#loadBar').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.loadgo) return openTalk(b.dataset.loadgo);
  b.disabled = true; const r = await api('/api/load', { json: b.dataset.loadstop ? { stop: b.dataset.loadstop } : { ok: true } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  b.disabled = false; if (r.error) popup(r.error); refresh();
});
