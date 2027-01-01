// ---------- 찾기: 입력이 있으면 목록 대신 검색 결과를 30개씩 ----------
let searchQ = '', searchRows = [], searchTotal = 0, searchTimer = null;
let REPOS = []; // 마지막으로 받은 레포 이름 (찾기용)
async function runSearch(more = false) {
  const q = searchQ;
  const r = await (await api(`/api/search?q=${encodeURIComponent(q)}&offset=${more ? searchRows.length : 0}`)).json();
  if (q !== searchQ) return; // 그사이 입력이 바뀜
  searchRows = more ? [...searchRows, ...r.rooms] : r.rooms; searchTotal = r.total;
  drawSearch(q);
  // 레포가 아주 많으면 처음 훑는 데 몇 초 걸린다. 채널을 먼저 보여 주고 레포는 받는 대로 붙인다
  if (more) return;
  findSaid(q);
  REPOS = await allRepos().catch(() => REPOS);
  if (q === searchQ) drawSearch(q);
}
function drawSearch(q) {
  // 이름이 맞는 레포를 먼저, 그 아래에 채널
  const words = q.toLowerCase().split(/\s+/), found = [...new Set([...projectsOf(DASHDATA ?? { waiting: [], merge: [], working: [], recent: [] }).map(([p]) => p), ...REPOS])].filter(p => words.every(w => p.toLowerCase().includes(w))).sort((a, b) => a.localeCompare(b));
  const head = found.length ? `<section class="dsec"><h3>${esc(tr('nav.projects'))} · ${found.length}</h3>${found.slice(0, 20).map(p => `<button type="button" class="fl" data-gop="${esc(p)}"><span class="pj">${esc([...p][0])}</span><span class="tx">${esc(p)}</span>${DASHDATA?.servers?.some(s => s.project === p) ? `<span class="up" role="img" aria-label="${esc(tr('srv.isOn'))}" title="${esc(tr('srv.isOn'))}">${ICON.plug(true)}</span>` : ''}</button>`).join('')}</section>${searchRows.length ? `<h3 class="fh">${esc(tr('list.channels'))}</h3>` : ''}` : '';
  setHead(tr('list.searchHead', { q }), searchTotal + found.length || (SAID.q === q && SAID.items.length ? '' : 0)); // 이름으로 찾은 수. 대화 내용은 몇 개인지 세지 않는다
  renderNav();
  const said = SAID.q === q ? saidHtml() : '';
  $('#dashList').innerHTML = (head + searchRows.map(dashRow).join('') || (SAID.q === q && SAID.items.length ? '' : `<div class="dempty"><b>${esc(tr('list.notFoundTitle'))}</b>${esc(tr('list.notFoundDesc'))}</div>`))
    + (searchRows.length < searchTotal ? `<button type="button" class="btn ghost sm dmore" data-more>${esc(tr('hq.quietMore', { n: searchTotal - searchRows.length }))}</button>` : '') + said;
}
// 대화 내용에서 찾은 것. 대화 저장을 켜야 나온다 (lib/archive.mjs의 searchArchive)
let SAID = { q: '', on: false, items: [], next: null };
const saidWord = () => inHq() ? hqWord() : searchQ; // 브리핑은 검색칸이 따로 있다
async function findSaid(q, more = false) {
  const r = await api(`/api/archive/search?q=${encodeURIComponent(q)}${more ? `&before=${SAID.next}` : ''}`).then(r => r.json()).catch(() => null);
  if (q !== saidWord() || !r?.items) return;
  SAID = { ...r, q, items: more ? [...SAID.items, ...r.items] : r.items }; if (inHq()) renderHq(); else drawSearch(q);
}
const saidRow = (x, i) => `<div class="dr idle said" data-said="${i}" role="link" tabindex="0">${face(x.ai?.length ? x.ai : ['claude'])}
    <div class="l0"><span class="tt">${esc(x.coach ? tr('coach.title') : x.title ?? tr('common.untitled'))}</span><span class="tm">${x.ts ? ago(x.ts) : ''}</span></div>
    <div class="l2">${x.cut.map(c => c.hit ? `<mark>${esc(c.t)}</mark>` : esc(c.t)).join('')}</div>${whLine({ projectName: archName(x.project) }, whItem('', archName(x.project)))}</div>`;
const saidHtml = () => SAID.items.length ? `<section class="dsec"><h3>${esc(tr('list.saidHead'))}</h3>${SAID.items.map(saidRow).join('')}${SAID.next ? `<button type="button" class="btn ghost sm dmore" data-saidmore>${esc(tr('list.saidMore'))}</button>` : ''}</section>`
  : SAID.on ? '' : `<div class="archbar"><div><span>${esc(tr('list.saidOff'))}</span><button type="button" class="btn ghost sm" data-archset>${esc(tr('arch.enable'))}</button></div></div>`;
// 찾은 말이 있는 대화를 열고 그 자리로 간다
const flash = el => { el.classList.add('found'); setTimeout(() => el.classList.remove('found'), 2500); };
async function goSaid(x) {
  if (!x) return; if (x.arch) return openArch(x.arch, x);
  const id = x.room, log = $('#log'); open(id);
  for (let i = 0; i < 100 && current === id && !(logOf === id && lastView); i++) await new Promise(r => setTimeout(r, 100));
  if (current !== id || !lastView) return;
  if (!await showAround(x.ts, () => current === id)) return;
  const el = log.querySelector(x.ask ? `[data-said-ask="${CSS.escape(x.uuid.split(/[:#]/)[1])}"]` : `[data-said-at="${x.ts}"]`); if (!el) return;
  if (el.nodeName === 'DETAILS') el.open = true; el.scrollIntoView({ block: 'center' }); autoscroll = false; logTop = log.scrollTop; flash(el);
}
$('#dashQ').oninput = e => {
  searchQ = e.target.value.trim(); clearTimeout(searchTimer);
  if (!searchQ) return renderDash();
  searchTimer = setTimeout(() => runSearch(), 200);
};
$('#dashQ').onkeydown = e => { if (e.key === 'Escape') { e.target.value = ''; searchQ = ''; renderDash(); e.target.blur(); } };

// 서버가 새 화면을 주면 새로고침한다. 보던 곳은 되살리고, 지금 쓰는 중이면 끊지 않게 알림만 띄운다 (대화에 쓰던 글은 새로고침해도 남는다)
// 보던 곳을 적어 둔다. 새로고침하면 boot.js가 그곳으로 돌아간다 (맥 앱의 ⌘R도 부른다)
function keepPlace() { try { sessionStorage.setItem('dugout:back', JSON.stringify({ f: FILTER, act: ACT, p: PROJECT, room: current, agent: currentAgent })); } catch {} }
let UI_VER = null, uiNext = false; // uiNext = 새로고침하려고 서버를 기다리는 중
function checkUi(v) {
  if (!v) return; if (!UI_VER) { UI_VER = v; return; } if (v === UI_VER) return;
  // 화면 파일이 바뀐 것은 옛 서버가 먼저 알아채고, 곧 새 서버로 바뀌느라 잠깐 꺼진다. 그 사이에 새로고침하면 빈 화면이 되므로, 조금 기다렸다가 서버가 답하면 한다
  const ready = async () => { await new Promise(r => setTimeout(r, 1000)); await until(async () => (await api('/api/adapters')).ok); };
  const typing = () => [...document.querySelectorAll('textarea, input[type=text], input[type=search], input:not([type])')].some(t => t.offsetParent && t.value.trim() && !t.closest('#codeView')) || codeLeft() || !!ctxMenu || !!PLAN;
  const reload = () => { keepPlace(); location.reload(); };
  if (uiNext) return;
  if (!typing()) { uiNext = true; ready().then(() => { uiNext = false; if (typing()) checkUi(v); else reload(); }); return; } // 기다리는 사이에 쓰기 시작했으면 알림으로 바꾼다
  if (!$('#uiNew')) { document.body.insertAdjacentHTML('beforeend', `<div id="uiNew" role="status">${esc(tr('common.uiUpdated'))}<button type="button" class="btn sm">${esc(tr('common.reload'))}</button></div>`); $('#uiNew button').onclick = async e => { e.currentTarget.disabled = true; await ready(); reload(); }; }
}
// 숨기거나 지운 줄은 서버 답이나 5초 갱신을 기다리지 않고 바로 뺀다. id → 서버가 처리를 마친 때(처리 중이면 Infinity). 그 전에 부른 목록에는 아직 들어 있어서 거른다
const GONE = new Map();
function dropGone(d, asked = 0) {
  if (!GONE.size) return d;
  const left = l => l.filter(x => !(asked <= GONE.get(x?.id)));
  for (const k in d) if (Array.isArray(d[k]) && k !== 'hidden') d[k] = left(d[k]); // 숨긴 채팅은 뺀 것이 가 있는 곳이라 거르지 않는다
  if (d.hq) d.hq = d.hq.map(r => ({ ...r, talks: left(r.talks) }));
  return d;
}
async function takeOut(id, path, body) {
  GONE.set(id, Infinity); dropGone(DASHDATA); DEBATES.rooms = DEBATES.rooms.filter(x => x.id !== id);
  closeTab(id, true);
  const r = await api(path, body ? { json: body } : { method: 'POST' }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) GONE.delete(id); else GONE.set(id, Date.now());
  if (IDLE.has(PROJECT)) IDLE.get(PROJECT).at = 0; // 그 채팅의 워크트리가 '숨겨진 워크트리'에 바로 나오게
  refresh(); if (r.error) popup(r.error);
  return !r.error;
}
async function putBack(id) {
  GONE.delete(id); DASHDATA.hidden = DASHDATA.hidden.filter(x => x.id !== id); renderDash();
  const r = await api(`/api/sessions/${encodeURIComponent(id)}/hide`, { json: { on: false } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  dashAt = performance.now(); // 풀기 전에 물은 목록에는 아직 숨겨져 있다
  if (IDLE.has(PROJECT)) IDLE.get(PROJECT).at = 0;
  await refresh(); if (r.error) popup(r.error);
}
let dashAt = 0; // 먼저 물은 답이 나중에 오면 버린다. 방금 바꾼 것이 옛 값으로 되돌아 보인다
async function refresh() {
  const asked = performance.now(), at = Date.now(), d = await (await api('/api/dashboard')).json(); if (asked < dashAt) return; dashAt = asked;
  const first = !DASHDATA; DASHDATA = dropGone(d, at); trackBusy(DASHDATA, first); if (first) drawTimes(); // 목록이 오기 전에 설정을 열었으면 그때 채운다
  checkUi(DASHDATA.ui);
  codeCame(DASHDATA.code ?? 0);
  syncAppVersion(DASHDATA.appVersion);
  renderDash();
  look(); noteNew(DASHDATA); drawLoad(DASHDATA.load);
  if (current && esBeat && Date.now() - esBeat > ES_QUIET) linkRoom(current, Date.now());
  if (PROJECT) { loadIdle(); loadCode(); await loadServers(); }
  if (currentCode) pollCode();
  if (FILTER === 'debates') await loadDebates();
  if (FILTER === 'archive') await loadArchive();
  if (FILTER === 'trash') await loadTrash();
  if (currentSrv && !$('#srvView').hidden) await loadServer();
  // 채널 화면 위쪽의 머지 · 버리기 (머지 대기일 때만)
  if (current) renderRoomActs();
  // 열어 둔 tmux 세션은 화면을 따라 그린다 (쓰던 답장은 그대로)
  if (currentAgent && !$('#agentView').hidden) {
    { const x = DASHDATA.sessions?.find(x => x.id === currentAgent); if (x) { agentHead(x, currentAgent); drawMoved(x); } } // 다른 기기에서 바꾼 제목
    if (/^(tmux|pty):|^p:[^:]+:(tmux|pty):/.test(currentAgent)) loadAgent(currentAgent, true);
    else { const x = DASHDATA?.sessions?.find(x => x.id === currentAgent); if (x && (x.status === 'working' || timeOf(x) !== agentAt || !$('#agentQ').hidden || !$('#agentW').hidden || !$('#agentStop').hidden || AGENTBG.length || REPLYING[currentAgent])) { agentAt = timeOf(x); loadAgent(currentAgent, true); } } // 일하는 중이거나 새 답이 오면 이어서 보여 준다
  }
}
const refreshList = refresh;
for (const b of document.querySelectorAll('[data-pane-close]')) b.onclick = () => { showDash(); screen('list'); };
// 열어 둔 대화를 사용자가 정말 보고 있을 때만(탭이 보이고 창이 앞에 있을 때) 본 것으로 적는다.
// PC에 띄워만 두고 자리를 비운 동안 온 답은 안 본 것으로 남아서 폰에도 배지가 뜬다
let looked = '';
async function look() {
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
  const id = current ?? currentAgent; if (!id) looked = ''; if (!id || !DASHDATA) return;
  const x = DASHDATA.sessions?.find(s => s.id === id), was = unseenOf(DASHDATA).some(s => s.id === id);
  // asked = 시킨 압축이 끝났다는 줄. 목록이 새 답으로 세니(lib/dashboard.mjs의 roomInfo) 여기서도 읽은 것으로 적어야 점이 사라진다
  const at = current ? lastView?.history?.findLast(e => e.kind === 'ai' || e.kind === 'end' || e.asked)?.ts : x?.unseen ? timeOf(x) : null;
  if (!at || looked === id + at || (current && $('#chat').hidden) || FV) return; // 파일을 보는 중이면 뒤의 대화는 안 본 것이다
  looked = id + at;
  await api(`/api/${current ? 'rooms' : 'sessions'}/${encodeURIComponent(id)}/seen`, { json: { at } }).catch(() => { looked = ''; });
  if (was) refresh();
}
// 나중에 답하려고 안 읽은 것으로 되돌린다. 지금 열어 둔 대화면, 다른 대화를 열었다가 돌아올 때까지 다시 읽은 것으로 적지 않는다
async function markUnread(x) {
  const at = x.source ? timeOf(x) : x.reply?.ts, room = !x.source; if (!at) return;
  looked = x.id === (current ?? currentAgent) ? x.id + at : '';
  const r = await api(`/api/${room ? 'rooms' : 'sessions'}/${encodeURIComponent(x.id)}/seen`, { json: { at, unread: true } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) popup(r.error); refresh();
}
addEventListener('focus', look); document.addEventListener('visibilitychange', look);

// 오른쪽을 비운다 (아무것도 안 고름). 프로젝트 화면이면 코치로 돌아간다
function showDash() {
  const was = current, p = !inHq() && wide() ? PROJECT : null; blankPane();
  if (p && coachOf(p)?.id !== was) openCoach(p, false);
}
function blankPane() {
  if (es) { es.close(); es = null; }
  current = null; currentAgent = null; looked = '';
  showPane(inHq() ? 'hqView' : 'emptyView');
  document.title = 'lycao';
  renderDash();
}
function showPane(id) {
  closeFile(false);
  if (id !== 'srvView') currentSrv = null;
  if (id !== 'codeView') currentCode = null;
  if (id !== 'agentView') currentArch = null;
  if (id !== 'firstView' && !$('#firstView').hidden) leaveFirst();
  for (const s of ['firstView', 'emptyView', 'hqView', 'agentView', 'srvView', 'codeView', 'newView', 'chat']) $('#' + s).hidden = s !== id;
  if (id !== 'chat') openSide(null);
}
const markSel = () => { for (const r of document.querySelectorAll('#dashList .dr')) r.classList.toggle('sel', (!!current && r.dataset.id === current) || (!!currentAgent && r.dataset.agent === currentAgent) || (!!currentArch && (r.dataset.arch === currentArch || `trash:${r.dataset.trash}` === currentArch)) || (!!currentSrv && srvList().some(x => x.id === r.dataset.sid && isSrv(x)))); renderDash(); }; // 붙들어 둔 줄이 바뀌므로 목록도 다시 그린다

// 토론에서 바꾼 파일을 원래 폴더로 옮기거나 두고 가는 버튼 (채널 화면 위쪽). 옮기지 않으면 지워지므로 먼저 묻는다. 1:1의 머지는 merge.js
async function rowAct(b) {
  const box = b.closest('[data-id]'), act = b.dataset.act, err = box.querySelector('.aerr'), id = box.dataset.id, was = b.lastChild.textContent;
  if (act === 'discard' && !await popup(tr('undo.confirmTake', { n: itemOf(id)?.files ?? 0 }), { title: tr('act.noTake'), ok: tr('act.noTake'), danger: true })) return;
  if (!b.isConnected || box.dataset.id !== id) return;
  box.querySelectorAll('[data-act]').forEach(x => x.disabled = true);
  b.lastChild.textContent = act === 'merge' ? tr('act.taking') : tr('act.undoing'); err.textContent = '';
  const r = await mergeCall(id, act, {});
  if (r.error) {
    err.textContent = r.error; b.lastChild.textContent = was;
    box.querySelectorAll('[data-act]').forEach(x => x.disabled = false);
    return;
  }
  box.querySelectorAll('[data-act]').forEach(x => x.remove());
  refresh();
}
function renderRoomActs() {
  const box = $('#roomActs');
  if (isCoach(current)) { box.innerHTML = ''; box.drawn = null; return; } // 코치에는 머지·삭제가 없다
  if (box.querySelector('button:disabled, .pop') || box.querySelector('.aerr:not(:empty)')) return;
  const m = DASHDATA?.merge.find(r => r.id === current);
  box.dataset.id = current ?? '';
  const html = (m ? '<span class="aerr" role="alert"></span>' : '')
    + (m ? `<button type="button" class="btn sm" data-act="merge">${ICON.merge}${esc(tr('act.take'))}</button><button type="button" class="btn ghost sm" data-act="discard">${esc(tr('act.noTake'))}</button>` : '') + (current ? dotsBtn('roomMore') : '');
  if (box.drawn === html && box.innerHTML === box.now) return; // 그대로면 두어 ⋯에 둔 초점이 안 풀리게
  box.innerHTML = html; box.drawn = html; box.now = box.innerHTML;
}
// 채널 ⋯ 메뉴: 목록의 우클릭 메뉴와 같은 것(색 태그·고정·안 읽음·삭제)에 머지 화면, 다른 대화 기다리기(1:1만), 넘기기를 더한다 (watch.js)
let moreWas = false; // 누르는 순간 열려 있었나 (바깥을 누르면 닫히므로 다시 열리지 않게)
$('#roomActs').addEventListener('mousedown', e => { moreWas = !!(e.target.closest('#roomMore') && (ctxMenu?.from || $('#roomActs .pop'))); });
// 채팅은 새 토론에서 리뷰하고, 토론은 작업으로 전환한다. 리뷰 토론은 결론을 원래 채팅에 보낸다. 채팅을 막 열어 아직 못 읽었으면 목록의 것으로 가린다
function debateActs(id, solo) {
  const it = itemOf(id), st = curState ?? (it?.mode === 'solo' ? { mode: 'solo', worktree: { done: it.closed } } : null); if (!st || isFar(id) || isCoach(id) || st.mode === 'group' || (st.mode === 'solo') !== solo) return [];
  if (solo) return st.worktree?.done ? [] : [{ label: tr('act.reviewDebate'), sub: tr('act.reviewDebateSub'), run: openReview }];
  const of = st.review && itemOf(st.review.room);
  if (of) return [{ label: tr('act.reviewSend'), sub: tr('act.reviewSendSub', { title: of.title }), run: () => openWatch(true, true, { id: of.id, name: watchName(of) }) }];
  return lastView?.running || lastView?.noCwd ? [] : [{ label: tr('act.switchTask'), sub: tr('act.switchTaskSub'), run: () => switchTask(id, lastView?.worker) }];
}
async function switchTask(id, name) {
  if (!(await popup('', { title: tr('act.switchAsk'), note: tr('act.switchAskNote', { name: name ?? 'AI' }), ok: tr('act.switchGo') }))) return;
  const r = await api(`/api/rooms/${encodeURIComponent(id)}/switch`, { json: { to: 'solo' } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) popup(r.error); else refresh();
}
function roomMenu(b) { // 막 열어서 대화를 아직 못 읽었을 수 있어 목록의 것을 먼저 본다
  const id = current, was = moreWas; moreWas = false; closeAgentMenu(); if (was) return;
  const r = b.getBoundingClientRect(), solo = (itemOf(id) ?? curState)?.mode === 'solo';
  showCtx({ dataset: { id }, title: itemOf(id)?.title ?? curState?.title ?? '' }, r.right, r.bottom + 6, [
    { label: tr('chat.find'), sub: /Mac|iP/.test(navigator.platform) ? '⌘F' : 'Ctrl+F', run: () => openChatFind() },
    ...(solo && mergeable(itemOf(id)) ? [{ label: tr('merge.open'), sub: tr('merge.menuSub', { files: itemOf(id).files, commits: itemOf(id).commits }), run: () => openMerge(id) }] : []),
    ...(itemOf(id)?.canPull ? [{ label: tr('pull.menu'), sub: itemOf(id).behind ? tr('pull.count', itemOf(id).behind) : tr('pull.zero'), run: () => openPull(id) }] : []),
    ...debateActs(id, solo),
    ...(solo && !isFar(id) ? [{ label: tr('act.watch'), sub: tr('watch.sub'), run: () => openWatch(false, true) }] : []), ...(isFar(id) || (itemOf(id) ?? curState)?.mode === 'group' ? [] : [{ label: tr('act.give'), sub: tr('watch.giveSub'), run: () => openWatch(true, true) }])]);
  ctxMenu.style.left = Math.max(8, r.right - ctxMenu.offsetWidth) + 'px';
  ctxMenu.from = b; b.setAttribute('aria-expanded', 'true');
}
$('#roomActs').onclick = async e => {
  const mo = e.target.closest('#roomMore');
  if (mo) return roomMenu(mo);
  const b = e.target.closest('[data-act]'); if (b && !b.disabled) rowAct(b);
};

$('#dashBody').onclick = e => {
  if (longPressed) { longPressed = false; return; }
  if (e.target.closest('[data-more]')) return runSearch(true);
  const pb = e.target.closest('[data-pull]'); if (pb) return openPull(pb.dataset.pull);
  const hb = e.target.closest('button'); if (hb && inHq() && hqPress(hb.dataset)) return;
  if (e.target.closest('[data-stale]')) { try { localStorage.getItem('dugout:staleopen') ? localStorage.removeItem('dugout:staleopen') : localStorage.setItem('dugout:staleopen', '1'); } catch {} renderDash(); return $('#dashList [data-stale]')?.focus({ preventScroll: true }); }
  if (e.target.closest('[data-hidden]')) { hidOpen = !hidOpen; renderDash(); return $('#dashList [data-hidden]')?.focus({ preventScroll: true }); }
  const uh = e.target.closest('[data-unhide]'); if (uh) return putBack(uh.dataset.unhide);
  if (e.target.closest('[data-morerows]')) { if (FILTER === 'archive') return loadArchive(true); shown += PAGE; return FILTER === 'debates' ? loadDebates() : renderDash(); }
  if (e.target.closest('[data-saidmore]')) return findSaid(saidWord(), true);
  const sd = e.target.closest('[data-said]'); if (sd) return goSaid(SAID.items[sd.dataset.said]);
  if (e.target.closest('[data-archset]')) return openSet('arch');
  const ap = e.target.closest('[data-archp]'); if (ap) { archProject = ap.dataset.archp || null; return loadArchive(); }
  const ad = e.target.closest('[data-archdel]'); if (ad) return delArch(ad, 'project', archProject, tr('arch.confirmAll', { n: ARCH.total }));
  const trR = e.target.closest('[data-tr-restore]'); if (trR) return restoreTrashRow(trR, trR.dataset.trRestore);
  const trD = e.target.closest('[data-tr-del]'); if (trD) return deleteTrashRow(trD, trD.dataset.trDel);
  const trE = e.target.closest('[data-tr-empty]'); if (trE) return emptyTrashAll(trE);
  const go = e.target.closest('[data-gop]'); if (go) return pickFilter(null, go.dataset.gop);
  if (e.target.closest('.sn a, [data-srvin]')) return;
  if (e.target.closest('[data-addsrv]')) return togglePick();
  if (e.target.closest('[data-srvonly]')) { SRV_ONLY_ON = !SRV_ONLY_ON; return renderDash(); }
  const sat = e.target.closest('[data-stopalltemp]'); if (sat && !sat.disabled) return stopAllTemp(sat);
  const sec = e.target.closest('[data-sec]'); if (sec) return toggleSec(sec.dataset.sec);
  const pk = e.target.closest('[data-pick]'); if (pk) return addPick(pk.dataset.pick);
  const r = e.target.closest('.dr'), sb = e.target.closest('[data-rowsrv]');
  if (e.target.closest('[data-rmsrv]')) { const x = srvList().find(x => x.id === r.dataset.sid); if (x) dropSrv(x); return; }
  if (e.target.closest('[data-srvname]')) { const x = srvList().find(x => x.id === r.dataset.sid); if (x?.key) editSrv(x.key); return; }
  if (sb) { const x = srvList().find(x => x.id === r.dataset.sid); if (x && !sb.disabled) rowSrv(sb, x); return; }
  if (r?.dataset.sid) { const x = srvList().find(x => x.id === r.dataset.sid); if (x) openServer(x); }
  else if (r?.dataset.arch) openArch(r.dataset.arch);
  else if (r?.dataset.trash && !e.target.closest('.acts')) openTrash(r.dataset.trash);
  else if (r?.dataset.agent) openAgent(r.dataset.agent);
  else if (r?.dataset.id) open(r.dataset.id);
};
$('#dashBody').addEventListener('input', e => { if (e.target.id === 'srvQ') { SRV_Q = e.target.value; renderDash(); } });
$('#dashBody').onkeydown = e => { const r = e.target.closest('.dr'); if (r && e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); r.click(); } };

$('#srvInfo').onclick = e => { const b = e.target.closest('[data-owner]'); if (b) openAgent(b.dataset.owner); };
async function restoreTrashRow(b, id) {
  b.disabled = true; b.textContent = tr('trash.restoring');
  const r = await api(`/api/trash/${encodeURIComponent(id)}/restore`, { method: 'POST' }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  b.disabled = false;
  if (r.error) { b.textContent = tr('trash.restore'); const err = b.closest('.acts')?.querySelector('.aerr'); if (err) err.textContent = r.error; return; }
  await Promise.all([loadTrash(), refresh()]);
}
async function deleteTrashRow(b, id) {
  if (!b.classList.contains('armed')) {
    b.classList.add('armed'); b.textContent = tr('common.confirm');
    setTimeout(() => { if (b.isConnected && !b.disabled) { b.classList.remove('armed'); b.innerHTML = `${ICON.trash}${esc(tr('trash.deleteForever'))}`; } }, 4000);
    return;
  }
  b.disabled = true; b.textContent = tr('trash.deleting');
  const r = await api(`/api/trash/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  b.disabled = false; b.classList.remove('armed');
  if (r.error) { b.innerHTML = `${ICON.trash}${esc(tr('trash.deleteForever'))}`; const err = b.closest('.acts')?.querySelector('.aerr'); if (err) err.textContent = r.error; return; }
  await loadTrash();
}
async function emptyTrashAll(b) {
  if (!b.classList.contains('armed')) {
    b.classList.add('armed'); b.textContent = tr('trash.confirmEmpty');
    setTimeout(() => { if (b.isConnected && !b.disabled) { b.classList.remove('armed'); b.textContent = tr('trash.emptyBtn'); } }, 4000);
    return;
  }
  b.disabled = true; b.textContent = tr('trash.emptying');
  const r = await api('/api/trash', { method: 'DELETE' }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  b.disabled = false; b.classList.remove('armed');
  if (r.error) { b.textContent = tr('trash.emptyBtn'); return popup(r.error); }
  await loadTrash();
}

// 끄면 그 서버를 쓰던 AI의 일도 멈출 수 있다. 한 번 더 눌러야 끈다
function armStop(b, back = tr('act.stop')) {
  if (b.classList.contains('armed')) return true;
  b.classList.add('armed'); b.textContent = tr('srv.confirmStop');
  setTimeout(() => { if (b.isConnected && !b.disabled) { b.classList.remove('armed'); b.textContent = back; } }, 4000);
}
async function stopAllTemp(b) {
  if (!armStop(b, tr('srv.stopAllTemp'))) return;
  const targets = srvList().filter(x => x.temp && !x.self);
  b.disabled = true; b.classList.remove('armed'); b.textContent = tr('srv.stoppingDots');
  for (const s of targets) await srvApi(s.project, '/stop', { id: s.id });
  b.disabled = false;
  await refresh(); if (PROJECT) await loadServers();
}
// 목록에서 빼기. [+]에서 다시 넣을 수 있어서 되묻지 않는다
async function dropSrv(s) {
  const r = await srvApi(s.project, '/remove', { key: s.key });
  if (r.error) { openServer(s); $('#srvErr').className = ''; $('#srvErr').textContent = r.error; } else if (isSrv(s)) $('#srvView [data-pane-close]').click();
  if (PICK?.project === s.project) { const l = await srvApi(s.project, '/scripts'); if (PICK && l.scripts) PICK.list = l.scripts; }
  await loadServers();
}
// 목록 줄의 켜기/끄기/재시작. 안 되면 그 서버를 열어 이유와 로그를 보여 준다
async function rowSrv(b, s) {
  const act = b.dataset.rowsrv; if (act === 'stop' && !armStop(b)) return;
  b.disabled = true; b.classList.remove('armed'); if (act === 'restart') b.classList.add('spin'); else b.textContent = act === 'start' ? tr('srv.startingDots') : tr('srv.stoppingDots');
  const r = await srvApi(s.project, `/${act}`, act === 'start' ? { key: s.key } : { id: s.id });
  b.disabled = false; b.classList.remove('spin'); lastDashHtml = ''; // 글자를 직접 바꿔서, 결과가 같아도 다시 그린다
  if (r.error) { openServer(s); $('#srvErr').className = ''; $('#srvErr').textContent = r.error.split('\n')[0]; }
  await refresh(); if (PROJECT) await loadServers();
}
$('#srvActs').onclick = async e => {
  const b = e.target.closest('[data-srv]'), c = currentSrv; if (!b || b.disabled || !c) return;
  const act = b.dataset.srv;
  if (act === 'rename') return renameSrv(srvNow);
  if (act === 'remove') { const r = await srvApi(c.project, '/remove', { key: srvNow.key }); if (c !== currentSrv) return; if (r.error) { $('#srvErr').className = ''; $('#srvErr').textContent = r.error; return; } $('#srvView [data-pane-close]').click(); return loadServers(); }
  if (act === 'stop' && !armStop(b)) return;
  srvBusy = true; b.disabled = true; b.classList.remove('armed'); b.textContent = act === 'start' ? tr('srv.startingDots') : act === 'restart' ? tr('srv.restartingDots') : tr('srv.stoppingDots'); $('#srvErr').className = ''; $('#srvErr').textContent = '';
  const r = await srvApi(c.project, `/${act}`, act === 'start' ? { key: srvNow.key } : { id: srvNow.id });
  srvBusy = false;
  if (c === currentSrv && r.error) $('#srvErr').textContent = r.error.split('\n')[0];
  await refresh(); if (PROJECT) await loadServers();
};
$('#srvIn').oninput = () => { DRAFTS[srvDraft()] = $('#srvIn').value; syncSrv(); };
$('#srvIn').onkeydown = e => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); return askSrv(false, true); } if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#srvSend').click(); } };
$('#srvSend').onclick = async () => {
  const c = currentSrv, to = $('#srvTo').value, toName = $('#srvTo').selectedOptions[0]?.textContent ?? '', err = $('#srvErr'), key = srvDraft(); let text = $('#srvIn').value.trim(); if (!c || !to || !text) return;
  if ($('#srvWith').checked && srvNow.text) text += `\n\n${tr('srv.logTail', { name: srvNow.name === '서버' ? '' : `${srvNow.name} `, dir: srvNow.dir })}\n\`\`\`\n${srvNow.text.trimEnd().split('\n').slice(-40).join('\n').slice(-4000)}\n\`\`\``;
  srvBusy = true; $('#srvSend').textContent = tr('common.sending'); syncSrv(); err.className = ''; err.textContent = '';
  const r = await api(`/api/${to[0] === 's' ? 'sessions' : 'rooms'}/${encodeURIComponent(to.slice(2))}/message`, { json: { text } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  srvBusy = false; $('#srvSend').textContent = tr('common.send');
  if (!r.error) delete DRAFTS[key];
  if (c !== currentSrv) return;
  if (r.error) err.textContent = r.error; else { $('#srvIn').value = ''; askSrv(false, true); err.className = 'ok'; err.textContent = tr('srv.sentTo', { name: toName }); }
  syncSrv();
};
