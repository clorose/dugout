// ---------- 머지 화면 (1:1 작업) ----------
// 파일이 바뀐 것만으로는 아무것도 띄우지 않는다. AI가 한 단위의 일을 끝내고 묻거나(mergeAsk), 사용자가 채널 ⋯ 메뉴에서 연다 (lib/merge.mjs)
// 아직 답하지 않은 물음의 자리: 마지막으로 합치거나 되돌린 뒤에 AI가 물은 것 중 맨 나중 것 하나
const mergeAskAt = v => { const h = v.history, wt = v.state.worktree; if (!wt || wt.done || v.running) return -1; const cut = h.findLastIndex(e => ['merge', 'discard', 'cleared'].includes(e.event)); return h.findLastIndex((e, i) => i > cut && e.merge); };
// 이미 머지된 요청의 자리 → 해당 merge 이벤트 (외부에서 머지된 것은 제외). 머지 완료(.gitg) 바로 앞에서 완료 노드로 남아 이어진다
function mergeDoneMap(h) {
  const m = new Map(); let last = -1;
  for (let i = 0; i < h.length; i++) {
    const e = h[i];
    if (e.merge) last = i;
    else if (e.event === 'merge') { if (last >= 0 && !e.git?.elsewhere) m.set(last, e); last = -1; }
    else if (e.event === 'discard' || e.event === 'cleared') last = -1;
  }
  return m;
}
function mergeAsk(e, view) {
  const row = itemOf(current), into = view?.into || row?.into || '';
  const bits = [row?.files ? tr('merge.filesCount', { n: row.files }) : '', row?.commits ? (row.commits === 1 ? tr('git.count1') : tr('git.count', { n: row.commits })) : ''].filter(Boolean).join(' · ');
  return `<div class="mask">${cardIcon('merge')}<div class="ah"><b>${into ? `<span class="gt">${esc(into)}</span> ` : ''}${esc(tr('merge.ask'))}</b>${bits ? `<span class="mk-meta">${esc(bits)}</span>` : ''}</div><div class="ab"><span class="mk-t">${esc(e.merge.title)}</span></div><div class="mk-act"><button type="button" class="btn sm" data-mergeopen>${esc(tr('merge.open'))}</button></div></div>`;
}
function mergeAskDone(e, mergeEv, view) {
  const into = mergeEv?.git?.into || view?.into || itemOf(current)?.into || '';
  return `<div class="mask done">${cardIcon('check')}<div class="ah"><b>${into ? `<span class="gt">${esc(into)}</span> ` : ''}${esc(tr('merge.requested'))}</b>${e.ts ? `<span class="mk-meta">${esc(hm(e.ts))}</span>` : ''}</div></div>`;
}
const mergeable = r => !!r && !r.copy && r.status !== 'working' && !!(r.files || r.commits);

let MERGE = null; // { id, files, commits, commitItems, repo, branch, into, picks, diffs, openDiffs, filter, busy }
const mergeDlg = $('#mergeDlg'), mergeTitle = $('#mergeTitle'), mergeErr = $('#mergeErr'), mergeFilter = $('#mergeFilter');
const mergeCall = (id, act, json) => api(`/api/rooms/${encodeURIComponent(id)}/${act}`, json ? { json } : undefined).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const FMARK = { A: '+', D: '−', R: '→', M: '~' };
const splitFile = p => { const i = p.lastIndexOf('/'); return i < 0 ? [p, ''] : [p.slice(i + 1), p.slice(0, i)]; };
const mergeDiffHtml = raw => {
  if (!raw) return `<div class="m-dnote">${esc(tr('merge.diffEmpty'))}</div>`;
  const lines = raw.split('\n').map(l => {
    const cls = l.startsWith('@@') ? 'hunk' : l[0] === '+' && !l.startsWith('+++') ? 'add' : l[0] === '-' && !l.startsWith('---') ? 'del' : '';
    return `<span${cls ? ` class="${cls}"` : ''}>${esc(l) || ' '}</span>`;
  }).join('');
  return `<pre class="m-dpre">${lines}</pre>`;
};
function syncTitleCnt() {
  const n = mergeTitle.value.length, el = $('#mergeTitleCnt');
  el.textContent = tr(n > 50 ? 'merge.charWarn' : 'merge.charCount', { n });
  el.classList.toggle('warn', n > 50);
}
function undoSpec(m) {
  const repo = (m.repo || '').split('/').pop();
  const f = m.files.filter(x => !x.kept).length || m.files.length, c = m.commits.length;
  if (f && c) return { label: tr('merge.undoBoth'), ask: tr('undo.confirmBoth', { files: f, commits: c, repo }) };
  if (!f && c) return { label: tr('merge.undoCommits', { n: c }), ask: tr('undo.confirmCommits', { n: c, repo }) };
  return { label: tr('merge.undoFiles'), ask: tr('undo.confirm', { n: f, repo }) };
}
// 파일 한 줄: 체크, 상태, 이름, 폴더, 옆에 적을 것, 펼쳐 보기 (tidy.js도 쓴다)
function fileRow(f, { on, open, body, side, view }) {
  const [name, dir] = splitFile(f.file);
  return `<div class="mf-wrap"><div class="mf-row"><label class="mf"><input type="checkbox" value="${esc(f.file)}"${on ? ' checked' : ''}><span class="k ${f.status}" aria-hidden="true">${FMARK[f.status] ?? '~'}</span><span class="n" title="${esc(f.file)}"><span class="m-fn">${esc(name)}</span>${dir ? `<span class="m-fd">${esc(dir)}</span>` : ''}</span>${side ? `<small>${esc(side)}</small>` : ''}</label><button type="button" class="m-diff" data-mdiff="${esc(f.file)}" aria-expanded="${open}">${esc(open ? tr('merge.diffHide') : view)}</button></div>${open ? `<div class="m-diffbox">${body()}</div>` : ''}</div>`;
}
function renderMergeFiles() {
  const m = MERGE; if (!m) return;
  const q = m.filter.trim().toLowerCase(), list = q ? m.files.filter(f => f.file.toLowerCase().includes(q)) : m.files;
  $('#mergeFiles').innerHTML = list.map(f => fileRow(f, { on: m.picks.has(f.file), open: m.openDiffs.has(f.file), side: f.kept ? tr('merge.kept') : '', view: tr('merge.diff'),
    body: () => m.diffs.has(f.file) ? mergeDiffHtml(m.diffs.get(f.file)) : `<div class="m-dnote">${esc(tr('merge.diffLoading'))}</div>` })).join('');
}
function syncMerge() {
  const m = MERGE; if (!m) return;
  const n = m.picks.size, total = m.files.length;
  const one = $('#mergeOne').checked; $('#mergeTitleBox').hidden = !n || !one; $('#mergeOneBox').hidden = !n; $('#mergeHow').hidden = one; // 커밋 제목은 하나로 묶을 때만 쓴다
  $('#mergeCount').textContent = total ? `${n}/${total}` : '';
  const allBtn = $('#mergeAll'); allBtn.hidden = !total;
  allBtn.textContent = tr(total && n === total ? 'merge.unselectAll' : 'merge.selectAll');
  $('#mergeLeft').hidden = !total || n === total;
  $('#mergeGo').disabled = !!m.busy || !n && !m.commits.length;
  $('#mergeUndo').disabled = !!m.busy;
  syncTitleCnt();
}
async function openMerge(id) {
  const m = MERGE = { id, files: [], commits: [], commitItems: [], picks: new Set(), diffs: new Map(), openDiffs: new Set(), filter: '', busy: false };
  const r = await mergeCall(id, 'merge'); if (MERGE !== m) return;
  if (r.error) { MERGE = null; return popup(r.error); }
  if (!r.files.length && !r.commits.length) { MERGE = null; return popup(tr('merge.empty')); }
  Object.assign(m, r);
  m.picks = new Set(r.files.filter(f => !f.kept).map(f => f.file));
  const into = r.into || tr('merge.noBranch'), repoName = (r.repo || '').split('/').pop();
  $('#mergeH').textContent = tr('merge.head', { into }); mergeErr.textContent = '';
  $('#mergeRoute').innerHTML = [repoName && `<span>${esc(repoName)}</span>`, r.branch && `<span class="br">${esc(r.branch)}</span><span aria-hidden="true">→</span><span class="br">${esc(into)}</span>`].filter(Boolean).join('<span aria-hidden="true">·</span>');
  $('#mergeOne').checked = $('#mergeOne').disabled = !!r.one; mergeTitle.value = r.title ?? ''; mergeTitle.placeholder = tr('merge.titleHint');
  mergeFilter.value = ''; mergeFilter.placeholder = tr('merge.filter'); mergeFilter.hidden = r.files.length <= 8;
  $('#mergeFilesBox').hidden = !r.files.length;
  const cBox = $('#mergeCommitsBox'), items = r.commitItems?.length ? r.commitItems : r.commits.map(t => ['', t]);
  cBox.hidden = !items.length; cBox.open = !r.files.length || items.length <= 3;
  $('#mergeCommitCount').textContent = tr('merge.commitCount', { n: items.length });
  $('#mergeCommits').innerHTML = items.map(([h, t]) => `<li title="${esc(t)}"><span>${esc(t)}</span>${h ? `<code>${esc(h)}</code>` : ''}</li>`).join('');
  $('#mergeGo').textContent = tr('merge.go');
  $('#mergeUndo').textContent = undoSpec(m).label;
  renderMergeFiles(); syncMerge();
  if (!mergeDlg.open) mergeDlg.show();
  $('#mergeGo').focus();
}
// 하나로 묶겠다고 고르면 제목을 받는다
$('#mergeOne').onchange = async () => {
  const m = MERGE; if (!m) return; syncMerge(); if (!$('#mergeOne').checked) return; mergeTitle.focus(); if (mergeTitle.value || m.asked) return; m.asked = true;
  mergeTitle.placeholder = tr('merge.titleWait'); // 적어 둔 제목이 없으면 그 대화의 AI가 짓는다. 그사이 직접 쓰면 그대로 둔다
  const t = await mergeCall(m.id, 'merge?title'); if (MERGE !== m) return;
  if (!mergeTitle.value && t.title) { mergeTitle.value = t.title; syncTitleCnt(); }
  mergeTitle.placeholder = tr('merge.titleHint');
};
async function mergeRun(act, btn, word, body) {
  const m = MERGE, was = btn.textContent; m.busy = true; btn.textContent = word; mergeErr.textContent = ''; syncMerge();
  const r = await mergeCall(m.id, act, body); m.busy = false; if (MERGE !== m) return refresh();
  btn.textContent = was; syncMerge();
  if (r.error) { mergeErr.textContent = r.error; return; }
  mergeDlg.close(); refresh(); if (r.asked) goTalk(m.id); // 충돌해서 이 채팅의 AI에게 맡겼다. 해결하는 것을 바로 본다
}
$('#mergeForm').onsubmit = e => {
  e.preventDefault(); if (!MERGE || MERGE.busy) return;
  const one = $('#mergeOne').checked && MERGE.picks.size > 0, title = one ? mergeTitle.value.trim() : MERGE.title ?? '';
  if (one && !title) { mergeErr.textContent = tr('merge.needTitle'); return mergeTitle.focus(); }
  mergeRun('merge', $('#mergeGo'), tr('act.merging'), { title, one, skip: MERGE.files.map(f => f.file).filter(f => !MERGE.picks.has(f)) });
};
$('#mergeUndo').onclick = async () => {
  const m = MERGE; if (!m || m.busy) return;
  const u = undoSpec(m);
  if (await popup(u.ask, { title: u.label, ok: u.label, danger: true }) && MERGE === m) mergeRun('discard', $('#mergeUndo'), tr('act.undoing'), {});
};
$('#mergeFiles').onchange = e => {
  const m = MERGE, inp = e.target; if (!m || inp.type !== 'checkbox') return;
  inp.checked ? m.picks.add(inp.value) : m.picks.delete(inp.value);
  syncMerge();
};
$('#mergeFiles').onclick = async e => {
  const b = e.target.closest('[data-mdiff]'), m = MERGE; if (!b || !m) return;
  const f = b.dataset.mdiff;
  if (m.openDiffs.has(f)) { m.openDiffs.delete(f); return renderMergeFiles(); }
  m.openDiffs.add(f); renderMergeFiles();
  if (m.diffs.has(f)) return;
  const r = await mergeCall(m.id, `merge?file=${encodeURIComponent(f)}`);
  if (MERGE !== m) return;
  m.diffs.set(f, r.error ? '' : (r.diff ?? ''));
  if (m.openDiffs.has(f)) renderMergeFiles();
};
$('#mergeAll').onclick = () => {
  const m = MERGE; if (!m || m.busy) return;
  if (m.picks.size === m.files.length) m.picks.clear();
  else m.files.forEach(f => m.picks.add(f.file));
  renderMergeFiles(); syncMerge();
};
mergeFilter.oninput = () => { if (!MERGE) return; MERGE.filter = mergeFilter.value; renderMergeFiles(); };
mergeTitle.oninput = syncTitleCnt;
$('#mergeClose').onclick = () => mergeDlg.close();
const fileDlg = () => $('#mergeDlg[open], #tidyDlg[open], #pullDlg[open]'); // 이 창과 커밋 안 한 파일 창(tidy.js), 받기 창(pull.js)은 닫기와 Tab을 같이 다룬다
$('#mergeScrim').addEventListener('mousedown', e => { e.preventDefault(); fileDlg()?.close(); });
mergeDlg.addEventListener('close', () => { MERGE = null; });
// showModal은 긴 대화에서 레이아웃을 통째로 다시 계산해 느리다 → settings.js와 같이 show() + Esc/Tab으로 다룬다
document.addEventListener('keydown', e => {
  const dlg = fileDlg(); if (!dlg || e.defaultPrevented || e.isComposing || document.querySelector('dialog:modal')) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return dlg.close(); }
  if (e.key !== 'Tab') return;
  const l = [...dlg.querySelectorAll('button, input, summary, [tabindex="0"]')].filter(x => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length), on = document.activeElement, first = l[0], last = l.at(-1);
  if (!dlg.contains(on) || on === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
});
$('#log').addEventListener('click', e => { if (e.target.closest('[data-mergeopen]')) openMerge(current); });
