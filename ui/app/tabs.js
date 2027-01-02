// ---------- 채팅 탭: 연 채팅이 오른쪽 위에 쌓인다 ----------
// 목록에서 누를 때마다 끝에 하나씩 늘고, 이미 있으면 그 탭으로 간다. 저절로 닫지 않는다. 쓰던 글은 DRAFTS가 채팅마다 따로 갖고 있다
// 코치·서버·지난 대화는 넣지 않는다. 하나만 있어도 줄을 그린다. 두 번째부터 그리면 그때 대화가 아래로 밀린다
const TAB_KEY = 'dugout:tabs', TAB_KEEP = 864e5;
// { id, s: 열린 세션, t: 제목, c: AI들, pass: j·k로 지나가며 연 것, gone: 목록에서 안 보이기 시작한 때 }. 오래된 채널은 목록에 없어서 제목과 AI를 적어 둔다
let TABS = (() => { try { const l = JSON.parse(localStorage.getItem(TAB_KEY)); return Array.isArray(l) ? l.filter(t => t?.id) : []; } catch { return []; } })();
const saveTabs = () => { try { localStorage.setItem(TAB_KEY, JSON.stringify(TABS)); } catch {} };
const tabOpen = () => current && !isCoach(current) ? current : currentAgent;
let tabMap = { d: null, m: new Map() };
const tabTalk = id => { if (tabMap.d !== DASHDATA) tabMap = { d: DASHDATA, m: new Map([...rooms(DASHDATA), ...(DASHDATA.sessions ?? [])].map(x => [x.id, x])) }; return tabMap.m.get(id); };
let tabPass = false; // j·k로 훑는 동안에는 탭 하나를 바꿔 가며 쓴다. 안 그러면 지나친 채팅이 모두 쌓인다
function addTab(id, s = false) {
  const had = TABS.find(t => t.id === id); if (had) { if (!tabPass && had.pass) { delete had.pass; saveTabs(); } return; }
  const at = tabPass ? TABS.findIndex(t => t.pass && t.id === tabOpen()) : -1, t = { id, ...(s && { s: 1 }), ...(tabPass && { pass: 1 }) };
  if (at < 0) TABS.push(t); else TABS[at] = t;
  saveTabs();
}
// 목록에 없는 채널의 제목과 AI는 대화를 받았을 때 안다
function noteTab(id, title, clis) { const t = TABS.find(t => t.id === id); if (!t || t.t === title && String(t.c) === String(clis)) return; t.t = title; t.c = clis; saveTabs(); drawTabs(); }
const toTab = t => t.s ? openAgent(t.id) : open(t.id);
// 탭을 닫는다. 보고 있던 것이면 옆 탭으로 간다. 머리의 ×와 Esc는 탭을 두고 감독·코치로 돌아가기만 한다. list = 폰에서는 옆 탭 대신 목록으로 (지우거나 숨겼을 때)
function closeTab(id, list = false) {
  const l = seenTabs(), i = l.findIndex(t => t.id === id), next = i < 0 ? null : l[i + 1] ?? l[i - 1];
  TABS = TABS.filter(t => t.id !== id); saveTabs();
  if (id !== (current ?? currentAgent)) return renderDash();
  if (next && (wide() || !list)) toTab(next); else { showDash(); screen('list'); }
}
// ⌘W·Ctrl+W: 떠 있는 창이 있으면 그것을, 없으면 보던 탭을 닫는다. 닫을 것이 없으면 false (맥 앱은 그때 앱 창을 닫는다. 메뉴에서 이것을 부른다). 보통 브라우저 탭에서는 브라우저가 먼저 받아 여기까지 오지 않는다
function closeKey() {
  const d = [...document.querySelectorAll('dialog[open]')].at(-1), id = tabOpen(); if (d) { d.close(); return true; }
  if (!TABS.some(t => t.id === id)) return false;
  closeTab(id); return true;
}
// 닫힌 세션은 목록에서 사라진다. 짝 기기가 잠깐 끊긴 것일 수 있어서 하루는 감추기만 한다
function seenTabs() {
  const now = Date.now(), n = TABS.length; let changed = false;
  for (const t of TABS) { const off = t.s && !tabTalk(t.id) && t.id !== currentAgent; if (off !== !!t.gone) { changed = true; if (off) t.gone = now; else delete t.gone; } }
  TABS = TABS.filter(t => !(now - t.gone > TAB_KEEP)); if (changed || TABS.length !== n) saveTabs();
  return TABS.filter(t => !t.gone);
}
const TAB_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>', tabGo = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
function tabHtml(t, on) {
  const x = tabTalk(t.id), c = x ? x.source ? [x.agent] : (x.members ?? []).map(m => m.cli) : t.c ?? [], name = x?.title || t.t || tr('common.untitled'), st = x ? stateOf(x)[0] : '', solo = !x || !!x.source || x.mode === 'solo';
  if (x && (t.t !== x.title || String(t.c) !== String(c))) { t.t = x.title; t.c = c; tabDirty = true; }
  return `<div class="tab ${on ? 'on' : ''} ${x ? isNew(x) ? 'unseen' : x.status === 'working' ? 'working' : '' : ''} ${x && isPacking(x) ? 'packing' : ''}" data-tab="${esc(t.id)}" role="presentation"><button type="button" class="tgo" role="tab" aria-selected="${on}" tabindex="${on ? 0 : -1}" aria-label="${esc([name, c.map(k => AGENT_LABEL[k] ?? k).join(', '), st].filter(Boolean).join(' · '))}">${c.length ? face(c, !!x && (isNew(x) || x.status === 'working'), solo ? rowSeed(t.id) : null) : ''}<span class="tn">${esc(name)}</span></button><button type="button" class="tcl" tabindex="-1" aria-label="${esc(tr('tabs.close', { title: name }))}">${TAB_X}</button></div>`;
}
let tabDirty = false, tabHtmlWas = '', tabOnWas = null, tabDrag = false;
function drawTabs() {
  if (!DASHDATA || tabDrag) return; // 끄는 동안 다시 그리면 잡고 있던 탭이 사라진다
  const l = seenTabs(), id = tabOpen(), here = l.some(t => t.id === id), show = l.length > 0, box = $('#tabRow');
  $('#main').classList.toggle('tabbed', show); $('#tabs').hidden = !show;
  if (!show) { box.replaceChildren(); tabHtmlWas = ''; tabOnWas = null; $('#tabPeek').hidden = true; return; }
  const html = l.map(t => tabHtml(t, t.id === id)).join(''); if (tabDirty) { tabDirty = false; saveTabs(); }
  if (html !== tabHtmlWas) syncHtml(box, tabHtmlWas = html);
  if (!here) { const b = box.querySelector('.tgo'); if (b) b.tabIndex = 0; }
  if (tabOnWas !== id) { tabOnWas = id; $('#tabPeek').hidden = true; showTab(); }
  tabEdges();
}
// 끝의 '새 답' 단추에 가리지 않게 옆을 남긴다
function showTab() {
  const TAB_PAD = 84, b = $('#tabRow'), el = b.querySelector('.tab.on'); if (!el) return;
  const l = el.offsetLeft, r = l + el.offsetWidth;
  if (l < b.scrollLeft + TAB_PAD) b.scrollLeft = l - TAB_PAD; else if (r > b.scrollLeft + b.clientWidth - TAB_PAD) b.scrollLeft = r - b.clientWidth + TAB_PAD;
}
// 양 끝: 더 있으면 흐리게, 화면 밖에 새 답이 있으면 몇 개인지 적고 누르면 그 채팅으로 간다
function tabEdges() {
  const b = $('#tabRow'), l = b.scrollLeft, r = l + b.clientWidth, out = { L: [], R: [] };
  $('#tabs').classList.toggle('more-l', l > 2); $('#tabs').classList.toggle('more-r', r < b.scrollWidth - 2);
  for (const el of b.querySelectorAll('.tab.unseen')) { if (el.offsetLeft + el.offsetWidth / 2 > r) out.R.push(el); else if (el.offsetLeft + el.offsetWidth / 2 < l) out.L.push(el); }
  for (const k of ['L', 'R']) {
    const e = $(`#tab${k}`), n = out[k].length, w = `<span>${esc(tr('tabs.new', { n }))}</span>`; e.hidden = !n; if (!n) continue;
    e.dataset.to = (k === 'L' ? out.L.at(-1) : out.R[0]).dataset.tab; const h = k === 'L' ? tabGo('M15 5l-7 7 7 7') + w : w + tabGo('M9 5l7 7-7 7'); if (e.was !== h) e.innerHTML = e.was = h;
  }
}
// 마우스를 올리면: 잘린 제목 전체, 프로젝트와 브랜치, 상태, 마지막 답
let peekT = 0;
function peekTab(el) {
  clearTimeout(peekT); const p = $('#tabPeek'); if (!el || tabDrag || el.classList.contains('on')) return p.hidden = true;
  const show = () => {
    const t = TABS.find(t => t.id === el.dataset.tab), x = t && tabTalk(t.id); if (!t || !el.isConnected) return;
    p.innerHTML = `<b>${esc(x?.title || t.t || tr('common.untitled'))}</b>${x ? `<small>${esc([x.projectName, brOf(x)].filter(Boolean).join(' · '))}</small>${stateOf(x)[2] === 'reply' && !isNew(x) ? '' : pill(stateOf(x))}${x.reply?.text ? `<p>${said(x)}${esc(x.reply.text.slice(0, 200))}</p>` : ''}` : ''}`;
    p.hidden = false; const w = $('#tabs').clientWidth; p.style.left = `${Math.max(8, Math.min(el.offsetLeft - $('#tabRow').scrollLeft, w - p.offsetWidth - 8))}px`;
  };
  if (p.hidden) peekT = setTimeout(show, 350); else show();
}
// 탭 옮기기: id를 next 앞으로, 없으면 prev 뒤로. 감춰 둔 탭(gone)은 제자리에 있는다. 마우스는 바로 끌고, 손가락은 꾹 누른 뒤 끈다 (그냥 밀면 탭 줄이 넘어간다). 키보드는 Alt+←/→
function moveTab(id, next, prev) {
  const t = TABS.find(t => t.id === id); if (t) {
    const l = TABS.filter(x => x !== t), n = l.findIndex(x => x.id === next), p = l.findIndex(x => x.id === prev); delete t.pass;
    l.splice(n >= 0 ? n : p >= 0 ? p + 1 : l.length, 0, t); TABS = l; saveTabs();
  }
  tabHtmlWas = ''; drawTabs();
}
if (window.Sortable) Sortable.create($('#tabRow'), {
  draggable: '.tab', filter: '.tcl', preventOnFilter: false, direction: 'horizontal', animation: 140, forceFallback: true, fallbackOnBody: true, fallbackTolerance: 6, delay: 300, delayOnTouchOnly: true, touchStartThreshold: 6, scroll: $('#tabRow'), scrollSensitivity: 48, bubbleScroll: false,
  onStart: () => { peekTab(null); tabDrag = true; },
  onEnd: e => { tabDrag = false; moveTab(e.item.dataset.tab, e.item.nextElementSibling?.dataset.tab, e.item.previousElementSibling?.dataset.tab); },
});
$('#tabRow').addEventListener('click', e => { const t = TABS.find(t => t.id === e.target.closest('.tab')?.dataset.tab); if (!t) return; if (e.target.closest('.tcl')) closeTab(t.id); else if (t.id !== tabOpen()) toTab(t); });
$('#tabRow').addEventListener('auxclick', e => { const t = e.target.closest('.tab'); if (t && e.button === 1) { e.preventDefault(); closeTab(t.dataset.tab); } }); // 가운데 단추
$('#tabRow').addEventListener('keydown', e => {
  const t = e.target.closest('.tab'); if (!t) return;
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  if (e.altKey) {
    e.preventDefault(); const right = e.key === 'ArrowRight', to = right ? t.nextElementSibling : t.previousElementSibling; if (!to) return;
    const id = t.dataset.tab; moveTab(id, right ? to.nextElementSibling?.dataset.tab : to.dataset.tab, right ? to.dataset.tab : null);
    const l = [...$('#tabRow').children], i = l.findIndex(x => x.dataset.tab === id); l[i].querySelector('.tgo').focus(); $('#navSay').textContent = tr('nav.movedTo', { name: l[i].querySelector('.tn').textContent, total: l.length, pos: i + 1 }); return;
  }
  e.preventDefault(); const l = [...$('#tabRow').children], to = l[(l.indexOf(t) + (e.key === 'ArrowRight' ? 1 : l.length - 1)) % l.length]; to.querySelector('.tgo').focus();
});
$('#tabRow').addEventListener('wheel', e => {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; e.preventDefault(); const b = $('#tabRow'), was = b.scrollLeft; b.scrollLeft += e.deltaY;
  if (b.scrollLeft === was && b.scrollWidth > b.clientWidth) { tabPull(-Math.sign(e.deltaY) * 60); clearTimeout(pullEnd); pullEnd = setTimeout(() => tabPull(0), 120); }
}, { passive: false });
// 끝에서 더 당기면 줄이 뻑뻑하게 조금 따라오고 그쪽 가장자리가 불룩해진다. 놓으면 돌아간다. px = 끝을 지나 더 당긴 만큼 (+ 왼쪽 끝, - 오른쪽 끝)
let pullEnd = 0;
function tabPull(px) {
  const t = $('#tabs'), far = Math.sign(px) * 40 * (1 - 1 / (Math.abs(px) / 70 + 1)); // 당길수록 덜 따라오고 40px을 넘지 않는다
  t.classList.toggle('pulled', !!px); if (px) t.dataset.end = px > 0 ? 'l' : 'r'; t.style.setProperty('--pull', far.toFixed(1)); t.style.setProperty('--bulge', Math.abs(far).toFixed(1));
}
// 끝에서 바깥으로 당기기 시작하면 브라우저 대신 여기서 움직인다. 맡겨 두면 움직임을 띄엄띄엄 알려 줘서 끊겨 보인다. 아이폰은 스스로 튕긴다
if (!CSS.supports('-webkit-touch-callout', 'none')) {
  const b = $('#tabRow'); let g = null; const end = () => { if (g) tabPull(0); g = null; };
  b.addEventListener('touchstart', e => { end(); if (e.touches.length === 1) { const t = e.touches[0]; g = { x: t.clientX, y: t.clientY, at: b.scrollLeft, own: null }; } }, { passive: true });
  b.addEventListener('touchmove', e => {
    if (!g || document.querySelector('.tab.sortable-ghost')) return end();
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y, max = b.scrollWidth - b.clientWidth;
    if (g.own === null) { if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return; if (Math.abs(dy) > Math.abs(dx)) { g = null; return; } g.own = e.cancelable && (dx > 0 ? g.at <= 1 : g.at >= max - 1); }
    const want = g.at - dx, to = Math.min(max, Math.max(0, want)); if (g.own) { e.preventDefault(); b.scrollLeft = to; }
    tabPull(g.own || (to !== want && Math.abs(b.scrollLeft - to) < 2) ? to - want : 0);
  }, { passive: false });
  for (const ev of ['touchend', 'touchcancel']) b.addEventListener(ev, end);
}
$('#tabRow').addEventListener('scroll', () => { peekTab(null); tabEdges(); }, { passive: true });
if (matchMedia('(hover:hover)').matches) { $('#tabRow').addEventListener('mouseover', e => peekTab(e.target.closest('.tab'))); $('#tabRow').addEventListener('mouseleave', () => peekTab(null)); }
for (const k of ['L', 'R']) $(`#tab${k}`).onclick = e => { const t = TABS.find(t => t.id === e.currentTarget.dataset.to); if (t) toTab(t); };
new ResizeObserver(() => { if (!$('#tabs').hidden) { showTab(); tabEdges(); } }).observe($('#tabs'));
