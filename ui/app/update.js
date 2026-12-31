// ---------- 새 버전 ----------
// 맥 앱은 lycao 코드만 갈아 끼운다. 서버가 확인하고 받으면(lib/update.mjs) 앱의 지킴이가 서버를 새 코드로 다시 켜고, 이 화면은 새로고침한다. 폰에서 눌러도 된다
//   앱 껍데기까지 바뀐 버전이면 앱에 부탁해 전체를 받는다 (desktop/src-tauri/src/update.rs, 답은 updateSay로 온다). 이것은 앱 화면에서만 된다
//    npm으로 깐 곳은 서버가 확인하고(lib/update.mjs) 명령만 보여 준다. 그 밖에는 아무것도 보이지 않는다
// 기본은 켜짐이고 기기마다 끈다. 꺼져 있으면 `지금 확인`을 누를 때만 묻는다. 설치는 누를 때만 한다
const APP_UPD = window.LYCAO_UPDATE ?? null, // 스스로 업데이트할 수 있는 앱의 버전 (앱이 넣는다)
  DAY = 86400_000;
const UPD = { how: APP_UPD ? 'app' : null, now: APP_UPD ?? '', state: '', version: '', command: '', pct: 0, text: '', at: 0, id: '', n: 0, whole: false, ready: 0 }; // state: checking | new | none | noCheck | getting | putting(앱 전체 설치) | ending·starting(코드만: 지금 서버가 끝나기, 새 서버가 켜지기) | failed
const updOn = () => { try { return localStorage.getItem('dugout:update') !== '0'; } catch { return true; } };
const updBusy = () => ['getting', 'putting', 'ending', 'starting'].includes(UPD.state);
let updWait = 0;
// 앱도 이것을 부른다
function updateSay(m) {
  clearTimeout(updWait);
  if (m.state === 'new') UPD.version = String(m.version); else if (m.state === 'none') UPD.version = '';
  Object.assign(UPD, { state: m.state, pct: Number(m.pct) || 0, text: String(m.text ?? '') }); drawUpd();
}
const askWhole = () => { updWait = setTimeout(() => updateSay({ state: 'noCheck' }), 20_000); askApp('update-check'); };
async function checkUpd(force = false) {
  if (!UPD.how || updBusy() || UPD.state === 'checking') return;
  UPD.at = Date.now(); UPD.state = 'checking'; drawUpd();
  if (UPD.how === 'app') return askWhole();
  const r = await api('/api/update', { json: { force } }).then(x => x.json()).catch(e => ({ error: e.message }));
  UPD.whole = !!r.app; if (r.app) return APP_UPD ? askWhole() : updateSay({ state: 'none' });
  Object.assign(UPD, { id: r.id ?? '', n: r.n ?? 0 }); updateSay(r.error ? { state: 'noCheck' } : r.latest ? { state: 'new', version: r.latest } : { state: 'none' });
}
// 얼마나 큰 업데이트인가: '' 버전은 그대로이고 커밋만 | patch 맨 끝 숫자만 | major 그 앞 숫자가 올랐다. 여러 버전을 건너뛰면 가장 크게 오른 쪽
const updLevel = (now, v) => { const n = x => /^v?(\d+)\.(\d+)\./.exec(x), a = n(now), b = n(v); return now === v ? '' : a && b && (a[1] !== b[1] || a[2] !== b[2]) ? 'major' : 'patch'; };
function drawUpd() {
  const code = UPD.how === 'code' && !UPD.whole, app = UPD.how === 'app' || UPD.how === 'code', v = UPD.version, st = UPD.state, mine = code && UPD.n, level = v ? updLevel(UPD.now, v) : '', name = !v ? '' : level ? tr(level === 'major' ? 'upd.btnMajor' : 'upd.btn', { v }) : tr('upd.btnMain', { n: UPD.n }); // mine = 이 맥의 저장소에서 만든 것
  $('#updBtn').hidden = !v; $('#updBtnTx').textContent = updBusy() ? updStep() : name; $('#updBtn').dataset.level = level;
  $('#updRow').hidden = !UPD.how; $('#updDesc').textContent = UPD.how ? tr(app ? 'upd.descApp' : 'upd.descNpm') : '';
  $('#updSay').textContent = st === 'checking' ? tr('upd.checking') : st === 'noCheck' ? tr('upd.noCheck') : v ? !level ? tr('upd.foundMain', { n: UPD.n }) : tr('upd.found', { v }) : st === 'none' ? tr('upd.latest', { v: UPD.now }) : '';
  $('#updCheck').disabled = st === 'checking' || updBusy();
  for (const b of document.querySelectorAll('#updSeg [data-upd]')) b.setAttribute('aria-pressed', String((b.dataset.upd === '1') === updOn()));
  if (!$('#updDlg').open) return;
  if (!v) return $('#updDlg').close();
  $('#updH').textContent = level ? name : tr('upd.title'); $('#updLead').textContent = updBusy() ? updStep() : !level ? tr('upd.foundMain', { n: UPD.n }) : [tr('upd.now', { v: UPD.now }), mine && tr('upd.withMain', { n: UPD.n }), level === 'major' && tr('upd.majorNote')].filter(Boolean).join(' · '); $('#updText').textContent = tr(code ? 'upd.textCode' : app ? 'upd.textApp' : 'upd.textNpm');
  $('#updCmd').innerHTML = UPD.command ? setCmd(UPD.command) : '';
  $('#updNotes').hidden = !level; $('#updNotes').dataset.here = mine ? '1' : ''; $('#updNotes').href = `https://github.com/clorose/lycao/releases/tag/lycao-v${encodeURIComponent(v)}`;
  $('#updBar').hidden = !updBusy(); if (st === 'putting') $('#updBar').removeAttribute('value'); else $('#updBar').value = UPD.pct;
  $('#updErr').textContent = st === 'failed' ? tr('upd.failed', { msg: UPD.text }) : '';
  $('#updGo').hidden = !app || updBusy(); $('#updGo').textContent = tr(code ? 'upd.goCode' : 'upd.go');
}
const updStep = () => tr(UPD.state === 'putting' ? 'upd.putting' : (UPD.state === 'ending' || UPD.state === 'starting' || (UPD.how === 'code' && !UPD.whole)) ? 'upd.applying' : 'upd.getting', { n: UPD.pct });
$('#updBtn').onclick = () => { $('#updDlg').showModal(); drawUpd(); };
$('#updNotes').onclick = e => { if (e.currentTarget.dataset.here) { e.preventDefault(); openChangelog(true); } }; // 이 맥의 저장소 것은 GitHub에 아직 없을 수 있어 앱에서 연다
$('#updClose').onclick = () => $('#updDlg').close();
$('#updDlg').addEventListener('click', async e => {
  if (e.target === $('#updDlg')) return $('#updDlg').close();
  const c = e.target.closest('[data-cp]'); if (!c) return;
  c.textContent = tr(await (navigator.clipboard?.writeText(c.dataset.cp).then(() => true, () => false) ?? false) ? 'act.copied' : 'common.copyFail'); setTimeout(() => { c.textContent = tr('act.copy'); }, 1500);
});
$('#updGo').onclick = () => { if (updBusy()) return; updateSay({ state: 'getting', pct: 0 }); if (UPD.how === 'code' && !UPD.whole) putCode(); else askApp('update-install'); };
// 코드 갈아 끼우기: 받아 두라고 한 뒤, 새 코드로 켜진 서버가 답하면 새로고침한다. 서버는 하던 푸시나 저장을 마치고 바뀌므로 기다리는 동안 시간이 걸릴 수 있다
//   진행도: 받기 0~50(받은 양 그대로) → 지금 서버가 끝나기 50~75 → 새 서버가 켜지기 75~95 → 100. 뒤의 둘은 남은 양을 알 수 없어, 그 단계에 있는 동안 단계 끝까지만 천천히 채운다
async function putCode() {
  const ask = json => api('/api/update', json && { json }).then(x => x.json()).catch(() => null), nap = ms => new Promise(r => setTimeout(r, ms));
  const step = (state, pct) => updateSay({ state, pct: Math.round(Math.max(pct, UPD.pct)) }), fill = (from, to, since) => from + (to - from) * (1 - Math.exp(-(Date.now() - since) / 2500));
  const t = await ask(); let r; const job = ask({ install: true }).then(x => { r = x ?? {}; });
  while (!r) { await Promise.race([job, nap(400)]); if (r) break; const x = await ask(); if (x && !r) step('getting', (x.got ?? 0) / 2); }
  if (!r.ok) return updateSay({ state: 'failed', text: r.error ?? tr('common.netError') });
  let at = Date.now(), gone = false; const until = at + 60_000; step('ending', 50);
  for (;;) {
    if (Date.now() > until) return updateSay({ state: 'failed', text: tr('upd.timeout') });
    await nap(300); const x = await ask();
    if (x && x.at > t.at) { step('starting', 100); await nap(250); keepPlace(); return location.reload(); }
    if (x?.failed && x.failed.at > (t.failed?.at ?? 0)) return updateSay({ state: 'failed', text: tr('upd.back') });
    if (!x && !gone) { gone = true; at = Date.now(); }
    gone ? step('starting', fill(75, 95, at)) : step('ending', fill(50, 75, at));
  }
}
// 목록과 함께 온 값(codeReady)이 바뀌었으면 이 맥에 새 묶음이 생긴 것이다
function codeCame(at) { if (UPD.how !== 'code' || at === UPD.ready) return; UPD.ready = at; if (updOn()) checkUpd(); }
$('#updCheck').onclick = () => checkUpd(true);
$('#updSeg').onclick = e => {
  const b = e.target.closest('[data-upd]'); if (!b) return;
  try { b.dataset.upd === '0' ? localStorage.setItem('dugout:update', '0') : localStorage.removeItem('dugout:update'); } catch {}
  if (updOn()) { if (!UPD.version) checkUpd(); } else if (!updBusy()) Object.assign(UPD, { version: '', state: '' });
  drawUpd();
};
// 문구를 받은 뒤 한 번, 그 뒤로는 하루에 한 번 (잠들었다 깨도 되게 한 시간마다 날짜를 본다)
async function startUpd() {
  const r = await api('/api/update').then(x => x.json()).catch(() => null); if (!UPD.how || r?.how === 'code') { if (!r?.how) return; Object.assign(UPD, { how: r.how, now: r.version, command: r.command }); }
  drawUpd(); if (updOn()) checkUpd();
  setInterval(() => { if (updOn() && Date.now() - UPD.at > DAY) checkUpd(); }, 3600_000);
}
