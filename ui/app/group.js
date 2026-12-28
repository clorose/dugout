// ---------- 그룹 채팅 ----------
// 사용자와 여러 AI가 함께 이야기한다 (lib/group.mjs). 만드는 화면은 create.js의 자리를, 초대하고 내보내는 칸은 room.js의 renderPeople을 토론과 같이 쓴다
const isGroup = () => curState?.mode === 'group';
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
  const q = m[1].toLowerCase(), list = curState.members.filter(x => x.label.toLowerCase().includes(q)).map(x => ({ name: x.label, desc: modelText(x.model), id: x.id }));
  return list.length ? { q, list, put: c => { const from = at - m[1].length - 1, s = `@${c.name} `; input.setRangeText(s, from, at, 'end'); } } : null;
}
