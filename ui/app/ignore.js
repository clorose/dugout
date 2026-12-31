// 브리핑에서 무시하기: 프로젝트나 채팅을 브리핑·요약·감독에서 뺀다. 다른 화면에는 그대로 나온다. 서버(tags.json)에 두어 앱과 폰이 같은 값을 쓴다 (lib/tags.mjs의 setIgnored)
//   넣는 곳은 셋이다: 브리핑 줄의 눈 아이콘, 채팅·프로젝트의 우클릭 메뉴(폰은 길게 누르기), 설정 → 화면
const IGN = () => DASHDATA?.ignored ?? { chats: {}, projects: [] };
const ignored = (id, project = null) => id != null && Object.hasOwn(IGN().chats, id) || project != null && IGN().projects.includes(project);
const ignCount = () => Object.keys(IGN().chats).length + IGN().projects.length;
const ignBtn = (k, of) => `<button type="button" class="ign" data-ignore="${k}" data-of="${esc(of)}" title="${esc(tr('act.ignore'))}" aria-label="${esc(tr('act.ignore'))}">${ICON_EYE_OFF}</button>`;
async function setIgnore(what, on = true) {
  const r = await api('/api/ignore', { json: { ...what, ...(what.id && { title: itemOf(what.id)?.title ?? '' }), on } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') })), open = $('#setDlg').open;
  if (open) $('#ignErr').textContent = r.error ?? ''; else if (r.error) popup(r.error);
  if (!r.error) { DASHDATA.ignored = r; await refresh().catch(() => {}); }
  drawIgn();
}
function drawIgn() {
  const g = IGN(), row = (k, of, name) => `<div class="igr"><small>${esc(tr(k === 'proj' ? 'ign.proj' : 'ign.chat'))}</small><span>${esc(name || of)}</span><button type="button" data-back="${k}" data-of="${esc(of)}">${esc(tr('act.unignore'))}</button></div>`;
  $('#ignList').innerHTML = g.projects.map(p => row('proj', p, p)).join('') + Object.entries(g.chats).map(([id, t]) => row('chat', id, itemOf(id)?.title ?? t)).join('');
  const chats = DASHDATA ? [...rooms(DASHDATA), ...(DASHDATA.sessions ?? [])].filter(x => x.mode !== 'group' && !x.archived && !ignored(x.id, x.projectName)) : [], projs = (DASHDATA?.order ?? []).filter(p => !ignored(null, p));
  const group = (k, l) => l.length ? `<optgroup label="${esc(tr(k))}">${l.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</optgroup>` : '';
  $('#ignAdd').innerHTML = `<option value="">${esc(tr('ign.add'))}</option>${group('ign.proj', projs.map(p => [`p:${p}`, p]))}${group('ign.chat', chats.map(x => [`c:${x.id}`, `${x.projectName ? `${x.projectName} · ` : ''}${x.title ?? ''}`]))}`;
}
function openIgn() { openSet('brief'); $('#ignRow').scrollIntoView({ block: 'center' }); $('#ignAdd').focus({ preventScroll: true }); }
$('#ignAdd').onchange = e => { const v = e.target.value; if (v) setIgnore(v.startsWith('p:') ? { project: v.slice(2) } : { id: v.slice(2) }); };
$('#ignList').onclick = e => { const b = e.target.closest('[data-back]'); if (b) setIgnore(b.dataset.back === 'proj' ? { project: b.dataset.of } : { id: b.dataset.of }, false); };
