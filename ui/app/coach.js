// ---------- 프로젝트 화면: 코치와 탭(채팅 · 서버 · 워크트리) ----------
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
// 지금 상태 한 줄: 내가 할 것이 먼저다
function coachSay(p) {
  const c = coachOf(p), l = talksOf(DASHDATA, p).filter(x => !x.archived), ask = l.filter(x => asked(x.id) || x.asking || x.source && x.status !== 'working' && ['blocked', 'waiting'].includes(x.state)).length, fresh = l.filter(isNew).length, busy = l.filter(x => x.status === 'working').length;
  return c?.status === 'working' ? tr('coach.sayBusy') : c?.unseen && c.reply?.text ? c.reply.text : ask ? tr('coach.sayAsk', { n: ask }) : c?.waits ? tr('coach.sayWait', { n: c.waits }) : fresh ? tr('coach.sayNew', { n: fresh }) : busy ? tr('coach.sayWork', { n: busy }) : tr('coach.sayIdle');
}
const coachRow = p => { const c = coachOf(p); return `<button type="button" class="crow${c && c.id === current ? ' sel' : ''}${c?.unseen ? ' unseen' : ''}" data-coach><span class="cface">${COACH_SVG}</span><span class="ct"><b>${esc(tr('coach.title'))}</b><span>${esc(coachSay(p))}</span></span></button>`; };

let PTAB = 'chat'; const NUM = new Map(); // NUM = 채팅 id → 보이는 번호. 코치에게 "2번"이라고 하면 이 번호다
const projTalks = p => { const l = talksOf(DASHDATA, p), d = x => !!x.kind && !x.source; return [l.filter(x => !d(x)), l.filter(d)]; };
const rowNo = id => inProject() && NUM.has(id) ? `<span class="no">${NUM.get(id)}</span>` : '';
const pEmpty = (a, b = '') => `<div class="dempty"><b>${esc(tr(a))}</b>${b ? esc(tr(b)) : ''}</div>`;
function projectHtml(d) {
  const [chats, debates] = projTalks(PROJECT), srv = SRV.project === PROJECT ? SRV.list : null, idle = IDLE.get(PROJECT)?.list ?? null;
  NUM.clear(); [...chats, ...debates].forEach((x, i) => NUM.set(x.id, i + 1));
  const tabs = [['chat', 'proj.chats', chats.length + debates.length], ['server', 'proj.servers', srv?.length], ['tree', 'proj.trees', idle?.length]]
    .map(([k, key, n]) => `<button type="button" role="tab" data-ptab="${k}" aria-selected="${PTAB === k}" tabindex="${PTAB === k ? 0 : -1}">${esc(tr(key))}<span>${n ?? ''}</span></button>`).join('');
  return `<div class="phead">${coachRow(PROJECT)}<div class="ptabs" role="tablist">${tabs}</div></div>${PTAB === 'server' ? serverTab(srv) : PTAB === 'tree' ? treeTab(idle) : chatTab(d, chats, debates)}`;
}
function chatTab(d, chats, debates) {
  if (!chats.length && !debates.length) return pEmpty('empty.talksTitle', 'empty.talksDesc');
  const rows = l => `${l.slice(0, shown).map(rowOf).join('')}${moreBtn(l)}`, f = isFolded('debate');
  return (d.orders?.[PROJECT] ? `<div class="pbar"><button type="button" class="btn ghost sm" data-byrecent>${esc(tr('proj.byRecent'))}</button></div>` : '') + (chats.length ? `<section class="dsec talks">${rows(chats)}</section>` : '')
    + (debates.length ? `<section class="dsec talks${f ? ' folded' : ''}"><h3><button type="button" class="sectog" data-sec="debate" aria-expanded="${!f}">${CHV}<span>${esc(tr('proj.debates'))} · ${debates.length}</span></button></h3>${f ? '' : rows(debates)}</section>` : '');
}
function serverTab(l) {
  if (!l) return `<div class="dnote">${esc(tr('common.loading'))}</div>`;
  const on = PICK?.project === PROJECT;
  return `<section class="dsec plist">${l.map(serverRow).join('') || (on ? '' : pEmpty('empty.serversTitle'))}<button type="button" class="padd" data-addsrv aria-expanded="${on}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>${esc(tr('proj.addServer'))}</button>${pickPanel()}</section>`;
}
// 가려내는 데 필요한 주소가 먼저다
function projServer(s) {
  const up = s.on || s.starting, name = srvName(s), raw = srvRaw(s), addr = s.on ? s.ports.map(p => `localhost:${p}`).join(' ') : '';
  const sub = [addr ? name : '', s.role && srvWord(s.role) !== name ? srvWord(s.role) : '', raw && raw !== name ? raw : '', s.starting ? tr('srv.starting') : s.on ? addr ? '' : tr('srv.on') : s.busy ? tr('srv.portBusy', { port: s.port }) : [tr('srv.off'), s.port && tr('srv.portNum', { port: s.port })].filter(Boolean).join(' · '), srvWord(s.tag), s.on && s.since ? dur(s.since) === tr('time.now') ? dur(s.since) : tr('srv.upFor', { dur: dur(s.since) }) : '', s.on ? byWord(s) : ''].filter(Boolean).join(' · ');
  return `<div class="dr srv two ${s.on ? 'on' : 'idle'} ${isSrv(s) ? 'sel' : ''}" data-sid="${esc(s.id)}" role="link" tabindex="0">${ICON.role(s.role, s.on)}<div class="sl"><span class="nm"><span class="ad">${esc(addr || name)}</span><span class="meta" title="${esc(sub)}">${esc(sub)}</span></span>${s.key && !up ? `<button type="button" class="off" data-rmsrv aria-label="${esc(tr('srv.removeNamed', { name }))}" title="${esc(tr('srv.removeFromList'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}${s.self ? '' : `<button type="button" class="qb" data-rowsrv="${up ? 'stop' : 'start'}">${esc(tr(up ? 'act.stop' : 'act.start'))}</button>`}</div></div>`;
}
// 열린 채팅이 없는 워크트리 (lib/worktree.mjs의 idleWorktrees). 채팅 열기를 누르면 새 워크트리를 만들지 않고 그 폴더에서 바로 일하는 채널을 만든다 (create.js의 openNew)
function treeTab(l) {
  if (!l) return `<div class="dnote">${esc(tr('common.loading'))}</div>`;
  if (!l.length) return pEmpty('empty.treesTitle');
  return `<section class="dsec plist idle"><ul>${l.map(w => { const name = w.branch ?? tr('wt.detached', { at: w.head }), left = [w.files && tr('wt.files', { n: w.files }), w.commits && tr('wt.commits', { n: w.commits, base: w.base })].filter(Boolean).join(' · ');
    return `<li>${WH.branch}<div><b>${esc(name)}</b><small title="${esc(w.path)}">${left ? `<em>${esc(left)}</em>` : esc(w.path)}</small></div><button type="button" class="qb" data-wtopen="${esc(w.path)}" aria-label="${esc(`${name} · ${tr('wt.open')}`)}">${esc(tr('wt.open'))}</button></li>`; }).join('')}</ul></section>`;
}
function pickTab(k) { PTAB = k; shown = PAGE; $('#dashBody').scrollTop = 0; renderDash(); $(`#dashList [data-ptab="${k}"]`)?.focus({ preventScroll: true }); }
$('#dashList').addEventListener('click', e => {
  const t = e.target.closest('[data-ptab]'); if (t) return pickTab(t.dataset.ptab);
  if (e.target.closest('[data-coach]') && PROJECT) openCoach(PROJECT);
});
$('#dashList').addEventListener('keydown', e => {
  const t = e.target.closest('[data-ptab]'); if (!t || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const l = [...t.parentElement.children]; e.preventDefault(); pickTab(l[(l.indexOf(t) + (e.key === 'ArrowRight' ? 1 : l.length - 1)) % l.length].dataset.ptab);
});

// ---------- 코치 방 ----------
const coachEmpty = p => `<div class="placeholder cempty"><b>${esc(tr('coach.emptyTitle', { project: p }))}</b><span>${esc(tr('coach.emptyDesc'))}</span><div>${['coach.try1', 'coach.try2'].map(k => `<button type="button" data-try="${esc(tr(k))}">${esc(tr(k))}</button>`).join('')}</div></div>`;
// 맡긴 일이 끝났다고 duggle이 알린 말 (lib/relay.mjs). 사용자가 한 말이 아니라서 가운데 한 줄로 두고, 누르면 전문이 펼쳐진다
const coachNote = e => { const [head, ...rest] = e.text.replace(/^\[duggle\]\s*/, '').split('\n'), k = `n${e.ts}`; return `<details class="cnote" data-patch="${k}"${openPatch.has(k) ? ' open' : ''}><summary>${esc(head)}</summary><div>${md(rest.join('\n'))}</div></details>`; };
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
// 맡겨 둔 일: 어느 채팅이 끝나면 무엇을 하는지. ×는 그만 기다리기 (search.js의 data-wx)
function drawPlan(box, list) {
  const html = list.length ? `<h2>${esc(tr('coach.plan'))}</h2>${list.map(w => `<div class="step" data-w="${esc(w.id)}"><span>${esc(tr('coach.when', { title: '\u0001' })).replace('\u0001', () => `<button type="button" class="tlk" data-talk="${esc(w.subject)}">${esc(itemOf(w.subject)?.title ?? w.title ?? w.subject)}</button>`)} ${esc(w.task ?? '')}</span><em>${esc(tr('coach.waiting'))}</em><button type="button" class="x" data-wx aria-label="${esc(tr('watch.cancel'))}" title="${esc(tr('watch.cancel'))}">${qIcon('M6 6l12 12M18 6L6 18')}</button></div>`).join('')}` : '';
  box.classList.add('cplan'); if (box.drawn === html) return; box.drawn = html; box.innerHTML = html; box.hidden = !html;
}
