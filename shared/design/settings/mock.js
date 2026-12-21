// 시안용 가짜 데이터와 동작. 필드 이름은 실제 GET /api/setup, GET /api/models/<cli>와 같다
const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const m = (id, name = id) => ({ id, name });
const effort = (id, name) => ['low', 'medium', 'high'].map(e => m(`${id}-${e}`, `${name} (${e[0].toUpperCase() + e.slice(1)})`));
// 설치 방법은 회사가 실제로 내놓은 것만 넣는다 (2026-12-21 확인). GLM은 OpenCode로 돌아서 설치가 같다.
// 맨 앞이 추천: brew나 npm이 없어도 되는 방법
const OPENCODE = { curl: 'curl -fsSL https://opencode.ai/v2/install | bash', brew: 'brew install anomalyco/tap/opencode-v2', npm: 'npm i -g @opencode/cli@latest' };
const CLI = {
  claude: { label: 'Claude', install: { curl: 'curl -fsSL https://claude.ai/install.sh | bash', brew: 'brew install --cask claude-code', npm: 'npm install -g @anthropic-ai/claude-code@latest' }, loginCmd: 'claude auth login', models: [m('haiku', 'Claude Haiku'), m('sonnet', 'Claude Sonnet'), m('opus', 'Claude Opus'), m('fable', 'Claude Fable')] },
  codex: { label: 'Codex', install: { curl: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', brew: 'brew install --cask codex', npm: 'npm install -g @openai/codex' }, loginCmd: 'codex login', models: [m('gpt-6.3-astra', 'GPT-6.3-Astra'), m('gpt-6.2-sol', 'GPT-6.2-Sol'), m('gpt-6.1-terra', 'GPT-6.1 Terra'), m('gpt-6-luna', 'GPT-6-Luna')] },
  agy: { label: 'Antigravity', install: { curl: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', brew: 'brew install --cask antigravity-cli' }, loginCmd: 'agy login', models: [...effort('gemini-helium', 'Gemini Helium'), ...effort('gemini-4-hydrogen', 'Gemini Hydrogen'), ...effort('gemini-4-neon', 'Gemini Neon'), ...effort('gemini-4-carbon', 'Gemini Carbon')] },
  glm: { label: 'GLM', install: OPENCODE, loginCmd: 'opencode auth login', models: [m('zai-coding-plan/glm-5.4', 'GLM-5.4'), m('zai-coding-plan/glm-5.3', 'GLM-5.3'), m('zai-coding-plan/glm-5.3-flash', 'GLM-5.3-Flash')], note: 'GLM은 OpenCode에서 Z.AI Coding Plan으로 로그인해 씁니다.' },
  opencode: { label: 'OpenCode', install: OPENCODE, loginCmd: 'opencode auth login', models: [m('opencode/big-pickle'), m('opencode/iceman-free'), m('opencode/flint-v1.1-free')] },
};
const FN = [
  ['briefing', '브리핑', '안 읽은 답을 한 줄로 요약하고 답장 초안을 씁니다.'],
  ['split', '지시 나누기', '허들에 번호 없이 쓴 지시를 프로젝트별로 나눕니다.'],
  ['roles', '토론 역할 정하기', '토론을 시작하기 전에 참가자마다 할 일을 정합니다.'],
  ['manager', '자율 감독', '입력을 기다리는 대화를 읽고 어떻게 답할지 판단합니다.'],
];
const on = 'yes', off = 'no', gone = null, dunno = 'unknown'; // gone = 설치되지 않음
const SCENES = {
  settings: ['설정: 평소', { claude: on, codex: on, agy: on, glm: gone, opencode: gone }, ['claude:haiku', 'claude:sonnet', 'codex:gpt-6-luna', 'agy:gemini-helium-low'], 'claude:sonnet', { briefing: 'codex:gpt-6-luna', split: 'claude:haiku' }],
  relogin: ['설정: 로그인 풀림', { claude: on, codex: off, agy: dunno, glm: gone, opencode: gone }, ['claude:haiku', 'claude:sonnet', 'codex:gpt-6-luna', 'agy:gemini-helium-low'], 'claude:sonnet', { briefing: 'codex:gpt-6-luna', split: 'claude:haiku' }],
  many: ['설정: 모델 1,200개', { claude: on, codex: gone, agy: gone, glm: on, opencode: on }, ['claude:sonnet', 'glm:zai-coding-plan/glm-5.4'], 'claude:sonnet', {}],
  'first-none': ['첫 실행: 아무것도 없음', { claude: gone, codex: gone, agy: gone, glm: gone, opencode: gone }, [], null, {}],
  'first-some': ['첫 실행: 일부 연결', { claude: off, codex: on, agy: gone, glm: gone, opencode: gone }, [], null, {}],
};
const MANY = Array.from({ length: 1200 }, (_, i) => m(`provider-${String(i % 24 + 1).padStart(2, '0')}/model-${String(i + 1).padStart(4, '0')}`));
const TABS = [['models', '내 모델'], ['fns', '기능별 모델'], ['look', '화면'], ['arch', '대화 저장']];

let scene, st, mine, base, fns, tab = 'models', open = new Set(), q = {}, how = {}, arm = null, first = false;
const modelsOf = c => scene === 'many' && c === 'opencode' ? MANY : CLI[c].models;
const split = k => { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; };
const nameOf = k => { const [c, id] = split(k); return modelsOf(c).find(x => x.id === id)?.name ?? id; };
const fullName = k => { const [c] = split(k), n = nameOf(k); return n.startsWith(CLI[c].label) ? n : `${CLI[c].label} · ${n}`; };
const usable = c => st[c] === on || st[c] === dunno;
const usedBy = k => [...(base === k ? ['기본 모델'] : []), ...FN.filter(([f]) => fns[f] === k).map(x => x[1])];
const face = c => `<div class="av sm" style="background:url(../../../discord/avatars/${c}.png) center/cover"></div>`;
const STATE = { yes: ['yes', '연결됨'], no: ['no', '로그인 필요'], unknown: ['', '로그인 상태를 확인하지 못함'], null: ['off', '설치되지 않음'] };

function add(k) { if (!mine.includes(k)) mine.push(k); base ??= k; }
function drop(k) { mine = mine.filter(x => x !== k); for (const f in fns) if (fns[f] === k) delete fns[f]; if (base === k) base = mine[0] ?? null; }
const command = cmd => `<div class="cmdline"><code tabindex="0">${esc(cmd)}</code><button type="button" class="btn ghost sm" data-copy="${esc(cmd)}">복사</button></div>`;
const howOf = c => how[c] ?? Object.keys(CLI[c].install)[0];
const ways = c => `<div class="seg how" role="group" aria-label="${CLI[c].label} 설치 방법">${Object.keys(CLI[c].install).map((w, i) => `<button type="button" data-how="${c}:${w}" class="${w === howOf(c) ? 'on' : ''}" aria-pressed="${w === howOf(c)}">${w}${i ? '' : '<small><i aria-hidden="true">★</i> 추천</small>'}</button>`).join('')}</div>`;
function picks(c) {
  const all = modelsOf(c), s = (q[c] ?? '').trim(), l = s ? all.filter(x => `${x.name} ${x.id}`.toLowerCase().includes(s.toLowerCase())) : all;
  return { n: s ? `${l.length.toLocaleString()} / ${all.length.toLocaleString()}개` : `${all.length.toLocaleString()}개`,
    html: l.map(x => `<label><input type="checkbox" data-m="${esc(`${c}:${x.id}`)}"${mine.includes(`${c}:${x.id}`) ? ' checked' : ''}><span class="nm">${esc(x.name)}</span>${x.name === x.id ? '' : `<code>${esc(x.id)}</code>`}</label>`).join('')
      + (s && !all.some(x => x.id === s) ? `<button type="button" class="pick-add" data-add="${esc(`${c}:${s}`)}">목록에 없는 모델 ‘${esc(s)}’ 추가</button>` : '') };
}
function ai(c) {
  const [cls, word] = STATE[st[c]], reg = mine.filter(k => split(k)[0] === c), isOpen = open.has(c), p = isOpen && usable(c) && picks(c);
  const list = reg.map(k => { const u = usedBy(k), a = arm === k; return `<li class="${a ? 'arm' : ''}"><span class="nm">${esc(nameOf(k))}</span><span class="use">${a ? esc(afterDrop(k)) : esc(u.join(', '))}</span><button type="button" class="rm${a ? ' armed' : ''}" data-rm="${esc(k)}" aria-label="${esc(nameOf(k))} 빼기">${a ? '한 번 더 눌러 빼기' : '빼기'}</button></li>`; }).join('');
  return `<section class="ai" data-c="${c}"><div class="ai-h">${face(c)}<b>${CLI[c].label}</b><span class="ai-st ${cls}"><i></i>${word}</span>${usable(c) ? `<button type="button" class="btn ghost sm" data-pick="${c}" aria-expanded="${isOpen}">${isOpen ? '접기' : '모델 추가'}</button>` : ''}${st[c] === gone ? ways(c) : ''}</div><div class="ai-b">`
    + (CLI[c].note && st[c] !== on ? `<p class="ai-note">${CLI[c].note}</p>` : '') + (st[c] === gone ? command(CLI[c].install[howOf(c)]) : st[c] === on ? '' : command(CLI[c].loginCmd))
    + (list && !(first && isOpen) ? `<ul class="mdls">${list}</ul>` : usable(c) && !isOpen ? '<p class="ai-none">등록한 모델이 없습니다.</p>' : '')
    + (p ? `<div class="pick"><div class="pick-q"><input type="search" data-q="${c}" value="${esc(q[c])}" placeholder="모델 검색 또는 이름 직접 입력" aria-label="${CLI[c].label} 모델 검색" autocomplete="off" spellcheck="false"><span data-n>${p.n}</span></div><div class="pick-l">${p.html}</div></div>` : '')
    + '</div></section>';
}
const afterDrop = k => { const f = usedBy(k).filter(x => x !== '기본 모델'), next = mine.find(x => x !== k); return base === k ? (next ? `빼면 기본 모델이 바뀝니다: ${fullName(next)}` : '빼면 등록한 모델이 없습니다') : `빼면 ${f.join(', ')}에 기본 모델을 씁니다`; };
const order = () => Object.keys(CLI).sort((a, b) => (st[a] === gone) - (st[b] === gone));
const opts = (sel, follow) => (follow ? `<option value="">기본 모델 (${esc(fullName(base))})</option>` : '') + Object.keys(CLI).map(c => { const l = mine.filter(k => split(k)[0] === c); return l.length ? `<optgroup label="${CLI[c].label}">${l.map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(nameOf(k))}</option>`).join('')}</optgroup>` : ''; }).join('');
const warn = k => { const c = k && split(k)[0]; return c && !usable(c) ? `<p class="fn-warn">${CLI[c].label}에 로그인해야 쓸 수 있습니다. <button type="button" data-tab="models">로그인 방법 보기</button></p>` : ''; };

const PANE = {
  models: () => `<div class="set-top"><p class="set-lead">duggle에서 쓸 모델을 등록합니다. 등록한 모델만 기능별 모델과 새 채널에 나옵니다.</p><button type="button" class="btn ghost sm" data-recheck>다시 확인</button></div>${order().map(ai).join('')}`,
  fns: () => !mine.length ? '<p class="set-lead">등록한 모델이 없습니다. 내 모델에서 먼저 등록하세요.</p><button type="button" class="btn sm" data-tab="models">모델 등록하기</button>'
    : `<div class="fn base"><label for="fbase"><b>기본 모델</b><span>따로 고르지 않은 기능은 모두 이 모델을 씁니다.</span></label><select class="set-sel" id="fbase" data-base>${opts(base)}</select>${warn(base)}</div>`
      + FN.map(([f, n, d]) => `<div class="fn"><label for="f-${f}"><b>${n}</b><span>${d}</span></label><select class="set-sel" id="f-${f}" data-fn="${f}">${opts(fns[f], true)}</select>${warn(fns[f])}</div>`).join(''),
  look: () => `<div class="set-row"><b id="lbL">언어</b><select class="set-sel" aria-labelledby="lbL"><option>자동</option><option selected>한국어</option><option>English</option><option>日本語</option><option>简体中文</option></select></div><div class="set-row"><b id="lbT">테마</b><div class="theme" role="group" aria-labelledby="lbT">${[['system', '시스템'], ['light', '라이트'], ['dark', '다크']].map(([v, n]) => `<button type="button" data-theme-to="${v}" aria-pressed="${theme === v}">${n}</button>`).join('')}</div></div>`,
  arch: () => `<form id="archForm"><label class="ck"><input type="checkbox"><span><b>대화를 저장합니다</b><span>시킨 말과 AI의 답만 남깁니다. AI가 읽은 파일과 명령 결과는 저장하지 않습니다.</span></span></label><fieldset><legend>저장할 곳</legend><label class="ck"><input type="radio" name="kind" checked><span><b>이 컴퓨터의 파일</b><span>따로 준비할 것이 없습니다 (SQLite, ~/.duggle/archive.db).</span></span></label><label class="ck"><input type="radio" name="kind"><span><b>내 PostgreSQL</b><span>쓰고 있는 DB에 dugout_로 시작하는 표를 만들어 저장합니다.</span></span></label></fieldset><ul><li>비밀번호나 키처럼 생긴 글자는 가리지만, 전부 찾아내지는 못합니다.</li><li>저장할 곳을 바꿔도 이미 저장한 대화는 옮기지 않습니다.</li><li>저장한 대화를 지우면 되돌릴 수 없습니다.</li></ul><div class="afoot"><button type="button" class="btn sm">저장</button></div></form>`,
};
let theme = 'light';
function render() {
  const bad = Object.keys(CLI).filter(c => st[c] === off && mine.some(k => split(k)[0] === c));
  $('#setAlert').hidden = !bad.length; $('#setAlert').textContent = '로그인 필요';
  $('.set-tabs').innerHTML = TABS.map(([t, n]) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${t === tab}">${n}</button>`).join('');
  const box = first ? $('#firstView') : $('#setBody'), top = box.scrollTop, lists = Object.fromEntries([...box.querySelectorAll('.ai')].map(e => [e.dataset.c, e.querySelector('.pick-l')?.scrollTop ?? 0]));
  if (first) {
    const ready = Object.keys(CLI).some(usable);
    box.innerHTML = `<div class="first"><h1 id="firstH">${ready ? '쓸 모델을 고르세요' : 'AI를 먼저 연결하세요'}</h1><div class="set-top"><p class="set-lead">${ready ? 'duggle은 이 컴퓨터에 설치된 AI를 불러서 씁니다. 모델은 하나만 골라도 되고, 나중에 설정에서 바꿀 수 있습니다.' : 'duggle은 이 컴퓨터에 설치된 AI를 불러서 씁니다. 아래에서 하나만 골라, duggle이 켜진 컴퓨터의 터미널에서 명령을 실행하세요. 이 화면으로 돌아오면 자동으로 다시 확인합니다.'}</p><button type="button" class="btn ghost sm" data-recheck>다시 확인</button></div>${order().sort((a, b) => usable(b) - usable(a)).map(ai).join('')}<div class="first-foot"><span>${mine.length ? `고른 모델 ${mine.length}개` : ready ? '모델을 하나 이상 고르면 시작할 수 있습니다.' : 'AI를 연결하면 모델을 고를 수 있습니다.'}</span>${mine.length ? '' : '<button type="button" class="btn ghost" data-start>건너뛰기</button>'}<button type="button" class="btn" data-start${mine.length ? '' : ' disabled'}>시작하기</button></div></div>`;
  } else box.innerHTML = PANE[tab]();
  box.scrollTop = top;
  for (const e of box.querySelectorAll('.ai')) { const l = e.querySelector('.pick-l'); if (l) l.scrollTop = lists[e.dataset.c] ?? 0; }
}
function openSet() { $('#setDlg').showModal(); $('#setBody').focus(); } // 여는 순간 '닫기'에 초점 테두리가 생기지 않게
function go(id) {
  scene = SCENES[id] ? id : 'settings'; const [, s, l, b, f] = SCENES[scene];
  st = { ...s }; mine = [...l]; base = b; fns = { ...f }; q = {}; arm = null; first = scene.startsWith('first');
  open = new Set(first ? Object.keys(CLI).filter(usable) : scene === 'many' ? ['opencode'] : []);
  $('#firstView').hidden = !first; $('#hqView').hidden = first; $('#scene').value = scene; $('#side').classList.toggle('mock-first', first);
  sides(); render();
  if (first) $('#setDlg').close(); else if (!$('#setDlg').open) openSet();
}
// 다시 확인: 시안에서는 한 번 누를 때마다 맨 위의 연결 안 된 AI가 한 단계 나아간다 (설치 → 로그인 → 연결됨)
function recheck() { const c = Object.keys(CLI).find(x => st[x] === off) ?? Object.keys(CLI).find(x => st[x] === gone); if (!c) return; st[c] = st[c] === gone ? off : on; if (first && st[c] === on) open.add(c); render(); }
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) { if (arm) { arm = null; render(); } return; }
  const d = b.dataset;
  if (d.rm) { if (usedBy(d.rm).length && arm !== d.rm) arm = d.rm; else { drop(d.rm); arm = null; } return render(); }
  arm = null;
  if (d.tab) { tab = d.tab; render(); $('#setBody').scrollTop = 0; $(`.set-tabs [data-tab="${tab}"]`).focus(); }
  else if (d.how) { const [c, w] = split(d.how); how[c] = w; render(); (first ? $('#firstView') : $('#setBody')).querySelector(`[data-how="${d.how}"]`).focus(); }
  else if (d.pick) { open.has(d.pick) ? open.delete(d.pick) : open.add(d.pick); q[d.pick] = ''; render(); (first ? $('#firstView') : $('#setBody')).querySelector(`[data-q="${d.pick}"]`)?.focus(); }
  else if (d.add) { add(d.add); const [c] = split(d.add); q[c] = ''; open.delete(c); render(); }
  else if (d.copy) { navigator.clipboard?.writeText(d.copy).catch(() => {}); b.textContent = '복사됨'; setTimeout(() => { b.textContent = '복사'; }, 1400); }
  else if ('recheck' in d) recheck();
  else if (d.themeTo) { theme = d.themeTo; document.documentElement.dataset.theme = theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme; render(); }
  else if ('start' in d) { first = false; $('#firstView').hidden = true; $('#hqView').hidden = false; sides(true); }
  else if (b.id === 'setBtn') { if (first) { first = false; tab = 'models'; $('#setDlg').addEventListener('close', () => { first = true; render(); }, { once: true }); } render(); openSet(); }
  else if (b.id === 'setClose') $('#setDlg').close();
  else if (b.id === 'hqBack') document.body.dataset.screen = 'nav';
});
document.addEventListener('change', e => {
  const d = e.target.dataset;
  if (d.m) { e.target.checked ? add(d.m) : drop(d.m); render(); (first ? $('#firstView') : $('#setBody')).querySelector(`[data-m="${CSS.escape(d.m)}"]`)?.focus({ preventScroll: true }); }
  else if ('base' in d) { base = e.target.value; render(); $('#fbase').focus(); }
  else if (d.fn) { if (e.target.value) fns[d.fn] = e.target.value; else delete fns[d.fn]; render(); $(`#f-${d.fn}`).focus(); }
  else if (e.target.id === 'scene') location.hash = e.target.value;
});
document.addEventListener('input', e => { const c = e.target.dataset.q; if (!c) return; q[c] = e.target.value; const p = picks(c), box = e.target.closest('.pick'); box.querySelector('[data-n]').textContent = p.n; box.querySelector('.pick-l').innerHTML = p.html; });
$('.set-tabs').addEventListener('keydown', e => { const i = TABS.findIndex(x => x[0] === tab), n = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!n) return; e.preventDefault(); tab = TABS[(i + n + TABS.length) % TABS.length][0]; render(); $(`.set-tabs [data-tab="${tab}"]`).focus(); });

// 뒤에 보이는 첫 화면 (지어낸 프로젝트)
const PROJ = [['acme-web', 'codex', '대시보드 가상 스크롤 최적화', '가상 리스트로 바꿔 DOM 노드를 40개 아래로 유지했습니다. 필터를 바꾸면 스크롤을 맨 위로 올릴까요?', '8분 전'], ['billing-api', 'claude', '결제 웹훅 재시도', '4xx 응답이면 바로 실패하게 고치고 회귀 테스트를 추가했습니다. 머지할까요?', '1분 전'], ['docs-site', 'claude', '설치 가이드 정리', '설치 명령과 환경 변수 설명을 정리했습니다.', '41분 전']];
function sides(empty = false) {
  const none = first || empty;
  $('#navs').innerHTML = [['허들', none ? 0 : 3], ['입력 대기', none ? 0 : 2], ['일하는 중', 0], ['열린 세션', none ? 0 : 3], ['토론', 0], ['최근', none ? 0 : 5]].map(([n, c], i) => `<button type="button" class="fl"${i || first ? '' : ' aria-current="true"'}><span class="dot ${['recent', 'waiting', 'working', 'recent', 'recent', 'recent'][i]}"></span><span class="tx">${n}</span><span class="c">${c}</span></button>`).join('');
  $('#projs').innerHTML = none ? '' : PROJ.map(p => `<button type="button" class="fl"><span class="pj">${p[0][0]}</span><span class="tx">${p[0]}</span></button>`).join('');
  $('#hqSum').textContent = none ? '' : '확인할 프로젝트 2개';
  $('#hqRows').innerHTML = none ? '<div class="none"><b>아직 프로젝트가 없습니다</b>왼쪽에서 프로젝트를 추가하거나 새 채널을 만드세요.</div>' : PROJ.map((p, i) => `<div class="hq"><button type="button" class="no">${i + 1}</button><div><div class="hd"><button type="button">${p[0]}</button></div><button type="button" class="hqt"><span class="a"><span class="fc">${face(p[1])}</span><span class="t">${p[2]}</span><span class="tm">${p[4]}</span></span><span class="b">${p[3]}</span></button></div></div>`).join('');
}
$('#scene').innerHTML = Object.entries(SCENES).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('');
// 주소: #장면/칸  (예: #relogin/fns). ?shot이면 장면 바꾸기를 숨기고, ?dark면 다크 테마
const read = () => { const [s, t] = location.hash.slice(1).split('/'); tab = TABS.some(x => x[0] === t) ? t : 'models'; go(s); };
const ps = new URLSearchParams(location.search); $('#mockBar').hidden = ps.has('shot'); if (ps.has('dark')) { theme = 'dark'; document.documentElement.dataset.theme = 'dark'; }
addEventListener('hashchange', read); read();
