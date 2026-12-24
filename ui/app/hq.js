// 허들은 목록 칸이 없어서 목록 자리에 그 화면이 온다
const screen = s => { document.body.dataset.screen = s === 'list' && inHq() ? 'detail' : s; };
$('#hqBack').onclick = () => screen('nav');
$('#listBack').onclick = () => screen('nav');
for (const id of ['#srvBack', '#newBack']) $(id).onclick = () => { if (inHq()) showDash(); screen('list'); };
// 목록으로 나오면 대화를 닫은 것이다. 열어 둔 채로 두면 그 뒤에 온 답까지 본 것이 된다
for (const id of ['#back', '#agentBack']) $(id).onclick = () => { showDash(); screen('list'); };

// ---------- 허들: 프로젝트마다 번호 한 줄, 입력칸 하나 ----------
const inHq = () => FILTER === 'hq' && !PROJECT;
// 허들에서 대화를 열면 허들이 왼쪽 목록 칸으로 줄어든다: 번호로 묶은 대화, 단추와 검색, 여러 곳에 지시하는 입력칸이 그대로 있어서 읽으면서 옆 대화로 넘어가고 지시를 모은다
//   단추와 입력칸은 하나뿐인 것을 옮긴다 (쓰던 글과 고른 것이 그대로 있다). 폰은 목록과 대화를 오가므로 안 보인다
const hqOpen = () => inHq() && !!(current ?? currentAgent);
function placeHq() {
  const on = hqOpen(), form = $('#cmdForm'), was = document.body.hasAttribute('data-hqopen'); if (on === was) return;
  const on2 = document.activeElement, back = form.contains(on2) || $('#hqTools').contains(on2) ? on2 : null;
  document.body.toggleAttribute('data-hqopen', on);
  if (on) { $('#list > header').append($('#hqTools')); $('#list').append(form); } else { $('#hqRows').before($('#hqTools')); $('#hqView').append(form); $('#hqHeld').hidden = true; }
  back?.focus({ preventScroll: true }); syncCmd();
}
const itemsById = () => new Map([...rooms(DASHDATA), ...(DASHDATA.sessions ?? [])].map(x => [x.id, x]));
// 프로젝트마다 보일 대화와, 한참 답장하지 않아 접어 둘 대화. 열어 보기만 한 것은 자리가 그대로고, 말을 걸거나 새 답이 오면 활동 중으로 올라간다
const staleOpen = new Set((() => { try { const a = JSON.parse(localStorage.getItem('dugout:hqstale') || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } })());
function toggleHqStale(name) { staleOpen.has(name) ? staleOpen.delete(name) : staleOpen.add(name); try { localStorage.setItem('dugout:hqstale', JSON.stringify([...staleOpen].slice(-200))); } catch {} renderDash(); document.querySelector(`[data-hqstale="${CSS.escape(name)}"]`)?.focus({ preventScroll: true }); }
const talkGroup = (t, by) => { const x = by.get(t.id); return x ? actGroupOf(x) : t.status === 'working' ? 'working' : 'waiting'; };
function splitTalks(r, by) {
  const l = r.talks.filter(t => inView(hqFilter, talkGroup(t, by))), old = t => talkGroup(t, by) === 'stale'; // 순서는 hqRows가 정했다
  return { live: l.filter(t => !old(t)), stale: l.filter(old) };
}
// 손댈 것이 있는 프로젝트 수 (왼쪽 메뉴의 허들 수와 위의 요약). 한참 멈춘 대화만 있으면 세지 않는다
const hqTodo = () => { const by = itemsById(); return (DASHDATA?.hq ?? []).filter(r => r.talks.some(t => by.has(t.id) && ['new', 'waiting'].includes(actGroupOf(by.get(t.id))))).length; };
const needs = t => t.ask || ['waiting', 'merge', 'blocked'].includes(t.status);
// 번호: 프로젝트는 1, 2. 그 안의 말을 걸 수 있는 대화는 화면에 보이는 순서대로 1-1, 1-2 (t.k). 1/은 맨 위 대화(1-1)가 받는다. 그런 대화가 없으면 서버가 고른 것(그 프로젝트의 최근 대화)이 받는다
// 지시를 쓰는 동안에는 번호와 순서를 바꾸지 않는다 (그사이 프로젝트 순서가 바뀌거나 새 답이 와도). 새로 생긴 것은 맨 뒤 번호를 받는다
let SEATS = null; // { n: 프로젝트 → 번호, k: 대화 id → { name, k } }
function seatTalks(r, by) {
  const rank = t => ACT_ORDER.indexOf(talkGroup(t, by)), l = [...r.talks].sort((a, b) => rank(a) - rank(b)); // 칸 안에서는 서버가 정한 순서(허락 → 질문 → 머지 → 나머지) 그대로다
  if (!r.n) return { ...r, talks: l };
  const can = l.filter(t => t.canReply && !t.debate), ks = new Map();
  if (!SEATS) can.forEach((t, i) => ks.set(t.id, i + 1));
  else {
    let max = Math.max(0, ...[...SEATS.k.values()].filter(x => x.name === r.name).map(x => x.k));
    for (const t of can) { if (!SEATS.k.has(t.id)) SEATS.k.set(t.id, { name: r.name, k: ++max }); ks.set(t.id, SEATS.k.get(t.id).k); }
    const seat = t => ks.get(t.id) ?? 1e9; l.sort((a, b) => seat(a) - seat(b));
  }
  const talks = l.map(t => ks.has(t.id) ? { ...t, k: ks.get(t.id) } : t), top = talks.find(t => t.k);
  return { ...r, talks, target: top ? { kind: top.kind, id: top.id } : r.target };
}
const hqRows = () => {
  const rows = DASHDATA?.hq ?? [], by = DASHDATA ? itemsById() : new Map();
  if (SEATS) { let max = Math.max(0, ...SEATS.n.values()); for (const r of rows) if (r.n && !SEATS.n.has(r.name)) SEATS.n.set(r.name, ++max); }
  return rows.map(r => seatTalks(r.n && SEATS ? { ...r, n: SEATS.n.get(r.name) } : r, by)).sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9));
};
const seatsNow = () => { const rows = hqRows().filter(r => r.n); return { n: new Map(rows.map(r => [r.name, r.n])), k: new Map(rows.flatMap(r => r.talks.filter(t => t.k).map(t => [t.id, { name: r.name, k: t.k }]))) }; };
const syncSeats = () => { const busy = !!cmdIn.value.trim() || !!PLAN; if (busy && !SEATS) SEATS = seatsNow(); else if (!busy && SEATS) { SEATS = null; renderHq(); } };
const talkWord = (t, x) => t.status === 'blocked' ? t.form || t.kind === 'session' ? [tr('status.askYou'), 'waiting', 'ask'] : [tr('status.blocked'), 'waiting', 'lock'] : t.ask ? [tr('status.ask'), 'waiting', 'ask'] : t.status === 'merge' ? [tr('status.mergeFiles', { n: t.files }), 'merge', 'merge'] : t.status === 'waiting' ? waitPill(x) : t.status === 'working' ? [tr('status.working'), 'working', 'work'] : ['', ''];
// 감독이 맡은 일: 보는 중 → 보냄(보고) | 보류(사용자가 정함) | 못 함
// 입력칸 아래에서 고른 것: '' = 원문 그대로(AI 안 씀), 등록한 모델의 id = 그 AI가 판단해서. 처음은 그대로
// 0.4까지는 'sonnet'처럼 저장했다
let HOW = ''; try { const v = localStorage.getItem('dugout:how') ?? ''; HOW = !v || v.includes(':') ? v : v === 'codex' ? 'codex:' : `claude:${v}`; } catch {}
const JOBERR = new Map(); // 누른 버튼의 오류
// 감독이 쓴 모델·시간·토큰: "sonnet 5.5 · 12초 · 입력 8.1천 · 출력 320"
const jobCost = j => [j.usage?.model?.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2'), j.took != null ? tr('time.sec', { n: j.took }) : '', j.usage ? usageText(j.usage) : ''].filter(Boolean).join(' · ');
function jobCard(j, n) {
  const word = {
    working: tr('mgr.jobWorking'),
    sent: j.merged ? (j.mine ? tr('mgr.jobMergedMine') : tr('mgr.jobMergedAuto')) : !j.reply ? tr('mgr.jobDoneNoReply') : j.mine ? tr('mgr.jobSentMine') : j.auto ? tr(j.queued ? 'mgr.jobAutoQueued' : 'mgr.jobAutoSent') : tr(`mgr.job${{ asis: 'Asis', polish: 'Polish' }[j.how] ?? 'Draft'}${j.queued ? 'Queued' : 'Sent'}`),
    held: tr('mgr.jobHeld'),
    failed: tr('mgr.jobFailed'),
  }[j.status];
  const b = (op, t, c = 'ghost') => `<button type="button" class="btn ${c} sm" data-job="${esc(j.id)}" data-op="${op}">${t}</button>`;
  const sendLabel = j.action === 'merge' ? tr('act.approveMerge') : tr('act.sendAsDraft');
  return `<div class="job ${j.status}"><div class="jh"><b>${esc(tr('mgr.title'))} ${esc(j.who ?? '')}</b>${j.auto ? `<span class="auto-tag">${esc(tr('act.autoTag'))}</span>` : ''}<span>${word}</span><span class="jt">${esc(j.target.title)}</span><span class="tm">${j.status === 'working' ? `${dur(j.at)}` : ago(j.at)}</span></div>${jobCost(j) ? `<div class="jc">${esc(jobCost(j))}</div>` : ''}
    ${j.status === 'working' ? `<p>“${esc(j.ask)}”</p>` : `<p>${esc(j.report ?? '')}</p>`}${j.reply ? `<p class="jr">${esc(j.status === 'held' ? tr('act.suggestedReply') : tr('act.sentReply'))}: ${esc(j.reply)}</p>` : ''}
    ${JOBERR.has(j.id) ? `<p class="err-text" role="alert">${esc(JOBERR.get(j.id))}</p>` : ''}
    <div class="ja">${j.status === 'working' ? '' : j.status === 'held' ? `${j.reply || j.action === 'merge' ? b('send', sendLabel, '') : ''}${n && j.reply ? `<button type="button" class="btn ghost sm" data-n="${n}" data-draft="${esc(j.reply)}">${esc(tr('act.editDraft'))}</button>` : ''}${b('drop', tr('common.discard'))}` : b('drop', tr('act.confirm'))}</div></div>`;
}
let mgrOpen = false; // 감독이 꺼져 있어도 펼쳐 보는 중
$('#mgrShow').onclick = () => { mgrOpen = !mgrOpen; renderHq(); };
let mgrTicking = false, hqFilter = 'all', hqQuery = '', asideHtml = '';
const MGR_DESC = {
  off: 'mgr.desc.off',
  approve: 'mgr.desc.approve',
  semi: 'mgr.desc.semi',
  full: 'mgr.desc.full',
};
function renderMgr(rows, jobs) {
  const m = DASHDATA?.manager ?? { mode: 'off', maxTurns: 3, allow: [], projects: [] };
  const mode = MGR_DESC[m.mode] ? m.mode : (m.enabled ? 'semi' : 'off');
  // 감독이 꺼져 있고 정할 것도 없으면 오른쪽 칸을 접는다. 위쪽 단추로 펼친다
  const idle = mode === 'off' && !jobs.some(j => j.status === 'held'), shut = idle && !mgrOpen;
  $('#hqBody').classList.toggle('solo', shut); $('#hqAside').hidden = shut; $('#mgrShow').hidden = !idle; $('#mgrShow').setAttribute('aria-expanded', String(!shut));
  $('#mgrMdl').textContent = `${m.who || '—'} · ${m.maxTurns ?? 3}x`;
  for (const b of document.querySelectorAll('#mgrSeg [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('#mgrDesc').textContent = tr(MGR_DESC[mode]);
  $('#mgrTickBtn').disabled = mgrTicking;
  $('#mgrTickBtn').textContent = mgrTicking ? '…' : tr('mgr.tick');

  // 고쳐서 보내기는 그 대화의 번호로 넣는다. 허들에 안 보이는 대화면 프로젝트 번호로
  const nos = new Map(rows.filter(r => r.n).flatMap(r => [[r.name, r.n], ...r.talks.filter(t => t.k).map(t => [t.id, `${r.n}-${t.k}`])])), noOf = j => nos.get(j.target.id) ?? nos.get(j.project);
  const held = jobs.filter(j => j.status === 'held');
  const rest = jobs.filter(j => j.status !== 'held');
  $('#mgrHeldCnt').textContent = String(held.length);
  $('#mgrDoneSum').textContent = tr('mgr.doneSummary', { n: rest.length });
  const hHtml = held.length
    ? held.map(j => jobCard(j, noOf(j))).join('')
    : `<div class="mgr-empty">${esc(mode === 'off' ? tr('mgr.emptyOff') : tr('mgr.emptyHeld'))}</div>`;
  const dHtml = rest.length
    ? rest.map(j => jobCard(j, noOf(j))).join('')
    : `<div class="mgr-empty">${esc(tr('mgr.emptyDone'))}</div>`;
  const key = hHtml + '||' + dHtml;
  if (key === asideHtml) return;
  asideHtml = key;
  $('#mgrHeld').innerHTML = hHtml;
  $('#mgrDoneList').innerHTML = dHtml;
}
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
$('#hqMgr').onclick = openMgrDlg;
$('#mgrClose').onclick = () => $('#mgrDlg').close();
$('#mgrDlg').addEventListener('click', e => { if (e.target === $('#mgrDlg')) $('#mgrDlg').close(); });
$('#mgrSeg').onclick = async e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  const mode = b.dataset.mode; mgrOpen = true; // 방금 만진 칸이 눈앞에서 접히지 않게
  await api('/api/manager', { json: { mode } });
  asideHtml = '';
  await refresh();
};
$('#mgrTickBtn').onclick = async () => {
  if (mgrTicking) return;
  mgrTicking = true; renderMgr(hqRows(), DASHDATA?.jobs ?? []);
  await api('/api/manager/tick', { method: 'POST' }).catch(() => {});
  mgrTicking = false; asideHtml = '';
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
  asideHtml = '';
  await refresh();
};
$('#hqFilter').onclick = e => {
  const b = e.target.closest('[data-hf]'); if (!b) return;
  hqFilter = b.dataset.hf; $('#dashBody').scrollTop = 0; renderDash();
};
$('#hqQ').oninput = e => { hqQuery = e.target.value; renderDash(); };
$('#hqHeld').onclick = () => { showDash(); $('#mgrHeld').scrollIntoView({ block: 'nearest' }); };
$('#hqAside').onclick = e => {
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.job) return jobAct(d.job, d.op, e.target.closest('button'));
  if (d.n) { cmdIn.value = `${cmdIn.value.trimEnd()}${cmdIn.value.trim() ? '\n' : ''}${d.n}/ ${d.draft ?? ''}`; syncCmd(); cmdIn.focus(); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length); }
};
let briefing = false, briefErr = '', quietAll = false, hqHtml = '';
const draftBtn = (t, r, jobs) => t.draft && t.k && needs(t) && !jobs.some(j => j.target.id === t.id) ? `<button type="button" class="hqd" data-n="${r.n}-${t.k}" data-draft="${esc(t.draft)}" title="${esc(tr('hq.draftTitle'))}">${esc(tr('hq.draftPrefix'))}${esc(t.draft)}</button>` : '';
function renderHq() {
  placeHq();
  const allRows = hqRows(), jobs = DASHDATA?.jobs ?? [], by = itemsById(), side = hqOpen();
  renderMgr(allRows, jobs);
  const q = hqQuery.trim().toLowerCase(), has = v => String(v ?? '').toLowerCase().includes(q);
  const rows = allRows.map(r => ({ ...r, ...splitTalks(r, by) })).filter(r =>
    (!q || has(r.n) || has(r.name) || r.talks.some(t => has(t.title) || has(t.line))) && (hqFilter === 'all' || r.live.length || r.stale.length));
  const busy = [...rows.filter(r => r.live.length), ...rows.filter(r => !r.live.length && r.stale.length)], quiet = rows.filter(r => !r.live.length && !r.stale.length);
  const all = allRows.flatMap(r => r.talks).map(t => by.get(t.id)).filter(Boolean), count = k => all.filter(x => inView(k, actGroupOf(x))).length;
  for (const b of $('#hqFilter').children) { const k = b.dataset.hf, n = String(count(k)); b.classList.toggle('on', k === hqFilter); b.setAttribute('aria-pressed', k === hqFilter); if (b.lastChild.textContent !== n) b.lastChild.textContent = n; }
  const nn = hqTodo(), nw = all.filter(x => x.status === 'working').length, nh = jobs.filter(j => j.status === 'held').length;
  $('#hqSum').textContent = briefErr || [nh ? tr('hq.sumHeld', { n: nh }) : '', nn ? tr('hq.sumNeed', { n: nn }) : tr('hq.sumNone'), nw ? tr('hq.sumWorking', { n: nw }) : ''].filter(Boolean).join(' · ');
  $('#hqBrief').disabled = briefing || !allRows.some(r => r.talks.some(needs)); $('#hqBrief').textContent = briefing ? tr('hq.briefing') : tr('hq.brief');
  // 대화 번호. 누르면 그 대화에 지시를 쓴다. 말을 걸 수 없는 대화(토론, 보기만 되는 것)에는 없다
  const kn = (t, r) => t.k ? `<button type="button" class="kn" data-n="${r.n}-${t.k}" aria-label="${esc(tr('hq.writeToAria', { n: `${r.n}-${t.k}`, name: t.title }))}" title="${esc(tr('hq.writeToTitle'))}">${r.n}-${t.k}</button>` : '<span></span>';
  // 대기 중(읽고 한참 지난 것)은 제목 한 줄만. 나머지는 답의 첫머리까지
  const talk = (t, r) => { const x = by.get(t.id), one = ['waiting', 'stale'].includes(talkGroup(t, by)) && t.status !== 'blocked';
    return `<div class="hql">${kn(t, r)}<div><button type="button" class="hqt ${one ? 'one' : ''} ${t.status} ${t.unseen || t.status === 'blocked' ? 'unseen' : ''}" data-k="${t.kind}" data-go="${esc(t.id)}" ${one && t.line ? `title="${esc(t.line)}"` : ''}><span class="a">${face(t.agents, false, rowSeed(t.id), true)}<span class="t">${tagDot(t)}${esc(t.title)}</span>${pill(talkWord(t, x ?? t))}${t.kind === 'session' && !t.canReply ? `<span>${esc(tr('hq.readOnlyNote'))}</span>` : ''}<span class="tm">${t.status === 'working' || !t.at ? '' : ago(t.at)}</span></span>${t.status === 'blocked' ? `<span class="b">${esc(tr('hq.blockedHint'))}</span>` : t.line && !one ? `<span class="b">${esc(t.line)}</span>` : ''}</button>
      ${draftBtn(t, r, jobs)}</div></div>`; };
  // 목록 칸에서는 진행 중과 같은 줄을 쓴다. 미리보기는 허들처럼 묻는 말이나 브리핑이 정리한 말이 먼저다
  const lined = (x, t) => x.reply && t.line && t.status !== 'working' && t.status !== 'blocked' ? { ...x, reply: { ...x.reply, text: t.line } } : x;
  const row = side ? (t, r) => (by.has(t.id) ? `<div class="hql">${kn(t, r)}${rowOf(lined(by.get(t.id), t))}</div>` : '') + draftBtn(t, r, jobs) : talk;
  const old = r => { const open = staleOpen.has(r.name ?? ''); return r.stale.length ? `<div class="dsec stale${open ? '' : ' folded'}"><h3><button type="button" class="sectog" data-hqstale="${esc(r.name ?? '')}" aria-expanded="${open}" title="${esc(tr('wait.staleNote', { n: TIMES().stale }))}">${CHV}<span>${esc(tr('wait.stale'))} · ${r.stale.length}</span></button></h3>${open ? r.stale.map(t => row(t, r)).join('') : ''}</div>` : ''; };
  const plug = r => r.servers.length ? `<span class="sv" title="${esc(`${tr('srv.isOn')} · ${r.servers.join(', ')}`)}">${ICON.plug(true)}<span>${r.servers.join(', ')}</span></span>` : '';
  const no = r => r.n ? `<button type="button" class="no" data-n="${r.n}" aria-label="${esc(tr('hq.writeToAria', { n: r.n, name: r.name }))}" title="${esc(tr('hq.writeToTitle'))}">${r.n}</button>` : '<span></span>';
  const head = r => `<div class="hd">${r.name ? `<button type="button" data-hp="${esc(r.name)}" title="${esc(tr('hq.openProject'))}">${esc(r.name)}</button>${plug(r)}` : `<b>${esc(tr('hq.noProject'))}</b>`}</div>`;
  const group = side ? r => `<section class="hqg"><div class="hqh">${no(r)}${head(r)}</div>${r.live.map(t => row(t, r)).join('')}${old(r)}</section>`
    : r => `<div class="hq">${no(r)}<div>${head(r)}${r.live.map(t => row(t, r)).join('')}${old(r)}</div></div>`;
  const html = (busy.map(group).join('') || `<div class="none"><b>${esc(tr('hq.emptyTitle'))}</b>${esc(tr('hq.emptyDesc'))}</div>`)
    + (quiet.length ? `<div class="hqq"><p>${esc(tr('hq.quietHead', { n: quiet.length }))}</p><div>${quiet.slice(0, quietAll ? 1e9 : 24).map(r => `<button type="button" data-n="${r.n}"><b>${r.n}</b>${esc(r.name)}${r.servers.length ? ICON.plug(true) : ''}</button>`).join('')}${quiet.length > 24 && !quietAll ? `<button type="button" data-quiet>${esc(tr('hq.quietMore', { n: quiet.length - 24 }))}</button>` : ''}</div></div>` : '');
  if (side) return drawHqSide(html, nn, nh);
  if (lastDashHtml) $('#dashList').innerHTML = lastDashHtml = '';
  if (html === hqHtml) return; // 그대로면 다시 그리지 않는다 (누르던 줄과 키보드 자리를 지킨다)
  const box = $('#hqRows'), ae = box.contains(document.activeElement) ? document.activeElement.dataset : null;
  syncHtml(box, hqHtml = html);
  if (ae) box.querySelector(ae.go ? `[data-go="${CSS.escape(ae.go)}"]` : ae.n ? `[data-n="${ae.n}"]` : ae.hp ? `[data-hp="${CSS.escape(ae.hp)}"]` : 'x')?.focus({ preventScroll: true });
}
function drawHqSide(html, nn, nh) {
  setHead(tr('hq.title'), nn); $('#projNew').hidden = true; $('#actSeg').hidden = true;
  $('#hqHeld').hidden = !nh; $('#hqHeld').textContent = tr('hq.sumHeld', { n: nh });
  const list = $('#dashList'), first = !lastDashHtml, top = $('#dashBody').scrollTop;
  if (html === lastDashHtml || list.querySelector('.armed, .aerr:not(:empty), .acts button:disabled')) return;
  syncHtml(list, lastDashHtml = html); $('#dashBody').scrollTop = top;
  if (first) list.querySelector('.dr.sel')?.scrollIntoView({ block: 'center' });
}
// 번호를 누르면 지시 입력칸에 그 번호를 넣는다 (허들과 목록 칸이 같이 쓴다) → 처리했는지
function hqPress(d) {
  if (d.hp) pickFilter(null, d.hp);
  else if ('quiet' in d) { quietAll = true; renderHq(); }
  else if ('hqstale' in d) toggleHqStale(d.hqstale);
  else if (d.n) { cmdIn.value = `${cmdIn.value.trimEnd()}${cmdIn.value.trim() ? '\n' : ''}${d.n}/ ${d.draft ?? ''}`; syncCmd(); cmdIn.focus(); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length); }
  else return false;
  return true;
}
$('#hqRows').onclick = e => {
  if (longPressed) { longPressed = false; return; } // 길게 눌러 태그 메뉴를 연 손가락이 떼질 때 줄이 열리지 않게
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.job) return jobAct(d.job, d.op, e.target.closest('button'));
  if (d.go) return d.k === 'room' ? open(d.go) : openAgent(d.go);
  hqPress(d);
};
// 안 본 답을 AI가 한 줄로 정리한다. 누를 때만 부르고, 답이 바뀐 대화만 새로 읽는다
async function runBrief() {
  if (briefing) return;
  briefing = true; briefErr = ''; renderHq();
  const r = await (await api('/api/briefing', { method: 'POST' }).catch(() => new Response('x'))).json().catch(() => ({ error: tr('common.netError') }));
  briefing = false; briefErr = r.error ?? ''; await refresh();
}
$('#hqBrief').onclick = runBrief;
async function jobAct(id, op, b) {
  b.disabled = true;
  const r = await (await api('/api/commander', { json: { id, op } }).catch(() => new Response('x'))).json().catch(() => ({ error: tr('common.netError') }));
  if (r.error) JOBERR.set(id, r.error); else JOBERR.delete(id);
  hqHtml = ''; asideHtml = ''; await refresh();
}
