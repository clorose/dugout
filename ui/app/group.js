// ---------- 그룹 채팅 ----------
// 있는 채팅을 여럿 골라 초대하고 함께 이야기한다 (lib/group.mjs). 고르는 목록은 새 채널 화면과 대화상대 칸이 같이 쓴다. 목록은 쪽으로 나눈다
const isGroup = () => curState?.mode === 'group';
const GP_PAGE = 5, chatOf = m => itemOf(m.room)?.title ?? m.title ?? '', whoIs = m => chatOf(m) ? `${m.label}(${chatOf(m)})` : m.label;
// 초대할 수 있는 채팅: 이 기기의 1:1 채팅, 현재 보고 있는 프로젝트 우선·최근 순. more = 오래돼서 목록에 없는 것까지 서버에서 찾은 것
const guests = (skip, more = []) => [...new Map([...more, ...(DASHDATA ? rooms(DASHDATA) : [])].map(r => [r.id, r])).values()]
  .filter(r => r.mode === 'solo' && !isFar(r.id) && !isCoach(r.id) && !skip.includes(r.id))
  .sort((a, b) => !!a.archived - !!b.archived || (PROJECT ? (b.projectName === PROJECT) - (a.projectName === PROJECT) : 0) || (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
// box에 찾기·목록·쪽을 그린다. o = { on: 고른 채팅 ID들(새 채널), skip: 이미 들어온 채팅들(대화상대), pick(채팅) }. 다시 그려도 찾던 글과 쪽은 남는다
function guestList(box, o) {
  const g = box.gp ??= { q: '', page: 1 }; g.o = o;
  if (!box.firstChild) {
    box.innerHTML = `<div class="ghead"><input type="search" class="gq" placeholder="${esc(tr('adopt.search'))}" aria-label="${esc(tr('adopt.searchAria'))}" autocomplete="off" spellcheck="false"><span class="gcnt" hidden></span></div><div class="gl"></div><div class="gpg"><button type="button" class="btn ghost sm" data-gp="-1">${esc(tr('adopt.prev'))}</button><span></span><button type="button" class="btn ghost sm" data-gp="1">${esc(tr('adopt.next'))}</button></div>`;
    box.querySelector('.gq').oninput = e => { g.q = e.target.value; g.page = 1; guestList(box, g.o); clearTimeout(g.t); const q = g.q.trim(); if (q) g.t = setTimeout(async () => { const r = await api(`/api/search?mode=solo&limit=60&q=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => null); if (r?.rooms && q === g.q.trim()) { g.more = r.rooms; guestList(box, g.o); } }, 250); };
    box.querySelector('.gq').onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
    box.onclick = e => { const p = e.target.closest('[data-gp]'), b = e.target.closest('[data-chat]'); if (p) { g.page += Number(p.dataset.gp); guestList(box, g.o); } else if (b) g.o.pick(guests([], g.more).find(r => r.id === b.dataset.chat), b); };
  }
  const cnt = box.querySelector('.gcnt');
  if (cnt) { cnt.hidden = !o.on?.length; cnt.textContent = o.on?.length ? tr('grp.count', { n: o.on.length }) : ''; }
  const words = g.q.toLowerCase().split(/\s+/).filter(Boolean), all = guests(o.skip ?? [], g.more), l = all.filter(r => { const hay = `${r.projectName ?? ''} ${r.title} ${membersWord(r)}`.toLowerCase(); return words.every(w => hay.includes(w)); });
  const pages = Math.max(1, Math.ceil(l.length / GP_PAGE)); g.page = Math.min(Math.max(1, g.page), pages);
  const html = l.slice((g.page - 1) * GP_PAGE, g.page * GP_PAGE).map(r => { const cli = r.members?.[0]?.cli, on = o.on?.some(x => x.id === r.id);
    return `<button type="button" class="adi" data-chat="${esc(r.id)}"${o.on ? ` aria-pressed="${on}"` : ''}>${av(cli, AGENT_LABEL[cli] ?? cli, 'sm')}<span class="t"><b>${esc(watchName(r))}</b><small>${esc([AGENT_LABEL[cli] ?? cli, timeOf(r) ? ago(timeOf(r)) : ''].filter(Boolean).join(' · '))}</small></span><span class="gk${o.on ? ` chk${on ? ' on' : ''}` : ''}">${o.on ? (on ? '✓' : '') : esc(tr('act.invite'))}</span></button>`; }).join('') || `<p class="ade">${esc(tr(all.length ? 'adopt.noMatch' : 'grp.noChats'))}</p>`;
  const list = box.querySelector('.gl'); if (list.was !== html) { const id = document.activeElement?.closest?.('.gl') === list && document.activeElement.dataset.chat; list.innerHTML = list.was = html; if (id) list.querySelector(`[data-chat="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); }
  const pg = box.querySelector('.gpg'), [a, b] = pg.querySelectorAll('button'); pg.hidden = pages < 2; pg.querySelector('span').textContent = tr('adopt.page', { page: g.page, pages }); a.disabled = g.page <= 1; b.disabled = g.page >= pages;
}

// ---------- 새 그룹 채팅 ----------
let GROUP = []; // 고른 채팅, 고른 순서대로
function renderGuests() {
  const on = mode === 'group';
  $('#guestList').hidden = !on;
  $('#guestOn').hidden = !on || !GROUP.length;
  if (!on) return;
  $('#guestOn').innerHTML = GROUP.map(r => { const cli = r.members?.[0]?.cli; return `<button type="button" class="gchip" data-drop="${esc(r.id)}" aria-label="${esc(`${r.title} ${tr('act.kick')}`)}" title="${esc(tr('act.kick'))}">${av(cli, AGENT_LABEL[cli] ?? cli, 'sm')}<span>${esc(r.title)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`; }).join('');
  guestList($('#guestList'), { on: GROUP, pick: r => { GROUP = GROUP.some(x => x.id === r.id) ? GROUP.filter(x => x.id !== r.id) : [...GROUP, r]; renderSeats(); } });
}
$('#guestOn').onclick = e => { const b = e.target.closest('[data-drop]'); if (b) { GROUP = GROUP.filter(r => r.id !== b.dataset.drop); renderSeats(); $('#guestList .gq').focus(); } };

// ---------- 대화상대 칸 ----------
function groupPeople(state) {
  $('#inRoom').innerHTML = state.members.map(m => `<div class="person">${av(m.id, m.label)}<div class="name" data-who="${esc(m.id)}">${esc(m.label)}<small title="${esc(chatOf(m))}">${esc(chatOf(m))}</small></div>${state.members.length > 2 ? `<button class="btn ghost sm" data-leave="${esc(m.id)}">${esc(tr('act.kick'))}</button>` : ''}</div>`).join('');
  if (!$('#people').classList.contains('open') && !$('#people').offsetParent) return; // 닫혀 있으면 목록을 만들지 않는다. 열 때 다시 부른다
  const box = $('#invite'); if (!box.querySelector('.gq')) { box.innerHTML = ''; box.gp = null; }
  guestList(box, { skip: state.members.map(m => m.room), pick: async (r0, b) => { b.disabled = true; const r = await post('join', { chat: r0.id }); if (r?.error) { b.disabled = false; popup(r.error); } } });
}
// 할 말이 없어 넘긴 AI들. 이어서 넘긴 것은 한 줄로 모은다
const passHtml = l => `<div class="passln">${esc(tr('grp.passed', { names: [...new Set(l.map(e => e.label))].join(', ') }))}</div>`;
// 글 속의 @이름을 굵게. 태그 안의 글은 건드리지 않는다
function markCalls(html, members) {
  const names = [...new Set(members.flatMap(m => [m.label, AGENT_LABEL[m.cli] ?? m.label]))].sort((a, b) => b.length - a.length).map(n => esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return names.length ? html.replace(new RegExp(`(?<![\\w.])@(?:${names.join('|')})(?![A-Za-z0-9_-])(?![^<]*>)`, 'gi'), x => `<b class="at">${x}</b>`) : html;
}
// 입력칸에 @를 치면 뜨는 이름 목록 (slash.js가 그린다) → { list, put(고른 것) } | null
function callHits() {
  if (!isGroup()) return null;
  const at = input.selectionStart, head = input.value.slice(0, at), m = head.match(/(?:^|\s)@([^\s@]*)$/); if (!m || at !== input.selectionEnd) return null;
  const q = m[1].toLowerCase(), list = curState.members.filter(x => x.label.toLowerCase().includes(q) || chatOf(x).toLowerCase().includes(q)).map(x => ({ name: x.label, desc: chatOf(x), id: x.id }));
  return list.length ? { q, list, put: c => { const from = at - m[1].length - 1, s = `@${c.name} `; input.setRangeText(s, from, at, 'end'); } } : null;
}
