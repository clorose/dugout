// 레포마다 그 안에서 도는 것(Claude 대화, 서버)을 한 목록에. 답을 기다리는 대화는 펼쳐 둔다
const BY = { 'shop-web': ['Claude', 120], blog: [], 'api-server': ['내', 41] }; P[1].sv[0][2] = 1;
const ORDER = [...P].sort((a, b) => (RANK[top1(a)?.st] ?? 9) - (RANK[top1(b)?.st] ?? 9)), OPEN = new Set(P.flatMap(p => p.talks).filter(turn).map(t => t.id));
document.body.innerHTML = `<header class="bar"><span class="logo">dugout</span><span class="q" id="sum"></span><button class="newcmd" type="button">새 지시 <kbd>⌘K</kbd></button></header><main class="wrap" id="w"></main>`;
const row = (id, dot, who, title, end, body, dim) => `<div class="row ${dim ? 'dim' : ''}"><div class="hd" data-x="${id}" role="button" tabindex="0" aria-expanded="${OPEN.has(id)}"><i class="${dot}"></i><b>${who}</b><span class="tt">${title}</span><span class="end">${end}</span></div>${OPEN.has(id) ? `<div class="bd">${body}</div>` : ''}</div>`;
const chat = t => row(t.id, t.st, t.who, esc(t.title), `<span class="ag">${ago(t.at)}</span>${stw(t)}`, `<div class="text">${md(t.text)}</div>${reply(t)}`, t.st === 'done');
const span = m => m < 1 ? '방금 켬' : m < 60 ? `${m}분째` : `${Math.round(m / 60)}시간째`;
const serv = (p, s) => { const k = `${p.name}/${s[0]}`, by = s[3] ? ['내', 0] : BY[p.name] ?? [], w = p.w === s[0];
  return row(k, w ? 'working' : s[2] ? 'on' : 'off', s[0], s[2] ? `<a href="#" data-open>localhost:${s[1]}</a><small>${by[0] === '내' ? '내가 켬' : by[0] + '가 켬'} · ${span(by[1])}</small>` : w ? '켜는 중…' : '서버 꺼짐',
    w ? '' : s[2] ? `<button type="button" class="lk" data-sv="${k}">끄기</button>` : `<button type="button" class="lk" data-sv="${k}">켜기</button>`,
    `<pre>${s[2] ? `$ pnpm dev\n\n  ready in 412 ms\n  Local:   http://localhost:${s[1]}/` : '꺼져 있어서 로그가 없습니다.'}</pre>`, !s[2]); };
var draw = () => { const n = P.flatMap(p => p.talks).filter(turn).length; $('#sum').textContent = n ? `내 답을 기다리는 일 ${n}개` : '기다리는 일이 없습니다';
  $('#w').innerHTML = ORDER.map(p => `<section class="p"><h2>${p.name}</h2><div>${p.talks.map(chat).join('')}${p.sv.map(s => serv(p, s)).join('')}</div></section>`).join(''); };
after = id => { OPEN.delete(id); draw(); };
document.addEventListener('click', e => { const b = e.target.closest('[data-sv]'), h = e.target.closest('[data-x]');
  if (b) { const [n, m] = b.dataset.sv.split('/'), p = P.find(p => p.name === n), s = p.sv.find(s => s[0] === m); if (s[2]) { s[2] = 0; draw(); } else { p.w = m; draw(); setTimeout(() => { p.w = 0; s[2] = 1; s[3] = 1; draw(); }, 1200); } }
  else if (h && !e.target.closest('a')) { const k = h.dataset.x; OPEN.has(k) ? OPEN.delete(k) : OPEN.add(k); draw(); } });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.hd')) { e.preventDefault(); e.target.click(); } });
draw();
