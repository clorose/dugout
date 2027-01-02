// ---------- 권한 ----------
// 입력칸 왼쪽 아래의 방패. 1:1 방에서는 AI가 묻지 않고 할 수 있는 범위를 고르고(lib/perm.mjs), Orca 채팅에서는 Orca의 권한을 바꾼다. 그 밖의 열린 세션은 지금 권한만 보여 준다.
// 창은 picker.js의 것(MP)을 같이 쓴다
const SHIELD = { ask: '<path d="M9.5 9.6a2.6 2.6 0 1 1 3.6 2.4c-.75.3-1.1.7-1.1 1.3M12 16.5h.01"/>', read: '<path d="M8 11.7h8"/>', plan: '<path d="M8 10h8M8 14h5"/>', edit: '', auto: '<path d="M7.9 11.7l2.9 3 5.4-6"/>', full: '<path d="M12 7.5v5M12 16.2h.01"/>' };
const shield = p => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.7c2.2 1.8 4.9 2.8 8 3v5.8c0 4.6-3 7.9-8 9.8-5-1.9-8-5.2-8-9.8V5.7c3.1-.2 5.8-1.2 8-3z"/>${SHIELD[p]}</svg>`;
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
  const m = state?.mode === 'solo' && !isFar(current) ? state.members?.[0] : null, now = m && permNow(m);
  if (permSent && (permSent.room !== current || permSent.id !== m?.id || permSent.was !== now)) permSent = null;
  drawPermBtn($('#roomPerm'), m?.cloud ? null : permSent?.perm ?? now); // 클라우드에서는 거기 컨테이너 안에서만 움직여 권한을 고르지 않는다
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
// 열린 세션의 권한은 보여 주기만 한다. Orca는 자기 앱에서만 바꾸게 하고(lib/orca-chat.mjs), 터미널에는 대화 중에 바꾸는 명령이 없다
let agentPerm = null; // { cli, cur, list }
function syncAgentPerm(r) {
  const cur = r.options?.perm ?? r.usage?.perm;
  agentPerm = cur ? { cli: r.agent, cur, list: [cur] } : null; drawPermBtn($('#agentPerm'), cur);
}
$('#agentPerm').onclick = e => { if (currentAgent && agentPerm) openPerm(e.currentTarget, { ...agentPerm, note: tr('perm.elsewhere') }); };
