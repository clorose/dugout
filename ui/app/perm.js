// ---------- 권한 ----------
// 입력칸 왼쪽 아래의 방패. 1:1 방에서는 AI가 묻지 않고 할 수 있는 범위를 고르고(lib/perm.mjs), Orca 채팅에서는 Orca의 권한을 바꾼다. 그 밖의 열린 세션은 지금 권한만 보여 준다.
// 창은 picker.js의 것(MP)을 같이 쓴다
const SHIELD = { ask: '<path d="M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.4-2.5 2.4M12 16.2h.01"/>', read: '<path d="M9 12h6"/>', plan: '<path d="M9 9.5h6M9 12.5h6M9 15.5h3"/>', edit: '', auto: '<path d="m9 12 2 2 4-4"/>', full: '<path d="M12 8v4M12 16h.01"/>' };
const shield = p => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>${SHIELD[p]}</svg>`;
// Antigravity의 편집 허용은 명령을 실행하지 못한다
// Orca 채팅은 물어볼 수 있어서, 편집 허용이면 명령은 묻는다
const permNote = (cli, p, orca) => tr(p === 'edit' && orca ? 'perm.editNoteOrca' : p === 'edit' && cli === 'agy' ? 'perm.editNoteAgy' : `perm.${p}Note`);
const permDefault = l => l.includes('edit') ? 'edit' : 'full'; // lib/perm.mjs의 permOf와 같다

// p = 지금 권한 | null(숨긴다)
function drawPermBtn(btn, p) {
  btn.hidden = !p; if (!p) { if (MP?.btn === btn) closePick(); return; }
  if (btn.dataset.p !== p) { btn.innerHTML = shield(p); btn.dataset.p = p; }
  btn.classList.toggle('full', p === 'full');
  const name = `${tr('perm.title')}: ${tr(`perm.${p}`)}`;
  btn.title = name; btn.setAttribute('aria-label', name);
}
// apply(p) → 오류 글 | ''. note = 아래에 적을 말
function openPerm(btn, { cli, cur, list, orca = false, note = '', apply = null }) {
  if (MP?.btn === btn) return closePick(true);
  closePick();
  const el = document.createElement('div');
  el.className = 'mp'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', tr('perm.title'));
  el.innerHTML = `<div class="mp-w">${list.map(p => `<button type="button" role="menuitemradio" class="mp-m mp-p${p === cur ? ' on' : ''}${p === 'full' ? ' full' : ''}" data-perm="${p}" aria-checked="${p === cur}">${shield(p)}<span><b>${esc(tr(`perm.${p}`))}</b><small>${esc(permNote(cli, p, orca))}</small></span>${p === cur ? '<i aria-hidden="true">✓</i>' : ''}</button>`).join('')}</div><div class="mp-f"${note ? '' : ' hidden'}><p class="mp-n">${esc(note)}</p></div>`;
  document.body.append(el); btn.setAttribute('aria-expanded', 'true');
  MP = { btn, el, menu: true, busy: false };
  placePick();
  const pick = async b => {
    const p = b.dataset.perm; if (!apply || p === cur) return closePick(true);
    if (MP?.el !== el || MP.busy) return;
    MP.busy = true; const err = await apply(p).catch(() => tr('common.netError'));
    if (MP?.el !== el) return;
    MP.busy = false; if (!err) return closePick(true);
    const foot = el.querySelector('.mp-f'); foot.hidden = false; foot.innerHTML = `<p class="mp-err" role="alert">${esc(err)}</p>`; placePick();
  };
  el.onclick = e => { const b = e.target.closest('[data-perm]'); if (b) pick(b); };
  el.querySelector('.on')?.focus({ preventScroll: true });
}

// ---------- 1:1 방 ----------
let permSent = null; // { id, was, perm } 답하는 중에 바꾸면 그 답이 끝나야 저장되므로, 그 전까지는 고른 것을 보인다
const permsIn = m => ADAPTERS.find(a => a.id === cliOf(m.id))?.perms ?? [];
const permNow = m => { const l = permsIn(m); return l.includes(m.perm) ? m.perm : l.length ? permDefault(l) : null; };
function syncRoomPerm(state) {
  const m = state?.mode === 'solo' ? state.members?.[0] : null, now = m && permNow(m);
  if (permSent && (permSent.room !== current || permSent.id !== m?.id || permSent.was !== now)) permSent = null;
  drawPermBtn($('#roomPerm'), permSent?.perm ?? now);
}
$('#roomPerm').onclick = e => {
  const m = curState?.members?.[0], room = current; if (!m) return;
  openPerm(e.currentTarget, { cli: cliOf(m.id), cur: permSent?.perm ?? permNow(m), list: permsIn(m), note: curState.status === 'running' && !ADAPTERS.find(a => a.id === cliOf(m.id))?.live ? tr('perm.later') : '', apply: async p => {
    const r = await post('perm', { who: m.id, perm: p }); if (r.error) return r.error;
    if (current === room) { permSent = { room, id: m.id, was: permNow(curState.members[0]), perm: p }; syncRoomPerm(curState); }
    return '';
  } });
};

// ---------- 열린 세션 ----------
// Orca 채팅은 Orca에 바꿔 달라고 요청한다. 터미널은 대화 중에 권한을 바꾸는 명령이 없어서 기록에서 읽은 것만 보인다
let agentPerm = null; // { cli, cur, list, orca }
function syncAgentPerm(r) {
  const o = r.options, can = !!o?.perm && o.perms.length > 0 && !$('#agentIn').disabled && !$('#agentView > footer').hidden, cur = o?.perm ?? r.usage?.perm;
  agentPerm = cur ? { cli: r.agent, cur, list: can ? o.perms : [cur], orca: can } : null; drawPermBtn($('#agentPerm'), cur);
}
$('#agentPerm').onclick = async e => {
  const btn = e.currentTarget, id = currentAgent; if (!id || !agentPerm || !await askOrcaLink() || currentAgent !== id || !agentPerm) return;
  openPerm(btn, { ...agentPerm, note: tr(agentPerm.orca ? 'perm.askInOrca' : 'perm.elsewhere'), apply: agentPerm.orca && (async p => {
    const r = await setAgentOptions(id, { perm: p }); if (r.error) return r.error;
    if (currentAgent === id) { agentPerm = { ...agentPerm, cur: r.perm ?? p }; drawPermBtn($('#agentPerm'), agentPerm.cur); }
    return '';
  }) });
};
