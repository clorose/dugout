// ---------- 하던 대화 가져오기 ----------
// Orca나 터미널에서 하던 대화를 1:1 채널로 옮겨 이어서 한다 (lib/adopt.mjs). 열린 세션은 대화 화면의 ⋯ 메뉴로, 지난 대화는 새 채널 화면의 창에서 고른다
const canAdopt = x => x?.source !== 'peer' && x?.source !== 'remote' && ADAPTERS.some(a => a.id === x?.agent);
// 고정과 테두리 색은 이 브라우저에 있어서 화면이 옮긴다 (색 태그와 '끝나면 답 받기'는 서버가 옮긴다)
function moveMarks(from, to) {
  if (AV_VARS[from] != null) { const v = AV_VARS[from]; delete AV_VARS[from]; setAvVar(to, v); }
  if (PINNED.has(from)) { togglePin(from); if (!PINNED.has(to)) togglePin(to); }
}
// → 오류 글 | ''. 되면 새 채널을 연다
async function adoptChat(body) {
  const r = await api('/api/adopt', { json: body }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) return r.error;
  const was = body.id ?? body.room; if (was) moveMarks(was, r.id);
  await refresh(); open(r.id); return '';
}
$('#agentActs').addEventListener('click', async e => {
  const b = e.target.closest('[data-adopt]'); if (!b || b.disabled) return;
  const id = currentAgent, was = b.innerHTML; b.disabled = true; b.textContent = tr('adopt.moving'); $('#agentErr').textContent = '';
  const err = await adoptChat({ id }); if (!err) return;
  b.disabled = false; b.innerHTML = was; closeAgentMenu(); if (currentAgent === id) $('#agentErr').textContent = err;
});

let adq = { q: '', page: 1, n: 0 }, adTimer = null;
async function loadChats() {
  const n = ++adq.n, r = await api(`/api/chats?q=${encodeURIComponent(adq.q)}&page=${adq.page}`).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
  if (n !== adq.n) return;
  $('#adErr').textContent = r.error ?? ''; if (r.error) return;
  adq.page = r.page;
  $('#adList').innerHTML = r.items.map(x => `<button type="button" class="adi" data-key="${esc(x.key)}" title="${esc(x.cwd)}">${av(x.cli, AGENT_LABEL[x.cli] ?? x.cli)}<span class="t"><b>${esc(x.title)}</b><small>${esc([x.project, ago(x.at)].join(' · '))}</small></span></button>`).join('')
    || `<p class="ade">${esc(tr(adq.q ? 'adopt.noMatch' : 'adopt.none'))}</p>`;
  $('#adList').scrollTop = 0;
  $('#adPager').hidden = r.pages < 2; $('#adPage').textContent = tr('adopt.page', { page: r.page, pages: r.pages });
  $('#adPrev').disabled = r.page <= 1; $('#adNext').disabled = r.page >= r.pages;
}
$('#adoptBtn').onclick = () => { adq = { q: '', page: 1, n: adq.n }; $('#adQ').value = ''; $('#adErr').textContent = ''; $('#adList').innerHTML = '<div class="dskel"></div><div class="dskel"></div><div class="dskel"></div>'; $('#adPager').hidden = true; $('#adoptDlg').showModal(); $('#adQ').focus(); loadChats(); };
$('#adQ').oninput = () => { clearTimeout(adTimer); adTimer = setTimeout(() => { adq.q = $('#adQ').value; adq.page = 1; loadChats(); }, 200); };
$('#adPrev').onclick = () => { adq.page--; loadChats(); };
$('#adNext').onclick = () => { adq.page++; loadChats(); };
$('#adClose').onclick = () => $('#adoptDlg').close();
$('#adoptDlg').addEventListener('mousedown', e => { if (e.target === $('#adoptDlg')) $('#adoptDlg').close(); });
$('#adList').onclick = async e => {
  const b = e.target.closest('[data-key]'); if (!b || $('#adList').classList.contains('busy')) return;
  $('#adList').classList.add('busy'); $('#adErr').textContent = tr('adopt.moving');
  const err = await adoptChat({ key: b.dataset.key });
  $('#adList').classList.remove('busy'); $('#adErr').textContent = err; if (!err) $('#adoptDlg').close();
};
