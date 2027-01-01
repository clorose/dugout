// ---------- 모델·노력 수준 고르기 ----------
// 입력칸 아래의 버튼을 누르면 위로 뜨는 창: 찾기, 왼쪽에 AI, 오른쪽에 모델, 아래에 노력 수준.
// 1:1 방(다른 AI로도 바꾼다), 새 채널의 자리, 열린 세션(Orca 채팅, 터미널의 Claude), 토론 참가자 카드가 같이 쓴다.
// 모델은 "opus@high"처럼 노력 수준을 뒤에 붙여 나른다 (lib/effort.mjs)
const effortName = e => (MINE.efforts ?? []).includes(e) ? tr(`effort.${e}`) : e;
function splitModel(s) {
  const m = /^(.*)@([a-z]+)$/.exec(s ?? '');
  return m && (MINE.efforts ?? []).includes(m[2]) ? { model: m[1] || null, effort: m[2] } : { model: s || null, effort: null };
}
const joinModel = (model, effort) => (model ?? '') + (effort ? `@${effort}` : '') || null;
// 받아 둔 목록. 없으면 받아 오고 버튼을 다시 그린다 (로그인 전이라 비어 있으면 1분 뒤에 다시 묻는다)
const LISTED_AT = {};
function modelsIn(cli) {
  if (!LISTS[cli]?.length && !(Date.now() - LISTED_AT[cli] < 60e3)) { LISTED_AT[cli] = Date.now(); modelsOf(cli).then(l => { LISTS[cli] = l; if (l.length) { redrawPicks(); renderSet(true); if (!$('#newView').hidden) renderSeats(); } if (MP) paintPick(); }); }
  return LISTS[cli] ?? [];
}
// Orca 채팅은 Orca가 준 목록(list)을 쓴다
// 기록에 적힌 이름(claude-opus-5-5)과 목록의 별칭(opus)을 같은 이름으로 보인다
function modelName(cli, id, list = modelsIn(cli)) {
  const hit = list.find(x => x.id === id); if (hit) return hit.name;
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id ?? '');
  return c ? `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ''}` : id ? id.split('/').pop() : tr('common.defaultModel');
}
// 모델을 고르지 않았을 때 실제로 켜지는 모델의 이름 (그 AI의 설정에 적힌 것). 모르면 null
const usualOf = cli => itemOf(current)?.source !== 'peer' && ADAPTERS.find(a => a.id === cli)?.usual || {}; // 다른 기기의 채팅이면 그 기기의 설정을 모른다
const usualName = cli => { const u = usualOf(cli); return u.model ? mineName({ name: modelName(cli, u.model), effort: u.effort }) : null; };
const mineName = m => [m.name, m.effort && effortName(m.effort)].filter(Boolean).join(' · ');
// 방 기록과 참가자 목록에 적는 이름
const modelText = s => { const { model, effort } = splitModel(s); return [model ? model.split('/').pop() : tr('common.defaultModel'), effort && effortName(effort)].filter(Boolean).join(' · '); };
// 그 모델에서 고를 수 있는 노력 수준. 기본 모델이거나 목록에 없는 모델이면 그 AI의 모든 모델이 받는 것만
function effortsOf(cli, model, l = modelsIn(cli)) {
  const x = l.find(m => m.id === model || (model && modelName(cli, model, l) === m.name));
  return x ? x.efforts ?? [] : (l[0]?.efforts ?? []).filter(e => l.every(m => m.efforts?.includes(e)));
}

// 노력 수준을 고르지 않았을 때 켜지는 것. 모르면 null (다른 기기의 채팅이면 그 기기의 설정을 모른다)
const defaultOf = (cli, model) => itemOf(current)?.source === 'peer' ? null : (model ? modelsIn(cli).find(m => m.id === model || modelName(cli, model) === m.name)?.effort : null) ?? (usualOf(cli).model === model ? usualOf(cli).effort : null) ?? null;
// "기본(중간)", 모르면 "기본", 노력 수준이 없는 모델이면 빈 글자
const defaultText = (cli, model, key = 'effort.default') => { const e = defaultOf(cli, model); return e ? tr(`${key}Of`, { level: effortName(e) }) : effortsOf(cli, model).length ? tr(key) : ''; };

const ICON_CLOUD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 19a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 10.5a4.3 4.3 0 0 1-.5 8.5z"/></svg>';
const ICON_LAPTOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14v10H5zM3 19h18"/></svg>';
const BTN = new Map(); // 버튼 → 지금 보일 것. 목록이 늦게 와도 이름을 다시 쓴다
const redrawPicks = () => { for (const [b, v] of BTN) if (b.isConnected) drawPickBtn(b, v); else BTN.delete(b); };
// dft = 노력 수준을 고르지 않았으면 기본이 무엇인지 보인다 (열린 세션은 비어 있으면 모르는 것이라 붙이지 않는다)
const faceEffort = v => v.effort ? effortName(v.effort) : v.dft ? defaultText(v.cli, v.model) : '';
const pickFace = v => { const name = v.name ?? modelName(v.cli, v.model, v.list), ef = faceEffort(v); return `${av(v.cli, name, 'sm')}<span class="nm">${esc(name)}</span>${ef ? `<span class="ef">${esc(ef)}</span>` : ''}${v.cloud ? `<span class="cl" role="img" aria-label="${esc(tr('cloud.cloud'))}" title="${esc(tr('cloud.cloud'))}">${ICON_CLOUD}</span>` : ''}${v.off ? '' : ICON_DOWN}`; };
// v = { cli, model, effort, list, off(고를 수 없는 까닭) } | null(숨긴다)
function drawPickBtn(btn, v) {
  btn.hidden = !v; if (!v) { BTN.delete(btn); if (MP?.btn === btn) closePick(); return; }
  BTN.set(btn, v);
  const name = v.name ?? modelName(v.cli, v.model, v.list), html = pickFace(v);
  if (btn.dataset.h !== html) { btn.innerHTML = html; btn.dataset.h = html; }
  btn.disabled = !!v.off; btn.title = v.off ?? tr('common.pickModel');
  btn.setAttribute('aria-label', [tr('common.pickModel'), name, faceEffort(v)].filter(Boolean).join(', '));
}

let MP = null; // 떠 있는 창 { btn, el, cur: { cli, model, effort }, tab, clis, def, apply, busy, next, err }
function closePick(back) {
  if (!MP) return;
  const { btn, el } = MP; MP = null; el.remove(); btn.setAttribute('aria-expanded', 'false');
  if (back) btn.focus();
}
// clis = 고를 수 있는 AI, list = 모델 목록(없으면 그 AI의 목록), def = '기본 모델'도 고를 수 있다, apply({ cli, model, effort }, before) → 오류 글 | ''
//   own = 대화가 아니라 기능에 쓸 모델을 고른다 (openFnPick), fresh = 아직 만들지 않은 채널의 자리라 넘겨받을 대화가 없다, drop = 그 자리를 뺀다 (null = 지금은 못 뺀다)
//   multi = 누를 때마다 하나씩 추가하고 닫기 버튼으로 닫는다 { onAdd({ cli, model, effort }), onEffort?(effort, added), closeOnAdd? }
function openPick(btn, { cur, clis = [cur.cli], list, def = true, apply, own = null, fresh = false, drop, multi = null, cloud = null }) {
  if (MP?.btn === btn) return closePick(true);
  closePick();
  const el = document.createElement('div');
  el.className = 'mp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', tr('common.pickModel'));
  el.innerHTML = `<input type="search" class="mp-q" placeholder="${esc(tr(clis.length > 1 ? 'pick.searchAll' : 'pick.search'))}" aria-label="${esc(tr('pick.search'))}" autocomplete="off" spellcheck="false"><div class="mp-b">${clis.length > 1 ? '<div class="mp-r" role="tablist" aria-orientation="vertical"></div>' : ''}<div class="mp-l"></div></div><div class="mp-f"></div>`;
  (btn.closest('dialog') ?? document.body).append(el); btn.setAttribute('aria-expanded', 'true');
  MP = { btn, el, cur: { ...cur }, was: { ...cur }, tab: cur.cli, clis, list, def, apply, own, fresh, drop, multi, added: null, busy: false, err: '', cloud: cloud && { ...cloud, pick: !!cloud.on, skip: new Set(cloud.skip ?? []), view: null } };
  if (cloud) { el.insertAdjacentHTML('afterbegin', '<div class="mp-c" role="radiogroup"></div>'); if (cloud.on && !cloud.fresh) el.querySelector('.mp-c').hidden = false; if (MP.cloud.pick && MP.cloud.fresh) loadCloud(); }
  paintPick(); placePick();
  el.querySelector('.mp-l .on')?.scrollIntoView({ block: 'nearest' });
  if (matchMedia('(pointer:fine)').matches) el.querySelector('.mp-q').focus(); // 폰에서는 자판이 창을 가리지 않게
}
function placePick() {
  const { btn, el } = MP, r = btn.getBoundingClientRect(), up = r.top - 12, down = innerHeight - r.bottom - 12, below = down > up;
  el.style.maxHeight = `${Math.min(MP.cloud?.pick ? 600 : 440, Math.max(up, down))}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = below ? `${r.bottom + 6}px` : ''; el.style.bottom = below ? '' : `${innerHeight - r.top + 6}px`;
}
const inPick = cli => MP.list ?? modelsIn(cli);
const isCur = (cli, id) => { const c = MP.cur, l = inPick(cli); return !MP.own?.following && cli === c.cli && (id === (c.model ?? '') || (!!id && !!c.model && !l.some(x => x.id === c.model) && modelName(cli, id, l) === modelName(cli, c.model, l))); };
function paintPick() {
  if (MP.menu) return; // 권한 메뉴 (perm.js)도 이 창을 쓴다
  const { el, cur, tab, clis, def, err, own, fresh, drop, multi, added } = MP, q = el.querySelector('.mp-q').value.trim().toLowerCase();
  const cl = MP.cloud, pend = cl?.pick && !cl.on; if (cl) { el.classList.toggle('cloud', cl.pick); paintWhere(); }
  const rail = el.querySelector('.mp-r'), list = el.querySelector('.mp-l'), foot = el.querySelector('.mp-f');
  const row = (cli, x) => {
    if (multi) return `<button type="button" class="mp-m" data-cli="${cli}" data-m="${esc(x.id)}">${q && clis.length > 1 ? av(cli, x.name, 'sm') : ''}<span>${esc(x.name)}</span><i class="mp-plus" aria-hidden="true">+</i></button>`;
    const on = isCur(cli, x.id);
    return `<button type="button" class="mp-m${on ? ' on' : ''}" data-cli="${cli}" data-m="${esc(x.id)}" aria-pressed="${on}">${q && clis.length > 1 ? av(cli, x.name, 'sm') : ''}<span>${esc(x.name)}</span>${on ? '<i aria-hidden="true">✓</i>' : ''}</button>`;
  };
  // 목록이 길면 등록해 둔 내 모델을 위에 따로 모은다
  const rows = cli => {
    let l = inPick(cli); const loading = !MP.list && !LISTS[cli];
    if (!multi && cli === cur.cli && cur.model && !l.some(x => isCur(cli, x.id))) l = [{ id: cur.model, name: modelName(cli, cur.model, l) }, ...l];
    if (own || fresh || multi) for (const m of MINE.models) { const id = m.cli === cli && splitModel(m.model).model; if (id && !l.some(x => x.id === id)) l = [{ id, name: m.name }, ...l]; } // 이름을 직접 적어 등록한 것
    if (q) {
      const hit = l.filter(x => `${x.name} ${x.id} ${aiOf(cli).label}`.toLowerCase().includes(q)).slice(0, 200);
      if (hit.length) return hit.map(x => row(cli, x)).join('');
      return multi && !loading && !l.length && aiOf(cli).label.toLowerCase().includes(q) ? row(cli, { id: '', name: aiOf(cli).label }) : '';
    }
    const top = (own?.follow ? `<button type="button" class="mp-m${own.following ? ' on' : ''}" data-follow aria-pressed="${own.following}"><span>${esc(own.follow)}</span>${own.following ? '<i aria-hidden="true">✓</i>' : ''}</button>` : '') + (def ? row(cli, { id: '', name: !MP.list && usualName(cli) ? tr('set.follow', { name: usualName(cli) }) : tr('common.defaultModel') }) : '');
    if (loading) return `${top}<p>${esc(tr('common.loading'))}</p>`;
    if (!l.length && multi && !def) return top + row(cli, { id: '', name: aiOf(cli).label });
    const mine = (l.length > 12 || multi) ? l.filter(x => MINE.models.some(m => m.cli === cli && splitModel(m.model).model === x.id)) : [];
    const pinMine = mine.length && mine.length < l.length;
    return top + (pinMine ? `<p>${esc(tr('set.tabModels'))}</p>${mine.map(x => row(cli, x)).join('')}<p>${esc(tr('pick.rest'))}</p>` : '') + (pinMine ? l.filter(x => !mine.includes(x)) : l).map(x => row(cli, x)).join('') + (own && !l.length ? `<p>${esc(tr('pick.noModel'))}</p>` : '');
  };
  if (rail) rail.innerHTML = clis.filter(c => !cl?.pick || CLOUD_AIS.includes(c)).map(c => `<button type="button" role="tab" data-tab="${c}" aria-selected="${c === tab && !q}" aria-label="${esc(aiOf(c).label)}" title="${esc(aiOf(c).label)}">${av(c, aiOf(c).label, 'sm')}</button>`).join('');
  const on = document.activeElement, keep = !list.contains(on) ? null : on.dataset.follow != null ? '[data-follow]' : `[data-cli="${on.dataset.cli}"][data-m="${CSS.escape(on.dataset.m)}"]`, top = list.scrollTop;
  list.innerHTML = (q ? clis.map(rows).join('') : rows(tab)) || `<p>${esc(tr('pick.noModel'))}</p>`;
  list.scrollTop = top;
  if (keep) list.querySelector(keep)?.focus({ preventScroll: true });
  const effCli = multi ? (added ? added.cli : tab) : cur.cli;
  const effModel = multi ? (added ? added.model : inPick(tab)[0]?.id ?? null) : cur.model;
  const steps = multi ? effortsOf(effCli, effModel, inPick(effCli))
    : own && (own.following || !cur.model) || (own || fresh) && !q && tab !== cur.cli ? [] : effortsOf(cur.cli, cur.model, inPick(cur.cli));
  const at = steps.indexOf(cur.effort), had = foot.contains(on) ? on.dataset.e : null;
  const other = !multi && !q && !own && !fresh && tab !== cur.cli;
  foot.innerHTML = (other ? `<p class="mp-n">${esc(tr('pick.swapNote', { name: aiOf(tab).label }))}</p>` : steps.length ? `<div class="mp-e"><b>${esc(tr('effort.title'))}</b><span class="v">${esc(cur.effort ? effortName(cur.effort) : defaultText(cur.cli, cur.model ?? usualOf(cur.cli).model ?? null) || tr('effort.default'))}</span>${(def || own || multi) && cur.effort ? `<button type="button" class="mp-d" data-e="">${esc(tr('effort.reset'))}</button>` : ''}</div>
    <div class="mp-s" role="radiogroup" aria-label="${esc(tr('effort.title'))}">${steps.map((e, i) => `<button type="button" role="radio" data-e="${e}" aria-checked="${i === at}" tabindex="${i === Math.max(0, at) ? 0 : -1}" class="${i <= at ? 'fill' : ''}${i === at ? ' at' : ''}" aria-label="${esc(effortName(e))}" title="${esc(effortName(e))}"></button>`).join('')}</div>` : '')
    + (drop !== undefined ? `<button type="button" class="mp-x" data-drop${drop ? '' : ' disabled'}>${esc(tr('new.dropSeat'))}</button>` : '')
    + (err ? `<p class="mp-err" role="alert">${esc(err)}</p>` : '')
    + (multi ? `<div class="mp-acts"><button type="button" class="mp-close" data-close>${esc(tr('common.close'))}</button></div>` : '');
  if (cl) foot.insertAdjacentHTML('beforeend', cloudFoot());
  foot.hidden = !foot.innerHTML;
  if (had != null) (foot.querySelector(`[data-e="${had}"]`) ?? foot.querySelector('.at'))?.focus();
}
// ---------- 로컬과 클라우드 (lib/cloud.mjs) ----------
// cloud = { on: 지금 클라우드인가, fresh: 새 채팅이라 고르기만 한다, load() → 보낼 것, move({ on, skip, cli, model }), give({ skip, model }), url }
const CLOUD_AIS = ['claude'];
function paintWhere() {
  const c = MP.cloud, box = MP.el.querySelector('.mp-c'); box.setAttribute('aria-label', `${tr('cloud.local')}, ${tr('cloud.cloud')}`);
  const had = box.contains(document.activeElement) ? document.activeElement.dataset.where : null;
  box.innerHTML = [['local', ICON_LAPTOP], ['cloud', ICON_CLOUD]].map(([k, i]) => `<button type="button" role="radio" data-where="${k}" aria-checked="${c.pick === (k === 'cloud')}">${i}<span>${esc(tr(`cloud.${k}`))}</span></button>`).join('');
  if (had) box.querySelector(`[data-where="${had}"]`).focus();
}
function loadCloud() {
  const p = MP, c = p.cloud; c.view = null; c.load().catch(() => ({ error: tr('common.netError') })).then(v => { if (MP !== p) return; c.view = v; paintPick(); placePick(); });
}
function pickWhere(cloud) {
  const p = MP, c = p.cloud; if (p.busy || c.pick === cloud) return; c.pick = cloud; p.err = '';
  if (cloud && !CLOUD_AIS.includes(p.cur.cli)) { const n = { cli: CLOUD_AIS[0], model: null, effort: null }; if (c.fresh) p.apply(n, p.cur); Object.assign(p, { cur: n, tab: n.cli }); }
  else if (!cloud && !c.fresh && !c.on) Object.assign(p, { cur: { ...p.was }, tab: p.was.cli });
  if (c.fresh) c.changed(cloud ? [...c.skip] : null);
  if (cloud && !c.on) loadCloud(); paintPick(); placePick();
}
// 보낼 것과 누르는 단추. 눌러야 보낸다
function cloudFoot() {
  const { cloud: c, busy } = MP, btn = (k, key, main = true) => `<button type="button" class="${main ? 'mp-close' : 'mp-give'}" data-cloud="${k}"${busy || c.view?.error ? ' disabled' : ''}>${esc(tr(key))}</button>`;
  if (c.on && !c.fresh) return c.pick ? (c.url ? `<div class="mp-go"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(tr('cloud.open'))}</a></div>` : '') : `<div class="mp-go"><span></span>${btn('home', 'cloud.home')}</div>`;
  if (!c.pick) return '';
  const v = c.view; if (!v) return `<div class="mp-go"><span>${esc(tr('common.loading'))}</span></div>`; if (v.error) return `<p class="mp-err" role="alert">${esc(v.error)}</p>`;
  const row = (k, html) => `<dt>${esc(tr(`cloud.${k}`))}</dt><dd>${html}</dd>`;
  return `<dl class="mp-send">${c.fresh ? '' : row('talk', esc(tr('cloud.talkWhat')))}${row('code', esc(v.changed ? tr('cloud.codeWhat', { n: v.changed }) : tr('cloud.codeClean')))}${v.fresh.length ? row('fresh', v.fresh.map(f => `<label><input type="checkbox" data-fresh="${esc(f)}"${c.skip.has(f) ? '' : ' checked'}><span>${esc(f)}</span></label>`).join('')) : ''}</dl>${v.secret ? `<p class="mp-n">${esc(tr('cloud.secret', { n: v.secret }))}</p>` : ''}<div class="mp-go"><span>${esc(tr('cloud.where'))}</span>${c.fresh ? '' : btn('give', 'cloud.give', false) + btn('move', 'cloud.move')}</div>`;
}
async function cloudDo(k) {
  const p = MP, c = p.cloud; if (p.busy) return; Object.assign(p, { busy: true, err: '' }); paintPick();
  const o = { skip: [...c.skip], cli: p.cur.cli, model: joinModel(p.cur.model, p.cur.effort) }, r = await (k === 'give' ? c.give(o) : c.move({ ...o, on: k === 'move' })).catch(() => ({ error: tr('common.netError') }));
  if (MP !== p) return; p.busy = false; if (!r.error) return closePick(true); p.err = r.error; paintPick(); placePick();
}
async function addMulti(next) {
  const p = MP; if (p.busy) return;
  const can = effortsOf(next.cli, next.model, inPick(next.cli));
  const effort = p.cur.effort && can.includes(p.cur.effort) ? p.cur.effort : null;
  const item = { cli: next.cli, model: next.model, effort };
  Object.assign(p, { busy: true, err: '' }); paintPick();
  let res;
  try { res = await p.multi.onAdd(item); } catch { res = { error: tr('common.netError') }; }
  if (MP !== p) return;
  const err = typeof res === 'string' ? res : res?.error ?? '';
  Object.assign(p, { busy: false, err });
  if (!err) {
    if (p.multi.closeOnAdd) return closePick(true);
    p.added = { ...item, ...(res && typeof res === 'object' ? res : {}) };
    p.cur = { ...item };
  }
  paintPick(); placePick();
}
async function setMultiEffort(effort) {
  const p = MP; if (p.busy) return;
  p.cur = { ...p.cur, effort };
  if (p.added && p.multi.onEffort) {
    Object.assign(p, { busy: true, err: '' }); paintPick();
    let err = '';
    try { err = (await p.multi.onEffort(effort, p.added)) || ''; } catch { err = tr('common.netError'); }
    if (MP !== p) return;
    Object.assign(p, { busy: false, err });
    if (!err) p.added.effort = effort;
  }
  paintPick(); placePick();
}
async function choose(next) {
  const p = MP, before = p.cur; if (p.cloud?.pick && !p.cloud.on && !p.cloud.fresh) { if (next.effort && !effortsOf(next.cli, next.model, inPick(next.cli)).includes(next.effort)) next.effort = null; Object.assign(p, { cur: next, tab: next.cli }); return paintPick(); } // 전환을 누를 때 같이 바꾼다
  if (p.busy) { p.next = next; return; } // 바꾸는 중에 또 누르면 마지막에 누른 것만 이어서 바꾼다
  // 옮겨 간 모델이 그 노력 수준을 모르면 기본으로 돌린다
  if (next.effort && !effortsOf(next.cli, next.model, inPick(next.cli)).includes(next.effort)) next.effort = null;
  if (!p.own?.following && next.cli === before.cli && (next.model ?? '') === (before.model ?? '') && next.effort === before.effort) return;
  const following = !!p.own?.following; if (p.own) p.own.following = false;
  Object.assign(p, { cur: next, tab: next.cli, busy: true, err: '' }); paintPick();
  const err = await p.apply(next, before).catch(() => tr('common.netError'));
  Object.assign(p, { busy: false, err: err || '' }); if (err) { p.cur = before; if (p.own) p.own.following = following; }
  const then = p.next; p.next = null;
  if (MP === p) { paintPick(); placePick(); if (then) then === 'follow' ? followBase() : choose(then); }
}
// ---------- 기능에 쓸 모델 (설정 창의 기능별 모델, 감독 설정) ----------
// 내 모델에 등록한 것만이 아니라 로그인된 AI의 모델을 모두 고를 수 있다
const curOf = id => { const i = String(id ?? '').indexOf(':'); return i < 0 ? null : { cli: id.slice(0, i), ...splitModel(id.slice(i + 1)) }; };
function fnFace(id, follow) {
  const c = curOf(id); if (c) return pickFace({ ...c, name: mineOf(id)?.name, dft: true });
  const base = follow && mineOf(MINE.base); return base ? pickFace({ cli: base.cli, name: tr('set.follow', { name: fullName(base) }) }) : `<span class="nm">${esc(tr('common.pickModel'))}</span>${ICON_DOWN}`;
}
// sel = 지금 고른 모델의 id. 없으면 기본 모델을 따른다(follow)    set(id | null, name) → 오류 글 | ''
function openFnPick(btn, sel, follow, set) {
  if (!SETUP) loadSetup();
  const all = setAis(), can = all.filter(a => !SETUP || aiUsable(a)).map(a => a.id), cur = curOf(sel ?? MINE.base) ?? { cli: can[0] ?? 'claude', model: null, effort: null };
  const clis = all.map(a => a.id).filter(id => id === cur.cli || can.includes(id)), base = follow && mineOf(MINE.base);
  openPick(btn, { cur, clis, def: !!(sel ?? MINE.base) && !cur.model, own: { follow: base ? tr('set.follow', { name: fullName(base) }) : '', following: !!base && !sel, set },
    apply: n => set(`${n.cli}:${joinModel(n.model, n.effort) ?? ''}`, n.model ? modelName(n.cli, n.model) : '') });
}
async function followBase() {
  const p = MP; if (p.busy) { p.next = 'follow'; return; } if (p.own.following) return;
  Object.assign(p, { busy: true, err: '' }); p.own.following = true; paintPick();
  const err = await p.own.set(null, ''); Object.assign(p, { busy: false, err: err || '' }); if (err) p.own.following = false; else p.cur = curOf(MINE.base) ?? p.cur;
  const then = p.next; p.next = null; if (MP === p) { paintPick(); if (then && then !== 'follow') choose(then); }
}
// 설정 창을 다시 그려 버튼이 새것으로 바뀌면 떠 있는 창을 새 버튼에 잇는다
function keepPick() {
  if (!MP || MP.btn.isConnected) return;
  const b = MP.btn.id && document.getElementById(MP.btn.id); if (!b) return closePick();
  MP.btn = b; b.setAttribute('aria-expanded', 'true');
}
document.addEventListener('click', e => {
  if (!MP?.el.contains(e.target)) return;
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.where) pickWhere(d.where === 'cloud');
  else if (d.cloud) cloudDo(d.cloud);
  else if (d.tab) { MP.tab = d.tab; MP.added = null; MP.el.querySelector('.mp-q').value = ''; paintPick(); MP.el.querySelector(`[data-tab="${d.tab}"]`).focus(); placePick(); }
  else if (d.close !== undefined) closePick(true);
  else if (d.follow !== undefined) followBase();
  else if (d.drop !== undefined) MP.drop();
  else if (d.cli) MP.multi ? addMulti({ cli: d.cli, model: d.m || null }) : choose({ cli: d.cli, model: d.m || null, effort: d.cli === MP.cur.cli ? MP.cur.effort : null });
  else if (d.e !== undefined) MP.multi ? setMultiEffort(d.e || null) : choose({ ...MP.cur, effort: d.e || null });
});
document.addEventListener('input', e => { if (MP?.el.contains(e.target) && e.target.dataset.fresh != null) { const s = MP.cloud.skip, f = e.target.dataset.fresh; e.target.checked ? s.delete(f) : s.add(f); MP.cloud.changed?.([...s]); return; } if (MP?.el.contains(e.target)) { paintPick(); MP.el.querySelector('.mp-l').scrollTop = 0; } });
document.addEventListener('mousedown', e => { if (MP && !MP.el.contains(e.target) && !MP.btn.contains(e.target)) closePick(); });
addEventListener('resize', () => MP && placePick());
// 화살표로 모델을 오르내리고, 노력 수준은 좌우로 옮긴다
addEventListener('keydown', e => {
  // Esc는 초점이 어디 있든 먼저 받는다. Safari는 누른 단추에 초점을 주지 않아서, 안 그러면 뒤의 대화나 설정 창이 대신 닫힌다
  if (!MP || !(e.key === 'Escape' || MP.el.contains(e.target) || MP.btn === e.target)) return;
  if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); return closePick(true); }
  const stop = e.target.closest?.('.mp-s'), dx = { ArrowLeft: -1, ArrowRight: 1 }[e.key], dy = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (stop && (dx || dy)) { e.preventDefault(); const l = [...stop.children], n = l[l.indexOf(e.target) + (dx ?? -dy)]; n?.focus(); return; } // 옮기기만 하고 Enter로 정한다 (지나가는 수준마다 명령을 보내지 않게)
  if (!dy || !MP.el.contains(e.target)) return;
  const l = [...MP.el.querySelectorAll(e.target.closest('.mp-r') ? '.mp-r button' : '.mp-m')], i = l.indexOf(e.target), n = l[i + dy];
  if (e.target.matches('.mp-q') && dy < 0) return;
  e.preventDefault(); if (n) n.focus(); else if (i === 0) MP.el.querySelector('.mp-q')?.focus();
}, true);

// ---------- 1:1 방 ----------
// 다른 AI를 고르면 그 AI가 이어받는다. 새로 들어온 AI는 앞 대화를 처음부터 다시 읽는다
function syncRoomModel(state, lastUsage) {
  const m = state?.mode === 'solo' ? state.members?.[0] : null; if (!m) return drawPickBtn($('#roomModel'), null);
  const { model, effort } = splitModel(m.model);
  const cli = cliOf(m.id), used = model ?? (cli === lastUsage?.cli ? lastUsage.model : null), u = used ? {} : usualOf(cli);
  drawPickBtn($('#roomModel'), { cli, model: used ?? u.model ?? null, effort, dft: true, cloud: !!m.cloud });
}
// 고를 수 있는 AI: 로그인한 것과 지금 쓰는 것, 어댑터 순서대로
function pickClis(cli) {
  if (!SETUP) loadSetup();
  return ADAPTERS.map(a => a.id).filter(id => id === cli || id !== 'cursor' && (!SETUP || aiUsable(aiOf(id))));
}
const memberCur = m => ({ cli: cliOf(m.id), ...splitModel(m.model) });
$('#roomModel').onclick = e => {
  const m = curState?.members?.[0]; if (!m) return;
  const clis = pickClis(cliOf(m.id));
  // 바꾸면 참가자 ID가 달라질 수 있어서 누를 때마다 지금 참가자에게 보낸다
  const room = current, far = isFar(room), sid = String(m.sessionId ?? '');
  const cloud = far || curState.coach ? null : { on: !!m.cloud, url: m.cloud && sid.startsWith('session_') ? `https://claude.ai/code/${sid}` : '', load: () => api(`/api/rooms/${encodeURIComponent(room)}/cloud`).then(r => r.json()), move: o => post('cloud', o),
    give: async o => { const box = $('#input'), text = box.value.trim(), r = await post('cloud', { ...o, give: text }); if (!r.error && current === room) { box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); } return r; } };
  openPick(e.currentTarget, { cur: memberCur(m), clis, cloud, apply: async n => (await post('model', { who: curState.members[0].id, cli: n.cli, model: joinModel(n.model, n.effort) })).error ?? '' });
};

// ---------- 열린 세션 ----------
// Orca 채팅은 Orca에 바꿔 달라고 요청한다(lib/orca-chat.mjs). 채팅에 글이 남지 않는다.
// 터미널에서는 대화 중에 바꾸는 명령을 한 줄로 받는 AI만 된다. 다른 AI는 지금 쓰는 것만 보인다
//   Claude는 일하는 중이면 대기열에 넣는다. Codex와 Antigravity는 넣을 수 없어서 쉴 때만 바꾼다. Codex는 그 대화만, Antigravity는 다음에 켤 때의 기본 모델까지 바뀐다 (2026-12-31에 codex 0.179.0, agy 1.6.7로 확인)
const SWITCH = {
  claude: (n, was) => [n.model && n.model !== was.model && `/model ${n.model}`, n.effort && n.effort !== was.effort && `/effort ${n.effort}`],
  codex: (n, was) => [(n.model !== was.model || n.effort !== was.effort) && n.model && `/model ${n.model}${n.effort ? ` --reasoning=${n.effort}` : ''}`],
  agy: (n, was) => [n.model && n.model !== was.model && `/model ${n.model}`],
};
// 명령으로 바꾼 것은 기록에 남은 뒤에 읽히므로, 그 전까지는 고른 것을 보인다
let sent = null; // { id, was, model, effort }
const usageSig = u => `${u?.model ?? ''}|${u?.effort ?? ''}`;
const isOrcaChat = r => r.kind === 'chat' || r.options !== undefined;
let agentCur = null;
// Orca 채팅을 조종하려면 Orca의 접속 정보를 읽어야 한다. 기본은 꺼짐이고, 버튼을 처음 누를 때 무엇을 읽는지 보여 주고 허락받는다 (끄는 곳은 설정 → Orca)
//   LINK = 열어 둔 채팅이 허락을 기다리는지: '' 아니다 | 'here' 이 기기 | 'peer' 짝 기기(거기서 켜야 한다)
let LINK = '';
async function askOrcaLink() {
  if (!LINK) return true;
  if (LINK === 'peer') { await popup(tr('orca.askPeer')); return false; }
  const id = currentAgent;
  if (!await popup(tr('orca.what'), { title: tr('orca.ask'), note: tr('orca.offWhere'), ok: tr('orca.allow') })) return false;
  const r = await api('/api/orca-link', { json: { on: true } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (currentAgent !== id) return false;
  if (!r.on) { $('#agentErr').textContent = r.error ?? tr('common.netError'); return false; }
  await loadAgent(id, true);
  return currentAgent === id;
}
function syncAgentModel(id, r) {
  LINK = r.orcaLink === false ? (r.source === 'peer' ? 'peer' : 'here') : '';
  const open = !$('#agentIn').disabled && !$('#agentView > footer').hidden, u = r.usage ?? r.using, o = r.options;
  if (LINK && open) { agentCur = { cli: r.agent, model: u?.model ?? null, effort: u?.effort ?? null }; return drawPickBtn($('#agentModel'), { ...agentCur, ...(!u?.model && { name: tr('common.pickModel') }) }); }
  if (o) { agentCur = { cli: r.agent, model: o.model, effort: o.effort, list: o.models, orca: true }; return drawPickBtn($('#agentModel'), { ...agentCur, off: open && o.models.length ? null : tr('pick.orcaOff') }); }
  const known = !!SWITCH[r.agent] && !isOrcaChat(r), rest = r.agent === 'claude' || !(r.working || itemOf(id)?.status === 'working'), can = open && known && rest;
  if (!u?.model && !(open && known)) { agentCur = null; return drawPickBtn($('#agentModel'), null); }
  if (sent && (sent.id !== id || sent.was !== usageSig(u))) sent = null;
  agentCur = { cli: r.agent, model: sent?.model ?? u?.model ?? null, effort: sent?.effort ?? u?.effort ?? null, sig: usageSig(u) };
  drawPickBtn($('#agentModel'), { ...agentCur, ...(!agentCur.model && { name: tr('common.pickModel') }), off: can ? null : tr(isOrcaChat(r) ? 'pick.orcaOff' : known && open ? 'pick.busy' : 'pick.termNo') });
}
// Orca 채팅 바꾸기. 바꾸는 사이에 떠난 조회가 옛 값을 다시 그리지 않게 agentLoad를 올린다 → { error } | 바뀐 뒤의 값
async function setAgentOptions(id, o) {
  const r = await api(`/api/sessions/${encodeURIComponent(id)}/options`, { json: o }).then(x => x.json());
  if (currentAgent === id) agentLoad++;
  return r;
}
$('#agentModel').onclick = async e => {
  const btn = e.currentTarget, id = currentAgent; if (!id || !agentCur || !await askOrcaLink() || currentAgent !== id || btn.disabled || !agentCur) return;
  openPick(btn, { cur: agentCur, list: agentCur.list, def: false, apply: async (n, before) => {
    if (currentAgent !== id) return '';
    if (agentCur.orca) {
      const r = await setAgentOptions(id, { ...(n.model !== before.model && { model: n.model }), ...(n.effort && n.effort !== before.effort && { effort: n.effort }) });
      if (r.error) return r.error;
      Object.assign(n, { model: r.model, effort: r.effort }); // 모델을 바꾸면 Orca가 노력 수준을 맞춰 바꾸기도 한다
      if (currentAgent === id) { agentCur = { ...agentCur, model: r.model, effort: r.effort }; drawPickBtn($('#agentModel'), agentCur); }
      return '';
    }
    for (const text of SWITCH[agentCur.cli](n, before).filter(Boolean)) {
      const r = await api(`/api/sessions/${encodeURIComponent(id)}/message`, { json: { text } }).then(x => x.json());
      if (r.error) return r.error;
    }
    if (currentAgent !== id) return ''; // 그사이 다른 대화로 옮겼다. 그 대화의 버튼에 적지 않는다
    sent = { id, was: agentCur?.sig ?? '|', model: n.model, effort: n.effort };
    agentCur = { ...agentCur, ...n }; drawPickBtn($('#agentModel'), agentCur);
    return '';
  } });
};
