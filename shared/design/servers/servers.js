// 시안: 실제 화면의 함수에 서버 부분만 덧붙인다
const OPEN = '<svg class="i" viewBox="0 0 24 24"><path d="M9 6h9v9M18 6L7 17"/></svg>';
let curSrv = null;
const srv = id => SRV.find(s => s.id === id);
const cls = s => s.wait ? 'wait' : !s.on ? 'off' : s.forgot ? 'forgot' : 'on';
const isRoomId = id => id in ROOMS;
const fromTitle = s => ROOMS[s.by]?.title ?? SESS.find(x => x.id === s.by)?.title;
const why = s => s.wait ? '켜는 중…'
  : s.moved ? `${s.want}번은 다른 서버가 쓰고 있어서 ${s.port}번으로 켰습니다`
  : s.forgot ? `<em>${dur(s.since)}째</em> · ${s.by ? '켠 대화는 끝남' : '켠 대화는 닫힘'}`
  : s.on ? `${s.mine ? '내가 켬' : `${esc(s.who)}가 켬`} · ${dur(s.since) === '방금' ? '방금' : dur(s.since) + '째'}`
  : s.room ? `머지 전 · ${esc(fromTitle(s))}` : `${esc(s.who)}가 만듦 · ${esc(s.byText ?? fromTitle(s) ?? '')}`;
const btns = (s, full) => s.wait ? '<button type="button" class="btn ghost sm" disabled>켜는 중…</button>'
  : s.on ? `<button type="button" class="btn ${full ? '' : 'ghost'} sm" data-sact="open" data-s="${s.id}">${OPEN}열기</button><button type="button" class="btn ghost sm" data-sact="stop" data-s="${s.id}">끄기</button>`
  : `<button type="button" class="btn ${full ? '' : 'ghost'} sm" data-sact="start" data-s="${s.id}">켜기</button>`;
const srvRow = s => `<div class="dr srv ${cls(s)} ${s.id === curSrv ? 'sel' : ''}" data-srv="${s.id}" role="link" tabindex="0"><span class="dot"></span>
  <div style="min-width:0"><div class="tt">${esc(s.project)}<span>${esc(s.name)}</span>${s.on ? `<i class="ad" style="font-style:normal">:${s.port}</i>` : ''}</div><div class="l2">${why(s)}</div></div><div class="acts">${btns(s)}</div></div>`;
const sec = (dot, title, l, extra = '') => l.length ? `<section class="dsec"><h3>${title} · ${l.length}${extra}</h3>${l.map(srvRow).join('')}</section>` : '';

FILTERS.splice(4, 0, ['servers', '서버']);
const nav0 = renderNav, dash0 = renderDash, pane0 = showPane;
renderNav = () => { nav0(); if (SRV.some(s => s.on && s.forgot)) $('#filters [data-f="servers"] .c')?.classList.add('old'); };
renderDash = () => {
  if (FILTER === 'servers' && !PROJECT && !searchQ) {
    renderNav();
    if ($('#dashList .armed')) return;
    const on = SRV.filter(s => s.on || s.wait), old = on.filter(s => s.forgot), off = SRV.filter(s => !s.on && !s.wait);
    setHead('서버', on.length, '켜져 있음');
    $('#dashList').innerHTML = sec('', '켜 놓고 잊은 서버', old, old.length > 1 ? '<span class="r"><button type="button" data-sact="stopold">모두 끄기</button></span>' : '')
      + sec('', '켜져 있음', on.filter(s => !s.forgot)) + sec('', '꺼져 있음', off);
    return;
  }
  dash0();
  if (PROJECT && !searchQ) { const l = SRV.filter(s => s.project === PROJECT); if (l.length) $('#dashList').insertAdjacentHTML('afterbegin', sec('', '서버', l)); }
};

// 대화 위쪽: 그 대화와 같은 폴더의 서버 (작업 방은 그 작업 브랜치의 서버)
for (const id of ['chat', 'agentView']) $(`#${id} > header`).insertAdjacentHTML('afterend', '<div class="strip" hidden></div>');
$('#main').insertAdjacentHTML('beforeend', `<section id="serverView" hidden><header><button class="icon-btn" id="srvBack" aria-label="목록으로">${$('#back').innerHTML}</button><div class="ah"><b></b><small></small></div><div class="acts"></div></header><div class="srvbody"></div></section>`);
$('#srvBack').onclick = () => screen('list');
function strips() {
  const pj = ROOMS[current]?.projectName ?? SESS.find(s => s.id === currentAgent)?.projectName;
  const l = current ? (SRV.some(s => s.room === current) ? SRV.filter(s => s.room === current) : SRV.filter(s => s.project === pj && !s.room)) : SRV.filter(s => s.project === pj && !s.room);
  for (const box of document.querySelectorAll('.strip')) {
    box.hidden = !l.length;
    box.innerHTML = l.map(s => `<div class="s ${cls(s)}"><span class="dot"></span><b>${s.room ? '이 작업 화면' : `서버 ${esc(s.name)}`}</b>${s.on ? `<span class="ad">localhost:${s.port}</span>` : ''}<span class="why">${s.room && !s.on && !s.wait ? '머지하기 전에 켜서 확인합니다. 원래 서버는 그대로 둡니다' : why(s)}</span><span class="acts">${btns(s, s.room || !s.on)}</span></div>`).join('');
  }
}
showPane = id => { pane0(id); if (id !== 'serverView') curSrv = null; $('#serverView').hidden = id !== 'serverView'; setTimeout(strips); }; // open()이 current를 정한 뒤에 그린다
function openSrv(id) {
  const s = srv(id); if (es) { es.close(); es = null; }
  current = null; currentAgent = null; showPane('serverView'); curSrv = id; screen('detail'); drawSrv(); renderDash();
}
function drawSrv() {
  const s = srv(curSrv); if (!s) return;
  const v = $('#serverView'), t = fromTitle(s);
  v.querySelector('.ah b').textContent = `${s.project} · ${s.name}`;
  v.querySelector('.ah small').innerHTML = why(s).replace(/<\/?em>/g, '');
  v.querySelector('.acts').innerHTML = btns(s, true);
  v.querySelector('.srvbody').innerHTML = `<dl>${s.on ? `<dt>주소</dt><dd><code>http://localhost:${s.port}</code></dd>` : ''}
    <dt>${s.on ? '켠 곳' : '만든 곳'}</dt><dd>${t ? `<button type="button" data-goto="${s.by}">${esc(s.who)} · ${esc(t)}</button>` : `${esc(s.who)} · ${esc(s.byText)}`}</dd>
    <dt>폴더</dt><dd><code>${esc(s.dir)}</code></dd><dt>명령</dt><dd><code>${esc(s.cmd)}</code></dd></dl>`
    + (!s.on ? '' : s.mine ? `<div class="lbl">로그</div><pre>$ ${esc(s.cmd)}\n\n  ready in 412 ms\n\n  Local:   http://localhost:${s.port}/</pre>` : `<div class="lbl">로그</div><div class="nolog">${esc(s.who)}가 직접 켠 서버라 로그를 볼 수 없습니다. 껐다가 여기서 다시 켜면 보입니다.</div>`);
}
const redraw = () => { refresh(); strips(); drawSrv(); };
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) { const id = g.dataset.goto; return isRoomId(id) ? open(id) : openAgent(id); }
  const b = e.target.closest('[data-sact]');
  if (b) {
    e.stopPropagation(); const s = srv(b.dataset.s), a = b.dataset.sact;
    if (a === 'open') { b.lastChild.textContent = '새 탭에서 열림'; setTimeout(redraw, 1200); return; }
    if (a === 'stopold') {
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = `${SRV.filter(x => x.on && x.forgot).length}개 끄기`; setTimeout(() => { if (b.isConnected) { b.classList.remove('armed'); redraw(); } }, 4000); return; }
      b.classList.remove('armed'); for (const x of SRV) if (x.forgot) Object.assign(x, { on: false, forgot: false });
    }
    if (a === 'stop') Object.assign(s, { on: false, forgot: false, moved: false, mine: false });
    if (a === 'start') { s.wait = true; setTimeout(() => { Object.assign(s, { wait: false, on: true, mine: true, since: Date.now(), moved: !!s.want && SRV.some(x => x.on && x.port === s.want) }); redraw(); }, 1300); }
    return redraw();
  }
  const r = e.target.closest('.dr[data-srv]'); if (r) { e.stopPropagation(); openSrv(r.dataset.srv); }
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.dr[data-srv]')) openSrv(e.target.dataset.srv); });

// 주소 끝으로 화면 고르기: #servers · #room · #session · #server, 뒤에 -dark -light -on
(() => { const h = location.hash.slice(1) || 'servers'; if (/dark|light/.test(h)) document.documentElement.dataset.theme = h.match(/dark|light/)[0];
  if (/-on/.test(h)) { Object.assign(srv('v4'), { on: true, mine: true, moved: true, since: Date.now() }); }
  setTimeout(() => { if (/^room/.test(h)) { FILTER = 'merge'; open('r1'); renderDash(); } else if (/^session/.test(h)) { FILTER = 'waiting'; openAgent('s1'); renderDash(); }
    else { FILTER = 'servers'; renderDash(); if (/^server-/.test(h)) openSrv('v1'); } if (/nav/.test(h)) screen('nav'); }, 60); })();
