// ---------- 열어 둔 채팅 안에서 찾기 (⌘F) ----------
// 서버가 전문에서 찾아 그 말들의 시각을 준다(lib/room-find.mjs). 가장 최근 것부터 보이고, Enter는 그보다 오래된 것, ⇧Enter는 최근 것으로 간다
// 찾은 글자는 CSS Highlight로 칠한다. 글을 건드리지 않으므로 다시 그려도 채팅이 깜빡이지 않는다
const CF = { on: false, q: '', hits: [], at: -1, more: false, busy: false, err: '' }; let cfTimer = null, cfStop = null, cfDraw = 0;
function drawChatFind() {
  const n = CF.hits.length; $('#chatFind').hidden = !CF.on; $('#chatFind').dataset.hits = CF.busy ? '' : n;
  $('#chatFn').textContent = CF.err || (!CF.q ? '' : CF.busy ? tr('code.finding') : n ? `${(n - CF.at).toLocaleString()} / ${n.toLocaleString()}${CF.more ? '+' : ''}` : tr('code.noHit'));
  for (const b of document.querySelectorAll('#chatFind [data-cf="-1"], #chatFind [data-cf="1"]')) b.disabled = !n;
}
// 화면에 있는 말에서 찾은 글자의 자리. 굵게·코드로 나뉜 글자도 이어서 본다
function rangesIn(el, q) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [], out = []; let text = '';
  for (let n; n = w.nextNode();) { nodes.push([text.length, n]); text += n.data; } const low = text.toLowerCase(); if (low.length !== text.length) return out;
  const spot = i => { let a = 0, b = nodes.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (nodes[m][0] <= i) a = m; else b = m - 1; } return [nodes[a][1], i - nodes[a][0]]; };
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) { const r = document.createRange(), [a, x] = spot(i), [b, y] = spot(i + q.length - 1); r.setStart(a, x); r.setEnd(b, y + 1); out.push(r); }
  return out;
}
const cfWord = () => CF.q.replace(/[*`]/g, '').toLowerCase(), cfEl = ts => $(`#log .m[data-said-at="${ts}"]`);
function paintChatFind() {
  cfDraw = 0; if (!window.Highlight || !CSS.highlights) return; CSS.highlights.delete('chat-find'); CSS.highlights.delete('chat-find-at'); const q = cfWord(); if (!CF.on || !q.trim() || !CF.hits.length) return;
  const at = cfEl(CF.hits[CF.at]), all = [], now = []; for (const t of document.querySelectorAll('#log .m[data-said-at] .text')) (at?.contains(t) ? now : all).push(...rangesIn(t, q));
  CSS.highlights.set('chat-find', new Highlight(...all)); CSS.highlights.set('chat-find-at', new Highlight(...now));
}
const repaintChatFind = () => { if (CF.on) cfDraw ||= requestAnimationFrame(paintChatFind); };
// 그 말이 화면에 없으면 앞뒤만 그린다(room.js의 showAround). 옮겨 오기 전의 말이면 거기까지 먼저 받는다
async function showHitMsg() {
  const id = current, ts = CF.hits[CF.at], mine = () => current === id && CF.on && CF.hits[CF.at] === ts; if (ts == null) return true;
  if (!cfEl(ts) && !await showAround(ts, mine)) return !mine(); if (!mine()) return true;
  const el = cfEl(ts); if (!el) return false; paintChatFind(); const log = $('#log'), r = [...el.querySelectorAll('.text')].flatMap(t => rangesIn(t, cfWord())).map(x => x.getBoundingClientRect()).find(x => x.height), v = log.getBoundingClientRect(), y = (r ?? el.getBoundingClientRect()).top - v.top;
  autoscroll = false; if (y < 40 || y > v.height - 60) log.scrollTop += y - v.height / 3; logTop = log.scrollTop; syncEnd(log, $('#logEnd')); return true;
}
// d = -1 오래된 쪽, 1 최근 쪽. 화면에 그리지 않는 말(숨긴 안내 등)은 목록에서 빼고 넘어간다
async function stepChatFind(d) {
  if (!CF.hits.length) return; const list = CF.hits; CF.at = (CF.at + d + list.length) % list.length; drawChatFind();
  while (CF.hits === list && list.length && !await showHitMsg()) { if (CF.hits !== list) return; list.splice(CF.at, 1); if (list.length) CF.at = d > 0 ? CF.at % list.length : (CF.at - 1 + list.length) % list.length; drawChatFind(); }
}
function findChat(wait = 180) {
  clearTimeout(cfTimer); cfStop?.abort(); cfStop = null; const id = current; CF.err = ''; if (!cfWord().trim()) { Object.assign(CF, { hits: [], at: -1, busy: false }); drawChatFind(); paintChatFind(); return; }
  CF.busy = true; drawChatFind();
  cfTimer = setTimeout(async () => {
    const me = cfStop = new AbortController(), r = await api(`/api/rooms/${encodeURIComponent(id)}/find?${new URLSearchParams({ q: CF.q })}`, { signal: me.signal }).then(x => x.json()).catch(() => ({ error: tr('common.netError') })); if (me.signal.aborted || current !== id || !CF.on) return;
    const from = lastView && isCut(lastView) ? partOf(lastView).history[0]?.ts ?? Infinity : 0; // 비운 채팅은 비운 뒤의 것만
    Object.assign(CF, { busy: false, err: r.error ?? '', hits: (r.hits ?? []).filter(t => t >= from), more: !!r.more }); CF.at = 0; drawChatFind(); paintChatFind(); if (CF.hits.length) stepChatFind(-1);
  }, wait);
}
function openChatFind() { const s = String(getSelection()).trim(); CF.on = true; if (s && s.length < 100 && !s.includes('\n') && $('#log').contains(getSelection().anchorNode)) CF.q = s; $('#chatFq').value = CF.q; drawChatFind(); $('#chatFq').focus(); $('#chatFq').select(); if (CF.q) findChat(0); }
function closeChatFind(focus = true) { if (!CF.on) return; clearTimeout(cfTimer); cfStop?.abort(); Object.assign(CF, { on: false, hits: [], at: -1, busy: false }); drawChatFind(); paintChatFind(); if (focus) $('#input').focus({ preventScroll: true }); }
$('#chatFq').oninput = e => { CF.q = e.target.value; findChat(); };
$('#chatFq').onkeydown = e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); stepChatFind(e.shiftKey ? 1 : -1); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChatFind(); } };
$('#chatFind').onclick = e => { const d = e.target.closest('[data-cf]')?.dataset.cf; if (d === '0') closeChatFind(); else if (d) stepChatFind(Number(d)); };
document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || $('#chat').hidden || !current || document.querySelector('dialog[open]') || $('#chat .fview')) return; const k = e.key.toLowerCase();
  if (k === 'f' && !e.shiftKey) { e.preventDefault(); openChatFind(); } else if (k === 'g' && CF.on) { e.preventDefault(); stepChatFind(e.shiftKey ? 1 : -1); }
});
