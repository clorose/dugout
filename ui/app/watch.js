// ---------- 다른 대화가 끝나면 이어서 하기 · 끝나면 다른 대화에 넘기기 ----------
// 대화 화면의 ⋯ 메뉴에서 연다. 열린 세션과 1:1 채널이 같이 쓰고, 토론은 넘기기만 된다 (lib/watch.mjs). 채팅으로 시켜도 된다 (lib/relay.mjs)
const watchDlg = $('#watchDlg'), WD_PAGE = 8;
let wd = null; // { id, room, give, q, page, pick }
// 세션 이름은 AI가 지어서 알아보기 어렵다. 프로젝트·어디서 켰는지·마지막 말로 고른다. 채널은 제목이 있다
const watchName = s => (s.source ? [s.projectName, whereOf(s).replace(` · ${tr('common.readOnly')}`, '')] : [s.projectName, s.title]).filter(Boolean).join(' · ');
// 고를 수 있는 대화: 보관하지 않은 채널과 열린 세션. 일하는 것 먼저, 그다음 최근 것. 넘기기는 말을 넣을 수 있는 1:1만. 짝 기기의 채널은 서버가 끝난 때를 모른다
function watchables(self, give) {
  if (!DASHDATA) return [];
  const on = x => x.status === 'working', ok = x => x.id !== self && x.mode !== 'group' && (!give || (x.source ? x.canReply !== false : x.mode === 'solo' && !x.closed));
  return [...new Map([...rooms(DASHDATA).filter(r => !r.archived && !isFar(r.id) && !isCoach(r.id)), ...(DASHDATA.sessions ?? [])].filter(ok).map(x => [x.id, x])).values()].sort((a, b) => on(b) - on(a) || (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
}
function openWatch(give, room, pick = null) { // pick = 미리 고른 대화 { id, name }
  wd = { id: room ? current : currentAgent, room, give, q: '', page: 1, pick };
  $('#wdHead').textContent = tr(give ? 'watch.giveHead' : 'watch.menuHead'); $('#wdTaskName').textContent = tr(give ? 'watch.giveTask' : 'watch.task'); $('#wdGo').textContent = tr(give ? 'watch.giveGo' : 'watch.go');
  $('#wdNote').textContent = tr('watch.note') + (room && (itemOf(wd.id) ?? curState)?.mode === 'solo' ? ` ${tr(give ? 'watch.giveSay' : 'watch.say')}` : ''); // 열린 세션의 AI는 채팅으로 시켜도 모른다
  $('#wdQ').value = $('#wdTask').value = $('#wdErr').textContent = ''; $('#wdTask').setAttribute('aria-label', $('#wdTaskName').textContent); hint($('#wdTask')); drawWatchList(); watchDlg.showModal(); if (wide()) $(pick ? '#wdTask' : '#wdQ').focus(); else $('#wdClose').focus();
}
function drawWatchList() {
  const words = wd.q.toLowerCase().split(/\s+/).filter(Boolean), all = watchables(wd.id, wd.give), last = x => String(x.reply?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const l = all.filter(x => { const hay = `${watchName(x)} ${x.title ?? ''} ${last(x)}`.toLowerCase(); return words.every(w => hay.includes(w)); }), pages = Math.max(1, Math.ceil(l.length / WD_PAGE)); wd.page = Math.min(wd.page, pages);
  $('#wdList').innerHTML = l.slice((wd.page - 1) * WD_PAGE, wd.page * WD_PAGE).map(x => { const cli = x.agent ?? x.members?.[0]?.cli, on = x.id === wd.pick?.id;
    return `<button type="button" class="adi" data-pick="${esc(x.id)}" aria-pressed="${on}">${av(cli, AGENT_LABEL[cli] ?? cli)}<span class="t"><b>${esc(watchName(x))}</b><small>${esc([x.status === 'working' ? tr('status.working') : timeOf(x) ? ago(timeOf(x)) : '', last(x)].filter(Boolean).join(' · '))}</small></span></button>`; }).join('') || `<p class="ade">${esc(tr(all.length ? 'adopt.noMatch' : 'watch.none'))}</p>`;
  $('#wdList').scrollTop = 0; $('#wdPager').hidden = pages < 2; $('#wdPage').textContent = tr('adopt.page', { page: wd.page, pages }); $('#wdPrev').disabled = wd.page <= 1; $('#wdNext').disabled = wd.page >= pages; $('#wdGo').disabled = !wd.pick;
}
$('#wdQ').oninput = () => { wd.q = $('#wdQ').value; wd.page = 1; drawWatchList(); };
$('#wdPrev').onclick = () => { wd.page--; drawWatchList(); };
$('#wdNext').onclick = () => { wd.page++; drawWatchList(); };
$('#wdClose').onclick = () => watchDlg.close();
watchDlg.addEventListener('mousedown', e => { if (e.target === watchDlg) watchDlg.close(); });
$('#wdList').onclick = e => { const b = e.target.closest('[data-pick]'); if (!b) return; const x = itemOf(b.dataset.pick); if (!x) return drawWatchList(); wd.pick = { id: x.id, name: watchName(x) }; for (const o of $('#wdList').querySelectorAll('[data-pick]')) o.setAttribute('aria-pressed', String(o === b)); $('#wdGo').disabled = false; if (wide()) $('#wdTask').focus(); };
$('#wdQ').onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
$('#wdForm').onsubmit = async e => {
  e.preventDefault(); const w = wd; if (!w?.pick || $('#wdGo').disabled) return;
  $('#wdGo').disabled = true; $('#wdErr').textContent = '';
  const me = itemOf(w.id), task = $('#wdTask').value.trim(), r = await sendWatch(w, w.give ? { op: 'give', subject: w.pick.id, to: w.pick.name, title: me ? watchName(me) : curState?.title ?? null, task } : { subject: w.pick.id, title: w.pick.name, task });
  if (wd !== w) return; $('#wdGo').disabled = false;
  if (r.error) { $('#wdErr').textContent = r.error; return; } watchDlg.close();
};
// 걸거나 뺀다. 화면도 바로 고친다
async function sendWatch({ id, room }, body) {
  const r = await api(`/api/${room ? 'rooms' : 'sessions'}/${encodeURIComponent(id)}/watch`, { json: body }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.watches && id === (room ? current : currentAgent)) drawWatches($(room ? '#roomW' : '#agentW'), r.watches);
  return r;
}
for (const [box, room] of [['#roomW', true], ['#watchOn', true], ['#agentW', false]]) $(box).addEventListener('click', async e => {
  const x = e.target.closest('[data-wx]'); if (!x) return;
  const r = await sendWatch({ id: room ? current : currentAgent, room }, { op: 'remove', watch: x.closest('[data-w]').dataset.w }); if (r.error) popup(r.error);
});
// ---------- 기다리는 중 · 보는 중 ----------
// 기다리는 중 = 이 채팅이 기다리는 대화와, 끝나면 넘길 대화(give). 보는 중 = 이 채팅이 끝나기를 기다리는 대화 (lib/watch.mjs의 watchView, watchedBy)
// 둘 다 위쪽 참가자 단추에 얼굴로 뜨고(시계, 눈), 누르면 대화상대 칸에 할 일과 함께 나온다. 기다리는 것은 거기서 취소한다. 열린 세션은 참가자 단추가 없어 입력칸 위에 보인다 (drawWatches)
const watcherOf = w => { const x = itemOf(w.id), cli = w.cli ?? x?.agent ?? x?.members?.[0]?.cli; return { cli, label: w.label ?? AGENT_LABEL[cli] ?? cli ?? '', title: w.coach ? tr('coach.title') : (x?.source ? watchName(x) : x?.title) ?? w.title ?? w.id }; };
const watcherFace = (w, cls) => { const { cli, label } = watcherOf(w); return w.coach ? `<span class="cface ${cls}">${COACH_SVG}</span>` : av(cli, label || watcherOf(w).title, cls); };
const around = { waits: [], by: [] }, sameBox = (box, html) => { box.hidden = !html; if (box.now !== html) box.innerHTML = box.now = html; }; // 같으면 그대로 둔다. 누르는 중인 줄이 바뀌지 않게
function drawAround() {
  const { waits, by } = around, b = $('#peopleBtn'), max = waits.length && by.length ? 1 : 3, name = [tr('chat.people'), waits.length && tr('watch.waitN', { n: waits.length }), by.length && tr('watch.seenN', { n: by.length })].filter(Boolean).join(' · ');
  b.title = name; b.setAttribute('aria-label', name); b.querySelector('.cnt').hidden = waits.length + by.length > 0 && curState?.members?.length === 1 && curState.mode !== 'group'; // 혼자면 얼굴로 충분하다
  for (const [cls, l] of [['.waits', waits], ['.by', by]]) { const x = b.querySelector(cls); x.hidden = !l.length; x.querySelector('.faces').innerHTML = l.slice(0, max).map(w => watcherFace(w, 'sm')).join(''); x.querySelector('.more').textContent = l.length > max ? `+${l.length - max}` : ''; }
}
// 무엇을 기다리는지 한 줄: 몇 턴째 · 머지를 기다리는지 · 끝나면 할 일
const waitWhat = w => [w.turns && tr('watch.turns', { done: w.done ?? 0, n: w.turns }), w.stay && !w.busy && tr('coach.landing'), w.task?.trim() ? w.give ? w.task.trim() : tr('watch.then', { task: w.task.trim() }) : !w.turns && tr('watch.watching')].filter(Boolean).join(' · ');
function drawWaitFor(list = []) {
  around.waits = list.map(w => ({ ...w, wid: w.id, id: w.subject })); drawAround();
  const row = w => { const what = waitWhat(w), off = esc(tr(w.give ? 'watch.giveCancel' : w.task != null ? 'watch.cancel' : 'watch.stop')); return `<div class="person" data-w="${esc(w.wid)}"><button type="button" class="wgo" data-go="${esc(w.id)}" title="${esc(what)}">${watcherFace(w, '')}<span class="name">${esc(watcherOf(w).title)}<small>${esc(what)}</small></span></button><button type="button" data-wx aria-label="${off}" title="${off}">${esc(tr('common.cancel'))}</button></div>`; };
  sameBox($('#watchOn'), [['watch.wait', around.waits.filter(w => !w.give)], ['watch.giving', around.waits.filter(w => w.give)]].map(([k, l]) => l.length ? `<h2>${esc(tr(k))}</h2>${l.map(row).join('')}` : '').join(''));
}
function drawWatchers(l) {
  around.by = l ?? []; drawAround(); // 예전 버전의 기기에 이어진 채널은 안 준다
  sameBox($('#watchBy'), around.by.length ? `<h2>${esc(tr('watch.seen'))}</h2>${around.by.map(w => { const what = w.tasks.join(' · ') || tr('watch.seenAnswer'); return `<button type="button" class="person" data-go="${esc(w.id)}" data-watcher="${esc(w.id)}" title="${esc(what)}">${watcherFace(w, '')}<span class="name">${esc(watcherOf(w).title)}<small>${esc(what)}</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`; }).join('')}` : '');
}
for (const box of ['#watchOn', '#watchBy']) $(box).onclick = e => { const b = e.target.closest('[data-go]'); if (!b) return; if (!wide()) openSide(null); goTalk(b.dataset.go); };
