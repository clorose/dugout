// ---------- 답 속 음성·영상 재생, 오래 안 본 영상과 HTML 내리기 ----------
// 음성과 영상은 재생을 누를 때 불러온다. 마지막으로 본 지 MEDIA.idle이 지났거나 불러온 수가 상한을 넘으면 내려서 메모리를 비운다
//   보고 있는 것과 재생 중인 것은 내리지 않는다. 자리 높이는 그대로 두어 보던 줄이 밀리지 않고, 영상은 보던 위치부터 이어진다
//   그림은 내리지 않는다. 화면 밖 그림의 메모리는 브라우저가 스스로 비운다
const MEDIA = { idle: 30 * 60e3, video: 6, html: 12 }; // WebKit에서 재 보니 1080p 영상은 하나에 40MB쯤 더 쓰고, HTML은 차이가 거의 없었다 (2026-12-29)
const LOADED = new Map(), MED_AT = new Map(); // 불러온 요소 → { kind, key, on: 화면에 있음, seen: 본 적 있음(아직 안 본 HTML은 브라우저가 불러오지 않았다), at: 마지막으로 본 때, playing }   누른 것 → 보던 위치(초)
const isVid = n => /\.(?:mp4|m4v|mov|webm)$/i.test(n), PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z"/></svg>';
function visMedia(id, n, name, url) {
  const src = url(id, n), label = esc(tr('vis.play', { name: '\u0002' })).replace('\u0002', name), v = isVid(n); // name은 이미 esc한 것이다
  return `<figure class="vis med ${v ? 'v' : 'a'}" data-med="${src}"><figcaption><span>${name}</span></figcaption><div class="mbox"${v && IMG_SIZE[src] ? ` style="${IMG_SIZE[src]}"` : ''}><button type="button" data-medplay aria-label="${label}" title="${label}">${PLAY}</button></div></figure>`;
}
const boxOf = el => el.closest('#log') ? { box: $('#log'), low: logLow, down: followLog } : { box: $('#agentBody'), low: agentLow, down: followAgent };
// el의 높이를 바꾸는 일(fn)을 하고 보던 줄을 그대로 둔다
function keepLine(el, fn) { const { box, low, down } = boxOf(el), was = el.offsetHeight, end = low(), above = el.getBoundingClientRect().top < box.getBoundingClientRect().top; fn(); if (end) down(); else if (above) box.scrollTop += el.offsetHeight - was; }

const inSight = new IntersectionObserver(es => {
  for (const { target: t, isIntersecting: on } of es) {
    if (t.matches('.visoff')) { if (on) wake(t); continue; }
    const s = LOADED.get(t); if (!s) continue; if (s.on && !on) s.at = Date.now(); s.on = on; if (on) s.seen = true;
  }
  trim();
}, { rootMargin: '300px 0px' });
function track(el, kind, key) { if (LOADED.has(el)) return; LOADED.set(el, { kind, key, on: true, seen: kind === 'video', at: Date.now(), playing: false }); inSight.observe(el); }
function mount(fig) {
  const v = fig.classList.contains('v'), el = document.createElement(v ? 'video' : 'audio'), key = fig.dataset.med;
  el.controls = true; el.playsInline = true; el.preload = 'metadata';
  el.addEventListener('loadedmetadata', () => {
    const at = MED_AT.get(key); if (at) el.currentTime = at;
    if (el.videoWidth) { const b = el.closest('.mbox'); if (b) keepLine(b, () => { b.style.cssText = IMG_SIZE[key] = imgSize(el.videoWidth, el.videoHeight, true); }); }
  });
  for (const e of ['play', 'pause', 'ended']) el.addEventListener(e, () => { const s = LOADED.get(el); if (s) { s.playing = e === 'play'; s.at = Date.now(); } });
  el.addEventListener('error', () => { if (el.getAttribute('src')) noPlay(el, key); });
  el.src = key; track(el, 'video', key); seat(fig, el); el.play().catch(() => {}); el.focus({ preventScroll: true }); trim();
}
const seat = (fig, el) => { fig.querySelector('.mbox').append(el); fig.classList.add('on'); };
async function noPlay(el, key) {
  const fig = el.closest('.med'), gone = await fetch(key, { headers: { range: 'bytes=0-0' } }).then(r => r.status === 404, () => null); if (gone === null || !fig?.contains(el)) return; // 연결이 끊긴 것이면 그대로 두고 다시 누르게 한다
  const name = fig.querySelector('figcaption span').textContent; drop(el);
  keepLine(fig, () => { fig.className = 'visno'; fig.removeAttribute('data-med'); fig.textContent = `${name} · ${tr(gone ? 'vis.gone' : 'vis.noplay')}`; });
}
function drop(el) {
  const s = LOADED.get(el); LOADED.delete(el); inSight.unobserve(el); if (s?.kind !== 'video') return;
  MED_AT.set(s.key, el.ended ? 0 : el.currentTime); el.closest('.med')?.classList.remove('on');
  el.pause(); el.removeAttribute('src'); el.load(); el.remove(); // src를 비우고 load까지 해야 받아 둔 것과 디코더를 놓는다
}
function sleep(el) {
  if (LOADED.get(el)?.kind === 'video') return drop(el);
  // 주소만 바꾸면 방문 기록이 한 칸 생겨 뒤로 가기가 어긋난다. 틀째로 바꿔 끼운다
  const d = document.createElement('div'); d.className = 'visoff'; d.style.height = `${el.offsetHeight}px`; d.frame = el.cloneNode(); d.frame.style.height = d.style.height; drop(el); el.replaceWith(d); inSight.observe(d);
}
function wake(d) { inSight.unobserve(d); d.replaceWith(d.frame); track(d.frame, 'html'); } // 틀은 대화에 끼울 때 새로 불러온다
// 내릴 것을 고른다: 오래 안 본 것 전부, 그리고 상한을 넘은 만큼 오래 안 본 순서로
function trim() {
  const now = Date.now();
  for (const [el, s] of [...LOADED]) { if (!el.isConnected) drop(el); else if (s.on || s.playing) s.at = now; else if (s.seen && now - s.at >= MEDIA.idle) sleep(el); }
  for (const kind of ['video', 'html']) {
    const all = [...LOADED].filter(([, s]) => s.kind === kind && s.seen), idle = all.filter(([, s]) => !s.on && !s.playing).sort((a, b) => a[1].at - b[1].at);
    for (const [el] of idle.slice(0, Math.max(0, all.length - MEDIA[kind]))) sleep(el);
  }
}
setInterval(() => { if (LOADED.size) trim(); }, 60e3);
document.addEventListener('click', e => { const f = e.target.closest('[data-medplay]')?.closest('.med'); if (f) mount(f); });
// 대화를 다시 그리면 재생 중이던 것도 빠진다. 같은 자리가 새로 생겼으면 옮겨 끼워 이어서 재생하고, 다른 채팅으로 갔으면 내린다
const medSeats = new MutationObserver(rs => {
  for (const r of rs) for (const n of r.addedNodes) if (n.nodeType === 1) for (const f of n.matches('iframe') ? [n] : n.querySelectorAll('.vis iframe')) if (f.closest('.vis')) track(f, 'html');
  for (const [el, s] of [...LOADED]) {
    if (el.isConnected) continue;
    const fig = s.kind === 'video' && [...document.querySelectorAll('.med:not(.on)')].find(f => f.dataset.med === s.key), playing = s.playing;
    if (!fig) { drop(el); continue; } seat(fig, el); if (playing) el.play().catch(() => {});
  }
});
for (const b of ['#log', '#agentBody']) medSeats.observe($(b), { childList: true, subtree: true });
