(async () => {
  await loadI18n();
  ADAPTERS = await (await api('/api/adapters')).json();
  api('/api/sessions/clis').then(r => r.json()).then(r => { LIVE = r; if (!$('#newView').hidden) renderSeats(); }).catch(() => {});
  await loadMine();
  showDash(); screen('list');
  if (MINE.fresh) { showPane('firstView'); screen('detail'); renderSet(); }
  if (MINE.fresh || MINE.models.length) loadSetup(); // 로그인이 풀린 AI를 왼쪽 메뉴에 알린다
  await refresh(); restoreCmd();
  // 새 화면으로 새로고침했으면 보던 곳으로 돌아간다
  try { const b = JSON.parse(sessionStorage.getItem('dugout:back') ?? 'null'); sessionStorage.removeItem('dugout:back');
    if (b) { if (b.p) pickFilter(null, b.p); else if (b.f && b.f !== 'hq') { pickFilter(['waiting', 'working'].includes(b.f) ? 'active' : b.f); if (b.f === 'active' && ACT_VIEWS.some(v => v[0] === b.act)) { ACT = b.act; renderDash(); } } if (b.room) open(b.room); else if (b.agent) openAgent(b.agent); } } catch {}
  loadDebates(); loadArchive(); loadTrash(); // 왼쪽 메뉴의 개수
  setInterval(refresh, 5000);
})();
