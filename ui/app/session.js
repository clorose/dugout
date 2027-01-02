// ---------- 열린 세션: 대화 전체 + 답장 ----------
// 목록에는 첫 줄만 오고, 대화는 열 때 받는다
// 대화(열린 세션·채널)마다 쓰던 글. 다른 대화를 열면 그 대화의 것으로 바뀐다. 새로고침하거나 창을 닫아도 남게 이 기기의 브라우저에 적어 둔다
const DRAFTS = (() => {
  const KEY = 'dugout:drafts'; let o = {}; try { o = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => v).slice(-50)))); } catch {} return true; };
  return new Proxy(o, { set: (t, k, v) => { t[k] = v; return save(); }, deleteProperty: (t, k) => { delete t[k]; return save(); } });
})();
// 대기열에서 꺼내 고치는 말의 원래 번호와 자리 (서버의 lib/queue-order.mjs slotOf). 다시 보낼 때 같이 넘긴다. 다 지우면 잊는다
const slotKey = id => `slot:${id}`;
// 말을 보낸 뒤 { id, down: 맨 아래를 따라간다 | 보던 곳에 있는다 } (설정 → 화면). 직접 스크롤하면 풀린다
//   보낸 직후에는 입력칸 위에 '보냄' 줄이 생겨 대화 칸이 줄어든다. 위치만 재면 맨 아래에 있던 것을 놓친다
let agentPin = null;
let agentLoad = 0, agentAt = null, agentSubBase = '';
// 제목 밑의 상태. 열어 둔 채로 일이 끝나거나 압축을 시작하면 함께 바뀐다 (목록의 stateOf와 같은 말을 쓴다)
const agentNow = (working, packing, since) => working ? tr(packing ? 'status.packing' : 'status.working') : since ? ago(since) : null;
const agentHead = (x, id) => drawHead('agentTitle', { id, project: x?.projectName, place: x && placeOf(x), title: x?.title ?? tr('common.untitled'), own: x?.ownTitle ?? null, fixed: !x });
// 채널로 이전한 대화: 어디로 갔는지 답장 칸 위에 알린다. 여기에 답하면 옛 대화에 들어간다
function drawMoved(x) {
  const to = x?.archived === 'moved' ? x.movedTo : null, el = $('#agentMoved'), no = to && noOf(to), can = x?.canReply !== false; el.hidden = !to; el.dataset.to = to ?? '';
  const name = to && tr(no ? 'moved.named' : 'moved.nameOnly', { n: no, title: itemOf(to)?.title ?? x.title ?? tr('common.untitled') });
  const html = to ? `<span><b>${esc(tr('moved.note'))}</b>${esc([tr('moved.when', { date: new Date(x.movedAt).toLocaleDateString(I18N.locale || 'ko-KR', { month: 'long', day: 'numeric' }), chat: name }), can && tr('moved.apart')].filter(Boolean).join(' '))}</span><button type="button" class="btn" data-to-room>${esc(tr('moved.open', { chat: movedChat(x) }))}</button>` : '';
  if (el.drawn !== html) el.innerHTML = el.drawn = html; // 5초마다 불러도 누르는 중인 버튼이 바뀌지 않게
  if (x) hint($('#agentIn'), !can ? tr('agent.readOnlyHint') : to ? tr('moved.reply', { app: x.source === 'orca' ? 'Orca' : tr('src.terminal') }) : tr('common.replyPlaceholder'));
}
$('#agentMoved').onclick = e => { if (e.target.closest('[data-to-room]')) open($('#agentMoved').dataset.to); };
async function openAgent(id) {
  addTab(id, true);
  if (es) { es.close(); es = null; }
  if (currentAgent !== id) { agentCur = null; drawPickBtn($('#agentModel'), null); } // 앞 대화의 모델 버튼을 누르지 못하게 새로 읽을 때까지 숨긴다
  current = null; currentSrv = null; currentArch = null; currentAgent = id; markSel(); $('#agentView > footer').hidden = false; $('#agentBody').classList.remove('arch');
  showPane('agentView'); screen('detail');
  const x = DASHDATA?.sessions?.find(s => s.id === id);
  agentHead(x, id);
  agentSubBase = x ? whereOf(x) : '';
  $('#agentSub').textContent = [agentSubBase, agentNow(x?.status === 'working', x?.packing, x?.since)].filter(Boolean).join(' · ');
  const can = x?.canReply !== false;
  $('#agentHint').textContent = !can ? tr('agent.readOnlyLong', { host: x?.host ? x.host + ' ' : '' }) : x?.status === 'working' ? (x.source === 'tmux' || x.source === 'pty' || ['tmux', 'pty'].includes(x.via) ? tr('agent.hintLive') : tr('agent.hintQueued')) : tr('agent.enterHint');
  $('#agentKeys').hidden = !['tmux', 'pty'].includes(x?.source === 'peer' ? x.via : x?.source) && x?.term !== 'iterm'; // Terminal.app은 키를 따로 못 보낸다
  $('#agentActs').innerHTML = agentMenu(x) ? dotsBtn('agentMore') : '';
  $('#agentErr').textContent = ''; $('#agentStop').hidden = true; $('#agentStop').disabled = false; LINK = ''; AGENTBG = []; drawBg();
  const ta = $('#agentIn'); ta.value = DRAFTS[id] ?? ''; ta.disabled = !can; hint(ta, can ? tr('common.replyPlaceholder') : tr('agent.readOnlyHint')); drawMoved(x); syncAgent();
  drawQueue($('#agentQ')); drawWatches($('#agentW'));
  $('#agentBody').innerHTML = '<div class="dskel"></div><div class="dskel"></div>';
  await loadAgent(id, false);
  agentAt = x ? timeOf(x) : null; look();
  if (can && matchMedia('(min-width:721px)').matches) ta.focus();
}
// 열린 세션 하나의 대화. 마지막 쪽을 먼저 그리고, 위로 올리면 앞쪽을 이어 읽는다 (처음 시킨 말까지)
// HIST = { id, key, items, start }  key = 기록 파일(대화)마다 다르다. start = 더 읽을 위치, 0이면 처음까지 다 읽었다
let HIST = null, histBusy = false;
// AI의 말은 라이카오 채팅(core.js의 msg)과 같은 모양이다: 로고, 이름과 시각, 그 아래에 생각과 답. 한 번에 이어서 한 말은 처음에만 로고와 이름을 붙인다
//   took = 그 차례에 걸린 초. 채널처럼 이름 옆에 적는다
const aiRow = (inner, { cont, who, cli, ts, took, note = '', attrs = '' }) => `<div class="turn m ${cont ? 'cont' : ''}" ${attrs}><div class="gut">${cont ? ts ? hmShort(ts) : '' : av(cli ?? HIST?.cli ?? who, who)}</div><div class="body">${cont ? '' : `<div class="head"><span class="name">${esc(who)}</span>${ts ? `<span class="time">${hm(ts)}</span>` : ''}${took ? `<span class="time took" title="${esc(tr('room.took'))}">${esc(tookText(took))}</span>` : ''}${note ? `<span class="time">${esc(note)}</span>` : ''}</div>`}${inner}</div></div>`;
const dayRow = (t, p) => t.ts && (!p?.ts || !sameDay(t.ts, p.ts)) ? `<div class="tday">${dayLabel(t.ts)}</div>` : '';
const turnHtml = (t, p, who, took) => {
  const day = dayRow(t, p), mine = t.role === 'user';
  const same = p && !day && !p.took && (p.role === 'user') === mine && p.who === t.who, branch = t.branch && !['main', 'master', 'HEAD', p?.branch].includes(t.branch) ? t.branch : '';
  const canQ = !t.uuid && !$('#agentIn').disabled && !$('#agentView > footer').hidden;
  const acts = `<span class="macts">${canQ ? `<button type="button" class="qte" data-quote aria-label="${esc(tr('act.reply'))}" title="${esc(tr('act.replyTo'))}">${ICON.quote}</button>` : ''}<button type="button" class="cpy" data-copy aria-label="${esc(tr('act.copy'))}" title="${esc(tr('act.copy'))}">${ICON.copy}</button>${t.uuid ? `<button type="button" class="tdel" aria-label="${esc(tr('act.deleteTurn'))}" title="${esc(tr('act.deleteTurn'))}">${ICON.trash}</button>` : ''}${t.usage ? `<small>${esc(usageText(t.usage))}</small>` : ''}</span>`;
  const attrs = t.uuid ? `data-uuid="${esc(t.uuid)}"` : '';
  if (!mine) return day + aiRow(`<div class="text">${md(t.text, HIST?.orca ? { orca: HIST.orca } : t.vis && HIST?.arch ? { id: HIST.id, map: t.vis, url: archVisUrl } : undefined)}</div>${acts}`, { cont: same, who: t.who ?? who, cli: t.cli, ts: t.ts, took, note: branch, attrs });
  return `${day}<div class="turn mine ${same ? 'cont' : ''}" ${attrs}>${same ? '' : `<div class="lbl">${[t.ts ? hm(t.ts) : '', esc(branch)].filter(Boolean).join(' · ')}</div>`}<div class="text">${userBubbleHtml(t.text, t.images)}</div>${acts}</div>`;
};
// 답장을 보낸 뒤 AI가 답하는 동안 맨 아래에 "답하는 중…"을 띄운다 (보낸 직후는 세션 상태가 늦게 바뀌어서 보낸 시각도 본다)
//   Orca의 Antigravity 대화처럼 말에 시각이 없으면, 보낼 때의 마지막 말과 다른 답이 왔는지로 안다
let REPLY = { who: 'AI' }; // 열어 둔 세션에서 답하는 AI와 압축을 시작한 때
const replyWord = () => { const el = $('#agentBody .replying'), t = el && (REPLY.packing ? `${tr('room.packing')} · ${clockText(Date.now() - REPLY.packing)}` : tr('agent.replyingBy', { who: REPLY.who })); if (el && el.textContent !== t) el.textContent = t; };
const REPLYING = {}; // 세션 id → { t: 보낸 시각, last: 그때의 마지막 말 }
const lastMark = () => { const x = HIST?.items.at(-1); return x && `${x.role}:${x.at}:${x.text?.length}`; };
const replying = (id, r) => { const p = REPLYING[id], last = HIST?.items.at(-1); if (p && (last?.role === 'ai' && (last.ts ? last.ts > p.t : lastMark() !== p.last) || (!r.working && Date.now() - p.t > 20_000))) delete REPLYING[id]; return r.working || !!REPLYING[id]; };
// 생각과 한 일: 말풍선 대신 가운데에 흐리게. 연달아 나온 것은 한 덩어리로 묶어 접어 두고, 마지막 한 줄만 보인다
//   펼친 덩어리는 다시 그려도 펼친 채로 둔다 (THINK_OPEN = 덩어리 첫 생각의 기록 위치)
const THINK_OPEN = new Set();
const thinkHtml = run => { const k = String(run[0].at), l = run.at(-1), tools = run.some(x => x.tool), last = l.tool ? `${stepWord(l.tool)} ${l.what}` : l.text.split('\n').find(l => l.trim()) ?? '';
  const steps = tools && run.map(x => x.tool ? x : { think: x.text });
  return `<details class="think" data-k="${esc(k)}" ${THINK_OPEN.has(k) ? 'open' : ''}><summary><span class="tk">${esc(tools ? runWord(steps) : run.length > 1 ? tr('agent.thinkCount', { n: run.length }) : tr('agent.think'))}</span><span class="tl">${esc(last)}</span></summary>${tools ? `<div class="steps">${stepBlocks(steps, `t${k}`).join('')}</div>` : run.map(t => `<p>${esc(t.text)}</p>`).join('')}</details>`; };
const isWork = x => x?.role === 'think' || x?.role === 'tool';
function turnsHtml(items, who) {
  // 이 차례의 걸린 시간은 마지막 답에 적혀 있다. 이름이 붙는 첫 줄에서 앞질러 찾는다
  const tookAt = i => { for (; i < items.length && !['user', 'compact'].includes(items[i].role); i++) if (items[i].took) return items[i].took; };
  const out = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].role === 'hook') { const k = `h${items[i].at}`; out.push(hookHtml(items[i].text, k, openPatch.has(k))); continue; }
    if (items[i].role === 'compact') { out.push(packHtml(items[i])); continue; }
    const prev = items.slice(0, i).findLast(x => x.role !== 'hook'); // 생각도 AI가 한 말로 친다. 생각이 먼저면 로고와 이름이 생각 위에 붙는다
    if (!isWork(items[i])) { out.push(turnHtml(items[i], prev?.role === 'compact' ? null : prev, who, tookAt(i))); continue; }
    const at = i, run = [items[i]]; while (isWork(items[i + 1])) run.push(items[++i]);
    const day = dayRow(run[0], prev); out.push(day + aiRow(thinkHtml(run), { cont: !day && !!prev && !prev.took && !['user', 'compact'].includes(prev.role) && prev.who === run[0].who, who: run[0].who ?? who, cli: run[0].cli, ts: run[0].ts, took: tookAt(at) }));
  }
  return out;
}
function drawTurns(who) {
  const { items, start, limited, err } = HIST;
  patchParts($('#turns'), [err ? `<button type="button" class="btn ghost sm" id="histMore">${esc(tr('agent.loadFailed'))}</button>` : start > 0 ? `<div class="tnote">${esc(tr('agent.loadingOlder'))}</div>` : items.length ? `<div class="tnote">${esc(limited ? tr('agent.orcaMore') : tr('agent.startOfChat'))}</div>` : `<div class="tnote">${esc(tr('agent.noChats'))}</div>`, ...turnsHtml(items, who)]);
  markLast($('#turns'));
}
// Orca 채팅의 AI가 묻고 기다리는 것. Orca가 답을 자기 앱에서만 받아서 보기만 한다. 여기서는 중단하고 말로 답할 수 있다
const orcaAskHtml = a => `<div class="att ask form open">${cardIcon(a.kind === 'question' ? 'ask' : 'shield')}<div class="ah">${esc(a.kind === 'question' ? tr('status.askYou') : a.text || tr('status.blocked'))}</div><div class="ab">${a.what ? `<pre>${esc(a.what)}</pre>` : ''}${a.qs.map(q => `<div class="qq"><b>${esc(q.q)}</b>${q.multi ? `<small>${esc(tr('ask.multi'))}</small>` : ''}<ul>${q.opts.map(o => `<li><i aria-hidden="true">·</i><span><b>${esc(o.t)}</b>${o.d ? `<small>${esc(o.d)}</small>` : ''}</span></li>`).join('')}</ul></div>`).join('')}<small class="oth">${esc(tr(a.kind === 'question' ? 'ask.inOrca' : 'ask.permInOrca'))}</small></div></div>`;
// quiet = 열어 둔 채 다시 읽을 때. 읽던 위치를 지키고, 맨 아래를 보고 있었으면 새 답을 따라간다
async function loadAgent(id, quiet) {
  const n = ++agentLoad;
  const r = await (await api(`/api/sessions/${encodeURIComponent(id)}`)).json().catch(() => ({ error: tr('common.netError') }));
  if (n !== agentLoad || currentAgent !== id) return; // 그사이 다른 것을 열었다
  const body = $('#agentBody'), who = AGENT_LABEL[r.agent] ?? r.agent ?? '';
  if (r.error) { if (!quiet) { HIST = null; body.innerHTML = `<div class="err-text">${esc(r.error)}</div>`; } else $('#agentErr').textContent = r.error; return; }
  $('#agentSub').textContent = [agentSubBase, agentNow(r.working, r.packing, DASHDATA?.sessions?.find(s => s.id === id)?.since), r.usage ? `${r.usage.partial ? '~' : ''}${usageText(r.usage)}` : ''].filter(Boolean).join(' · ');
  renderCtxRing($('#agentCtx'), r.usage?.context || 0, r.usage?.model, r.usage?.window, r.usage?.cap, r.source !== 'peer' && r.source !== 'remote' ? r.agent : null);
  $('#agentStop').hidden = !((r.working || r.asks) && r.canStop); if (!r.working) $('#agentStop').disabled = false;
  AGENTBG = Array.isArray(r.tasks) ? r.tasks : []; drawBg();
  syncAgentModel(id, r);
  syncAgentPerm(r);
  drawQueue($('#agentQ'), r.queue, r.waiting, r.when, r.sent, true, r.held); drawWatches($('#agentW'), r.watches);
  if (!quiet) { agentPin = null; agentTop = 0; }
  const atEnd = !quiet || agentLow(), keep = body.scrollTop;
  if (!quiet || !$('#turns')) { HIST = null; body.innerHTML = '<div id="turns"></div><div id="agentAsk"></div><div id="agentScreen"></div>'; }
  if (r.turns) {
    const t = r.turns, old = HIST?.id === id && HIST.key === t.key && t.key ? HIST : null, first = t.items[0]?.at;
    // 그사이 한 쪽보다 많이 늘어 이어지지 않으면 새로 읽은 것부터 다시 그린다
    const joins = old && first != null && (old.items.at(-1)?.at ?? -1) >= first;
    const next = { id, who, cli: r.agent, orca: r.source === 'orca' && r.options ? id : null, ...t, ...(joins && { items: [...old.items.filter(x => x.at < first), ...t.items], start: Math.min(old.start, t.start), err: old.err }) };
    const sign = h => h && [h.orca, h.key, h.start, h.items.length, h.items.at(-1)?.at, h.items.at(-1)?.text.length, h.items.findLast(x => x.took)?.at].join();
    const changed = sign(next) !== sign(HIST); HIST = next;
    if (changed) drawTurns(who);
  } else HIST = null;
  const dots = body.querySelector('.replying'), on = replying(id, r);
  if (on && !dots) $('#turns')?.insertAdjacentHTML('afterend', '<div class="replying" role="status"></div>'); else if (!on) dots?.remove();
  REPLY = { who: who || 'AI', packing: r.packing }; replyWord();
  const ask = (r.asks ?? []).map(orcaAskHtml).join(''), abox = body.querySelector('#agentAsk'); if (abox && abox._h !== ask) abox.innerHTML = abox._h = ask;
  if (r.screen != null) {
    const scr = body.querySelector('pre.screen'), low = !scr || scr.scrollHeight - scr.scrollTop - scr.clientHeight < 20, top = scr?.scrollTop;
    $('#agentScreen').innerHTML = `<div class="lbl">${esc(tr('agent.screen'))}${r.turns ? '' : ` · ${esc(who)}`}</div><pre class="screen">${esc(r.screen || tr('common.empty'))}</pre>`;
    const ns = body.querySelector('pre.screen'); ns.scrollTop = low ? ns.scrollHeight : top;
  }
  body.scrollTop = atEnd ? body.scrollHeight : keep; agentAtEnd = atEnd; if (atEnd) agentTop = body.scrollTop; // 위쪽을 읽는 중이면 적지 않는다. 적으면 사용자가 올린 것을 못 알아챈다
  syncEnd(body, $('#agentEnd')); fileNews();
  olderTurns();
}
// 위쪽 끝에 가까워지면 앞 대화를 이어 붙인다. 보고 있던 줄은 움직이지 않는다
const viewing = h => (h.arch ? currentArch : currentAgent) === h.id;
async function olderTurns(force) {
  const h = HIST, body = $('#agentBody');
  if (!h?.key || !viewing(h) || // 다른 채팅으로 넘어갔으면 멈춘다. HIST는 남아 있고 가려진 칸은 맨 위로 읽혀서, 안 보면 같은 쪽을 끝없이 다시 부른다
    !(h.start > 0) || histBusy || (h.err && !force) || (body.scrollTop > 600 && !force)) return;
  histBusy = true;
  const r = await api(h.arch ? `/api/archive/turns?id=${encodeURIComponent(h.id)}&before=${h.start}` : `/api/sessions/${encodeURIComponent(h.id)}/history?key=${encodeURIComponent(h.key)}&before=${h.start}`).then(x => x.json()).catch(() => ({ error: true }));
  histBusy = false;
  if (!HIST || HIST.id !== h.id || HIST.key !== h.key || HIST.start !== h.start || !viewing(h)) return olderTurns();
  HIST.err = !!r.error;
  if (!r.error) { HIST.items = [...r.items, ...HIST.items]; HIST.start = r.start; }
  const gap = body.scrollHeight - body.scrollTop; drawTurns(HIST.who); body.scrollTop = body.scrollHeight - gap;
  olderTurns();
}
// 본문에서 찾아 가운데부터 연 대화는 아래로 내리면 뒤를 이어 붙인다
async function newerTurns() {
  const h = HIST, body = $('#agentBody'); if (!h?.arch || !h.end || !viewing(h) || histBusy || body.scrollHeight - body.scrollTop - body.clientHeight > 600) return;
  histBusy = true; const r = await api(`/api/archive/turns?id=${encodeURIComponent(h.id)}&after=${h.end}`).then(x => x.json()).catch(() => null); histBusy = false;
  if (HIST !== h || !viewing(h) || !r?.items) return;
  h.items.push(...r.items); h.end = r.end; const top = body.scrollTop; drawTurns(h.who); body.scrollTop = top;
}
// 저장해 둔 대화 하나. 답장 칸 없이 보기와 지우기만
// hit = 본문에서 찾은 말. 있으면 그 자리부터 보여 주고 뒤는 내리면 이어 읽는다
async function openArch(id, hit = null) {
  if (es) { es.close(); es = null; }
  current = null; currentAgent = null; currentSrv = null; showPane('agentView'); currentArch = id; markSel(); screen('detail'); agentLoad++;
  const x = ARCH.sessions.find(s => s.id === id) ?? hit, body = $('#agentBody'); HIST = null;
  $('#agentView > footer').hidden = true; body.classList.add('arch'); $('#agentErr').textContent = '';
  drawHead('agentTitle', { id, project: archName(x?.project), title: x?.title ?? tr('common.untitled'), fixed: true });
  $('#agentSub').textContent = [x?.first_at ? new Date(x.first_at).toLocaleDateString(I18N.locale || 'ko-KR') : null, x?.room ?? tr('arch.savedChat')].filter(Boolean).join(' · ');
  $('#agentActs').innerHTML = `<button type="button" class="btn ghost sm danger" data-archs>${esc(tr('arch.deleteChat'))}</button>`;
  body.innerHTML = '<div id="turns"><div class="dskel"></div><div class="dskel"></div></div>';
  const r = await api(`/api/archive/turns?id=${encodeURIComponent(id)}${hit ? `&around=${encodeURIComponent(hit.uuid)}` : ''}`).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (currentArch !== id) return;
  if (r.error) { body.innerHTML = `<div class="err-text">${esc(r.error)}</div>`; return; }
  HIST = { id, arch: true, who: r.label ?? 'Claude', cli: r.cli ?? 'claude', key: r.key, items: r.items, start: r.start, end: r.end }; drawTurns(HIST.who); const el = hit && body.querySelector(`[data-uuid="${CSS.escape(hit.uuid)}"]`);
  if (el) { el.scrollIntoView({ block: 'center' }); agentAtEnd = false; flash(el); } else { body.scrollTop = body.scrollHeight; agentAtEnd = true; } syncEnd(body, $('#agentEnd')); olderTurns();
}
// 지우기는 되돌릴 수 없어서 한 번 더 눌러야 한다
async function delArch(b, kind, id, ask) {
  if (b.disabled) return;
  if (!b.classList.contains('armed')) { const was = b.innerHTML; b.classList.add('armed'); b.textContent = ask; setTimeout(() => { if (b.isConnected && !b.disabled) { b.classList.remove('armed'); b.innerHTML = was; } }, 5000); return; }
  b.disabled = true; b.textContent = tr('arch.deleting');
  const r = await api('/api/archive/delete', { json: { kind, id } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) { b.disabled = false; b.textContent = r.error; return; }
  b.classList.remove('armed');
  if (kind === 'turn') { if (HIST?.arch) { const body = $('#agentBody'), top = body.scrollTop; HIST.items = HIST.items.filter(t => t.uuid !== id); drawTurns(HIST.who); body.scrollTop = top; } }
  else if (currentArch) showDash();
  loadArchive();
}
$('#agentBody').addEventListener('click', e => { const b = e.target.closest('.tdel'); if (b) delArch(b, 'turn', b.closest('[data-uuid]').dataset.uuid, tr('arch.confirmTurn')); });
$('#agentActs').addEventListener('click', e => { const b = e.target.closest('[data-archs]'); if (b) delArch(b, 'session', currentArch, tr('arch.confirmSession')); });
const archHint = () => { $('#archForm').db.placeholder = ARCH.kind === 'postgres' ? tr('arch.dbKeep', { where: ARCH.where }) : tr('arch.dbExample'); };
// 설정 창의 '대화 저장' 칸을 지금 설정으로 채운다 (ui/app/settings.js가 창을 열 때)
function fillArchSet() {
  const f = $('#archForm'); $('#archOk').textContent = ''; f.on.checked = ARCH.on; f.kind.value = ARCH.kind ?? 'sqlite'; f.db.value = ''; archHint();
  const pg = ARCH.kind === 'postgres'; $('#archWhere').classList.toggle('one', !pg); for (const el of f.querySelectorAll('[data-pg]')) el.hidden = !pg; // 지금은 SQLite만 고른다. 전에 PostgreSQL로 정해 둔 사람에게만 그것도 보인다
  $('#archErr').textContent = ''; syncArchSet();
}
const syncArchSet = () => { $('#archDb').hidden = $('#archForm').kind.value !== 'postgres'; };
$('#archForm').onchange = () => { $('#archOk').textContent = ''; syncArchSet(); };
$('#archForm').onsubmit = async e => {
  e.preventDefault(); const f = e.target, pg = f.kind.value === 'postgres', url = f.db.value.trim(), b = $('#archGo');
  if (pg && !url && ARCH.kind !== 'postgres') { $('#archErr').textContent = tr('arch.dbRequired'); return f.db.focus(); }
  b.disabled = true; b.textContent = tr('arch.checking'); $('#archErr').textContent = $('#archOk').textContent = '';
  const r = await api('/api/archive', { json: { on: f.on.checked, ...(!pg ? { db: '' } : url && { db: url }) } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  b.disabled = false; b.textContent = tr('common.save');
  if (r.error) { $('#archErr').textContent = r.error; return; }
  await loadArchive(); fillArchSet(); $('#archOk').textContent = tr('set.saved'); setTimeout(loadArchive, 3000);
};
$('#agentBody').addEventListener('scroll', () => { olderTurns(); newerTurns(); }, { passive: true });
$('#agentBody').addEventListener('click', e => { if (e.target.closest('#histMore')) olderTurns(true); });
$('#agentBody').addEventListener('toggle', e => { const d = e.target.closest?.('details.think'); if (d) d.open ? THINK_OPEN.add(d.dataset.k) : THINK_OPEN.delete(d.dataset.k); }, true);
$('#agentKeys').onclick = async e => {
  const b = e.target.closest('[data-key]'); if (!b || !currentAgent) return;
  const r = await (await api(`/api/sessions/${encodeURIComponent(currentAgent)}/keys`, { json: { key: b.dataset.key } })).json().catch(() => ({ error: tr('common.netError') }));
  $('#agentErr').textContent = r.error ?? '';
  setTimeout(() => currentAgent && loadAgent(currentAgent, true), 400);
};
// 하던 답 멈추기. 대화는 그대로라 이어서 말하면 된다
$('#agentStop').onclick = async () => {
  const id = currentAgent, b = $('#agentStop'); if (!id || !await askOrcaLink() || currentAgent !== id) return;
  b.disabled = true; $('#agentErr').textContent = '';
  const r = await api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: 'POST' }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (currentAgent !== id) return;
  if (r.error) { $('#agentErr').textContent = r.error; b.disabled = false; return; }
  delete REPLYING[id]; refresh();
  setTimeout(() => { if (currentAgent !== id) return; b.disabled = false; loadAgent(id, true); }, 1200);
};
const dotsBtn = id => `<span class="wwrap"><button type="button" class="icon-btn" id="${id}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(tr('agent.menu'))}" title="${esc(tr('agent.menu'))}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button></span>`;
// 대화 제목 옆 ⋯ 메뉴. 할 수 있는 것이 없으면 빈 글 (그때는 ⋯도 없다)
function agentMenu(x) {
  if (!x) return '';
  const mux = x.source === 'tmux' || x.source === 'pty', item = (attr, name, sub) => `<button type="button" role="menuitem" class="opt" ${attr}><span class="tx">${esc(name)}<small>${esc(sub)}</small></span></button>`;
  const top = (canAdopt(x) ? item('data-adopt', tr('adopt.btn'), tr('adopt.btnTitle')) : '') + (x.canReply !== false ? item('data-watch', tr('act.watch'), tr('watch.sub')) : '') + (x.source !== 'remote' ? item('data-give', tr('act.give'), tr('watch.giveSub')) : '') + (mux ? `<button type="button" role="menuitem" class="opt" data-attach="${esc(x.attach)}" title="${esc(x.attach)}">${esc(tr('agent.openTerm'))}</button>` : '');
  const end = mux || (x.source === 'peer' && ['tmux', 'pty'].includes(x.via)) || (x.source === 'orca' && x.kind === 'terminal') ? `<button type="button" role="menuitem" class="opt danger" data-close>${esc(tr('act.closeSession'))}</button>` : x.source === 'orca' ? `<div class="none">${esc(tr('agent.orcaClose'))}</div>` : '';
  return top || end ? `<div class="pop menu amenu" role="menu">${top}${top && end ? '<div class="sepl"></div>' : ''}${end}</div>` : '';
}
const closeAgentMenu = focus => document.querySelectorAll('.wwrap .pop').forEach(x => { const b = x.parentElement.querySelector('[aria-haspopup]'); x.remove(); b?.setAttribute('aria-expanded', 'false'); if (focus) b?.focus(); });
$('#agentActs').onclick = async e => {
  const at = e.target.closest('[data-attach]');
  if (at) { try { await navigator.clipboard.writeText(at.dataset.attach); at.textContent = tr('agent.copiedCmd'); } catch { at.textContent = at.dataset.attach; } setTimeout(() => { if (at.isConnected) at.textContent = tr('agent.openTerm'); }, 2500); return; }
  const c = e.target.closest('[data-close]'); if (!c || c.disabled) return;
  // 그 칸의 AI가 끝난다. 한 번 더 눌러야 실행한다
  const id = currentAgent, busy = DASHDATA?.sessions?.find(s => s.id === id)?.status === 'working';
  if (!c.classList.contains('armed')) { c.classList.add('armed'); c.textContent = busy ? tr('agent.confirmCloseBusy') : tr('agent.confirmClose'); setTimeout(() => { if (c.isConnected && !c.disabled) { c.classList.remove('armed'); c.textContent = tr('act.closeSession'); } }, 4000); return; }
  c.disabled = true; c.textContent = tr('agent.closing');
  const r = await (await api(`/api/sessions/${encodeURIComponent(id)}/close`, { method: 'POST' })).json().catch(() => ({ error: tr('common.netError') }));
  if (currentAgent !== id) return refresh(); // 그사이 다른 대화를 열었으면 그 화면은 그대로 둔다
  if (r.error) { $('#agentErr').textContent = r.error; c.disabled = false; c.classList.remove('armed'); c.textContent = tr('act.closeSession'); return; }
  closeTab(id, true); refresh();
};
// ---------- 기다리는 말: AI가 일하는 동안 보낸 것. 연필은 입력칸으로 꺼내 고치고, ×는 뺀다 ----------
// 순서는 왼쪽 손잡이를 끌거나 Alt+↑/↓로 정한다. 세션은 언제 보낼지도 고른다 (when이 null이면 고르는 칸이 없다)
// mine = 고칠 수 있는 것 [{ id, text, err }], term = 터미널에서 직접 친 것 [글] (거기서 ↑로 고친다), sent = 보냈고 AI가 곧 읽을 것
const WHENS = () => [['gap', tr('queue.gap'), ''], ['end', tr('queue.end'), '']];
const qIcon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
//   when이 없으면 토론: 번호 없이 순서만. push = 일하는 중에 말을 넣을 수 있는 AI인가 (아니면 작업이 끝나야 보낸다)
//   held = 사용자가 멈춰서 보내지 않고 남겨 둔 것
function drawQueue(box, mine = [], term = [], when = null, sent = [], push = true, held = false) {
  if (box.dragging) return;
  // 말마다 번호가 있다. 같은 번호는 한꺼번에, 다음 번호는 앞 묶음을 다 끝낸 뒤에 (lib/queue-order.mjs)
  // 맨 뒤의 새 번호는 같은 번호를 쓰는 말이 더 있을 때만 보여 준다. 혼자 쓰는 번호면 비는 번호가 당겨져서 골라도 그대로다
  const gs = mine.map(x => x.g ?? 1), top = Math.max(0, ...gs), most = x => gs.filter(g => g === (x.g ?? 1)).length > 1 ? top + 1 : top, num = x => when ? `<select class="qn" data-qg aria-label="${esc(tr('queue.orderAria'))}" title="${esc(tr('queue.orderTitle'))}">${Array.from({ length: most(x) }, (_, i) => `<option value="${i + 1}" ${i + 1 === (x.g ?? 1) ? 'selected' : ''}>${esc(tr('queue.groupN', { n: i + 1 }))}</option>`).join('')}</select>` : '';
  const row = x => `<div class="qi ${when && x.g > 1 && mine[mine.indexOf(x) - 1]?.g !== x.g ? 'gs' : ''}" data-q="${esc(x.id)}">${mine.length > 1 ? `<button type="button" class="qb qg" aria-label="${esc(tr('queue.dragAria'))}" title="${esc(tr('queue.dragTitle'))}">${qIcon('M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01')}</button>` : ''}${num(x)}<span class="qt">${x.err ? `<span class="qe">${esc(tr('queue.failed'))}${esc(x.err)}</span>` : ''}${withImgs(esc(x.text))}</span>${when && push || held ? `<button type="button" class="btn ghost sm" data-qop="now">${esc(x.err ? tr('queue.retry') : tr('queue.sendNow'))}</button>` : ''}<button type="button" class="qb" data-qop="edit" aria-label="${esc(tr('act.edit'))}" title="${esc(tr('act.edit'))}">${qIcon('M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z')}</button><button type="button" class="qb" data-qop="drop" aria-label="${esc(tr('act.remove'))}" title="${esc(tr('act.remove'))}">${qIcon('M6 6l12 12M18 6L6 18')}</button></div>`;
  const how = when && push && mine.length ? `<span class="seg" role="group" aria-label="${esc(tr('queue.whenAria'))}">${WHENS().map(([k, t, tip]) => `<button type="button" class="${k === when ? 'on' : ''}" aria-pressed="${k === when}" title="${tip}" data-qwhen="${k}">${t}</button>`).join('')}</span>` : '', n = mine.length + term.length + sent.length;
  const html = !n ? '' : `<div class="qh"><span>${esc(tr('queue.count', { n }))}</span>${how}</div>${held && mine.length ? `<p class="qhold">${esc(tr('queue.held'))}</p>` : ''}${sent.map(t => `<div class="qi"><span class="qt">${withImgs(esc(t))}</span><small>${esc(tr('queue.sentSoon'))}</small></div>`).join('')}${term.map(t => `<div class="qi"><span class="qt">${withImgs(esc(t))}</span><small>${esc(tr('queue.fromTerm'))}</small></div>`).join('')}${mine.map(row).join('')}`;
  if (box.drawn === html) return; box.drawn = html; box.innerHTML = html; box.hidden = !html;
}
for (const [box, ta, room] of [[$('#agentQ'), $('#agentIn'), false], [$('#roomQ'), $('#input'), true]]) {
  const openId = () => room ? current : currentAgent;
  const act = async body => {
    const id = openId(), edit = body.op === 'edit'; if (!id) return;
    for (const b of box.querySelectorAll('button')) b.disabled = true;
    const r = await api(`/api/${room ? 'rooms' : 'sessions'}/${encodeURIComponent(id)}/queue`, { json: { ...body, op: edit || body.op === 'drop' ? 'take' : body.op } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
    if (id !== openId()) { if (edit && r.text) { DRAFTS[id] = [r.text, DRAFTS[id]].filter(Boolean).join('\n'); DRAFTS[slotKey(id)] = r.slot; } return; }
    box.drawn = null;
    if (edit && r.text) { const rest = ta.value.trim() ? ta.shown : ''; ta.value = [r.text, ta.value].filter(x => x.trim()).join('\n'); ta.dispatchEvent(new Event('input')); ta.focus(); { const n = ta.shown.length - (rest ? rest.length + 1 : 0); ta.setSelectionRange(n, n); } DRAFTS[slotKey(id)] = r.slot; }
    if (r.error) { if (room) $('#log').insertAdjacentHTML('beforeend', sys(r.error)); else { $('#agentErr').textContent = r.error; } }
    if (room) { if (r.queue) Object.assign(lastView, { queue: r.queue, held: r.held, when: lastView.when && r.when }); drawRoomQueue(lastView); } else { if (r.queue) drawQueue(box, r.queue, [], r.when, [], true, r.held); await loadAgent(id, true); }
  };
  const ids = () => [...box.querySelectorAll('[data-q]')].map(x => x.dataset.q);
  box.addEventListener('change', e => { const s = e.target.closest('[data-qg]'); if (s) act({ op: 'group', item: s.closest('[data-q]').dataset.q, g: Number(s.value) }); });
  box.addEventListener('click', e => { const b = e.target.closest('[data-qop], [data-qwhen]'); if (!b) return; act(b.dataset.qwhen ? { op: 'when', when: b.dataset.qwhen } : { op: b.dataset.qop, item: b.closest('[data-q]').dataset.q }); });
  box.addEventListener('keydown', async e => {
    const q = e.target.closest('[data-q]')?.dataset.q; if (!q || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); const l = ids(), i = l.indexOf(q), up = e.key === 'ArrowUp'; if (up ? !i : i === l.length - 1) return;
    await act({ op: 'move', item: q, before: up ? l[i - 1] : l[i + 2] ?? null }); box.querySelector(`[data-q="${CSS.escape(q)}"] .qg`)?.focus();
  });
  if (window.Sortable) Sortable.create(box, { draggable: '[data-q]', handle: '.qg', animation: 150, forceFallback: true, fallbackTolerance: 4, onStart: () => { box.dragging = true; },
    onEnd: e => { box.dragging = false; if (e.oldIndex !== e.newIndex) act({ op: 'move', item: e.item.dataset.q, before: e.item.nextElementSibling?.dataset.q ?? null }); } });
  // 터미널처럼 빈 칸에서 ↑를 누르면 마지막 것을 꺼낸다
  ta.addEventListener('keydown', e => { const last = ids().at(-1); if (e.key === 'ArrowUp' && !e.altKey && !ta.value && !e.isComposing && last) { e.preventDefault(); act({ op: 'edit', item: last }); } });
}
// ---------- 지켜보기: 이 대화가 다른 대화를 지켜본다. 그 대화가 일을 다 마치면(백그라운드 작업까지) 마지막 답이 이 대화에 들어온다. 열린 세션과 1:1 채널이 같이 쓴다 (lib/watch.mjs, 거는 창은 watch.js) ----------
function drawWatches(box, list = []) {
  if (box.id === 'roomW') { if (curState?.coach) { drawWaitFor(); return drawPlan(box, list); } drawWaitFor(list); list = []; } box.classList.remove('cplan'); // 채팅은 참가자 단추에 보인다 (watch.js의 drawWaitFor). 여기에는 열린 세션만
  // task = 끝나면 할 일이 있는 것. 무엇을 하려고 기다리는지 보인다. give = 이 대화가 끝나면 저쪽에 넘기는 것
  const html = list.map(w => { const off = esc(tr(w.give ? 'watch.giveCancel' : w.task != null ? 'watch.cancel' : 'watch.stop')); return `<span class="wchip" data-w="${esc(w.id)}" title="${esc(w.task || tr(w.busy ? 'watch.busyTitle' : 'watch.idleTitle'))}">${esc(tr(w.give ? 'watch.giving' : w.task != null ? w.stay && !w.busy ? 'coach.landing' : 'watch.waiting' : 'watch.watching'))} <b>${esc(w.title ?? w.subject)}</b>${w.busy && !w.give ? ` · ${esc(tr('status.working'))}` : ''}<button type="button" data-wx aria-label="${off}" title="${off}">${qIcon('M6 6l12 12M18 6L6 18')}</button></span>`; }).join('');
  if (box.drawn === html) return; box.drawn = html; box.innerHTML = html; box.hidden = !html;
}
$('#agentActs').addEventListener('click', e => {
  const more = e.target.closest('#agentMore'), w = e.target.closest('[data-watch], [data-give]'); if (w) { closeAgentMenu(); return openWatch(w.dataset.give != null, false); } if (!more) return;
  const open = !!more?.parentElement.querySelector('.pop'); closeAgentMenu(); if (open) return;
  $('#agentMore').insertAdjacentHTML('afterend', agentMenu(DASHDATA?.sessions?.find(x => x.id === currentAgent)));
  $('#agentMore').setAttribute('aria-expanded', 'true'); if (!e.detail) $('#agentActs .pop button')?.focus(); // 키보드로 열었으면 첫 줄로
});
// 누른 줄이 메뉴와 함께 사라져도 메뉴 안을 누른 것으로 본다
document.addEventListener('click', e => { if (!e.composedPath().some(n => n.classList?.contains('wwrap'))) closeAgentMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.wwrap .pop')) { e.preventDefault(); e.stopPropagation(); closeAgentMenu(true); } }, true);
const syncAgent = () => { const ta = $('#agentIn'); hint(ta); $('#agentSend').disabled = ta.disabled || !saysSome(ta) || uploading(ta); fitInput(ta, 220, $('#agentBody'), agentLow, agentDown); };
$('#agentIn').oninput = () => { DRAFTS[currentAgent] = $('#agentIn').value; if (!$('#agentIn').value.trim()) delete DRAFTS[slotKey(currentAgent)]; syncAgent(); };
$('#agentIn').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#agentSend').click(); } };
$('#agentSend').onclick = async () => {
  const id = currentAgent, ta = $('#agentIn'), b = $('#agentSend'), raw = ta.value.trim(), last = lastMark(); if (!id || !raw || !saysSome(ta)) return;
  const text = raw;
  ta.disabled = true; b.disabled = true; b.textContent = tr('common.sending'); $('#agentErr').textContent = '';
  const r = await (await api(`/api/sessions/${encodeURIComponent(id)}/message`, { json: { text, slot: DRAFTS[slotKey(id)] } })).json().catch(() => ({ error: tr('common.netError') }));
  b.textContent = tr('common.send'); ta.disabled = false;
  if (r.error) { $('#agentErr').textContent = r.error; syncAgent(); return; }
  if (currentAgent === id) { agentPin = { id, down: sendDown() }; if (agentPin.down) $('#agentBody').scrollTop = $('#agentBody').scrollHeight; }
  delete DRAFTS[id]; delete DRAFTS[slotKey(id)]; if (currentAgent === id) ta.value = ''; syncAgent(); refresh(); // 답하면 일하는 중으로 간다
  if (!r.queued) { REPLYING[id] = { t: Date.now(), last }; if (currentAgent === id) loadAgent(id, true); }
  $('#agentErr').textContent = ''; $('#agentHint').textContent = r.queued ? '' : tr('agent.sent');
  if (currentAgent === id) drawQueue($('#agentQ'), r.queue, [], r.when, [], true, r.held);
  refresh(); setTimeout(() => currentAgent === id && loadAgent(id, true), 1500);
};

// 화면에 그려져 있는 채널. 폰처럼 느린 곳에서는 내용이 몇 초 뒤에 온다. 그동안 앞에서 보던 대화가 남아 있으면 그 대화가 열린 것으로 보인다
let logOf = null;
function clearRoom(id) {
  const x = itemOf(id), c = isCoach(id) && coachList(DASHDATA).find(c => c.id === id), log = $('#log');
  logOf = null; curState = null; liveEl?.remove(); liveEl = null; log.parts = []; log.innerHTML = `<div class="dload" role="status" aria-label="${esc(tr('common.loading'))}"><div class="dskel"></div><div class="dskel"></div></div>`;
  drawHead('title', { id, project: c ? undefined : x?.projectName, title: c ? tr('coach.title') : x?.title ?? '', kind: c ? undefined : x?.kind, fixed: true }); hint(input, c ? tr('coach.input') : tr('chat.inputPlaceholder'));
  $('#typing').textContent = ''; $('#inRoom').innerHTML = ''; drawWatchers(); for (const s of ['#stop', '#roomTok', '#peopleBtn', '#logEnd']) $(s).hidden = true;
  drawQueue($('#roomQ')); drawWatches($('#roomW')); drawBg(); renderCtxRing($('#roomCtx'), 0); syncRoomModel(null); syncRoomPerm(null);
}
function open(id, go = true) {
  if (!isCoach(id)) addTab(id);
  showNew(false); showPane('chat'); if (go) screen('detail');
  $('#chat').classList.toggle('coach', isCoach(id)); if (isCoach(id) && $('#people').dataset.view === 'who') openSide(null);
  current = id; currentAgent = null; autoscroll = true; logTop = 0; markSel();
  input.value = DRAFTS[id] ?? ''; grow(); syncSend();
  lastView = null; PROG = null; PART.err = null; delete LOGAT[id]; delete LOGEND[id]; closeChatFind(false); if (logOf !== id) clearRoom(id); // 위쪽 단추보다 먼저. 앞 채널의 단추가 새 채널에 걸리지 않게
  $('#roomActs').innerHTML = ''; renderRoomActs();
  const had = VIEWS.get(id); if (had && logOf !== id) { applyView(had); logOf = id; } // 한 번 연 채팅은 보던 것을 바로 보이고 달라진 것만 받는다
  linkRoom(id);
}
// 대화를 실시간으로 받는다. 연결이 오류도 없이 끊긴 채 남을 때가 있어서(뒤로 가기, 잠들었다 깬 기기), 서버가 5초마다 보내는 ping이 끊기면 refresh가 다시 잇는다. 화면과 쓰던 글은 그대로다
// 대화에 ping: true가 없는 예전 버전의 기기에 이어진 채널은 esBeat가 0이라 다시 잇지 않는다
const ES_QUIET = 20_000; let esBeat = 0;
// 최근에 연 채널의 마지막 화면. 다시 열 때 가진 데까지를 서버에 알려(mark) 그 뒤만 받는다 (lib/lite-history.mjs)
const VIEWS = new Map(), VIEWS_MAX = 12;
const keepView = (id, v) => { VIEWS.delete(id); VIEWS.set(id, v); if (VIEWS.size > VIEWS_MAX) VIEWS.delete(VIEWS.keys().next().value); };
function linkRoom(id, beat = 0) {
  es?.close(); esBeat = beat;
  const had = VIEWS.get(id);
  es = apiEvents(`/api/rooms/${encodeURIComponent(id)}/events?tail=1&slim=1${had?.mark ? `&have=${had.mark}` : ''}`);
  es.onerror = e => { if (e.target.readyState === 2 && current === id && !itemOf(id)) { closeTab(id, true); popup(tr('coach.gone')); } }; // 다른 기기에서 지운 채널의 탭
  let hist = had?.history ?? []; // from이 있으면 그 뒤로 달라진 것만 온다. 없으면 기록을 모두 받은 것이고, 이미 채워 둔 앞쪽 말은 다시 받지 않게 옮겨 쓴다
  es.onmessage = e => { const v = JSON.parse(e.data); if (v.ping) esBeat = Date.now(); const was = hist; hist = v.history = v.from ? [...hist.slice(0, v.from), ...v.history] : v.history.map((e, i) => e.lite && was[i]?.ts === e.ts && !was[i].lite ? was[i] : e); keepView(id, v); if (was.length && hist[0]?.event === 'cleared' && was[0]?.ts !== hist[0].ts) loadArchive(); applyView(v); logOf = id; look(); if (was.length && hist.slice(was.length).some(e => e.event === 'tidied')) { IDLE.delete(PROJECT); loadIdle(); } }; // 코치가 정리했으면 남은 파일 수를 다시 센다
  es.addEventListener('ping', () => { esBeat = Date.now(); });
  es.addEventListener('progress', e => onProgress(JSON.parse(e.data)));
  es.addEventListener('tasks', e => { if (current === id && lastView?.state) { lastView.state.tasks = JSON.parse(e.data); drawBg(); } });
  // 짝 기기에 닿지 않을 때. 이 줄이 오면 브라우저가 5초마다 다시 붙는다
  es.addEventListener('far', e => { if (current !== id) return; const t = tr('chat.farDown', { host: itemOf(id)?.host ?? '' }); if (logOf === id) $('#typing').textContent = t; else { $('#log').parts = []; $('#log').innerHTML = `<div class="placeholder" role="status">${esc(t)}</div>`; } });
  es.addEventListener('ring', e => { if (current === id && lastView) { lastView.ring = JSON.parse(e.data); roomRing(lastView); } });
}

const post = (path, body) => api(`/api/rooms/${encodeURIComponent(current)}/${path}`, { json: body ?? {} }).then(r => r.json());
