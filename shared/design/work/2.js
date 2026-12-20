// 2안: 메신저처럼. 왼쪽은 프로젝트와 마지막 답, 오른쪽은 그 프로젝트의 대화
let cur = 'blog', tab = null;
const ORDER = [...P].sort((a, b) => (RANK[top1(a)?.st] ?? 9) - (RANK[top1(b)?.st] ?? 9));
document.body.innerHTML = '<nav class="l"><header><span class="logo">dugout</span><button class="newcmd" type="button">새 지시 <kbd>⌘K</kbd></button></header><div id="l"></div></nav><main class="r" id="r"></main>';
go = v => { if (v.startsWith('t:')) tab = v.slice(2); else { cur = v; tab = null; document.body.classList.add('in'); } draw(); };
var draw = () => { $('#l').innerHTML = ORDER.map(p => { const t = top1(p); return `<button type="button" class="pj ${t && t.st !== 'done' ? '' : 'rest'}" data-go="${p.name}" aria-current="${cur === p.name}"><span class="h"><b>${p.name}</b>${t && t.st !== 'done' ? stw(t) : ''}</span><p>${t ? esc(t.text.split('\n')[0]) : '아직 시킨 일이 없습니다'}</p></button>`; }).join('');
  const p = P.find(p => p.name === cur), t = tab ? talk(tab) : top1(p);
  $('#r').innerHTML = `<header><button type="button" class="back" data-back aria-label="목록으로">‹</button><h1>${p.name}</h1>${server(p)}</header>${p.talks.length > 1 ? `<div class="tabs">${p.talks.map(x => `<button type="button" data-go="t:${x.id}" aria-current="${x === t}">${esc(x.title)}${x.st === 'done' ? '' : stw(x)}</button>`).join('')}</div>` : ''}
    <div class="c"><div>${t ? `<div class="me">${esc(t.ask)}</div><div class="who">${t.who} · ${ago(t.at)}</div><div class="text">${md(t.text)}</div>` : '<p class="q">아직 시킨 일이 없습니다. 아래에 할 일을 쓰면 AI가 시작합니다.</p>'}</div></div>${t ? reply(t) : reply({ id: 'x', st: '' }, '할 일 · Enter로 보내기')}`; };
draw();
