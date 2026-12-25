// ---------- 지시: 나누기 → 확인 → 보내기. 번호로 쓰면 바로, 이름으로 쓰면 AI가 나눈다 ----------
const cmdIn = $('#cmdIn');
// PLAN = 나눈 항목들, PROJECTS = 고를 수 있는 프로젝트 (받을 방 포함). 사용자가 프로젝트를 바꾸면 받을 곳도 다시 잇는다
let PLAN = null, PLAN_TEXT = '', PROJECTS = []; // PLAN_TEXT = 나눈 글. 취소하면 입력칸으로 돌아온다
const X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
function pickProject(it, path) {
  const d = PROJECTS.find(p => p.path === path);
  if (!d) return;
  // AI가 못 정한 것(애매하거나 못 찾음)을 사용자가 고르면 기억하기를 기본으로 켠다
  if (it.remember === undefined) it.remember = !it.path;
  it.path = d.path; it.name = d.name; it.guess = false;
  if (it.merge && !d.mergeTarget && d.target && (d.target.kind === 'session' || it.commit)) it.merge = false;
  it.target = it.merge ? d.mergeTarget : d.target;
  it.error = it.merge && !d.mergeTarget ? tr('plan.noMerge') : null;
  // AI가 정하지 못했거나 사용자가 바꾼 것만 별칭으로 기억할지 묻는다
  it.askAlias = !!it.said && it.said.toLowerCase() !== d.name.toLowerCase();
}
function projectSelect(it, i) {
  const opt = (p, sel) => `<option value="${esc(p.path)}" ${sel ? 'selected' : ''}>${esc(p.name)}</option>`;
  const cands = PROJECTS.filter(p => it.candidates?.includes(p.path));
  const rest = PROJECTS.filter(p => !it.candidates?.includes(p.path));
  return `<select class="pn ${it.path ? '' : 'none'}" data-proj="${i}" aria-label="${esc(tr('plan.projAria'))}">${it.path ? '' : `<option value="" selected disabled>${esc(tr('plan.pickProj'))}</option>`}`
    + (cands.length ? `<optgroup label="${esc(it.ambiguous ? tr('plan.candidates') : tr('plan.recentProj'))}">${cands.map(p => opt(p, p.path === it.path)).join('')}</optgroup><optgroup label="${esc(tr('plan.otherProj'))}">${rest.map(p => opt(p, p.path === it.path)).join('')}</optgroup>` : rest.map(p => opt(p, p.path === it.path)).join(''))
    + '</select>';
}
// 그대로 보낼지, AI가 판단해서 보낼지. 처음 값은 입력칸에서 고른 것
const howSelect = (it, i) => `<select class="how ${it.by ? 'on' : ''}" data-how="${i}" aria-label="${esc(tr('plan.howAria', { name: it.name }))}"><option value="">${esc(tr('hq.cmdAsIs'))}</option><optgroup label="${esc(tr('plan.aiGroup'))}">${MINE.models.map(m => `<option value="${esc(m.id)}" ${it.by === m.id ? 'selected' : ''}>${esc(tr('plan.howBy', { name: mineName(m) }))}</option>`).join('')}</optgroup></select>`;
const noTalk = it => it.by && !it.merge && !it.after && !['session', 'room'].includes(it.target?.kind);
// 받을 대화 고르기: 열린 세션, 안 끝난 작업 방, 새 작업 채널
const destWord = o => (noOf(o.id) ? `${noOf(o.id)} · ` : '') + (o.kind === 'session' ? `${tr('plan.destSession', { title: o.title })}${o.status === 'working' ? tr('plan.destWorking') : o.status === 'blocked' ? tr('plan.destBlocked') : ''}` : tr('plan.destRoom', { title: o.title }));
function destSelect(it, i) {
  const d = PROJECTS.find(p => p.path === it.path), l = d?.options ?? [];
  if (!it.path && it.target) return esc(`→ ${destWord(it.target)}`); // 프로젝트가 없는 채팅
  if (!l.length) return esc(tr('plan.newWorktree'));
  return `→ <select data-dest="${i}" aria-label="${esc(tr('plan.destAria', { name: it.name }))}">${l.map(o => `<option value="${esc(o.id)}" ${it.target?.id === o.id ? 'selected' : ''}>${esc(destWord(o))}</option>`).join('')}<option value="" ${it.target?.kind === 'new' ? 'selected' : ''}>${esc(tr('plan.newTaskOpt'))}</option></select>`;
}
const canSend = it => !it.error && (it.path || it.target?.id) && it.text.trim() && !noTalk(it);
function renderPlan() {
  syncSeats(); seeTo();
  if (!PLAN) return $('#cmdPlan').innerHTML = '';
  const ok = PLAN.filter(canSend);
  const to = (it, i) => it.error ? `<div class="to err">${esc(it.error)}</div>`
    : it.merge ? `<div class="to merge">${esc(tr('plan.mergeDirect', { title: it.target.title }))}</div>`
    : `<div class="to">${it.after ? `<b>${esc(tr('hq.when', { title: `${it.after.no} ${it.after.title}` }))}</b> ` : howSelect(it, i)}${destSelect(it, i)}</div>${noTalk(it) ? `<div class="to err">${esc(tr('plan.noTalkErr'))}</div>` : ''}`;
  const guess = it => it.guess && it.path && !it.error ? `<div class="to guess">${esc(tr('plan.guessNote'))}${it.why ? ` · ${esc(it.why)}` : ''}</div>` : '';
  const alias = (it, i) => it.askAlias && it.path ? `<label class="to alias"><input type="checkbox" data-alias="${i}" ${it.remember ? 'checked' : ''}> ${esc(tr('plan.aliasCheck', { said: it.said, name: it.name }))}</label>` : '';
  $('#cmdPlan').innerHTML = `${mine(PLAN_TEXT)}${mgrMsg('plan', '', `<div class="text"><p>${esc(tr('hq.planHead'))}</p></div><div class="plan">${PLAN.map((it, i) => `<div class="pi">${it.path || !it.target ? projectSelect(it, i) : `<span class="pn">${esc(tr('hq.noProject'))}</span>`}
    <input data-i="${i}" value="${esc(it.text)}" ${it.merge && !it.error ? 'disabled' : ''} aria-label="${esc(tr('plan.textAria', { name: it.name ?? '' }))}"><button type="button" class="rm" data-rm="${i}" aria-label="${esc(tr('act.remove'))}">${X}</button>${guess(it)}${to(it, i)}${alias(it, i)}</div>`).join('')}
    <div class="pf"><span class="msg">${[[PLAN.filter(it => !it.path && !it.target).length, n => esc(tr('plan.needProj', { n }))], [PLAN.filter(it => it.path && (it.error || noTalk(it))).length, n => esc(tr('plan.skipCount', { n }))]].filter(x => x[0]).map(([n, f]) => f(n)).join(' · ')}</span><button type="button" class="btn ghost sm" data-cancel>${esc(tr('common.cancel'))}</button><button type="button" class="btn sm" data-send ${ok.length ? '' : 'disabled'}>${esc(tr('act.sendCount', { n: ok.length }))}</button></div></div>`)}`;
}
const syncCmd = () => { hint(cmdIn); $('#cmdGo').disabled = !cmdIn.value.trim() || uploading(cmdIn); cmdIn.style.height = 'auto'; cmdIn.style.height = Math.min(cmdIn.scrollHeight, 240) + 'px'; syncSeats(); keepCmd(); seeTo(); };
// 쓰던 지시는 새로고침해도 남긴다. 누구에게 쓰던 것인지와, 쓸 때 보던 프로젝트의 글자도 같이 적는다: 그사이 순서가 바뀌어도 A/는 쓸 때의 A다
let cmdBack = false; // 되살리기 전에는 적지 않는다 (빈 칸으로 덮어쓰지 않게)
function keepCmd() { if (!cmdBack) return; const text = cmdIn.value || PLAN && PLAN_TEXT || ''; if (text.trim()) DRAFTS['hq:cmd'] = { text, seats: [...(SEATS ?? [])], ...(PICKED && { pick: PICKED }) }; else if (DRAFTS['hq:cmd']) delete DRAFTS['hq:cmd']; }
function restoreCmd() { const d = DRAFTS['hq:cmd']; cmdBack = true; if (cmdIn.value) return keepCmd(); if (!d?.text) return; if (d.seats?.length) SEATS = new Map(d.seats); cmdIn.value = d.text; if (d.pick && itemOf(d.pick)) pickTalk(d.pick); else { syncCmd(); renderDash(); } }
const howFace = m => m ? face([m.cli]) : '';
const howId = () => mineOf(HOW)?.id ?? null; // 고른 뒤에 등록에서 뺀 모델이면 원문 그대로 보낸다
const SENDS_TO = { claude: 'Anthropic', codex: 'OpenAI', agy: 'Google', glm: 'Z.AI', opencode: 'OpenCode' };
function renderHow() {
  const now = mineOf(HOW), id = now?.id ?? '';
  const item = (k, t, m) => `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${id === k}" data-how="${esc(k)}">${howFace(m)}${esc(t)}<svg class="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg></button>`;
  $('#cmdHow').innerHTML = `${howFace(now)}<span>${esc(now?.name ?? tr('hq.cmdAsIs'))}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>`;
  $('#cmdHowMenu').innerHTML = `${item('', tr('hq.cmdAsIsFull'))}<div class="g" role="presentation">${esc(tr('hq.cmdAiGroup'))}</div>${MINE.models.map(m => item(m.id, mineName(m), m)).join('') || `<button type="button" role="menuitem" tabindex="-1" data-goset>${esc(tr('set.goAdd'))}</button>`}`;
  $('#cmdHint').textContent = now ? tr('hq.cmdHintAi') + tr('hq.cmdHintTo', { to: SENDS_TO[now.cli] ?? now.cli }) : tr('hq.cmdHintAsIs');
}
// 기본 선택창은 고른 항목을 버튼에 맞춰 열어서 아래 항목이 화면 밖으로 밀린다. 그래서 늘 버튼 위로 여는 메뉴를 쓴다
// 입력칸 영역은 넘치는 것을 자르므로 popover로 맨 위 층에 띄우고 버튼 위에 맞춘다
const howOpen = () => $('#cmdHowMenu').matches(':popover-open');
function howPlace() {
  const m = $('#cmdHowMenu'), r = $('#cmdHow').getBoundingClientRect(); if (!howOpen()) return;
  m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`; m.style.top = `${Math.max(8, r.top - m.offsetHeight - 8)}px`;
}
function howMenu(on, back = true) {
  if (on === howOpen()) return;
  $('#cmdHowMenu').togglePopover(on); $('#cmdHow').setAttribute('aria-expanded', on); howPlace();
  if (on) $('#cmdHowMenu [aria-checked=true]').focus(); else if (back) $('#cmdHow').focus();
}
$('#cmdHow').onclick = () => howMenu(!howOpen());
$('#cmdHowMenu').onclick = e => {
  if (e.target.closest('[data-goset]')) { howMenu(false, false); return openSet('models'); }
  const b = e.target.closest('[data-how]'); if (!b) return;
  HOW = b.dataset.how; try { localStorage.setItem('dugout:how', HOW); } catch {}
  renderHow(); howMenu(false, false); cmdIn.focus();
  if (PLAN) { for (const it of PLAN) it.by = howId(); renderPlan(); }
};
$('.howpick').onkeydown = e => {
  if (!howOpen()) { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); howMenu(true); } return; }
  e.stopPropagation(); // 열려 있는 동안 J, K 같은 화면 단축키가 같이 눌리지 않게
  if (e.key === 'Escape') { e.preventDefault(); return howMenu(false); }
  const l = [...$('#cmdHowMenu').querySelectorAll('button')], i = l.indexOf(document.activeElement), to = { ArrowDown: (i + 1) % l.length, ArrowUp: (i - 1 + l.length) % l.length, Home: 0, End: l.length - 1 }[e.key];
  if (to != null) { e.preventDefault(); l[to].focus(); }
};
$('.howpick').addEventListener('focusout', e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) howMenu(false, false); });
addEventListener('resize', howPlace); // 폰에서 키보드가 내려가며 화면이 바뀌어도 열려 있게
document.addEventListener('pointerdown', e => { if (howOpen() && !e.target.closest('.howpick')) howMenu(false, false); });
renderHow();
cmdIn.oninput = syncCmd;
$('#cmdHelpBtn').onclick = e => { const h = $('#cmdHelp'); h.hidden = !h.hidden; e.currentTarget.setAttribute('aria-expanded', String(!h.hidden)); };
cmdIn.onkeydown = e => { if (e.key === 'Escape' && PICKED && !e.isComposing) { e.preventDefault(); e.stopPropagation(); return unpick(); } if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) { e.preventDefault(); $('#cmdForm').requestSubmit(); } };
const planRows = () => hqRows().filter(r => r.n).map(r => ({ n: r.n, name: r.name, talks: r.talks.map(t => ({ id: t.id, no: t.no, title: t.title, line: (t.line ?? '').slice(0, 300) })) }));
// 쓰는 동안 번호마다 누가 받는지 입력칸 위에 보여 준다. 나누기와 같은 코드가 정한다 (AI는 부르지 않는다)
let toTimer = null, toText = '';
function seeTo() {
  const text = cmdIn.value, box = $('#cmdTo'); clearTimeout(toTimer);
  $('#cmdErr').textContent = '';
  if (PLAN || PICKED || !/^\s*(\d|[A-Za-z]{1,2}\s*[/,])/m.test(text)) { toText = ''; box.hidden = true; return; }
  if (text !== toText) toTimer = setTimeout(async () => {
    const r = await api('/api/plan', { json: { text, rows: planRows(), preview: true } }).then(r => r.json()).catch(() => null); if (cmdIn.value !== text || PLAN || $('#cmdPlan .dskel')) return;
    toText = text; const by = itemsById(), l = PICKED ? [] : r?.items ?? [];
    box.innerHTML = l.map(it => { const x = by.get(it.target?.id);
      return `<span class="tochip ${it.error ? 'no' : ''}"><b>${esc(it.no ?? '')}</b>${it.error ? esc(it.error) : `${x ? face(x.agent ? [x.agent] : (x.members ?? []).map(m => m.cli), false, null, true) : ''}<span>${esc(it.merge ? tr('plan.toMerge', { title: it.target.title }) : it.target?.id ? it.target.title : tr('plan.newTaskOpt'))}</span>${it.name ? `<small>${esc(it.name)}</small>` : ''}`}</span>`; }).join('');
    box.hidden = !l.length;
  }, 200);
}
$('#cmdForm').onsubmit = async e => {
  e.preventDefault();
  const text = cmdIn.value.trim(); if (!text || $('#cmdGo').disabled) return;
  if (PICKED) return answerTalk(text);
  if (text === tr('hq.brief')) { cmdIn.value = ''; syncCmd(); return openBrief(); }
  const rows = planRows();
  $('#cmdGo').disabled = true; $('#cmdGo').textContent = tr('hq.splitting'); PLAN = null; PLAN_TEXT = text;
  $('#cmdPlan').innerHTML = `${mine(text)}<div class="dskel"></div>`; $('#cmdTo').hidden = true; $('#hqFeed').scrollTop = 1e9;
  const r = await (await api('/api/plan', { json: { text, rows } })).json().catch(() => ({ error: tr('common.netError') }));
  $('#cmdGo').textContent = tr('hq.cmdSend');
  if (r.error) { $('#cmdPlan').innerHTML = `${mine(text)}<div class="res"><div class="no">${esc(r.error)}</div></div>`; return syncCmd(); }
  if (cmdIn.value.trim() === text) cmdIn.value = '';
  PLAN = r.items.map(it => ({ ...it, by: howId() })); PROJECTS = r.projects ?? []; syncCmd(); renderPlan(); $('#hqFeed').scrollTop = 1e9;
  $('#cmdPlan [data-send]:not(:disabled)')?.focus(); // 맞으면 Enter 한 번 더로 보낸다
};
$('#cmdPlan').oninput = e => { const i = e.target.dataset.i; if (i != null) PLAN[i].text = e.target.value; };
$('#cmdPlan').onchange = e => {
  const d = e.target.dataset;
  if (d.proj != null) { pickProject(PLAN[d.proj], e.target.value); renderPlan(); }
  else if (d.dest != null) { const it = PLAN[d.dest]; it.guess = false; it.target = PROJECTS.find(p => p.path === it.path)?.options.find(o => o.id === e.target.value) ?? { kind: 'new' }; renderPlan(); }
  else if (d.how != null) { const v = e.target.value; PLAN[d.how].by = v || null; renderPlan(); }
  else if (d.alias != null) PLAN[d.alias].remember = e.target.checked;
};
$('#cmdPlan').onclick = async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.rm != null) { PLAN.splice(Number(t.dataset.rm), 1); if (!PLAN.length) return dropPlan(); return renderPlan(); }
  if ('cancel' in t.dataset) return dropPlan();
  if ('send' in t.dataset) {
    const items = PLAN.filter(canSend), said = PLAN_TEXT;
    t.disabled = true; t.textContent = tr('common.sending');
    // 기억하기로 한 별칭부터 저장한다 (실패해도 지시는 보낸다)
    for (const it of items.filter(it => it.askAlias && it.remember)) await api('/api/aliases', { json: { alias: it.said, path: it.path } }).catch(() => {});
    const r = await (await api('/api/dispatch', { json: { items } })).json().catch(() => ({ error: tr('common.netError') }));
    if (r.error) { t.disabled = false; renderPlan(); return $('#cmdPlan').insertAdjacentHTML('beforeend', `<div class="res"><div class="no" role="alert">${esc(r.error)}</div></div>`); }
    // 보낸 것은 기록에 남아 감독과의 대화에 이어진다. 못 보낸 것만 입력칸으로 돌아온다
    const to = r.results.map((x, i) => { const it = items[i]; return { id: x.id ?? it.target?.id, no: it.no, title: itemOf(x.id ?? it.target?.id)?.title ?? it.target?.title ?? it.name, text: it.text, after: it.after && `${it.after.no} ${it.after.title}`, ok: x.ok, msg: x.ok ? '' : x.text }; });
    const e = await api('/api/hq/log', { json: { me: said, to } }).then(r => r.ok ? r.json() : null).catch(() => null); if (e) (DASHDATA.hqLog ??= []).push(e);
    const bad = to.filter(x => !x.ok); PLAN = null; $('#cmdPlan').innerHTML = '';
    if (bad.length && !cmdIn.value.trim()) cmdIn.value = bad.map(x => `${x.no ? `${x.no}/ ` : ''}${x.text}`).join('\n');
    syncCmd(); cmdIn.focus(); await refresh(); $('#hqFeed').scrollTop = 1e9;
  }
};
function dropPlan() { PLAN = null; if (!cmdIn.value.trim()) cmdIn.value = PLAN_TEXT; renderPlan(); syncCmd(); cmdIn.focus(); }
function openCmd() { openMgr(); cmdIn.focus(); }
