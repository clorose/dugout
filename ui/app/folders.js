// ---------- 작업 폴더 ----------
// 왼쪽 = 즐겨찾기 · 최근 작업 · 묶음(등록한 프로젝트 폴더), 오른쪽 = 고른 묶음의 폴더를 가나다순으로. 순서가 늘 같아서 눈으로 찾을 수 있다.
// 경로를 직접 입력하지 않는다. 입력칸은 거르기만 하고, 폴더는 목록에서 눌러야 정해진다.
// 즐겨찾기 · 숨긴 폴더 · 숨긴 묶음은 서버(folders.json)에 저장한다.
let FOLDERS = { groups: [], recent: [], favorites: [], hidden: [], hiddenRoots: [] };
// fSel = 창 안에서 선택한 폴더. "이 폴더 선택"(또는 두 번 누르기)를 해야 작업 폴더가 된다
let cwdValue = '', fView = null, fq = '', tidy = false, fSel = '';
// fHome = 폰에서 묶음 목록(첫 화면)을 보고 있는지. PC에서는 쓰지 않는다
let fHome = true;
// regHome = [폴더 등록] 중이면 홈 폴더 하나로 된 묶음. 그동안은 이 묶음만 보이고, 고른 폴더는 작업 폴더가 아니라 등록 목록으로 간다
let regHome = null;
const showHid = {}, DIRTY = {};
let mk = null; // 새 폴더를 만드는 중 { at: 넣을 폴더, name, git, err, busy }
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>';
const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>', ICON_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
// 폴더 앞 표시: git 저장소는 왼쪽 메뉴의 프로젝트와 같은 첫 글자, 그냥 폴더는 폴더 그림
const fmark = f => f.git ? `<span class="pj" aria-hidden="true">${esc([...f.name][0])}</span>` : `<span class="pj dir" aria-hidden="true">${ICON_FOLDER}</span>`;
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3.2 3.7M6.3 7.6C4.2 9.1 3 12 3 12s4 6 9 6a8.9 8.9 0 0 0 4-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
async function loadFolders() {
  try { const r = await (await api('/api/folders')).json(); if (Array.isArray(r.groups)) FOLDERS = r; } catch {}
  if (mode !== 'debate' && !cwdValue) setCwd(FOLDERS.recent[0]?.path ?? FOLDERS.favorites[0]?.path ?? '');
  if ($('#cwdDlg').open && !regHome) { if (!fView || (fView[0] !== '@' && !FOLDERS.groups.some(g => g.path === fView))) fView = startView(); renderPicker(); }
}
const savePrefs = () => api('/api/folders/prefs', { json: { favorites: FOLDERS.favorites.map(f => f.path), hidden: FOLDERS.hidden, hiddenRoots: FOLDERS.hiddenRoots } });
const groupOf = p => p.split('/').slice(0, -1).join('/');
const visibleGroups = () => regHome ? [regHome] : FOLDERS.groups.filter(g => tidy || !FOLDERS.hiddenRoots.includes(g.path));
// 이 경로가 속한 묶음 (묶음 자신이거나 그 아래)
const rootOf = p => (regHome ? [regHome] : FOLDERS.groups).find(g => p === g.path || p.startsWith(g.path + '/'));
// 하위 폴더 목록 (창을 열 때마다 비우고, 들어갈 때 받는다)
let CHILDREN = {};
// 처음 보여 줄 칸: 고른 폴더가 있는 곳 > 즐겨찾기 > 최근 > 첫 묶음
const startView = () => cwdValue && rootOf(groupOf(cwdValue)) ? groupOf(cwdValue)
  : FOLDERS.favorites.length ? '@fav' : FOLDERS.recent.length ? '@recent' : visibleGroups()[0]?.path ?? '@recent';
const ago = ts => { const m = (Date.now() - ts) / 6e4; return m < 1 ? tr('time.now') : m < 60 ? tr('time.minAgo', { n: Math.floor(m) }) : m < 1440 ? tr('time.hourAgo', { n: Math.floor(m / 60) }) : tr('time.dayAgo', { n: Math.floor(m / 1440) }); };
const hlName = n => { if (!fq) return esc(n); const i = n.toLowerCase().indexOf(fq.toLowerCase()); return i < 0 ? esc(n) : esc(n.slice(0, i)) + `<mark>${esc(n.slice(i, i + fq.length))}</mark>` + esc(n.slice(i + fq.length)); };
// [폴더 등록]: 홈부터 들어가서 프로젝트를 모아 둔 폴더를 고른다. 등록하면 그 묶음을 연다
async function startReg() {
  const l = await api('/api/folders/children?path=~').then(r => r.json()).catch(() => []);
  regHome = { path: '~', name: tr('common.home'), folders: Array.isArray(l) ? l : [], deep: [] };
  tidy = false; fq = ''; $('#cwdQ').value = ''; fSel = ''; fView = '~'; fHome = false; CHILDREN = {}; regTitle(); renderPicker();
}
function endReg() { regHome = null; fSel = pickFor ? '' : cwdValue; fView = startView(); fHome = true; CHILDREN = {}; regTitle(); renderPicker(); }
let pickTitle = '';
const regTitle = () => { $('#cwdWrap .fhead b').textContent = regHome ? tr('cwd.regTitle') : pickTitle; $('#tidyBtn').hidden = !!regHome; };
async function setRoots(body) {
  const r = await api('/api/folders/roots', { json: body }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) { $('#fFoot').innerHTML = `<b class="ferr" role="alert">${esc(r.error)}</b><span class="sp"></span>${regHome ? `<button type="button" class="btn ghost" data-regend>${esc(tr('common.cancel'))}</button>` : ''}`; return; }
  FOLDERS = r;
  if (body.add) { endReg(); fView = body.add; fHome = false; } else fView = startView();
  renderPicker();
}
// 폴더 한 줄: 표시 · 이름 · 있는 곳 · 변경 수 · 지침 파일 | 시각 · ★ · 숨기기 · (하위 폴더 있으면) ›
// 줄 전체를 누르면 선택되고, open이면 하위 폴더 칸도 열린다. 작은 버튼을 눌러 들어갈 필요가 없다
function frow(f, { id = '', sub = '', at = '', hideBtn = true, open = false, onPath = false } = {}) {
  const fav = FOLDERS.favorites.some(x => x.path === f.path), hid = FOLDERS.hidden.includes(f.path), d = DIRTY[f.path];
  return `<div class="frow ${fSel === f.path ? 'sel' : onPath ? 'path' : ''} ${f.git ? '' : 'nogit'} ${hid ? 'hid' : ''}" ${tidy ? '' : `data-sel="${esc(f.path)}"${open && f.kids ? ' data-open' : ''}`} title="${esc(f.path)}"${id ? ` id="${id}"` : ''}>
    ${fmark(f)}<span class="nm">${hlName(f.name)}</span>
    <span class="meta">${sub ? `<span>${esc(sub)}</span>` : ''}${d ? `<span class="d">${esc(tr('cwd.dirty', { n: d }))}</span>` : ''}${f.guide ? `<span class="g">${f.guide}</span>` : ''}</span>${at ? `<span class="at">${esc(at)}</span>` : ''}
    ${regHome ? '' : `<button type="button" class="ic ${fav ? 'fav' : ''}" data-fav="${esc(f.path)}" title="${esc(fav ? tr('cwd.unfav') : tr('cwd.fav'))}">${ICON_STAR}</button>`}
    ${hideBtn && !regHome ? `<button type="button" class="ic" data-hide="${esc(f.path)}" title="${esc(hid ? tr('act.unhide') : tr('act.hide'))}">${hid ? ICON_EYE : ICON_EYE_OFF}</button>` : ''}
    ${open && f.kids ? `<span class="chev">${ICON_CHEV}</span>` : ''}</div>`;
}
// 커밋 안 한 변경 수는 보이는 git 폴더만, 여섯 개씩 나눠 받는다
let dirtyQueue = [], dirtyRunning = 0;
function wantDirty(list) {
  for (const f of list) if (f.git && !(f.path in DIRTY) && !dirtyQueue.includes(f.path)) dirtyQueue.push(f.path);
  while (dirtyRunning < 6 && dirtyQueue.length) {
    const p = dirtyQueue.shift(); dirtyRunning++;
    api(`/api/folders/status?path=${encodeURIComponent(p)}`).then(r => r.json()).catch(() => ({})).then(r => {
      DIRTY[p] = r.dirty ?? null; dirtyRunning--;
      if ($('#cwdDlg').open && !mk) renderPicker(); else wantDirty([]); // 이름을 쓰는 동안에는 다시 그리지 않는다 (한글이 끊기지 않게)
    });
  }
}
// 새 폴더: 보고 있는 폴더의 목록 맨 위에서 만든다. 만들면 바로 고른 것이 된다
const mkHtml = at => tidy ? '' : mk?.at !== at ? `<button type="button" class="mkadd" data-mk="${esc(at)}">+ ${esc(tr('cwd.new'))}</button>`
  : `<div class="mk"><div class="mkr"><input id="mkName" maxlength="100" value="${esc(mk.name)}" placeholder="${esc(tr('cwd.newName'))}" aria-label="${esc(tr('cwd.newName'))}" aria-describedby="mkErr" autocomplete="off" spellcheck="false"><button type="button" class="btn sm" data-mkgo ${mk.busy ? 'disabled' : ''}>${esc(tr('cwd.make'))}</button><button type="button" class="btn ghost sm" data-mkno>${esc(tr('common.cancel'))}</button></div><p class="err-text" id="mkErr" role="alert">${esc(mk.err ?? '')}</p><label class="mkg"><input type="checkbox" id="mkGit" ${mk.git ? 'checked' : ''}> ${esc(tr('cwd.newGit'))}</label></div>`;
const mkFocus = () => { const i = $('#mkName'); i?.focus({ preventScroll: true }); i?.setSelectionRange(i.value.length, i.value.length); };
async function mkGo() {
  if (!mk || mk.busy) return; const m = mk; m.busy = true; $('#cwdWrap [data-mkgo]').disabled = true;
  const r = await api('/api/folders/new', { json: { at: m.at, name: m.name, git: m.git } }).then(x => x.json()).catch(() => ({ error: tr('common.netError') })); m.busy = false;
  if (mk !== m) return; if (r.error) { m.err = r.error; renderPicker(); return mkFocus(); }
  mk = null; const { made, ...rest } = r; FOLDERS = rest;
  if (CHILDREN[m.at]) CHILDREN[m.at] = [...CHILDREN[m.at], made].sort((a, b) => a.name.localeCompare(b.name, 'ko', { sensitivity: 'base', numeric: true }));
  if (regHome && m.at === '~') regHome.folders = [...regHome.folders, made]; fSel = made.path;
  renderPicker(); $('#fList .frow.sel')?.scrollIntoView({ block: 'nearest' }); $('#fFoot .go')?.focus();
}
function renderPicker() {
  const groups = visibleGroups();
  $('#cwdWrap').classList.toggle('tidying', tidy);
  $('#tidyBtn').textContent = tidy ? tr('cwd.tidyDone') : tr('common.tidy');
  $('#tidyBtn').classList.toggle('on', tidy);
  const shownCount = g => g.folders.filter(f => !FOLDERS.hidden.includes(f.path)).length;
  $('#fRoots').innerHTML = regHome ? `<button type="button" class="on" data-view="~">${ICON_FOLDER}<span>${esc(regHome.name)}</span></button>` : `<button type="button" class="${fView === '@fav' ? 'on' : ''}" data-view="@fav">${ICON_STAR}<span>${esc(tr('cwd.fav'))}</span><small>${FOLDERS.favorites.length}</small></button>
    <button type="button" class="${fView === '@recent' ? 'on' : ''}" data-view="@recent">${ICON_CLOCK}<span>${esc(tr('cwd.recent'))}</span><small>${FOLDERS.recent.length}</small></button>${groups.length ? '<div class="gap"></div>' : ''}`
    + groups.map(g => `<button type="button" class="${fView === g.path || fView.startsWith(g.path + '/') ? 'on' : ''} ${FOLDERS.hiddenRoots.includes(g.path) ? 'off' : ''}" data-view="${esc(g.path)}">${ICON_FOLDER}<span>${esc(g.name)}</span><small>${shownCount(g)}</small></button>`).join('')
    + (!tidy && FOLDERS.hiddenRoots.length ? `<div class="gap"></div><button type="button" class="quiet" data-tidy>${esc(tr('cwd.hiddenRootsCount', { n: FOLDERS.hiddenRoots.length }))}</button>` : '')
    + (FOLDERS.locked ? '' : `<div class="gap"></div><button type="button" class="quiet" data-reg>+ ${esc(tr('cwd.reg'))}</button>`)
    + (mode === 'debate' && !pickFor ? `<div class="gap"></div><button type="button" class="quiet ${cwdValue === '' ? 'on' : ''}" data-pick="">${esc(tr('cwd.noFolder'))}</button>` : '');
  let html = '', shown = [], az = '', colsMode = false;
  if (fq) {
    // 거르기: 숨기지 않은 묶음 전체에서, 묶음별 가나다순 그대로
    const q = fq.toLowerCase();
    for (const g of groups.filter(g => !FOLDERS.hiddenRoots.includes(g.path))) {
      const hits = [...g.folders, ...g.deep ?? []].filter(f => f.name.toLowerCase().includes(q) && !FOLDERS.hidden.includes(f.path));
      if (hits.length) { html += `<div class="fsec">${esc(g.name)} <span class="cnt">${hits.length}</span></div><div class="frows">${hits.map(f => frow(f, { sub: g.folders.includes(f) ? '' : groupOf(f.path).slice(g.path.length + 1) })).join('')}</div>`; shown.push(...hits); }
    }
    html ||= `<div class="fempty">${esc(tr('cwd.noMatch'))}</div>`;
  } else if (!regHome && !FOLDERS.groups.length && !FOLDERS.locked && !(fView === '@fav' ? FOLDERS.favorites : FOLDERS.recent).length) {
    html = `<div class="fempty"><p>${esc(tr('cwd.regEmpty'))}</p><button type="button" class="btn go" data-reg>${esc(tr('cwd.reg'))}</button></div>`;
  } else if (fView === '@fav') {
    shown = FOLDERS.favorites;
    html = `<div class="fsec">${esc(tr('cwd.fav'))} <span class="cnt">${shown.length}</span></div><div class="frows">${shown.map(f => frow(f, { sub: groupOf(f.path).split('/').pop(), hideBtn: false })).join('')}</div>`
      + (shown.length ? '' : `<div class="fempty">${esc(tr('cwd.favEmpty'))}</div>`);
  } else if (fView === '@recent') {
    shown = FOLDERS.recent;
    html = `<div class="fsec">${esc(tr('cwd.recent'))} <span class="cnt">${shown.length}</span></div><div class="frows">${shown.map(f => frow(f, { sub: groupOf(f.path).split('/').pop(), at: ago(f.at), hideBtn: false })).join('')}</div>`
      + (shown.length ? '' : `<div class="fempty">${esc(tr('cwd.recentEmpty'))}</div>`);
  } else if (rootOf(fView)) {
    // 열 보기: 묶음부터 지금 단계까지 칸을 하나씩. 각 칸은 그 폴더의 바로 아래를 가나다순으로
    const root = rootOf(fView);
    const chain = [root.path, ...fView.slice(root.path.length + 1).split('/').filter(Boolean).map((_, i, a) => root.path + '/' + a.slice(0, i + 1).join('/'))];
    const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
    // 숫자는 #, 한글은 초성, 영어는 대문자
    const first = ch => /\d/.test(ch) ? '#' : /[가-힣]/.test(ch) ? CHO[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)] : ch.toUpperCase();
    const cols = chain.map((path, ci) => {
      const folders = path === root.path ? root.folders : CHILDREN[path];
      const name = path === '~' ? tr('common.home') : path.split('/').pop();
      if (!folders) {
        api(`/api/folders/children?path=${encodeURIComponent(path)}`).then(r => r.json()).catch(() => []).then(l => { CHILDREN[path] = Array.isArray(l) ? l : []; renderPicker(); });
        return `<div class="fcol"><div class="fsec">${esc(name)}</div><div class="fempty">${esc(tr('common.loading'))}</div></div>`;
      }
      const vis = folders.filter(f => !FOLDERS.hidden.includes(f.path)), hid = folders.filter(f => FOLDERS.hidden.includes(f.path));
      const off = ci === 0 && FOLDERS.hiddenRoots.includes(root.path);
      const letters = new Set(), last = ci === chain.length - 1;
      // 글자 이동은 칸이 하나일 때만. 있는 글자만 보인다
      const rows = vis.map((f, i) => { const ch = first(f.name[0]), isFirst = i === 0 || first(vis[i - 1].name[0]) !== ch; if (isFirst) letters.add(ch);
        return frow(f, { id: isFirst && chain.length === 1 ? `fl-${ch}` : '', open: true, onPath: chain[ci + 1] === f.path }); }).join('');
      const openHid = showHid[path] || tidy;
      if (chain.length === 1 && vis.length > 12) az = [...letters].map(L => `<button type="button" data-az="${esc(L)}">${esc(L)}</button>`).join('');
      if (last) shown = openHid ? folders : vis;
      return `<div class="fcol"><div class="fsec ${ci === 0 && tidy ? 'act' : ''}">${esc(name)} <span class="cnt">${vis.length}</span><span class="sp"></span>${ci === 0 && tidy ? `<button type="button" data-hideroot="${esc(root.path)}">${esc(off ? tr('cwd.showRoot') : tr('cwd.hideRoot'))}</button>${FOLDERS.locked ? '' : `<button type="button" data-unreg="${esc(root.path)}" title="${esc(tr('cwd.unregTitle'))}">${esc(tr('cwd.unreg'))}</button>`}` : ''}</div>${last ? mkHtml(path) : ''}<div class="frows">${rows || `<div class="fempty">${esc(tr('cwd.noSub'))}</div>`}</div>`
        + (hid.length ? `<button type="button" class="hidbtn" data-showhid="${esc(path)}">${openHid ? '▾' : '▸'} ${esc(tr('cwd.hiddenCount', { n: hid.length }))}</button>${openHid ? `<div class="frows">${hid.map(f => frow(f, { open: true })).join('')}</div>` : ''}` : '') + '</div>';
    });
    // 경로 줄: 폰에서는 칸이 하나만 보여서 여기로 돌아온다. ‹ = 한 단계 위
    // 폰에서는 칸이 하나뿐이라 묶음 단계에서도 '홈'으로 돌아갈 줄이 필요하다 (PC는 두 단계부터)
    const crumbs = `<div class="fcrumbs ${chain.length > 1 ? '' : 'solo'}"><button type="button" data-view="${esc(chain.at(-2) ?? '')}" ${chain.length > 1 ? '' : 'data-home'} title="${esc(tr('cwd.up'))}">‹</button>${regHome ? '' : `<button type="button" class="home" data-home>${esc(tr('common.home'))}</button><span class="sl">›</span>`}${chain.map((p, i) => `${i ? '<span class="sl">›</span>' : ''}${i === chain.length - 1 ? `<span class="cur">${esc(p === '~' ? tr('common.home') : p.split('/').pop())}</span>` : `<button type="button" data-view="${esc(p)}">${esc(p === '~' ? tr('common.home') : p.split('/').pop())}</button>`}`).join('')}</div>`;
    html = `${crumbs}<div class="fcols">${cols.join('')}</div>`;
    colsMode = true;
  } else html = `<div class="fempty">${esc(tr('cwd.empty'))}</div>`;
  // 다시 그려도 스크롤 위치를 지킨다 (칸마다). 새 칸이 생기면 오른쪽 끝이 보이게
  if (!colsMode) html = `<div class="fcrumbs phone-only"><button type="button" data-home>‹ ${esc(tr('common.home'))}</button>${fq ? '' : `<span class="sl">›</span><span class="cur">${esc(tr(fView === '@fav' ? 'cwd.fav' : 'cwd.recent'))}</span>`}</div>` + html;
  $('#cwdWrap').classList.toggle('home', fHome && !fq);
  const list = $('#fList'), top = list.scrollTop, colTops = [...list.querySelectorAll('.fcol')].map(c => c.scrollTop), nCols = colTops.length;
  list.classList.toggle('cols', colsMode);
  list.innerHTML = html;
  list.scrollTop = top;
  list.querySelectorAll('.fcol').forEach((c, i) => { if (colTops[i] !== undefined) c.scrollTop = colTops[i]; });
  const fc = list.querySelector('.fcols'); if (fc && fc.children.length > nCols) fc.scrollLeft = fc.scrollWidth;
  $('#fAz').innerHTML = az;
  const picked = p => `<span class="fpick"><b>${esc(p.split('/').pop())}</b><small>${esc(p)}</small></span>`;
  $('#fFoot').innerHTML = regHome ? `${fSel ? picked(fSel) : esc(tr('cwd.regPrompt'))}<span class="sp"></span><button type="button" class="btn ghost" data-regend>${esc(tr('common.cancel'))}</button><button type="button" class="btn go" data-regthis ${fSel ? '' : 'disabled'}>${esc(tr('cwd.regThis'))}</button>` : tidy ? esc(tr('cwd.tidyFoot', { folders: FOLDERS.hidden.length, roots: FOLDERS.hiddenRoots.length }))
    : `${fSel ? picked(fSel) : esc(tr('cwd.pickPrompt'))}<span class="sp"></span><button type="button" class="btn go" data-choose ${fSel ? '' : 'disabled'}>${esc(tr('cwd.chooseThis'))}</button>`;
  if (!regHome) wantDirty(shown);
}
function setCwd(p) { cwdValue = p; syncCwd(); renderSeats(); }
const syncCwd = () => { $('#cwdBtn').innerHTML = `${ICON_FOLDER}<span class="tx">${cwdValue ? esc(cwdValue.split('/').pop()) : mode !== 'debate' ? tr('cwd.pickPrompt') : tr('cwd.title')}</span>${ICON_DOWN}`; $('#cwdBtn').title = cwdValue || tr('cwd.noFolderTitle'); };
$('#cwdQ').oninput = e => { mk = null; fq = e.target.value.trim(); $('#fList').scrollTop = 0; renderPicker(); };
// Enter = 거른 결과의 첫 폴더
const chooseFolder = p => {
  if (regHome) { if (p) setRoots({ add: p }); return; }
  if (pickFor) { if (!p) return; const f = pickFor; $('#cwdDlg').close(); f(p); return; }
  if (mode !== 'debate' && !p) return; setCwd(p); $('#cwdDlg').close();
};
$('#cwdQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const r = $('#fList [data-sel]'); if (r) chooseFolder(r.dataset.sel); } };
// 두 번 누르면 바로 고른다
$('#cwdWrap').addEventListener('dblclick', e => { const r = e.target.closest('[data-sel]'); if (r && !e.target.closest('button')) chooseFolder(r.dataset.sel); });
// 폴더 버튼 → 화면 가운데 창. 열 때마다 목록을 새로 읽는다
// pickFor = 새 채널의 작업 폴더가 아니라 다른 데 쓸 폴더를 고를 때 (결론 문서를 저장할 폴더). 고르면 이 함수로 넘긴다
let pickFor = null;
function openPicker(cb = null, title = null) {
  pickFor = cb;
  pickTitle = title ?? (cb ? tr('cwd.docFolder') : tr('cwd.title')); regHome = null; regTitle();
  mk = null; $('#finderBtn').hidden = !APP_KEY; // 브라우저는 다른 기기일 수 있어 맥 앱에서만
  fq = ''; $('#cwdQ').value = ''; tidy = false; CHILDREN = {}; fSel = cb ? '' : cwdValue; fView = startView(); fHome = cb ? true : !cwdValue;
  $('#cwdDlg').showModal(); renderPicker(); loadFolders();
  $(matchMedia('(pointer:coarse)').matches ? '#cwdWrap' : '#cwdQ').focus(); // 바로 이름을 칠 수 있게. 폰은 자판이 목록을 가려서 두지 않는다
}
$('#cwdBtn').onclick = () => openPicker();
$('#cwdClose').onclick = () => $('#cwdDlg').close();
$('#cwdDlg').addEventListener('close', () => { pickFor = null; regHome = null; mk = null; });
// 창 바깥(배경)을 누르면 닫는다
$('#cwdDlg').addEventListener('click', e => { if (e.target === $('#cwdDlg')) $('#cwdDlg').close(); });
$('#cwdWrap').addEventListener('input', e => { if (!mk) return; if (e.target.id === 'mkName') { mk.name = e.target.value; mk.err = ''; $('#mkErr').textContent = ''; } else if (e.target.id === 'mkGit') mk.git = e.target.checked; });
$('#cwdWrap').addEventListener('keydown', e => { if (e.target.id !== 'mkName' || e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); mkGo(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mk = null; renderPicker(); } });
$('#finderBtn').onclick = async e => { const b = e.target; b.disabled = true; const r = await api('/api/folders/finder', { json: {} }).then(x => x.json()).catch(() => ({ error: tr('common.netError') })); b.disabled = false; if (r.error) $('#fFoot').innerHTML = `<b class="ferr" role="alert">${esc(r.error)}</b>`; else if (r.path && $('#cwdDlg').open) chooseFolder(r.path); };
$('#tidyBtn').onclick = () => { tidy = !tidy; mk = null; renderPicker(); };
$('#cwdWrap').onclick = e => {
  const b = e.target.closest('[data-mk],[data-mkgo],[data-mkno],[data-reg],[data-regend],[data-regthis],[data-unreg],[data-fav],[data-hide],[data-hideroot],[data-showhid],[data-home],[data-view],[data-tidy],[data-az],[data-choose],[data-pick],[data-sel]'); if (!b) return;
  const d = b.dataset;
  const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  if ('mkgo' in d) return void mkGo();
  if (d.mk) { mk = { at: d.mk, name: '', git: true }; renderPicker(); return mkFocus(); }
  mk = null; if ('mkno' in d) return renderPicker();
  if ('reg' in d) return void startReg();
  if ('regend' in d) return endReg();
  if ('regthis' in d) { if (fSel) setRoots({ add: fSel }); return; }
  if (d.unreg) return void setRoots({ remove: d.unreg });
  if (d.fav) {
    const info = FOLDERS.favorites.find(f => f.path === d.fav);
    FOLDERS.favorites = info ? FOLDERS.favorites.filter(f => f !== info)
      : [...FOLDERS.favorites, [...FOLDERS.groups.flatMap(g => g.folders), ...Object.values(CHILDREN).flat(), ...FOLDERS.recent].find(f => f.path === d.fav)].filter(Boolean);
    savePrefs();
  }
  else if (d.hide) { FOLDERS.hidden = toggle(FOLDERS.hidden, d.hide); savePrefs(); }
  else if (d.hideroot) { FOLDERS.hiddenRoots = toggle(FOLDERS.hiddenRoots, d.hideroot); savePrefs(); }
  else if (d.showhid) showHid[d.showhid] = !showHid[d.showhid];
  else if ('home' in d) fHome = true;
  else if (d.view) { fView = d.view; fHome = false; fq = ''; $('#cwdQ').value = ''; $('#fList').scrollTop = 0; }
  else if ('tidy' in d) tidy = true;
  else if (d.az) { const el = document.getElementById(`fl-${d.az}`), col = el?.closest('.fcol'); if (el && col) col.scrollTop = el.offsetTop - 40; return; }
  else if ('choose' in d) { if (fSel) chooseFolder(fSel); return; }
  else if (d.pick !== undefined) { chooseFolder(d.pick); return; }
  // 줄을 누르면 선택. 하위 폴더가 있으면 오른쪽에 칸을 연다
  else if (d.sel !== undefined) { fSel = d.sel; if ('open' in d) fView = d.sel; else if (rootOf(fView) && !fq) fView = groupOf(d.sel); } // 하위 폴더 없는 줄이면 그보다 깊은 칸은 닫는다
  renderPicker();
};

$('#newForm').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (mode === 'live') {
    $('#create').disabled = true; $('#create').textContent = tr('new.creatingLive');
    const r = await (await api('/api/sessions', { json: { cli: seats[0]?.cli, cwd: cwdValue, text: f.get('text') } })).json().catch(() => ({ error: tr('common.netError') }));
    renderSeats();
    if (r.error) { $('#newErr').textContent = r.error; return; }
    e.target.reset();
    await refresh(); // 열린 세션 목록에 올라온 뒤 연다
    FILTER = 'agents'; PROJECT = null; renderDash();
    return openAgent(r.id);
  }
  if (mode === 'group') {
    $('#create').disabled = true; const r = await api('/api/rooms', { json: { mode, title: f.get('title'), text: f.get('text'), seats, cwd: cwdValue } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
    renderSeats(); if (r.error) { $('#newErr').textContent = r.error; return; }
    e.target.reset(); return open(r.id);
  }
  if (mode === 'debate' && style && !ROLES) { if (f.get('text').trim()) makeRoles(); return; }
  const body = { title: f.get('title'), text: f.get('text'), mode, seats, roles: mode === 'debate' && ROLES ? ROLES.roles : [], files: mode === 'debate' && cwdValue && !reviewing() ? ROLES?.files ?? [] : [], ...(reviewing() && { review: review.room }), chair: mode === 'debate' ? chair : null, cwd: cwdValue, here: workHere(), lang: mode === 'solo' ? null : f.get('lang'), maxRounds: f.get('maxRounds') };
  $('#create').disabled = true;
  const r = await (await api('/api/rooms', { json: body })).json();
  $('#create').disabled = false;
  if (r.error) { $('#newErr').textContent = r.error; return; }
  e.target.reset(); IDLE.clear();
  open(r.id);
};
