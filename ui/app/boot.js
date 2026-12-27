(async () => {
  document.body.inert = true; // 문구와 AI 목록을 받기 전에 누르면 키 이름이 보이고, 연 화면은 아래의 showDash가 닫는다
  await until(loadI18n);
  ADAPTERS = await until(async () => { const l = await (await api('/api/adapters')).json(); return Array.isArray(l) && l; });
  until(() => api('/api/sessions/clis').then(r => r.json())).then(r => { LIVE = r; if (!$('#newView').hidden) renderSeats(); });
  await until(loadMine);
  document.body.inert = false; showDash(); screen('list');
  if (MINE.fresh) { showPane('firstView'); screen('detail'); renderSet(); }
  if (MINE.fresh || MINE.models.length) loadSetup(); // 로그인이 풀린 AI를 왼쪽 메뉴에 알린다
  await until(() => refresh().catch(e => { if (!DASHDATA) return false; console.error(e); })); restoreCmd(); // 목록이 온 뒤의 오류는 다시 부른다고 낫지 않는다
  // 새 화면으로 새로고침했으면 보던 곳으로 돌아간다
  try { const b = JSON.parse(sessionStorage.getItem('dugout:back') ?? 'null'); sessionStorage.removeItem('dugout:back');
    if (b) { if (b.p) pickFilter(null, b.p); else if (b.f && b.f !== 'hq') { pickFilter(['waiting', 'working'].includes(b.f) ? 'active' : b.f); if (b.f === 'active' && ACT_VIEWS.some(v => v[0] === b.act)) { ACT = b.act; renderDash(); } } if (b.room) open(b.room); else if (b.agent) openAgent(b.agent); } } catch {}
  for (const f of [loadDebates, loadArchive, loadTrash]) until(f); // 왼쪽 메뉴의 개수
  setInterval(refresh, 5000);
})();
