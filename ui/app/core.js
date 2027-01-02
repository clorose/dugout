const $ = s => document.querySelector(s);
const COLORS = { claude:'#d97706', codex:'#059669', glm:'#0284c7', agy:'#7c3aed', opencode:'#475569', cursor:'#db2777', me:'#4a5568' };
let ADAPTERS = [], current = null, es = null, autoscroll = true;
const adapterModel = a => a?.latest ? tr('common.latestAuto') : a?.model; // 기본 모델 이름. '최신 모델 자동'은 고른 언어로 쓴다
const input = $('#input');

const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// 알림·확인·글 받기 창. 브라우저의 alert·confirm·prompt는 데스크톱 앱(맥 웹뷰)에서 안 떠서 쓰지 않는다
//   popup(글) = 알림
//   popup(글, { title, rows, note, ok, danger }) = 확인(true/false). rows = [{ label, value?, mono?, route?: [from, to], chips?: string[] }]
//   popup(글, { value }) = 글 받기(글/취소는 null)
function popup(text, { title = '', rows = null, note = '', ok = '', danger = false, value = null } = {}) {
  return new Promise(done => {
    const d = document.createElement('dialog'), typed = value !== null, choice = typed || ok;
    const rowHtml = r => {
      const val = r.route ? `<span class="mono">${esc(r.route[0])}<span class="arr" aria-hidden="true">→</span>${esc(r.route[1])}</span>`
        : r.chips ? `<div class="ask-chips">${r.chips.map(c => `<span class="ask-chip" title="${esc(c)}">${esc(c)}</span>`).join('')}</div>`
        : `<span${r.mono ? ' class="mono"' : ''}>${esc(r.value)}</span>`;
      return `<div class="ask-row"><dt>${esc(r.label)}</dt><dd>${val}</dd></div>`;
    };
    const kvHtml = rows?.length ? `<dl class="ask-kv">${rows.map(rowHtml).join('')}</dl>` : '';
    const headHtml = title ? `<h3 class="ask-t">${esc(title)}</h3>` : '';
    const bodyHtml = text ? `<p class="ask-p">${esc(text)}</p>` : '';
    const noteHtml = note ? `<p class="ask-note">${esc(note)}</p>` : '';
    d.className = 'askbox'; d.tabIndex = -1; d.setAttribute('aria-label', title || text);
    d.innerHTML = `<form method="dialog" class="ask-f"><div class="ask-b">${headHtml}${bodyHtml}${kvHtml}${typed ? `<input value="${esc(value)}" aria-label="${esc(title || text)}" autocomplete="off" spellcheck="false">` : ''}${noteHtml}</div><div class="pb">${choice ? `<button type="button" class="btn ghost" data-no>${esc(tr('common.cancel'))}</button>` : ''}<button type="submit" class="btn${danger ? ' danger' : ''}" value="ok">${esc(ok || tr(typed ? 'common.save' : 'common.close'))}</button></div></form>`;
    d.querySelector('[data-no]')?.addEventListener('click', () => d.close(''));
    d.addEventListener('close', () => { const yes = d.returnValue === 'ok', v = d.querySelector('input')?.value; d.remove(); done(typed ? (yes ? v : null) : yes); });
    document.body.append(d); d.showModal();
    const i = d.querySelector('input'); if (i) { i.focus(); i.select(); } else d.focus({ preventScroll: true });
  });
}
// 다국어(i18n) 런타임 (lib/i18n.mjs + /api/i18n)
const I18N = { locale: 'ko', pref: 'auto', messages: {}, fallback: {} };
function tr(key, params) {
  const m = I18N.messages, fb = I18N.fallback;
  let s = Object.hasOwn(m, key) ? m[key] : Object.hasOwn(fb, key) ? fb[key] : key;
  if (params) s = s.replace(/\{([a-zA-Z0-9_]+)\}/g, (all, k) => (Object.hasOwn(params, k) && params[k] != null ? String(params[k]) : all));
  return s;
}
// 입력칸의 안내 문구. 글이 있는 동안은 비워 둔다 (WebKit에서 친 글과 겹쳐 보일 수 있다). 값을 코드로 바꾸면 hint(칸)을 부른다
//   한글을 조합하는 중에는 칸이 잠깐 빈 것으로 나온다. 그때는 되살리지 않고 조합이 끝난 뒤에 맞춘다
let composing = false;
function hint(ta, text) {
  if (text != null) { ta.dataset.hint = text; if (!ta.dataset.i18nAria) ta.setAttribute('aria-label', text); }
  if (ta.dataset.hint == null || (composing && !ta.value)) return;
  const want = ta.value ? '' : ta.dataset.hint; if (ta.placeholder !== want) ta.placeholder = want;
}
document.addEventListener('compositionstart', () => { composing = true; }, true);
document.addEventListener('compositionend', e => { composing = false; if (e.target.dataset?.hint != null) hint(e.target); }, true);
document.addEventListener('input', e => { if (e.target.dataset?.hint != null) hint(e.target); }, true);
function applyI18n() {
  document.documentElement.lang = I18N.locale || 'ko';
  const sel = $('#langSel'); if (sel) sel.value = I18N.pref || 'auto';
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tr(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = tr(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) { const t = tr(el.dataset.i18nPlaceholder); if (el.tagName === 'TEXTAREA') hint(el, t); else el.placeholder = t; }
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = tr(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', tr(el.dataset.i18nAria));
  if (!/Mac/.test(navigator.platform)) for (const k of document.querySelectorAll('kbd[data-mod]')) k.textContent = `Ctrl+${k.dataset.mod}`;
  for (const h of document.querySelectorAll('.bighint')) h.textContent = matchMedia('(pointer:coarse)').matches ? '' : tr('common.modEnterSend', { mod: /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl' });
  if (typeof lastFiltersHtml !== 'undefined') { lastFiltersHtml = ''; lastTagHtml = ''; lastDashHtml = ''; feedHtml = ''; }
  if (typeof renderHow === 'function') renderHow();
  if (typeof renderSet === 'function') renderSet();
  if (typeof lastView !== 'undefined' && lastView && current) applyView(lastView); // 열려 있는 대화도 고른 언어로 다시 그린다 (역할·표결·제안 이름)
  if (typeof DASHDATA !== 'undefined' && DASHDATA) {
    renderNav();
    if (typeof inHq === 'function' && inHq()) renderHq(); else renderDash();
  }
}
async function loadI18n(langQuery = '') {
  try {
    const q = langQuery ? `?lang=${encodeURIComponent(langQuery)}` : '';
    const r = await api(`/api/i18n${q}`).then(x => x.json());
    if (!r?.messages) return false;
    I18N.locale = r.locale; I18N.pref = r.pref; I18N.messages = r.messages; I18N.fallback = r.fallback || r.messages;
  } catch { return false; }
  applyI18n(); // 문구를 못 받았으면 부르지 않는다. 화면의 글이 키 이름으로 바뀐다
}
$('#langSel')?.addEventListener('change', async e => {
  const pref = e.target.value;
  try { localStorage.setItem('dugout:lang', pref); } catch {}
  try {
    const r = await api('/api/i18n', { json: { locale: pref } }).then(x => x.json());
    if (r && r.messages) { I18N.locale = r.locale; I18N.pref = r.pref; I18N.messages = r.messages; I18N.fallback = r.fallback || r.messages; }
  } catch {}
  applyI18n(); drawTimes(); drawNote(); drawIgn(); drawUpd(); drawFont();
});
// 참가자 ID(claude, claude-2…)와 CLI 이름(claude)은 다르다. 색은 CLI 이름으로 고른다
const memberOf = id => curState?.members.find(m => m.id === id);
const cliOf = id => memberOf(id)?.cli ?? String(id).replace(/-\d+$/, '');
const colorOf = id => COLORS[id] ?? COLORS[cliOf(id)] ?? '#64748b';
const initial = label => [...(label || '?')][0].toUpperCase();
// 같은 CLI가 여럿이면 이름 끝 번호(Claude 2)를 아바타 귀퉁이에 붙인다
// 그림은 Discord와 같은 공식 로고(discord/avatars, 출처는 SOURCES.md). 그림이 없는 참가자만 색 네모에 첫 글자
const FACES = new Set(['agy', 'chair', 'claude', 'codex', 'cursor', 'glm', 'opencode']);
const faceOf = id => FACES.has(id) ? id : FACES.has(cliOf(id)) ? cliOf(id) : null;
// 테두리 색(0 = 없음, 1~3): 한 프로젝트에 같은 AI가 둘 이상일 때만 서로 다르게 둘러 구분한다. 하나뿐이면 두르지 않는다.
//   프로젝트가 섞인 목록(진행 중, 열린 세션 등)에서는 직접 고른 색만 두른다. 거기서는 색이 무엇을 구분하는지 알 수 없다 (list.js rowSeed)
//   한 번 정한 색은 다른 대화가 열리고 닫혀도 바뀌지 않게 적어 둔다. 우클릭에서 고른 색이 먼저다
const readVars = k => { try { const o = JSON.parse(localStorage.getItem(k) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const AV_VARS = readVars('dugout:avvar');
// 같은 묶음끼리 색을 나눈다 → { id: 색 }. kept에는 새로 정한 색을 더한다 (순수 함수)
function shareVars(items, picked, kept) {
  const groups = {}, out = {};
  for (const x of items) (groups[x.key] ??= []).push(x.id);
  for (const ids of Object.values(groups)) {
    const n = [Infinity, 0, 0, 0], of = id => picked[id] ?? (kept[id] || null); // 둘 이상이면 모두 두른다. 두르지 않는 것(0)은 사용자가 고를 때만
    for (const id of ids) if (of(id) != null) n[of(id)]++;
    for (const id of ids) if (of(id) == null) { const v = n.indexOf(Math.min(...n)); kept[id] = v; n[v]++; }
    for (const id of ids) out[id] = picked[id] ?? (ids.length > 1 ? kept[id] : 0);
  }
  return out;
}
let VARS = { d: null, m: {} };
function varOf(seed) {
  if (!seed) return 0;
  if (VARS.d !== DASHDATA && DASHDATA) {
    const all = [...new Map([...(DASHDATA.sessions ?? []), ...rooms(DASHDATA).filter(r => r.mode === 'solo')].map(x => [x.id, x])).values()].sort((a, b) => !!a.archived - !!b.archived || (a.id < b.id ? -1 : 1));
    const kept = readVars('dugout:avauto'), was = JSON.stringify(kept);
    VARS = { d: DASHDATA, m: shareVars(all.map(x => ({ id: x.id, key: `${x.projectName ?? ''}|${x.agent ?? x.members?.[0]?.cli}` })), AV_VARS, kept) };
    if (JSON.stringify(kept) !== was) try { localStorage.setItem('dugout:avauto', JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-500)))); } catch {}
  }
  return VARS.m[seed] ?? AV_VARS[seed] ?? 0;
}
function setAvVar(seed, v) { AV_VARS[seed] = v; VARS.d = null; try { localStorage.setItem('dugout:avvar', JSON.stringify(AV_VARS)); } catch {} renderDash(); }
// 채팅 상단 고정(핀)
const PINNED = new Set((() => { try { const a = JSON.parse(localStorage.getItem('dugout:pins') || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } })());
function togglePin(id) {
  if (PINNED.has(id)) PINNED.delete(id); else PINNED.add(id);
  try { localStorage.setItem('dugout:pins', JSON.stringify([...PINNED].slice(-200))); } catch {}
  renderDash();
}
const PIN_SVG = () => `<svg class="pin-ic" viewBox="0 0 24 24" aria-label="${esc(tr('act.pinned'))}" title="${esc(tr('act.pin'))}"><path d="M12 17v5M9 4h6l1 6 3 2v2H5v-2l3-2z"/></svg>`;
const av = (id, label, cls = '', seed = null) => {
  const v = seed ? varOf(seed) : 0;
  return `<div class="av ${cls}${v ? ` v${v}` : ''}" style="background:${faceOf(id) ? `url(${apiUrl(`/avatars/${faceOf(id)}.png`)}) center/cover` : colorOf(id)}">${faceOf(id) ? '' : esc(initial(label))}${/ \d+$/.test(label ?? '') ? `<sub>${label.match(/\d+$/)[0]}</sub>` : ''}</div>`;
};
// 맡은 일: 지금 맡은 것. 메시지 옆에는 그 말을 할 때 맡았던 것(e.role)을 보여 준다
// 역할 이름은 서버와 기록에 한국어로 남는다 (차례·판정에 쓴다). 보여 줄 때와 입력을 받을 때만 고른 언어로 바꾼다
const DUTY_KEY = { 설계자: 'architect', 회의론자: 'skeptic', 현실주의자: 'realist', 크리틱: 'critic', 공격: 'attack', 방어: 'defense', 검사: 'prosecutor', 변호: 'advocate', 아이디어: 'ideas' };
const dutyName = n => DUTY_KEY[n] ? tr(`duty.${DUTY_KEY[n]}.name`) : (n ?? '');
const dutyCanon = s => Object.keys(DUTY_KEY).find(n => dutyName(n).toLowerCase() === String(s ?? '').trim().toLowerCase()) ?? s;
const dutyDefault = n => DUTY_KEY[n] ? tr(`duty.${DUTY_KEY[n]}.text`) : '';
const isDutyDefault = (n, d) => !!DUTY_KEY[n] && (d === STYLES.duties[n] || d === dutyDefault(n));
const dutyShown = r => isDutyDefault(r.name, r.duty) ? dutyDefault(r.name) : r.duty;
const roleText = r => [dutyName(r.name), dutyShown(r)].filter(Boolean).join(': ');
const roleWord = id => { const r = curState?.mode === 'solo' ? null : memberOf(id)?.role; return r ? roleText(r) : ''; };
const labelOf = id => id === 'chair' ? tr('common.chair') : memberOf(id)?.label ?? ADAPTERS.find(a => a.id === id)?.label ?? id;

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
// 시각 표시. 설정 → 화면에서 12·24시간제를 고르고, 고르지 않았으면 언어에서 흔히 쓰는 대로 쓴다
const clockOf = () => (typeof DASHDATA !== 'undefined' && DASHDATA?.times?.clock) || (/^h1/.test(new Intl.DateTimeFormat(I18N.locale || 'ko-KR', { hour: 'numeric' }).resolvedOptions().hourCycle) ? 12 : 24);
const clockOpt = () => ({ hour: 'numeric', minute: '2-digit', hourCycle: clockOf() === 24 ? 'h23' : 'h12' });
const hm = ts => new Date(ts).toLocaleTimeString(I18N.locale || 'ko-KR', clockOpt());
// 이어지는 말 왼쪽의 좁은 자리에는 오전·오후를 빼고 쓴다. 넣으면 옆 글과 겹친다
const hmShort = ts => new Intl.DateTimeFormat(I18N.locale || 'ko-KR', clockOpt()).formatToParts(new Date(ts)).filter(p => p.type !== 'dayPeriod').map(p => p.value).join('').trim();
function dayLabel(ts) {
  const now = Date.now();
  if (sameDay(ts, now)) return tr('time.today');
  if (sameDay(ts, now - 864e5)) return tr('time.yesterday');
  return new Date(ts).toLocaleDateString(I18N.locale || 'ko-KR', { month:'long', day:'numeric', weekday:'long' });
}

// 붙인 그림 "[이미지/Image/画像/图片: …/uploads/이름]"을 작은 그림으로 보여 준다 (lib/uploads.mjs). 누르면 크게 연다
//   한 번 뜬 그림의 크기는 기억해서 다시 그릴 때 처음부터 그 자리를 차지하게 한다. 안 그러면 그릴 때마다 대화 길이가 바뀌어 보던 자리가 밀린다 (크기를 적는 곳은 input.js stickEnd)
const IMG_SIZE = {}; // 파일 이름 → style
// 채팅에는 화면 크기만큼 줄인 그림을 넣는다 (lib/small.mjs). 원본은 누르면 연다
const smallUrl = (u, px) => `${u}${u.includes('?') ? '&' : '?'}small=${px}`;
const imgSize = (w, h, big) => { const k = big ? Math.min(1, 640 / w, 480 / h) : Math.min(1, 240 / w, 180 / h); return `width:${Math.round(w * k)}px;height:auto;aspect-ratio:${w}/${h}`; };
// 폰에서는 그림과 HTML을 누르기 전에 불러오지 않는다 (밖의 신호로 볼 때 느리고 데이터를 쓴다). 한 번 누른 것은 다시 그려도 보인다
const TAPPED = new Set(), later = (key, name, html) => wide() || TAPPED.has(key) ? html : `<button type="button" class="later" data-later="${esc(key)}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4 4 3 3-2.5 4 3.5"/></svg><span>${name}</span><small>${esc(tr('vis.tap'))}</small></button>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-later]'); if (!b) return; TAPPED.add(b.dataset.later);
  if (b.closest('#log')) drawLog(lastView); else if (HIST) { const l = $('#agentBody'), top = l.scrollTop; drawTurns(HIST.who); l.scrollTop = top; }
});
const withImgs = h => h.replace(/\[(?:이미지|Image|画像|图片): [^\]\s]*\/uploads\/(\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp))\]/g, (_, n) => later(n, esc(tr('chat.pastedImage')), `<a class="upimg" href="${apiUrl(`/api/upload/${n}`)}" target="_blank" rel="noopener"><img src="${smallUrl(apiUrl(`/api/upload/${n}`), 480)}" alt="${esc(tr('chat.pastedImage'))}" loading="lazy"${IMG_SIZE[n] ? ` style="${IMG_SIZE[n]}"` : ''} data-up="${n}"></a>`));
// 답을 화면에 그린다: 표, 링크, 목록(들여쓰기), 인용, 구분선, 제목, 굵게, 코드. 먼저 esc하므로 답에 든 태그는 글자로만 보인다.
// 링크는 http(s)만 건다. 주소 뒤에 바로 붙은 한글은 주소로 보지 않는다
// 답에 띄운 그림과 HTML (lib/visuals.mjs). HTML은 틀 안에 가둬서 보여 주고, 높이는 그 안에서 알려 준 대로 맞춘다
//   Orca 채팅은 vis = { orca: 세션 }. 답에 적힌 `::orca-visual{file=… title=…}` 줄을 Orca에서 읽어 와 보인다 (lib/orca-chat.mjs의 chatVisual)
//   지난 대화는 vis에 url도 넣어 옮겨 둔 그림을 읽는다 (archVisUrl)
//   vis = { id: 방, map: { 답에 적힌 경로: shown의 이름 | { no: 못 띄우는 까닭 } } }    알려 준 높이는 기억해서 다시 그려도 보던 자리가 밀리지 않게 한다
const VIS_H = {}, VIS_MAX = 1200, visUrl = (id, n) => apiUrl(`/api/rooms/${encodeURIComponent(id)}/${n.startsWith('file?') ? '' : 'shown/'}${n}`), orcaVisUrl = (id, n) => apiUrl(`/api/sessions/${encodeURIComponent(id)}/visual/${n}`), archVisUrl = (id, n) => apiUrl(`/api/archive/shown?id=${encodeURIComponent(id)}&name=${n}`);
const visFrame = (id, n, title, url = visUrl) => `<iframe src="${url(id, n)}" title="${title}" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy"${VIS_H[n] ? ` style="height:${VIS_H[n]}px"` : ''}></iframe>`;
const visFig = (id, n, name, url) => later(n, name, `<figure class="vis"><figcaption><span>${name}</span><button type="button" data-visbig="${n}" aria-label="${esc(tr('common.expand'))}" title="${esc(tr('common.expand'))}">${ICON.grow}</button></figcaption>${visFrame(id, n, name, url)}</figure>`);
//   loose = map에 없으면(그 형식을 모르던 버전이 적은 답) 대화의 폴더에 남은 파일을 바로 띄운다 (fileview.js와 같은 길, lib/files.mjs)
const SOUND = /\.(?:mp3|m4a|aac|wav|og[ga]|opus|flac|mp4|m4v|mov|webm)$/i, LOOSE = /^(?!(?:https?|data|blob):).+\.(?:png|jpe?g|gif|webp|svg|html?|mp3|m4a|aac|wav|og[ga]|opus|flac|mp4|m4v|mov|webm)$/i;
function visHtml(vis, title, path) {
  const v = Object.hasOwn(vis.map, path) ? vis.map[path] : `file?raw=1&path=${encodeURIComponent(path.replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[k]))}`, name = title || path.split('/').pop(), url = vis.url ?? visUrl;
  if (v?.no) return `<div class="visno">${name} · ${esc(tr(`vis.${v.no}`))}</div>`;
  if (SOUND.test(v)) return visMedia(vis.id, v, name, url); // media.js
  return /\.html?$/i.test(v) ? visFig(vis.id, v, name, url)
    : later(v, name, `<a class="upimg made" href="${url(vis.id, v)}" target="_blank" rel="noopener"><img src="${smallUrl(url(vis.id, v), 1280)}" alt="${name}" loading="lazy"${IMG_SIZE[v] ? ` style="${IMG_SIZE[v]}"` : ''} data-up="${v}"></a>`);
}
//   파일 링크([이름](경로))는 이름만 보이고, 누르면 그 파일을 연다 (fileview.js). 연 문서를 그릴 때는 vis = { doc: true }: 제목 크기를 나누고 문서 속 그림을 띄운다
const isPath = t => /^file:\/\//i.test(t) || (!/^(?:[a-z][a-z0-9+-]*:(?!\d)|\/\/|#)/i.test(t) && (/\.\w{1,10}(?:#.*|:[\d:-]+)?$/.test(t) || (t.includes('/') && (/^(?:~|\.{1,2})?\//.test(t) || !/\s/.test(t)))));
const TARGET = '\\(\\s*(?:&lt;([^\\n]+?)&gt;|((?:[^()\\n]|\\([^()\\n]*\\))+?))(?:\\s+&quot;[^\\n]*?&quot;)?\\s*\\)', FLINK = new RegExp(`(?<!!)\\[([^\\]\\n]+)\\]${TARGET}`, 'g'), FIMG = new RegExp(`!\\[([^\\]\\n]*)\\]${TARGET}`, 'g');
function md(s, vis) {
  const orca = vis?.orca, doc = vis?.doc; if (orca || doc) vis = null;
  if (vis) vis = { ...vis, map: Object.fromEntries(Object.entries(vis.map).map(([k, v]) => [esc(k), v])) };
  s = esc(String(s ?? '').replace(/[\u0000\u0001]/g, ''));
  const pres = [], keep = [], hold = h => `\u0001${keep.push(h) - 1}\u0001`;
  s = s.replace(/```[\w-]*\n([\s\S]*?)```/g, (_, c) => `\u0000${pres.push(c) - 1}\u0000`);
  const link = (u, t) => hold(`<a href="${u}" target="_blank" rel="noopener noreferrer">`) + t + hold('</a>');
  const inline = t => t.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${c}</code>`))
    .replace(FIMG, (all, alt, a, b) => !doc ? all : isPath(a ?? b) ? hold(`<img data-fimg="${a ?? b}" alt="${alt}">`) : alt)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)/g, (_, w, u) => link(u, w.replace(/https?:\/\//g, hold)))
    .replace(/\[([^\]\n]+)\]\(talk:([^\s()<>&"']+)\)/g, (_, w, id) => `${hold(`<button type="button" class="tlk" data-talk="${id}">`)}${w}${hold('</button>')}`) // 코치가 말한 채팅 (coach.js의 goTalk)
    .replace(FLINK, (all, w, a, b) => isPath(a ?? b) ? `${hold(`<button type="button" class="flk" data-file="${a ?? b}">`)}${w}${hold('</button>')}` : doc && b?.startsWith('#') ? w : all)
    .replace(/https?:\/\/(?:&amp;|[\w\-.~:/?#@!$'+,=%])+/g, u => { const end = u.match(/[.,:!?']+$/)?.[0] ?? '', url = u.slice(0, u.length - end.length); return link(url, hold(url)) + end; })
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\u0001(\d+)\u0001/g, (_, i) => keep[i]);
  const out = []; let para = [], list = null, quote = [], m;
  const flushP = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const flushL = () => { if (list) out.push(`<${list.tag}>${list.items.map(i => `<li${i.v ? ` value="${i.v}"` : ''}${i.d ? ` class="in${i.d}"` : ''}>${inline(i.t)}</li>`).join('')}</${list.tag}>`); list = null; };
  const flushQ = () => { if (quote.length) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; };
  const flush = () => { flushP(); flushL(); flushQ(); };
  const item = (tag, pad, t, v) => { flushP(); flushQ(); if (list?.tag !== tag) { flushL(); list = { tag, items: [] }; } list.items.push({ t, v, d: Math.min(3, Math.floor(pad.replace(/\t/g, '    ').length / 2)) }); };
  // 표: 머리 줄 바로 아래에 |---|:--:| 줄이 와야 표다. 칸 안의 \|는 글자다
  const cells = l => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  const isRule = l => /\|/.test(l ?? '') && cells(l).every(c => /^:?-+:?$/.test(c));
  const lines = s.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (/^\u0000\d+\u0000$/.test(line.trim())) { flush(); out.push(line.trim()); }
    else if (!line.trim()) flush();
    else if (vis && (m = line.match(/^\s*!\[([^\]\n]*)\]\((?:&lt;)?(.+?)(?:&gt;)?\)\s*$/)) && (Object.hasOwn(vis.map, m[2]) || (vis.loose && LOOSE.test(m[2])))) { flush(); out.push(visHtml(vis, m[1].trim(), m[2])); }
    else if ((m = line.match(/^\s*::orca-visual\{(.*\bfile=&quot;([\w-][\w.-]*\.html)&quot;.*)\}\s*$/))) { flush(); const name = m[1].match(/title=&quot;(.*?)&quot;/)?.[1] || m[2]; out.push(orca ? visFig(orca, m[2], name, orcaVisUrl) : `<div class="visno">${name} · ${esc(tr('vis.orca'))}</div>`); }
    else if (line.includes('|') && isRule(lines[n + 1]) && cells(line).length === cells(lines[n + 1]).length) {
      flush();
      const head = cells(line), side = cells(lines[++n]).map(c => c.endsWith(':') ? (c.startsWith(':') ? ' class="c"' : ' class="r"') : ''), rows = [];
      while (lines[n + 1]?.includes('|')) rows.push(cells(lines[++n]));
      const row = (l, tag) => `<tr>${head.map((_, i) => `<${tag}${side[i]}>${inline(l[i] ?? '')}</${tag}>`).join('')}</tr>`;
      out.push(`<div class="tw"><div><table><thead>${row(head, 'th')}</thead><tbody>${rows.map(l => row(l, 'td')).join('')}</tbody></table></div></div>`);
    }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); }
    else if ((m = line.match(/^(#{1,6}) (.*)/))) { flush(); const h = doc ? `h${m[1].length}` : 'h4'; out.push(`<${h}>${inline(m[2])}</${h}>`); }
    else if ((m = line.match(/^\s*&gt; ?(.*)/))) { flushP(); flushL(); quote.push(m[1]); }
    else if ((m = line.match(/^(\s*)[-*] (.*)/))) item('ul', m[1], m[2]);
    else if ((m = line.match(/^(\s*)(\d+)\. (.*)/))) item('ol', m[1], m[3], m[2]);
    else { flushL(); flushQ(); para.push(line); }
  }
  flush();
  return withImgs(out.join('')).replace(/\u0000(\d+)\u0000/g, (_, i) => `<div class="cb"><pre>${pres[i]}</pre><button type="button" data-copycode aria-label="${esc(tr('act.copy'))}" title="${esc(tr('act.copy'))}">${ICON.copy}</button></div>`);
}
// 본문 아래에 제안 문안을 인용 블록으로 붙인다 (제안과 찬반은 발언 끝 JSON 블록에서 따로 저장된다)
const bodyHtml = (text, proposal, vis) => md(text, vis) + (proposal ? `<div class="prop"><div class="pl">📌 ${esc(propName(proposal.name))}</div>${md(proposal.text)}</div>` : '');
const propName = n => n === '의장 결론' ? tr('room.chairConclusion') : n === '제안' ? tr('prop.first') : String(n ?? '').replace(/^수정안 (\d+)$/, (_, i) => tr('prop.revision', { n: i })); // 서버가 적어 둔 제안 이름을 고른 언어로 보여 준다
const voteClass = v => /형식 오류/.test(v) ? 'stale' : /반대/.test(v) ? 'no' : 'yes';
const voteIcon = v => ({ stale:'⚠️', no:'👎', yes:'👍' })[voteClass(v)];
// 제안 등록은 인용 블록 제목으로 보이니 칩은 찬반·형식 오류만
const voteText = v => v === '찬성' ? tr('vote.yes') : v === '반대' ? tr('vote.no') : /^형식 오류/.test(v) ? tr('vote.bad') : v; // 서버가 한국어로 적어 둔 표를 고른 언어로 보여 준다
const chip = v => v && !/등록/.test(v) ? `<div class="chips"><span class="chip ${voteClass(v)}">${voteIcon(v)} ${esc(voteText(v))}</span></div>` : '';

// 메시지 한 줄. cont = 같은 사람이 5분 안에 이어 말한 것 (이름·아바타 생략)
// 토큰 수: 1만 이상은 "3.4만", 그 아래는 "8,400"
const tok = n => n >= 10000 ? new Intl.NumberFormat(I18N.locale || 'ko', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString();
const sumUsage = entries => entries.reduce((a, e) => { const u = e.usage ?? e.used; return u ? { input: a.input + u.input, cached: a.cached + u.cached, output: a.output + u.output } : a; }, // used = /clear로 비운 앞 대화가 쓴 것
  { input: 0, cached: 0, output: 0 });
const usageText = u => tr('tok.usage', { in: tok(u.input), cache: u.cached ? tr('tok.cache', { n: tok(u.cached) }) : '', out: tok(u.output) });

// 답장·복사 버튼과 토큰 수(title)는 글을 가리지 않게 말 아래 줄에 둔다
// 대화처럼 긴 목록을 다시 그릴 때 바뀐 덩어리만 바꾼다. 전부 다시 그리면 대화가 길수록 화면이 멈춘다
//   parts = 덩어리의 html 목록. 앞뒤로 같은 것은 두고 가운데만 갈아 끼운다    keep = 이 함수가 모르는 채로 둘 요소. 그 밖에 끼어든 것(오류 글 등)은 지운다
//   펼친 칸은 화면이 이미 그 상태라서 펼침만 다른 것은 같은 것으로 본다
//   그림과 HTML의 기억해 둔 크기(IMG_SIZE, VIS_H)만 다른 것도 같다. 다르게 보면 크기를 안 뒤 한 번 더 새로 켜진다
const sameKey = html => html.replace(/(data-(?:patch|k)="[^"]*") ?(?:open)?/g, '$1').replace(/ style="(?:height:\d+px|width:\d+px;height:auto;aspect-ratio:\d+\/\d+)"/g, '');
function patchParts(box, parts, keep = null) {
  const old = box.parts ?? [], next = parts.map(html => ({ html, key: sameKey(html) })), n = Math.min(old.length, next.length);
  let a = 0, z = 0;
  while (a < n && old[a].key === next[a].key) a++;
  while (z < n - a && old[old.length - 1 - z].key === next[next.length - 1 - z].key) z++;
  const head = old.slice(0, a), tail = old.slice(old.length - z), fresh = next.slice(a, next.length - z), add = document.createDocumentFragment();
  for (const p of fresh) { const t = document.createElement('template'); t.innerHTML = p.html; p.nodes = [...t.content.childNodes]; add.append(t.content); }
  const stay = new Set([...head, ...tail].flatMap(p => p.nodes));
  for (const x of [...box.childNodes]) if (!stay.has(x) && x !== keep) x.remove();
  box.insertBefore(add, tail.find(p => p.nodes.length)?.nodes[0] ?? null);
  box.parts = [...head, ...fresh, ...tail];
}
// 목록처럼 자주 바뀌는 칸을 다시 그릴 때 달라진 곳만 고친다. 통째로 바꾸면 줄마다 로고와 도는 표시가 새로 시작해 깜빡인다
//   같은 줄인지는 data-*의 id로 알아본다. 없으면 같은 태그·클래스끼리 차례로 맞춘다
const rowKey = n => { if (n.nodeType !== 1) return n.nodeType; const d = n.dataset ?? {}; return `${n.nodeName} ${d.id ?? d.agent ?? d.sid ?? d.arch ?? d.trash ?? d.go ?? d.f ?? d.p ?? d.n ?? d.tab ?? n.getAttribute('class')?.split(' ')[0] ?? ''}`; };
function syncHtml(box, html) { const t = document.createElement('template'); t.innerHTML = html; syncKids(box, t.content); }
function syncKids(box, from) {
  const free = new Map(), pairs = []; for (const n of box.childNodes) { const k = rowKey(n); free.has(k) ? free.get(k).push(n) : free.set(k, [n]); }
  for (const n of [...from.childNodes]) pairs.push([free.get(rowKey(n))?.shift(), n]);
  for (const l of free.values()) for (const n of l) n.remove();
  let at = box.firstChild;
  for (const [old, n] of pairs) {
    if (!old) { box.insertBefore(n, at); continue; }
    if (old === at) at = at.nextSibling; else box.insertBefore(old, at);
    if (old.isEqualNode(n)) continue;
    if (n.nodeType !== 1) { old.data = n.data; continue; }
    for (const a of [...old.attributes]) if (!n.hasAttribute(a.name)) old.removeAttribute(a.name);
    for (const a of n.attributes) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    syncKids(old, n);
  }
}
// 마지막 말의 버튼은 늘 보인다
function markLast(box) { const l = [...box.children].findLast(x => x.matches('.turn, .m:not(.live)')); for (const x of box.querySelectorAll(':scope > .last')) if (x !== l) x.classList.remove('last'); l?.classList.add('last'); }
// html이 없으면 before만 (답이 아니라 거기까지 한 일). took = 답에 걸린 초 (모르면 비운다)
const tookText = n => n < 60 ? tr('time.sec', { n }) : n < 3600 ? [tr('time.min', { n: Math.floor(n / 60) }), n % 60 && tr('time.sec', { n: n % 60 })].filter(Boolean).join(' ') : [tr('time.hour', { n: Math.floor(n / 3600) }), Math.floor(n % 3600 / 60) && tr('time.min', { n: Math.floor(n % 3600 / 60) })].filter(Boolean).join(' ');
function msg({ id, label, role, model, ts, took, html = null, vote, cont, me, title, before = '', after = '', coach = false }) {
  const acts = `<span class="macts"><button type="button" class="qte" data-quote aria-label="${esc(tr('act.reply'))}" title="${esc(tr('act.replyTo'))}">${ICON.quote}</button><button type="button" class="cpy" data-copy aria-label="${esc(tr('act.copy'))}" title="${esc(tr('act.copy'))}">${ICON.copy}</button>${title ? `<small>${title}</small>` : ''}</span>`, main = html == null ? before : `${before}<div class="text">${html}</div>${chip(vote)}${after}${acts}`;
  return cont
    ? `<div class="m cont ${me ? 'me' : ''}"${ts ? ` data-said-at="${ts}"` : ''}><div class="gut"${ts ? ` title="${esc(hm(ts))}"` : ''}>${ts ? hmShort(ts) : ''}</div><div class="body">${main}</div></div>`
    : `<div class="m ${me ? 'me' : ''}"${ts ? ` data-said-at="${ts}"` : ''}><div class="gut">${me ? av(id, label) : `<span class="who" data-who="${esc(id)}">${coach ? `<span class="cface">${COACH_SVG}</span>` : av(id, label)}</span>`}</div><div class="body">
        <div class="head"><span class="name"${me ? '' : ` data-who="${esc(id)}"`}>${esc(label)}</span>${role ? `<span class="role" title="${esc(roleText(role))}">${esc(dutyName(role.name) || role.duty)}</span>` : ''}${model ? `<span class="model">${esc(model)}</span>` : ''}${ts ? `<span class="time">${hm(ts)}</span>` : ''}${took ? `<span class="time took" title="${esc(tr('room.took'))}">${esc(tookText(took))}</span>` : ''}</div>
        ${main}</div></div>`;
}

// 채팅창 인라인 액션 카드 공용 아이콘 (C안 타임라인 원형 노드 / A안 좌측 레일 인라인 아이콘 겸용)
const CARD_IC = {
  merge: 'M7 19V5M17 19c0-5.5-10-4.5-10-10M4 8l3-3 3 3',
  shield: 'M12 3l7 3v5c0 4.5-3 8.2-7 9.8C8 19.2 5 15.5 5 11V6l7-3z',
  check: 'M5 13l4 4L19 7',
  x: 'M6 6l12 12M18 6L6 18',
  ask: 'M9 9a3 3 0 1 1 4.5 2.6c-.9.5-1.5 1.2-1.5 2.4m0 3.5h.01',
  plan: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
  warn: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
};
const cardIcon = k => `<span class="cn" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${CARD_IC[k] ?? CARD_IC.file}"/></svg></span>`;
// Stop Hook이 답을 돌려보낸 자리. Hook이 보낸 글을 그대로 보여 준다: 어떤 Hook인지 모르므로 뜻을 풀어 쓰지 않는다. 긴 것만 앞부분을 보이고 접는다 (채널과 열린 세션이 같이 쓴다)
function hookHtml(why, k, open) {
  const t = String(why ?? ''), lines = t.split('\n'), head = lines.slice(0, 8).join('\n').slice(0, 600), rest = t.slice(head.length);
  return `<div class="hookln">${cardIcon('warn')}<div class="ah"><b>Stop hook feedback:</b> </div><div class="ab"><p>${esc(head)}</p>${rest ? `<details data-patch="${esc(k)}"${open ? ' open' : ''}><summary>${esc(tr('common.showMore'))}</summary><p>${esc(rest.replace(/^\n/, ''))}</p></details>` : ''}</div></div>`;
}
// 짝 기기의 1:1 채널 (lib/peer-rooms.mjs). 권한·토론 전환·삭제는 그 기기에서만 한다
const isFar = id => /^p:/.test(id ?? '');
const sys = (text, cls = '', title = '') => `<div class="sys ${cls}"${title ? ` title="${esc(title)}"` : ''}><span>${esc(text)}</span></div>`;
