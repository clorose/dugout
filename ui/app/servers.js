// ---------- 레포의 서버 ----------
// SRV = 지금 보는 레포의 서버, 누르면 오른쪽에 열린다 (openServer)
let SRV = { project: null, list: [] }, MORE = null; // MORE = 펼쳤을 때 레포 전체 (서버를 켤 수 있는 레포까지)
const PAGE = 50; let shown = PAGE; // 목록에 한 번에 그리는 줄 수
const allRepos = async () => (await (await api('/api/repos')).json()).repos;
const byWord = s => s.owner ? tr('srv.byChat', { name: s.owner.title ?? 'Claude' }) : s.by === 'claude' ? tr('srv.byClosedClaude') : ['duggle', 'devdock'].includes(s.by) ? tr('srv.byApp', { name: s.by }) : s.by === 'terminal' ? tr('srv.byTerminal') : s.by ? tr('srv.byAgent', { name: AGENT_LABEL[s.by] ?? s.by }) : '';
const byWho = s => s.by === 'claude' ? tr('srv.whoClosedClaude') : ['duggle', 'devdock'].includes(s.by) ? s.by : s.by === 'terminal' ? tr('src.terminal') : s.by ? AGENT_LABEL[s.by] ?? s.by : ''; // 켠 곳 이름만
const srvApi = (project, path, body) => api(`/api/repos/${encodeURIComponent(project)}/servers${path}`, body && { json: body }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// 켜고 끄면 id가 바뀌어서(key:… ↔ pid:…) 같은 서버인지는 key로 먼저 본다
let currentSrv = null;
const isSrv = s => !!currentSrv && s.project === currentSrv.project && (s.id === currentSrv.id || (!!s.key && s.key === currentSrv.key));
// 이름 우선순위: 웹 별명 / package.json(duggle.servers) → 하위 폴더·스크립트명 → 역할(화면·백엔드)
const srvRaw = s => [s.name !== '서버' ? s.name : '', s.script !== s.name ? s.script : ''].filter(Boolean).join(' · ');
// 서버가 한국어로 주는 종류 낱말(화면·백엔드, 개발용 …)을 고른 언어로 보여 준다
const SRV_WORD = { 화면: 'srv.role.screen', 백엔드: 'srv.role.backend', '백엔드 + 화면': 'srv.role.both', 개발용: 'srv.tag.dev', '빌드 미리보기': 'srv.tag.preview' };
const srvWord = w => SRV_WORD[w] ? tr(SRV_WORD[w]) : (w ?? '');
const srvName = s => s.label || srvRaw(s) || srvWord(s.role) || tr('srv.defaultName');
function serverRow(s) {
  const up = s.on || s.starting, title = srvName(s), raw = srvRaw(s), state = s.starting ? tr('srv.starting') : !s.on ? s.busy ? tr('srv.portBusy', { port: s.port }) : tr('srv.off') : s.ports.length ? '' : tr('srv.on');
  const meta = [inProject() ? '' : s.project, s.role && srvWord(s.role) !== title ? srvWord(s.role) : '', raw && raw !== title ? raw : '', s.on ? s.ports.map(p => `localhost:${p}`).join(' ') : s.port && !s.busy ? tr('srv.portNum', { port: s.port }) : '', state, srvWord(s.tag), s.on ? byWord(s) : ''].filter(Boolean).join(' · ');
  return `<div class="dr srv ${s.on ? 'on' : 'idle'} ${isSrv(s) ? 'sel' : ''}" data-sid="${esc(s.id)}" role="link" tabindex="0">${ICON.role(s.role, s.on)}
    <div class="sl"><span class="ad">${esc(title)}</span><span class="meta" title="${esc(meta)}">${esc(meta)}</span><span class="tm">${s.on && s.since ? esc(dur(s.since) === tr('time.now') ? dur(s.since) : tr('srv.upFor', { dur: dur(s.since) })) : ''}</span>${inProject() && s.key && !up ? `<button type="button" class="off" data-rmsrv aria-label="${esc(tr('srv.removeNamed', { name: title }))}" title="${esc(tr('srv.removeFromList'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}${s.self ? '' : `<button type="button" class="btn ghost sm ${up ? 'danger' : ''}" data-rowsrv="${up ? 'stop' : 'start'}">${esc(up ? tr('act.stop') : tr('act.start'))}</button>`}</div></div>`;
}
// [+]: package.json의 스크립트를 골라 서버 목록에 추가한다. 명령을 직접 쓰는 칸은 두지 않는다 (로그인이 없는 화면이라 아무 명령이나 실행하게 된다)
let PICK = null; // { project, list, err }
const pickPanel = () => PICK?.project !== PROJECT ? '' : `<div class="picks">${PICK.err ? `<div class="dnote" role="alert">${esc(PICK.err)}</div>` : ''}${!PICK.list ? `<div class="dnote">${esc(tr('common.loading'))}</div>` : PICK.list.map(c => `<button type="button" data-pick="${esc(c.key)}" title="${esc(c.body)}"><b>${ICON.role(c.role, false)}${esc(c.label || (c.dir ? `${c.dir} · ${c.script}` : c.script))}<span>${esc([c.role, c.label ? c.script : '', c.label ? c.dir : '', c.port ? tr('srv.portNum', { port: c.port }) : '', c.tag].filter(Boolean).join(' · '))}</span></b><small>${esc(c.body)}</small></button>`).join('') || `<div class="dnote">${esc(tr('srv.noScripts'))}</div>`}</div>`;
// 프로젝트 안 칸(채팅·토론·서버) 접기 상태. 프로젝트별로 저장해 5초 새로고침·새로열기에도 유지한다
const FOLDED = new Set((() => { try { const a = JSON.parse(localStorage.getItem('dugout:psec') || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } })());
const secKey = k => `${PROJECT}\t${k}`;
const isFolded = k => FOLDED.has(secKey(k));
function saveFolded() { try { localStorage.setItem('dugout:psec', JSON.stringify([...FOLDED].slice(-200))); } catch {} }
function toggleSec(k) {
  const key = secKey(k);
  if (FOLDED.has(key)) FOLDED.delete(key); else FOLDED.add(key);
  saveFolded(); renderDash();
  $(`#dashList [data-sec="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
}
// 왼쪽 태그 칸 접기. 정한 적이 없으면 태그를 단 대화가 있을 때만 펼친다
const tagsOpen = d => { let v = null; try { v = localStorage.getItem('dugout:tagsopen'); } catch {} return v != null ? v === '1' : [...rooms(d), ...(d.sessions ?? [])].some(x => x.tag && x.tag !== 'gray'); };
$('#tagTog').onclick = () => { if (!DASHDATA) return; try { localStorage.setItem('dugout:tagsopen', tagsOpen(DASHDATA) ? '0' : '1'); } catch {} renderNav(); };
const CHV = '<svg class="chv" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

async function togglePick() {
  if (PICK?.project === PROJECT) { PICK = null; return renderDash(); }
  if (isFolded('server')) { FOLDED.delete(secKey('server')); saveFolded(); }
  const mine = PICK = { project: PROJECT, list: null, err: '' }; renderDash();
  const r = await srvApi(mine.project, '/scripts'); if (PICK !== mine) return;
  mine.list = r.scripts ?? []; mine.err = r.error ?? ''; renderDash();
}
async function addPick(key) {
  const mine = PICK; if (!mine) return;
  const r = await srvApi(mine.project, '/add', { key });
  if (PICK === mine) { if (r.error) mine.err = r.error; else PICK = null; }
  renderDash(); await loadServers();
}
let srvPoll = null;
async function loadServers() {
  const p = PROJECT; if (!p) return;
  const r = await srvApi(p, ''); if (p !== PROJECT || r.error) return;
  SRV = { project: p, list: r.servers }; renderDash();
  clearTimeout(srvPoll); if (SRV.list.some(s => s.starting)) srvPoll = setTimeout(loadServers, 1000); // 켜는 중이면 켜질 때까지 자주 본다
}
// ---------- 열린 채팅이 없는 워크트리 (lib/worktree.mjs의 idleWorktrees) ----------
// 프로젝트 화면 맨 위의 한 줄. 누르면 펼치고, ✕로 닫으면 새 워크트리가 생기거나 닫아 둔 것에 변경이 생길 때까지 안 뜬다 (프로젝트 우클릭으로 다시 본다)
const IDLE = new Map(), IDLE_EVERY = 30_000; // 프로젝트 → { list, at }
let idleOff = {}; try { idleOff = JSON.parse(localStorage.getItem('dugout:wtoff')) ?? {}; } catch {}
const idleDirty = w => !!(w.files || w.commits);
const idleList = () => { const l = IDLE.get(PROJECT)?.list ?? [], off = new Set(idleOff[PROJECT]); return l.some(w => !off.has(w.path) || (idleDirty(w) && !off.has(`${w.path}*`))) ? l : []; };
function setIdleOff(p, keys) { if (keys) idleOff[p] = keys; else delete idleOff[p]; try { localStorage.setItem('dugout:wtoff', JSON.stringify(idleOff)); } catch {} renderDash(); }
async function loadIdle() {
  const p = PROJECT, had = IDLE.get(p); if (!p || (had && Date.now() - had.at < IDLE_EVERY)) return;
  IDLE.set(p, { list: had?.list ?? [], at: Date.now() });
  const r = await api(`/api/projects/worktrees?name=${encodeURIComponent(p)}`).then(r => r.json()).catch(() => null); if (!r?.worktrees) return;
  IDLE.get(p).list = r.worktrees; if (p === PROJECT) renderDash();
}
function idleHtml() {
  const l = idleList(), open = isFolded('wtopen'); if (!l.length) return ''; // 이 칸만 기본이 접힘이라, 펼친 것을 적어 둔다
  const state = w => [w.files && `<b>${esc(tr('wt.files', { n: w.files }))}</b>`, w.commits && `<span>${esc(tr('wt.commits', { n: w.commits, base: w.base }))}</span>`].filter(Boolean).join('') || `<span>${esc(tr('wt.clean'))}</span>`;
  return `<section class="dsec idle${open ? '' : ' folded'}"><h3><button type="button" class="sectog" data-sec="wtopen" aria-expanded="${open}">${CHV}${WH.branch}<span>${esc(tr('wt.idle', { n: l.length }))}</span></button><button type="button" class="add" data-wtoff aria-label="${esc(tr('common.close'))}" title="${esc(tr('common.close'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></h3>${open ? `<ul>${l.map(w => `<li><div class="wb">${esc(w.branch ?? tr('wt.detached', { at: w.head }))}</div><div class="ws">${state(w)}</div><div class="wp" title="${esc(w.path)}">${esc(w.path)}</div></li>`).join('')}</ul>` : ''}</section>`;
}
$('#dashList').addEventListener('click', e => { if (e.target.closest('[data-wtoff]')) setIdleOff(PROJECT, idleList().flatMap(w => idleDirty(w) ? [w.path, `${w.path}*`] : [w.path])); });
// ---------- 서버 하나: 로그를 보고, 켜고 끄고, 그 로그로 AI에게 일을 시킨다 ----------
let infoDrawn = null, srvNow = null, srvBusy = false, srvTimer = null;
const srvDraft = () => `srv:${currentSrv?.project}/${currentSrv?.key ?? currentSrv?.id}`;
async function openServer(s) {
  if (es) { es.close(); es = null; }
  current = null; currentAgent = null; currentSrv = { project: s.project, key: s.key, id: s.id }; srvNow = s;
  markSel(); showPane('srvView'); screen('detail');
  $('#srvErr').textContent = ''; $('#srvIn').value = DRAFTS[srvDraft()] ?? ''; askSrv(!!$('#srvIn').value.trim()); $('#srvTo').innerHTML = ''; $('#srvBody').innerHTML = '<div class="dskel"></div>';
  drawServer(); await loadServer();
}
async function loadServer() {
  const c = currentSrv; if (!c) return;
  const r = await srvApi(c.project, ''); if (c !== currentSrv || r.error) return;
  const s = r.servers.find(isSrv);
  if (s) { srvNow = s; c.id = s.id; c.key ??= s.key; } else if (srvNow) srvNow = { ...srvNow, on: false, log: false, gone: true };
  const log = srvNow.log ? (await srvApi(c.project, `/output?id=${encodeURIComponent(srvNow.id)}`)).text : null;
  if (c !== currentSrv) return;
  drawServer();
  const b = $('#srvBody'), end = !b.querySelector('pre') || b.scrollHeight - b.scrollTop - b.clientHeight < 30, top = b.scrollTop;
  srvNow.text = log ?? '';
  b.innerHTML = log != null ? `<div class="lbl">${esc(tr('srv.log'))}${srvNow.on || srvNow.starting ? '' : esc(tr('srv.logLast'))}</div><pre>${esc(log || tr('common.empty'))}</pre>`
    : `<div class="lbl">${esc(tr('srv.log'))}</div><div style="color:var(--muted)">${esc(srvNow.on ? tr('srv.logTermOnly') : srvNow.gone ? tr('srv.logStopped') : tr('srv.logWaitStart'))}</div>`;
  b.scrollTop = end ? b.scrollHeight : top; syncSrv();
  // 켜는 중이면 주소가 나올 때까지 1초마다 본다
  clearTimeout(srvTimer); if (srvNow.starting) srvTimer = setTimeout(() => c === currentSrv && loadServer().then(() => srvNow.on && refresh()), 1000);
}
function drawServer() {
  const s = srvNow, d = DASHDATA; if (!s) return;
  $('#srvTitle').textContent = `${s.project} · ${srvName(s)}`;
  const ports = s.on && !s.ports.length ? tr('srv.on') : s.on ? s.ports.map(p => isLocal ? `<a href="http://localhost:${p}" target="_blank" rel="noopener">localhost:${p}</a>` : `localhost:${p}`).join(' ') : s.starting ? tr('srv.starting') : tr('srv.off');
  $('#srvSub').textContent = s.starting ? tr('srv.starting') : !s.on ? tr('srv.off') : `${tr('srv.on')}${s.since ? ` · ${dur(s.since)}` : ''}`;
  const who = !s.on ? '' : s.owner ? esc(tr('srv.ownerChat', { name: '\u0001' })).replace('\u0001', () => `<button type="button" data-owner="${esc(s.owner.id)}">${esc(s.owner.title ?? 'Claude')}</button>`) : esc(byWho(s));
  const info = [[tr('srv.infoName'), srvRaw(s) !== srvName(s) ? esc(srvRaw(s)) : '', 'srvmono'], [tr('srv.infoAddr'), !s.on ? '' : s.ports.length ? ports : esc(tr('srv.noPort'))], [tr('srv.infoCmd'), esc(s.cmd ?? ''), 'srvmono'], [tr('srv.infoDir'), esc(s.dir ?? ''), 'srvmono'], [tr('srv.infoWt'), esc(s.worktree ?? '')], [tr('srv.infoBy'), who],
    [tr('srv.infoAt'), s.on && s.since ? esc(new Date(s.since).toLocaleString(I18N.locale || 'ko', { month: 'short', day: 'numeric', ...clockOpt() })) : '']]
    .filter(x => x[1]).map(([k, v, c]) => `<dt>${k}</dt><dd class="${c ?? ''}">${v}</dd>`).join('');
  if (info !== infoDrawn) { $('#srvInfo').innerHTML = infoDrawn = info; } // 같으면 그대로 둔다 (글자를 고르는 중에 풀리지 않게)
  const up = s.on || s.starting, acts = $('#srvActs');
  if (!srvBusy && !acts.querySelector('.armed')) acts.innerHTML = (s.key ? `<button type="button" class="btn ghost sm" data-srv="rename">${esc(tr('act.rename'))}</button>` : '') + (s.self ? `<small>${esc(tr('srv.selfScreen'))}</small>` : s.gone && !s.key ? '' : `<button type="button" class="btn ghost sm ${up ? 'danger' : ''}" data-srv="${up ? 'stop' : 'start'}">${esc(up ? tr('act.stop') : tr('act.start'))}</button>${s.key && !up ? `<button type="button" class="btn ghost sm" data-srv="remove">${esc(tr('srv.removeFromList'))}</button>` : ''}`);
  // 받을 대화: 켠 대화가 먼저, 그다음 이 레포에서 답장할 수 있는 열린 세션과 1:1 작업 방
  const to = $('#srvTo'), keep = to.value, opts = [...(d?.sessions ?? []).filter(x => x.canReply && (x.projectName === s.project || x.id === s.owner?.id)).map(x => [`s:${x.id}`, `${x.title ?? tr('common.untitled')}${x.id === s.owner?.id ? tr('srv.ownerTag') : ''}`, x.id === s.owner?.id]),
    ...(d ? rooms(d) : []).filter(x => x.projectName === s.project && x.mode === 'solo' && !x.closed).map(x => [`r:${x.id}`, x.title, false])].sort((a, b) => b[2] - a[2]);
  if (document.activeElement !== to) { to.innerHTML = opts.length ? opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('') : `<option value="">${esc(tr('srv.noOpenChats'))}</option>`; if (opts.some(o => o[0] === keep)) to.value = keep; }
  to.disabled = !opts.length; syncSrv();
}
// 로그는 대부분 보기만 한다. 입력칸은 누를 때만 열고, 쓰다 만 글이 있으면 열어 둔다
function askSrv(on, focus = false) {
  hint($('#srvIn')); $('#srvForm').hidden = !on; $('#srvAsk').hidden = on; $('#srvAsk').setAttribute('aria-expanded', on);
  if (focus) $(on ? '#srvIn' : '#srvAsk').focus();
}
$('#srvAsk').onclick = () => { $('#srvErr').textContent = ''; askSrv(true, true); };
$('#srvAskX').onclick = () => askSrv(false, true);
const syncSrv = () => {
  const has = !!srvNow?.text?.trim(); $('#srvAsk').textContent = has ? tr('srv.askWithLog') : tr('srv.ask'); $('#srvWithBox').hidden = !has;
  $('#srvSend').disabled = srvBusy || !$('#srvTo').value || !$('#srvIn').value.trim(); };
let dragging = false, lastProjHtml = '', lastFiltersHtml = '', lastTagHtml = '', lastDashHtml = '', pressing = false, pendingDash = false;
const releasePress = () => { if (!pressing) return; pressing = false; if (pendingDash) { pendingDash = false; setTimeout(() => { if (!pressing) renderDash(); }, 0); } };
addEventListener('pointerdown', e => { if (e.target.closest('#side, #dashList')) pressing = true; }, true);
addEventListener('pointerup', releasePress, true);
addEventListener('pointercancel', releasePress, true);
addEventListener('blur', releasePress);
// 왼쪽 순서는 사용자가 정한 자리 그대로다 (lib/projects.mjs). 새 답은 자리가 아니라 배지로 알린다
const navOrder = d => { const o = d.order ?? [], names = projectsOf(d).map(([p]) => p); return [...o, ...names.filter(p => !o.includes(p))]; };
function renderNav() {
  const d = DASHDATA; if (!d) return;
  if (pressing) { pendingDash = true; return; }
  // 다시 그려도 키보드로 고른 줄을 놓치지 않게 한다
  const ae = document.activeElement?.closest?.('#side .fl'), back = ae && ['f', 'p'].map(k => ae.dataset[k] != null && `#side [data-${k}="${CSS.escape(ae.dataset[k])}"]`).find(Boolean);
  const fresh = unseenOf(d), news = { active: activeOf(d).filter(isNew).length, debates: fresh.filter(x => !x.source && x.mode !== 'solo' && x.status !== 'merge').length };
  const fHtml = FILTERS.map(([k, key]) => { const c = k === 'hq' ? hqTodo() : k === 'trash' ? TRASH.items.length : k === 'archive' ? ARCH.projects.reduce((a, p) => a + Number(p.n), 0) : k === 'debates' ? DEBATES.total : listOf(d, k).length;
    return `${k === 'servers' ? '<div class="nav-sep"></div>' : ''}<button type="button" class="fl ${c ? '' : 'zero'} ${news[k] ? 'hot' : ''}" data-f="${k}" ${!PROJECT && !searchQ && FILTER === k ? 'aria-current="true"' : ''}>${markOf(k, c)}<span class="tx">${esc(tr(key))}</span>${badge(news[k])}<span class="c">${c}</span></button>`; }).join('');
  if (fHtml !== lastFiltersHtml) { syncHtml($('#filters'), lastFiltersHtml = fHtml); }
  // 태그 칸: 맥 Finder처럼 색을 누르면 그 색을 단 대화만 모은다. 회색(보관)은 위의 "보관됨"이다
  if (!(renaming && $('#tagnav input.rn'))) {
    const tHtml = TAGS.filter(([c]) => c !== 'gray').map(([c]) => [c, tagWord(c)]).map(([c, w]) => { if (renaming === c) return renameRow(c, w); const k = `tag-${c}`, n = listOf(d, k).length;
      return `<button type="button" class="fl ${n ? '' : 'zero'}" data-f="${k}" ${!PROJECT && !searchQ && FILTER === k ? 'aria-current="true"' : ''}><span class="tg tgd ${c}"></span><span class="tx">${w}</span><span class="c">${n}</span></button>`; }).join('');
    if (tHtml !== lastTagHtml) { syncHtml($('#tagnav'), lastTagHtml = tHtml); }
    const open = tagsOpen(d); $('#tagnav').hidden = !open; $('#tagTog').setAttribute('aria-expanded', open);
  }
  if (!dragging) { // 끄는 동안 다시 그리면 잡고 있던 줄이 사라진다
    const n = new Map(projectsOf(d)), up = new Set((d.servers ?? []).map(s => s.project)), show = navOrder(d);
    const row = p => `<button type="button" class="fl ${n.has(p) ? '' : 'zero'}" data-p="${esc(p)}" ${PROJECT === p && !searchQ ? 'aria-current="true"' : ''}><span class="pj">${esc([...p][0])}</span><span class="tx">${esc(p)}</span>${up.has(p) ? `<span class="up" role="img" aria-label="${esc(tr('srv.isOn'))}" title="${esc(tr('srv.isOn'))}">${ICON.plug(true)}</span>` : ''}${badge(n.get(p))}<span class="pnew" role="button" tabindex="0" data-newp="${esc(p)}" aria-label="${esc(tr('list.newChatIn', { name: p }))}" title="${esc(tr('list.newChatIn', { name: p }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span></button>`;
    const html = show.map(row).join('');
    if (html !== lastProjHtml) { syncHtml($('#projects'), lastProjHtml = html); }
  }
  if (back && !ae.isConnected) $(back)?.focus({ preventScroll: true });
}
// 프로젝트 옮기기: 마우스는 바로 끌고, 손가락은 꾹 누른 뒤 끈다 (그냥 밀면 스크롤). 키보드는 Alt+↑/↓
async function moveProject(name, before) {
  const shown = navOrder(DASHDATA), rest = shown.filter(p => p !== name), i = before == null ? rest.length : rest.indexOf(before);
  DASHDATA.order = [...rest.slice(0, i), name, ...rest.slice(i)]; renderNav();
  const r = await api('/api/projects/move', { json: { name, before, shown } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  $('#navSay').textContent = r.error ?? tr('nav.movedTo', { name, total: shown.length, pos: i + 1 });
  refresh();
}
if (window.Sortable) Sortable.create($('#projects'), {
  draggable: '[data-p]', animation: 120, forceFallback: true, fallbackTolerance: 5, delay: 300, delayOnTouchOnly: true, touchStartThreshold: 6, scroll: $('#side'), bubbleScroll: true,
  onChoose: () => { dragging = true; },
  onUnchoose: () => { dragging = false; },
  onStart: () => { dragging = true; },
  onEnd: e => { dragging = false; lastProjHtml = ''; if (e.oldIndex === e.newIndex) return renderNav(); moveProject(e.item.dataset.p, e.item.nextElementSibling?.dataset.p ?? null); },
});
$('#projects').addEventListener('keydown', e => {
  const p = e.target.closest('[data-p]')?.dataset.p; if (!p || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const l = navOrder(DASHDATA), i = l.indexOf(p);
  if (e.key === 'ArrowUp' ? i > 0 : i < l.length - 1) moveProject(p, e.key === 'ArrowUp' ? l[i - 1] : l[i + 2] ?? null);
});
// 진행 중 위의 단추. 수가 바뀔 때만 글자를 고친다 (단추를 새로 만들면 키보드로 고른 자리를 놓친다)
function renderActSeg(l) {
  const box = $('#actSeg'); box.hidden = !inActive(); if (box.hidden) return;
  if (!box.children.length) box.innerHTML = ACT_VIEWS.map(([k]) => `<button type="button" data-act-view="${k}"><span></span><i></i></button>`).join('');
  ACT_VIEWS.forEach(([k, key], i) => { const b = box.children[i], n = String(k === 'all' ? l.length : l.filter(x => inView(k, actGroupOf(x))).length); b.classList.toggle('on', ACT === k); b.setAttribute('aria-pressed', ACT === k); if (b.firstChild.textContent !== tr(key)) b.firstChild.textContent = tr(key); if (b.lastChild.textContent !== n) b.lastChild.textContent = n; });
}
$('#actSeg').onclick = e => { const b = e.target.closest('[data-act-view]'); if (!b) return; ACT = b.dataset.actView; shown = PAGE; $('#dashBody').scrollTop = 0; renderDash(); };
function setHead(title, n, sub = '') { $('#listTitle').textContent = title; $('#listCount').textContent = n; $('#listSub').textContent = sub; }
const moreBtn = l => l.length > shown ? `<button type="button" class="btn ghost sm dmore" data-morerows>${esc(tr('hq.quietMore', { n: l.length - shown }))}</button>` : '';
// 프로젝트의 대화 순서: 상단 고정 → 최근 활동 순(보관됨은 아래로). 끌어서 옮긴 적이 있으면 옮긴 자리를 지키고, 그 뒤에 새로 연 것만 위에 둔다
function talksOf(d) {
  const seen = new Set(), at = new Map((d.orders?.[PROJECT] ?? []).map((id, i) => [id, i])), pos = x => at.get(x.id) ?? -1;
  return ['active', 'agents', 'recent', 'kept'].flatMap(k => listOf(d, k)).filter(x => x.projectName === PROJECT && !seen.has(x.id) && seen.add(x.id))
    .sort((a, b) => (PINNED.has(b.id) - PINNED.has(a.id)) || (!!a.archived - !!b.archived) || pos(a) - pos(b) || ((timeOf(b) ?? 0) - (timeOf(a) ?? 0)));
}
async function saveOrder(ids) {
  const p = PROJECT, d = DASHDATA; d.orders = { ...d.orders, [p]: ids ?? undefined }; lastDashHtml = ''; renderDash();
  const r = await api('/api/order', { json: { project: p, ids } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) popup(r.error); refresh().catch(() => {});
}
// id를 before 앞으로 (before가 없으면 after 뒤로). 접어 두거나 '더 보기'에 가린 대화의 순서도 함께 적는다
function moveTalk(id, before, after = null) {
  const ids = talksOf(DASHDATA).map(x => x.id).filter(x => x !== id), i = before != null ? ids.indexOf(before) : after != null ? ids.indexOf(after) + 1 : ids.length;
  ids.splice(i < 0 ? ids.length : i, 0, id); return saveOrder(ids);
}
const talkId = r => r?.matches?.('.dr') ? r.dataset.id ?? r.dataset.agent : null;
// 마우스는 바로 끌고, 손가락은 꾹 누른 뒤 끈다 (그냥 밀면 스크롤, 누른 채 가만히 있으면 메뉴)
function dragTalks() {
  if (!window.Sortable) return;
  for (const box of document.querySelectorAll('#dashList .dsec.talks')) if (!Sortable.get(box)) Sortable.create(box, {
    draggable: '.dr', filter: 'button, input, a, .acts', preventOnFilter: false, animation: 120, forceFallback: true, fallbackTolerance: 6, delay: 300, delayOnTouchOnly: true, touchStartThreshold: 6, scroll: $('#dashBody'), bubbleScroll: true,
    onStart: () => { dragging = true; longPressed = false; closeCtx(); },
    onEnd: e => { dragging = false; pendingDash = false; lastDashHtml = ''; if (e.oldIndex === e.newIndex) return renderDash(); moveTalk(talkId(e.item), talkId(e.item.nextElementSibling), talkId(e.item.previousElementSibling)); },
  });
}
$('#dashList').addEventListener('click', e => { if (e.target.closest('[data-byrecent]')) saveOrder(null); });
// 키보드는 Alt+↑/↓
$('#dashList').addEventListener('keydown', e => {
  const row = e.target.closest('.dsec.talks .dr'), up = e.key === 'ArrowUp'; if (!row || row !== e.target || !e.altKey || !(up || e.key === 'ArrowDown')) return;
  e.preventDefault(); const id = talkId(row), to = up ? row.previousElementSibling : row.nextElementSibling; if (!talkId(to)) return;
  const rows = [...row.parentElement.querySelectorAll('.dr')]; moveTalk(id, up ? talkId(to) : talkId(to.nextElementSibling), up ? null : talkId(to));
  $(`#dashList .dr:is([data-id="${CSS.escape(id)}"], [data-agent="${CSS.escape(id)}"])`)?.focus({ preventScroll: true }); $('#navSay').textContent = tr('nav.movedTo', { name: row.querySelector('.tt').textContent, total: rows.length, pos: rows.indexOf(row) + (up ? 0 : 2) });
});
function renderDash() {
  const d = DASHDATA; if (!d) return;
  if (pressing || dragging) { pendingDash = true; return; }
  renderNav();
  document.body.toggleAttribute('data-hq', inHq()); document.body.toggleAttribute('data-active', inActive());
  if (inHq()) return renderHq();
  placeHq();
  renderActSeg(inActive() ? activeOf(d) : []);
  if (searchQ) return;
  // 버튼을 누르는 중이거나 오류를 보여 주는 동안은 다시 그리지 않는다 (5초마다 새로 받아도 그 줄이 사라지지 않게)
  if ($('#dashList .armed, #dashList .aerr:not(:empty), #dashList .acts button:disabled, #dashList [data-rowsrv]:disabled')) return;
    let html, n;
  if (PROJECT) {
    // 프로젝트: 채팅(하나와 하는 대화)과 토론, 서버로 나눈다
    const l = talksOf(d), moved = !!d.orders?.[PROJECT];
    n = l.length;
    setHead(PROJECT, n);
    $('#projNew').hidden = false;
    html = idleHtml() + [['chat', tr('proj.chats'), ICON.chat, l.filter(x => !x.kind || x.source)], ['debate', tr('proj.debates'), ICON.talk, l.filter(x => x.kind && !x.source)]].filter(x => x[3].length)
      .map(([k, name, icon, rows], i) => {
        const f = isFolded(k);
        return `<section class="dsec talks${f ? ' folded' : ''}"><h3><button type="button" class="sectog" data-sec="${k}" aria-expanded="${!f}">${CHV}${icon}<span>${esc(name)} · ${rows.length}</span></button>${moved && !i ? `<button type="button" class="btn ghost sm" data-byrecent>${esc(tr('proj.byRecent'))}</button>` : ''}</h3>${f ? '' : `${rows.slice(0, shown).map(rowOf).join('')}${moreBtn(rows)}`}</section>`;
      }).join('');
    if (SRV.project === PROJECT) {
      const f = isFolded('server');
      html += `<section class="dsec${f ? ' folded' : ''}"><h3><button type="button" class="sectog" data-sec="server" aria-expanded="${!f}">${CHV}${ICON.plug(SRV.list.some(s => s.on))}<span>${esc(tr('proj.servers'))}${SRV.list.length ? ` · ${SRV.list.length}` : ''}</span></button><button type="button" class="add" data-addsrv aria-expanded="${PICK?.project === PROJECT}" aria-label="${esc(tr('proj.servers'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></h3>${f ? '' : `${pickPanel()}${SRV.list.map(serverRow).join('') || (PICK?.project === PROJECT ? '' : `<div class="dnote">${esc(tr('empty.serversTitle'))}</div>`)}`}</section>`;
    }
  } else {
    const l = listOf(d, FILTER);
    n = FILTER === 'archive' ? ARCH.total : FILTER === 'debates' ? DEBATES.total : l.length;
    setHead(filterName(FILTER), n, FILTER === 'agents' ? sourcesWord(l) : '');
    $('#projNew').hidden = true;
    if (FILTER === 'active') {
      const g = activeView(l), open = !!localStorage.getItem('dugout:staleopen');
      let left = shown; html = ACT_VIEWS.slice(1).map(([k, key]) => { const rows = (k === 'live' ? [...g.new, ...g.working] : g[k]).slice(0, left); left -= rows.length; return rows.length ? `${ACT === 'all' ? `<h3 class="acth" data-act-group="${k}">${esc(tr(key))}</h3>` : ''}${rows.map(rowOf).join('')}` : ''; }).join('')
        + moreBtn([...g.new, ...g.working, ...g.waiting]) + (g.stale.length ? `<section class="dsec stale${open ? '' : ' folded'}"><h3><button type="button" class="sectog" data-stale aria-expanded="${open}">${CHV}<span>${esc(tr('wait.stale'))} · ${g.stale.length}</span><small>${esc(tr('wait.staleNote', { n: TIMES().stale }))}</small></button></h3>${open ? g.stale.map(rowOf).join('') : ''}</section>` : '');
    } else html = l.slice(0, shown).map(rowOf).join('') + (['debates', 'archive'].includes(FILTER) ? n > l.length ? `<button type="button" class="btn ghost sm dmore" data-morerows>${esc(tr('hq.quietMore', { n: n - l.length }))}</button>` : '' : moreBtn(l));
  }
  const empty = PROJECT ? SRV.project === PROJECT ? [tr('empty.recentTitle'), tr('empty.recentDesc')] : ['…', ''] : FILTER === 'active' ? ACT === 'live' ? [tr('empty.liveTitle'), tr('empty.workingDesc')] : ACT === 'waiting' ? [tr('empty.restTitle'), tr('empty.restDesc')] : [tr('empty.activeTitle'), tr('empty.activeDesc')]
    : FILTER.startsWith('tag-') ? [tr('empty.keptTitle'), tr('empty.keptDesc')]
    : FILTER === 'kept' ? [tr('empty.keptTitle'), tr('empty.keptDesc')]
    : FILTER === 'archive' ? [tr('empty.recentTitle'), tr('empty.recentDesc')]
    : FILTER === 'trash' ? [tr('trash.emptyTitle'), tr('trash.emptyDesc')]
    : FILTER === 'debates' ? [tr('empty.debatesTitle'), tr('empty.debatesDesc')]
    : FILTER === 'agents' ? [tr('empty.agentsTitle'), tr('empty.agentsDesc')] : FILTER === 'servers' ? [tr('empty.serversTitle'), tr('empty.serversDesc')] : [tr('empty.recentTitle'), tr('empty.recentDesc')];
  const list = $('#dashList'), top = $('#dashBody').scrollTop;
  const armed = list.querySelector('[data-archdel].armed'); if (armed && FILTER === 'archive') return; // 지우기를 확인하는 동안에는 다시 그리지 않는다
  if (FILTER === 'archive' && !PROJECT && !searchQ) html = archBar() + (html || `<div class="dempty"><div class="ico">${ICON.chat}</div><b>${empty[0]}</b>${empty[1]}</div>`);
  if (FILTER === 'trash' && !PROJECT && !searchQ) html = trashBar() + (html || `<div class="dempty"><div class="ico">${ICON.trash}</div><b>${empty[0]}</b>${empty[1]}</div>`);
  const out = html || `<div class="dempty"><div class="ico">${ICON.done}</div><b>${empty[0]}</b>${empty[1]}</div>`;
  if (out !== lastDashHtml) {
    syncHtml(list, lastDashHtml = out); dragTalks();
    $('#dashBody').scrollTop = top;
  }
}
function pickFilter(f, p = null) {
  FILTER = p ? null : f; PROJECT = p; ACT = 'all'; picked = true; shown = PAGE;
  if (searchQ) { searchQ = ''; $('#dashQ').value = ''; }
  $('#dashBody').scrollTop = 0;
  if (inHq()) showDash(); else { if (!$('#hqView').hidden) showPane('emptyView'); renderDash(); }
  screen('list');
  if (p) { loadServers(); loadIdle(); }
  if (FILTER === 'debates') loadDebates();
  if (FILTER === 'archive') loadArchive();
  if (FILTER === 'trash') loadTrash();
}
$('#filters').onclick = $('#tagnav').onclick = e => { if (longPressed) { longPressed = false; return; } const b = e.target.closest('[data-f]'); if (b) pickFilter(b.dataset.f); };
$('#projects').onclick = async e => {
  if (longPressed) { longPressed = false; return; }
  const np = e.target.closest('[data-newp]'); if (np) { e.stopPropagation(); return openNewFor(np.dataset.newp); }
  const b = e.target.closest('[data-p]'); if (b) pickFilter(null, b.dataset.p); };
$('#projAddBtn').onclick = () => openPicker(async p => {
  const r = await api('/api/projects/add', { json: { cwd: p } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) return popup(r.error);
  await refresh(); pickFilter(null, r.name);
}, tr('nav.addProject'));
$('#projNew').onclick = () => PROJECT && openNewFor(PROJECT);

// 폰에서는 한 화면씩: 메뉴(nav) → 목록(list) → 오른쪽(detail)
