// ---------- 답 도착 알림 ----------
// 새 답이 오거나 AI가 물으면 이 기기의 알림으로 알리고, 누르면 허들에서 그 대화를 연다. 기본은 꺼짐이고 기기마다 켠다 (밖으로 보내지 않는다)
// 브라우저는 Notification을, 데스크톱 앱(웹뷰에는 그것이 없다)은 lycao: 주소로 부탁해 맥 알림을 쓴다 (desktop/src-tauri/src/notify.rs). window.LYCAO_APP은 앱이 넣는 표다
const APP_KEY = window.LYCAO_APP ?? window.DUGGLE_APP ?? null, APP_AT = window.LYCAO_APP ? 'lycao' : 'duggle', // 이름을 바꾸기 전에 깐 맥 앱은 duggle: 주소만 안다
  webNotes = new Map(); // 대화 → 띄운 알림
const noteOn = () => { try { return localStorage.getItem('dugout:notify') === '1'; } catch { return false; } };
const noteCan = () => !!APP_KEY || 'Notification' in window && isSecureContext;
const askApp = (what, q = {}) => { location.href = `${APP_AT}:${what}?${new URLSearchParams({ key: APP_KEY, ...q })}`; }; // 앱이 받고 화면은 옮기지 않는다
let noteErr = '', noted = null; // noted: 대화 → 마지막으로 본 답. 처음 켰을 때 이미 와 있던 답은 알리지 않는다
const noteKey = x => `${x.reply?.ts ?? timeOf(x) ?? 0}|${x.asking || ''}|${x.source && ['blocked', 'waiting'].includes(x.state) ? x.state : ''}`;
function noteNew(d) {
  const first = !noted; noted ??= new Map();
  const all = new Map([...rooms(d), ...(d.sessions ?? []), ...coachList(d)].map(x => [x.id, x])), looking = document.visibilityState === 'visible' && document.hasFocus();
  for (const x of all.values()) {
    if (!isNew(x)) { if (webNotes.has(x.id)) closeNote(x.id); if (x.status === 'working') continue; } // 일하는 중에는 적지 않는다. 적으면 답이 끝났을 때 이미 본 것이 된다
    const k = noteKey(x), was = noted.get(x.id); noted.set(x.id, k);
    if (!first && was !== k && isNew(x) && !looking && noteOn()) showNote(x);
  }
}
function showNote(x) {
  const t = (DASHDATA?.hq ?? []).flatMap(r => r.talks).find(t => t.id === x.id), title = [x.projectName, x.title].filter(Boolean).join(' / ') || 'lycao', body = String(x.note || t?.line || x.reply?.text || '').slice(0, 200);
  if (APP_KEY) { webNotes.set(x.id, null); return askApp('notify', { id: x.id, title, body }); }
  if (!noteCan() || Notification.permission !== 'granted') return;
  try { const n = new Notification(title, { body, tag: x.id, icon: document.querySelector('link[rel=icon]').href }); n.onclick = () => { window.focus(); n.close(); openTalk(x.id); }; webNotes.set(x.id, n); } catch {} // 안드로이드 크롬은 이렇게 만들지 못한다
}
// 다른 기기나 목록에서 읽었으면 알림도 치운다
function closeNote(id) { const n = webNotes.get(id); webNotes.delete(id); if (APP_KEY) askApp('clear', { id }); else n?.close(); }
// 알림을 눌렀을 때 (앱도 이것을 부른다)
function openTalk(id) {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  if (!inHq()) pickFilter('hq');
  if (DASHDATA?.sessions?.some(x => x.id === id)) openAgent(id); else open(id);
}
function drawNote() {
  for (const b of document.querySelectorAll('#noteSeg [data-note]')) { b.setAttribute('aria-pressed', String((b.dataset.note === '1') === (noteOn() && noteCan()))); b.disabled = !noteCan(); }
  $('#noteErr').textContent = noteErr ? tr(noteErr) : noteCan() ? '' : tr('set.noteNo');
}
function setNote(on, err = '') { try { on ? localStorage.setItem('dugout:notify', '1') : localStorage.removeItem('dugout:notify'); } catch {} noteErr = err; drawNote(); }
function noteAnswer(ok) { setNote(ok, ok ? '' : APP_KEY ? 'set.noteDeniedApp' : 'set.noteDenied'); } // 허락 창의 답 (앱도 이것을 부른다)
$('#noteSeg').onclick = async e => {
  const b = e.target.closest('[data-note]'); if (!b) return;
  if (b.dataset.note === '0') return setNote(false);
  if (APP_KEY) return askApp('allow');
  noteAnswer(await Notification.requestPermission() === 'granted');
};
drawNote();
