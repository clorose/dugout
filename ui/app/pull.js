// ---------- 기본 브랜치의 새 커밋 받기 ----------
// 목록 줄의 ↓n이나 채팅 ⋯ 메뉴로 연다. 누를 때만 받고 AI를 부르지 않는다. 겹치면 받지 않고, AI에게 맡길지는 여기서 직접 누른다 (lib/pull.mjs)
let PULL = null; // { id, into, branch, n, commits, files, stuck, blocked, remote, auto, each, busy }
const pullDlg = $('#pullDlg'), pullErr = $('#pullErr'), pullAuto = $('#pullAuto');
const pullNote = m => m.stuck ? tr('pull.stuck') : m.blocked ? tr('pull.blocked', { into: m.into }) : m.remote ? tr('pull.remote', { n: m.remote, into: m.into }) : tr('pull.none');
function drawPull() {
  const m = PULL; if (!m) return; const list = m.commits.map(([h, t]) => `<li title="${esc(t)}"><span>${esc(t)}</span><code>${esc(h)}</code></li>`).join('');
  $('#pullBody').innerHTML = m.stuck ? `<p>${esc(pullNote(m))}</p><ul class="pl-files">${m.files.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : m.n ? `<ol class="m-crail">${list}</ol>` : `<p>${esc(pullNote(m))}</p>`;
  $('#pullFoot').hidden = !m.n; $('#pullGo').textContent = tr(m.busy ? 'pull.going' : m.stuck ? 'pull.toAi' : 'home.pull'); $('#pullGo').disabled = m.busy;
}
async function openPull(id) {
  const m = PULL = { id, commits: [], files: [], busy: false }, r = await mergeCall(id, 'pull'); if (PULL !== m) return;
  if (r.error) { PULL = null; return void popup(r.error); }
  Object.assign(m, r); pullErr.textContent = ''; $('#pullForm .pl-auto').hidden = !r.each; pullAuto.checked = r.auto; pullAuto.disabled = false;
  $('#pullH').textContent = [tr('pull.title', { into: r.into }), r.n ? tr('pull.count', { n: r.n }) : ''].filter(Boolean).join(' · '); $('#pullAutoSub').textContent = tr('pull.autoSub', { into: r.into });
  $('#pullRoute').innerHTML = `<span class="br">${esc(r.into)}</span><span aria-hidden="true">→</span><span class="br">${esc(r.branch)}</span>`;
  m.shown = true; drawPull(); if (!pullDlg.open) pullDlg.show(); (r.n ? $('#pullGo') : $('#pullClose')).focus();
}
$('#pullForm').onsubmit = async e => {
  e.preventDefault(); const m = PULL; if (!m?.n || m.busy) return;
  m.busy = true; pullErr.textContent = ''; drawPull();
  const r = m.stuck ? await mergeCall(m.id, 'message', { text: tr('pull.askAi', { into: m.into }) }) : await mergeCall(m.id, 'pull', {});
  m.busy = false; refresh(); if (PULL !== m) return;
  if (r.error) { pullErr.textContent = r.error; return drawPull(); } pullDlg.close();
};
pullAuto.onchange = async () => {
  const m = PULL; if (!m) return; const on = pullAuto.checked; pullAuto.disabled = true; pullErr.textContent = '';
  const r = await mergeCall(m.id, 'pull', { auto: on }); if (PULL !== m) return; pullAuto.disabled = false;
  if (r.error) { pullAuto.checked = !on; pullErr.textContent = r.error; }
};
$('#pullClose').onclick = () => pullDlg.close();
pullDlg.addEventListener('close', () => { if (PULL?.shown) PULL = null; }); // 닫힌 신호는 늦게 온다. 그사이 연 다음 창을 지우지 않는다
