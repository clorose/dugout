// ---------- AI가 낸 소리와 CPU 과부하 ----------
// 어느 채팅의 AI가 이 컴퓨터에서 소리를 내거나 CPU를 많이 쓰면 탭 줄 끝에 아이콘 하나로 보인다. 화면을 밀거나 가리지 않게 자리는 늘 하나다. 누르면 어느 채팅인지 보이고 거기서 끈다. 끝난 일도 확인할 때까지 남는다 (lib/load.mjs)
//   아이콘은 탭 줄, 목록 머리, 메뉴 머리에 하나씩 있고 지금 화면에 있는 것 하나만 보인다 (app.css의 .loadbtn)
//   답 도착 알림을 켠 기기에는 벌어지는 순간 알림도 띄운다
const loadNoted = new Set(); let loadData = { now: [], past: [] };
const LOAD_ICON = { sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>', cpu: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3"/></svg>' };
const pct = n => Math.round((n ?? 0) * 100), loadWord = x => tr(`load.${x.kind}`, { n: pct(x.share) });
// 끝난 일은 채팅과 종류마다 한 줄로 묶는다. past는 최근 것부터 온다
function loadPast(past) {
  const by = new Map();
  for (const x of past) { const k = `${x.chat}|${x.kind}`, g = by.get(k); if (g) { g.count++; g.peak = Math.max(g.peak ?? 0, x.peak ?? 0); } else by.set(k, { ...x, count: 1 }); }
  return [...by.values()].map(x => ({ ...x, word: tr(`load.${x.kind}${x.count > 1 ? 'Many' : 'Was'}`, { n: pct(x.peak), count: x.count, time: hm(x.from), took: tookText(Math.max(1, Math.round((x.to - x.from) / 1000))) }) }));
}
const loadRow = (x, word, btn = '') => `<div class="lrow${x.to ? '' : ' on'}">${LOAD_ICON[x.kind]}<div><button type="button" data-loadgo="${esc(x.chat)}">${esc(x.title)}</button><small>${esc([word, x.what].filter(Boolean).join(' · '))}</small></div>${btn}</div>`;
const loadHtml = ({ now, past }) => now.map(x => loadRow(x, loadWord(x), `<button type="button" class="btn ghost sm" data-loadstop="${esc(x.id)}">${esc(tr('bg.stop'))}</button>`)).join('')
  + loadPast(past).map((x, i, l) => loadRow(x, x.word, i === l.length - 1 ? `<button type="button" class="btn ghost sm" data-loadok>${esc(tr('act.confirm'))}</button>` : '')).join('');
function drawLoad(d) {
  loadData = { now: d?.now ?? [], past: d?.past ?? [] }; const { now, past } = loadData, top = now[0] ?? past[0], name = top && (now[0] ? loadWord(now[0]) : loadPast(past)[0].word);
  for (const b of document.querySelectorAll('.loadbtn')) {
    b.hidden = !top; b.classList.toggle('on', !!now.length); if (!top) { if (MP?.btn === b) closePick(); continue; }
    if (b.dataset.k !== top.kind) { b.innerHTML = LOAD_ICON[top.kind]; b.dataset.k = top.kind; } b.title = `${name} · ${top.title}`; b.setAttribute('aria-label', b.title);
    if (MP?.btn === b) { syncHtml(MP.el, loadHtml(loadData)); placePick(); }
  }
  for (const x of now) if (!loadNoted.has(x.id)) { loadNoted.add(x.id); if (noteOn() && !(document.visibilityState === 'visible' && document.hasFocus())) showNote({ id: x.chat, title: loadWord(x), note: [x.title, x.what].filter(Boolean).join(' · ') }); }
}
function openLoad(btn) {
  if (MP?.btn === btn) return closePick(true);
  closePick(); const el = document.createElement('div'); el.className = 'mp loadpop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', btn.title);
  document.body.append(el); btn.setAttribute('aria-expanded', 'true'); MP = { btn, el, menu: true, busy: false }; syncHtml(el, loadHtml(loadData)); placePick();
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.loadgo) { closePick(); return openTalk(b.dataset.loadgo); }
    b.disabled = true; const r = await api('/api/load', { json: b.dataset.loadstop ? { stop: b.dataset.loadstop } : { ok: true } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
    b.disabled = false; if (r.error) popup(r.error); refresh();
  };
}
for (const b of document.querySelectorAll('.loadbtn')) b.onclick = () => openLoad(b);
