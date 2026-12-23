// ---------- 컨텍스트 ----------
// 입력칸 옆의 링을 누르면 얼마나 찼는지와 무엇이 들었는지 보인다 (lib/context.mjs). 창은 picker.js의 것(MP)을 같이 쓴다
const RING = new Map(); // 링 → { input, lim, pct }
const kTok = n => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
const share = (n, max) => `${(n / max * 100).toFixed(1)}%`;
function ctxHtml({ total, max, parts, later = [] }, note = '') {
  const pct = Math.min(100, Math.round(total / max * 100)), name = x => I18N.fallback[`ctxu.${x.id}`] ? tr(`ctxu.${x.id}`) : x.name;
  const row = (x, v) => `<div class="cu-r"><span>${esc(name(x))}</span><span>${esc(v)}</span></div>`;
  return `<div class="cu-h"><b>${esc(tr('ctxu.title'))}</b><span>${kTok(total)}/${kTok(max)} (${pct}%)</span></div><div class="cu-bar"><i style="width:${pct}%"></i></div>${parts.map(x => row(x, share(x.n, max))).join('')}`
    + (later.length ? `<hr><p>${esc(tr('ctxu.later'))}</p><div class="cu-l">${later.map(x => row(x, kTok(x.n))).join('')}</div>` : '') + (note ? `<p>${esc(note)}</p>` : '');
}
async function openCtx(btn, path) {
  if (MP?.btn === btn) return closePick(true);
  closePick();
  const r = RING.get(btn); if (!r) return;
  const simple = { total: r.input, max: r.lim, parts: [{ id: 'free_space', n: Math.max(0, r.lim - r.input) }, { id: 'used', n: r.input }] };
  const el = document.createElement('div'); el.className = 'mp cu'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', tr('ctxu.title')); el.tabIndex = -1;
  el.innerHTML = ctxHtml(simple, r.claude ? tr('common.loading') : ''); document.body.append(el); btn.setAttribute('aria-expanded', 'true');
  MP = { btn, el, menu: true, busy: false }; placePick(); el.focus({ preventScroll: true });
  if (!r.claude) return;
  const v = await api(path).then(x => x.json()).catch(() => null);
  if (MP?.el !== el) return;
  el.innerHTML = v?.parts ? ctxHtml(v) : ctxHtml(simple, tr('ctxu.failed')); placePick();
}
$('#roomCtx').onclick = e => openCtx(e.currentTarget, `/api/rooms/${encodeURIComponent(current)}/context`);
$('#agentCtx').onclick = e => openCtx(e.currentTarget, `/api/sessions/${encodeURIComponent(currentAgent)}/context`);
