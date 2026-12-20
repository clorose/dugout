const $ = (s, r = document) => r.querySelector(s), esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = s => esc(s).split('\n\n').map(b => b.startsWith('- ') ? `<ul>${b.split('\n').map(l => `<li>${l.slice(2)}</li>`).join('')}</ul>` : `<p>${b}</p>`).join('');
const ago = m => m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`;
const talk = id => P.flatMap(p => p.talks).find(t => t.id === id), home = id => P.find(p => p.talks.some(t => t.id === id));
const top1 = p => [...p.talks].sort((a, b) => RANK[a.st] - RANK[b.st])[0];
const turn = t => t && (t.st === 'waiting' || t.st === 'merge'); // 내가 답할 차례
// 서버: 작은 글씨 한 줄. 켜져 있으면 주소, 꺼져 있으면 켜기
const server = p => `<div class="sv">${p.wait ? '서버 켜는 중…' : p.sv.some(s => s[2]) ? p.sv.filter(s => s[2]).map(s => `<a href="#" data-open>${p.sv.length > 1 ? s[0] + ' ' : ''}:${s[1]}</a>`).join('') + `<button type="button" data-off="${p.name}">끄기</button>` : `<button type="button" data-on="${p.name}">서버 켜기</button>`}</div>`;
const stw = t => `<span class="st ${t.st}">${WORD[t.st]}</span>`;
const DR = {};
const reply = (t, ph) => `<form class="rp" data-rp="${t.id}"><textarea rows="1" aria-label="답장" placeholder="${ph ?? '다음에 할 일 · Enter로 보내기'}">${esc(DR[t.id])}</textarea>${t.st === 'merge' ? `<button type="button" class="btn ghost" data-merge="${t.id}">머지</button>` : ''}<button class="btn" ${DR[t.id] ? '' : 'disabled'}>보내기</button></form>`;
const send = (id, text) => { const t = talk(id); Object.assign(t, { st: 'working', at: 0, ask: text, text: '방금 시킨 일을 하는 중입니다.' }); delete DR[id]; after(id); };
let after = () => draw();
document.addEventListener('input', e => { const f = e.target.closest('[data-rp]'); if (!f) return; DR[f.dataset.rp] = e.target.value; $('.btn:not(.ghost)', f).disabled = !e.target.value.trim(); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px'; });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches('.rp textarea')) { e.preventDefault(); e.target.form.requestSubmit(); } });
document.addEventListener('submit', e => { e.preventDefault(); const id = e.target.dataset.rp, v = DR[id]?.trim(); if (v) send(id, v); });
document.addEventListener('click', e => { const t = s => e.target.closest(s); let b;
  if (b = t('[data-on]')) { const p = P.find(p => p.name === b.dataset.on); p.wait = true; draw(); setTimeout(() => { p.wait = false; p.sv.forEach(s => { s[2] = 1; }); draw(); }, 1200); }
  else if (b = t('[data-off]')) { P.find(p => p.name === b.dataset.off).sv.forEach(s => { s[2] = 0; }); draw(); }
  else if (t('[data-open]')) e.preventDefault();
  else if (b = t('[data-merge]')) { Object.assign(talk(b.dataset.merge), { st: 'done', at: 0, text: 'main에 합쳤습니다.' }); after(b.dataset.merge); }
  else if (b = t('[data-go]')) go(b.dataset.go);
  else if (b = t('[data-back]')) { document.body.classList.remove('in'); } });
let go = () => {};
if (/dark/.test(location.hash)) document.documentElement.dataset.theme = 'dark'; else if (/light/.test(location.hash)) document.documentElement.dataset.theme = 'light';
