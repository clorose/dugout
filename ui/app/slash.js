// ---------- / 명령 목록 (1:1 채널의 입력칸) ----------
// /를 치면 입력칸 바로 위에 뜬다. 이어서 치면 좁혀지고, 방향키·Enter·Tab·클릭으로 고르고 Esc로 닫는다. 목록은 서버가 그 AI의 CLI에서 받아 온다 (lib/commands.mjs)
const SLASH = { by: {}, open: false, at: 0, list: [], off: null }; // by = 채널:AI → 목록 | 받는 중(Promise), off = Esc로 닫은 글 (글이 바뀌면 다시 뜬다)
const slashKey = () => curState?.mode === 'solo' && current ? `${current}:${cliOf(curState.members[0]?.id)}` : null;
const OWN_CMDS = () => ['clear', 'vsc'].map(name => ({ name, hint: '', desc: tr(`slash.${name}`), run: true })); // 목록을 받기 전에도 되는 것
function loadSlash(k) {
  if (SLASH.by[k]) return;
  SLASH.by[k] = api(`/api/rooms/${encodeURIComponent(current)}/commands`).then(r => r.json()).then(l => { if (!Array.isArray(l) || !l.length) throw 0; SLASH.by[k] = l; }).catch(() => { delete SLASH.by[k]; }).then(drawSlash);
}
// 이름이 그 글로 시작하는 것이 먼저, 이름 어딘가에 든 것이 다음
const slashHits = (l, q) => { const has = l.filter(c => c.name.toLowerCase().includes(q)), first = c => c.name.toLowerCase().startsWith(q); return [...has.filter(first), ...has.filter(c => !first(c))]; };
function closeSlash() { SLASH.open = false; $('#slash').hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
function drawSlash() {
  const c = callHits(); if (c) return drawCalls(c);
  const k = slashKey(), q = input.value.match(/^\/([\w:-]*)$/)?.[1].toLowerCase();
  if (!k || q == null || document.activeElement !== input || SLASH.off === input.value) return closeSlash();
  SLASH.off = null; loadSlash(k);
  const got = SLASH.by[k], ready = Array.isArray(got), was = SLASH.list[SLASH.at]?.name;
  SLASH.list = slashHits(ready ? got : OWN_CMDS(), q);
  SLASH.at = SLASH.open && SLASH.q === q ? Math.max(0, SLASH.list.findIndex(c => c.name === was)) : 0; SLASH.q = q; SLASH.open = true;
  const box = $('#slash'); box.hidden = false; input.setAttribute('aria-expanded', 'true');
  box.innerHTML = `<div class="sl-h" id="slashH">${esc(tr('slash.title'))}</div><div role="listbox" aria-labelledby="slashH" id="slashList">${SLASH.list.map((c, i) => `<div role="option" id="sl${i}" class="sl" data-i="${i}" aria-selected="${i === SLASH.at}"><code>/${esc(c.name)}</code>${c.hint ? `<span class="hint">${esc(c.hint)}</span>` : ''}<small>${esc(c.desc)}</small></div>`).join('')}</div>${ready ? SLASH.list.length ? '' : `<div class="sl-n">${esc(tr('slash.none'))}</div>` : `<div class="sl-n">${esc(tr('slash.loading'))}</div>`}`;
  markSlash();
}
// 그룹 채팅에서 @를 쳤을 때: 참가자 이름 (group.js의 callHits)
function drawCalls(c) {
  if (document.activeElement !== input || SLASH.off === input.value) return closeSlash();
  SLASH.at = SLASH.open && SLASH.q === `@${c.q}` ? Math.min(SLASH.at, c.list.length - 1) : 0; Object.assign(SLASH, { off: null, q: `@${c.q}`, list: c.list, put: c.put, open: true });
  const box = $('#slash'); box.hidden = false; input.setAttribute('aria-expanded', 'true');
  box.innerHTML = `<div class="sl-h" id="slashH">${esc(tr('grp.call'))}</div><div role="listbox" aria-labelledby="slashH" id="slashList">${c.list.map((x, i) => `<div role="option" id="sl${i}" class="sl who" data-i="${i}" aria-selected="${i === SLASH.at}">${av(x.id, x.name, 'sm')}<b>${esc(x.name)}</b><span class="d">${esc(x.desc)}</span></div>`).join('')}</div>`;
  markSlash();
}
function markSlash() {
  for (const el of document.querySelectorAll('#slash .sl')) el.setAttribute('aria-selected', String(Number(el.dataset.i) === SLASH.at));
  const el = $(`#sl${SLASH.at}`); if (!el) return input.removeAttribute('aria-activedescendant');
  input.setAttribute('aria-activedescendant', el.id);
  const box = $('#slash'); if (SLASH.at === 0) box.scrollTop = 0; else el.scrollIntoView({ block: 'nearest' });
}
// 뒤에 붙일 말이 없는 명령은 바로 보내고, 나머지는 입력칸에 채워 넣는다. Tab은 늘 채우기만 한다
function pickSlash(i, run = true) {
  const c = SLASH.list[i]; if (!c) return;
  if (SLASH.q?.startsWith('@')) { SLASH.put(c); SLASH.off = input.value; closeSlash(); input.dispatchEvent(new Event('input')); return input.focus(); }
  input.value = `/${c.name}${c.run ? '' : ' '}`; SLASH.off = input.value; closeSlash(); input.dispatchEvent(new Event('input')); input.focus();
  if (run && c.run) $('#send').click();
}
input.addEventListener('input', drawSlash);
input.addEventListener('focus', drawSlash);
input.addEventListener('blur', closeSlash);
$('#slash').addEventListener('mousedown', e => e.preventDefault()); // 입력칸을 빠져나가지 않게
$('#slash').addEventListener('click', e => { const el = e.target.closest('.sl'); if (el) pickSlash(Number(el.dataset.i)); });
$('#slash').addEventListener('mousemove', e => { const el = e.target.closest('.sl'), i = Number(el?.dataset.i); if (el && i !== SLASH.at) { SLASH.at = i; markSlash(); } });
// 보내기·크게 쓰기·중단(Esc)보다 먼저 받는다
document.addEventListener('keydown', e => {
  if (!SLASH.open || e.target !== input || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = SLASH.list.length;
  if (e.key === 'Escape') { SLASH.off = input.value; closeSlash(); }
  else if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { SLASH.at = (SLASH.at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; markSlash(); }
  else if (n && ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey))) pickSlash(SLASH.at, e.key === 'Enter');
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
