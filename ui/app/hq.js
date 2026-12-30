const screen = s => { document.body.dataset.screen = s; }; // 폰: 메뉴 → 목록 → 오른쪽
$('#hqBack').onclick = () => screen('list');
$('#listBack').onclick = () => screen('nav');
for (const id of ['#srvBack', '#newBack']) $(id).onclick = () => { if (inHq()) showDash(); screen('list'); };
// 목록으로 나오면 대화를 닫은 것이다. 열어 둔 채로 두면 그 뒤에 온 답까지 본 것이 된다
for (const id of ['#back', '#agentBack']) $(id).onclick = () => { showDash(); screen('list'); };

// ---------- 브리핑: 왼쪽은 프로젝트로 묶은 채팅, 오른쪽은 감독과의 대화 하나 ----------
// 정하실 것이 감독과의 대화에 차례로 놓이고, 답하면 그 자리에 내 말이 붙는다. 여러 곳에 시킬 때는 같은 입력칸에 번호로 쓴다 (dispatch.js)
const inHq = () => FILTER === 'hq' && !PROJECT;
const itemsById = () => new Map([...rooms(DASHDATA), ...(DASHDATA.sessions ?? [])].map(x => [x.id, x]));
// 프로젝트마다 보일 대화와, 한참 답장하지 않아 접어 둘 대화. 열어 보기만 한 것은 자리가 그대로고, 말을 걸거나 새 답이 오면 활동 중으로 올라간다
const staleOpen = new Set((() => { try { const a = JSON.parse(localStorage.getItem('dugout:hqstale') || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } })());
function toggleHqStale(name) { staleOpen.has(name) ? staleOpen.delete(name) : staleOpen.add(name); try { localStorage.setItem('dugout:hqstale', JSON.stringify([...staleOpen].slice(-200))); } catch {} renderDash(); document.querySelector(`[data-hqstale="${CSS.escape(name)}"]`)?.focus({ preventScroll: true }); }
const talkGroup = (t, by) => { const x = by.get(t.id); return x ? actGroupOf(x) : t.status === 'working' ? 'working' : 'waiting'; };
// 브리핑에는 활동 중인 채팅만 나온다(live는 서버가 정한다. lib/hq.mjs). 대기 중인 것까지 볼지는 설정에서 고르고, 켰을 때만 골라 보는 칸이 나온다. 찾을 때는 대기 중인 것도 찾는다
const restOn = () => !!TIMES().rest, inBrief = t => restOn() || t.live;
function splitTalks(r, by, find) {
  const l = r.talks.filter(t => restOn() ? inView(hqFilter, talkGroup(t, by)) : find || t.live), old = t => talkGroup(t, by) === 'stale'; // 순서는 hqRows가 정했다
  return { live: l.filter(t => !old(t)), stale: l.filter(old) };
}
const talkRank = by => t => ACT_ORDER.indexOf(talkGroup(t, by));
// 프로젝트의 글자(A, B …)는 왼쪽 순서의 자리다. 지시를 쓰는 동안에는 순서가 바뀌어도 쓸 때의 글자를 그대로 둔다. 채팅의 번호는 서버가 매긴다 (lib/numbers.mjs)
const letterOf = n => (n > 26 ? letterOf(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
let SEATS = null; // 프로젝트 → 자리
const hqRows = () => {
  const rows = DASHDATA?.hq ?? [], rank = talkRank(DASHDATA ? itemsById() : new Map());
  if (SEATS) { let max = Math.max(0, ...SEATS.values()); for (const r of rows) if (r.n && !SEATS.has(r.name)) SEATS.set(r.name, ++max); }
  return rows.map(r => ({ ...r, n: r.n && SEATS ? SEATS.get(r.name) : r.n, talks: [...r.talks].sort((a, b) => rank(a) - rank(b)) })).sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9)); // 칸 안에서는 서버가 정한 순서(허락 → 질문 → 머지 → 나머지) 그대로다
};
const syncSeats = () => { const busy = !!cmdIn.value.trim() || !!PLAN; if (busy && !SEATS) SEATS = new Map(hqRows().filter(r => r.n).map(r => [r.name, r.n])); else if (!busy && SEATS) { SEATS = null; renderHq(); } };
// 정하실 것: AI가 허락·답·머지를 기다리는 채팅과, 감독이 보내기 전에 물어 둔 것. 왼쪽에 나오는 채팅만 넣고, 한참 답장하지 않아 접어 둔 것은 뺀다. 답을 쓰고 있는 채팅은 그사이 대기 중이 돼도 남긴다
const SETTLED = new Set(); // 방금 답한 것. 그 AI가 일을 시작하기 전까지 다시 묻지 않게
function decisions(by = itemsById()) {
  // 제안한 뒤에 그 채팅에 새 말이 왔으면 지난 제안이다 (보내려 해도 서버가 막는다)
  const last = new Map((DASHDATA?.hq ?? []).flatMap(r => r.talks.map(t => [t.id, t.at]))), held = (DASHDATA?.jobs ?? []).filter(j => j.status === 'held' && !ignored(j.target.id, j.project) && !(last.get(j.target.id) > j.at)), left = new Map(held.map(j => [j.target.id, j]));
  const keyOf = t => `t:${t.id}:${t.perm?.id ?? t.at}`, answered = t => SETTLED.has(keyOf(t)) || t.status !== 'blocked' && (DASHDATA?.hqLog ?? []).some(e => e.id === t.id && e.at > t.at);
  const asks = (DASHDATA?.hq ?? []).flatMap(r => r.talks.filter(t => by.has(t.id) && !answered(t) && (t.status === 'blocked' || left.has(t.id) || t.status !== 'working' && (t.ask || t.mergeAsk || t.draft || t.status === 'merge') && (PICKED === t.id || (inBrief(t) || left.has(t.id)) && talkGroup(t, by) !== 'stale'))).map(t => { const job = left.get(t.id); left.delete(t.id); return { key: keyOf(t), at: t.at, t, x: by.get(t.id), project: r.name, job }; }));
  return [...asks, ...[...left.values()].map(j => ({ key: `h:${j.id}`, at: j.at, t: { id: j.target.id, kind: j.target.kind, title: j.target.title, agents: [], canReply: false }, x: by.get(j.target.id), project: j.project, job: j }))].sort((a, b) => a.at - b.at);
}
const hqTodo = () => DASHDATA ? decisions().length : 0; // 왼쪽 메뉴의 수
// 감독이 맡은 일: 보는 중 → 보냄(보고) | 보류(사용자가 정함) | 못 함
// 입력칸 아래에서 고른 것: '' = 원문 그대로(AI 안 씀), 등록한 모델의 id = 그 AI가 판단해서. 처음은 그대로
// 0.4까지는 'sonnet'처럼 저장했다
let HOW = ''; try { const v = localStorage.getItem('dugout:how') ?? ''; HOW = !v || v.includes(':') ? v : v === 'codex' ? 'codex:' : `claude:${v}`; } catch {}
const JOBERR = new Map(); // 누른 버튼의 오류
// 감독이 쓴 모델·시간·토큰: "sonnet 5.5 · 12초 · 입력 8.1천 · 출력 320"
const jobCost = j => [j.usage?.model?.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2'), j.took ? tookText(j.took) : '', j.usage ? usageText(j.usage) : ''].filter(Boolean).join(' · ');
// 감독이 스스로 읽는 중이거나, 읽고도 시킬 것이 없던 것. 볼 것이 없어 대화에 올리지 않는다. 사용자가 맡긴 일과 [점검]을 눌러 본 것(asked)은 늘 올린다
const quietJob = j => j.auto && !j.asked && !j.merged && (j.status === 'working' || j.status === 'sent' && !j.reply);
// 감독이 한 일 하나. 보류한 것은 정하실 것에 들어간다
function jobCard(j) {
  const word = {
    working: tr('mgr.jobWorking'),
    sent: j.merged ? (j.mine ? tr('mgr.jobMergedMine') : tr('mgr.jobMergedAuto')) : !j.reply ? tr('mgr.jobDoneNoReply') : j.mine ? tr('mgr.jobSentMine') : j.auto ? tr(j.queued ? 'mgr.jobAutoQueued' : 'mgr.jobAutoSent') : tr(`mgr.job${{ asis: 'Asis', polish: 'Polish' }[j.how] ?? 'Draft'}${j.queued ? 'Queued' : 'Sent'}`),
    failed: tr('mgr.jobFailed'),
  }[j.status];
  return `<div class="job ${j.status}"><p>${talkLink(j.target.id, j.target.title)} · ${esc(word)}</p>${j.status === 'working' ? `<p>“${esc(j.ask)}”</p>` : j.report ? `<p>${esc(j.report)}</p>` : ''}${j.reply ? `<p class="jr">${esc(tr('act.sentReply'))}: ${esc(j.reply)}</p>` : ''}
    ${JOBERR.has(j.id) ? `<p class="err-text" role="alert">${esc(JOBERR.get(j.id))}</p>` : ''}${jobCost(j) ? `<div class="jc">${esc(jobCost(j))}</div>` : ''}${j.status === 'working' ? '' : `<div class="hfa"><button type="button" class="btn ghost sm" data-job="${esc(j.id)}" data-op="drop">${esc(tr('act.confirm'))}</button></div>`}</div>`;
}
// 감독이 지금 무엇을 하는지 한 줄: 읽는 중 · 점검함(시킬 일 없음 / 새 답 없음) · 점검 실패 · 꺼짐. 말이 없으면 고장인지 알 수 없으므로 늘 보인다 (감독 제목 옆과 왼쪽 감독 칸)
//   why = 읽고도 시킬 일이 없던 것. 누르면 그렇게 본 까닭이 펼쳐진다
function mgrNow() {
  const m = DASHDATA?.manager; if (!m) return { text: '' }; if (!m.enabled) return { text: tr('mgr.mode.off') };
  const at = new Map((DASHDATA.hq ?? []).flatMap(r => r.talks).filter(t => t.listed).map(t => [t.id, t.at])), auto = (DASHDATA.jobs ?? []).filter(j => j.auto), nos = l => l.map(j => noOf(j.target.id)).filter(Boolean).sort((a, b) => a - b).join('·');
  if (m.error) return { bad: true, text: tr('mgr.now.fail', { why: m.error }) };
  const work = auto.filter(j => j.status === 'working'); if (work.length) return { busy: true, text: tr('mgr.now.reading', { no: nos(work), t: clockText(Date.now() - Math.min(...work.map(j => j.at))) }) };
  const last = auto.filter(j => at.get(j.target.id) <= (j.talkAt ?? j.at) && !j.skipped), why = last.find(j => j.status === 'failed')?.report; if (why) return { bad: true, text: tr('mgr.now.fail', { why }) };
  if (!m.lastTick) return { text: tr('mgr.now.first') };
  const none = last.filter(j => j.status === 'sent' && !j.reply && !j.merged), t = ago(m.lastTick);
  return none.length ? { why: none, text: tr('mgr.now.none', { ago: t, no: nos(none) }) } : { text: tr(last.length ? 'mgr.now.checked' : 'mgr.now.noNew', { ago: t }) };
}
let mgrWhyOn = false;
const nowHtml = n => `${n.busy ? '<i class="spin" aria-hidden="true"></i>' : ''}${esc(n.text)}`;
function drawNow() {
  const n = mgrNow(), b = $('#mgrNow'), box = $('#mgrWhy'); const more = !!n.why || !!n.bad; mgrWhyOn &&= more; const html = nowHtml(n) + (more ? CHV : ''); // 실패한 까닭이 길면 폰에서 잘리므로 눌러서 다 본다
  b.hidden = !n.text; b.disabled = !more; b.className = `mgrnow${n.busy ? ' busy' : ''}${n.bad ? ' bad' : ''}`; b.title = n.bad ? n.text : ''; b.setAttribute('aria-expanded', String(mgrWhyOn)); if (b.innerHTML !== html) b.innerHTML = html;
  const why = !mgrWhyOn ? '' : n.bad ? `<div class="err-text">${esc(n.text)}</div>` : n.why.map(j => `<div>${talkLink(j.target.id, j.target.title)}<p>${esc(j.report ?? '')}</p>${jobCost(j) ? `<div class="jc">${esc(jobCost(j))}</div>` : ''}</div>`).join(''); box.hidden = !why; syncHtml(box, why);
  const left = $('#mgrRow .mgrnow'); if (left) { left.className = b.className; if (left.innerHTML !== nowHtml(n)) left.innerHTML = nowHtml(n); }
}
$('#mgrNow').onclick = () => { mgrWhyOn = !mgrWhyOn; drawNow(); };
$('#mgrWhy').addEventListener('click', e => { const b = e.target.closest('[data-talk]'); if (b) goTalk(b.dataset.talk); });
setInterval(() => { if (document.visibilityState === 'visible' && inHq() && DASHDATA?.jobs?.some(j => j.auto && j.status === 'working')) drawNow(); }, 1000); // 읽는 중의 초
let mgrTicking = false, hqFilter = 'all', hqQuery = '';
const MGR_DESC = {
  off: 'mgr.desc.off',
  approve: 'mgr.desc.approve',
  semi: 'mgr.desc.semi',
  full: 'mgr.desc.full',
};
// 자율: 켜면 감독이 스스로 답하거나 시킨다 (lib/manager.mjs). 꺼져 있어도 여러 곳에 시키는 것과 정하실 것은 그대로 된다
function renderMgr() {
  const m = DASHDATA?.manager ?? { mode: 'off', maxTurns: 3, allow: [], projects: [] }, mode = MGR_DESC[m.mode] ? m.mode : (m.enabled ? 'semi' : 'off');
  $('#mgrShow').textContent = tr('mgr.auto', { mode: tr(`mgr.mode.${mode}`) });
  $('#mgrMdl').textContent = `${m.who || '—'} · ${m.maxTurns ?? 3}x`;
  for (const b of document.querySelectorAll('#mgrSeg [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('#mgrDesc').textContent = tr(MGR_DESC[mode]);
  $('#mgrTickBtn').disabled = mgrTicking; $('#mgrTickBtn').textContent = mgrTicking ? '…' : tr('mgr.tick');
}
function mgrMenu(on) { $('#mgrMenu').hidden = !on; $('#mgrShow').setAttribute('aria-expanded', String(on)); }
$('#mgrShow').onclick = () => mgrMenu($('#mgrMenu').hidden);
document.addEventListener('pointerdown', e => { if (!$('#mgrMenu').hidden && !e.target.closest('.mgrwrap')) mgrMenu(false); });
$('.mgrwrap').addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#mgrMenu').hidden) { e.stopPropagation(); mgrMenu(false); $('#mgrShow').focus(); } });
let mgrOpening = false, mgrGuide = null; // 설정 창을 열 때 받은 감독 프롬프트 { locale, text, default, custom, outdated, max }
function syncMgrGuide() {
  const same = $('#mgrForm').guide.value.trim() === mgrGuide.default;
  $('#mgrGuideTag').textContent = same ? tr('mgr.guideDefault') : tr('mgr.guideCustom');
  $('#mgrGuideReset').disabled = same;
  $('#mgrGuideOld').hidden = same || !mgrGuide.outdated;
}
let mgrPick = { id: null, name: '' }; // 고른 감독 모델. 저장을 눌러야 바뀐다
$('#mgrBy').onclick = e => openFnPick(e.currentTarget, mgrPick.id, true, async (id, name) => { mgrPick = { id, name }; $('#mgrBy').innerHTML = fnFace(id, true); return ''; });
async function openMgrDlg() {
  if (mgrOpening || $('#mgrDlg').open) return;
  mgrOpening = true;
  const [now] = await Promise.all([api('/api/manager').then(r => r.json()).then(r => r.guide ? r : null).catch(() => null), loadMine()]);
  mgrOpening = false; mgrGuide = now?.guide ?? null;
  $('#mgrGuide').hidden = !mgrGuide; $('#mgrGuide').open = !!mgrGuide?.outdated;
  if (mgrGuide) { $('#mgrForm').guide.maxLength = mgrGuide.max; $('#mgrForm').guide.value = mgrGuide.text; syncMgrGuide(); }
  const m = now ?? DASHDATA?.manager ?? { mode: 'off', policy: '', projects: [], allow: [], maxTurns: 3 };
  const f = $('#mgrForm');
  f.mode.value = MGR_DESC[m.mode] ? m.mode : (m.enabled ? 'semi' : 'off');
  mgrPick = { id: MINE.fns.manager ?? null, name: '' }; $('#mgrBy').innerHTML = fnFace(mgrPick.id, true);
  f.maxTurns.value = m.maxTurns ?? 3;
  f.policy.value = m.policy ?? '';
  for (const el of f.querySelectorAll('input[name="allow"]')) el.checked = (m.allow ?? []).includes(el.value);
  const allP = [...new Set([...(DASHDATA?.order ?? []), ...(m.projects ?? [])])];
  $('#mgrProjects').innerHTML = allP.length
    ? allP.map(p => `<label><input type="checkbox" name="projects" value="${esc(p)}" ${(m.projects ?? []).includes(p) ? 'checked' : ''}>${esc(p)}</label>`).join('')
    : `<span class="mgr-note">${esc(tr('mgr.noProjects'))}</span>`;
  $('#mgrErr').textContent = '';
  $('#mgrDlg').showModal();
}
$('#hqMgr').onclick = () => { mgrMenu(false); openMgrDlg(); };
$('#mgrClose').onclick = () => $('#mgrDlg').close();
$('#mgrDlg').addEventListener('click', e => { if (e.target === $('#mgrDlg')) $('#mgrDlg').close(); });
$('#mgrSeg').onclick = async e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  await api('/api/manager', { json: { mode: b.dataset.mode } });
  await refresh();
};
$('#mgrTickBtn').onclick = async () => {
  if (mgrTicking) return;
  mgrTicking = true; renderMgr();
  await api('/api/manager/tick', { method: 'POST' }).catch(() => {});
  mgrTicking = false;
  await refresh();
};
$('#mgrForm').addEventListener('click', e => {
  const p = e.target.closest('[data-preset]');
  if (p) { $('#mgrForm').policy.value = tr(p.dataset.preset); $('#mgrForm').policy.focus(); }
});
$('#mgrForm').guide.oninput = syncMgrGuide;
$('#mgrGuideReset').onclick = () => { $('#mgrForm').guide.value = mgrGuide.default; syncMgrGuide(); };
$('#mgrForm').onsubmit = async e => {
  e.preventDefault();
  const f = $('#mgrForm');
  $('#mgrSave').disabled = true; $('#mgrErr').textContent = '';
  const body = {
    mode: f.mode.value,
    maxTurns: Number(f.maxTurns.value) || 3,
    policy: f.policy.value,
    ...(mgrGuide && f.guide.value !== mgrGuide.text ? { guide: f.guide.value, guideLocale: mgrGuide.locale } : {}),
    allow: [...f.querySelectorAll('input[name="allow"]:checked')].map(x => x.value),
    projects: [...f.querySelectorAll('input[name="projects"]:checked')].map(x => x.value),
  };
  // 감독 모델은 설정 창의 기능별 모델과 같은 값이다
  if (mgrPick.id !== (MINE.fns.manager ?? null) && !await editMine({ op: 'fn', fn: 'manager', ...mgrPick })) { $('#mgrSave').disabled = false; $('#mgrErr').textContent = setErr; return; }
  const r = await api('/api/manager', { json: body }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  $('#mgrSave').disabled = false;
  if (r.error) { $('#mgrErr').textContent = r.error; return; }
  $('#mgrDlg').close();
  await refresh();
};
$('#hqFilter').onclick = e => {
  const b = e.target.closest('[data-hf]'); if (!b) return;
  hqFilter = b.dataset.hf; $('#dashBody').scrollTop = 0; renderDash(); $(`#hqFilter [data-hf="${hqFilter}"]`).focus();
};
let hqSaid = null; const hqWord = () => { const q = hqQuery.trim(); return /^(\d+|[a-z]{1,2})$/i.test(q) ? '' : q; }; // 번호만 친 것은 대화 내용에서 찾지 않는다
$('#hqQ').oninput = e => { hqQuery = e.target.value; renderDash(); clearTimeout(hqSaid); if (hqWord()) hqSaid = setTimeout(() => findSaid(hqWord()), 200); };
let quietAll = false;
function renderHq() {
  const allRows = hqRows(), by = itemsById(), asks = decisions(by); renderMgr();
  const q = hqQuery.trim().toLowerCase(), has = v => String(v ?? '').toLowerCase().includes(q), isNo = /^(\d+|[a-z]{1,2})$/.test(q), hit = t => /^\d+$/.test(q) && noOf(t.id) === Number(q);
  // 번호만 쓰면 그 채팅, 글자면 그 프로젝트가 나온다. 이름에 든 것도 함께 찾는다
  const rows = allRows.map(r => { const s = splitTalks(r, by, q), all = !q || has(r.name) || isNo && r.n && letterOf(r.n).toLowerCase() === q, keep = t => all || hit(t) || has(t.title) || has(t.line); return { ...r, live: s.live.filter(keep), stale: s.stale.filter(keep), all }; });
  const busy = [...rows.filter(r => r.live.length), ...rows.filter(r => !r.live.length && r.stale.length)], quiet = hqFilter === 'all' || !restOn() ? rows.filter(r => r.n && r.all && !r.live.length && !r.stale.length) : [];
  const all = allRows.flatMap(r => r.talks).map(t => by.get(t.id)).filter(Boolean), count = k => all.filter(x => inView(k, actGroupOf(x))).length;
  $('#hqFilter').hidden = !restOn();
  for (const b of $('#hqFilter').children) { const k = b.dataset.hf, n = String(count(k)); b.setAttribute('aria-selected', k === hqFilter); b.tabIndex = k === hqFilter ? 0 : -1; if (b.lastChild.textContent !== n) b.lastChild.textContent = n; }
  const nw = all.filter(x => x.status === 'working').length, sum = asks.length ? tr('hq.sumNeed', { n: asks.length }) : tr('hq.sumNone');
  $('#hqSum').textContent = asks.length ? sum : ''; $('#hqBrief').disabled = !allRows.some(r => r.talks.length);
  setHead(tr('hq.title'), ''); $('#projNew').hidden = true; $('#actSeg').hidden = true;
  $('#mgrRow').innerHTML = `<button type="button" class="crow${current || currentAgent ? '' : ' sel'}" data-mgr><span class="cface mgr">${MGR_SVG}</span><span class="ct"><b>${esc(tr('mgr.title'))}</b><span>${esc([sum, nw && tr('hq.sumWorking', { n: nw })].filter(Boolean).join(' · '))}</span><span class="mgrnow"></span></span></button>`; drawNow();
  // 진행 중과 같은 줄을 쓴다. 미리보기는 묻는 말이나 요약이 정리한 말이 먼저다
  const lined = (x, t) => x.reply && t.line && t.status !== 'working' && t.status !== 'blocked' ? { ...x, reply: { ...x.reply, text: t.line } } : x, row = t => by.has(t.id) ? `<div class="hqr">${rowOf(lined(by.get(t.id), t))}${ignBtn('chat', t.id)}</div>` : '';
  const old = r => { const open = staleOpen.has(r.name ?? '') || !!q; return r.stale.length ? `<div class="dsec stale${open ? '' : ' folded'}"><h3><button type="button" class="sectog" data-hqstale="${esc(r.name ?? '')}" aria-expanded="${open}" title="${esc(tr('wait.staleNote', { n: TIMES().stale }))}">${CHV}<span>${esc(tr('wait.stale'))} · ${r.stale.length}</span></button></h3>${open ? r.stale.map(row).join('') : ''}</div>` : ''; };
  const plug = r => r.servers.length ? `<span class="sv" title="${esc(`${tr('srv.isOn')} · ${r.servers.join(', ')}`)}">${ICON.plug(true)}</span>` : '';
  const name = r => r.n ? `<button type="button" class="hqh" data-n="${letterOf(r.n)}" title="${esc(tr('hq.newIn', { name: r.name }))}"><b>${letterOf(r.n)}</b><span>${esc(r.name)}</span>${plug(r)}</button>` : `<div class="hqh"><span>${esc(tr('hq.noProject'))}</span></div>`;
  const said = hqWord() && SAID.q === hqWord() ? saidHtml() : '';
  const html = (busy.map(r => `<section class="hqg">${r.n ? `<div class="hqr">${name(r)}${ignBtn('proj', r.name)}</div>` : name(r)}${r.live.map(row).join('')}${old(r)}</section>`).join('') || (q ? said && SAID.items.length ? '' : `<div class="dempty"><b>${esc(tr('list.notFoundTitle'))}</b></div>` : all.length && !restOn() ? `<div class="dempty"><b>${esc(tr('hq.emptyLive'))}</b>${esc(tr('hq.emptyLiveDesc'))}</div>` : quiet.length ? '' : `<div class="dempty"><b>${esc(tr('hq.emptyTitle'))}</b>${esc(tr('hq.emptyDesc'))}</div>`))
    + (quiet.length ? `<div class="hqq"><div>${quiet.slice(0, quietAll ? 1e9 : 24).map(r => `<button type="button" data-n="${letterOf(r.n)}" title="${esc(tr('hq.newIn', { name: r.name }))}"><b>${letterOf(r.n)}</b>${esc(r.name)}${r.servers.length ? ICON.plug(true) : ''}</button>`).join('')}${quiet.length > 24 && !quietAll ? `<button type="button" data-quiet>${esc(tr('hq.quietMore', { n: quiet.length - 24 }))}</button>` : ''}</div></div>` : '') + (ignCount() && !q ? `<button type="button" class="ignc" data-ignset>${esc(tr('ign.count', { n: ignCount() }))}</button>` : '') + said;
  const list = $('#dashList'), first = !lastDashHtml, top = $('#dashBody').scrollTop;
  if (html !== lastDashHtml && !list.querySelector('.armed, .aerr:not(:empty), .acts button:disabled')) { syncHtml(list, lastDashHtml = html); $('#dashBody').scrollTop = top; if (first) list.querySelector('.dr.sel')?.scrollIntoView({ block: 'center' }); }
  renderFeed(asks);
}

// ---------- 감독과의 대화 ----------
const MGR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4.5" width="14" height="16.5" rx="2"/><path d="M9 4.5a3 3 0 0 1 6 0V6H9z"/><path d="M8.8 12.2l2 2 4.4-4.4"/></svg>';
// FEED = 보고 있는 동안의 순서. 새로 온 것은 맨 아래에 붙고, 있던 것은 자리를 옮기지 않는다. 다른 곳에 갔다 오면 새로 정한다 (지난 기록 → 정하실 것, 오래된 것부터)
let FEED = null, PICKED = null; // PICKED = 답할 채팅 (입력칸이 이 채팅에게 간다)
const LASTS = new Map(), FBUSY = new Set(), FERR = new Map(); // 채팅 → { at, text } 마지막 답 전문, 처리하는 중인 것, 실패한 까닭
const talkLink = (id, title, cls = 'tlk') => `<button type="button" class="${cls}" data-talk="${esc(id)}">${noOf(id) ? `<span class="no">${noOf(id)}</span> ` : ''}${esc(itemOf(id)?.title ?? title ?? id)}</button>`;
const feedMsg = (key, faceHtml, name, sub, body, cls = '') => `<div class="m ${cls}" data-id="${esc(key)}"><div class="gut">${faceHtml}</div><div class="body"><div class="head"><span class="name">${name}</span><span class="time">${esc(sub)}</span></div>${body}</div></div>`;
const mgrMsg = (key, sub, body) => feedMsg(key, `<span class="cface mgr">${MGR_SVG}</span>`, esc(tr('mgr.title')), sub, body);
const mine = text => `<div class="hfme"><p>${esc(text)}</p></div>`, done = text => `<div class="hfn">${esc(text)}</div>`;
const faceOfTalk = agents => agents?.length ? av(agents[0], AGENT_LABEL[agents[0]] ?? agents[0]) : `<span class="cface mgr">${MGR_SVG}</span>`;
// 물은 것 하나. 답하는 단추는 하는 일을 그대로 적고, 글로 답하는 것은 아래 입력칸에서 한다
function askHtml({ key, at, t, project, job }) {
  const on = PICKED === t.id, last = on ? LASTS.get(t.id) : null, busy = FBUSY.has(key), b = (act, word, pri) => `<button type="button" class="btn sm${pri ? '' : ' ghost'}" data-fa="${act}" ${busy ? 'disabled' : ''}>${esc(word)}</button>`;
  const files = t.status === 'merge', known = t.perm || t.mergeAsk || files, merge = t.mergeAsk || job?.action === 'merge', tip = job?.reply || t.draft;
  const q = t.perm ? tr('hq.askPerm', { tool: t.perm.tool }) : t.mergeAsk ? `${tr('merge.ask')} ${t.mergeAsk}` : files ? tr('hq.askFiles', { n: t.files }) : t.status === 'blocked' ? tr('hq.askOpen') : t.line || job?.ask || '';
  const acts = [t.perm && b('allow', tr('act.allow'), true), t.perm && b('deny', tr('act.deny')), (merge || files) && b('merge', tr(files && !job ? 'act.take' : 'hq.mergeIn'), true), tip && t.canReply && b('tip', tr('hq.useTip')), t.canReply && t.status !== 'blocked' ? !on && b('pick', tr('hq.answer')) : b('open', tr('hq.openTalk')), job && b('drop', tr('hq.dropTip'))].filter(Boolean).join('');
  return feedMsg(key, faceOfTalk(t.agents), talkLink(t.id, t.title, 'hft'), [project, at ? ago(at) : ''].filter(Boolean).join(' · '), `${on && !known ? '' : `<div class="text"><p>${esc(q)}</p>${t.perm ? askWhyHtml(t.perm, `${t.id}:${t.perm.id}`) : ''}${t.perm?.what ? `<pre>${esc(t.perm.what)}</pre>` : ''}${t.perm?.patch ? `<details><summary>${esc(tr('room.viewDiff'))}</summary>${patchHtml(t.perm.patch)}</details>` : ''}</div>`}
    ${on ? `<div class="hffull text${known ? ' line' : ''}">${last ? md(last.text) : esc(tr('common.loading'))}</div>` : ''}${tip ? `<p class="hftip"><b>${esc(tr(job ? 'hq.tip' : 'hq.draft'))}</b> ${esc(tip)}</p>` : ''}${job?.report ? `<p class="hfwhy">${esc(job.report)}</p>` : ''}<div class="hfa">${acts}</div>${FERR.has(key) ? `<p class="err-text" role="alert">${esc(FERR.get(key))}</p>` : ''}`, on ? 'on' : '');
}
const sentRow = x => `<div${x.ok ? '' : ' class="no"'}>${x.after ? `${esc(tr('hq.when', { title: x.after }))} ` : ''}${x.id ? talkLink(x.id, x.title) : `<b>${esc([x.no, x.title].filter(Boolean).join(' '))}</b>`}: ${esc(x.text ?? '')}${x.ok ? '' : ` · ${esc(x.msg ?? '')}`}</div>`;
const logHtml = e => e.to ? `<div data-id="l:${e.at}">${mine(e.me ?? '')}${mgrMsg(`s:${e.at}`, ago(e.at), `<div class="text"><p>${esc(tr(e.to.every(x => x.ok) ? 'hq.sentAll' : 'hq.sentSome'))}</p>${e.to.map(sentRow).join('')}</div>`)}</div>`
  : `<div data-id="l:${e.at}">${e.q ? feedMsg(`q:${e.at}`, faceOfTalk(e.agent ? [e.agent] : []), talkLink(e.id, e.title, 'hft'), [e.project, ago(e.at)].filter(Boolean).join(' · '), `<div class="text past"><p>${esc(e.q)}</p></div>`) : ''}${e.me ? mine(e.me) : done(e.note)}</div>`;
function tipHtml(n) {
  const t = hqRows().flatMap(r => r.talks).filter(t => t.canReply && !t.debate && t.no && inBrief(t) && t.status !== 'blocked').slice(0, 2), p = hqRows().find(r => r.n), tries = [t[0] && tr('hq.try1', { a: t[0].no }), t[1] && tr('hq.try2', { a: t[0].no, b: t[1].no }), p && tr('hq.try3', { p: letterOf(p.n) })].filter(Boolean);
  return mgrMsg('tip', '', `<div class="text"><p>${esc(tr(n ? 'hq.sayMany' : 'hq.sayNone'))}</p></div><div class="hfa">${tries.map(x => `<button type="button" class="btn ghost sm" data-try="${esc(x)}">${esc(x)}</button>`).join('')}</div>`);
}
let feedHtml = '';
function renderFeed(asks = decisions()) {
  if ($('#hqView').hidden || !inHq()) { FEED = null; feedHtml = ''; return; }
  if (PICKED && !itemOf(PICKED)) PICKED = null;
  const jobs = DASHDATA.jobs.filter(j => j.status !== 'held' && !quietJob(j)), all = new Map([...(DASHDATA.hqLog ?? []).map(e => [`l:${e.at}`, () => logHtml(e), e.at]), ...jobs.map(j => [`j:${j.id}`, () => mgrMsg(`j:${j.id}`, j.status === 'working' ? dur(j.at) : ago(j.at), jobCard(j)), j.at])].sort((a, b) => a[2] - b[2]).map(([k, f]) => [k, f]));
  for (const a of asks) all.set(a.key, () => askHtml(a)); if (!DASHDATA.hqLog?.some(e => e.to)) all.set('tip', () => tipHtml(asks.length)); // 번호로 시켜 본 적이 있으면 쓰는 법을 되풀이하지 않는다
  const first = !FEED; FEED = first ? [...all.keys()] : [...FEED.filter(k => all.has(k)), ...[...all.keys()].filter(k => !FEED.includes(k))];
  if (all.has('tip')) FEED = [...FEED.filter(k => k !== 'tip'), 'tip'];
  const box = $('#hqFeed'), end = box.scrollHeight - box.scrollTop - box.clientHeight < 40, html = FEED.map(k => all.get(k)()).join('');
  if (html !== feedHtml) { syncHtml($('#hqLogs'), feedHtml = html); if (!first && end) box.scrollTop = box.scrollHeight; }
  if (first) { const k = PICKED ? asks.find(a => a.t.id === PICKED)?.key : asks[0]?.key, el = k && feedEl(k); box.scrollTop = el ? el.offsetTop - box.offsetTop - 8 : box.scrollHeight; }
  drawRcv(); drawWaits();
}
const feedEl = key => $(`#hqLogs [data-id="${CSS.escape(key)}"]`);
// 입력칸 위의 한 줄: 지금 쓰는 말이 누구에게 가는지
function drawRcv() {
  const x = PICKED && itemOf(PICKED), clis = x && (x.agent ? [x.agent] : (x.members ?? []).map(m => m.cli));
  const html = x ? `${face(clis, false, null, true)}<span>${tr('hq.toTalk', { who: `<b>${noOf(x.id) ? `${noOf(x.id)} ` : ''}${esc(x.title ?? '')}</b>` })}</span><button type="button" class="x" data-unpick aria-label="${esc(tr('hq.unpick'))}" title="${esc(tr('hq.unpick'))} (Esc)">${X}</button>` : `<span class="cface mgr">${MGR_SVG}</span><span>${tr('hq.toTalk', { who: `<b>${esc(tr('mgr.title'))}</b>` })}</span>`;
  const box = $('#cmdRcv'); if (box.drawn !== html) { box.drawn = html; box.innerHTML = html; }
  const ph = tr(x ? 'hq.answerPlaceholder' : 'hq.cmdPlaceholder'); if (cmdIn.dataset.hint !== ph) hint(cmdIn, ph);
}
async function pickTalk(id, text = null) {
  PICKED = id; if (text != null) cmdIn.value = text; syncCmd(); renderFeed();
  const el = $('#hqLogs .m.on'), see = () => { const box = $('#hqFeed'), a = el?.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a && (a.bottom > b.bottom || a.top < b.top)) box.scrollTop += a.height > b.height || a.top < b.top ? a.top - b.top - 8 : a.bottom - b.bottom + 8; };
  see(); cmdIn.focus({ preventScroll: true }); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length);
  const r = await api(`/api/hq/last?id=${encodeURIComponent(id)}`).then(r => r.json()).catch(() => null), t = (DASHDATA?.hq ?? []).flatMap(r => r.talks).find(t => t.id === id);
  LASTS.set(id, { text: r?.text || t?.text || '' }); if (PICKED === id) { renderFeed(); see(); }
}
function unpick() { if (!PICKED) return; PICKED = null; keepCmd(); renderFeed(); cmdIn.focus(); }
// 답한 것을 기록에 남기고, 물었던 자리에 그대로 둔다
async function settle(a, what) {
  const e = await api('/api/hq/log', { json: { id: a.t.id, no: noOf(a.t.id), title: a.t.title, project: a.project, agent: a.t.agents?.[0], q: a.t.perm ? [tr('hq.askPerm', { tool: a.t.perm.tool }), a.t.perm.what].filter(Boolean).join('\n') : a.t.mergeAsk ? `${tr('merge.ask')} ${a.t.mergeAsk}` : a.t.line || a.job?.ask || a.t.title, ...what } }).then(r => r.ok ? r.json() : null).catch(() => null);
  SETTLED.add(a.key); if (e && FEED) { const i = FEED.indexOf(a.key); if (i >= 0) FEED[i] = `l:${e.at}`; (DASHDATA.hqLog ??= []).push(e); }
  if (a.job && what.me) await api('/api/commander', { json: { id: a.job.id, op: 'drop' } }).catch(() => {}); // 감독이 물어 둔 것에 내가 답했다
  if (PICKED === a.t.id) PICKED = null; await refresh();
}
async function feedAct(a, act) {
  const { t, job, key } = a, call = (path, json) => api(path, { json }).then(r => r.json()).catch(() => ({ error: tr('common.netError') })), room = `/api/rooms/${encodeURIComponent(t.id)}`;
  if (act === 'open') return goTalk(t.id); if (act === 'pick') return pickTalk(t.id); if (act === 'tip') return pickTalk(t.id, job?.reply || t.draft);
  FBUSY.add(key); FERR.delete(key); renderFeed(); let r, note = '';
  if (act === 'drop') r = await call('/api/commander', { id: job.id, op: 'drop' });
  else if (act === 'allow' || act === 'deny') { r = await call(`${room}/answer`, { ask: t.perm.id, allow: act === 'allow' }); note = tr(act === 'allow' ? 'hq.allowed' : 'hq.denied'); }
  else { // 합치기: 감독이 물어 둔 것이면 감독이, 아니면 여기서. 제목은 AI가 적은 것을 쓴다. 정해 둔 것이 없으면 머지 창에서 고른다
    note = tr('hq.merged');
    if (job?.action === 'merge') r = await call('/api/commander', { id: job.id, op: 'send' });
    else if (t.status === 'merge') r = await call(`${room}/merge`, {});
    else { const m = await mergeCall(t.id, 'merge'); if (!m.error && m.files.length && !m.title) { FBUSY.delete(key); renderFeed(); return openMerge(t.id); } r = m.error ? m : await call(`${room}/merge`, { title: m.title ?? '', skip: m.files.filter(f => f.kept).map(f => f.file) }); }
  }
  FBUSY.delete(key); if (r.error) { FERR.set(key, r.error); return renderFeed(); }
  if (r.asked) note = r.text;
  if (note) await settle(a, { note }); else await refresh();
}
$('#hqLogs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, a = d.fa && decisions().find(a => a.key === b.closest('.m').dataset.id);
  if (a) feedAct(a, d.fa); else if (d.job) jobAct(d.job, d.op, b); else if (d.talk) goTalk(d.talk);
  else if (d.try) { PICKED = null; cmdIn.value = d.try; syncCmd(); renderFeed(); cmdIn.focus(); }
});
// 고른 채팅에 답한다. 번호로 써도(1/ … 2/ …) 나누지 않고 쓴 그대로 간다
async function answerTalk(text) {
  const id = PICKED, a = decisions().find(a => a.t.id === id), x = itemOf(id), t = a?.t ?? { id, kind: x.source ? 'session' : 'room', title: x.title, agents: [x.agent ?? x.members?.[0]?.cli], line: '' }, err = $('#cmdErr');
  $('#cmdGo').disabled = true; err.textContent = '';
  const r = await api('/api/dispatch', { json: { items: [{ path: DASHDATA.projectPaths?.[x.projectName] ?? null, text, by: howId(), target: { kind: t.kind, id, title: t.title } }] } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') })), bad = r.error ?? r.results?.find(x => !x.ok)?.text;
  if (bad) { err.textContent = bad; return syncCmd(); }
  if (cmdIn.value.trim() === text) cmdIn.value = ''; await settle(a ?? { key: '', t, project: x.projectName }, { me: text }); syncCmd();
}
// 맡겨 둔 일: "7번 끝나면 8번에 …". 두 개부터는 한 줄로 접는다
let waitsOpen = false;
function drawWaits() {
  const l = DASHDATA?.waits ?? [], one = l.length === 1, row = w => `<div data-w="${esc(w.id)}" data-by="${esc(w.watcher)}"><span>${tr('hq.when', { title: '\u0001' }).replace('\u0001', () => talkLink(w.subject, w.title))} ${talkLink(w.watcher)}: ${esc(w.task)}</span><button type="button" class="qb" data-unwait>${esc(tr('common.cancel'))}</button></div>`;
  const html = !l.length ? '' : (one ? `<b>${esc(tr('coach.plan'))}</b>` : `<button type="button" class="wl" data-waits aria-expanded="${waitsOpen}">${CHV}${esc(tr('hq.waits', { n: l.length }))}</button>`) + (one || waitsOpen ? l.map(row).join('') : '');
  const box = $('#hqWaits'); box.hidden = !html; if (box.drawn !== html) { box.drawn = html; box.innerHTML = html; }
}
$('#hqWaits').onclick = async e => {
  if (e.target.closest('[data-waits]')) { waitsOpen = !waitsOpen; return drawWaits(); }
  const t = e.target.closest('[data-talk]'); if (t) return goTalk(t.dataset.talk);
  const b = e.target.closest('[data-unwait]'); if (!b) return; const { w, by } = b.closest('[data-w]').dataset; b.disabled = true;
  const r = await api(`/api/${itemOf(by)?.source ? 'sessions' : 'rooms'}/${encodeURIComponent(by)}/watch`, { json: { op: 'remove', watch: w } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) popup(r.error); await refresh();
};
$('#cmdRcv').onclick = e => { if (e.target.closest('[data-unpick]')) unpick(); };

// 감독과의 대화로 간다 (열어 둔 채팅은 닫는다)
function openMgr() {
  if (!inHq()) pickFilter('hq'); else if ($('#hqView').hidden) showDash();
  const off = !$('#hqFeed').clientHeight; screen('detail'); if (off) { FEED = null; renderFeed(); } // 폰에서는 이제야 보인다. 정하실 것이 있는 자리로 간다
}
$('#mgrRow').onclick = e => { if (e.target.closest('[data-mgr]')) openMgr(); };
// 왼쪽 목록에서 누른 것 → 처리했는지. 프로젝트를 누르면 그 프로젝트에 새로 시킬 말을 쓴다
function hqPress(d) {
  if ('ignore' in d) setIgnore(d.ignore === 'proj' ? { project: d.of } : { id: d.of });
  else if ('ignset' in d) openIgn();
  else if ('quiet' in d) { quietAll = true; renderHq(); }
  else if ('hqstale' in d) toggleHqStale(d.hqstale);
  else if (d.n) { PICKED = null; openMgr(); cmdIn.value = `${cmdIn.value.trimEnd()}${cmdIn.value.trim() ? '\n' : ''}${d.n}/ `; syncCmd(); renderFeed(); cmdIn.focus(); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length); }
  else return false;
  return true;
}
async function jobAct(id, op, b) {
  b.disabled = true;
  const r = await (await api('/api/commander', { json: { id, op } }).catch(() => new Response('x'))).json().catch(() => ({ error: tr('common.netError') }));
  if (r.error) JOBERR.set(id, r.error); else JOBERR.delete(id);
  feedHtml = ''; await refresh();
}
