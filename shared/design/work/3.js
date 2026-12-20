// 3안: 내 답을 기다리는 일을 하나씩. 답하면 다음 프로젝트로 넘어간다
const ORDER = [...P].sort((a, b) => (RANK[top1(a)?.st] ?? 9) - (RANK[top1(b)?.st] ?? 9)).filter(p => p.talks.length);
let cur = ORDER[0].name;
document.body.innerHTML = '<header class="bar"><span class="logo">dugout</span><span class="q" id="sum"></span><button class="newcmd" type="button">새 지시 <kbd>⌘K</kbd></button></header><main class="mid" id="m"></main><nav class="rail" id="r"></nav>';
const next = () => { const i = ORDER.findIndex(p => p.name === cur), l = [...ORDER.slice(i + 1), ...ORDER.slice(0, i)].find(p => turn(top1(p))); return l?.name; };
go = v => { cur = v; draw(); scrollTo(0, 0); }; after = () => { if (!turn(top1(P.find(p => p.name === cur)))) cur = next() ?? cur; draw(); scrollTo(0, 0); };
var draw = () => { const n = ORDER.filter(p => turn(top1(p))).length, p = P.find(p => p.name === cur), t = top1(p), nx = next(); $('#sum').textContent = n ? `${n}개 남음` : '다 봤습니다';
  $('#m').innerHTML = `<h1>${p.name}</h1><div class="sub">${stw(t)}<span class="q" style="margin:0">${esc(t.title)} · ${t.who} · ${ago(t.at)}</span>${server(p)}</div><p class="q">내가 시킨 일: ${esc(t.ask)}</p><div class="text">${md(t.text)}</div>${turn(t) ? reply(t) : ''}${nx ? `<button type="button" class="skip" data-go="${nx}">나중에 하고 ${nx} 보기 →</button>` : ''}`;
  $('#r').innerHTML = ORDER.map(p => `<button type="button" data-go="${p.name}" aria-current="${cur === p.name}">${p.name}${stw(top1(p))}</button>`).join(''); };
draw();
