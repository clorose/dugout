// ---------- 왼쪽 메뉴 · 목록 ----------
// 서버가 주는 건 손댈 방(답 기다림 · 머지 대기 · 일하는 중), 최근 방 몇 개, 열려 있는 Claude Code뿐이다. 나머지는 검색으로 찾는다
const ICON = {
  grow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>',
  talk: '<svg class="ki" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4H5a2 2 0 0 0-2 2v10l3.5-3H14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><path d="M19.5 9a1.5 1.5 0 0 1 1.5 1.5V20l-3.5-3H11"/></svg>',
  chat: '<svg class="ki" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.3-4.6A7.5 7.5 0 1 1 20 11.5z"/></svg>',
  // 서버 줄 앞: 백엔드는 서버, 화면은 모니터, 둘 다면 둘, 모르면 플러그
  role: (role, on) => { const back = /백엔드/.test(role ?? ''), scr = /화면/.test(role ?? ''), svg = d => `<svg class="ki ${on ? 'on' : ''}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    return `<span class="rk">${back ? svg('<rect x="3" y="3" width="18" height="7.5" rx="2"/><rect x="3" y="13.5" width="18" height="7.5" rx="2"/><path d="M7 6.75h.01M7 17.25h.01"/>') : ''}${scr ? svg('<rect x="2" y="3.5" width="20" height="13.5" rx="2"/><path d="M8 21h8M12 17v4"/>') : ''}${back || scr ? '' : ICON.plug(on)}</span>`; },
  plug: on => `<svg class="ki ${on ? 'on' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/></svg>`,
  done: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  merge: '<svg class="i" viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M6 7c0 4 3.5 5 10 5"/></svg>',
  // 뒤판과 앞으로 젖힌 앞판
  folder: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.8V6.5A1.5 1.5 0 0 1 4.5 5h4.4l2.3 2.6h6.6a1.5 1.5 0 0 1 1.5 1.5v1.6M3 17.8l2.5-6a1.8 1.8 0 0 1 1.7-1.1h12.9a1.1 1.1 0 0 1 1 1.5l-2.3 5.6a1.9 1.9 0 0 1-1.8 1.2H4a1 1 0 0 1-1-1.2z"/></svg>',
  trash: '<svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M10 7V4.5h4V7M6 7l1 13h10l1-13"/></svg>',
  check: '<svg class="i" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  copy: '<svg class="i" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  quote: '<svg class="i" viewBox="0 0 24 24"><path d="M9 17l-5-5 5-5"/><path d="M4 12h11a5 5 0 0 1 5 5v2"/></svg>',
};
const dur = ts => { const m = Math.round((Date.now() - ts) / 6e4); return m < 1 ? tr('time.now') : m < 60 ? tr('time.min', { n: m }) : m < 1440 ? tr('time.hour', { n: Math.round(m / 60) }) : tr('time.day', { n: Math.round(m / 1440) }); };
let DASHDATA = null;
// 지금 보는 목록: 왼쪽 메뉴(FILTERS) 또는 프로젝트 이름
let FILTER = 'hq', PROJECT = null, picked = false;
// 오른쪽에 열린 것: 채널이면 current(방 ID), Orca 채팅이면 currentAgent
let currentAgent = null;
// 색 점은 상태(답 기다림·일하는 중), 아이콘은 종류(말풍선 = 세션, 플러그 = 서버)
// 왼쪽 메뉴 표시: 진행 중은 색 점(새 답이 있으면 빨강), 나머지는 색 없는 그림 (색은 상태와 태그만 뜻한다)
const NAV_ICON = {
  hq: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M9 9.5V20"/>',
  kept: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2"/><path d="M5 9v9a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9M10 13h4"/>',
  archive: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4.5V9H8"/><path d="M12 8v4.5l3 1.5"/>',
};
const markOf = (k, on) => NAV_ICON[k] ? `<svg class="ki" viewBox="0 0 24 24" aria-hidden="true">${NAV_ICON[k]}</svg>` : k === 'agents' ? ICON.chat : k === 'debates' ? ICON.talk : k === 'trash' ? ICON.trash : k === 'servers' ? ICON.plug(on) : `<span class="dot ${k}"></span>`;
const FILTERS = [['hq', 'nav.hq'], ['active', 'nav.active'], ['agents', 'nav.agents'], ['debates', 'nav.debates'], ['kept', 'nav.kept'], ['archive', 'nav.archive'], ['trash', 'nav.trash'], ['servers', 'nav.servers']];
const filterName = k => k.startsWith('tag-') ? tr('nav.tagSuffix', { name: TAG_WORD[k.slice(4)] }) : tr(FILTERS.find(f => f[0] === k)[1]);
const STATUS_WORD = new Proxy({}, { get: (_, k) => tr(`status.${k}`) });
// 채팅과 토론은 얼굴로 구분한다: 하나와 하는 대화는 얼굴 하나, 토론은 겹친 얼굴 둘(서로 다른 AI부터)과 이름표. 상태는 얼굴 귀퉁이의 점
const ST_ICON = {
  reply: '<path d="M6.5 4h11A3.5 3.5 0 0 1 21 7.5v6a3.5 3.5 0 0 1-3.5 3.5H12l-5 4v-4h-.5A3.5 3.5 0 0 1 3 13.5v-6A3.5 3.5 0 0 1 6.5 4z"/>', // 새 답은 속을 채운다 (waitPill의 fresh)
  ask: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.9.7c0 1.7-2.4 2.3-2.4 3.8M12 17.5h.01"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  merge: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M6 7c0 4 3.5 5 10 5"/>',
  go: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  box: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2"/><path d="M5 9v9a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9M10 13h4"/>',
};
const pill = ([word, cls, ico]) => word ? `<span class="pill-st ${cls} ${ico ?? ''}">${ico === 'work' ? '<i class="spin" aria-hidden="true"></i>' : ico === 'pack' ? '<i class="sqz" aria-hidden="true"></i>' : ico ? `<svg viewBox="0 0 24 24" aria-hidden="true">${ST_ICON[ico]}</svg>` : ''}${esc(word)}</span>` : '';
// 묻는지는 허들이 답 끝의 질문을 읽어 정한 것(t.ask)을 쓴다
let ASKED = { d: null, s: new Set() };
const asked = id => { if (ASKED.d !== DASHDATA) ASKED = { d: DASHDATA, s: new Set((DASHDATA?.hq ?? []).flatMap(r => r.talks.filter(t => t.ask).map(t => t.id))) }; return ASKED.s.has(id); };
// 답할 차례인 대화는 새 답이거나 대기 중이다. 허들, 진행 중, 프로젝트가 같은 말을 쓴다 (나누는 기준은 actGroupOf)
const waitPill = x => { const fresh = actGroupOf(x) === 'new'; return [tr(fresh ? 'wait.new' : 'wait.rest'), fresh ? 'waiting fresh' : 'waiting', 'reply']; };
// 프로젝트 화면의 줄에는 할 일이 있을 때만 적는다. 읽고 둔 답은 시각만 보인다
const rowPill = x => { const st = stateOf(x), bg = isBg(x); return (st[2] === 'reply' && (bg || inProject() && !isNew(x) && x.status !== 'working') ? '' : pill(st)) + (bg ? bgPill() : ''); };
// 답은 끝났지만 뒤에서 명령이나 서브에이전트가 돈다: 일하는 중도, 다 끝난 것도 아니다
const isBg = x => !!x && x.status !== 'working' && (!!x.shell || x.state === 'shell');
const bgPill = () => `<span class="pill-st bg" title="${esc(tr('bg.running'))}"><i class="spin" aria-hidden="true"></i>${esc(tr('bg.badge'))}</span>`;
// 대화를 압축하는 중이라 답하고 있지 않다. 일하는 중과 색과 그림이 다르다
const isPacking = x => x.status === 'working' && !!x.packing && !x.asking;
// 줄의 상태 → [글, 색, 그림]. 답할 차례는 무엇을 기다리는지(물어봄·허락·머지·답)로 나눈다
const stateOf = x => x.archived === 'moved' ? [tr('status.moved'), 'moved', 'go'] : x.archived ? [tr('tag.gray'), 'kept', 'box']
  : isPacking(x) ? [tr('status.packing'), 'packing', 'pack']
  : x.source ? (x.status === 'working' ? [tr('status.working'), 'working', 'work'] : ['blocked', 'waiting'].includes(x.state) ? [tr('status.askYou'), 'waiting', 'ask'] : /* 허락인지 물음인지는 열린 세션이 알려 주지 않는다 */ x.wait ? asked(x.id) ? [tr('status.ask'), 'waiting', 'ask'] : waitPill(x) : ['', ''])
  : x.status === 'merge' ? [`${tr('act.take')} · ${x.files}`, 'merge', 'merge'] /* 토론에서 바꾼 파일. 1:1에서 합칠 것이 있는 것은 목록에 띄우지 않는다 (merge.js) */
  : x.asking ? ['choice', 'plan'].includes(x.asking) ? [tr('status.askYou'), 'waiting', 'ask'] : [tr('status.blocked'), 'waiting', 'lock'] // 골라 달라거나 계획을 봐 달라는 것과, 도구를 써도 되는지 묻는 것
  : x.status === 'working' ? [x.speaking && x.mode === 'debate' ? tr('status.turn', { name: x.speaking }) : tr('status.working'), 'working', 'work']
  : x.status === 'waiting' ? asked(x.id) ? [tr('status.ask'), 'waiting', 'ask'] : waitPill(x) : ['', ''];
const kindName = k => k === 'group' ? tr('new.modeGroup') : k === '토론' ? tr('new.modeDebate') : STYLE_KEY[k] ? tr(`style.${STYLE_KEY[k]}.title`) : k; // 서버의 토론 종류 이름(한국어 기준 값) → 고른 언어
const kindTag = k => k ? `<span class="kind">${esc(kindName(k))}</span>` : '';
// named: 옆에 이름을 글로 적지 않는 곳. 화면 낭독기가 로고 대신 읽는다
const face = (clis, dot, seed = null, named = false) => `<span class="fc ${clis.length > 1 ? 'duo' : ''}" ${named ? `role="img" aria-label="${esc(clis.map(c => AGENT_LABEL[c] ?? c).join(', '))}"` : 'aria-hidden="true"'}>${[...new Set(clis), ...clis.slice(1)].slice(0, Math.min(2, clis.length)).map(c => av(c, AGENT_LABEL[c] ?? c, '', clis.length === 1 ? seed : null)).join('')}${dot ? '<span class="dot"></span>' : ''}</span>`;
// 태그: 맥처럼 색 점. 회색 = 보관 (lib/tags.mjs). 2일 동안 답이 없어 저절로 보관된 것은 속이 빈 회색 점
const TAGS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'].map(c => [c, c]); // 색 이름은 언어 팩의 tag.<색>
const TAG_COLOR = Object.fromEntries(TAGS);
// 태그 이름: 기본은 색 이름, 사용자가 바꾼 이름이 있으면 그것 (lib/tags.mjs). 회색은 늘 보관
const tagWord = c => (c !== 'gray' && DASHDATA?.tagNames?.[c]) || tr(`tag.${c}`) || TAG_COLOR[c];
const TAG_WORD = new Proxy({}, { get: (_, c) => tagWord(c) });
const tagDot = x => x.tag ? `<span class="tg ${x.tag}" role="img" aria-label="${esc(tr('nav.tagSuffix', { name: TAG_WORD[x.tag] }))}" title="${esc(x.tag === 'gray' ? tr('tag.grayTitle') : TAG_WORD[x.tag])}"></span>`
  : x.archived === 'auto' ? `<span class="tg auto" role="img" aria-label="${esc(tr('nav.kept'))}" title="${esc(tr('tag.autoTitle', { n: TIMES().auto }))}"></span>` : '';
const membersWord = r => (r.members ?? []).map(m => m.label).join(' · ');

// 줄의 맨 아래 칸(제목 → 마지막 답 → 이것): 어디서 하는 대화인지(그 앱의 아이콘). Orca 아이콘은 공식 그림 그대로다 (discord/avatars/SOURCES.md)
const WH_SVG = d => `<svg class="wi" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const WH = {
  branch: WH_SVG('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 4-4 4.5-7 5s-5 1.5-5 3"/>'),
  agent: WH_SVG('<circle cx="6" cy="6" r="2.5"/><rect x="13" y="8.5" width="8" height="5" rx="1.5"/><rect x="13" y="16" width="8" height="5" rx="1.5"/><path d="M6 8.5v8a2 2 0 002 2h5M6 11h7"/>'),
  term: WH_SVG('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15H16"/>'),
  lycao: () => `<img class="wi" src="${document.querySelector('link[rel="icon"]').href}" alt="lycao">`,
  orca: () => `<img class="wi app" src="${apiUrl('/avatars/orca.png')}" alt="Orca">`,
};
const whItem = (icon, text, cls = '') => `<span class="w ${cls}">${icon}${text ? `<span>${esc(text)}</span>` : ''}</span>`;
// 브랜치는 기본 브랜치(main)도 적는다. 지금 기본 브랜치에서 일하는 대화는 브랜치 모양 대신 M을 붙인다 (서버의 lib/branch.mjs가 정한다. 토론은 파일을 고치지 않아서 붙이지 않는다). 프로젝트 이름과 같으면 적지 않는다. 폴더 위치는 마우스를 올리면 나온다
const brOf = x => x.branch && x.branch !== x.projectName ? x.branch : '';
const inMain = x => !!x.main && x.mode !== 'debate';
const brItem = x => x.gone ? whItem('', tr('row.gone'), 'gone') : inMain(x) ? whItem(`<b class="wm" role="img" aria-label="${esc(tr('row.main', { base: x.branch }))}" title="${esc(tr('row.main', { base: x.branch }))}">M</b>`, brOf(x), 'br main') : brOf(x) ? whItem(WH.branch, brOf(x), 'br') : '';
// 기본 브랜치에 아직 안 합친 커밋 수(↑)와 기본 브랜치보다 뒤처진 커밋 수(↓) (lib/branch.mjs의 gapOf)
const lateItem = x => {
  const autoAll = x.canPull && TIMES().pull === 1;
  const b = x.behind && (!autoAll || x.pullStuck)
    ? `<span class="behind${x.pullStuck ? ' conflict' : ''}" title="${esc(tr('row.behindTip', x.behind))}">${esc(x.pullStuck ? tr('row.pullStuck') : tr('row.behindShort', x.behind))}</span>`
    : '';
  const l = [x.ahead && `<span class="ahead" title="${esc(tr('row.aheadTip', x.ahead))}">${esc(tr('row.ahead', x.ahead))}</span>`, b].filter(Boolean);
  return l.length ? `<span class="late">${l.join('')}</span>` : '';
};
const placeOf = x => [x.at ?? x.project, x.branch].filter(Boolean).join(' · ');
const whLine = (x, ...items) => !items.some(Boolean) ? '' : `<div class="wh"${placeOf(x) ? ` title="${esc(placeOf(x))}"` : ''}>${items.join('')}</div>`;
const inActive = () => FILTER === 'active' && !PROJECT && !searchQ;
const pjOf = x => !inProject() && !inHq() && x.projectName ? `<b class="pjt">${esc(x.projectName)}</b>` : '';
const inProject = () => !!PROJECT && !searchQ; // 프로젝트가 섞인 목록은 이름을 제목 앞에 두고, 프로젝트 화면에서는 줄마다 프로젝트 이름을 되풀이하지 않는다
const rowSeed = id => inProject() || AV_VARS[id] != null ? id : null; // 테두리 색을 둘 줄인가 (core.js)
// 미리보기 앞의 말. AI가 하나면 로고가 있으니 이름은 빼고, 하려는 일(허락)일 때만 적는다. 내가 한 말은 일하는 중일 때만 나와서 표시가 필요 없다. 토론은 누가 말했는지 알아야 한다
const said = x => { const l = x.reply?.label; return l && (x.source ? l !== AGENT_LABEL[x.agent] : x.mode !== 'solo' || !(x.members ?? []).some(m => m.label === l)) ? `<b>${esc(l)}</b> ` : ''; };
function dashRow(r) {
  const tm = r.status === 'working' ? `${r.since ? dur(r.since) : tr('status.working')}` : ago(r.reply?.ts ?? r.mtime);
  const st = rowPill(r);
  const line2 = r.reply?.text ? `<div class="l2">${said(r)}${esc(r.reply.text)}</div>` : '';
  return `<div class="dr ${r.archived ? 'kept' : r.status} ${isPacking(r) ? 'packing' : ''} ${isNew(r) ? 'unseen' : ''} ${r.id === current ? 'sel' : ''}" data-id="${esc(r.id)}" title="${esc(r.title)}" role="link" tabindex="0">${face((r.members ?? []).map(m => m.cli), isNew(r) || ['merge', 'working'].includes(r.status), r.mode === 'solo' ? rowSeed(r.id) : null, r.mode === 'solo')}
    <div class="l0">${rowNo(r.id)}<span class="tt">${PINNED.has(r.id) ? PIN_SVG() : ''}${tagDot(r)}${kindTag(r.kind)}${pjOf(r)}${esc(r.title)}</span>${st}<span class="tm">${tm}</span></div>
    ${line2}${whLine(r, r.host ? whItem(WH.lycao(), `${r.host} · ${tr('new.modeSolo')}`) : whItem(WH.lycao(), r.mode === 'solo' ? tr('new.modeSolo') : r.mode === 'group' ? tr('new.modeGroup') : membersWord(r)), ...(r.mode === 'group' ? [] : [brItem(r), lateItem(r)]))}</div>`;
}
// 열린 세션 줄: Orca 채팅·터미널, tmux 칸, 그 밖의 Claude Code 세션. 눌러서 대화 전체를 보고, 답장할 수 있는 곳(Orca·tmux)이면 그 창에 답한다
const AGENT_LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', glm: 'GLM' };
const whereOf = x => [appOf(x), brOf(x)].filter(Boolean).join(' · ');
const appOf = x => x.source === 'peer' ? `${x.host} · ${x.via === 'orca' ? 'Orca' : AGENT_LABEL[x.agent] ?? x.agent}${x.canReply ? '' : ` · ${tr('common.readOnly')}`}`
  : x.source === 'tmux' || x.source === 'pty' ? `${x.source === 'pty' ? 'lycao' : 'tmux'} · ${AGENT_LABEL[x.agent] ?? x.agent}`
  : x.source === 'orca' ? `${x.kind === 'terminal' ? tr('src.orcaTerm') : tr('src.orcaChat')}`
  : x.term ? `${x.term === 'iterm' ? 'iTerm2' : 'Terminal'} · ${AGENT_LABEL[x.agent] ?? x.agent}` : `${x.where ?? 'Terminal'} · ${tr('common.readOnly')}`;
// lycao로 이전한 대화가 간 채팅을 부르는 말. 번호가 없으면 'lycao 채팅'
const movedChat = x => noOf(x.movedTo) ? tr('moved.no', { n: noOf(x.movedTo) }) : tr('moved.chat');
function sessionRow(x) {
  // Orca는 일을 시작한 시각을 주지 않아서(갱신 시각만 준다) 일하는 중에는 시간을 안 붙인다
  const tm = x.status === 'working' ? (['claude', 'term'].includes(x.source) && x.since ? dur(x.since) : '') : [x.since ? ago(x.since) : ''].filter(Boolean).join(' · ');
  const need = x.wait && !x.archived;
  return `<div class="dr ${x.status === 'working' ? 'working' : need ? 'waiting' : 'idle'} ${isPacking(x) ? 'packing' : ''} ${isNew(x) ? 'unseen' : ''} ${x.id === currentAgent ? 'sel' : ''}" data-agent="${esc(x.id)}" role="link" tabindex="0">${face([x.agent], x.status === 'working' || isNew(x), rowSeed(x.id), true)}
    <div class="l0">${rowNo(x.id)}<span class="tt">${PINNED.has(x.id) ? PIN_SVG() : ''}${tagDot(x)}${pjOf(x)}${esc(x.title ?? tr('common.untitled'))}</span>${rowPill(x)}<span class="tm">${esc(tm)}</span></div>
    ${x.archived === 'moved' ? `<div class="l2"><b>${esc(tr('moved.row', { chat: movedChat(x) }))}</b></div>` : x.reply?.text ? `<div class="l2">${said(x)}${esc(x.reply.text)}</div>` : ''}
    ${whLine(x, whereItems(x), brItem(x), lateItem(x))}</div>`;
}
// 숨긴 채팅: 열린 세션 맨 아래에 늘 접어 둔다. 펼친 것은 저장하지 않고, 다른 화면에 갔다 오면 다시 접힌다
let hidOpen = false;
const leftWords = w => [w.gone ? tr('wt.gone') : w.files && tr('wt.files', { n: w.files }), w.commits && tr('wt.commits', { n: w.commits, base: w.base })].filter(Boolean).join(' · '); // 폴더에 남은 것
const hiddenRow = x => `<div class="dr idle" title="${esc(x.title ?? '')}">${face(x.members?.map(m => m.cli) ?? [x.agent], false, rowSeed(x.id), true)}
    <div class="l0"><span class="tt">${pjOf(x)}${esc(x.title ?? tr('common.untitled'))}</span><button type="button" class="btn ghost sm" data-unhide="${esc(x.id)}">${esc(tr('act.unhide'))}</button></div>${x.left ? `<div class="kept-left">${esc(leftWords(x.left))}</div>` : ''}</div>`;
const hiddenHtml = (l = []) => l.length ? `<section class="dsec stale hid${hidOpen ? '' : ' folded'}"><h3><button type="button" class="sectog" data-hidden aria-expanded="${hidOpen}">${CHV}<span>${esc(tr('list.hidden'))} · ${l.length}</span></button></h3>${hidOpen ? l.map(hiddenRow).join('') : ''}</section>` : '';
// 목록 줄에 넣을 것. 앱 아이콘이 있는 곳은 이름 대신 아이콘을 쓴다 (글로만 적는 곳은 whereOf)
function whereItems(x) {
  const app = x.source === 'peer' ? x.via : x.source, ro = x.canReply ? '' : ` · ${tr('common.readOnly')}`, far = ['peer', 'remote'].includes(x.source) ? x.host : '';
  const kind = app === 'orca' ? tr(x.kind === 'terminal' ? 'src.terminal' : 'src.chat') : app === 'pty' ? tr('src.terminal') : app === 'tmux' ? 'tmux' : x.term ? (x.term === 'iterm' ? 'iTerm2' : 'Terminal') : far ? '' : x.where ?? 'Terminal';
  return whItem(app === 'orca' ? WH.orca() : app === 'pty' ? WH.lycao() : WH.term, [far, kind].filter(Boolean).join(' · ') + ro);
}
const sourcesWord = l => [...new Set(l.map(x => x.source === 'orca' ? 'Orca' : x.source === 'tmux' ? 'tmux' : x.source === 'pty' ? 'lycao' : x.term ? (x.term === 'iterm' ? 'iTerm2' : 'Terminal') : x.source === 'remote' || x.source === 'peer' ? x.host : tr('src.terminal')))].join(' · ');

// 진행 중 = AI가 일하는 대화와 내가 답할 대화(끝난 1:1 방, 쉬는 열린 세션, 허락 대기, 머지 대기). 보관한 것은 뺀다 (서버가 뺀 목록을 준다)
const srvList = () => PROJECT ? SRV.list : DASHDATA?.servers ?? [];
// 말이 마지막으로 오간 때. 일하는 중인 열린 세션은 갱신 시각이 계속 바뀌어서, 일하는 것을 처음 본 때로 붙들어 둔다 (안 그러면 일하는 동안 줄 순서가 뒤바뀐다)
const BUSY_AT = {};
function trackBusy(d, first) { for (const x of d.sessions ?? []) if (x.status !== 'working') delete BUSY_AT[x.id]; else BUSY_AT[x.id] ??= first ? x.since ?? Date.now() : Date.now(); }
const timeOf = x => x.source ? BUSY_AT[x.id] ?? x.reply?.ts ?? x.since : x.mtime;
const byTime = l => l.sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
const activeOf = d => byTime([...d.merge, ...d.waiting, ...d.working, ...(d.sessions ?? []).filter(x => x.status === 'working' || (x.wait && !x.archived))]);
// 활동 중(새 답 먼저, 그다음 일하는 중)과 대기 중으로 나누고, 위의 단추로 하나만 볼 수 있다. 허들과 진행 중이 같은 순서와 같은 수를 쓴다 (ACT_VIEWS, ACT_ORDER, inView)
//   읽은 답은 정한 시간 동안 활동 중에 남는다 (읽자마자 줄이 옮겨 가면 놓친다). 대기 중에서 정한 시간 넘게 답장하지 않은 것은 맨 아래에 따로 접어 둔다. 시간은 설정에서 바꾼다 (기본값은 lib/tags.mjs의 TIMES)
const TIMES = () => DASHDATA?.times ?? {}, ACT_VIEWS = [['all', 'common.all'], ['live', 'wait.live'], ['waiting', 'wait.rest']], ACT_ORDER = ['new', 'working', 'waiting', 'stale'];
const viewOf = k => ['new', 'working'].includes(k) ? 'live' : 'waiting', inView = (view, k) => view === 'all' || view === viewOf(k); // 한참 멈춘 대화도 대기 중에 넣어 센다. 빼면 칸의 수를 더해도 전체와 맞지 않는다
let ACT = 'all';
const actGroupOf = (x, now = Date.now()) => isNew(x) ? 'new' : x.status === 'working' ? 'working' : now - (x.readAt ?? 0) < TIMES().read * 60_000 ? 'new' : TIMES().stale && now - (timeOf(x) ?? 0) > TIMES().stale * 3600_000 ? 'stale' : 'waiting';
function activeView(l) {
  const g = { new: [], working: [], waiting: [], stale: [] };
  for (const x of l) { const k = actGroupOf(x); if (inView(ACT, k)) g[k].push(x); }
  return g;
}
const isKept = x => !!x.archived && x.archived !== 'moved' && x.status !== 'working'; // 이전한 것은 보관이 아니다
const keptOf = d => byTime([...(d.archived ?? []), ...(d.sessions ?? []).filter(x => isKept(x))]);
// 새로 온 것 = 안 본 답(토론 결론 포함)과 허락 대기. 빨강은 여기에만 쓴다: 줄을 빨갛게 하는 것과 배지가 세는 것이 같아야 배지 1을 보고 온 사람이 그 줄을 찾는다
const isNew = x => !x.archived && (!!x.unseen || (!!x.source && x.status !== 'working' && ['blocked', 'waiting'].includes(x.state)));
const unseenOf = d => [...new Map([...rooms(d), ...(d.sessions ?? []), ...coachList(d)].filter(isNew).map(x => [x.id, x])).values()];
// 왼쪽 "토론": 지난 토론 전부 (최근 순). 전체 방을 훑어야 해서 열어 볼 때와 처음 한 번만 받는다
let DEBATES = { total: 0, rooms: [] };
async function loadDebates() {
  const r = await api(`/api/search?q=&mode=debate&limit=${shown}`).then(r => r.json()).catch(() => null);
  if (!r) return false; // boot.js의 until이 다시 부른다
  DEBATES = r; renderDash();
}
// 지난 대화: /clear로 비운 채널의 앞 대화(lib/past.mjs)와 저장해 둔 Claude Code 대화. 저장은 기본이 꺼져 있다 (lib/archive.mjs)
let ARCH = { on: false, total: 0, sessions: [], projects: [] }, archProject = null, currentArch = null;
// 한 쪽(PAGE)씩 받는다. more = 이미 받은 것 뒤로 한 쪽 더. 다시 받을 때는 첫 쪽만 받고, 펼쳐 둔 뒤쪽은 그대로 잇는다
async function loadArchive(more = false) {
  const of = archProject, last = more === true && ARCH.sessions.at(-1), r = await api(`/api/archive?limit=${PAGE}${of ? `&project=${encodeURIComponent(of)}` : ''}${last ? `&beforeAt=${last.last_at ?? 0}&beforeId=${encodeURIComponent(last.id)}` : ''}`).then(r => r.json()).catch(() => null);
  if (!r) return false;
  if (r.sessions == null || of !== archProject) return;
  if (last) { if (ARCH.sessions.at(-1) !== last) return; r.sessions = [...ARCH.sessions, ...r.sessions]; }
  else if (ARCH.of === of && ARCH.sessions.length > PAGE && r.sessions.length) { const end = r.sessions.at(-1), have = new Set(r.sessions.map(x => x.id)); r.sessions.push(...ARCH.sessions.filter(x => !have.has(x.id) && ((x.last_at ?? 0) < (end.last_at ?? 0) || (x.last_at ?? 0) === (end.last_at ?? 0) && x.id < end.id))); }
  r.of = of;
  if (archProject && !r.projects.some(p => p.name === archProject)) { archProject = null; return loadArchive(); }
  ARCH = r; if (FILTER === 'archive' || !r.total) renderDash(); else renderNav();
}
const mb = n => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))}KB` : `${(n / 1e6).toFixed(1)}MB`;
const archName = p => p === '기타' ? tr('arch.noProject') : p; // 폴더를 모르는 대화는 '기타'로 저장돼 있다 (lib/archive.mjs)
const archRow = x => `<div class="dr idle ${x.id === currentArch ? 'sel' : ''}" data-arch="${esc(x.id)}" role="link" tabindex="0">${face([x.cli ?? 'claude'])}
    <div class="l0"><span class="tt">${esc(x.title ?? tr('common.untitled'))}</span><span class="tm">${x.last_at ? ago(x.last_at) : ''}</span></div>
    ${whLine({ projectName: archProject ? '' : archName(x.project) }, x.room && whItem('', x.room), whItem('', tr('arch.msgCount', { n: x.n })))}</div>`;
const archBar = () => `<div class="archbar"><div><span>${esc(ARCH.on ? tr('arch.on') : tr('arch.off'))}${ARCH.total ? ` · ${mb(ARCH.size)}` : ''}</span><button type="button" class="btn ghost sm" data-archset>${esc(ARCH.on || ARCH.saved ? tr('arch.settings') : tr('arch.enable'))}</button></div>
    ${ARCH.error ? `<p class="err-text">${esc(ARCH.error)}</p>` : ''}
    ${ARCH.projects.length ? `<div class="pjs"><button type="button" data-archp="" aria-pressed="${!archProject}">${esc(tr('common.all'))}</button>${ARCH.projects.map(p => `<button type="button" data-archp="${esc(p.name)}" aria-pressed="${archProject === p.name}">${esc(archName(p.name))} ${p.n}</button>`).join('')}</div>` : ''}
    ${archProject ? `<div><span>${esc(tr('arch.savedCount', { project: archName(archProject), n: ARCH.total }))}</span><button type="button" class="btn ghost sm danger" data-archdel>${esc(tr('arch.deleteAll'))}</button></div>` : ''}</div>`;
// 휴지통: 삭제한 방 목록 (~/.lycao/.trash/). 30일 보관 후 자동 삭제
let TRASH = { items: [] };
async function loadTrash() {
  const r = await api('/api/trash').then(x => x.json()).catch(() => null);
  if (!r) return false;
  if (!Array.isArray(r.items)) return;
  TRASH = r; trashGone();
  if (FILTER === 'trash') renderDash(); else renderNav();
}
const trashRow = x => `<div class="dr idle ${currentArch === `trash:${x.id}` ? 'sel' : ''}" data-trash="${esc(x.id)}" role="link" tabindex="0">${x.files ? `<span class="fc tfile" aria-hidden="true">${ICON.trash}</span>` : face((x.members ?? []).map(m => m.cli))}
    <div class="l0"><span class="tt">${esc(x.files ? tr('trash.filesTitle', { project: x.projectName, n: x.files, file: x.title }) : x.title)}</span><span class="tm">${ago(x.deletedAt)}</span></div>
    ${whLine({ projectName: x.projectName }, whItem(WH.lycao(), `${x.files ? tr('trash.files') : tr(x.mode === 'solo' ? 'new.modeSolo' : x.mode === 'group' ? 'new.modeGroup' : 'new.modeDebate')} · ${tr('trash.daysLeft', { n: x.daysLeft })}`))}
    <div class="acts"><button type="button" class="btn sm" data-tr-restore="${esc(x.id)}">${esc(tr('trash.restore'))}</button><button type="button" class="btn ghost sm danger" data-tr-del="${esc(x.id)}">${ICON.trash}${esc(tr('trash.deleteForever'))}</button><span class="aerr" role="alert"></span></div></div>`;
const trashBar = () => `<div class="archbar"><div><span>${esc(tr('trash.notice'))}</span>${TRASH.items.length ? `<button type="button" class="btn ghost sm danger" data-tr-empty>${esc(tr('trash.emptyBtn'))}</button>` : ''}</div></div>`;
const listOf = (d, k) => k === 'trash' ? TRASH.items : k === 'archive' ? ARCH.sessions : k === 'debates' ? DEBATES.rooms : k === 'agents' ? (d.sessions ?? []) : k === 'active' ? activeOf(d) : k === 'kept' ? keptOf(d) : k.startsWith('tag-') ? byTime([...rooms(d), ...(d.sessions ?? [])].filter(x => `tag-${x.tag}` === k)) : d[k] ?? [];
const badge = n => n ? `<span class="c nb" aria-label="${esc(tr('nav.unseenCount', { n }))}">${n > 99 ? '99+' : n}</span>` : '';
const rowOf = x => FILTER === 'trash' && x.deletedAt !== undefined ? trashRow(x) : FILTER === 'archive' && x.last_at !== undefined ? archRow(x) : x.ports ? serverRow(x) : x.source ? sessionRow(x) : dashRow(x);
const rooms = d => [...d.waiting, ...d.merge, ...d.working, ...d.recent, ...(d.archived ?? [])];
function projectsOf(d) {
  // [이름, 안 본 답이 있는 대화 수]. 서버만 떠 있는 레포도 나온다
  const n = {};
  for (const r of [...rooms(d), ...(d.sessions ?? [])]) if (r.projectName) n[r.projectName] = 0;
  for (const s of d.servers ?? []) n[s.project] = 0;
  if (PROJECT) n[PROJECT] = 0;
  for (const x of unseenOf(d)) if (x.projectName) n[x.projectName] = (n[x.projectName] ?? 0) + 1;
  return Object.entries(n).sort((a, b) => a[0].localeCompare(b[0]));
}
