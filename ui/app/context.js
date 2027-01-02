// ---------- 컨텍스트 ----------
// 입력칸 옆의 링을 누르면 얼마나 찼는지와 무엇이 들었는지(lib/context.mjs), Rot 지수와 그 까닭(lib/rot.mjs)이 보인다. 창은 picker.js의 것(MP)을 같이 쓴다
const RING = new Map(); // 링 → { input, lim, cli, draw: 그릴 때 받은 것 }
const kTok = n => n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
const share = (n, max) => `${(n / max * 100).toFixed(1)}%`;
// Rot 지수: 점수보다 까닭을 크게 보인다. 초기부터는 새 대화로 넘길 수 있다
const rotHtml = (r, move) => !r ? '' : `<div class="cu-rot ${r.level}"><div class="cu-h"><b>${esc(tr('rot.title'))}</b><span>${esc(tr(`rot.${r.level}`))} · ${r.score}</span></div>${r.why.length ? `<ul>${r.why.map(w => `<li>${esc(tr(`rot.why.${w.k}`, w))}</li>`).join('')}</ul>` : `<p>${esc(tr('rot.none'))}</p>`}${move && r.level !== 'ok' ? `<button type="button" class="btn ghost sm" data-fresh>${esc(tr('rot.move'))}</button><p>${esc(tr('rot.moveSub'))}</p><p class="err-text" role="alert"></p>` : ''}</div>`;
// Rot 신호등: 채팅은 위쪽 `현재` 토큰 옆, 열린 세션은 위쪽 버튼 앞. 좋음 초록, 초기·주의 노랑, 심각 빨강. 누르면 링과 같은 창이 열려 까닭이 보인다
//   ROT = 링 → { id, key, at, r, timer }. 대화가 늘었을 때만 다시 묻고, 일하는 동안에는 ROT_EVERY마다 한 번만 묻는다
const ROT = new Map(), ROT_EVERY = 15_000, rotOn = () => { try { return localStorage.getItem('dugout:rotlight') !== '0'; } catch { return true; } };
const ctxPath = el => el.id === 'roomCtx' ? `/api/rooms/${encodeURIComponent(current)}/context` : `/api/sessions/${encodeURIComponent(currentAgent)}/context`;
const ctxAsk = r => `max=${r.lim}${['claude', 'codex'].includes(r.cli) ? '' : `&used=${r.input}`}`; // 나머지 AI는 기록을 읽지 않고 찬 정도로만 센다
const rotOfRing = el => rotOn() ? ROT.get(el)?.r : null;
const lightOf = el => $(el.id === 'roomCtx' ? '#rotRoom' : '#rotAgent');
function drawRot(el) { const r = rotOfRing(el), b = lightOf(el); b.hidden = !r; if (!r) return; b.className = `rotb ${r.level}`; b.title = `${tr('rot.title')}: ${tr(`rot.${r.level}`)} · ${r.score}`; b.setAttribute('aria-label', b.title); }
function rotLight(el) {
  const r = RING.get(el), id = el.id === 'roomCtx' ? current : currentAgent; if (!r?.cli || !id || !rotOn()) return;
  const key = `${r.input}/${r.lim}`; let x = ROT.get(el); if (x?.id !== id) { clearTimeout(x?.timer); ROT.set(el, x = { id, key: null, at: 0, r: null, timer: 0 }); }
  if (x.key === key || x.timer) return;
  x.timer = setTimeout(async () => {
    if (ROT.get(el) !== x) return; const now = RING.get(el); x.key = `${now.input}/${now.lim}`; x.at = Date.now();
    const v = await api(`${ctxPath(el)}?only=rot&${ctxAsk(now)}`).then(x => x.json()).catch(() => null); x.timer = 0;
    if (ROT.get(el) !== x || !RING.has(el)) return; // 그사이 다른 대화로 넘어갔다
    if (v?.rot) x.r = v.rot; drawRing(el); // 그사이 더 늘었으면 drawRing이 다시 묻는다
  }, Math.max(0, x.at + ROT_EVERY - Date.now()));
}
function ctxHtml({ total, max, parts, later = [] }, note = '', rot = '') {
  const pct = Math.min(100, Math.round(total / max * 100)), name = x => I18N.fallback[`ctxu.${x.id}`] ? tr(`ctxu.${x.id}`) : x.name;
  const row = (x, v) => `<div class="cu-r"><span>${esc(name(x))}</span><span>${esc(v)}</span></div>`;
  return `<div class="cu-h"><b>${esc(tr('ctxu.title'))}</b><span>${kTok(total)}/${kTok(max)} (${pct}%)</span></div><div class="cu-bar"><i style="width:${pct}%"></i></div>${rot}${parts.map(x => row(x, share(x.n, max))).join('')}`
    + (later.length ? `<hr><p>${esc(tr('ctxu.later'))}</p><div class="cu-l">${later.map(x => row(x, kTok(x.n))).join('')}</div>` : '') + (note ? `<p>${esc(note)}</p>` : '');
}
// move = 새 대화로 넘길 때 보낼 것 { room } | { id, fresh }. 넘길 수 없으면 null
//   at = 창을 띄울 자리 (링이나 신호등)
async function openCtx(btn, path, move, at = btn) {
  if (MP?.btn === at) return closePick(true);
  closePick();
  const r = RING.get(btn); if (!r) return;
  const simple = { total: r.input, max: r.lim, parts: [{ id: 'free_space', n: Math.max(0, r.lim - r.input) }, { id: 'used', n: r.input }] };
  const el = document.createElement('div'); el.className = 'mp cu'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', tr('ctxu.title')); el.tabIndex = -1;
  const claude = r.cli === 'claude';
  el.innerHTML = ctxHtml(simple, claude ? tr('common.loading') : ''); document.body.append(el); at.setAttribute('aria-expanded', 'true');
  MP = { btn: at, el, menu: true, busy: false }; placePick(); el.focus({ preventScroll: true });
  if (!r.cli) return;
  const v = await api(`${path}?${ctxAsk(r)}`).then(x => x.json()).catch(() => null);
  if (MP?.el !== el) return;
  el.innerHTML = ctxHtml(v?.parts ? v : simple, claude && !v?.parts ? tr('ctxu.failed') : '', rotHtml(v?.rot, claude || r.cli === 'codex' ? move : null)); placePick();
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-fresh]'); if (!b || b.disabled) return;
    b.disabled = true; b.textContent = tr('rot.moving');
    const err = await adoptChat(move); if (!err) return closePick();
    if (!b.isConnected) return; b.disabled = false; b.textContent = tr('rot.move'); el.querySelector('.cu-rot .err-text').textContent = err; placePick();
  });
}
drawRotSeg();
const openRoomCtx = at => openCtx($('#roomCtx'), ctxPath($('#roomCtx')), { room: current }, at), openAgentCtx = at => openCtx($('#agentCtx'), ctxPath($('#agentCtx')), canAdopt(DASHDATA?.sessions?.find(x => x.id === currentAgent)) ? { id: currentAgent, fresh: true } : null, at);
$('#roomCtx').onclick = e => openRoomCtx(e.currentTarget); $('#agentCtx').onclick = e => openAgentCtx(e.currentTarget);
$('#rotRoom').onclick = e => { e.stopPropagation(); openRoomCtx(e.currentTarget); }; $('#rotAgent').onclick = e => openAgentCtx(e.currentTarget); // `현재`는 토큰 칸을 여는 버튼이라 거기까지 가지 않게 막는다
