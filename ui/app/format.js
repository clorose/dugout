// 커밋 형식 설정: 없음 / 파일(경로를 적으면 쓸 때마다 읽는다. 심링크면 원본) / 직접 입력. 서버에 두어 앱과 폰이 같은 값을 쓴다 (lib/commit-format.mjs)
//   없음은 누르면 바로 바뀐다. 파일과 직접 입력은 적어 둔 것이 있으면 바로, 없으면 적고 저장할 때 바뀐다
let FMT = null, fmtPick = null; // 서버의 값, 골랐지만 아직 적을 것이 없어 저장하지 않은 쪽
function drawFmt() {
  const m = fmtPick ?? FMT?.mode; for (const b of document.querySelectorAll('#fmtSeg [data-fmt]')) { b.disabled = !FMT; b.setAttribute('aria-pressed', String(b.dataset.fmt === m)); }
  $('#fmtForm').hidden = !m || m === 'off'; $('#fmtFile').hidden = m !== 'file'; $('#fmtText').hidden = m !== 'text';
  $('#fmtReal').textContent = FMT?.real ? tr('fmt.real', { path: FMT.real }) : ''; $('#fmtBody').textContent = FMT?.body ?? '';
}
const fmtSay = (err = '', ok = '') => { $('#fmtErr').textContent = err; $('#fmtOk').textContent = ok; };
function takeFmt(r) { FMT = r; fmtPick = null; $('#fmtPath').value = r.path; $('#fmtText').value = r.text; drawFmt(); fmtSay(r.error); }
async function fillFmt() { const r = await api('/api/commit-format').then(x => x.json()).catch(() => null); if (r?.mode) takeFmt(r); else drawFmt(); }
async function saveFmt(mode) {
  const r = await api('/api/commit-format', { json: { mode, ...(mode === 'file' && { path: $('#fmtPath').value }), ...(mode === 'text' && { text: $('#fmtText').value }) } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error && !r.mode) { fmtPick = mode; drawFmt(); return fmtSay(r.error); }
  takeFmt(r); if (mode !== 'off') fmtSay(r.error, tr('fmt.saved'));
}
$('#fmtSeg').onclick = e => {
  const m = e.target.closest('[data-fmt]')?.dataset.fmt; if (!m) return; const box = m === 'file' ? $('#fmtPath') : $('#fmtText');
  if (m === 'off' || box.value.trim()) return saveFmt(m); fmtPick = m; fmtSay(); drawFmt(); box.focus();
};
$('#fmtForm').onsubmit = e => { e.preventDefault(); saveFmt(fmtPick ?? FMT.mode); };
$('#fmtForm').oninput = () => fmtSay();
