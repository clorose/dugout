// ---------- 코드 탭: 폴더와 파일 목록 ----------
// 프로젝트 화면의 탭. 원래 폴더와 워크트리를 고르면 그 폴더의 파일이 나오고, 누르면 오른쪽(#codeView)에서 보고 고친다. 읽고 저장하고 합치는 것은 서버가 한다 (lib/code.mjs)
// 설정(TIMES.code)을 끄면 워크트리 목록만 있다
const CODE = new Map(), CODE_EVERY = 10_000, CODE_ROWS = 200; // 프로젝트 → { folders, dir, lists: 읽은 폴더('' = 맨 위), state: 수정한 파일, open, q, only, at }
const codeFresh = dir => ({ dir, lists: new Map(), state: {}, editMore: false, editAt: 0, treeAt: 0, open: new Set(), show: new Map(), q: '', only: false, found: null, wide: false });
const codeOf = p => { if (!CODE.has(p)) CODE.set(p, { folders: null, err: '', at: 0, ...codeFresh(null) }); return CODE.get(p); };
const CODE_IC = { doc: '<svg class="ki" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/></svg>', file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v4h4"/></svg>', dir: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>', chev: '<svg class="ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>', back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>' };
const codeCall = (q, opts) => api(`/api/projects/code${q ? `?${new URLSearchParams(q)}` : ''}`, opts).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
const folderName = w => w.branch ?? (w.plain ? w.path.split('/').pop() : tr('wt.detached', { at: w.head }));
const folderChat = w => w.home ? tr('code.home') : w.chats?.[0]?.title ?? '';

async function loadCode(force = false) {
  const p = PROJECT; if (!p || PTAB !== 'code') return; const c = codeOf(p), now = Date.now();
  if (force || now - c.at > CODE_EVERY) { c.at = now; const r = await codeCall({ name: p }); if (r.folders) { c.folders = r.folders; c.err = ''; } else if (!c.folders) c.err = r.error ?? ''; }
  if (TIMES().code && c.folders?.length === 1) c.dir ??= c.folders[0].path; // 폴더가 하나면 바로 연다
  if (c.dir && c.folders && !c.folders.some(w => w.path === c.dir)) Object.assign(c, codeFresh(null)); // 그사이 지워졌다
  if (c.dir && (force || now - c.treeAt > CODE_EVERY)) { c.treeAt = now; loadEdits(p, c, force); await loadDirs(p, c, ['', ...c.open].filter(d => shownDir(c, d))); if (c.q && c.found?.ms < 1000) findCode(0); } // 오래 걸린 검색은 저절로 다시 하지 않는다
  if (p === PROJECT) renderDash();
}
// 펼친 폴더만 읽는다. 파일이 아무리 많아도 보이는 만큼만 받는다. 폴더 이름은 'src/'처럼 적는다
const shownDir = (c, d) => { for (let i = d.indexOf('/'); i >= 0 && i < d.length - 1; i = d.indexOf('/', i + 1)) if (!c.open.has(d.slice(0, i + 1))) return false; return true; };
async function loadDirs(p, c, list) {
  const dir = c.dir; await Promise.all(Array.from({ length: Math.ceil(list.length / 40) }, async (_, k) => {
    const q = new URLSearchParams({ name: p, dir }); for (const d of list.slice(k * 40, k * 40 + 40)) q.append('at', d); const r = await codeCall(q); if (c.dir !== dir) return;
    if (!r.lists) { if (!c.lists.size) c.err = r.error ?? ''; return; } c.err = '';
    for (const [d, l] of Object.entries(r.lists)) if (l.error) { c.lists.delete(d); c.open.delete(d); if (!d) c.err = l.error; } else c.lists.set(d, { ...l, ignored: new Set(l.ignored) });
  }));
}
// 수정한 파일. 큰 저장소에서는 오래 걸리므로 목록과 따로 묻고, 걸린 시간의 20배를 쉰다
async function loadEdits(p, c, force) {
  const now = Date.now(), dir = c.dir; if (c.editing === dir || !force && now < c.editAt) return; c.editing = dir; const r = await codeCall({ name: p, dir, changes: 1 }); if (c.editing === dir) c.editing = null; if (c.dir !== dir || !r.state) return;
  c.state = r.state; c.editMore = r.more; c.editDirs = new Set(Object.keys(r.state).flatMap(f => f.split('/').slice(0, -1).map((_, i, a) => `${a.slice(0, i + 1).join('/')}/`))); c.editAt = Date.now() + Math.max(CODE_EVERY - 500, (Date.now() - now) * 20); if (p === PROJECT) renderDash();
}
// 이름과 내용 검색. 치는 것이 잠깐 멈추면 찾고, 더 치면 앞의 검색은 그만둔다(서버의 git도 꺼진다). 결과는 찾는 대로 나온다. 첫 결과가 올 때까지 앞의 것을 흐리게 둔다
let findTimer = null, findStop = null; const FIND_WAIT = 180, NAMES = 6, canFind = q => q.length > 1 || /[^\x00-\x7f]/.test(q);
function findCode(wait = FIND_WAIT) {
  const p = PROJECT, c = codeOf(p), dir = c.dir, q = c.q.trim(), only = c.only; clearTimeout(findTimer); findStop?.abort(); findStop = null;
  if (!dir || !canFind(q)) { c.found = null; return; }
  findTimer = setTimeout(async () => {
    const me = findStop = new AbortController(), t0 = Date.now(), f = { q, only, names: [], texts: [], ms: Infinity }, again = c.found?.q === q && c.found.only === only; let timer = null;
    const show = () => { timer = null; if (me.signal.aborted || c.dir !== dir) return; c.found = f; if (p === PROJECT) renderDash(); }, soon = () => { if (!again) timer ??= setTimeout(show, f.names.length + f.texts.length < 20 ? 30 : 200); }; // 같은 것을 다시 찾을 때는 다 찾은 뒤에 바꾼다
    try {
      const res = await api(`/api/projects/code?${new URLSearchParams({ name: p, dir, find: q, ...(only && { only: 1 }) })}`, { signal: me.signal }); if (!res.ok) throw new Error((await res.json()).error); const rd = res.body.getReader(), dec = new TextDecoder(); let left = '';
      for (let x; !(x = await rd.read()).done;) { const l = (left + dec.decode(x.value, { stream: true })).split('\n'); left = l.pop(); for (const y of l) { const o = JSON.parse(y); if (o.name) f.names.push(o.name); else if (o.text) f.texts.push(o.text); else if (o.namesDone) Object.assign(f, { namesDone: true, moreNames: o.more }); else if (o.textDone) Object.assign(f, { textDone: true, more: o.more }); } if (l.length) soon(); }
    } catch (e) { if (me.signal.aborted) return; f.err = e.message; }
    f.namesDone = f.textDone = true; f.ms = Date.now() - t0; clearTimeout(timer); show();
  }, wait);
}
const codeKey = (p, dir, file) => `${p}\n${dir}\n${file}`;
function codeTab() {
  const c = codeOf(PROJECT), idle = IDLE.get(PROJECT), w = TIMES().code && c.dir ? c.folders?.find(x => x.path === c.dir) : null;
  if (c.err && !c.lists.size) return `<div class="dnote" role="alert">${esc(c.err)}</div>`;
  if (!c.folders || !idle?.list) return `<div class="dnote">${esc(tr('common.loading'))}</div>`;
  return w ? codeFiles(c, w) : codeDirs(c, idle);
}
function codeDirs(c, idle) {
  const free = new Set(idle.list.map(w => w.path)), used = c.folders.filter(w => !w.home && !free.has(w.path)), home = c.folders.filter(w => w.home), on = !!TIMES().code;
  const main = (w, small) => { const inner = `<b>${esc(folderName(w))}</b><small title="${esc(w.path)}">${small}</small>`; return on ? `<button type="button" class="cdf" data-codedir="${esc(w.path)}">${inner}</button>` : `<div class="cdf">${inner}</div>`; };
  const row = (w, small, acts = '', data = '') => `<li${data}>${w.home ? '<i class="wm" aria-hidden="true">M</i>' : WH.branch}${main(w, small)}${acts}</li>`, talk = (w, attr) => `<button type="button" class="qb" ${attr} aria-label="${esc(`${folderName(w)} · ${tr('wt.open')}`)}">${esc(tr('wt.open'))}</button>`;
  const swept = idle.swept ?? [], note = swept.length ? `<p class="wtnote">${esc(tr('wt.swept', { n: swept.length, names: swept.slice(0, 3).map(x => x.branch).join(', ') }))}</p>` : '';
  return `<section class="dsec plist idle">${home.length ? `<ul>${home.map(w => row(w, esc(tr('code.home')))).join('')}</ul>` : ''}${used.length ? `<h3>${esc(tr('code.used'))} · ${used.length}</h3><ul data-codeused>${used.map(w => row(w, esc(w.chats?.map(x => x.title).join(', ') || w.path), w.chats?.length ? talk(w, `data-codetalk="${esc(w.chats[0].id)}"`) : '')).join('')}</ul>` : ''}${idle.list.length ? `<h3>${esc(tr('code.idle'))} · ${idle.list.length}</h3><ul data-codeidle>${idle.list.map(w => { const left = leftWords(w), name = folderName(w);
    return row(w, left ? `<em>${esc(left)}</em>` : esc(w.path), `${talk(w, `data-wtopen="${esc(w.path)}"`)}<button type="button" class="qb stop" data-wtdel="${esc(w.path)}" aria-label="${esc(`${name} · ${tr('act.delete')}`)}">${esc(tr('act.delete'))}</button>`, ` data-files="${w.files}" data-commits="${w.commits}"`); }).join('')}</ul>` : ''}${note}</section>`;
}
function codeFiles(c, w) {
  const root = c.lists.get(''), here = currentCode?.p === PROJECT && currentCode.dir === c.dir ? currentCode.file : null, chat = folderChat(w), edits = Object.keys(c.state);
  const head = `<div class="cdhead">${c.folders.length > 1 ? `<button type="button" class="cdback" data-codeback aria-label="${esc(tr('code.back'))}" title="${esc(tr('code.back'))}">${CODE_IC.back}</button>` : ''}${w.home ? '<i class="wm" aria-hidden="true">M</i>' : WH.branch}<b>${esc(folderName(w))}</b><span title="${esc(chat)}">${esc(chat)}</span></div>
    <div class="srv-sbar"><input id="codeQ" type="search" value="${esc(c.q)}" placeholder="${esc(tr('code.find'))}" aria-label="${esc(tr('code.find'))}" autocomplete="off" spellcheck="false"><button type="button" class="srv-ftog${c.only ? ' on' : ''}" data-codeonly aria-pressed="${c.only}">${esc(tr('code.changed', { n: `${edits.length.toLocaleString()}${c.editMore ? '+' : ''}` }))}</button></div>`;
  if (!root) return `<section class="dsec cdtree">${head}<div class="dnote">${esc(tr('common.loading'))}</div></section>`;
  const q = c.q.trim().toLowerCase(), flat = q || c.only;
  const row = (f, name, deep, sub = '', no = false) => { const st = c.state[f], tag = st ? `<em class="${st}">${esc(tr(`code.${st}`))}</em>` : no ? `<em>${esc(tr('code.ignored'))}</em>` : '', open = CODE_DR.get(codeKey(PROJECT, c.dir, f));
    return `<button type="button" class="cdr${here === f ? ' sel' : ''}" data-id="${esc(f)}" data-codefile="${esc(f)}"${here === f ? ' aria-current="true"' : ''} style="--d:${deep}">${CODE_IC.file}<span>${esc(name)}${sub ? ` <small>${esc(sub)}</small>` : ''}</span>${open && codeDirty(open) ? `<i class="cddot" title="${esc(tr('code.unsaved'))}"></i>` : ''}${tag}</button>`; };
  let rows = '';
  if (flat) {
    const deepFind = q && canFind(q), r = c.found, cut = f => f.lastIndexOf('/'), hit = c.only ? edits.filter(f => f.toLowerCase().includes(q)).sort() : deepFind ? r?.names ?? [] : [...c.lists].flatMap(([d, l]) => l.files.map(f => d + f)).filter(f => f.toLowerCase().includes(q)), max = deepFind && !c.wide ? NAMES : CODE_ROWS, plus = !c.only && deepFind && r?.moreNames ? '+' : '';
    rows = hit.slice(0, max).map(f => row(f, f.slice(cut(f) + 1), 0, f.slice(0, Math.max(0, cut(f))))).join('') + (hit.length > max ? max === NAMES ? `<button type="button" class="cdmore" data-codewide>${esc(tr('code.moreNames', { n: `${hit.length - max}${plus}` }))}</button>` : `<p class="dnote">${esc(tr('code.more', { n: hit.length - max }))}</p>` : plus && c.wide ? `<p class="dnote">${esc(tr('code.moreText'))}</p>` : '');
    if (deepFind) rows = (rows && `<div class="${!c.only && oldFound(c) ? 'old' : ''}"><h3>${esc(tr('code.byName'))} · ${hit.length.toLocaleString()}${plus}</h3>${rows}</div>`) + foundRows(c, row); else rows ||= `<p class="dnote">${esc(tr('code.noMatch'))}</p>`;
  } else {
    // 폴더 하나에 많으면 나눠 그린다. 더 보기를 누르면 이어서 나온다
    const walk = (pre, deep) => { const l = c.lists.get(pre); if (!l) return `<p class="dnote">${esc(tr('common.loading'))}</p>`; const all = [...l.dirs.map(k => [k, true]), ...l.files.map(k => [k, false])], max = c.show.get(pre) ?? CODE_ROWS;
      return all.slice(0, max).map(([k, isDir]) => { if (!isDir) return row(pre + k, k, deep, '', l.ignored.has(k)); const d = `${pre}${k}/`, on = c.open.has(d); return `<button type="button" class="cdr dir${c.editDirs?.has(d) && !on ? ' edit' : ''}" data-id="${esc(d)}" data-codeopen="${esc(d)}" aria-expanded="${on}" style="--d:${deep}">${CODE_IC.chev}${CODE_IC.dir}<span>${esc(k)}</span></button>${on ? walk(d, deep + 1) : ''}`; }).join('') + (all.length > max ? `<button type="button" class="cdmore" data-codeshow="${esc(pre)}" style="padding-left:${24 + deep * 14}px">${esc(tr('code.moreNames', { n: `${(all.length - max).toLocaleString()}${l.more ? '+' : ''}` }))}</button>` : l.more ? `<p class="dnote">${esc(tr('code.dirMore', { n: all.length.toLocaleString() }))}</p>` : ''); };
    rows = walk('', 0) || `<p class="dnote">${esc(tr('code.empty'))}</p>`;
  }
  return `<section class="dsec cdtree">${head}<div class="${flat ? 'flat' : ''}">${rows}</div></section>`;
}
const oldFound = c => !c.found || c.found.q !== c.q.trim() || c.found.only !== c.only;
function foundRows(c, row) {
  const r = c.found, old = oldFound(c), n = r ? r.texts.reduce((a, f) => a + f.lines.length, 0) : 0, plus = r?.more || r?.texts.some(f => f.rest) ? '+' : '', busy = old || !r.textDone, head = `<h3 data-codefound="${busy ? '' : n}">${esc(tr('code.byText'))}${n ? ` · ${n.toLocaleString()}${plus}` : ''}${busy ? ` <span role="status">${esc(tr('code.finding'))}</span>` : ''}</h3>`;
  if (r?.err && !old) return `${head}<p class="dnote" role="alert">${esc(r.err)}</p>`; if (!n) return `${head}${busy ? '' : `<p class="dnote">${esc(tr('code.noText'))}</p>`}`;
  return `${head}<div class="cdhit${old ? ' old' : ''}">${r.texts.map(f => { const cut = f.file.lastIndexOf('/');
    return `${row(f.file, f.file.slice(cut + 1), 0, f.file.slice(0, Math.max(0, cut))).replace('data-id="', 'data-id="t:')}${f.lines.map(l => `<button type="button" class="cdl" data-id="${esc(`t:${f.file}:${l.n}`)}" data-codefile="${esc(f.file)}" data-line="${l.n}"><i>${l.n}</i><span>${esc(l.pre)}<mark>${esc(l.hit)}</mark>${esc(l.post)}</span></button>`).join('')}${f.rest ? `<button type="button" class="cdmore in" data-codefile="${esc(f.file)}" data-line="${f.lines.at(-1).n}">${esc(tr('code.moreLines'))}</button>` : ''}`; }).join('')}</div>${r.more ? `<p class="dnote">${esc(tr('code.moreText'))}</p>` : ''}`;
}
$('#dashBody').addEventListener('input', e => { if (e.target.id === 'codeQ' && PROJECT) { const c = codeOf(PROJECT); c.q = e.target.value; c.wide = false; findCode(); renderDash(); } });
$('#dashList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !PROJECT || PTAB !== 'code') return; const c = codeOf(PROJECT), d = b.dataset;
  if (d.codedir != null) { findStop?.abort(); Object.assign(c, codeFresh(d.codedir)); renderDash(); loadCode(); }
  else if (d.codeback != null) { findStop?.abort(); clearTimeout(findTimer); Object.assign(c, codeFresh(null)); renderDash(); }
  else if (d.codeopen != null) { const k = d.codeopen, p = PROJECT; if (c.open.has(k)) c.open.delete(k); else { c.open.add(k); loadDirs(p, c, [k, ...c.open].filter((x, i, a) => x.startsWith(k) && a.indexOf(x) === i && shownDir(c, x))).then(() => { if (p === PROJECT) renderDash(); }); } renderDash(); }
  else if (d.codeshow != null) { c.show.set(d.codeshow, (c.show.get(d.codeshow) ?? CODE_ROWS) + CODE_ROWS * 2); renderDash(); }
  else if (d.codeonly != null) { c.only = !c.only; findCode(0); renderDash(); }
  else if (d.codewide != null) { c.wide = true; renderDash(); }
  else if (d.codefile != null) openCode(PROJECT, c.dir, d.codefile, d.line ? { q: c.found?.q ?? '', line: Number(d.line) } : null);
  else if (d.codetalk != null) goTalk(d.codetalk);
});

// ---------- 파일 하나: 보고 고치고 저장한다 ----------
// 쓰던 것은 다른 화면에 다녀와도 남는다(CODE_DR, 이 창을 닫으면 사라진다). 비밀값이 들 수 있어 브라우저 저장소에는 적지 않는다
const CODE_DR = new Map(); let currentCode = null, codeSaid = null; // currentCode = { p, dir, file }, CODE_DR의 값 = { base, hash, text, readOnly, image, newer, clash, busy }
const codeDirty = f => f.text != null && f.text !== f.base, codeLeft = () => [...CODE_DR.values()].some(codeDirty), codeNow = () => currentCode && CODE_DR.get(codeKey(currentCode.p, currentCode.dir, currentCode.file));
addEventListener('beforeunload', e => { if (codeLeft()) { e.preventDefault(); e.returnValue = tr('code.leave'); } });
function dropClean() { for (const [k, f] of CODE_DR) if (!codeDirty(f) && f !== codeNow()) CODE_DR.delete(k); }
async function openCode(p, dir, file, go = null) { // go = { q, line } 내용 검색에서 왔다. 그 줄로 가서 찾은 글자를 칠한다
  if (es) { es.close(); es = null; }
  current = null; currentAgent = null; showPane('codeView'); const me = currentCode = { p, dir, file }; dropClean(); markSel(); screen('detail');
  if (!codeNow()) { $('#codeBody').innerHTML = '<div class="dskel"></div><div class="dskel"></div>'; codeHead(); const r = await codeCall({ name: p, dir, file }); if (currentCode !== me) return;
    if (r.error) { $('#codeBody').innerHTML = `<div class="fvno" role="alert">${esc(r.error)}</div>`; return; }
    CODE_DR.set(codeKey(p, dir, file), r.kind === 'image' ? { image: true } : { base: r.text, text: r.text, hash: r.hash, readOnly: r.readOnly ?? null }); }
  if (go) Object.assign(FIND, { on: true, q: go.q }); else if (!wide()) FIND.on = false;
  drawCode(); if (go) goLine(go.line); pollCode();
}
function codeHead() {
  const c = currentCode; if (!c) return; const f = codeNow(), w = CODE.get(c.p)?.folders?.find(x => x.path === c.dir), i = c.file.lastIndexOf('/') + 1, dirty = !!f && codeDirty(f), cl = f?.clash, left = cl ? clashLeft(cl) : 0;
  $('#codeView').dataset.dirty = dirty; $('#codeName').textContent = c.file.slice(i); $('#codeName').title = c.file;
  $('#codeSub').innerHTML = `${w ? `<span>${w.home ? CODE_IC.dir : WH.branch}${esc(folderName(w))}</span>` : ''}${i ? `<bdi dir="ltr">${esc(c.file.slice(0, i - 1))}</bdi>` : ''}`;
  $('#codeDot').hidden = !dirty; $('#codeUndo').hidden = !dirty || !!cl; $('#codeBack2').hidden = !cl;
  $('#codeSave').hidden = !f || !!f.readOnly || !!f.image; $('#codeSave').disabled = !dirty || !!f?.busy || left > 0;
  const can = !!f && !f.image && !cl; $('#codeFindBtn').hidden = !can; $('#codeFindBtn').setAttribute('aria-expanded', String(can && FIND.on)); $('#codeFind').hidden = !can || !FIND.on;
  $('#codeRo').hidden = !f?.readOnly; if (f?.readOnly) { $('#codeRo').textContent = tr(`code.ro.${f.readOnly}`); $('#codeRo').title = tr(`code.ro.${f.readOnly}Desc`); }
  const n = $('#codeNote'), say = codeSaid ?? (f?.newer && !cl ? { text: tr('code.newer') } : null); n.hidden = !say; n.textContent = say?.text ?? ''; n.classList.toggle('bad', !!say?.bad);
}
function codeSay(text, bad = false) { const me = codeSaid = { text, bad }; codeHead(); if (!bad) setTimeout(() => { if (codeSaid === me) { codeSaid = null; codeHead(); } }, 2500); }
function drawCode() {
  const c = currentCode, f = codeNow(), box = $('#codeBody'); if (!f) return; codeSaid = null;
  if (f.image) box.innerHTML = `<div class="fvimg"><img src="${esc(apiUrl(`/api/projects/code?${new URLSearchParams({ name: c.p, dir: c.dir, file: c.file, raw: 1 })}`))}" alt="${esc(c.file)}"></div>`;
  else if (f.clash) drawClash(f);
  else {
    box.innerHTML = `<div class="fvcode cdin"><pre class="fvn" aria-hidden="true"></pre><div class="cdbx"><pre class="fvh" aria-hidden="true"></pre><pre class="fvs" aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="${esc(tr('code.editAria', { name: c.file }))}"${f.readOnly ? ' readonly' : ''}></textarea></div></div>`;
    const t = box.querySelector('textarea'); t.value = f.text; t.oninput = () => { f.text = t.value; findIn(false); const was = $('#codeView').dataset.dirty; paintCode(); codeHead(); if (was !== $('#codeView').dataset.dirty) renderDash(); };
    t.onkeydown = e => { if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.isComposing || f.readOnly) return; e.preventDefault(); typeIn(t, /^\t/m.test(f.text) ? '\t' : '  '); };
    paintCode(); box.scrollTop = box.scrollLeft = 0; findIn(false);
  }
  codeHead();
}
const typeIn = (t, s) => { t.focus({ preventScroll: true }); if (!document.execCommand('insertText', false, s)) { t.setRangeText(s, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); } }; // ⌘Z로 되돌릴 수 있게 친 것처럼 넣는다
// 글자는 뒤의 pre가 보여 준다. 긴 파일은 먼저 색 없이 그리고, 잠깐 멈추면 색을 입힌다
let codePaint = 0, codeTimer = null;
async function paintCode() {
  const me = ++codePaint, c = currentCode, f = codeNow(), box = $('#codeBody'), pre = box.querySelector('.fvs'), num = box.querySelector('.fvn'); if (!pre) return; clearTimeout(codeTimer);
  const n = f.text.split('\n').length; if (Number(num.dataset.n) !== n) { num.dataset.n = n; num.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
  const color = async () => { const h = await codeHtml(c.file.split('/').pop(), f.text); if (me === codePaint && pre.isConnected) pre.innerHTML = `${h}\n`; };
  if (f.text.length > 30_000 || !window.hljs) { pre.textContent = `${f.text}\n`; codeTimer = setTimeout(color, 250); } else await color();
}
// 파일에서 찾기(⌘F). 글 위에 덮는 것은 화면에 보이는 줄만 그린다. 그래서 긴 파일에서 많이 찾아도 느려지지 않는다
const FIND = { on: false, q: '', hits: [], at: -1, starts: [] }; let findDraw = 0; // hits = 글자 위치, starts = 줄마다 시작하는 위치
const lineOf = i => { const s = FIND.starts; let a = 0, b = s.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (s[m] <= i) a = m; else b = m - 1; } return a; };
function findIn(fresh = true) {
  const f = codeNow(), q = FIND.on ? FIND.q.toLowerCase() : '', text = f?.text ?? '', was = FIND.hits[FIND.at] ?? 0; FIND.hits = []; FIND.starts = [0];
  if (q && text) { let low = text.toLowerCase(); if (low.length !== text.length) low = text; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) FIND.starts.push(i + 1); for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) FIND.hits.push(i); }
  const from = fresh ? $('#codeBody textarea')?.selectionStart ?? 0 : was, k = FIND.hits.findIndex(i => i >= from); FIND.at = FIND.hits.length ? Math.max(0, k) : -1;
  if (document.activeElement !== $('#codeFq')) $('#codeFq').value = FIND.q; drawFind();
}
function drawFind() {
  const n = FIND.hits.length, box = $('#codeBody'), pre = box.querySelector('.fvh'); $('#codeFn').textContent = !FIND.q ? '' : n ? `${(FIND.at + 1).toLocaleString()} / ${n.toLocaleString()}` : tr('code.noHit'); $('#codeFind').dataset.hits = n;
  for (const b of document.querySelectorAll('#codeFind [data-find="-1"], #codeFind [data-find="1"]')) b.disabled = !n;
  if (!pre) return; if (!n) { if (pre.firstChild) pre.textContent = ''; return; }
  const text = codeNow().text, lh = parseFloat(getComputedStyle(pre).lineHeight), top = box.getBoundingClientRect().top - pre.getBoundingClientRect().top, a = Math.max(0, Math.floor(top / lh) - 5), b = Math.ceil((top + box.clientHeight) / lh) + 5, len = FIND.q.length;
  let i = 0, j = n; const min = FIND.starts[a] ?? Infinity; while (i < j) { const m = (i + j) >> 1; if (FIND.hits[m] < min) i = m + 1; else j = m; }
  let html = ''; for (let line = -1, end = 0; i < n; i++) { const h = FIND.hits[i], l = lineOf(h); if (l > b) break; if (l !== line) { html += `${line < 0 ? '' : '</div>'}<div style="top:${l * lh}px">`; line = l; end = FIND.starts[l]; } html += `${esc(text.slice(end, h))}<mark${i === FIND.at ? ' class="at"' : ''}>${esc(text.slice(h, h + len))}</mark>`; end = h + len; }
  pre.innerHTML = html && `${html}</div>`;
}
// 지금 것이 보이게 옮긴다. 이미 보이면 그대로 둔다
function showHit() {
  const h = FIND.hits[FIND.at], t = $('#codeBody textarea'); if (h == null || !t) return; seeLine(lineOf(h)); t.setSelectionRange(h, h + FIND.q.length); drawFind();
  const box = $('#codeBody'), m = box.querySelector('.fvh mark.at'); if (!m) return; const r = m.getBoundingClientRect(), v = box.getBoundingClientRect(), num = box.querySelector('.fvn').offsetWidth; if (r.left < v.left + num) box.scrollLeft -= v.left + num - r.left + 40; else if (r.right > v.right - 20) box.scrollLeft += r.right - v.right + 80;
}
function seeLine(l) { const box = $('#codeBody'), t = box.querySelector('textarea'), lh = parseFloat(getComputedStyle(t).lineHeight), y = t.getBoundingClientRect().top - box.getBoundingClientRect().top + l * lh; if (y < lh || y > box.clientHeight - lh * 2) box.scrollTop += y - box.clientHeight / 3; }
function goLine(n) { findIn(); const k = FIND.hits.findIndex(i => lineOf(i) >= n - 1); if (k >= 0 && lineOf(FIND.hits[k]) === n - 1) { FIND.at = k; showHit(); } else seeLine(n - 1); } // 그사이 바뀌었으면 줄만 맞춘다
function stepFind(d) { const n = FIND.hits.length; if (!n) return; FIND.at = (FIND.at + d + n) % n; showHit(); }
function openFind() { const f = codeNow(), t = $('#codeBody textarea'); if (!f || f.image || f.clash) return; const s = t && f.text.slice(t.selectionStart, t.selectionEnd); if (s && s.length < 200 && !s.includes('\n')) FIND.q = s; FIND.on = true; codeHead(); $('#codeFq').value = FIND.q; findIn(); $('#codeFq').focus(); $('#codeFq').select(); }
function closeFind() { FIND.on = false; findIn(); codeHead(); $('#codeBody textarea')?.focus({ preventScroll: true }); }
$('#codeFq').oninput = e => { FIND.q = e.target.value; findIn(); if (FIND.hits.length) showHit(); };
$('#codeFq').onkeydown = e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } };
$('#codeFind').onclick = e => { const d = e.target.closest('[data-find]')?.dataset.find; if (d === '0') closeFind(); else if (d) stepFind(Number(d)); };
$('#codeFindBtn').onclick = () => FIND.on ? closeFind() : openFind();
$('#codeBody').addEventListener('scroll', () => { if (!FIND.hits.length || findDraw) return; findDraw = requestAnimationFrame(() => { findDraw = 0; drawFind(); }); }, { passive: true });
async function saveCode() {
  const c = currentCode, f = codeNow(); if (!f || f.busy || f.readOnly || f.image || !codeDirty(f) && !f.clash) return;
  if (f.clash) { if (clashLeft(f.clash)) return; f.text = clashText(f.clash); f.base = f.clash.text; f.hash = f.clash.hash; }
  const sent = f.text; f.busy = true; codeHead();
  const r = await codeCall(null, { json: { name: c.p, dir: c.dir, file: c.file, text: sent, base: f.base, hash: f.hash } }); f.busy = false; const here = codeNow() === f;
  if (r.error) return here && codeSay(r.error, true);
  if (r.parts) { f.clash = { parts: r.parts, text: r.text, hash: r.hash, pick: new Map(), cur: -1, open: new Set() }; if (here) drawCode(); return; }
  const typed = f.text !== sent, was = !!f.clash; f.clash = null; f.newer = false; f.base = r.text; f.hash = r.hash; // 저장하는 사이에 더 쓴 것은 남긴다
  if (!typed) f.text = r.text; else if (r.merged) { f.base = sent; f.hash = ''; } // 더 쓴 글은 합치기 전 것이 바탕이라 다음 저장 때 다시 합친다
  if (here) { const t = $('#codeBody textarea'); if (was || !t || t.value !== f.text) holdPlace(() => drawCode()); codeSay(tr(r.merged ? 'code.merged' : 'code.saved')); }
  const k = CODE.get(c.p); if (k) k.treeAt = k.editAt = 0; loadCode(); renderDash();
}
// 다시 그려도 보던 줄과 커서를 지킨다
function holdPlace(draw) { const box = $('#codeBody'), t = box.querySelector('.cdbx textarea'), at = [box.scrollTop, box.scrollLeft, t?.selectionStart, t?.selectionEnd, t && document.activeElement === t]; draw(); const n = box.querySelector('.cdbx textarea'); if (n && t) { n.setSelectionRange(at[2], at[3]); if (at[4]) n.focus({ preventScroll: true }); } box.scrollTop = at[0]; box.scrollLeft = at[1]; }
// 보는 동안 AI가 바꾸면 따라 바뀐다. 쓰던 것이 있으면 그대로 두고 알린다
async function pollCode() {
  const c = currentCode, f = codeNow(); if (!f || f.image || f.busy || f.clash || document.hidden) return;
  const r = await codeCall({ name: c.p, dir: c.dir, file: c.file, had: f.hash }); if (codeNow() !== f || f.busy || f.clash) return;
  if (r.error) return void (codeSaid?.text !== r.error && codeSay(r.error, true)); if (codeSaid?.bad) { codeSaid = null; codeHead(); } if (r.same || r.kind !== 'text') return;
  if (codeDirty(f)) { if (!f.newer) { f.newer = true; codeHead(); } return; }
  Object.assign(f, { base: r.text, text: r.text, hash: r.hash, readOnly: r.readOnly ?? null }); holdPlace(drawCode);
}

// ---------- AI가 바꾼 곳과 겹쳤을 때 ----------
const clashAt = c => c.parts.flatMap((p, i) => p.t === 'both' ? [i] : []), clashLeft = c => clashAt(c).filter(i => !c.pick.has(i)).length;
const clashPick = (c, i) => { const p = c.parts[i], r = c.pick.get(i); return r.w === 'hand' ? r.text === '' ? [] : r.text.split('\n') : r.w === 'both' ? [...p.ai, ...p.mine] : p[r.w]; };
const clashText = c => c.parts.flatMap((p, i) => p.t === 'both' ? clashPick(c, i) : p.lines).join('\n');
const lineWord = (at, n) => n > 1 ? tr('code.linesTo', { a: at, b: at + n - 1 }) : tr('code.lines', { a: at });
function drawClash(f) {
  const c = f.clash, all = clashAt(c), box = $('#codeBody'), left = clashLeft(c), at = all.indexOf(c.cur), top = box.querySelector('.cdclash') ? box.scrollTop : 0;
  const ln = (l, n, cls = '', mark = '') => l.map((x, i) => `<div class="ml ${cls}"><i>${n == null ? '' : n + i}</i><em>${mark}</em><code>${esc(x) || ' '}</code></div>`).join(''), btn = (w, i, key) => `<button type="button" data-clash="${w}" data-i="${i}">${esc(tr(key))}</button>`;
  const side = (who, l, n, cls, b, cut) => `<div class="sd"><div class="sh"><b>${esc(who)}</b><small>${l.length ? esc(lineWord(n, l.length)) : ''}</small>${b}</div>${l.length ? `<div class="sx">${ln(l, n, cls)}</div>` : `<div class="dl">${esc(tr(cut))}</div>`}</div>`;
  const body = c.parts.map((p, i) => {
    if (p.t === 'same') { const l = p.lines; return l.length < 9 || c.open.has(i) ? ln(l, p.at) : `${ln(l.slice(0, 3), p.at)}<button type="button" class="fd" data-clashopen="${i}">${esc(tr('code.fold', { n: l.length - 6 }))}</button>${ln(l.slice(-3), p.at + l.length - 3)}`; }
    if (p.t !== 'both') return ln(p.lines, p.t === 'mine' ? p.at : null, 'au', '+');
    const r = c.pick.get(i), no = all.indexOf(i) + 1, title = `<b>${no}. ${esc(p.mine.length ? lineWord(p.mineAt, p.mine.length) : lineWord(p.aiAt, p.ai.length))}</b>`, cls = `bk${c.cur === i ? ' at' : ''}`;
    if (r) { const l = clashPick(c, i); return `<div class="${cls} got" data-b="${i}"><div class="bh">${title}<span>${esc(tr(`code.got.${r.w}`))}</span>${btn('', i, 'code.again')}</div>${r.w === 'hand' ? `<textarea data-hand="${i}" wrap="off" spellcheck="false" autocapitalize="off" aria-label="${esc(`${no}. ${tr('code.hand')}`)}" rows="${r.text.split('\n').length}">\n${esc(r.text)}</textarea>` : l.length ? `<div class="sx">${ln(l, null)}</div>` : `<div class="dl">${esc(tr('code.cut'))}</div>`}</div>`; }
    return `<div class="${cls}" data-b="${i}"><div class="bh">${title}<span></span>${btn('both', i, 'code.both')}${btn('hand', i, 'code.hand')}</div>${side('AI', p.ai, p.aiAt, 'from-ai', btn('ai', i, 'code.useAi'), 'code.aiCut')}${side(tr('code.me'), p.mine, p.mineAt, 'from-me', btn('mine', i, 'code.useMine'), 'code.meCut')}</div>`;
  }).join('');
  const move = (d, key) => `<button type="button" class="${d < 0 ? 'pv' : 'nx'}" data-clashgo="${d}" aria-label="${esc(tr(key))}" title="${esc(tr(key))}">${CODE_IC.chev}</button>`;
  box.innerHTML = `<div class="cdclash"><div class="cdbar" role="status"><span><b>${esc(tr('code.clash', { n: all.length }))}</b><small>${esc(left ? tr('code.clashLeft', { done: all.length - left, left }) : tr('code.clashDone'))}</small></span>${move(-1, 'code.prev')}<small>${at < 0 ? '' : `${at + 1} / `}${all.length}</small>${move(1, 'code.next')}</div><div class="mg">${body}</div></div>`;
  box.scrollTop = top; codeHead();
}
$('#codeBody').addEventListener('input', e => { const i = e.target.dataset.hand, c = codeNow()?.clash; if (i != null && c) { c.pick.get(Number(i)).text = e.target.value; e.target.rows = e.target.value.split('\n').length; } });
$('#codeBody').addEventListener('click', e => {
  const b = e.target.closest('button'), f = codeNow(), c = f?.clash; if (!b || !c) return; const d = b.dataset;
  if (d.clash != null) { const i = Number(d.i), p = c.parts[i]; c.cur = i; if (!d.clash) c.pick.delete(i); else c.pick.set(i, { w: d.clash, ...(d.clash === 'hand' && { text: [...p.ai, ...p.mine].join('\n') }) }); drawClash(f); $(`#codeBody [data-b="${i}"] ${d.clash === 'hand' ? 'textarea' : 'button'}`)?.focus({ preventScroll: true }); }
  else if (d.clashopen != null) { c.open.add(Number(d.clashopen)); drawClash(f); }
  else if (d.clashgo != null) { const l = clashAt(c), k = l.indexOf(c.cur), go = Number(d.clashgo); c.cur = l[k < 0 ? go > 0 ? 0 : l.length - 1 : (k + go + l.length) % l.length]; drawClash(f); const x = $(`#codeBody [data-b="${c.cur}"]`), bar = $('#codeBody .cdbar'); $('#codeBody').scrollTop += x.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - 10; $(`#codeBody [data-clashgo="${go}"]`).focus({ preventScroll: true }); }
});
$('#codeSave').onclick = saveCode;
$('#codeUndo').onclick = () => { const f = codeNow(), t = $('#codeBody .cdbx textarea'); if (!f || !t) return; t.focus({ preventScroll: true }); t.select(); if (f.base) typeIn(t, f.base); else document.execCommand('delete'); t.setSelectionRange(0, 0); };
$('#codeBack2').onclick = () => { const f = codeNow(); if (f?.clash) { f.clash = null; drawCode(); } };
$('#codeBack').onclick = () => { showDash(); screen('list'); };
document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || document.querySelector('dialog[open]')) return; const k = e.key.toLowerCase(), here = !$('#codeView').hidden;
  if (k === 's' && !e.shiftKey && here) { e.preventDefault(); saveCode(); }
  else if (k === 'f' && e.shiftKey && $('#codeQ')?.offsetParent) { e.preventDefault(); $('#codeQ').focus(); $('#codeQ').select(); }
  else if (k === 'f' && !e.shiftKey && here && codeNow() && !codeNow().image && !codeNow().clash) { e.preventDefault(); openFind(); }
  else if (k === 'g' && here && FIND.on) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
});
