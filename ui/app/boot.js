(async () => {
  await loadI18n();
  ADAPTERS = await (await fetch('/api/adapters')).json();
  fetch('/api/sessions/clis').then(r => r.json()).then(r => { LIVE = r; if (!$('#newView').hidden) renderSeats(); }).catch(() => {});
  showDash(); screen('list');
  await refresh();
  // 새 화면으로 새로고침했으면 보던 곳으로 돌아간다
  try { const b = JSON.parse(sessionStorage.getItem('dugout:back') ?? 'null'); sessionStorage.removeItem('dugout:back');
    if (b) { if (b.p) pickFilter(null, b.p); else if (b.f && b.f !== 'hq') pickFilter(b.f); if (b.room) open(b.room); else if (b.agent) openAgent(b.agent); } } catch {}
  loadDebates(); loadArchive(); loadTrash(); // 왼쪽 메뉴의 개수
  setInterval(refresh, 5000);
})();
