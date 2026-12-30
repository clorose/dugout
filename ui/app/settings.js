// ---------- 설정 창과 첫 실행 안내 ----------
// 내 모델과 기능별 모델은 lib/models.mjs(GET·POST /api/models), 설치·로그인 상태는 lib/setup.mjs(GET /api/setup)가 원본이다.
// 언어·테마와 대화 저장 칸은 index.html에 있고 core.js·input.js·session.js가 움직인다
let MINE = { models: [], base: null, fns: {}, functions: [], fresh: false }; // 내 모델. 지시 바·새 채널·감독 설정도 이것을 읽는다
let SETUP = null; // [{ id, label, installed, login, installs, loginCmd }]. 아직 확인하지 못했으면 null
const LISTS = {}; // CLI마다 고를 수 있는 모델. 펼쳤을 때 받는다
let setTab = 'models', setErr = '', setArm = null; // setArm = 한 번 더 누르면 뺄 모델
const setOpen = new Set(), setQ = {}, setHow = {}; // 모델 고르기를 펼친 CLI, 찾는 글, 고른 설치 방법
const mineOf = id => MINE.models.find(m => m.id === id) ?? null;
const setAis = () => SETUP ?? ADAPTERS.filter(a => a.id !== 'cursor');
const aiOf = cli => setAis().find(a => a.id === cli) ?? { id: cli, label: cli };
const aiState = a => !SETUP ? 'wait' : !a.installed ? 'off' : a.login;
const aiUsable = a => ['yes', 'unknown'].includes(aiState(a));
const fullName = m => m.name.startsWith(aiOf(m.cli).label) ? mineName(m) : `${aiOf(m.cli).label} · ${mineName(m)}`;
const fnName = f => tr(`set.fn.${f}`);
const usedBy = id => [...(MINE.base === id ? [tr('set.base')] : []), ...MINE.functions.filter(f => MINE.fns[f] === id).map(fnName)];

async function loadMine() {
  try { const r = await api('/api/models').then(x => x.json()); if (r.models) { MINE = r; renderHow(); } } catch { return false; }
}
// 고치기. 여러 개를 빨리 눌러도 누른 순서대로 보내고, 마지막 답이 온 뒤에 한 번만 다시 그린다 → 고쳤으면 true
let editing = Promise.resolve(), editsLeft = 0;
function editMine(change) {
  editsLeft++;
  return editing = editing.then(async () => {
    const r = await api('/api/models', { json: change }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
    setErr = r.error ?? ''; if (!r.error) MINE = r;
    if (--editsLeft === 0) { renderHow(); renderSet(); refresh().catch(() => {}); }
    return !r.error;
  });
}
let checking = false;
async function loadSetup() {
  if (checking) return;
  checking = true; renderSet();
  const r = await api('/api/setup').then(x => x.json()).catch(() => null);
  checking = false;
  if (Array.isArray(r)) {
    const was = new Set(SETUP?.filter(aiUsable).map(a => a.id)); SETUP = r; setErr = '';
    // 첫 실행 안내에서는 연결된 AI의 모델을 바로 펼쳐 둔다
    if (!$('#firstView').hidden) for (const a of SETUP) if (aiUsable(a) && !was.has(a.id)) setOpen.add(a.id);
    for (const c of setOpen) needList(c);
  } else setErr = tr('common.netError');
  renderSet(true);
}
// 구독 한도를 얼마나 썼는지 (lib/usage.mjs). 내 모델 탭이나 채팅의 사용량 칸을 보고 있을 때만 읽는다. undefined = 아직, null = 못 읽었다
let USAGE = {}, usageBusy = false;
const useOpen = () => $('#people').classList.contains('open') && $('#people').dataset.view === 'use' && !$('#chat').hidden;
async function loadUsage(fresh = false) {
  if (usageBusy || !useOpen() && (!$('#setDlg').open || setTab !== 'models')) return;
  usageBusy = true; const r = await api(`/api/usage${fresh ? '?fresh=1' : ''}`).then(x => x.ok ? x.json() : null).catch(() => null); usageBusy = false;
  USAGE = r ?? Object.fromEntries(setAis().map(a => [a.id, USAGE[a.id] ?? null])); renderSet(true); drawSubUse();
}
const USES = ['claude', 'codex', 'agy']; // 한도를 읽을 수 있는 AI
const resetText = at => { const d = new Date(at), near = at - Date.now() < 86_400_000; return tr('use.reset', { time: near ? hm(at) : d.toLocaleDateString(I18N.locale || 'ko-KR', { month: 'short', day: 'numeric' }) }); };
function useHtml(a) {
  if (!USES.includes(a.id) || aiState(a) !== 'yes') return '';
  return useRows(USAGE[a.id]);
}
function useRows(l) {
  if (!l) return `<p class="ai-use none">${esc(tr(l === null ? 'use.failed' : 'use.loading'))}</p>`;
  const one = w => { const name = tr(`use.${w.kind}`), say = tr('use.aria', { name, pct: w.used }); return `<span class="use1"><span class="ring ${levelOf(w.used)}" role="img" aria-label="${esc(say)}" title="${esc(say)}">${ringSvg(w.used)}</span><span>${esc(name)} <b>${w.used}%</b></span>${w.at ? `<small>${esc(resetText(w.at))}</small>` : ''}</span>`; };
  return l.map(g => `<div class="ai-use">${g.name ? `<span class="use-g">${esc(g.name)}</span>` : ''}${g.windows.map(one).join('')}</div>`).join('');
}
// 채팅의 사용량 칸: 이 기기에서 한도를 읽은 AI 모두. 이 채팅의 AI가 맨 앞이고, 못 읽었다는 말도 이 채팅의 AI만 한다. 다른 기기의 채팅은 계정이 다를 수 있어 보이지 않는다
function drawSubUse() {
  const box = $('#subUse'), mine = (curState?.members ?? []).map(m => m.cli ?? m.id), ids = [...USES].sort((a, b) => mine.includes(b) - mine.includes(a)), wait = !Object.keys(USAGE).length;
  const l = !useOpen() || isFar(current) ? [] : ids.filter(id => USAGE[id] || (wait || USAGE[id] === null) && mine.includes(id));
  const html = l.length ? `<h2>${esc(tr('use.sub'))}</h2>${l.map(id => `<div class="sub1"><div class="subh">${av(id, aiOf(id).label, 'sm')}<b>${esc(aiOf(id).label)}</b></div>${useRows(USAGE[id])}</div>`).join('')}` : ''; if (box.was !== html) box.innerHTML = box.was = html;
}
const needList = cli => { if (!LISTS[cli]?.length) modelsOf(cli).then(l => { LISTS[cli] = l; renderSet(true); }); };

const setCmd = cmd => `<div class="cmdline"><code tabindex="0">${esc(cmd)}</code><button type="button" class="btn ghost sm" data-cp="${esc(cmd)}">${esc(tr('act.copy'))}</button></div>`;
const wayOf = a => a.installs[setHow[a.id]] ? setHow[a.id] : Object.keys(a.installs)[0]; // 맨 앞이 추천
const wayBtns = a => `<div class="seg how" role="group" aria-label="${esc(tr('set.howAria', { name: a.label }))}">${Object.keys(a.installs).map((w, i) => `<button type="button" data-way="${esc(`${a.id}:${w}`)}" class="${w === wayOf(a) ? 'on' : ''}" aria-pressed="${w === wayOf(a)}">${esc(w)}${i ? '' : `<small><i aria-hidden="true">★</i> ${esc(tr('set.pick'))}</small>`}</button>`).join('')}</div>`;
const countText = n => tr('set.count', { n });
function setPicks(cli) {
  const all = LISTS[cli], q = (setQ[cli] ?? '').trim(), num = n => n.toLocaleString(I18N.locale || 'ko');
  if (!all) return { n: '', html: `<p class="ai-none">${esc(tr('common.loading'))}</p>` };
  const l = q ? all.filter(x => `${x.name} ${x.id}`.toLowerCase().includes(q.toLowerCase())) : all;
  return { n: countText(q ? `${num(l.length)} / ${num(all.length)}` : num(all.length)),
    html: l.map(x => { const id = `${cli}:${x.id}`; return `<label><input type="checkbox" data-m="${esc(id)}" data-name="${esc(x.name)}"${mineBare(id) ? ' checked' : ''}><span class="nm">${esc(x.name)}</span>${x.name === x.id ? '' : `<code>${esc(x.id)}</code>`}</label>`; }).join('')
      + (q && !all.some(x => x.id === q) ? `<button type="button" class="pick-add" data-addm="${esc(`${cli}:${q}`)}">${esc(tr('set.addTyped', { name: q }))}</button>` : !all.length ? `<p class="ai-none">${esc(tr('set.emptyList'))}</p>` : '') };
}
function dropNote(m) {
  if (MINE.base !== m.id) return tr('set.dropFn', { list: usedBy(m.id).join(', ') });
  const next = MINE.models.find(x => x.id !== m.id);
  return next ? tr('set.dropBase', { name: fullName(next) }) : tr('set.dropLast');
}
// 내 모델마다 노력 수준. 고를 수 있는 AI(Claude, Codex)만 보인다
function effortSel(m) {
  if (!ADAPTERS.find(a => a.id === m.cli)?.effort) return '';
  const can = effortsOf(m.cli, splitModel(m.model).model), l = m.effort && !can.includes(m.effort) ? [...can, m.effort] : can; if (!l.length) return '';
  return `<select class="set-sel ef" data-ef="${esc(m.id)}" aria-label="${esc(tr('effort.aria', { name: m.name }))}"><option value="">${esc(tr('effort.follow'))}</option>${l.map(e => `<option value="${e}"${e === m.effort ? ' selected' : ''}>${esc(effortName(e))}</option>`).join('')}</select>`;
}
// 노력 수준이 붙었든 아니든 등록한 그 모델
const mineBare = id => MINE.models.find(m => `${m.cli}:${splitModel(m.model).model ?? ''}` === id) ?? null;
const AI_WORD = { wait: ['', 'set.checking'], yes: ['yes', 'set.on'], no: ['no', 'setup.needLogin'], unknown: ['', 'set.unknown'], off: ['off', 'set.gone'] };
function setAi(a, first) {
  const st = aiState(a), [cls, word] = AI_WORD[st], can = aiUsable(a), open = can && setOpen.has(a.id), mine = MINE.models.filter(m => m.cli === a.id);
  const rows = mine.map(m => { const arm = setArm === m.id; return `<li class="${arm ? 'arm' : ''}"><span class="nm">${esc(m.name)}</span><span class="use">${esc(arm ? dropNote(m) : usedBy(m.id).join(', '))}</span>${arm ? '' : effortSel(m)}<button type="button" class="rm${arm ? ' armed' : ''}" data-drop="${esc(m.id)}" aria-label="${esc(arm ? tr('set.removeSure') : tr('set.removeAria', { name: m.name }))}">${esc(tr(arm ? 'set.removeSure' : 'set.remove'))}</button></li>`; }).join('');
  const p = open && setPicks(a.id);
  return `<section class="ai" data-ai="${a.id}"><div class="ai-h">${av(a.id, a.label, 'sm')}<b>${esc(a.label)}</b><span class="ai-st ${cls}"><i></i>${esc(tr(word))}</span>`
    + (can ? `<button type="button" class="btn ghost sm" data-pick="${a.id}" aria-expanded="${open}">${esc(tr(open ? 'set.fold' : 'set.addModel'))}</button>` : st === 'off' ? wayBtns(a) : '') + `</div><div class="ai-b">${first ? '' : useHtml(a)}`
    + (a.id === 'glm' && ['off', 'no'].includes(st) ? `<p class="ai-note">${esc(tr('set.glmNote'))}</p>` : '')
    + (st === 'off' ? setCmd(a.installs[wayOf(a)]) : st === 'no' || st === 'unknown' ? setCmd(a.loginCmd) : '')
    + (rows && !(first && open) ? `<ul class="mdls">${rows}</ul>` : can && !open ? `<p class="ai-none">${esc(tr('set.noModel'))}</p>` : '')
    + (p ? `<div class="pick"><div class="pick-q"><input type="search" data-sq="${a.id}" value="${esc(setQ[a.id])}" placeholder="${esc(tr('set.search'))}" aria-label="${esc(tr('set.searchAria', { name: a.label }))}" autocomplete="off" spellcheck="false"><span data-n>${esc(p.n)}</span></div><div class="pick-l">${p.html}</div></div>` : '')
    + '</div></section>';
}
const recheckBtn = () => `<button type="button" class="btn ghost sm" data-recheck ${checking ? 'disabled' : ''}>${esc(tr(checking ? 'set.checking' : 'set.recheck'))}</button>`;
function fnWarn(id) {
  const m = mineOf(id), a = m && aiOf(m.cli), st = a && aiState(a); if (!['no', 'off'].includes(st)) return '';
  return `<p class="fn-warn">${esc(tr(st === 'no' ? 'set.needLoginFor' : 'set.needInstallFor', { name: a.label }))} <button type="button" data-tab="models">${esc(tr('set.showHow'))}</button></p>`;
}
// fn이 없으면 기본 모델
const fnRow = (fn, name, desc) => { const id = fn ? MINE.fns[fn] : MINE.base, k = fn ? `f-${fn}` : 'fbase'; return `<div class="fn${fn ? '' : ' base'}"><label for="${k}"><b>${esc(name)}</b><span>${esc(desc)}</span></label><button type="button" class="mp-btn box" id="${k}" data-fnpick="${fn}" aria-haspopup="dialog">${fnFace(id, !!fn)}</button>${fnWarn(id)}</div>`; };
const setFns = () => fnRow('', tr('set.base'), tr('set.baseDesc')) + MINE.functions.map(f => fnRow(f, fnName(f), tr(`set.fn.${f}Desc`))).join('');
const pickFn = (btn, fn) => openFnPick(btn, fn ? MINE.fns[fn] : MINE.base, !!fn, async (id, name) => await editMine(fn ? { op: 'fn', fn, id, name } : { op: 'base', id, name }) ? '' : setErr);
const setModels = () => `<div class="set-top"><p class="set-lead">${esc(tr('set.modelsLead'))}</p>${recheckBtn()}</div>${[...setAis()].sort((a, b) => (aiState(a) === 'off') - (aiState(b) === 'off')).map(a => setAi(a, false)).join('')}`;
function firstHtml() {
  const err = setErr ? `<p class="err-text" role="alert">${esc(setErr)}</p>` : '';
  const foot = say => `<div class="first-foot"><span>${esc(say)}</span>${MINE.models.length ? '' : `<button type="button" class="btn ghost" data-start>${esc(tr('first.skip'))}</button>`}<button type="button" class="btn" data-start${MINE.models.length ? '' : ' disabled'}>${esc(tr('first.start'))}</button></div>`;
  const head = k => `<h1 id="firstH">${esc(tr(`first.${k}`))}</h1><div class="set-top"><p class="set-lead">${esc(tr(`first.${k}Desc`))}</p>${recheckBtn()}</div>${err}`;
  if (!SETUP) return `<div class="first">${head('checking')}${checking ? '<div class="dskel"></div><div class="dskel"></div><div class="dskel"></div>' : ''}${foot('')}</div>`;
  const ready = SETUP.some(aiUsable), rank = a => aiUsable(a) ? 0 : aiState(a) === 'no' ? 1 : 2;
  return `<div class="first">${head(ready ? 'choose' : 'connect')}${[...SETUP].sort((a, b) => rank(a) - rank(b)).map(a => setAi(a, true)).join('')}${foot(MINE.models.length ? tr('first.picked', { n: MINE.models.length }) : tr(ready ? 'first.needPick' : 'first.needAi'))}</div>`;
}

// 다시 그려도 보던 자리와 초점이 그대로 있게 한다
const drawn = new WeakMap();
function setDraw(box, html, scroller = box) {
  if (drawn.get(box) === html && box.firstChild) return;
  const on = box.contains(document.activeElement) ? document.activeElement : null, top = scroller.scrollTop;
  const key = on && (on.id ? `#${CSS.escape(on.id)}` : (([k, v]) => k && `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`)(Object.entries(on.dataset)[0] ?? [])), caret = on?.type === 'search' ? on.selectionStart : null;
  const lists = new Map([...box.querySelectorAll('[data-ai]')].map(s => [s.dataset.ai, s.querySelector('.pick-l')?.scrollTop ?? 0]));
  box.innerHTML = html; drawn.set(box, html);
  for (const s of box.querySelectorAll('[data-ai]')) { const l = s.querySelector('.pick-l'); if (l) l.scrollTop = lists.get(s.dataset.ai) ?? 0; }
  scroller.scrollTop = top;
  const to = key && box.querySelector(key); if (to) { to.focus({ preventScroll: true }); if (caret != null) to.setSelectionRange(caret, caret); }
  keepPick();
}
const setBoxes = () => [$('#firstView'), $('#setDlg')];
// late = 사용자가 누른 것이 아니라 늦게 온 답이라 다시 그린다. 누르는 중이면 뗀 뒤에, 모델을 찾는 글을 쓰는 중이면 목록만 바꾼다 (한글이 끊기지 않게)
let setPress = false, setLate = false;
addEventListener('pointerdown', e => { setPress = setBoxes().some(b => b.contains(e.target)); }, true);
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { if (!setPress) return; setPress = false; if (setLate) setTimeout(() => renderSet(true), 0); }, true);
function renderSet(late = false) {
  // 등록한 모델이 있는 AI의 로그인이 풀렸으면 메뉴에 알린다
  $('#setAlert').hidden = !SETUP || !MINE.models.some(m => aiState(aiOf(m.cli)) === 'no');
  if (late && setPress) { setLate = true; return; }
  setLate = false;
  if (late && document.activeElement?.dataset.sq) return paintPicks(document.activeElement);
  if (!$('#firstView').hidden) setDraw($('#firstView'), firstHtml());
  if (!$('#setDlg').open) return;
  archHint(); // 창을 연 채 언어를 바꿔도 고른 언어로
  for (const t of document.querySelectorAll('.set-tabs [role=tab]')) { const on = t.dataset.tab === setTab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $(`#setPane-${t.dataset.tab}`).hidden = !on; }
  $('#setErr').textContent = ['models', 'fns'].includes(setTab) ? setErr : '';
  if (setTab === 'models') setDraw($('#setPane-models'), setModels(), $('#setBody'));
  if (setTab === 'fns') setDraw($('#setPane-fns'), setFns(), $('#setBody'));
}
function paintPicks(input) {
  const p = setPicks(input.dataset.sq), box = input.closest('.pick');
  box.querySelector('[data-n]').textContent = p.n; box.querySelector('.pick-l').innerHTML = p.html;
  for (const b of setBoxes()) for (const el of [b, ...b.querySelectorAll('[role=tabpanel]')]) drawn.delete(el);
}
const goTab = t => { setTab = t; setArm = null; setErr = ''; renderSet(); drawTimes(); drawNote(); drawIgn(); if (t === 'look') drawFont(); $('#setBody').scrollTop = 0; };
function openSet(tab = setTab) {
  if (!$('#setDlg').open) { setArm = null; setErr = ''; fillArchSet(); fillOrcaSet(); fillFmt(); $('#setDlg').show(); $('#setBody').focus(); }
  goTab(tab); loadMine().then(() => renderSet(true)); loadSetup(); loadUsage();
}
// Orca 접속 정보를 읽어도 되는지. 체크하면 바로 적용한다
async function fillOrcaSet() { $('#orcaErr').textContent = ''; const r = await api('/api/orca-link').then(x => x.json()).catch(() => null); if (r) $('#orcaLink').checked = r.on; }
$('#orcaLink').onchange = async e => {
  const box = e.target, on = box.checked; $('#orcaErr').textContent = '';
  const r = await api('/api/orca-link', { json: { on } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  box.checked = r.on ?? !on; if (r.error) $('#orcaErr').textContent = r.error;
  if (currentAgent) loadAgent(currentAgent, true);
};
// 첫 실행 안내를 떠나면(시작·건너뛰기·왼쪽 메뉴) 다시 뜨지 않게 지금 목록을 적어 둔다
function leaveFirst() { $('#firstView').hidden = true; setOpen.clear(); editMine({ op: 'start' }); }

for (const box of setBoxes()) {
  box.addEventListener('click', e => {
    if (e.target.closest('.mp')) return; // 모델 고르기 창은 picker.js가 맡는다
    const b = e.target.closest('button'), d = b?.dataset;
    if (!d) { if (setArm) { setArm = null; renderSet(); } return; }
    if (d.drop) {
      if (usedBy(d.drop).length && setArm !== d.drop) { setArm = d.drop; return renderSet(); }
      setArm = null; return editMine({ op: 'remove', id: d.drop });
    }
    if (setArm) { setArm = null; renderSet(); }
    if (d.fnpick != null) pickFn(b, d.fnpick);
    else if (d.tab) { goTab(d.tab); loadUsage(); $(`#setTab-${d.tab}`).focus(); }
    else if (d.way) { const [c, w] = d.way.split(':'); setHow[c] = w; renderSet(); }
    else if (d.pick) { if (!setOpen.delete(d.pick)) { setOpen.add(d.pick); needList(d.pick); } setQ[d.pick] = ''; renderSet(); box.querySelector(`[data-sq="${d.pick}"]`)?.focus(); }
    else if (d.addm) { const c = d.addm.slice(0, d.addm.indexOf(':')); editMine({ op: 'add', id: d.addm }).then(ok => { if (ok) { setQ[c] = ''; setOpen.delete(c); renderSet(); } }); }
    else if (d.cp) { navigator.clipboard ? navigator.clipboard.writeText(d.cp).then(() => true, () => false).then(said) : said(false); function said(ok) { b.textContent = tr(ok ? 'act.copied' : 'common.copyFail'); setTimeout(() => { if (b.isConnected) b.textContent = tr('act.copy'); }, 1400); } }
    else if ('recheck' in d) { loadSetup(); loadUsage(true); }
    else if ('start' in d) showDash();
  });
  box.addEventListener('change', e => {
    const d = e.target.dataset, id = e.target.value;
    if (d.m) editMine(e.target.checked ? { op: 'add', id: d.m, name: d.name } : { op: 'remove', id: mineBare(d.m)?.id ?? d.m });
    else if (d.ef) editMine({ op: 'effort', id: d.ef, effort: id || null });
  });
  box.addEventListener('input', e => { if (!e.target.dataset.sq) return; setQ[e.target.dataset.sq] = e.target.value; paintPicks(e.target); });
}
$('#setBtn').onclick = () => openSet();
$('#setClose').onclick = () => $('#setDlg').close();
$('#setScrim').addEventListener('mousedown', e => { e.preventDefault(); if (!MP) $('#setDlg').close(); }); // 모델 고르기 창이 떠 있으면 그것만 닫는다
// showModal로 띄우면 브라우저가 뒤에 있는 대화를 통째로 다시 계산해서, 대화가 길수록 늦게 열린다. 그래서 show로 띄우고 가림막·Esc·Tab은 여기서 맡는다
document.addEventListener('keydown', e => {
  const d = $('#setDlg'); if (!d.open || e.defaultPrevented || e.isComposing || document.querySelector('dialog:modal')) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return MP ? closePick(true) : d.close(); } // 뒤에 열어 둔 대화까지 닫히지 않게 여기서 멈춘다
  if (e.key !== 'Tab') return;
  const l = [...d.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter(x => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length), on = document.activeElement, first = l[0], last = l.at(-1);
  if (!d.contains(on) || on === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
});
$('#setDlg').addEventListener('close', () => closePick());
$('.set-tabs').addEventListener('keydown', e => {
  const l = [...document.querySelectorAll('.set-tabs [role=tab]')], n = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!n) return;
  e.preventDefault(); const t = l[(l.findIndex(x => x.dataset.tab === setTab) + n + l.length) % l.length]; goTab(t.dataset.tab); t.focus();
});
// 터미널에서 설치하거나 로그인하고 돌아오면 다시 확인한다
addEventListener('focus', () => { loadMine().then(() => renderSet(true)); if ($('#setDlg').open || !$('#firstView').hidden) loadSetup(); loadUsage(); });
