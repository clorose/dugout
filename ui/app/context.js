// ---------- 컨텍스트 ----------
// 입력칸 옆의 링을 누르면 얼마나 찼는지와 무엇이 들었는지(lib/context.mjs), Rot 지수와 그 까닭(lib/rot.mjs)이 보인다. 창은 picker.js의 것(MP)을 같이 쓴다
const RING = new Map(); // 링 → { input, lim, cli }
const kTok = n => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
const share = (n, max) => `${(n / max * 100).toFixed(1)}%`;
// Rot 지수: 점수보다 까닭을 크게 보인다. 초기부터는 새 대화로 넘길 수 있다
const rotHtml = (r, move) => !r ? '' : `<div class="cu-rot ${r.level}"><div class="cu-h"><b>${esc(tr('rot.title'))}</b><span>${esc(tr(`rot.${r.level}`))} · ${r.score}</span></div>${r.why.length ? `<ul>${r.why.map(w => `<li>${esc(tr(`rot.why.${w.k}`, w))}</li>`).join('')}</ul>` : `<p>${esc(tr('rot.none'))}</p>`}${move && r.level !== 'ok' ? `<button type="button" class="btn ghost sm" data-fresh>${esc(tr('rot.move'))}</button><p>${esc(tr('rot.moveSub'))}</p><p class="err-text" role="alert"></p>` : ''}</div>`;
function ctxHtml({ total, max, parts, later = [] }, note = '', rot = '') {
  const pct = Math.min(100, Math.round(total / max * 100)), name = x => I18N.fallback[`ctxu.${x.id}`] ? tr(`ctxu.${x.id}`) : x.name;
  const row = (x, v) => `<div class="cu-r"><span>${esc(name(x))}</span><span>${esc(v)}</span></div>`;
  return `<div class="cu-h"><b>${esc(tr('ctxu.title'))}</b><span>${kTok(total)}/${kTok(max)} (${pct}%)</span></div><div class="cu-bar"><i style="width:${pct}%"></i></div>${rot}${parts.map(x => row(x, share(x.n, max))).join('')}`
    + (later.length ? `<hr><p>${esc(tr('ctxu.later'))}</p><div class="cu-l">${later.map(x => row(x, kTok(x.n))).join('')}</div>` : '') + (note ? `<p>${esc(note)}</p>` : '');
}
// move = 새 대화로 넘길 때 보낼 것 { room } | { id, fresh }. 넘길 수 없으면 null
async function openCtx(btn, path, move) {
  if (MP?.btn === btn) return closePick(true);
  closePick();
  const r = RING.get(btn); if (!r) return;
  const simple = { total: r.input, max: r.lim, parts: [{ id: 'free_space', n: Math.max(0, r.lim - r.input) }, { id: 'used', n: r.input }] };
  const el = document.createElement('div'); el.className = 'mp cu'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', tr('ctxu.title')); el.tabIndex = -1;
  const claude = r.cli === 'claude';
  el.innerHTML = ctxHtml(simple, claude ? tr('common.loading') : ''); document.body.append(el); btn.setAttribute('aria-expanded', 'true');
  MP = { btn, el, menu: true, busy: false }; placePick(); el.focus({ preventScroll: true });
  if (!claude && r.cli !== 'codex') return;
  const v = await api(`${path}?max=${r.lim}`).then(x => x.json()).catch(() => null);
  if (MP?.el !== el) return;
  el.innerHTML = ctxHtml(v?.parts ? v : simple, claude && !v?.parts ? tr('ctxu.failed') : '', rotHtml(v?.rot, move)); placePick();
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-fresh]'); if (!b || b.disabled) return;
    b.disabled = true; b.textContent = tr('rot.moving');
    const err = await adoptChat(move); if (!err) return closePick();
    if (!b.isConnected) return; b.disabled = false; b.textContent = tr('rot.move'); el.querySelector('.cu-rot .err-text').textContent = err; placePick();
  });
}
$('#roomCtx').onclick = e => openCtx(e.currentTarget, `/api/rooms/${encodeURIComponent(current)}/context`, curState?.worktree && !curState.worktree.done ? null : { room: current });
$('#agentCtx').onclick = e => openCtx(e.currentTarget, `/api/sessions/${encodeURIComponent(currentAgent)}/context`, canAdopt(DASHDATA?.sessions?.find(x => x.id === currentAgent)) ? { id: currentAgent, fresh: true } : null);
