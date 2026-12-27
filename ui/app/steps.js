// ---------- 진행 상황 (1:1 작업) ----------
// 답하는 동안: 서버가 보내는 progress(lib/steps.mjs)를 대화 맨 아래에 보여 준다. 0.2초마다 올 수 있어서 바뀐 줄만 고친다 (골라 둔 글자나 펼친 칸이 풀리지 않게)
// 답한 뒤: 기록의 steps를 답 위에 둔다
const STEP_WORD = ['run', 'read', 'search', 'edit', 'web', 'agent', 'plan', 'todo', 'ask'];
const stepWord = t => STEP_WORD.includes(t) ? tr(`step.${t}`) : t;
const stepLine = s => `<div class="st${s.failed ? ' bad' : ''}"><span class="k">${esc(stepWord(s.tool))}</span><code>${esc(s.what ?? '')}</code>${s.failed ? `<span class="x">${esc(tr('step.failed'))}</span>` : ''}</div>`;
// 단계들을 화면에 놓을 덩어리로: html 목록
//   key = 기록에 있는 것. 펼친 생각을 다시 그려도 펼쳐 둔다 (openPatch)
const thought = (text, k) => `<details class="tho"${k ? ` data-patch="${k}"${openPatch.has(k) ? ' open' : ''}` : ''}><summary><b>${esc(tr('agent.think'))}</b><span>${esc(lastLine(text))}</span></summary><p>${esc(text.trim())}</p></details>`;
const lastLine = t => t.trim().split('\n').findLast(l => l.trim()) ?? '';
const stepBlocks = (steps, key = '') => steps.map((s, i) => s.tool ? stepLine(s) : thought(s.think, key && `${key}-${i}`));
const runWord = (run, cut = 0) => { const n = run.filter(s => s.tool).length + cut, h = run.filter(s => s.think != null).length; return [n && tr('step.did', { n }), h && tr('agent.thinkCount', { n: h })].filter(Boolean).join(' · '); };
// AI가 답 끝에 적은 줄(lib/marks.mjs)은 답이 끝나면 떼어 낸다. 쓰는 동안에도 보이지 않게 한다
//   도중에 띄운 그림은 그 말의 vis에 있다. vis를 적기 전(0.1.1까지)의 답은 폴더에 남은 파일을 찾아 띄운다 (loose)
const stepText = s => md(s.text.replace(/(?:(?:^|\n)[ \t]*\[\[(?:merge|title|wait|tell|push|commit|look|keep|drop)(?::|\]\])[^\n]*\s*)+$/i, ''), { id: current, map: s.vis ?? {}, loose: !s.vis && !isFar(current) });
// 일하는 동안: 끝난 뒤와 같은 모양으로 보인다. 한 일은 처음부터 한 줄로 접고, 그 줄의 글자(몇 개째, 지금 하는 일)만 바뀐다
//   한 일을 한 줄씩 늘려 보이면 화면이 계속 밀려 올라가고, 접히거나 답이 끝날 때 도로 내려앉는다
function liveBlocks(steps) {
  const out = []; let run = [], at = 0;
  const flush = () => { if (!run.length) return; const l = run.at(-1); out.push([`r${at}`, `<details class="did"><summary>${esc(runWord(run))}<span>${esc(l.tool ? `${stepWord(l.tool)} ${l.what ?? ''}` : lastLine(l.think))}</span></summary><div class="steps">${stepBlocks(run).join('')}</div></details>`]); run = []; };
  steps.forEach((s, i) => { if (s.text == null) { if (!run.length) at = i; return run.push(s); } flush(); out.push([`t${i}`, `<div class="text">${stepText(s)}</div>`]); });
  flush();
  return out;
}
// 답 위의 작업 과정: 한 일과 생각은 접고, 사이에 한 말은 그대로 보인다 (펼친 것은 openPatch가 기억한다)
function stepsFold(e) {
  const out = []; let run = [], cut = e.stepsCut ?? 0;
  const flush = i => {
    if (!run.length && !cut) return;
    const k = `s${e.ts}${out.length ? `-${i}` : ''}`;
    out.push(`<details class="did" data-patch="${k}"${openPatch.has(k) ? ' open' : ''}><summary>${esc(runWord(run, cut))}</summary><div class="steps">${cut ? `<div class="st"><span class="k">${esc(tr('step.cut', { n: cut }))}</span></div>` : ''}${stepBlocks(run, k).join('')}</div></details>`);
    run = []; cut = 0;
  };
  (e.steps ?? []).forEach((s, i) => { if (s.text == null) return run.push(s); flush(i); out.push(`<div class="steps said"><div class="text">${stepText(s)}</div></div>`); });
  flush('end');
  return out.join('');
}

let PROG = null, liveEl = null, liveKey = '';
const clockText = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? tr('time.sec', { n: s }) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const liveOn = v => !!(PROG && v?.running && v.state.mode === 'solo' && !v.history.some(e => e.kind === 'ai' && e.turn === PROG.turn));
function drawLive() {
  if (!liveOn(lastView)) { liveEl?.remove(); liveEl = null; return null; }
  const key = `${current}/${PROG.at}`;
  if (!liveEl || liveKey !== key) {
    liveKey = key; liveEl?.remove();
    liveEl = document.createElement('div'); liveEl.className = 'm live';
    liveEl.innerHTML = `<div class="gut">${av(PROG.who, labelOf(PROG.who))}</div><div class="body"><div class="head"><span class="name">${esc(labelOf(PROG.who))}</span></div><div class="steps"></div><div class="now"><i></i><span></span></div></div>`;
  }
  const box = liveEl.querySelector('.steps'), blocks = liveBlocks(PROG.steps);
  blocks.forEach(([k, html], i) => {
    const old = box.children[i]; if (old?.dataset.k === k && old._html === html) return;
    const t = document.createElement('template'); t.innerHTML = html; const el = t.content.firstElementChild;
    el.dataset.k = k; el._html = html;
    if (old?.dataset.k === k) { syncKids(old, el); old._html = html; return; } // 펼쳐 둔 것과 누르는 중인 줄이 그대로 있게 속만 고친다
    old ? old.replaceWith(el) : box.append(el);
  });
  while (box.children.length > blocks.length) box.lastElementChild.remove();
  tickLive();
  return liveEl;
}
function tickLive() {
  drawBg(); replyWord();
  if (!liveEl) return;
  const wait = !!lastView?.state.asking?.length, packAt = lastView?.state.packing;
  liveEl.classList.toggle('wait', wait);
  liveEl.querySelector('.now span').textContent = `${wait ? tr(lastView.state.asking[0].kind ? 'step.waitingYou' : 'step.waiting') : tr(packAt ? 'room.packing' : 'room.working')} · ${clockText(Date.now() - (wait ? PROG.at : packAt || PROG.at))}`;
}
// 뒤에서 도는 명령과 서브에이전트. 1:1 채널과 열린 세션의 Claude만 안다
//   명령: 하나여도 알약으로 접어 두었다가 누르면 위로 펼친다. 무엇인지 모르면 펼칠 것이 없어 글자만 나온다
//   서브에이전트: 모델, 지금 하는 일, 시간, 토큰을 처음부터 펼쳐 보이고, 알약을 누르면 접는다
const bgOpen = new Set(), bgStop = new Set(); // 펼치거나 접은 것(대화 + 종류), 끄는 중인 것
let AGENTBG = []; // 열어 둔 세션에서 도는 것 (loadAgent가 채운다)
const bgRow = t => {
  const a = t.agent, doing = a && [a.model && modelName('claude', a.model), a.step && `${stepWord(a.step.tool)} ${a.step.what ?? ''}`.trim()].filter(Boolean).join(' · '), time = [t.at && clockText(Date.now() - t.at), a?.tokens && kTok(a.tokens)].filter(Boolean).join(' · ');
  return `<div class="bgt"><span class="spin" aria-hidden="true"></span><div class="bgw"><code title="${esc(t.what)}">${esc(t.what)}</code>${doing ? `<span title="${esc(doing)}">${esc(doing)}</span>` : ''}</div>${time ? `<small${a?.tokens ? ` title="${esc(tr('bg.tokens', { n: a.tokens.toLocaleString() }))}"` : ''}>${esc(time)}</small>` : ''}${t.id ? `<button type="button" data-bgstop="${esc(t.id)}" title="${esc(tr('bg.stop'))}" aria-label="${esc(tr('bg.stopAria', { what: t.what }))}" ${bgStop.has(t.id) ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>` : ''}</div>`;
};
const bgKey = kind => `${current ?? currentAgent}/${kind}`;
const bgHtml = l => {
  const lists = [], pills = [], list = x => lists.push(`<div class="bgl">${x.map(bgRow).join('')}</div>`), pill = (kind, icon, text, open) => pills.push(`<button type="button" class="bgp" data-bg="${kind}" aria-expanded="${open}">${icon}<span>${esc(text)}</span>${CHV}</button>`);
  const agents = l.filter(t => t.agent), cmds = l.filter(t => !t.agent), known = cmds.filter(t => t.what);
  if (known.length) { const open = bgOpen.has(bgKey('cmd')); if (open) list(known); pill('cmd', WH.term, tr('bg.count', { n: cmds.length }), open); }
  else if (cmds.length) pills.push(`<span class="bgp">${WH.term}<span>${esc(tr('bg.running'))}</span></span>`);
  if (agents.length) { const open = !bgOpen.has(bgKey('agent')); if (open) list(agents); pill('agent', WH.agent, tr('bg.agents', { n: agents.length }), open); }
  return lists.join('') + (pills.length ? `<div class="bgps">${pills.join('')}</div>` : '');
};
async function stopBg(id) {
  const sess = current ? null : currentAgent; bgStop.add(id); drawBg();
  const r = await api(`/api/${sess ? 'sessions' : 'rooms'}/${encodeURIComponent(sess ?? current)}/stop-task`, { json: { task: id } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  setTimeout(() => { bgStop.delete(id); drawBg(); }, r.error ? 0 : 5000); if (r.error) popup(r.error); if (sess) setTimeout(() => currentAgent === sess && loadAgent(sess, true), 1200); // 5초 안에 안 꺼지면 다시 누를 수 있다
}
$('#roomBg').onclick = $('#agentBg').onclick = e => { const b = e.target.closest('[data-bgstop]'); if (b) return stopBg(b.dataset.bgstop); const p = e.target.closest('[data-bg]'); if (!p) return; const k = bgKey(p.dataset.bg); bgOpen.has(k) ? bgOpen.delete(k) : bgOpen.add(k); drawBg(); };
function drawBg() {
  const s = lastView?.state, x = currentAgent && DASHDATA?.sessions?.find(x => x.id === currentAgent);
  for (const [box, l] of [[$('#roomBg'), current && s && lastView.alive !== false && Array.isArray(s.tasks) ? s.tasks : []], [$('#agentBg'), currentAgent && AGENTBG.length ? AGENTBG : x && x.status !== 'working' && (x.shell || x.state === 'shell') ? [{ what: '' }] : []]]) {
    const html = bgHtml(l); if (box.drawn === html) continue; box.drawn = html; syncHtml(box, html); box.hidden = !html;
  }
}
setInterval(tickLive, 1000);
// 대화를 다시 그리면(applyView) 떨어져 나가므로 제자리(#liveSlot 뒤, 허락 요청 앞)에 다시 놓는다
function placeLive() {
  const el = drawLive(), slot = $('#liveSlot');
  if (el && slot && el.previousElementSibling !== slot) slot.after(el);
  followLog();
  if (el && !lastView.state.asking?.length) $('#typing').textContent = '';
}
// null = 답이 끝났다. 답이 기록으로 올 때(applyView) 바꿔 끼운다. 사이에 빈 화면이 깜박이지 않게 바로 지우지 않는다
function onProgress(p) {
  if (p) { PROG = p; return placeLive(); }
  if (!PROG) return;
  PROG.gone = true; setTimeout(() => { if (PROG?.gone) { PROG = null; placeLive(); } }, 1500);
}
