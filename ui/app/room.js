// ---------- 방 화면 ----------
const speakerOf = e => e?.kind === 'user' ? 'me' : e?.kind === 'ai' || e?.event === 'did' ? e.id : null;
const continues = (a, b) => a && b && speakerOf(a) && speakerOf(a) === speakerOf(b) && b.ts - a.ts < 5 * 6e4;

// 이번 토론(직전 종료 다음부터 i까지)에 쓴 토큰
function debateUsage(history, i) {
  let s = i; while (s > 0 && history[s - 1].kind !== 'end') s--;
  const ai = history.slice(s, i).filter(e => e.usage);
  return ai.length ? `<div class="tally">${esc(tr('tok.debate', { usage: usageText(sumUsage(ai)) }))}</div>` : '';
}

// ---------- 결론 정리 ----------
// 마지막 토론의 결론 아래에 "정리" 카드. 정리하는 동안은 누가 쓰는지, 끝나면 파일 메시지(docCard)가 올라온다
let docWriter = {}, docAsked = {};
// lib/room.mjs docTarget과 같은 조건
function docTarget(history) {
  const i = history.findLastIndex(e => e.kind === 'end');
  if (i < 0 || !history[i].proposal || history.slice(i + 1).some(e => e.kind === 'user' || e.kind === 'doc')) return null;
  return history[i];
}
function docOffer({ state, history, running, pendingTask, cwd, noCwd }) {
  if (!docTarget(history)) return '';
  const ms = state.members;
  const t = running && state.task;
  if (t) {
    const w = ms.find(m => m.id === t.writer);
    return `<div class="doing">${av(t.writer, w?.label)}${esc(tr('room.writingDocBy', { name: w?.label ?? '' }))}</div>`;
  }
  const w = ms.find(m => m.id === docWriter[current]) ?? ms.find(m => m.id === state.proposal?.by) ?? ms[0];
  const busy = pendingTask || running || docAsked[current] === history.length;
  return `<div class="m"><div class="gut">${av(w.id, w.label)}</div><div class="body"><div class="head"><span class="name">${esc(w.label)}</span><span class="time">${esc(tr('room.docTag'))}</span></div>
    <div class="file">${cardIcon('file')}<div class="ah"><span class="fn">${esc(tr('room.docTitle'))}</span><span class="fp">${esc(noCwd ? tr('room.docNoCwd') : tr('room.docSaveTo', { path: cwd }))}</span></div><div class="ab">
    <div class="fa"><button type="button" class="btn sm" data-doc="go" ${busy ? 'disabled' : ''}>${pendingTask || docAsked[current] === history.length ? esc(tr('room.docRequested')) : esc(noCwd ? tr('room.docPickFolder') : tr('room.docGo'))}</button>
    <select class="btn ghost sm" data-doc="writer" title="${esc(tr('room.docWriterTitle'))}" ${busy ? 'disabled' : ''}>${ms.map(m => `<option value="${esc(m.id)}" ${m === w ? 'selected' : ''}>${esc(tr('room.docWriter', { name: m.label }))}</option>`).join('')}</select></div></div></div></div></div>`;
}
function docCard(e) {
  const n = e.todos?.length ?? 0;
  return `<div class="file">${cardIcon('file')}<div class="ah"><span class="fn">${esc(e.name)}</span><span class="fp" title="${esc(e.where)}">${esc(e.where)} · ${esc(tr('room.docBy', { name: e.label }))}${e.reviewer ? ` · ${esc(tr('room.docReviewedBy', { name: e.reviewer.label }))}` : ''}</span></div><div class="ab">`
    + (n ? `<div class="pv"><b>${esc(tr('room.todoCount', { n }))}</b><ul>${e.todos.slice(0, 5).map(t => `<li>${esc(t)}</li>`).join('')}</ul>${n > 5 ? esc(tr('common.andMore', { n: n - 5 })) : ''}</div>` : '')
    + `<div class="fa"><button type="button" class="btn sm" data-doc="work" data-ts="${e.ts}">${esc(tr('room.docWork'))}</button><button type="button" class="btn ghost sm" data-doc="open" data-ts="${e.ts}">${esc(tr('room.docOpen'))}</button></div></div></div>`;
}
async function askDoc(dest) {
  const n = lastView.history.length;
  docAsked[current] = n; applyView(lastView);
  const r = await post('summary', { writer: docWriter[current], dest });
  if (r.error) { delete docAsked[current]; applyView(lastView); $('#log').insertAdjacentHTML('beforeend', sys(r.error)); }
}
$('#log').addEventListener('change', e => { const s = e.target.closest('[data-doc="writer"]'); if (s) { docWriter[current] = s.value; applyView(lastView); } });
$('#log').addEventListener('click', async e => {
  const b = e.target.closest('button[data-doc]'); if (!b || b.disabled) return;
  const act = b.dataset.doc;
  if (act === 'go') { if (lastView.noCwd) openPicker(askDoc); else askDoc(); }
  else if (act === 'open') {
    const r = await (await api(`/api/rooms/${encodeURIComponent(current)}/doc?ts=${b.dataset.ts}`)).json();
    if (r.error) return $('#log').insertAdjacentHTML('beforeend', sys(r.error));
    $('#docName').textContent = r.name; $('#docPath').textContent = r.path; $('#docBody').innerHTML = md(r.text);
    $('#docDlg').showModal(); $('#docBody').scrollTop = 0;
  } else if (act === 'work') {
    b.disabled = true; b.textContent = tr('room.creatingRoom');
    const r = await post('work', { ts: Number(b.dataset.ts) });
    if (r.error) { b.disabled = false; b.textContent = tr('room.docWork'); return $('#log').insertAdjacentHTML('beforeend', sys(r.error)); }
    open(r.id);
  }
});
$('#docClose').onclick = () => $('#docDlg').close();
$('#docDlg').addEventListener('click', e => { if (e.target === $('#docDlg')) $('#docDlg').close(); });

let APP_VER = '';
function syncAppVersion(ver) {
  if (!ver || ver === APP_VER) return;
  APP_VER = ver;
  const b = $('#verBtn');
  b.textContent = `v${ver}`;
  b.hidden = false;
  let seen = '';
  try { seen = localStorage.getItem('dugout:seenVersion') || ''; } catch {}
  b.classList.toggle('new', !!seen && seen !== ver);
  if (!seen) { try { localStorage.setItem('dugout:seenVersion', ver); } catch {} }
}
// 버전마다 한 페이지. 처음에는 가장 새 버전을 보인다
let CL = null, clAt = 0;
function drawChangelog() {
  const { releases, cur } = CL, rel = releases[clAt], older = releases[clAt + 1], newer = releases[clAt - 1];
  const inline = t => esc(t).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const go = (r, word) => `<button type="button" class="btn ghost sm" ${r ? `data-clver="${esc(r.version)}"` : 'disabled'}>${esc(word)}</button>`;
  $('#changelogNav').hidden = false;
  $('#changelogNav').innerHTML = `${go(older, `‹ ${older ? `v${older.version}` : ''}`)}<select class="set-sel" id="clPick" aria-label="${esc(tr('app.changelog'))}">${releases.map((r, i) => `<option value="${i}" ${i === clAt ? 'selected' : ''}>v${esc(r.version)}</option>`).join('')}</select>${go(newer, `${newer ? `v${newer.version}` : ''} ›`)}`;
  const secs = rel.sections.map(s => `<div class="cl-sec">${s.title ? `<h4>${esc(s.title)}</h4>` : ''}<ul>${s.items.map(it => `<li>${inline(it)}</li>`).join('')}</ul></div>`).join('') || `<div class="text">${md(rel.body || '')}</div>`;
  $('#changelogBody').innerHTML = `<article class="cl-rel" data-ver="${esc(rel.version)}"><div class="cl-hd"><b>v${esc(rel.version)}</b>${rel.version === cur ? `<span class="cl-cur">${esc(tr('cl.current'))}</span>` : ''}${rel.date ? `<span class="cl-date">${esc(rel.date)}</span>` : ''}</div>${secs}</article>`;
  $('#changelogBody').scrollTop = 0;
}
async function openChangelog(next = false) { // next = 아직 받지 않은, 이 맥 저장소의 업데이트 노트
  const say = k => { $('#changelogBody').innerHTML = `<div class="cl-empty">${esc(tr(k))}</div>`; };
  $('#changelogNav').hidden = true; say('cl.loading'); $('#changelogDlg').showModal();
  try {
    const r = await (await api(`/api/changelog?lang=${encodeURIComponent(I18N.locale)}${next === true ? '&next=1' : ''}`)).json(), cur = next === true ? APP_VER : r.version || APP_VER;
    if (cur && next !== true) { try { localStorage.setItem('dugout:seenVersion', cur); } catch {} $('#verBtn').classList.remove('new'); }
    if (!r.releases?.length) return say('cl.empty');
    CL = { releases: r.releases, cur }; clAt = 0; drawChangelog();
  } catch { say('cl.error'); }
}
$('#changelogNav').addEventListener('click', e => { const v = e.target.closest('[data-clver]')?.dataset.clver; if (v) { clAt = CL.releases.findIndex(r => r.version === v); drawChangelog(); } });
$('#changelogNav').addEventListener('change', e => { clAt = Number(e.target.value); drawChangelog(); $('#clPick').focus(); });
$('#verBtn').onclick = () => openChangelog();
$('#changelogClose').onclick = () => $('#changelogDlg').close();
$('#changelogDlg').addEventListener('click', e => { if (e.target === $('#changelogDlg')) $('#changelogDlg').close(); });

const openPatch = new Set(); // 펼쳐 둔 '바뀐 내용 보기' (새 글이 와서 다시 그려도 그대로 펼친다)
for (const box of ['#log', '#agentBody', '#hqFeed']) $(box)?.addEventListener('toggle', e => { const k = e.target.dataset?.patch; if (k) openPatch[e.target.open ? 'add' : 'delete'](k); const s = e.target.dataset?.shut; if (s) openPatch[e.target.open ? 'delete' : 'add'](`!${s}`); }, true);
function askWhyHtml(x, key) {
  if (x?.whyKinds?.length) {
    const tags = `<div class="ask-tags">${x.whyKinds.map(k => `<span>${esc(tr(`ask.risk.${k}`))}</span>`).join('')}</div>`;
    const rk = `raw:${key}`;
    const raw = x.whyRaw ? `<details class="ask-raw" data-patch="${esc(rk)}"${openPatch.has(rk) ? ' open' : ''}><summary>${esc(tr('ask.whyRaw'))}</summary><p>${esc(x.whyRaw)}</p></details>` : '';
    return tags + raw;
  }
  return x?.why ? `<p class="why">${esc(x.why)}</p>` : '';
}
const patchHtml = p => `<pre>${p.split('\n').map(l => `<span class="${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}">${esc(l) || ' '}</span>`).join('')}</pre>`;
// 선택지로 물은 것 (Claude의 AskUserQuestion). 고르는 중에 다시 그려도 고른 것이 남게 따로 둔다: 물음 id → 질문마다 고른 번호들
const PICKS = {};
const picksOf = e => PICKS[e.ask] ??= e.qs.map(() => []);
const choiceHtml = (e, open, history) => {
  // 답한 뒤에는 물음과 고른 답 한 줄로 접는다. 펼치면 그때의 선택지가 모두 나온다
  if (!open) {
    const a = history.find(x => x.event === 'answer' && x.ask === e.ask)?.picks;
    return `<div class="ab">${e.qs.map((q, i) => {
      const k = `${e.ts}-q${i}`, said = a?.[i]?.[1] ?? '', on = o => said === o.t || (q.multi && `, ${said}, `.includes(`, ${o.t}, `));
      return `<details class="qq" data-patch="${k}"${openPatch.has(k) ? ' open' : ''}><summary><b>${esc(q.q)}</b>${said ? `<span>${esc(said)}</span>` : ''}</summary><ul>${q.opts.map(o => `<li${on(o) ? ' class="on"' : ''}><i aria-hidden="true">${on(o) ? '✓' : ''}</i><span><b>${esc(o.t)}</b>${o.d ? `<small>${esc(o.d)}</small>` : ''}</span></li>`).join('')}</ul></details>`;
    }).join('')}</div>`;
  }
  const p = picksOf(e);
  return `<div class="ah">${esc(e.text)}</div><div class="ab">${e.qs.map((q, i) => `<div class="qq" role="${q.multi ? 'group' : 'radiogroup'}" aria-label="${esc(q.q)}"><b>${esc(q.q)}</b>${q.multi ? `<small>${esc(tr('ask.multi'))}</small>` : ''}${q.opts.map((o, n) => `<button type="button" class="op" role="${q.multi ? 'checkbox' : 'radio'}" aria-checked="${p[i].includes(n)}" data-op="${i}.${n}"><i aria-hidden="true"></i><span><b>${esc(o.t)}</b>${o.d ? `<small>${esc(o.d)}</small>` : ''}</span></button>`).join('')}</div>`).join('')}
    ${e.qs.every(q => q.opts.length) ? `<div class="aa"><button type="button" class="btn" data-ask="${esc(e.ask)}" data-allow="1"${p.every(x => x.length) ? '' : ' disabled'}>${esc(tr('act.answer'))}</button></div>` : ''}<small class="oth">${esc(tr('ask.other'))}</small></div>`;
};
// 허락 요청에 어떻게 답했나. 끝난 상자를 색과 첫 줄로 보여 주고, 답을 알리는 줄은 따로 두지 않는다. 답하기 전에 끝난 것은 null (회색)
const askEnd = (e, history, i) => { while (++i < history.length && !(history[i].event === 'answer' && history[i].ask === e.ask)); const a = history[i]; return a ? { cls: a.allow ? ' yes' : ' no', html: `<b class="end">${esc(e.form === 'plan' ? a.text : tr(a.allow ? 'ask.allowed' : 'ask.denied'))}</b>` } : null; };
const planHtml = (e, open, end) => open ? `<div class="ah">${esc(e.text)}</div><div class="ab"><div class="text plan">${md(e.what)}</div><div class="aa"><button type="button" class="btn" data-ask="${esc(e.ask)}" data-allow="1">${esc(tr('act.planGo'))}</button><button type="button" class="btn ghost" data-ask="${esc(e.ask)}">${esc(tr('act.planNo'))}</button></div><small class="oth">${esc(tr('ask.planOther'))}</small></div>`
  : `<div class="ab"><details data-patch="${e.ts}"${openPatch.has(String(e.ts)) ? ' open' : ''}><summary>${end?.html ?? esc(e.tool)}</summary><div class="text plan">${md(e.what)}</div></details></div>`;
$('#log').addEventListener('click', e => {
  const b = e.target.closest('[data-op]'); if (!b || b.disabled) return;
  const box = b.closest('.att'), ev = lastView.history.find(x => x.event === 'ask' && x.ask === box.dataset.form), [i, n] = b.dataset.op.split('.').map(Number), p = picksOf(ev);
  p[i] = !ev.qs[i].multi ? [n] : p[i].includes(n) ? p[i].filter(x => x !== n) : [...p[i], n].sort((x, y) => x - y);
  for (const o of box.querySelectorAll(`[data-op^="${i}."]`)) o.setAttribute('aria-checked', p[i].includes(Number(o.dataset.op.split('.')[1])));
  box.querySelector('[data-ask]').disabled = !p.every(x => x.length);
});
$('#log').addEventListener('click', async e => {
  const b = e.target.closest('button[data-ask]'); if (!b || b.disabled) return;
  const ev = lastView.history.find(x => x.event === 'ask' && x.ask === b.dataset.ask), answers = ev?.form === 'choice' ? Object.fromEntries(ev.qs.map((q, i) => [q.q, picksOf(ev)[i].map(n => q.opts[n].t).join(', ')])) : undefined;
  const box = b.closest('.att'); box.querySelectorAll('button').forEach(x => { x.disabled = true; });
  const r = await post('answer', { ask: b.dataset.ask, allow: !!b.dataset.allow, answers }).catch(() => ({ error: tr('common.netError') }));
  if (!r.error) return;
  box.querySelectorAll('button').forEach(x => { x.disabled = false; });
  box.querySelector('.err')?.remove(); box.insertAdjacentHTML('beforeend', `<div class="err" role="alert">${esc(r.error)}</div>`);
});
// 대화를 압축한 자리: 가운데 한 줄. 앞뒤로 대화에 든 양을 적는다
const packHtml = e => sys([tr(e.auto ? 'chat.packAuto' : 'chat.packDone'), e.from && e.to ? `${tok(e.from)} → ${tok(e.to)}` : e.from ? tr('chat.packWas', { from: tok(e.from) }) : ''].filter(Boolean).join(' '), 'pack', e.idle ? tr('chat.packedIdle', { n: e.idle === true ? 54 : e.idle }) : '');
// → 덩어리의 html 목록 (patchParts). first번째 말부터 그린다. 그 앞에서 아직 기다리는 물음은 빼지 않는다
// 커밋·머지·푸시: 커밋이 줄기를 타고 올라가는 그림. 채워진 점 = 원격에 올라간 커밋, 빈 점 = 아직 이 컴퓨터에만 있는 커밋
//   git = { into, n, list: [[해시, 제목]], to, view, code, why, elsewhere, nested } (lib/engine.mjs, lib/push.mjs). 말은 기록에 적힌 것이 아니라 이 값으로 지금 언어로 짓는다. 이 값이 없는 옛 기록만 적힌 말을 보여 준다
const GIT_EV = new Set(['merge', 'merge-failed', 'pushing', 'pushed', 'push-failed']), PUSH_MAX = 11 * 60_000; // 푸시는 10분이면 멈춘다. 그 뒤에도 결과가 없으면 서버가 꺼졌던 것이라 올리는 중으로 보이지 않는다
const GIT_IC = { push: 'M12 19V5M6 11l6-6 6 6', merge: 'M7 19V5M17 19c0-5.5-10-4.5-10-10M4 8l3-3 3 3', stop: 'M12 19v-9M7.5 14l4.5-4.5 4.5 4.5M5 5h14' };
const gitText = t => esc(t).replace(/`([^`]+)`/g, '$1');
const gitTitle = t => t.replace(/^(?:[^\p{L}\p{N}\s]+\s*)?(?:feat|fix|docs?|style|refactor|test|build|chore|perf|ci|revert|design|hotfix|release)(?:\([^)]*\))?!?:\s*/iu, '') || t; // "🐛 Fix: "는 떼고 보여 준다. 전체는 줄에 올리면 나온다
const gitRow = ([h, t]) => `<li title="${esc(t)}"><span>${esc(gitTitle(t))}</span><code>${esc(h)}</code></li>`;
const gitFmt = (key, target, { n = 0, repo = '', mine = 0, prev = 0 } = {}) => {
  const base = target ? esc(tr(key, { into: '\0', to: '\0' })).replace('\0', `<span class="gt">${esc(target)}</span>`) : esc(tr(key));
  const split = mine > 0 && prev > 0 ? ` (${esc(tr('git.split', { mine, prev }))})` : '';
  const cnt = n > 0 ? `<span class="gm">· ${esc(n === 1 ? tr('git.count1') : tr('git.count', { n }))}${split}</span>` : '';
  return `${base}${cnt}${repo ? `<span class="gm">(${esc(repo)})</span>` : ''}`;
};
function gitLegacy(e) { // e.git 필드가 없던 옛 기록도 대상·상태·개수로 정리해 보여 준다
  const raw = String(e.text ?? '').replace(/`([^`]+)`/g, '$1').trim();
  if (e.event === 'merge') {
    const m = raw.match(/^(?:(?:.+?\/)?([^/\s]+)의\s+)?([^\s]+)\s+브랜치에\s+합쳤습니다(?:\s*\(커밋\s*(\d+)개\))?\.?$/);
    if (m) return gitFmt('git.merged', m[2], { n: Number(m[3] || 0), repo: m[1] || '' });
  }
  if (e.event === 'pushed') {
    const m = raw.match(/^([^\s]+)\s+브랜치를\s+푸시했습니다\.\s*커밋\s*(\d+)개가\s+올라갔습니다\.?$/);
    if (m) return gitFmt('git.pushed', m[1], { n: Number(m[2] || 0) });
    const m2 = raw.match(/^([^\s]+)\s+브랜치는\s+이미\s+모두\s+푸시되어\s+있습니다\.?$/);
    if (m2) return gitFmt('git.pushedNone', m2[1]);
  }
  return gitText(e.text);
}
const pushOver = (h, i) => h.slice(i + 1).some(e => e.event === 'pushed' || e.event === 'push-failed');
const pushLive = (h, i) => h[i]?.event === 'pushing' && !pushOver(h, i) && Date.now() - h[i].ts < PUSH_MAX;
function prevMerge(h, i) {
  let j = i - 1; while (j >= 0 && h[j]?.event === 'pushing') j--;
  return h[j]?.event === 'merge' && h[j].git && !h[j].git.elsewhere ? h[j].git : null;
}
function gitBox(e, { ic, cls, head, why = '', mine = 0, prev = 0 }) {
  const { list = [], n = 0, view } = e.git ?? {}, k = `g${e.ts}`;
  const headN = mine > 0 && prev > 0 ? Math.min(mine, 3, list.length) : Math.min(3, list.length);
  const rest = list.slice(headN), more = Math.max(0, n - list.length), hidden = Math.max(rest.length, n - headN);
  const moreLabel = mine > 0 && prev > 0 && mine <= 3 ? tr('git.morePrev', { n: prev }) : tr('git.more', { n: hidden });
  const tail = rest.length ? `<details data-patch="${k}"${openPatch.has(k) ? ' open' : ''}><summary><span class="g-more">${esc(moreLabel)}</span><span class="g-less">${esc(tr('git.less'))}</span></summary><ol>${rest.map(gitRow).join('')}</ol>${more > 0 ? `<div class="g-rest">${esc(tr('git.rest', { n: more }))}</div>` : ''}</details>` : '';
  return `<div class="gitg ${cls}"><div class="gn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${GIT_IC[ic]}"/></svg></div><div class="gh"><b>${head}</b>${/^https:\/\//.test(view ?? '') ? `<a href="${esc(view)}" target="_blank" rel="noopener noreferrer">${esc(tr('git.view', { to: e.git.to }))}</a>` : ''}</div>${why ? `<p>${why}</p>` : ''}${list.length ? `<i class="rail" aria-hidden="true"></i><div class="gl"><ol>${list.slice(0, headN).map(gitRow).join('')}</ol>${tail}</div>` : ''}</div>`;
}
function gitHtml(h, i) { // → 빈 글이면 결과가 바로 아래에 있다
  const e = h[i], g = e.git, to = g?.to ?? tr('git.remote');
  if (e.event === 'merge') {
    if (!g) return e.text.includes('`') ? gitBox(e, { ic: 'merge', cls: 'off', head: gitLegacy(e) }) : sys(e.text); // 합칠 것이 없었다는 말에는 브랜치 이름이 없다
    let j = i + 1; while (h[j]?.event === 'pushing' && pushOver(h, j)) j++;
    if (!g.nested && h[j]?.git?.n >= g.n && h[j].git.into === g.into && (h[j].event === 'pushed' || pushLive(h, j))) return ''; // 합치고 바로 올렸으면 올린 것 하나로 보여 준다
    return gitBox(e, { ic: 'merge', cls: 'off', head: gitFmt(g.elsewhere ? 'git.elsewhere' : 'git.merged', g.into, { n: g.elsewhere ? 0 : g.n }), why: g.nested ? esc(tr('git.nested', { dirs: g.nested.join(', ') })) : '' });
  }
  if (e.event === 'merge-failed' && h.slice(i + 1).find(x => x.event === 'merge')?.git?.elsewhere) return ''; // 다른 곳에서 합쳐서 더 할 일이 없다
  if (e.event === 'merge-failed') return gitBox(e, { ic: 'stop', cls: 'bad', head: g ? gitFmt('git.mergeFailed') : gitLegacy(e), why: g?.why ? gitText(g.why) : '' });
  const pm = g ? prevMerge(h, i) : null, split = pm && pm.into === g.into && pm.n > 0 && g.n > pm.n ? { mine: pm.n, prev: g.n - pm.n } : {};
  if (e.event === 'push-failed') return gitBox(e, { ic: 'stop', cls: 'bad', head: g ? gitFmt('git.failed', to, { n: g.list?.length || g.n || 0, ...split }) : gitLegacy(e), why: g?.code ? esc(tr(`push.${g.code}`, { into: g.into })) : g?.why ? esc(g.why) : '', ...split });
  if (e.event === 'pushing') return pushLive(h, i) ? gitBox(e, { ic: 'push', cls: 'off going', head: g ? gitFmt('git.pushing', to, { n: g.n || g.list?.length || 0, ...split }) : gitLegacy(e), ...split }) : pushOver(h, i) ? '' : sys(e.text);
  return gitBox(e, { ic: 'push', cls: Date.now() - e.ts < 4000 ? 'up' : '', head: !g ? gitLegacy(e) : g.n ? gitFmt('git.pushed', to, { n: g.n, ...split }) : gitFmt('git.pushedNone', to), ...split }); // 방금 올라간 것만 점이 차오른다
}

// 다른 채팅에 물은 것(펼쳐 보임)과 다른 채팅에 답한 것(한 줄로 접힘). 기록이 아니라 방의 asks.json에서 온다 (lib/ask.mjs)
//   펼친 것은 openPatch가 기억한다. 물은 것은 처음부터 펼쳐 두므로 접은 것을 같은 곳에 거꾸로 적는다
function askTalkHtml(a) {
  const k = `q${a.id}`, shut = `!${k}`, on = a.out ? !openPatch.has(shut) : openPatch.has(k), who = `${a.peer.label ?? ''}${a.peer.label ? `(${a.peer.title})` : a.peer.title}`;
  const row = (m, ts, body) => `<div class="qa">${av(m.cli, m.label, 'sm')}<div><div class="qn">${esc(m.label ?? '')}<time>${esc(hm(ts))}</time></div><div class="text">${body}</div></div></div>`;
  const end = a.state === 'wait' ? `<div class="qw"><i class="spin" aria-hidden="true"></i><span>${esc(tr('ask.waiting', { ai: a.peer.label ?? a.peer.title }))}</span><button type="button" class="btn ghost sm" data-askx="${esc(a.id)}">${esc(tr('common.cancel'))}</button></div>`
    : a.state === 'cancel' ? `<div class="qw">${esc(tr('ask.cancelled'))}</div>` : a.state === 'fail' ? `<div class="qw bad">${esc(tr('ask.failed', { msg: a.error }))}</div>` : row(a.out ? a.peer : a.me, a.doneAt, md(a.answer));
  return `<details class="qtalk${a.out ? '' : ' in'}" data-${a.out ? 'shut' : 'patch'}="${k}"${on ? ' open' : ''} data-said-ask="${esc(a.id)}"><summary>${a.out ? '' : av(a.peer.cli, a.peer.label, 'sm')}<span>${esc(tr(a.out ? 'ask.out' : 'ask.in', { who }))}</span></summary>${row(a.out ? a.me : a.peer, a.at, md(a.text))}${end}</details>`;
}
function renderRoom(view, first = 0) {
  const { state, history } = view, talks = (view.asks ?? []).filter(a => !first || a.at >= (history[first]?.ts ?? 0)).sort((a, b) => a.at - b.at), woke = new Set((view.asks ?? []).map(a => a.wake).filter(Boolean)); // woke = 답이 왔다고 AI를 깨운 말. 물은 상자에 답이 있어 다시 보이지 않는다
  const group = state.mode === 'group', callable = group ? [...state.members, ...history.filter(e => e.kind === 'ai')] : [], calls = h => group ? markCalls(h, callable) : h;
  $('#log').classList.toggle('dm', !view.kind);
  const html = [], boxed = new Set(), asks = []; // boxed = 상자로 그린 허락 요청, asks = 답을 기다리는 허락 요청. 진행 상황보다 아래(맨 끝)에 둔다
  const askAt = mergeAskAt(view), doneAsk = mergeDoneMap(history);
  // 같은 ask ID가 이전 기록에도 남아 있을 수 있어(옛 agy JSON-RPC 순번 등), 현재 대기 중인 ID마다 가장 마지막 1건만 열린 카드로 표시한다
  const openAskIdx = new Map();
  if (state.asking?.length) {
    const liveIds = new Set(state.asking.map(a => a.id));
    for (let j = history.length - 1; j >= 0; j--) {
      const h = history[j];
      if (h.event === 'ask' && liveIds.has(h.ask) && !openAskIdx.has(h.ask)) openAskIdx.set(h.ask, j);
    }
  }
  for (let i = 0; i < history.length; i++) {
    const e = history[i], prev = i > first ? history[i - 1] : undefined;
    if (i < first && !(e.event === 'ask' && openAskIdx.get(e.ask) === i)) continue;
    if (i >= first) while (talks.length && talks[0].at < e.ts) html.push(askTalkHtml(talks.shift()));
    if (i < first) { /* 날짜는 보이는 말에만 */ } else if (!i && e.event === 'cleared') { /* 비운 자리는 안 보인다 */ } else if (!prev || !sameDay(prev.ts, e.ts)) html.push(`<div class="day"><span>${dayLabel(e.ts)}</span></div>`);
    if (e.kind === 'user' && woke.has(e.text.split('\n')[0])) continue;
    const cont = continues(prev, e) && !e.took; // 걸린 시간은 이름 줄에 보인다
    if (e.kind === 'user' && state.coach && /^\[(?:lycao|duggle)\]/.test(e.text)) html.push(coachNote(e));
    else if (e.kind === 'user') {
      html.push(msg({ id:'me', label:tr('common.user'), ts:e.ts, html:calls(md(e.text)), cont, me:true }));
    } else if (e.kind === 'ai') {
      const member = state.members.find(m => m.id === e.id);
      html.push(msg({ id:e.id, label:state.coach ? tr('coach.title') : e.label, coach:!!state.coach, role:e.role, model:e.usage?.model ? modelText(joinModel(e.usage.model, e.usage.effort)) : member?.model && modelText(member.model), ts:e.ts, took:e.took, before:stepsFold(e), html:calls(bodyHtml(e.text, e.proposal, { id: current, map: e.vis ?? {}, loose: !isFar(current) })), vote:e.vote, cont, title:e.took == null && !e.usage ? '' : `${tr('room.turnTitle', { turn: e.turn })}${e.usage ? ` · ${usageText(e.usage)}` : ''}` }));
      if (i === askAt) html.push(mergeAsk(e, view));
      else if (doneAsk.has(i)) html.push(mergeAskDone(e, doneAsk.get(i), view));
    } else if (e.kind === 'chair') {
      // 의장: 경고는 눈에 띄게, 지목·계속은 작은 한 줄로
      html.push(`<div class="chairln ${e.warn ? 'warn' : ''}" title="${esc(e.took ? tookText(e.took) : '')}${e.usage ? ` · ${esc(usageText(e.usage))}` : ''}"><b>${esc(tr('common.chair'))}</b> ${esc(e.text)}</div>`);
    } else if (e.kind === 'doc') {
      html.push(msg({ id:e.id, label:e.label, model:e.usage?.model, ts:e.ts, html:docCard(e), cont:false, title: e.usage ? usageText(e.usage) : '' }));
    } else if (e.kind === 'end' && e.proposal) {
      const ok = e.status === 'consensus';
      html.push(`${sys(e.text, 'end')}<div class="att ${ok ? 'ok' : 'open'}">${cardIcon(ok ? 'check' : 'warn')}<div class="ah">${ok ? (e.proposal.name === '의장 결론' ? esc(tr('room.chairConclusion')) : esc(tr('room.conclusion', { name: propName(e.proposal.name) }))) : esc(tr('room.noConsensus', { name: propName(e.proposal.name) }))}</div>
        <div class="ab"><div class="text">${md(e.proposal.text)}</div>${e.tally ? `<div class="tally">${esc(e.tally)}</div>` : ''}${debateUsage(history, i)}</div></div>`);
    } else if (e.event === 'pick') {
      const [head, ...rest] = e.text.split('\n');
      html.push(`<div class="att pick">${cardIcon('file')}<div class="ah">${esc(head)}</div><div class="ab">${rest.length ? `<pre class="pickf">${esc(rest.join('\n'))}</pre>` : ''}${e.patch ? `<details data-patch="${e.ts}"${openPatch.has(String(e.ts)) ? ' open' : ''}><summary>${esc(tr('room.viewDiff'))}</summary>${patchHtml(e.patch)}</details>` : ''}${e.files.length ? `<div class="tally">${esc(tr('room.takeHint'))}</div>` : ''}</div></div>`);
    } else if (e.event === 'ask') {
      // AI가 도구를 써도 되는지 묻는다. 기다리는 동안만 버튼이 있다
      const open = openAskIdx.get(e.ask) === i, end = open || e.form === 'choice' ? null : askEnd(e, history, i); if (end) boxed.add(e.ask);
      const aic = end ? (end.cls === ' yes' ? 'check' : 'x') : e.form === 'plan' ? 'plan' : e.form === 'choice' ? 'ask' : 'shield';
      if (e.form) { (open ? asks : html).push(`<div class="att ask form${open ? ' open' : end?.cls ?? ''}" data-form="${esc(e.ask)}">${cardIcon(aic)}${e.form === 'plan' ? planHtml(e, open, end) : choiceHtml(e, open, history)}</div>`); continue; }
      const cmd = !open && e.what ? `<code class="ask-cmd" title="${esc(e.what)}">${esc(e.what.replace(/\s+/g, ' ').trim())}</code>` : '';
      const ab = open
        ? `<div class="ab">${askWhyHtml(e, e.ask)}${e.note ? `<p class="why">${esc(tr('ask.note', { text: e.note }))}</p>` : ''}${e.what ? `<pre>${esc(e.what)}</pre>` : ''}${e.patch ? `<div class="pt">${patchHtml(e.patch)}</div>` : ''}<div class="aa"><button type="button" class="btn" data-ask="${esc(e.ask)}" data-allow="1">${esc(tr('act.allow'))}</button><button type="button" class="btn ghost" data-ask="${esc(e.ask)}">${esc(tr('act.deny'))}</button></div></div>`
        : (e.note || e.patch ? `<div class="ab">${e.note ? `<p class="why">${esc(tr('ask.note', { text: e.note }))}</p>` : ''}${e.patch ? `<details data-patch="${e.ts}"${openPatch.has(String(e.ts)) ? ' open' : ''}><summary>${esc(tr('room.viewDiff'))}</summary>${patchHtml(e.patch)}</details>` : ''}</div>` : '');
      (open ? asks : html).push(`<div class="att ask${open ? ' open' : end?.cls ?? ''}">${cardIcon(aic)}<div class="ah">${end?.html ?? ''}<span class="ask-tool">${esc(open ? e.text : e.tool)}</span>${cmd}</div>${ab}</div>`);
    } else if (e.event === 'answer' && (e.picks || boxed.has(e.ask))) { // 답은 물은 상자에 있다. 상자가 앞쪽에 접혀 안 보이면 줄로 적는다
    } else if (e.event === 'changes') { // Discord에서 부르는 알림. 웹에서는 답이 온 것으로 안다
    } else if (e.event === 'did') { // 일하는 중에 새 말을 읽기 전까지 한 일과 말
      html.push(msg({ id:e.id, label:state.coach ? tr('coach.title') : e.label, coach:!!state.coach, ts:e.ts, before:stepsFold(e), cont }));
    } else if (e.event === 'pass') { // 이어서 넘긴 것은 마지막 것이 한 줄로 그린다
      if (history[i + 1]?.event === 'pass') continue; let j = i; while (history[j - 1]?.event === 'pass') j--; html.push(passHtml(history.slice(j, i + 1)));
    } else if (e.event === 'compacted') {
      html.push(packHtml(e));
    } else if (e.event === 'cleared') {
      if (i) html.push(clearedHtml(e, PAST.has(current))); // 맨 앞이면 다 비운 것이라 새 채팅처럼 아무것도 안 보인다. 앞이 남은 것은 0.7까지의 기록이다
    } else if (e.event === 'checked' && e.talk) { // 시킨 커밋·머지가 됐는지 lycao가 확인한 것 (lib/commit-ask.mjs). 누르면 그 채팅이 열린다
      html.push(gitBox(e, { ic: 'merge', cls: e.ok ? 'off' : 'off wait', head: `<button type="button" class="tlk chk${e.ok ? '' : ' no'}" data-talk="${esc(e.talk)}">${esc(e.text)}</button>` }));
    } else if (GIT_EV.has(e.event)) {
      html.push(gitHtml(history, i));
    } else if (e.event === 'gave' && e.talk) { // 클라우드에 맡긴 일. 누르면 그 채팅이 열린다
      html.push(gitBox(e, { ic: 'merge', cls: 'off', head: `<button type="button" class="tlk chk" data-talk="${esc(e.talk)}">${esc(e.text)}</button>` }));
    } else if (e.event === 'branched') { // 분기한 그룹 채팅의 첫 줄
      const of = state.split?.room; html.push(sys(e.text)); if (of) html.push(`<div class="forked"><button type="button" class="btn ghost sm" data-chatgo="${esc(of)}">${esc(tr('grp.openChat'))}</button></div>`);
    } else if (e.event === 'hook') {
      html.push(hookHtml(e.why, `h${e.ts}`, openPatch.has(`h${e.ts}`)));
    } else {
      // 중단하거나 실패하기 전까지 한 일. 1:1은 누가 했는지 알 수 있으니 답과 똑같이 얼굴과 이름을 붙인다
      const me = e.steps && state.mode === 'solo' ? state.members[0] : null;
      if (me) html.push(msg({ id:me.id, label:state.coach ? tr('coach.title') : me.label, coach:!!state.coach, ts:e.ts, before:stepsFold(e), cont:speakerOf(prev) === me.id }));
      else if (e.steps) html.push(`<div class="left">${stepsFold(e)}</div>`);
      if (e.event === 'defied') html.push(gitBox(e, { ic: 'stop', cls: 'bad', head: esc(e.text), why: e.cmds.map(c => `<code>${esc(c)}</code>`).join('<br>') })); // 말을 안 들어 lycao가 끝냈다 (lib/own-git.mjs)
      else html.push(sys(e.text, e.event === 'reset' ? 'reset' : e.event === 'tidied' ? 'lines' : e.kind === 'end' ? 'end' : ''));
    }
  }
  html.push(...talks.map(askTalkHtml));
  if (html.length && state.mode !== 'solo' && !view.mid) html.push(docOffer(view));
  return html.length ? [...html, '<div id="liveSlot" hidden></div>', ...asks] : state.coach ? [coachEmpty(state.coach)] : [`<div class="placeholder">${esc(group ? tr('grp.start') : state.mode === 'solo' ? tr('room.startSolo', { name: state.members[0]?.label ?? '' }) : tr('room.startDebate'))}</div>`];
}

// ---------- 대화상대 패널 ----------
function renderPeople(state) {
  const members = state?.members ?? [];
  const solo = state.mode === 'solo', group = state.mode === 'group';
  $('#inRoom').innerHTML = members.map(m => `<div class="person">${av(m.id, m.label)}<div class="name" data-who="${esc(m.id)}">${esc(m.label)}${roleWord(m.id) ? `<small title="${esc(roleWord(m.id))}">${esc(roleWord(m.id))}</small>` : ''}${m.model ? `<small>${esc(modelText(m.model))}</small>` : ''}</div>
    ${!solo && members.length > 2 ? `<button class="btn ghost sm" data-leave="${m.id}">${esc(tr('act.kick'))}</button>` : ''}</div>`).join('') || '<div class="person" style="color:var(--muted)">—</div>';
  // 1:1에서 초대하면 그 대화를 분기해 그룹 채팅을 연다. 코치와 다른 기기의 채팅에서는 초대하지 않는다
  const can = !solo || !state.coach && !isFar(current);
  $('#inviteBtn').hidden = !can;
  $('#inviteNote').hidden = !(solo && can);
  if (solo && can) $('#inviteNote').textContent = tr('grp.inviteNote');
  $('#roomInfo').innerHTML = `${esc(tr('cwd.title'))}<br>${state.workspace && !state.workspace.done ? `${esc(state.workspace.src)}<br>${esc(tr('room.copiedFiles', { n: state.workspace.files.length }))}` : esc(state.cwd)}<br><br>${esc(group ? tr('grp.info') : solo ? tr('room.soloInfo') : `${tr('room.maxRounds', { n: state.maxRounds ?? 6 })}${state.lang === 'en' ? tr('room.langEn') : state.lang === 'compact' ? tr('room.langCompact') : ''}`)}`;
  $('#peopleBtn').hidden = false; drawSubUse();
  $('#peopleBtn > .faces').innerHTML = members.slice(0, 3).map(m => av(m.id, m.label, 'sm')).join('');
  $('#peopleBtn .cnt').textContent = group ? tr('grp.count', { n: members.length + 1 }) : members.length; // 그룹 채팅은 나까지 센다
  drawWatchers(lastView?.watchers);
}

// 대화상대 칸의 토큰. 1:1은 위쪽과 같이 현재와 누적을 나누고, 누적을 끄면 여기서도 숨긴다. 토론은 참가자마다 쓴 양
const usageRow = (name, note, ...n) => `<tr><td>${esc(name)}${note ? `<small>${esc(note)}</small>` : ''}</td>${n.map(x => `<td${n.length < 2 ? ' colspan="2"' : ''}>${esc(x)}</td>`).join('')}</tr>`;
function drawUsage(view) {
  if (!view) return;
  const { state, history } = view, used = history.filter(e => e.usage), sum = sumUsage(history), now = nowUsage(history), solo = state.mode === 'solo';
  $('#usage').innerHTML = !used.length && !sum.input ? `<div class="info" style="margin:4px 16px">${esc(tr('room.noHistory'))}</div>` : `<table>${solo
    ? usageRow(tr('tok.now', { n: '' }).trim(), tr('tok.nowTitle'), tok(now.input), tok(now.output)) + (tokSumOn() ? usageRow(tr('tok.sum', { n: '' }).trim(), tr('tok.sumTitle'), tok(sum.input), tok(sum.output)) : '')
    : Object.values(Object.groupBy(used, e => e.id)).map(es => { const u = sumUsage(es); return usageRow(es[0].label, [...new Set(es.map(e => e.usage.model).filter(Boolean))].join(', '), tok(u.input), tok(u.output)); }).join('')
      + `<tr class="sum"><td>${esc(tr('common.total'))}</td><td>${tok(sum.input)}</td><td>${tok(sum.output)}</td></tr>`}</table>`;
}

let curState = null, lastView = null;
function applyTitle({ state, history, kind, named }) {
  if (state.coach) { drawHead('title', { id: current, title: tr('coach.title'), fixed: true, note: tr('coach.only', { project: state.coach }) }); document.title = `${tr('coach.roomTitle', { project: state.coach })} · lycao`; return hint(input, tr('coach.input')); }
  const own = state.title || history.find(e => e.kind === 'user')?.text.slice(0, 30) || tr('new.title'), title = named ?? own;
  const row = DASHDATA && rooms(DASHDATA).find(r => r.id === current);
  drawHead('title', { id: current, room: true, project: row?.projectName, place: row && placeOf(row), kind: state.mode === 'group' ? 'group' : kind, title, own: named ? own : null });
  noteTab(current, title, state.members.map(m => cliOf(m.id)));
  document.title = `${title} · lycao`; hint(input, state.mode === 'group' ? tr('grp.input') : tr('chat.inputTo', { title }));
}
const drawRoomQueue = v => drawQueue($('#roomQ'), v.running || v.held ? v.queue : [], [], v.when, v.running ? (v.state.sent ?? []).map(x => x.text) : [], v.push, v.held);
// Claude·Codex는 대화 기록에서 읽은 값만 쓴다. 답에 붙은 usage는 그 차례에 부른 것을 다 더한 값이라 훨씬 크다
function roomRing({ state, history, ring }) {
  const m = state.mode === 'solo' ? state.members[0] : null, cli = m && cliOf(m.id), agy = cli === 'agy', last = ring && !agy || ['claude', 'codex'].includes(cli) ? null : history.slice(cutOf(history) + 1).findLast(e => e.kind === 'ai' && e.usage?.input)?.usage;
  const pk = m && !ring && !last && history.slice(cutOf(history) + 1).findLast(e => e.event === 'compacted'), u = (agy ? last : null) ?? ring ?? last ?? (pk?.to ? { input: pk.to, model: history.findLast(e => e.usage?.model)?.usage.model } : null); // 압축한 뒤 아직 답이 없으면 기록 파일로는 모른다
  const c = agy ? ring : u; // Antigravity는 기록을 못 찾으면 비워 둔다. 답에 붙은 usage로 채우면 늘 꽉 찬다
  renderCtxRing($('#roomCtx'), state.mode === 'group' ? 0 : c?.input || 0, c?.model, c?.window, c?.cap, cli);
}
// 위쪽의 토큰은 쓴 양이다: 현재 = 이번 대화에 쓴 것(/clear를 하면 0부터), 누적 = 이 채팅에서 쓴 것 모두(/clear해도 그대로, 설정에서 켠다). 대화가 찬 정도는 아래 동그라미(roomRing)에만 나온다
const tokSumOn = () => { try { return localStorage.getItem('dugout:toksum') === '1'; } catch { return false; } };
const nowUsage = history => sumUsage(history.slice(cutOf(history) + 1)); // 비운 자리(cleared)에는 앞 대화가 쓴 양(used)이 적혀 있어서 그것까지 뺀다
function drawTok(view) {
  if (!view) return;
  const all = sumUsage(view.history), now = nowUsage(view.history), on = tokSumOn(), say = (el, key, u) => { el.textContent = tr(`tok.${key}`, { n: tok(u.input + u.output) }); el.title = `${tr(`tok.${key}Title`)} · ${usageText(u)}`; };
  $('#roomTok').hidden = !(all.input || all.output);
  say($('#tokNow'), 'now', now); say($('#tokSum'), 'sum', all); $('#tokSum').hidden = !on;
}
const drawRotSeg = () => { for (const b of document.querySelectorAll('#rotSeg [data-rotlight]')) b.setAttribute('aria-pressed', String((b.dataset.rotlight === '1') === rotOn())); };
$('#rotSeg').onclick = e => { const b = e.target.closest('[data-rotlight]'); if (!b) return; try { localStorage.setItem('dugout:rotlight', b.dataset.rotlight); } catch {} drawRotSeg(); for (const el of [...RING.keys()]) drawRing(el); };
const drawTokSum = () => { for (const b of document.querySelectorAll('#sumSeg [data-toksum]')) b.setAttribute('aria-pressed', String((b.dataset.toksum === '1') === tokSumOn())); };
$('#sumSeg').onclick = e => { const b = e.target.closest('[data-toksum]'); if (!b) return; try { localStorage.setItem('dugout:toksum', b.dataset.toksum); } catch {} drawTokSum(); drawTok(lastView); drawUsage(lastView); };
drawTokSum();
// /clear로 비운 자리 (기록의 cleared). 화면은 그 뒤만 보여 주고, 앞 대화는 단추를 눌러 펼친다
const cutOf = h => h.findLastIndex(e => e.event === 'cleared'), PAST = new Set(); // PAST = 앞 대화를 펼친 채널
const isCut = v => { const c = cutOf(v.history); return !c || c > 0 && !PAST.has(current); };
const clearedHtml = (e, open) => `<div class="cleared"><b>${esc(e.text)}</b><span>${esc(tr('room.clearedNote'))}</span><button type="button" class="btn ghost sm" data-past aria-expanded="${open}">${esc(tr(open ? 'room.pastHide' : 'room.pastShow'))}</button></div>`;
$('#log').addEventListener('click', e => {
  const go = e.target.closest('[data-chatgo]'); if (go) return open(go.dataset.chatgo);
  if (!e.target.closest('[data-past]')) return;
  const log = $('#log'), show = !PAST.has(current); PAST[show ? 'add' : 'delete'](current); if (show) { const h = withEarly(lastView).history; showFrom(h, cutOf(h) - LOGN); } drawLog(lastView);
  if (show) { autoscroll = false; const c = [...log.querySelectorAll('.cleared')].at(-1); log.scrollTop += c.getBoundingClientRect().top - log.getBoundingClientRect().top - log.clientHeight / 2; logTop = log.scrollTop; loadEarly(); } // 앞 대화의 끝과 새 대화의 시작이 함께 보이게
  log.querySelector('[data-past]')?.focus({ preventScroll: true });
});
// 다른 곳에서 옮겨 온 채널의 앞 대화: 맨 위로 올리면 원래 기록에서 이어 읽는다 (lib/adopt.mjs earlier). 채널 id → { items, start(0이면 끝), busy, err }
const EARLY = {};
const withEarly = v => { const e = v.state?.from && EARLY[current]; return e?.items.length ? { ...v, history: [...e.items, ...v.history] } : v; };
const olderHtml = err => `<div class="tnote early">${err ? `<button type="button" class="btn ghost sm" data-early>${esc(tr('agent.loadFailed'))}</button>` : esc(tr('agent.loadingOlder'))}</div>`, partHtml = l => l.some(e => e.lite) ? olderHtml(PART.err === current) : '';
const earlyHtml = v => { const e = EARLY[current]; return !v.state?.from || isCut(v) || e?.start === 0 ? '' : olderHtml(e?.err); };
async function loadEarly(force) {
  if (force) PART.err = null;
  if (lastView && $('#log').scrollTop <= 600 && moreLog()) return;
  const id = current, log = $('#log'), e = EARLY[id] ??= { items: [], start: null }; if (!lastView?.state?.from || isCut(lastView) || e.start === 0 || e.busy || (e.err && !force) || (log.scrollTop > 600 && !force)) return;
  e.busy = true; const r = await api(`/api/rooms/${encodeURIComponent(id)}/before${e.start == null ? '' : `?at=${e.start}`}`).then(x => x.json()).catch(() => null);
  e.busy = false; e.err = !r?.items; if (r?.items) { e.items = [...r.items, ...e.items]; e.start = r.start; }
  if (current !== id || !lastView || (!e.err && moreLog())) return;
  const gap = log.scrollHeight - log.scrollTop; drawLog(lastView); log.scrollTop = log.scrollHeight - gap; // 보던 줄은 그대로 있는다
  if (!e.err && log.scrollTop < 200) loadEarly();
}
$('#log').addEventListener('scroll', () => loadEarly(), { passive: true });
$('#log').addEventListener('click', e => { if (e.target.closest('[data-early]')) loadEarly(true); });
$('#log').addEventListener('click', async e => { const b = e.target.closest('[data-askx]'); if (!b) return; b.disabled = true; const r = await post('unask', { id: b.dataset.askx }); if (r?.error) { b.disabled = false; popup(r.error); } });
// 긴 채널을 처음부터 다 그리면 열 때와 창 크기를 바꿀 때 화면이 멈춘다. 마지막 LOGN개만 그리고, 위로 올리면 앞쪽을 이어 그린다
const LOGN = 60, LOGAT = {}, LOGEND = {}; // LOGAT = 채널 id → 그리기 시작한 말의 시각, LOGEND = 그리기를 멈춘 말의 시각(옛날 말을 찾아갔을 때만. 내리면 이어 그린다)
const backTo = (h, i) => { i = Math.max(0, i); while (i > 0 && h[i - 1].ts === h[i].ts) i--; return i; }, showFrom = (h, i) => { i = backTo(h, i); LOGAT[current] = h[i]?.ts; return i; };
const firstOf = h => { const i = LOGAT[current] == null ? -1 : h.findIndex(e => e.ts >= LOGAT[current]); return i < 0 ? showFrom(h, h.length - LOGN) : i; };
const endOf = h => { const i = LOGEND[current] == null ? -1 : h.findIndex(e => e.ts >= LOGEND[current]); if (i < 0) delete LOGEND[current]; return i < 0 ? h.length : i; };
const midOf = v => { const to = endOf(v.history), ts = v.history[to]?.ts; return ts == null ? v : { ...v, mid: true, running: true, history: v.history.slice(0, to), asks: v.asks?.filter(a => a.at < ts), state: { ...v.state, asking: [] } }; }; // 지금 하는 일과 물음은 맨 아래에서만 보인다
// 그 말의 앞뒤만 그린다. 아주 긴 채팅에서도 처음부터 끝까지 그리지 않는다 → 그 말이 있는지
async function showAround(ts, still = () => true) {
  const id = current; for (let i = 0; i < 1000 && lastView?.state?.from && !isCut(lastView) && ts < (partOf(lastView).history[0]?.ts ?? 0); i++) { // 옮겨 오기 전의 말
    const e = EARLY[id] ??= { items: [], start: null }; if (e.start === 0) break; if (e.busy) { await new Promise(r => setTimeout(r, 50)); continue; } e.busy = true; const r = await api(`/api/rooms/${encodeURIComponent(id)}/before${e.start == null ? '' : `?at=${e.start}`}`).then(x => x.json()).catch(() => null); e.busy = false; if (!r?.items) return false; e.items = [...r.items, ...e.items]; e.start = r.start; if (!still()) return false;
  }
  const h = partOf(lastView).history, at = h.findIndex(e => e.ts >= ts); if (at < 0) return false; autoscroll = false; const a = showFrom(h, at - LOGN / 3), b = h[at + LOGN / 2]; if (b && b.ts > ts) LOGEND[id] = b.ts; else delete LOGEND[id];
  for (let i = 0; i < 100 && PART.busy.has(id); i++) await new Promise(r => setTimeout(r, 50)); await loadPart(h.slice(a, endOf(h))); if (current !== id || !still()) return false;
  drawLog(lastView); return true;
}
function toNow() { if (LOGEND[current] == null) return; delete LOGEND[current]; delete LOGAT[current]; if (lastView) drawLog(lastView); } // 지금 대화로 돌아온다
function moreDown() {
  const log = $('#log'), id = current; if (!lastView || LOGEND[id] == null || PART.busy.has(id) || log.scrollHeight - log.scrollTop - log.clientHeight > 600) return;
  const h = partOf(lastView).history, i = endOf(h), b = h[i + LOGN]; if (b) LOGEND[id] = b.ts; else delete LOGEND[id]; if (b && endOf(h) <= i) delete LOGEND[id]; const top = log.scrollTop; drawLog(lastView); log.scrollTop = logTop = top;
}
$('#log').addEventListener('scroll', () => moreDown(), { passive: true });
const partOf = view => { const cut = isCut(view) ? cutOf(view.history) : -1; return cut < 0 ? withEarly(view) : { ...view, history: view.history.slice(cut) }; };
// 앞쪽 말은 긴 값이 빠진 채(lite) 온다. 그릴 말들의 전문을 받아 채운다 → 다 채웠나
const PART = { busy: new Set(), err: null }; // busy = 받는 중인 채널, err = 못 받은 채널
async function loadPart(list) {
  const id = current, all = lastView.history, l = list.filter(e => e.lite); if (!l.length) return true; if (PART.busy.has(id)) return false;
  const from = all.indexOf(l[0]), to = all.indexOf(l.at(-1)) + 1; PART.busy.add(id);
  const r = await api(`/api/rooms/${encodeURIComponent(id)}/part?from=${from}&to=${to}`).then(x => x.json()).catch(() => null);
  PART.busy.delete(id); r?.items?.forEach((x, i) => { const e = all[from + i]; if (e?.lite && e.ts === x.ts) { delete e.lite; Object.assign(e, x); } });
  const ok = !l.some(e => e.lite); if (ok) { if (PART.err === id) PART.err = null; } else PART.err = id; return ok;
}
// 앞쪽을 더 그렸으면(전문을 받는 중이어도) true. 보던 줄은 그대로 있는다
function moreLog() {
  const log = $('#log'), h = partOf(lastView).history, i = firstOf(h), id = current; if (!i) return false;
  const more = h.slice(backTo(h, i - LOGN), i); if (more.some(e => e.lite)) { if (!PART.busy.has(id) && PART.err !== id) loadPart(more).then(ok => { if (current !== id) return; if (ok) moreLog(); else drawLog(lastView); }); return true; }
  if (!logLow()) autoscroll = false; // 위로 올린 것이다. 앞쪽이 붙어 자리가 늘기 전에 적는다
  showFrom(h, i - LOGN); const gap = log.scrollHeight - log.scrollTop; drawLog(lastView); log.scrollTop = log.scrollHeight - gap; logTop = log.scrollTop;
  if (log.scrollTop < 200) loadEarly();
  return true;
}
function drawLog(view) {
  const log = $('#log'), v = midOf(partOf(view)), first = firstOf(v.history); log.classList.toggle('mid', !!v.mid);
  patchParts(log, [first ? partHtml(v.history.slice(Math.max(0, first - LOGN), first)) : earlyHtml(view), ...renderRoom(v, first)].filter(Boolean), liveEl);
  markLast(log); placeLive(); repaintChatFind();
  const id = current, left = v.history.slice(first); if (left.some(e => e.lite) && !PART.busy.has(id) && PART.err !== id) loadPart(left).then(() => { if (current !== id) return; const low = logLow(), gap = log.scrollHeight - log.scrollTop; drawLog(lastView); log.scrollTop = low ? log.scrollHeight : log.scrollHeight - gap; });
}
function applyView(view) {
  const { state, history, running } = view;
  curState = state; lastView = view; $('#chat').classList.toggle('coach', !!state.coach);
  applyTitle(view);
  $('#typing').textContent = !running ? ''
    : state.asking?.length ? tr(state.asking[0].kind ? 'room.waitingYou' : 'room.askingYou', { name: labelOf(state.asking[0].who) })
    : state.task && state.speaking ? tr('room.writingDocBy', { name: labelOf(state.speaking) })
    : state.compacting ? tr('room.compacting') : state.packing ? tr('room.packing') : state.mode === 'group' ? state.speaking ? tr('grp.reading', { name: labelOf(state.speaking) }) : '' : state.speaking ? state.members[0]?.cloud ? tr('cloud.working') : tr(state.mode === 'solo' ? 'room.workingByName' : 'room.typingByName', { name: labelOf(state.speaking) }) : state.mode === 'solo' ? tr('room.working') : tr('room.debating');
  $('#stop').hidden = !running;
  input.disabled = false;
  syncSend();
  drawRoomQueue(view); drawWatches($('#roomW'), view.watches);
  const log = $('#log'), low = logLow();
  if (PROG?.gone) PROG = null;
  if (low && $('#log').parts?.length > LOGN * 3) delete LOGAT[current]; // 켜 둔 채 길어지면 다시 마지막 것만 남긴다
  drawLog(view);
  if (low) { log.scrollTop = log.scrollHeight; logTop = log.scrollTop; }
  syncEnd(log, $('#logEnd')); loadEarly(); fileNews();
  drawTok(view); drawUsage(view);
  const lastE = history.findLast(e => e.event !== 'summary' && e.usage?.input), lastU = lastE?.usage;
  roomRing(view);
  syncRoomModel(state, lastU && { cli: lastE.cli ?? lastE.id, model: lastU.model });
  syncRoomPerm(state);
  renderRoomActs();
  renderPeople(state);
  syncRoomPull();
}
