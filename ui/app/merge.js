// ---------- 머지 화면 (1:1 작업) ----------
// 파일이 바뀐 것만으로는 아무것도 띄우지 않는다. AI가 한 단위의 일을 끝내고 묻거나(mergeAsk), 사용자가 채널 ⋯ 메뉴에서 연다 (lib/merge.mjs)
// 아직 답하지 않은 물음의 자리: 마지막으로 합치거나 되돌린 뒤에 AI가 물은 것 중 맨 나중 것 하나
const mergeAskAt = v => { const h = v.history, wt = v.state.worktree; if (!wt || wt.done || v.running) return -1; const cut = h.findLastIndex(e => ['merge', 'discard', 'cleared'].includes(e.event)); return h.findLastIndex((e, i) => i > cut && e.merge); };
const mergeAsk = e => `<div class="mask"><div><b>${esc(tr('merge.ask'))}</b><span>${esc(e.merge.title)}</span></div><button type="button" class="btn sm" data-mergeopen>${esc(tr('merge.open'))}</button></div>`;
const mergeable = r => !!r && !r.copy && r.status !== 'working' && !!(r.files || r.commits);

let MERGE = null; // { id, files, commits, repo, busy }
const mergeDlg = $('#mergeDlg'), mergeTitle = $('#mergeTitle'), mergeErr = $('#mergeErr');
const mergeCall = (id, act, json) => api(`/api/rooms/${encodeURIComponent(id)}/${act}`, json ? { json } : undefined).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const mergePicks = () => [...$('#mergeFiles').querySelectorAll('input:checked')].map(x => x.value);
const FMARK = { A: '+', D: '−', R: '→', M: '~' };
function syncMerge() {
  const n = mergePicks().length, m = MERGE; if (!m) return;
  $('#mergeTitleBox').hidden = !n; $('#mergeCount').textContent = m.files.length ? `${n}/${m.files.length}` : '';
  $('#mergeLeft').hidden = n === m.files.length;
  $('#mergeGo').disabled = !!m.busy || !n && !m.commits.length; $('#mergeUndo').disabled = !!m.busy;
}
async function openMerge(id) {
  const m = MERGE = { id, files: [], commits: [] }, r = await mergeCall(id, 'merge'); if (MERGE !== m) return;
  if (r.error) { MERGE = null; return popup(r.error); }
  if (!r.files.length && !r.commits.length) { MERGE = null; return popup(tr('merge.empty')); }
  Object.assign(m, r);
  $('#mergeH').textContent = tr('merge.head', { into: r.into || tr('merge.noBranch') }); mergeErr.textContent = '';
  mergeTitle.value = r.title ?? ''; mergeTitle.placeholder = tr('merge.titleHint');
  $('#mergeFilesBox').hidden = !r.files.length; $('#mergeCommitsBox').hidden = !r.commits.length;
  $('#mergeFiles').innerHTML = r.files.map(f => `<label class="mf"><input type="checkbox" value="${esc(f.file)}"${f.kept ? '' : ' checked'}><span class="k ${f.status}" aria-hidden="true">${FMARK[f.status] ?? '~'}</span><span class="n" title="${esc(f.file)}"><bdi>${esc(f.file)}</bdi></span>${f.kept ? `<small>${esc(tr('merge.kept'))}</small>` : ''}</label>`).join('');
  $('#mergeCommits').innerHTML = r.commits.map(c => `<li>${esc(c)}</li>`).join('');
  $('#mergeGo').textContent = tr('merge.go'); $('#mergeUndo').textContent = tr('act.undoFiles'); syncMerge(); mergeDlg.showModal();
  if (r.title || !mergePicks().length) return;
  mergeTitle.placeholder = tr('merge.titleWait'); // 적어 둔 제목이 없으면 그 대화의 AI가 짓는다. 그사이 직접 쓰면 그대로 둔다
  const t = await mergeCall(id, 'merge?title'); if (MERGE !== m) return;
  if (!mergeTitle.value && t.title) mergeTitle.value = t.title; mergeTitle.placeholder = tr('merge.titleHint');
}
async function mergeRun(act, btn, word, body) {
  const m = MERGE, was = btn.textContent; m.busy = true; btn.textContent = word; mergeErr.textContent = ''; syncMerge();
  const r = await mergeCall(m.id, act, body); m.busy = false; if (MERGE !== m) return refresh();
  btn.textContent = was; syncMerge();
  if (r.error) { mergeErr.textContent = r.error; return; }
  mergeDlg.close(); refresh();
}
$('#mergeForm').onsubmit = e => {
  e.preventDefault(); if (!MERGE || MERGE.busy) return;
  const picks = mergePicks(), title = mergeTitle.value.trim();
  if (picks.length && !title) { mergeErr.textContent = tr('merge.needTitle'); return mergeTitle.focus(); }
  mergeRun('merge', $('#mergeGo'), tr('act.merging'), { title, skip: MERGE.files.map(f => f.file).filter(f => !picks.includes(f)) });
};
$('#mergeUndo').onclick = async () => {
  const m = MERGE; if (!m || m.busy) return;
  const n = itemOf(m.id)?.files || m.files.length;
  if (await popup(tr('undo.confirm', { n, repo: m.repo.split('/').pop() }), { ok: tr('act.undoFiles'), danger: true }) && MERGE === m) mergeRun('discard', $('#mergeUndo'), tr('act.undoing'), {});
};
$('#mergeFiles').onchange = syncMerge;
$('#mergeClose').onclick = () => mergeDlg.close();
mergeDlg.addEventListener('close', () => { MERGE = null; });
mergeDlg.addEventListener('mousedown', e => { if (e.target === mergeDlg) mergeDlg.close(); });
$('#log').addEventListener('click', e => { if (e.target.closest('[data-mergeopen]')) openMerge(current); });
