// 시안: 실제 화면에 프로젝트 스위치만 덧붙인다. VARIANT: side(왼쪽 메뉴) · board(한 화면)
const pjOf = n => PJ.find(p => p.name === n), up = p => p.sv.filter(s => s.on), waiting = p => p.sv.some(s => s.wait);
const order = () => [...PJ].sort((a, b) => !!(b.up0) - !!(a.up0)); // 처음 켜져 있던 것이 위. 누르자마자 자리가 바뀌지 않게 다시 열 때만 정렬한다
PJ.forEach(p => { p.up0 = up(p).length > 0; });
const sw = (p, s) => { const l = s ? [s] : p.sv, n = l.filter(x => x.on).length, w = l.some(x => x.wait);
  return `<button type="button" class="sw ${w ? 'wait' : n && n < l.length ? 'mixed' : ''}" role="switch" aria-checked="${n === l.length}" aria-label="${esc(p.name)} ${s ? esc(s.name) : '서버 모두'} ${n ? '끄기' : '켜기'}" data-sw="${esc(p.name)}" ${s ? `data-n="${esc(s.name)}"` : ''}></button>`; };
const adr = s => `<button type="button" class="ad" data-open="${s.port}" title="http://localhost:${s.port} 열기">:${s.port}</button>`;
const state = s => s.wait ? '켜는 중…' : s.err ? s.err : s.on ? `${s.want && s.mine ? `${s.want}번이 사용 중이라 ${s.port}번으로 켬` : `${dur(s.since) === '방금' ? '방금 켬' : `${dur(s.since)}째 켜져 있음`}`}` : s.cmd;
const svRow = (p, s) => `<div class="sv"><div><b>${esc(s.name)}</b>${s.on ? adr(s) : ''}<small class="${s.err ? 'bad' : s.on && Date.now() - s.since > DAY ? 'old' : ''}">${esc(state(s))}</small></div>${s.on || s.err ? `<button type="button" class="lnk ${LOG === s ? 'cur' : ''}" data-log="${esc(p.name)}/${esc(s.name)}">로그</button>` : ''}${p.sv.length > 1 ? sw(p, s) : ''}</div>`;
const box = p => `<div class="svs"><header><span>서버${p.sv.length > 1 ? ` ${p.sv.length}개` : ''}</span>${sw(p)}</header>${p.sv.map(s => svRow(p, s)).join('')}</div>`;
const logText = s => s.err ? `$ ${s.cmd}\n\nsh: vite: command not found\n\n${s.err}` : `$ ${s.cmd}\n\n  ready in 412 ms\n\n  Local:   http://localhost:${s.port}/\n\nGET / 200 in 18ms\nGET /assets/app.js 200 in 3ms`;
const aiOf = n => { const r = Object.values(ROOMS).find(r => r.projectName === n), l = SESS.filter(s => s.projectName === n), x = r ?? l.find(s => s.status === 'working') ?? l[0];
  return x && { id: x.id, room: !!r, st: r ? r.status : x.status === 'working' ? 'working' : x.unseen ? 'waiting' : 'agents', title: x.title }; };
let LOG = null, OPENED = null;
const nav0 = renderNav, dash0 = renderDash, pane0 = showPane;

renderNav = () => {
  nav0();
  $('#projHead').hidden = false;
  if (VARIANT === 'side') {
    $('#projHead').textContent = `프로젝트 · ${PJ.filter(p => up(p).length).length}개 켜짐`;
    $('#projects').innerHTML = order().map(p => `<div class="pjr ${up(p).length ? 'on' : ''}"><button type="button" class="fl" data-p="${esc(p.name)}" ${PROJECT === p.name ? 'aria-current="true"' : ''}><span class="pj">${esc([...p.name][0])}</span><span class="tx">${esc(p.name)}</span></button>${p.sv.some(s => s.err) ? '<span class="bad" style="font-size:11.5px">실패</span>' : up(p).length ? adr(up(p)[0]) : ''}${sw(p)}</div>`).join('');
  } else {
    $('#filters').insertAdjacentHTML('afterbegin', `<button type="button" class="fl" data-board ${BOARD ? 'aria-current="true"' : ''}><svg class="i" style="width:14px;height:14px;margin:0 -3px" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="6" rx="3"/><rect x="3" y="14" width="18" height="6" rx="3"/></svg><span class="tx">프로젝트</span><span class="c">${PJ.filter(p => up(p).length).length}개 켜짐</span></button>`);
    if (BOARD) for (const b of $('#filters').querySelectorAll('[data-f]')) b.removeAttribute('aria-current');
  }
};
let BOARD = VARIANT === 'board';
const boardRow = p => { const a = aiOf(p.name), on = up(p), bad = p.sv.find(s => s.err);
  return `<div class="br ${on.length ? '' : 'off'}">${sw(p)}<button type="button" class="nm" data-ex="${esc(p.name)}">${esc(p.name)}</button>
    <div class="ads">${waiting(p) ? '켜는 중…' : bad ? `<span class="bad">켜지 못했습니다</span>` : on.map(s => `<span>${p.sv.length > 1 ? `<i>${esc(s.name)}</i>` : ''}${adr(s)}</span>`).join('') || ''}${on.some(s => Date.now() - s.since > DAY) ? `<span class="old">${dur(Math.min(...on.map(s => s.since)))}째</span>` : ''}</div>
    <button type="button" class="ai" ${a ? `data-ai="${a.id}" data-room="${a.room ? 1 : ''}"` : 'hidden'}>${a ? `<span class="dot ${a.st}"></span><span>${{ merge: '머지 대기', waiting: '답 기다림', working: '일하는 중', agents: '끝남' }[a.st]} · ${esc(a.title)}</span>` : ''}</button>
    <button type="button" class="lnk" data-ex="${esc(p.name)}" style="grid-column:-2">${OPENED === p.name ? '접기' : '자세히'}</button></div>${OPENED === p.name ? `<div class="ex">${box(p).replace(/<\/div>$/, '')}${LOG && p.sv.includes(LOG) ? `<pre>${esc(logText(LOG))}</pre>` : ''}</div></div>` : ''}`; };
renderDash = () => {
  document.body.classList.toggle('board', BOARD);
  if (BOARD) { renderNav(); setHead('프로젝트', PJ.length, `${PJ.filter(p => up(p).length).length}개 켜짐`); $('#dashList').innerHTML = `<div class="bd">${order().map(boardRow).join('')}</div>`; return; }
  dash0();
  const p = VARIANT === 'side' && PROJECT && !searchQ && pjOf(PROJECT); if (!p) return;
  if (!aiOf(p.name)) $('#dashList').innerHTML = '<div class="dempty" style="margin-top:28px"><b>이 프로젝트의 대화가 없습니다</b>새 채널로 일을 시킬 수 있습니다.</div>';
  $('#dashList').insertAdjacentHTML('afterbegin', box(p));
};
$('#main').insertAdjacentHTML('beforeend', `<section id="logView" hidden><header><button class="icon-btn" id="logBack" aria-label="목록으로">${$('#back').innerHTML}</button><b></b></header><pre></pre></section>`);
$('#logBack').onclick = () => screen('list');
const drawLog = () => { if (LOG) { const p = PJ.find(p => p.sv.includes(LOG)); $('#logView b').textContent = `${p.name} · ${LOG.name} 로그`; $('#logView pre').textContent = logText(LOG); } };
showPane = id => { pane0(id); if (id !== 'logView' && VARIANT === 'side') LOG = null; $('#logView').hidden = id !== 'logView'; };
const redraw = () => { renderDash(); drawLog(); };
document.addEventListener('click', e => {
  const t = s => e.target.closest(s), stop = () => e.stopPropagation(); let b;
  if (b = t('[data-sw]')) { stop(); const p = pjOf(b.dataset.sw), l = b.dataset.n ? p.sv.filter(s => s.name === b.dataset.n) : p.sv;
    if (l.some(s => s.wait)) return;
    if (l.every(s => s.on) || (!b.dataset.n && l.some(s => s.on))) l.forEach(s => { s.on = false; });
    else { l.forEach(s => { s.err = null; s.wait = !s.on; }); setTimeout(() => { l.forEach(s => { if (!s.wait) return; s.wait = false; if (s.fail) s.err = s.fail; else Object.assign(s, { on: true, mine: true, since: Date.now() }); }); redraw(); }, 1200); }
    return redraw(); }
  if (b = t('[data-open]')) { stop(); const o = b.textContent; b.textContent = '새 탭에서 열림'; setTimeout(() => { if (b.isConnected) b.textContent = o; }, 1200); return; }
  if (b = t('[data-log]')) { stop(); const [n, s] = b.dataset.log.split('/'), x = pjOf(n).sv.find(v => v.name === s); if (BOARD) LOG = LOG === x ? null : x; else { if (es) es.close(); current = currentAgent = null; showPane('logView'); LOG = x; screen('detail'); } return redraw(); }
  if (b = t('[data-ex]')) { stop(); OPENED = OPENED === b.dataset.ex ? null : b.dataset.ex; LOG = null; return redraw(); }
  if (b = t('[data-ai]')) { stop(); BOARD = false; const id = b.dataset.ai; if (b.dataset.room) { FILTER = ROOMS[id].status; open(id); } else { FILTER = 'agents'; openAgent(id); } return redraw(); }
  if (t('[data-board]')) { stop(); BOARD = true; PJ.forEach(p => { p.up0 = up(p).length > 0; }); screen('list'); return redraw(); }
  if (t('#filters [data-f]')) BOARD = false;
}, true);
// ── 시안 3: 프로젝트 아래에 그 프로젝트의 대화가 모두 들어간다 ──
if (VARIANT === 'tree') {
  let PV = null;
  const W = { waiting: '답 기다림', merge: '머지 대기', working: '일하는 중' };
  const kids = n => [...Object.values(ROOMS).map(r => ({ id: r.id, room: 1, st: r.status, title: r.title, p: r.projectName, at: r.mtime })), ...SESS.map(s => ({ id: s.id, st: s.status === 'working' ? 'working' : s.unseen ? 'waiting' : 'recent', title: s.title, p: s.projectName, at: s.since }))]
    .filter(k => k.p === n).sort((a, b) => (a.st === 'recent') - (b.st === 'recent'));
  const kid = k => `<button type="button" class="kid ${k.st} ${!PV && (current === k.id || currentAgent === k.id) ? 'cur' : ''}" data-kid="${k.id}" data-room="${k.room ?? ''}"><span class="dot ${k.st}"></span><span class="tt">${esc(k.title)}</span><span class="w">${W[k.st] ?? ago(k.at)}</span></button>`;
  const b1 = $('#briefBtn'), g = document.createElement('div'); g.className = 'topb'; b1.before(g); g.append(b1, $('#newBtn'));
  $('#main').insertAdjacentHTML('beforeend', `<section id="pjView" hidden><header><button class="icon-btn" id="pjBack" aria-label="목록으로">${$('#back').innerHTML}</button><b></b></header><div class="in"></div></section>`);
  $('#pjBack').onclick = () => screen('list');
  const pane1 = showPane; showPane = id => { pane1(id); if (id !== 'pjView' && id !== 'logView') PV = null; $('#pjView').hidden = id !== 'pjView'; };
  renderNav = () => { $('#projects').innerHTML = order().map(p => { const l = kids(p.name);
    return `<div class="pt ${l.length || up(p).length ? '' : 'quiet'}"><div class="ph ${PV === p.name ? 'cur' : ''}"><button type="button" class="nm" data-pv="${esc(p.name)}">${esc(p.name)}</button>${p.sv.some(s => s.err) ? '<span class="bad" style="font-size:12px">켜지 못함</span>' : up(p).length ? adr(up(p)[0]) : ''}${sw(p)}</div>${l.map(kid).join('')}</div>`; }).join(''); };
  renderDash = () => { renderNav(); const p = PV && pjOf(PV); if (!p) return; $('#pjView header b').textContent = p.name;
    $('#pjView .in').innerHTML = box(p) + `<h3>대화</h3>${kids(p.name).map(kid).join('') || '<div style="color:var(--muted);font-size:13.5px">아직 없습니다. 새 채널로 일을 시킬 수 있습니다.</div>'}`; };
  const go = n => { if (es) es.close(); current = currentAgent = null; showPane('pjView'); PV = n; screen('detail'); renderDash(); };
  document.addEventListener('click', e => { const p = e.target.closest('[data-pv]'), k = e.target.closest('[data-kid]');
    if (p) go(p.dataset.pv); else if (k) { PV = null; k.dataset.room ? open(k.dataset.kid) : openAgent(k.dataset.kid); renderDash(); } });
  if (!/nav/.test(location.hash)) setTimeout(() => { if (/open/.test(location.hash)) go('shop-web'); else if (innerWidth > 720) { open('r1'); renderDash(); } }, 150);
}
// 주소 끝: #light|dark, -open(펼침·프로젝트 열기), -nav(폰 메뉴)
(() => { const h = location.hash; if (/dark|light/.test(h)) document.documentElement.dataset.theme = h.match(/dark|light/)[0];
  setTimeout(() => { if (VARIANT === 'tree') return renderDash(); if (/open/.test(h)) { if (BOARD) { OPENED = 'shop-web'; LOG = PJ[0].sv[0]; } else { pickFilter(null, 'shop-web'); } } else if (!BOARD) FILTER = 'waiting'; renderDash(); if (/nav/.test(h)) screen('nav'); }, 80); })();
