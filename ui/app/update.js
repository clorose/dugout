// ---------- 새 버전 ----------
// 맥 앱은 앱에 부탁해 확인하고 설치한다 (desktop/src-tauri/src/update.rs, 답은 updateSay로 온다). npm으로 깐 곳은 서버가 확인하고(lib/update.mjs) 명령만 보여 준다. 그 밖에는 아무것도 보이지 않는다
// 기본은 켜짐이고 기기마다 끈다. 꺼져 있으면 `지금 확인`을 누를 때만 묻는다. 설치는 누를 때만 한다
const APP_UPD = window.LYCAO_UPDATE ?? null, // 스스로 업데이트할 수 있는 앱의 버전 (앱이 넣는다)
  DAY = 86400_000;
const UPD = { how: APP_UPD ? 'app' : null, now: APP_UPD ?? '', state: '', version: '', command: '', pct: 0, text: '', at: 0 }; // state: checking | new | none | noCheck | getting | putting | failed
const updOn = () => { try { return localStorage.getItem('dugout:update') !== '0'; } catch { return true; } };
const updBusy = () => ['getting', 'putting'].includes(UPD.state);
let updWait = 0;
// 앱도 이것을 부른다
function updateSay(m) {
  clearTimeout(updWait);
  if (m.state === 'new') UPD.version = String(m.version); else if (m.state === 'none') UPD.version = '';
  Object.assign(UPD, { state: m.state, pct: Number(m.pct) || 0, text: String(m.text ?? '') }); drawUpd();
}
async function checkUpd(force = false) {
  if (!UPD.how || updBusy() || UPD.state === 'checking') return;
  UPD.at = Date.now(); UPD.state = 'checking'; drawUpd();
  if (UPD.how === 'app') { updWait = setTimeout(() => updateSay({ state: 'noCheck' }), 20_000); return askApp('update-check'); }
  const r = await api('/api/update', { json: { force } }).then(x => x.json()).catch(e => ({ error: e.message }));
  updateSay(r.error ? { state: 'noCheck' } : r.latest ? { state: 'new', version: r.latest } : { state: 'none' });
}
function drawUpd() {
  const app = UPD.how === 'app', v = UPD.version, st = UPD.state;
  $('#updBtn').hidden = !v; $('#updBtnTx').textContent = updBusy() ? updStep() : v ? tr('upd.btn', { v }) : '';
  $('#updRow').hidden = !UPD.how; $('#updDesc').textContent = UPD.how ? tr(app ? 'upd.descApp' : 'upd.descNpm') : '';
  $('#updSay').textContent = st === 'checking' ? tr('upd.checking') : st === 'noCheck' ? tr('upd.noCheck') : v ? tr('upd.found', { v }) : st === 'none' ? tr('upd.latest', { v: UPD.now }) : '';
  $('#updCheck').disabled = st === 'checking' || updBusy();
  for (const b of document.querySelectorAll('#updSeg [data-upd]')) b.setAttribute('aria-pressed', String((b.dataset.upd === '1') === updOn()));
  if (!$('#updDlg').open) return;
  if (!v) return $('#updDlg').close();
  $('#updH').textContent = tr('upd.title'); $('#updLead').textContent = tr('upd.ready', { v }); $('#updText').textContent = tr(app ? 'upd.textApp' : 'upd.textNpm');
  $('#updCmd').innerHTML = UPD.command ? setCmd(UPD.command) : '';
  $('#updNotes').href = `https://github.com/clorose/lycao/releases/tag/lycao-v${encodeURIComponent(v)}`;
  $('#updBar').hidden = !updBusy(); if (st === 'putting') $('#updBar').removeAttribute('value'); else $('#updBar').value = UPD.pct;
  $('#updErr').textContent = st === 'failed' ? tr('upd.failed', { msg: UPD.text }) : '';
  $('#updGo').hidden = !app; $('#updGo').disabled = updBusy(); $('#updGo').textContent = updBusy() ? updStep() : tr('upd.go');
}
const updStep = () => UPD.state === 'putting' ? tr('upd.putting') : tr('upd.getting', { n: UPD.pct });
$('#updBtn').onclick = () => { $('#updDlg').showModal(); drawUpd(); };
$('#updClose').onclick = () => $('#updDlg').close();
$('#updDlg').addEventListener('click', async e => {
  if (e.target === $('#updDlg')) return $('#updDlg').close();
  const c = e.target.closest('[data-cp]'); if (!c) return;
  c.textContent = tr(await (navigator.clipboard?.writeText(c.dataset.cp).then(() => true, () => false) ?? false) ? 'act.copied' : 'common.copyFail'); setTimeout(() => { c.textContent = tr('act.copy'); }, 1500);
});
$('#updGo').onclick = () => { if (updBusy()) return; updateSay({ state: 'getting', pct: 0 }); askApp('update-install'); };
$('#updCheck').onclick = () => checkUpd(true);
$('#updSeg').onclick = e => {
  const b = e.target.closest('[data-upd]'); if (!b) return;
  try { b.dataset.upd === '0' ? localStorage.setItem('dugout:update', '0') : localStorage.removeItem('dugout:update'); } catch {}
  if (updOn()) { if (!UPD.version) checkUpd(); } else if (!updBusy()) Object.assign(UPD, { version: '', state: '' });
  drawUpd();
};
// 문구를 받은 뒤 한 번, 그 뒤로는 하루에 한 번 (잠들었다 깨도 되게 한 시간마다 날짜를 본다)
async function startUpd() {
  if (!UPD.how) { const r = await api('/api/update').then(x => x.json()).catch(() => null); if (!r?.how) return; Object.assign(UPD, { how: r.how, now: r.version, command: r.command }); }
  drawUpd(); if (updOn()) checkUpd();
  setInterval(() => { if (updOn() && Date.now() - UPD.at > DAY) checkUpd(); }, 3600_000);
}
