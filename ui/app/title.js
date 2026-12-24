// ---------- 대화 위쪽의 제목: 프로젝트 / 제목 ✎ ----------
// 1:1 채널·토론·열린 세션이 같은 모양을 쓴다. ✎를 누르면 그 자리에서 고친다: Enter나 다른 곳을 누르면 저장, Esc는 취소, 비우면 원래 제목
const HEADS = {}; // 칸 id → { id: 대화, room: 방인지, project, place: 폴더 위치·브랜치, kind, title, own: 바꾼 제목일 때 원래 제목, fixed: ✎ 없음(저장해 둔 지난 대화), edit: 고치는 중 }
const PEN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14 8l3 3"/></svg>';
function drawHead(box, h) {
  const was = HEADS[box]; if (was?.edit && was.id === h.id) { HEADS[box] = { ...h, edit: true }; return; } // 고치는 중에 다시 그려도 쓰던 글이 남는다
  HEADS[box] = h;
  const html = `${h.project ? `<span class="pjn"${h.place ? ` title="${esc(h.place)}"` : ''}><span>${esc(h.project)}</span></span><span class="sl" aria-hidden="true">/</span>` : ''}<b class="ht">${kindTag(h.kind)}${esc(h.title)}</b>${h.note ? `<small class="hn">${esc(h.note)}</small>` : ''}${h.fixed ? '' : `<button type="button" class="pen" data-rename aria-label="${esc(tr('act.rename'))}" title="${esc(tr('act.rename'))}">${PEN_SVG}</button>`}`;
  const el = $(`#${box}`); if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
function editHead(box) {
  const h = HEADS[box], el = $(`#${box}`), b = el.querySelector('.ht'); if (!h || h.edit || !b) return;
  h.edit = true; el.dataset.html = '';
  b.outerHTML = `<input class="ht" maxlength="80" value="${esc(h.title)}" placeholder="${esc(h.own ?? h.title)}" aria-label="${esc(tr('act.rename'))}" autocomplete="off" spellcheck="false">`; el.querySelector('.pen').remove();
  const i = el.querySelector('input'); i.focus(); i.select();
  const end = async save => {
    if (!i.isConnected || i.done) return; i.done = true;
    const now = HEADS[box], v = i.value.replace(/\s+/g, ' ').trim(), own = h.own ?? h.title; // 고치는 동안 다른 대화를 열었으면 칸은 이미 그 대화의 것이다
    const next = v || own, changed = save && next !== h.title;
    if (now.id === h.id) { now.edit = false; drawHead(box, changed ? { ...now, title: next, own: next === own ? null : own } : now); }
    if (!changed) return;
    const r = await api(`/api/${h.room ? 'rooms' : 'sessions'}/${encodeURIComponent(h.id)}/title`, { json: { title: next === own ? '' : v } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
    if (r.error) { popup(r.error); if (HEADS[box].id === h.id) drawHead(box, { ...h, edit: false }); return; }
    if (h.room && lastView && current === h.id) { lastView.named = r.title; applyTitle(lastView); }
    refresh();
  };
  i.onkeydown = e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
  i.onblur = () => end(true);
}
for (const box of ['title', 'agentTitle']) $(`#${box}`).addEventListener('click', e => { if (e.target.closest('[data-rename]')) editHead(box); });
