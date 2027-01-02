// ---------- 새 채널 ----------
// 가운데 화면에서 바로 시작한다. 참가자 = 자리 목록. 자리마다 CLI와 모델이 따로라 같은 CLI를 여러 번 넣을 수 있다 (Claude 1, Claude 2).
// 자리 순서 = 말하는 순서 (칩을 끌어서 바꾼다). mode: group(작업 폴더를 정하고 AI를 초대한 그룹 채팅) | debate(둘 이상이 토론) | solo(하나와 1:1 작업, 파일 수정)
let seats = [], mode = 'debate', openMenu = null, chair = 'claude'; // chair = 의장 CLI (토론만, null = 의장 없이 찬반 투표)
// 토론 종류. style: '' = 역할 없이 바로 시작, 그 밖에는 종류 이름
// ROLES = 시작 전에 보여 주는 각자 할 일 { style, roles }. 참가자나 종류를 바꾸면 지운다
let STYLES = { styles: [], duties: {} }, style = '', ROLES = null, planBusy = false;
const fillRoleNames = () => { $('#roleNames').innerHTML = Object.keys(STYLES.duties).map(n => `<option value="${esc(dutyName(n))}">`).join(''); };
api('/api/styles').then(r => r.json()).then(r => { STYLES = r; fillRoleNames(); if (!$('#newView').hidden) renderSeats(); }).catch(() => {});
function renderStyles() {
  const on = mode === 'debate';
  $('#styles').hidden = !on; $('#styles').style.display = on ? '' : 'none';
  if (on) $('#styles').innerHTML = [{ name: '', title: tr('new.justDebate'), when: tr('new.justDebateDesc') }, ...STYLES.styles.map(s => ({ ...s, title: styleText(s, 'title'), when: `${styleText(s, 'when') ? `"${styleText(s, 'when')}" ` : ''}${styleText(s, 'what')}` }))]
    .map(s => `<button type="button" data-style="${esc(s.name)}" aria-pressed="${style === s.name}" class="${style === s.name ? 'on' : ''}" ${planBusy ? 'disabled' : ''}><b>${esc(s.title)}</b><small>${esc(s.when)}</small></button>`).join('');
  if (!on) { $('#rolePlan').hidden = true; return; }
  renderRoles();
}
function renderRoles() {
  const box = $('#rolePlan');
  if (!ROLES && !planBusy && style === '코드리뷰' && reviewing() && STYLES.styles.length) ROLES = reviewRoles();
  box.hidden = !ROLES;
  if (!ROLES) { box.innerHTML = ''; return; }
  if (box.contains(document.activeElement) && box.dataset.v === String(ROLES.v)) return; // 쓰는 중이면 다시 그리지 않는다
  box.dataset.v = ROLES.v;
  fillRoleNames(); // 언어를 바꾼 뒤에도 고른 언어의 이름이 나오게
  box.innerHTML = `<div class="rh"><b>${esc(styleText(STYLES.styles.find(s => s.name === ROLES.style), 'title') || ROLES.style)}</b>${esc(tr('new.rolesHint'))}</div>${ROLES.fallback ? `<div class="rh bad" role="alert">${esc(ROLES.kept ? tr('new.rolesKept') : ROLES.roles.some(Boolean) ? tr('new.rolesDefault') : tr('new.rolesNone'))}. (${esc(ROLES.fallback)})</div>` : ''}`
    + seats.map((_, i) => `<div class="rr"><b>${esc(seatName(i))}</b><div><input class="rolein" data-rn="${i}" list="roleNames" maxlength="40" aria-label="${esc(tr('new.roleNameAria', { name: seatName(i) }))}" placeholder="${esc(tr('new.roleName'))}" value="${esc(dutyName(ROLES.roles[i]?.name))}"><textarea class="rolein" data-rd="${i}" rows="2" maxlength="1000" aria-label="${esc(tr('new.roleDutyAria', { name: seatName(i) }))}" placeholder="${esc(tr('new.roleDutyPlaceholder'))}">${esc(ROLES.roles[i] ? dutyShown(ROLES.roles[i]) : '')}</textarea></div></div>`).join('')
    + `<div class="rr"><b>${esc(tr('common.chair'))}${chair ? ` ${esc(adLabel(chair))}` : ''}</b><p>${esc(chair ? tr('new.chairDesc') : tr('new.chairNone'))}</p></div>`
    + (cwdValue && !reviewing() ? `<div class="rr"><b>${esc(tr('new.files'))}</b><div><textarea class="rolein mono" data-rf rows="${Math.min(8, Math.max(2, (ROLES.files ?? []).length))}" aria-label="${esc(tr('new.filesAria'))}" placeholder="${esc(tr('new.filesPlaceholder'))}">${esc((ROLES.files ?? []).join('\n'))}</textarea><small>${esc(tr('new.filesNote'))}</small>${ROLES.skipped?.length ? `<small class="bad">${esc(tr('new.filesSkipped', { list: ROLES.skipped.slice(0, 5).map(x => `${x.file} (${x.why})`).join(', ') }))}${ROLES.skipped.length > 5 ? ` ${esc(tr('common.andMore', { n: ROLES.skipped.length - 5 }))}` : ''}</small>` : ''}</div></div>` : '')
    + `<div class="ask"><input id="planAsk" placeholder="${esc(tr('new.askPlaceholder'))}" aria-label="${esc(tr('new.askAria'))}" ${planBusy ? 'disabled' : ''}><button type="button" class="btn ghost sm" id="planFix" ${planBusy ? 'disabled' : ''}>${esc(planBusy ? tr('new.fixing') : tr('act.edit'))}</button></div>`;
}
let planSeq = 0;
// 종류에 따라 정해진 순서 (lib/roles.mjs의 turnRule과 같은 순서)
const STYLE_KEY = { 토론: 'roles', 레드팀: 'redteam', 코드리뷰: 'review', 아이디어: 'ideas' }; // 서버의 토론 종류 이름 → 언어 팩 키
const styleText = (s, f) => { const key = `style.${STYLE_KEY[s?.name]}.${f}`, v = tr(key); return v === key ? s?.[f] ?? '' : v; };
const orderNote = () => { const k = { 레드팀: 'new.orderRedteam', 코드리뷰: 'new.orderReview', 아이디어: 'new.orderIdeas' }[style]; return k ? tr(k) : ''; };
// 채팅의 작업을 리뷰하는 새 토론 { room, title, cwd, files }. 폴더나 방식을 바꾸면 평범한 새 토론이 된다. 넘길 내용은 서버가 뽑는다 (lib/review.mjs)
let review = null;
const reviewing = () => mode === 'debate' && !!review && cwdValue === review.cwd;
// 리뷰는 누가 검사하고 변호하는지 처음부터 보인다. 채팅하던 AI(맨 앞)가 변호한다
const reviewRoles = () => ({ style, files: [], v: ++planSeq, roles: seats.map((_, i) => { const name = i ? '검사' : '변호'; return { name, duty: dutyDefault(name) || STYLES.duties[name] || '' }; }) });
const dropRoles = () => { ROLES = null; planBusy = false; planSeq++; };
// 역할을 정하거나(처음) 고친다(ask)
async function makeRoles(ask = '') {
  const seq = ++planSeq, prev = ask ? ROLES : null;
  planBusy = true; $('#newErr').textContent = ''; if (ROLES) ROLES.v = planSeq; renderSeats();
  const body = { text: $('#newForm').text.value, style, cwd: cwdValue, seats: seats.map((_, i) => ({ label: seatName(i) })), prev, ask };
  const r = await api('/api/debate/plan', { json: body }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (seq !== planSeq) return; // 그사이 참가자나 종류를 바꿨다
  planBusy = false;
  if (r.error) $('#newErr').textContent = r.error; else ROLES = { ...r, kept: !!prev };
  if (ROLES) ROLES.v = ++planSeq;
  renderSeats();
  if (!r.error) $('#rolePlan').scrollIntoView({ block: 'nearest' });
}
$('#styles').onclick = e => { const b = e.target.closest('[data-style]'); if (!b) return; if (style !== b.dataset.style) dropRoles(); style = b.dataset.style; renderSeats(); };
$('#rolePlan').oninput = e => {
  if ('rf' in e.target.dataset) { ROLES.files = e.target.value.split('\n').map(f => f.trim()).filter(Boolean); return; }
  const { rn, rd } = e.target.dataset, i = rn ?? rd; if (i === undefined) return;
  const r = ROLES.roles[i] ??= { name: '', duty: '' };
  if (rd !== undefined) { r.duty = e.target.value; return; }
  // 아는 역할 이름을 고르면, 할 일이 비었거나 다른 역할의 기본 문구일 때 그 역할의 기본 할 일을 채운다
  r.name = dutyCanon(e.target.value);
  const d = dutyDefault(r.name) || STYLES.duties[r.name];
  if (d && (!r.duty.trim() || Object.keys(STYLES.duties).some(n => isDutyDefault(n, r.duty)))) { r.duty = d; $(`#rolePlan [data-rd="${i}"]`).value = d; }
};
// 방어·변호는 한 명이다. 다른 참가자에게 주면 하던 참가자와 할 일을 맞바꾼다
$('#rolePlan').onchange = e => {
  const i = e.target.dataset.rn, side = STYLES.styles.find(s => s.name === ROLES.style)?.defend; if (i === undefined || !side || ROLES.roles[i].name !== side) return;
  const j = ROLES.roles.findIndex((r, k) => k !== Number(i) && r?.name === side); if (j < 0) return;
  const other = side === '변호' ? '검사' : '공격', keep = ROLES.roles[j], d = ROLES.roles[i].duty;
  ROLES.roles[j] = { name: other, duty: d.trim() && !isDutyDefault(side, d) ? d : dutyDefault(other) || STYLES.duties[other], ...(other === '공격' && { blind: true }) };
  ROLES.roles[i] = keep; e.target.blur(); ROLES.v = ++planSeq; renderRoles();
};
$('#rolePlan').onclick = e => { if (e.target.closest('#planFix')) { const v = $('#planAsk').value.trim(); if (v) makeRoles(v); else $('#planAsk').focus(); } };
$('#rolePlan').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('input')) { e.preventDefault(); if (e.target.id === 'planAsk') $('#planFix').click(); } };
const ICON_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const adLabel = cli => ADAPTERS.find(a => a.id === cli)?.label ?? cli;
const seatName = i => { const same = seats.filter(x => x.cli === seats[i].cli); return adLabel(seats[i].cli) + (same.length > 1 ? ` ${same.indexOf(seats[i]) + 1}` : ''); };
const groupSeatBase = x => { const { model } = splitModel(x.model); if (!model) return adLabel(x.cli); return mineOf(`${x.cli}:${x.model}`)?.name || modelName(x.cli, model); };
const groupSeatLabel = i => { const base = groupSeatBase(seats[i]), same = seats.filter(x => groupSeatBase(x) === base); return base + (same.length > 1 ? ` ${same.indexOf(seats[i]) + 1}` : ''); };
function modelLabel(x) {
  const mine = x.model && mineOf(`${x.cli}:${x.model}`), { model, effort } = splitModel(x.model), id = model ?? usualOf(x.cli).model ?? null;
  const name = mine?.name ?? (id ? modelName(x.cli, id) : adapterModel(ADAPTERS.find(a => a.id === x.cli)) ?? tr('common.defaultModel'));
  return [name, effort ? effortName(effort) : defaultText(x.cli, id)].filter(Boolean).join(' · ');
}
function showNew(on) { if (on) showPane('newView'); }
// live = 터미널 세션: lycao가 연 터미널(없으면 tmux)에서 대화형 CLI를 띄운다 (토론·작업 방이 아니라 열린 세션에 들어간다)
let LIVE = { tmux: false, clis: [] };
const solo1 = () => mode === 'solo' || mode === 'live';
function setMode(m) {
  mode = m;
  if (!seats.length) seats = [{ cli: firstCli(), model: null }]; // 그룹에서 모두 빼고 옮겨 왔다
  if (m === 'live') { if (!LIVE.clis.some(c => c.id === seats[0]?.cli)) seats = [{ cli: LIVE.clis[0]?.id ?? 'claude', model: null }]; else seats = seats.slice(0, 1); if (!cwdValue) setCwd(FOLDERS.recent[0]?.path ?? FOLDERS.favorites[0]?.path ?? ''); }
  else if (m === 'solo') { seats = seats.slice(0, 1); if (!cwdValue) setCwd(FOLDERS.recent[0]?.path ?? FOLDERS.favorites[0]?.path ?? ''); }
  else {
    if (seats.length < 2) seats.push({ cli: secondCli(seats[0]?.cli), model: null });
    if (m === 'group' && !cwdValue) setCwd(FOLDERS.recent[0]?.path ?? FOLDERS.favorites[0]?.path ?? '');
  }
}
// 처음 자리: 등록한 모델이 있는 AI부터 (없으면 Claude와 Codex)
const firstCli = () => { const l = MINE.models.map(m => m.cli); return !l.length || l.includes('claude') ? 'claude' : l[0]; };
const secondCli = first => { const l = MINE.models.map(m => m.cli).filter(c => c !== first), usual = first === 'codex' ? 'claude' : 'codex'; return !l.length || l.includes(usual) ? usual : l[0]; };
// 자리: 채팅에서 쓰는 창(picker.js)으로 AI·모델·노력 수준을 고른다. 로그인한 AI의 모델이 모두 나온다. 토론·그룹이면 여기서 뺀다
function pickSeat(btn, i) {
  const x = seats[i]; openMenu = null;
  openPick(btn, { cur: { cli: x.cli, ...splitModel(x.model) }, clis: pickClis(x.cli), def: mode !== 'group', fresh: true,
    ...(mode === 'solo' && { cloud: { on: !!x.cloud, fresh: true, skip: x.cloud?.skip, load: () => cwdValue ? api(`/api/cloud?cwd=${encodeURIComponent(cwdValue)}`).then(r => r.json()) : Promise.resolve({ error: tr('new.needCwd') }), changed: skip => { if (skip) x.cloud = { skip }; else delete x.cloud; renderSeats(); } } }),
    apply: async n => { if (n.cli !== x.cli) dropRoles(); Object.assign(x, { cli: n.cli, model: joinModel(n.model, n.effort) }); renderSeats(); return ''; },
    ...(mode !== 'solo' && { drop: mode === 'group' || seats.length > 2 ? () => { closePick(); seats.splice(seats.indexOf(x), 1); dropRoles(); renderSeats(); } : null }) });
}
function openGroupAdd(btn) {
  openMenu = null;
  const cli = firstCli();
  openPick(btn, { cur: { cli, model: null, effort: null }, clis: pickClis(cli), def: false, fresh: true, multi: {
    onAdd: async n => {
      const seat = { cli: n.cli, model: joinModel(n.model, n.effort) };
      seats.push(seat); renderSeats();
      return { seat, label: groupSeatLabel(seats.length - 1) };
    },
    onEffort: async (effort, added) => {
      if (!added?.seat || !seats.includes(added.seat)) return '';
      added.seat.model = joinModel(splitModel(added.seat.model).model, effort);
      renderSeats();
      return '';
    },
  } });
}
// 추가 메뉴: 같은 AI도 계속 넣을 수 있다. 1:1 작업이면 바꾸기
const addMenu = () => mode === 'live'
  ? `<div class="pop menu"><div class="grp">${esc(tr('new.pickCli'))}</div>${LIVE.clis.map(c => `<button type="button" class="opt" data-add="${c.id}">${av(c.id, c.label)}<span class="tx">${esc(c.label)}</span></button>`).join('')}</div>`
  : `<div class="pop menu"><div class="grp">${esc(mode === 'solo' ? tr('new.pickWorker') : tr('new.addMember'))}</div>`
  + ADAPTERS.map(a => { const n = seats.filter(x => x.cli === a.id).length; return `<button type="button" class="opt" data-add="${a.id}">${av(a.id, a.label)}<span class="tx">${esc(a.label)}<small>${n && mode !== 'solo' ? esc(tr('new.addMemberCount', { n, name: a.label, next: n + 1 })) : ''}</small></span></button>`; }).join('') + '</div>';
const chairMenu = () => `<div class="pop menu"><div class="grp">${esc(tr('new.chairMenuHead'))}</div>`
  + ADAPTERS.map(a => `<button type="button" class="opt" data-chair="${a.id}">${av(a.id, a.label)}<span class="tx">${esc(a.label)}</span>${chair === a.id ? '<span class="ck">✓</span>' : ''}</button>`).join('')
  + `<div class="sepl"></div><button type="button" class="opt" data-chair=""><span class="tx">${esc(tr('new.chairOff'))}<small>${esc(tr('new.chairOffDesc'))}</small></span>${chair ? '' : '<span class="ck">✓</span>'}</button></div>`;
// 1:1 채널이 어디서 고치는지. 커밋이 없거나 git 저장소가 아니면 워크트리를 못 만들어 그 폴더에서 바로 고친다
let TREE = {}; // 폴더 → 'ok' | 'empty' | 'none' | null(묻는 중이거나 모른다)
function soloNote() {
  const p = cwdValue; if (workHere()) return tr('new.noteHere', { cwd: p });
  if (!(p in TREE)) { TREE[p] = null; api(`/api/folders/status?tree&path=${encodeURIComponent(p)}`).then(r => r.json()).catch(() => ({})).then(r => { TREE[p] = r.tree ?? null; if (cwdValue === p && mode === 'solo') renderSeats(); }); }
  const key = { ok: 'new.noteSolo', empty: 'new.noteEmpty', none: 'new.noteNoGit' }[TREE[p]]; return key ? tr(key, { cwd: p }) : ' ';
}
function renderSeats() {
  const solo = solo1(), live = mode === 'live', group = mode === 'group';
  const liveCli = LIVE.clis.find(c => c.id === seats[0]?.cli);
  $('#newHead').textContent = group ? tr('new.headGroup') : live ? tr('new.headLiveCli', { name: liveCli?.label ?? seats[0]?.cli }) : solo ? tr('new.headSoloTo', { name: seatName(0) }) : tr('new.headDebate');
  // 채팅·터미널 세션은 입력칸 하단의 통합 선택 버튼 하나만 둔다. 그룹 채팅은 하단에 '+ 모델 추가'를 두고 추가된 AI를 상단 칩에 하나씩 쌓는다. 토론은 순서·의장이 필요해 위에 둔다
  $('#seatChips').hidden = solo || (group && !seats.length);
  $('#soloSeat').hidden = !solo && !group;
  if (solo) {
    const x0 = seats[0];
    $('#seatChips').innerHTML = '';
    $('#soloSeat').innerHTML = x0
      ? `<button type="button" class="mp-btn nv-pick ${openMenu === 'seat0' ? 'on' : ''}" id="seatBtn0" aria-haspopup="${live ? 'menu' : 'dialog'}" aria-expanded="false" data-menu="seat0">${av(x0.cli, seatName(0), 'sm')}<span class="nm">${esc(live ? (liveCli?.label ?? x0.cli) : seatName(0))}</span><span class="ef">${esc(live ? tr('new.interactive') : modelLabel(x0))}</span>${!live && x0.cloud ? `<span class="cl" role="img" aria-label="${esc(tr('cloud.cloud'))}">${ICON_CLOUD}</span>` : ''}${ICON_DOWN}</button>${openMenu === 'seat0' ? addMenu() : ''}`
      : '';
  } else if (group) {
    $('#soloSeat').innerHTML = `<button type="button" class="mp-btn nv-pick nv-add" id="addSeatBtn" aria-haspopup="dialog" aria-expanded="false" data-menu="addGroup"><span class="nm">${esc(tr('new.addModel'))}</span>${ICON_DOWN}</button>`;
    $('#seatChips').innerHTML = seats.map((x, i) => {
      const { effort } = splitModel(x.model), label = groupSeatLabel(i);
      return `<span class="schip-wrap"><span class="gchip"><button type="button" class="gchip-main" id="seatBtn${i}" aria-haspopup="dialog" aria-expanded="false" data-seat="${i}" data-menu="seat${i}">${av(x.cli, adLabel(x.cli), 'sm')}<span class="nm">${esc(label)}</span>${effort ? `<span class="ef">${esc(effortName(effort))}</span>` : ''}</button><button type="button" class="gchip-rm" data-rm-seat="${i}" aria-label="${esc(tr('new.removeSeat'))}">×</button></span></span>`;
    }).join('');
  } else {
    $('#soloSeat').innerHTML = '';
    $('#seatChips').innerHTML = seats.map((x, i) => `<span class="schip-wrap"><button type="button" class="schip ${openMenu === `seat${i}` ? 'on' : ''}" id="seatBtn${i}" aria-haspopup="dialog" aria-expanded="false" data-seat="${i}" data-menu="seat${i}"><span class="ord">${i + 1}</span>${av(x.cli, seatName(i))}<span><b>${esc(seatName(i))}</b><small>${esc(modelLabel(x))}</small></span>${ICON_DOWN}</button></span>`).join('')
      + `<span class="schip-wrap"><button type="button" class="schip add-chip ${openMenu === 'add' ? 'on' : ''}" data-menu="add">${esc(tr('new.addSeat'))}</button>${openMenu === 'add' ? addMenu() : ''}</span>`
      // 의장: 토론하지 않고 진행만 한다. 참가자와 같은 AI여도 세션이 따로다
      + `<span class="schip-wrap chair-wrap"><button type="button" class="schip chair-chip ${openMenu === 'chair' ? 'on' : ''}" data-menu="chair" title="${esc(tr('new.chairTitle'))}">${chair ? av(chair, ADAPTERS.find(a => a.id === chair)?.label ?? chair) : ''}<span><b>${esc(tr('common.chair'))}</b><small>${esc(chair ? ADAPTERS.find(a => a.id === chair)?.label ?? chair : tr('new.noChair'))}</small></span>${ICON_DOWN}</button>${openMenu === 'chair' ? chairMenu() : ''}</span>`;
  }
  $('#modeSeg').innerHTML = [['solo', tr('new.modeSolo')], ['group', tr('new.modeGroup')], ['debate', tr('new.modeDebate')], ...(LIVE.tmux && LIVE.clis.length ? [['live', tr('new.modeLive')]] : [])].map(([v, t]) => `<button type="button" role="tab" aria-selected="${mode === v}" data-mode="${v}" class="${mode === v ? 'on' : ''}">${esc(t)}</button>`).join('');
  $('#whoNote').textContent = group ? (!cwdValue ? tr('err.groupNeedsCwd') : seats.length < 2 ? tr('new.groupNeedTwo') : tr('new.noteGroup')) : live ? (cwdValue ? `${tr('new.noteLive', { cwd: cwdValue })}${$('#newForm').text.value.trim() && !liveCli?.firstArg ? tr('new.noteLiveNoFirst') : ''}` : tr('new.needCwd'))
    : solo ? (cwdValue ? soloNote() : tr('new.needCwdSolo'))
    : seats.length < 2 ? tr('new.needTwo') : orderNote() ? tr('new.orderStyle', { order: orderNote() }) : `${tr('new.orderSeats', { order: seats.map((_, i) => seatName(i)).join(' → ') })}${chair ? tr('new.orderChair') : ''}`;
  const text = $('#newForm').text.value.trim();
  // 첫 메시지가 있으면 바로 시작, 비어 있으면 빈 채널만 만든다
  $('#create').innerHTML = group ? esc(tr('new.createGroup')) : live ? esc(tr('new.createLive')) : text ? `${esc(solo ? tr('new.createSolo') : tr('new.createDebate'))}` : esc(tr('new.createPlain'));
  $('#create').disabled = group ? seats.length < 2 || !cwdValue : solo ? seats.length !== 1 || !cwdValue : seats.length < 2 || planBusy || (!!style && !text);
  renderStyles();
  $('#reviewNote').hidden = !reviewing(); if (reviewing()) $('#reviewNote').textContent = tr(review.files ? 'new.reviewNote' : 'new.reviewNoteTalk', { title: review.title });
  // 종류를 골랐으면 먼저 각자 할 일을 정해 보여 주고, 그다음에 시작한다
  if (mode === 'debate' && style && !ROLES) $('#create').textContent = planBusy ? tr('new.planningRoles') : tr('new.planRoles');
  if (mode === 'debate' && planBusy && !ROLES) $('#whoNote').textContent = tr('new.planning');
  // 만드는 중에는 글을 치거나 화면을 다시 그려도 이 표시가 남는다. 단축키 글자는 CSS가 그린다(폰에서는 숨긴다)
  if (!$('#create').disabled) $('#whoNote').classList.remove('nudge');
  $('#create').toggleAttribute('aria-busy', making);
  if (making) { $('#create').disabled = true; $('#create').innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(tr(live ? 'new.creatingLive' : 'new.creating'))}`; }
  else if (!planBusy) $('#create').insertAdjacentHTML('beforeend', `<kbd aria-hidden="true" data-k="${/Mac/.test(navigator.platform) ? '⌘↵' : 'Ctrl ↵'}"></kbd>`);
  $('#newForm').text.readOnly = making;
  $('#newForm').text.placeholder = group ? tr('new.placeholderGroup') : live ? tr('new.placeholderLive') : solo ? tr('new.placeholderSolo') : tr('new.placeholderDebate');
  $('#newForm').elements.title.placeholder = tr(solo ? 'new.namePlaceholderSolo' : 'new.namePlaceholder');
  for (const r of document.querySelectorAll('#adv .debate-only')) r.hidden = solo || group;
  $('#advBtn').hidden = live;
  keepPick(); // 자리를 새로 그려도 떠 있는 고르기 창을 그 자리에 잇는다
}
let making = false; // 만들기를 누르고 서버의 답을 기다리는 중
let dragJustEnded = false;
function onSeatClick(e) {
  if (dragJustEnded) return; // 끌기가 끝난 뒤 따라오는 클릭은 무시
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.rmSeat !== undefined) { seats.splice(Number(d.rmSeat), 1); closePick(); renderSeats(); return; }
  if (d.menu === 'addGroup') return openGroupAdd($('#addSeatBtn'));
  const seat = mode !== 'live' && /^seat(\d+)$/.exec(d.menu ?? '');
  if (seat) { if (openMenu) { openMenu = null; renderSeats(); } return pickSeat($(`#seatBtn${seat[1]}`), Number(seat[1])); } // 터미널 세션은 모델을 CLI 안에서 골라서 CLI만 바꾼다
  if (d.chair !== undefined) { chair = d.chair || null; openMenu = null; }
  else if (d.menu) openMenu = openMenu === d.menu ? null : d.menu;
  else if (d.add) { if (solo1()) seats = [{ cli: d.add, model: null }]; else { seats.push({ cli: d.add, model: null }); dropRoles(); } openMenu = null; }
  renderSeats();
}
$('#seatChips').onclick = onSeatClick;
$('#soloSeat').onclick = onSeatClick;
// 칩을 끌어서 말하는 순서를 바꾼다. pointer 이벤트라 마우스와 터치 모두 된다.
// 6px 넘게 움직여야 끌기로 보고, 그보다 적으면 그냥 누른 것(자리 메뉴 열기)으로 둔다
let drag = null;
$('#seatChips').addEventListener('pointerdown', e => {
  if (mode !== 'debate') return;
  const chip = e.target.closest('.schip[data-seat]');
  if (!chip || e.button) return;
  drag = { chip, from: Number(chip.dataset.seat), x0: e.clientX, y0: e.clientY, on: false, to: null };
});
addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.on) { if (Math.hypot(dx, dy) < 6) return; drag.on = true; openMenu = null; closePick(); renderSeats(); drag.chip = $(`#seatChips .schip[data-seat="${drag.from}"]`); drag.chip.classList.add('dragging'); }
  drag.chip.style.transform = `translate(${dx}px, ${dy}px)`;
  // 포인터에서 가장 가까운 칩 자리에 놓는다
  const chips = [...document.querySelectorAll('#seatChips .schip[data-seat]')];
  let best = null, bd = Infinity;
  for (const c of chips) { const r = c.parentElement.getBoundingClientRect(); const dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)); if (dist < bd) { bd = dist; best = c; } }
  for (const c of chips) c.parentElement.classList.toggle('drop', c === best && c !== drag.chip);
  drag.to = best ? Number(best.dataset.seat) : null;
});
addEventListener('pointerup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.on) return;
  dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 0);
  if (d.to !== null && d.to !== d.from) { const [m] = seats.splice(d.from, 1); seats.splice(d.to, 0, m); dropRoles(); }
  renderSeats();
});
$('#modeSeg').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) { closePick(); setMode(b.dataset.mode); dropRoles(); openMenu = null; syncCwd(); renderSeats(); } };
$('#advBtn').onclick = () => { $('#adv').hidden = !$('#adv').hidden; };
$('#newForm').text.oninput = renderSeats;
// 아직 만들 수 없을 때 누르면 아래의 까닭(작업 폴더를 고르세요 등)을 흔들어 보인다
function nudgeNew() { const n = $('#whoNote'); n.classList.remove('nudge'); void n.offsetWidth; n.classList.add('nudge'); }
// ⌘+Enter(Ctrl+Enter)는 만들기 버튼과 같다. 먼저 칸을 벗어나 조합 중이던 한글을 확정한다. 그대로 두면 확정된 뒤 Enter가 한 번 더 와서 두 개가 만들어질 수 있다
$('#newForm').text.onkeydown = e => { if (e.key !== 'Enter' && e.code !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.repeat) return; e.preventDefault(); if ($('#create').disabled) { if (!making) nudgeNew(); return; } e.target.blur(); $('#create').click(); };
// 메뉴 밖을 누르거나 Esc를 누르면 메뉴를 닫는다
$('#newView').addEventListener('mousedown', e => { if (openMenu && !e.target.closest('.schip-wrap')) { openMenu = null; renderSeats(); } });
$('#newView').addEventListener('keydown', e => { if (e.key === 'Escape' && openMenu) { openMenu = null; renderSeats(); } });

// here = 그 폴더(이미 있는 워크트리)에서 바로 일한다. 폴더를 바꾸면 풀린다
let cwdHere = '';
const workHere = () => mode === 'solo' && !!cwdHere && cwdValue === cwdHere;
function openNew(presetCwd = '', presetMode = 'solo', here = false, of = null) {
  if (es) { es.close(); es = null; }
  closePick(); current = null; currentAgent = null; markSel(); screen('detail');
  $('#newForm').reset(); $('#newErr').textContent = ''; $('#whoNote').classList.remove('nudge'); $('#adv').hidden = true;
  mode = presetMode; review = of; openMenu = null; chair = firstCli(); style = ''; dropRoles();
  seats = (presetMode === 'debate' ? [chair, secondCli(chair)] : [chair]).map(cli => ({ cli, model: null }));
  if (of) { style = '코드리뷰'; seats = [of.seat, { cli: secondCli(of.seat.cli), model: null }]; $('#newForm').text.value = tr('dbt.review'); $('#newForm').elements.title.value = tr('new.reviewTitle', { title: of.title }); }
  TREE = {}; cwdValue = presetCwd; cwdHere = here ? presetCwd : ''; syncCwd(); renderSeats(); loadFolders();
  showNew(true); $('#newForm').text.focus();
}
async function openReview() {
  const id = current; for (let i = 0; !curState && i < 50; i++) await new Promise(r => setTimeout(r, 100)); if (current !== id) return; // 막 열어서 아직 읽는 중이면 기다린다
  const st = curState, m = st?.members?.[0]; if (!m) return;
  openNew(st.cwd, 'debate', false, { room: current, title: itemOf(current)?.title ?? st.title ?? '', cwd: st.cwd, files: itemOf(current)?.files ?? 0, seat: { cli: m.cli, model: m.model ?? null } });
}
async function openNewFor(projectName) {
  let p = DASHDATA?.projectPaths?.[projectName]
    ?? [...rooms(DASHDATA ?? {}), ...(DASHDATA?.sessions ?? [])].find(x => x.projectName === projectName && x.project)?.project
    ?? '';
  if (!p) {
    try { p = (await api(`/api/projects/path?name=${encodeURIComponent(projectName)}`).then(x => x.json())).path ?? ''; } catch {}
  }
  openNew(p, 'solo');
}
$('#newBtn').onclick = () => openNew();
