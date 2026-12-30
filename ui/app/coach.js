// ---------- 프로젝트 화면: 코치와 탭(채팅 · 토론 · 서버 · 워크트리) ----------
// 프로젝트를 누르면 오른쪽에 코치(lib/coach.mjs)가 먼저 나온다. 코치의 한 줄은 AI 없이 만든다. AI는 말을 걸 때와 맡겨 둔 일이 끝났을 때만 돈다
const COACH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="14" r="6"/><path d="M9 8h12v4h-6.4"/><circle cx="9" cy="14" r="1.6"/></svg>'; // 호루라기
const coachList = d => Object.values(d?.coaches ?? {}), coachOf = p => DASHDATA?.coaches?.[p] ?? null, isCoach = id => !!id && coachList(DASHDATA).some(c => c.id === id);
const wide = () => matchMedia('(min-width:721px)').matches; // 폰은 목록과 오른쪽을 오가서, 코치는 눌렀을 때만 연다
let coachAsk = 0;
// go = 폰에서도 오른쪽으로 넘어간다 (사용자가 코치를 눌렀다)
async function openCoach(p, go = true) {
  const had = coachOf(p); if (had) return open(had.id, go);
  const n = ++coachAsk, was = [current, currentAgent, currentSrv, currentArch];
  const r = await api('/api/projects/coach', { json: { name: p } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (n !== coachAsk || PROJECT !== p || [current, currentAgent, currentSrv, currentArch].some((x, i) => x !== was[i])) return; // 그사이 다른 것을 열었다
  if (r.error) { if (go) popup(r.error); else blankPane(); return; }
  (DASHDATA.coaches ??= {})[p] = { id: r.id, mode: 'solo', members: [], status: 'new', projectName: p, waits: 0 };
  open(r.id, go);
}
// 내 답을 기다리는 채팅 수
const coachAsks = p => talksOf(DASHDATA, p).filter(x => !x.archived && (asked(x.id) || x.asking || x.source && x.status !== 'working' && ['blocked', 'waiting'].includes(x.state))).length;
// 지금 상태 한 줄: 내가 할 것이 먼저다
function coachSay(p) {
  const c = coachOf(p), l = talksOf(DASHDATA, p).filter(x => !x.archived), ask = coachAsks(p), fresh = l.filter(isNew).length, busy = l.filter(x => x.status === 'working').length;
  return c?.status === 'working' ? tr('coach.sayBusy') : c?.unseen && c.reply?.text ? c.reply.text : ask ? tr('coach.sayAsk', { n: ask }) : c?.waits ? tr('coach.sayWait', { n: c.waits }) : fresh ? tr('coach.sayNew', { n: fresh }) : busy ? tr('coach.sayWork', { n: busy }) : tr('coach.sayIdle');
}
const coachRow = p => { const c = coachOf(p); return `<button type="button" class="crow${c && c.id === current ? ' sel' : ''}${c?.unseen ? ' unseen' : ''}" data-coach data-asks="${coachAsks(p)}"><span class="cface">${COACH_SVG}</span><span class="ct"><b>${esc(tr('coach.title'))}</b><span>${esc(coachSay(p))}</span></span></button>`; };

// 원래 폴더의 브랜치 (lib/home-folder.mjs). 늘 기본 브랜치여야 합친 결과가 보인다. 아니면 빨갛게 알리고, 누르면 하던 작업을 새 작업 폴더로 옮긴 뒤 돌린다
let homeBusy = null;
function homeRow(p) {
  const h = coachOf(p)?.home; if (!h?.base) return '';
  const left = IDLE.get(p)?.home, on = h.branch === h.base, off = homeBusy === p ? ' disabled' : '', btn = (act, text) => `<button type="button" class="qb" data-home="${act}"${off}>${esc(text)}</button>`;
  if (!on) return `<div class="chome off">${WH.branch}<span title="${esc(h.branch ?? '')}">${esc(h.branch ?? tr('home.detached'))}</span><em>${esc(tr('home.notBase', { base: h.base }))}</em>${btn('main', tr('home.toBase', { base: h.base }))}</div>`;
  return `<div class="chome"><b class="wm" aria-hidden="true">M</b><span title="${esc(tr('home.onBase', { base: h.base }))}">${esc(h.base)}</span>${left?.behind ? `<em>${esc(tr('home.behind', { n: left.behind }))}</em>${btn('pull', tr('home.pull'))}` : left?.files ? `<em>${esc(tr('home.files', { n: left.files }))}</em>${btn('files', tr('home.tidy'))}` : ''}</div>`;
}
async function goHome(p, act) {
  if (homeBusy) return; homeBusy = p; renderDash();
  const call = (q, o) => api(`/api/projects/home${q}`, o).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  try {
    if (act === 'main') {
      const v = await call(`?name=${encodeURIComponent(p)}`); if (v.error || v.stop) return void await popup(v.error ?? v.stop);
      const on = v.branch === v.base, rooms = v.talks.filter(t => !t.tell), told = v.talks.filter(t => t.tell);
      const rows = [
        !on && { label: tr('home.rowBranch'), route: [v.branch ?? tr('home.detached'), v.base] },
        v.files > 0 && { label: tr('home.rowFiles'), value: tr('home.rowFilesVal', { n: v.files }) },
        rooms.length && { label: rooms.length > 1 ? tr('home.askRoomsN', { n: rooms.length }) : tr('home.askRooms'), chips: rooms.map(t => t.title) },
        told.length && { label: told.length > 1 ? tr('home.askTellN', { n: told.length }) : tr('home.askTell'), chips: told.map(t => t.title) },
      ].filter(Boolean);
      const title = on ? tr('home.askFilesTitle') : tr('home.askMainTitle', { base: v.base });
      const text = tr(on ? 'home.askFiles' : 'home.askMain', { base: v.base });
      if (!await popup(text, { title, rows, note: tr('home.askKeep'), ok: on ? tr('home.move') : tr('home.toBase', { base: v.base }) })) return;
    }
    const r = await call('', { json: { name: p, do: act, tell: true } });
    if (r.error) await popup(r.error); else if (r.failed?.length) await popup(tr('home.failed', { list: r.failed.join(', '), path: r.path }));
  } finally { homeBusy = null; IDLE.delete(p); await refresh(); loadIdle(); }
}

let PTAB = 'chat', SRV_Q = '', SRV_ONLY_ON = false;
const projTalks = p => { const l = talksOf(DASHDATA, p), d = x => !!x.kind && !x.source; return [l.filter(x => !d(x)), l.filter(d)]; };
// 채팅 번호. 서버가 매기고(lib/numbers.mjs), 브리핑과 코치도 같은 번호를 쓴다
const noOf = id => DASHDATA?.nos?.[id] ?? null, rowNo = id => (inProject() || inHq()) && noOf(id) ? `<span class="no">${noOf(id)}</span>` : '';
const pEmpty = (a, b = '') => `<div class="dempty"><b>${esc(tr(a))}</b>${b ? esc(tr(b)) : ''}</div>`;
function projectHtml(d) {
  const [chats, debates] = projTalks(PROJECT), srv = SRV.project === PROJECT ? SRV.list : null, idle = IDLE.get(PROJECT)?.list ?? null;
  const tabs = [['chat', 'proj.chats', chats.length, ICON.chat], ['debate', 'proj.debates', debates.length, ICON.talk], ['server', 'proj.servers', srv?.length, ICON.plug(false)], ['tree', 'proj.trees', idle?.length, WH.branch]]
    .filter(([k]) => k !== 'tree' || idle?.length || PTAB === 'tree') // 남은 것이 없으면 탭도 없다
    .map(([k, key, n, icon]) => `<button type="button" role="tab" data-ptab="${k}" data-n="${n ?? ''}" aria-selected="${PTAB === k}" tabindex="${PTAB === k ? 0 : -1}">${icon}${esc(tr(key))}<span>${n ?? ''}</span></button>`).join('');
  return `<div class="phead">${coachRow(PROJECT)}${homeRow(PROJECT)}<div class="ptabs" role="tablist">${tabs}</div></div>${PTAB === 'server' ? serverTab(srv) : PTAB === 'tree' ? treeTab(idle) : PTAB === 'debate' ? chatTab(d, debates, 'empty.debatesTitle', 'empty.debatesDesc') : chatTab(d, chats, 'empty.talksTitle', 'empty.talksDesc')}`;
}
// 채팅은 정한 순서 그대로 두고, 보관한 것만 맨 아래에 접어 둔다 (진행 중처럼 활동 중·대기 중으로 나누지 않는다)
function chatTab(d, talks, none, how) {
  if (!talks.length) return pEmpty(none, how);
  const rows = l => `${l.slice(0, shown).map(rowOf).join('')}${moreBtn(l)}`, kept = talks.filter(isKept), live = talks.filter(x => !isKept(x)), on = isFolded('keptopen');
  return (live.length ? `<section class="dsec talks">${rows(live)}</section>` : '')
    + (kept.length ? `<section class="dsec talks${on ? '' : ' folded'}"><h3><button type="button" class="sectog" data-sec="keptopen" aria-expanded="${on}">${CHV}<span>${esc(tr('nav.kept'))} · ${kept.length}</span></button></h3>${on ? rows(kept) : ''}</section>` : ''); // 보관됨은 접힌 것이 기본이라 펼친 것을 적어 둔다
}
// 서버 탭: 이 컴퓨터(localhost)에서 서버로, 서버에서 포트로 선이 이어진다. 켜진 것이 먼저고, 꺼진 것은 점선이다
// 켜짐은 글자로 적는다. 동그라미로 두면 하나만 고르는 단추처럼 보인다
let SRV_EDIT = null; // 이름을 고치는 중인 서버의 key
const SRV_IC = { open: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4.5h5.5V10M19 5l-8 8M10 5.5H6.500a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V14"/></svg>', restart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.400L19.5 9M19.5 4.500V9H15"/></svg>', x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pc: '<span class="rk"><svg class="ki" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3.5" width="20" height="13.5" rx="2"/><path d="M8 21h8M12 17v4"/></svg></span>',
  many: '<span class="rk"><svg class="ki" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 3.5 8 12 12.5 20.5 8zM3.5 12.5 12 17l8.5-4.500M3.5 16.5 12 21l8.5-4.5"/></svg></span>' };
const srvPorts = s => s.on ? s.ports ?? [] : s.port ? [s.port] : [], portRole = (s, p) => s.portRoles?.[p] ?? ((s.ports?.length ?? 0) < 2 ? s.role : null);
const srvLink = (p, cls, inner, label) => `<a class="${cls}" href="http://localhost:${p}" target="_blank" rel="noopener" title="${esc(tr('srv.openAddr'))}"${label ? ` aria-label="${esc(label)}"` : ''}>${inner}</a>`;
function projServer(s) {
  const name = srvName(s), boot = !!s.starting, up = s.on || boot, ports = srvPorts(s), edit = !!s.key && SRV_EDIT === s.key;
  const main = ports.find(p => /화면/.test(portRole(s, p) ?? '')) ?? ports[0], time = s.on && s.since ? `<span class="sn-tm">${esc(dur(s.since))}</span>` : '';
  const title = edit ? `<input class="sn-in" data-srvin="${esc(s.key)}" maxlength="40" value="${esc(name)}" aria-label="${esc(tr('act.rename'))}" autocomplete="off" spellcheck="false">` : s.key ? `<button type="button" class="sn-nm" data-srvname title="${esc(tr('act.rename'))}">${esc(name)}</button><i></i>` : `<span class="sn-nm">${esc(name)}</span><i></i>`;
  const acts = `${s.on && isLocal && main ? srvLink(main, 'sn-ib', SRV_IC.open, `${name} ${tr('common.open')}`) : ''}${s.on && s.key && !s.self ? `<button type="button" class="sn-ib" data-rowsrv="restart" aria-label="${esc(`${name} ${tr('act.restart')}`)}" title="${esc(tr('act.restart'))}">${SRV_IC.restart}</button>` : ''}${!up && s.key ? `<button type="button" class="sn-ib rm" data-rmsrv aria-label="${esc(tr('srv.removeNamed', { name }))}" title="${esc(tr('srv.removeFromList'))}">${SRV_IC.x}</button>` : ''}`;
  const btn = s.self ? `<span class="sn-tm">${esc(tr('srv.selfScreen'))}</span>` : `<button type="button" class="sn-b" data-rowsrv="${up ? 'stop' : 'start'}">${esc(tr(up ? 'act.stop' : 'act.start'))}</button>`;
  const lines = ports.map(p => `<div class="sn-p">${s.on && isLocal ? srvLink(p, 'sn-no', p) : `<span class="sn-no">${p}</span>`}${portRole(s, p) ? `<span>${esc(srvWord(portRole(s, p)))}</span>` : ''}${!s.on && s.busy ? `<span>${esc(tr('srv.inUse'))}</span>` : ''}`);
  const from = s.temp ? [s.worktree !== name ? s.worktree : '', byWord(s)].filter(Boolean).join(' · ') : '';
  if (from) lines.push(`<div class="sn-p from"><span>${esc(from)}</span>`);
  if (!lines.length && time) lines.push('<div class="sn-p bare">');
  return `<div class="dr srv sn ${s.on ? 'on' : boot ? 'boot' : 'idle'} ${isSrv(s) ? 'sel' : ''}" data-sid="${esc(s.id)}" role="link" tabindex="0" aria-label="${esc(`${name} ${tr(s.on ? 'srv.on' : boot ? 'srv.starting' : 'srv.off')}`)}"><span class="sn-ln" aria-hidden="true"></span>${ports.length > 1 ? SRV_IC.many : ICON.role(s.role, false)}<div class="sn-t">${title}${s.on ? `<span class="pill-st sn-on">${esc(tr('srv.on'))}</span>` : boot ? `<span class="pill-st sn-boot">${esc(tr('srv.starting'))}</span>` : ''}${acts}${btn}</div>${lines.map((l, i) => `${l}${i ? '' : time}</div>`).join('')}</div>`;
}
const srvTree = l => `<div class="sn-list">${l.map(projServer).join('')}</div>`;
function serverTab(l) {
  if (!l) return `<div class="dnote">${esc(tr('common.loading'))}</div>`;
  const on = PICK?.project === PROJECT;
  const mine = l.filter(s => !s.temp), temps = l.filter(s => s.temp);
  const needSearch = mine.length >= 6 || !!SRV_Q;
  const ql = SRV_Q.trim().toLowerCase();
  const filtered = mine.filter(s => (!SRV_ONLY_ON || s.on || s.starting) && (!ql || `${srvName(s)} ${s.cmd ?? ''} ${srvPorts(s).join(' ')}`.toLowerCase().includes(ql)));
  const sorted = [...filtered.filter(s => s.on || s.starting), ...filtered.filter(s => !s.on && !s.starting)];
  const searchBar = needSearch ? `<div class="srv-sbar"><input id="srvQ" type="search" value="${esc(SRV_Q)}" placeholder="${esc(tr('srv.searchPlaceholder'))}" aria-label="${esc(tr('srv.searchPlaceholder'))}"><button type="button" class="srv-ftog${SRV_ONLY_ON ? ' on' : ''}" data-srvonly aria-pressed="${SRV_ONLY_ON}">${esc(tr('srv.onlyOn'))}</button></div>` : '';
  const body = !mine.length
    ? (temps.length || on ? '' : pEmpty('empty.serversTitle'))
    : !filtered.length ? `<div class="dnote">${esc(tr('srv.noMatch'))}</div>`
    : `<div class="sn-root">${SRV_IC.pc}localhost</div>${srvTree(sorted)}`;
  const tempOpen = isFolded('tempopen');
  const tempSec = temps.length ? `<section class="dsec srv-temp${tempOpen ? '' : ' folded'}"><h3><button type="button" class="sectog" data-sec="tempopen" aria-expanded="${tempOpen}">${CHV}<span>${esc(tr('srv.tempSection'))} · ${temps.length}</span></button></h3>${tempOpen ? `${srvTree(temps)}${temps.filter(x => !x.self).length > 1 ? `<div class="srv-tfoot"><button type="button" class="qb stop" data-stopalltemp>${esc(tr('srv.stopAllTemp'))}</button></div>` : ''}` : ''}</section>` : '';
  return `<section class="dsec plist srv-pane">${searchBar}${body}${tempSec}<button type="button" class="padd" data-addsrv aria-expanded="${on}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${on ? 'M6 6l12 12M18 6L6 18' : 'M12 5v14M5 12h14'}"/></svg>${esc(tr(on ? 'common.close' : 'proj.addServer'))}</button>${pickPanel()}</section>`;
}
// 이름을 누르면 그 자리에서 고친다. Enter나 다른 곳을 누르면 저장, Esc는 그만두기. 비우면 원래 이름으로 돌아간다
function editSrv(key) { SRV_EDIT = key; renderDash(); const i = $('#dashList [data-srvin]'); i?.focus({ preventScroll: true }); i?.select(); }
async function saveSrvName(i, ok) {
  const key = i.dataset.srvin; if (SRV_EDIT !== key) return;
  const s = srvList().find(x => x.key === key), label = i.value.trim(); SRV_EDIT = null;
  if (!ok || !s || label === srvName(s)) return renderDash();
  s.label = label || null; renderDash();
  const r = await srvApi(s.project, '/rename', { key, label }); if (r.error) popup(r.error);
  await loadServers();
}
$('#dashList').addEventListener('focusout', e => { if (e.target.matches('[data-srvin]')) saveSrvName(e.target, true); });
$('#dashList').addEventListener('keydown', e => {
  if (!e.target.matches('[data-srvin]') || e.isComposing || !['Enter', 'Escape'].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation(); const row = e.target.closest('.dr'); saveSrvName(e.target, e.key === 'Enter'); if (row.isConnected) row.focus({ preventScroll: true });
});
// 열린 채팅이 없는 워크트리 (lib/worktree.mjs의 idleWorktrees). 채팅 열기를 누르면 새 워크트리를 만들지 않고 그 폴더에서 바로 일하는 채널을 만든다 (create.js의 openNew)
function treeTab(l) {
  if (!l) return `<div class="dnote">${esc(tr('common.loading'))}</div>`;
  const swept = IDLE.get(PROJECT)?.swept ?? [], note = swept.length ? `<p class="wtnote">${esc(tr('wt.swept', { n: swept.length, names: swept.slice(0, 3).map(x => x.branch).join(', ') }))}</p>` : '';
  if (!l.length) return pEmpty('empty.treesTitle') + note;
  return `<section class="dsec plist idle"><ul>${l.map(w => { const name = w.branch ?? tr('wt.detached', { at: w.head }), left = leftWords(w);
    return `<li data-files="${w.files}" data-commits="${w.commits}">${WH.branch}<div><b>${esc(name)}</b><small title="${esc(w.path)}">${left ? `<em>${esc(left)}</em>` : esc(w.path)}</small></div><button type="button" class="qb" data-wtopen="${esc(w.path)}" aria-label="${esc(`${name} · ${tr('wt.open')}`)}">${esc(tr('wt.open'))}</button><button type="button" class="qb stop" data-wtdel="${esc(w.path)}" aria-label="${esc(`${name} · ${tr('act.delete')}`)}">${esc(tr('act.delete'))}</button></li>`; }).join('')}</ul>${note}</section>`;
}
function pickTab(k) { PTAB = k; shown = PAGE; $('#dashBody').scrollTop = 0; renderDash(); $(`#dashList [data-ptab="${k}"]`)?.focus({ preventScroll: true }); }
$('#dashList').addEventListener('click', e => {
  const t = e.target.closest('[data-ptab]'); if (t) return pickTab(t.dataset.ptab);
  const h = e.target.closest('[data-home]'); if (h && PROJECT) return h.dataset.home === 'files' ? openTidy(PROJECT) : goHome(PROJECT, h.dataset.home);
  if (e.target.closest('[data-coach]') && PROJECT) openCoach(PROJECT);
});
$('#dashList').addEventListener('keydown', e => {
  const t = e.target.closest('[data-ptab]'); if (!t || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const l = [...t.parentElement.children]; e.preventDefault(); pickTab(l[(l.indexOf(t) + (e.key === 'ArrowRight' ? 1 : l.length - 1)) % l.length].dataset.ptab);
});

// ---------- 코치 방 ----------
const coachEmpty = p => `<div class="placeholder cempty"><b>${esc(tr('coach.emptyTitle', { project: p }))}</b><span>${esc(tr('coach.emptyDesc'))}</span><div>${['coach.try1', 'coach.try2'].map(k => `<button type="button" data-try="${esc(tr(k))}">${esc(tr(k))}</button>`).join('')}</div></div>`;
// 맡긴 일이 끝났다고 lycao가 알린 말 (lib/relay.mjs). 사용자가 한 말이 아니라서 가운데 한 줄로 두고, 누르면 전문이 펼쳐진다
const coachNote = e => { const [head, ...rest] = e.text.replace(/^\[(?:lycao|duggle)\]\s*/, '').split('\n'), k = `n${e.ts}`; return `<details class="cnote" data-patch="${k}"${openPatch.has(k) ? ' open' : ''}><summary>${esc(head)}</summary><div>${md(rest.join('\n'))}</div></details>`; };
// 코치가 말한 채팅을 누르면 그 채팅이 열린다 (글 속의 [제목](talk:ID), core.js의 md)
function goTalk(id) {
  if (DASHDATA?.sessions?.some(x => x.id === id)) return openAgent(id);
  if (itemOf(id) || DEBATES.rooms.some(x => x.id === id)) return open(id);
  popup(tr('coach.gone'));
}
$('#log').addEventListener('click', e => {
  const t = e.target.closest('[data-talk]'); if (t) return goTalk(t.dataset.talk);
  const s = e.target.closest('[data-try]'); if (s) { input.value = s.dataset.try; input.dispatchEvent(new Event('input')); input.focus(); }
});
$('#roomW').addEventListener('click', e => { const t = e.target.closest('[data-talk]'); if (t) goTalk(t.dataset.talk); });
// 입력칸 위에 있는 것: 남은 작업(아직 안 합친 것이 있는 채팅. 서버가 git으로 본다)과 맡겨 둔 일(어느 채팅이 끝나면 무엇을 하는지). ×는 그만 기다리기 (search.js의 data-wx)
const LEFT = new Map(), LEFT_ROWS = 4; let leftAll = false; // LEFT = 코치 방 → { at, d }
async function loadLeft(id, every = 15000) {
  const had = LEFT.get(id); if (had && Date.now() - had.at < every) return; LEFT.set(id, { at: Date.now(), d: had?.d ?? null });
  const d = await api(`/api/rooms/${encodeURIComponent(id)}/left`).then(r => r.ok ? r.json() : null).catch(() => null); if (!d) return;
  LEFT.set(id, { at: Date.now(), d }); if (current === id && curState?.coach) drawPlan($('#roomW'), lastView?.watches ?? []);
}
setInterval(() => { if (curState?.coach && current && document.visibilityState === 'visible') loadLeft(current); }, 5000);
function leftHtml(d) {
  if (!d?.into) return '';
  const push = d.ahead ? tr('coach.notPushed', { n: d.ahead }) : '';
  if (!d.left.length) return `<p class="cdone${push ? ' some' : ''}">${esc([tr('coach.allIn', { into: d.into }), push].filter(Boolean).join(' · '))}</p>`;
  const cut = leftAll ? d.left : d.left.slice(0, LEFT_ROWS), more = d.left.length - cut.length;
  return `<h2>${esc(tr('coach.leftTitle'))}</h2>${cut.map(x => `<div class="step" data-files="${x.files}" data-commits="${x.commits}"><span>${rowNo(x.id)}<button type="button" class="tlk" data-talk="${esc(x.id)}">${esc(x.title)}</button></span><em>${esc([x.files && tr('wt.files', { n: x.files }), x.commits && tr('wt.commits', { n: x.commits, base: d.into })].filter(Boolean).join(' · '))}</em></div>`).join('')}${more ? `<button type="button" class="cmore" data-leftall>${esc(tr('coach.leftMore', { n: more }))}</button>` : ''}${push ? `<p class="cdone some">${esc(push)}</p>` : ''}`;
}
$('#roomW').addEventListener('click', e => { if (e.target.closest('[data-leftall]')) { leftAll = true; drawPlan($('#roomW'), lastView?.watches ?? []); } });
function drawPlan(box, list) {
  const last = `${current} ${lastView?.history?.at(-1)?.ts}`; if (box.last !== last) { box.last = last; loadLeft(current, 0); }
  const talkBtn = w => `<button type="button" class="tlk" data-talk="${esc(w.subject)}">${esc(itemOf(w.subject)?.title ?? w.title ?? w.subject)}</button>`;
  // stay = 끝나서 결과는 받았고, 그 작업이 머지되기를 기다리는 것 (lib/watch.mjs). 저쪽이 다시 일하면(busy) 다시 끝나기를 기다린다
  const landing = w => w.stay && !w.busy;
  // check = 커밋·머지를 시켜 두고 lycao가 확인하는 것 (lib/commit-ask.mjs)
  const html = leftHtml(LEFT.get(current)?.d) + (list.length ? `<h2>${esc(tr('coach.plan'))}</h2>${list.map(w => `<div class="step" data-w="${esc(w.id)}" data-st="${w.check ? 'doing' : landing(w) ? 'landing' : 'waiting'}"><span>${w.check || landing(w) ? talkBtn(w) : esc(tr('coach.when', { title: '\u0001' })).replace('\u0001', () => talkBtn(w))} ${esc(w.task ?? '')}</span><em>${esc(tr(w.check ? 'coach.doing' : landing(w) ? 'coach.landing' : 'coach.waiting'))}</em><button type="button" class="x" data-wx aria-label="${esc(tr('watch.cancel'))}" title="${esc(tr('watch.cancel'))}">${qIcon('M6 6l12 12M18 6L6 18')}</button></div>`).join('')}` : '');
  box.classList.add('cplan'); if (box.drawn === html) return; box.drawn = html; box.innerHTML = html; box.hidden = !html;
}
