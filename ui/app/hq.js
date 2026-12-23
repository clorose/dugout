// 허들은 목록 칸이 없어서 목록 자리에 그 화면이 온다
const screen = s => { document.body.dataset.screen = s === 'list' && inHq() ? 'detail' : s; };
$('#hqBack').onclick = () => screen('nav');
$('#listBack').onclick = () => screen('nav');
for (const id of ['#srvBack', '#newBack']) $(id).onclick = () => { if (inHq()) showDash(); screen('list'); };
// 목록으로 나오면 대화를 닫은 것이다. 열어 둔 채로 두면 그 뒤에 온 답까지 본 것이 된다
for (const id of ['#back', '#agentBack']) $(id).onclick = () => { showDash(); screen('list'); };

// ---------- 허들: 프로젝트마다 번호 한 줄, 입력칸 하나 ----------
const inHq = () => FILTER === 'hq' && !PROJECT;
const needs = t => t.ask || ['waiting', 'merge', 'blocked'].includes(t.status);
// 지시를 쓰는 동안에는 번호를 바꾸지 않는다 (그사이 프로젝트 순서가 바뀌거나 새 프로젝트가 생겨도). 새로 생긴 것은 맨 뒤 번호를 받는다
let SEATS = null;
const hqRows = () => {
  const rows = DASHDATA?.hq ?? []; if (!SEATS) return rows;
  let max = Math.max(0, ...SEATS.values());
  for (const r of rows) if (r.n && !SEATS.has(r.name)) SEATS.set(r.name, ++max);
  return rows.map(r => r.n ? { ...r, n: SEATS.get(r.name) } : r).sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9));
};
const syncSeats = () => { const busy = !!cmdIn.value.trim() || !!PLAN; if (busy && !SEATS) SEATS = new Map((DASHDATA?.hq ?? []).filter(r => r.n).map(r => [r.name, r.n])); else if (!busy && SEATS) { SEATS = null; renderHq(); } };
const talkWord = t => t.status === 'blocked' ? t.form ? [tr('status.askYou'), 'waiting', 'ask'] : [tr('status.blocked'), 'waiting', 'lock'] : t.ask ? [tr('status.ask'), 'waiting', 'ask'] : t.status === 'merge' ? [tr('status.mergeFiles', { n: t.files }), 'merge', 'merge'] : t.status === 'waiting' ? [tr('status.waiting'), 'waiting', 'reply'] : t.status === 'working' ? [tr('status.working'), 'working', 'work'] : ['', ''];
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
  $('#mgrMdl').textContent = `${m.who || '—'} · ${m.maxTurns ?? 3}x`;
  for (const b of document.querySelectorAll('#mgrSeg [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('#mgrDesc').textContent = tr(MGR_DESC[mode]);
  $('#mgrTickBtn').disabled = mgrTicking;
  $('#mgrTickBtn').textContent = mgrTicking ? '…' : tr('mgr.tick');

  const noByProj = new Map(rows.filter(r => r.name && r.n).map(r => [r.name, r.n]));
  const held = jobs.filter(j => j.status === 'held');
  const rest = jobs.filter(j => j.status !== 'held');
  $('#mgrHeldCnt').textContent = String(held.length);
  $('#mgrDoneSum').textContent = tr('mgr.doneSummary', { n: rest.length });
  const hHtml = held.length
    ? held.map(j => jobCard(j, noByProj.get(j.project))).join('')
    : `<div class="mgr-empty">${esc(mode === 'off' ? tr('mgr.emptyOff') : tr('mgr.emptyHeld'))}</div>`;
  const dHtml = rest.length
    ? rest.map(j => jobCard(j, noByProj.get(j.project))).join('')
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
  f.by.innerHTML = modelOptions(MINE.fns.manager, true); f.by.disabled = !MINE.models.length;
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
  const mode = b.dataset.mode;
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
  if (MINE.models.length && f.by.value !== (MINE.fns.manager ?? '') && !await editMine({ op: 'fn', fn: 'manager', id: f.by.value })) { $('#mgrSave').disabled = false; $('#mgrErr').textContent = setErr; return; }
  const r = await api('/api/manager', { json: body }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  $('#mgrSave').disabled = false;
  if (r.error) { $('#mgrErr').textContent = r.error; return; }
  $('#mgrDlg').close();
  asideHtml = '';
  await refresh();
};
$('#hqFilter').onclick = e => {
  const b = e.target.closest('[data-hf]'); if (!b) return;
  hqFilter = b.dataset.hf;
  for (const x of document.querySelectorAll('#hqFilter button')) x.classList.toggle('on', x === b);
  hqHtml = ''; renderHq();
};
$('#hqQ').oninput = e => { hqQuery = e.target.value; hqHtml = ''; renderHq(); };
$('#hqAside').onclick = e => {
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.job) return jobAct(d.job, d.op, e.target.closest('button'));
  if (d.n) { cmdIn.value = `${cmdIn.value.trimEnd()}${cmdIn.value.trim() ? '\n' : ''}${d.n}/ ${d.draft ?? ''}`; syncCmd(); cmdIn.focus(); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length); }
};
let briefing = false, briefErr = '', quietAll = false, hqHtml = '';
function renderHq() {
  const allRows = hqRows(), jobs = DASHDATA?.jobs ?? [];
  renderMgr(allRows, jobs);
  const q = hqQuery.trim().toLowerCase();
  const rows = allRows.filter(r => {
    if (q && !(String(r.n ?? '').includes(q) || (r.name ?? '').toLowerCase().includes(q) || r.talks.some(t => (t.title ?? '').toLowerCase().includes(q) || (t.line ?? '').toLowerCase().includes(q)))) return false;
    if (hqFilter === 'need') return r.talks.some(needs);
    if (hqFilter === 'working') return r.talks.some(t => t.status === 'working');
    return true;
  });
  const live = rows.filter(r => r.talks.length), quiet = rows.filter(r => !r.talks.length);
  const nn = allRows.filter(r => r.talks.some(needs)).length, nw = allRows.reduce((a, r) => a + r.talks.filter(t => t.status === 'working').length, 0);
  const nh = jobs.filter(j => j.status === 'held').length;
  $('#hqSum').textContent = briefErr || [nh ? tr('hq.sumHeld', { n: nh }) : '', nn ? tr('hq.sumNeed', { n: nn }) : tr('hq.sumNone'), nw ? tr('hq.sumWorking', { n: nw }) : ''].filter(Boolean).join(' · ');
  $('#hqBrief').disabled = briefing || !allRows.some(r => r.talks.some(needs)); $('#hqBrief').textContent = briefing ? tr('hq.briefing') : tr('hq.brief');
  const talk = (t, r) => { const mine = r.target?.id === t.id;
    return `<button type="button" class="hqt ${t.status} ${t.unseen || t.status === 'blocked' ? 'unseen' : ''}" data-k="${t.kind}" data-go="${esc(t.id)}"><span class="a">${face(t.agents, false, t.id)}<span class="t">${tagDot(t)}${esc(t.title)}</span>${pill(talkWord(t))}${t.kind === 'session' && !t.canReply ? `<span>${esc(tr('hq.readOnlyNote'))}</span>` : ''}<span class="tm">${t.status === 'working' || !t.at ? '' : ago(t.at)}</span></span>${t.status === 'blocked' ? `<span class="b">${esc(tr('hq.blockedHint'))}</span>` : t.line ? `<span class="b">${esc(t.line)}</span>` : ''}</button>
      ${t.draft && mine && r.n && needs(t) && !jobs.some(j => j.target.id === t.id) ? `<button type="button" class="hqd" data-n="${r.n}" data-draft="${esc(t.draft)}" title="${esc(tr('hq.draftTitle'))}">${esc(tr('hq.draftPrefix'))}${esc(t.draft)}</button>` : ''}`; };
  const plug = r => r.servers.length ? `<span class="sv" title="${esc(tr('srv.isOn'))}">${ICON.plug(true)}${r.servers.join(', ')}</span>` : '';
  const html = (live.map(r => `<div class="hq">${r.n ? `<button type="button" class="no" data-n="${r.n}" aria-label="${esc(tr('hq.writeToAria', { n: r.n, name: r.name }))}" title="${esc(tr('hq.writeToTitle'))}">${r.n}</button>` : '<span></span>'}<div><div class="hd">${r.name ? `<button type="button" data-hp="${esc(r.name)}" title="${esc(tr('hq.openProject'))}">${esc(r.name)}</button>${plug(r)}` : `<b>${esc(tr('hq.noProject'))}</b>`}</div>${r.talks.map(t => talk(t, r)).join('')}</div></div>`).join('')
      || `<div class="none"><b>${esc(tr('hq.emptyTitle'))}</b>${esc(tr('hq.emptyDesc'))}</div>`)
    + (quiet.length ? `<div class="hqq"><p>${esc(tr('hq.quietHead', { n: quiet.length }))}</p><div>${quiet.slice(0, quietAll ? 1e9 : 24).map(r => `<button type="button" data-n="${r.n}"><b>${r.n}</b>${esc(r.name)}${r.servers.length ? ICON.plug(true) : ''}</button>`).join('')}${quiet.length > 24 && !quietAll ? `<button type="button" data-quiet>${esc(tr('hq.quietMore', { n: quiet.length - 24 }))}</button>` : ''}</div></div>` : '');
  if (html === hqHtml) return; // 그대로면 다시 그리지 않는다 (누르던 줄과 키보드 자리를 지킨다)
  const box = $('#hqRows'), ae = box.contains(document.activeElement) ? document.activeElement.dataset : null;
  box.innerHTML = hqHtml = html;
  if (ae) box.querySelector(ae.go ? `[data-go="${CSS.escape(ae.go)}"]` : ae.n ? `[data-n="${ae.n}"]` : ae.hp ? `[data-hp="${CSS.escape(ae.hp)}"]` : 'x')?.focus({ preventScroll: true });
}
$('#hqRows').onclick = e => {
  if (longPressed) { longPressed = false; return; } // 길게 눌러 태그 메뉴를 연 손가락이 떼질 때 줄이 열리지 않게
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.job) return jobAct(d.job, d.op, e.target.closest('button'));
  if (d.go) return d.k === 'room' ? open(d.go) : openAgent(d.go);
  if (d.hp) return pickFilter(null, d.hp);
  if ('quiet' in d) { quietAll = true; return renderHq(); }
  if (d.n) { cmdIn.value = `${cmdIn.value.trimEnd()}${cmdIn.value.trim() ? '\n' : ''}${d.n}/ ${d.draft ?? ''}`; syncCmd(); cmdIn.focus(); cmdIn.setSelectionRange(cmdIn.value.length, cmdIn.value.length); }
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
