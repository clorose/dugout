// ---------- 단축키 · 테마 ----------
const typing = el => el && (el.matches('input, textarea, select') || el.isContentEditable);
// 보고 있는 대화의 AI가 일하는 중이면 Esc가 중단이다. 떠 있는 창·메뉴나 고른 글이 있으면 그것을 닫는 데 쓴다
//   멈춘 바로 뒤에 한 번 더 눌러도 대화가 닫히지 않게 잠깐은 그대로 삼킨다
let escAt = 0;
function escStop(e) {
  if (document.querySelector('dialog[open]') || [...document.querySelectorAll('.pop')].some(x => x.offsetParent) || ctxMenu || profile || MP || selPick || (typing(e.target) && !['input', 'agentIn'].includes(e.target.id))) return false;
  if (closeFile()) return true; // 답 속 파일을 보는 중이면 대화로 돌아가는 것이 먼저다
  if (Date.now() - escAt < 1500) return true;
  const b = [$('#stop'), $('#agentStop')].find(b => b.offsetParent && !b.disabled); if (!b || e.repeat) return !!b;
  escAt = Date.now(); b.click(); return true;
}
document.addEventListener('keydown', e => {
  if (document.body.inert) return; // 아직 첫 화면을 받는 중 (boot.js)
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w') { if (closeKey()) e.preventDefault(); return; }
  if (e.key === 'F5' && APP_UPD) { e.preventDefault(); return askApp('reload'); } // 브라우저는 스스로 한다. ⌘R은 앱의 메뉴가 받는다
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key === ',' && !e.altKey) { e.preventDefault(); if (!document.querySelector('dialog[open]')) openSet(); return; }
  if (e.key === 'Escape' && !e.isComposing && escStop(e)) { e.preventDefault(); return; }
  if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (e.key === '/') { e.preventDefault(); if (inHq()) return $('#hqQ').focus(); screen('list'); $('#dashQ').focus(); }
  else if (e.key === 'Escape' && (!$('#chat').hidden || !$('#agentView').hidden || !$('#srvView').hidden || !$('#codeView').hidden) && !ctxMenu && !profile) { if (wide() && isCoach(current)) return; showDash(); screen('list'); }
  else if (e.key === 'j' || e.key === 'k') {
    const rows = [...document.querySelectorAll('#dashList .dr')]; if (!rows.length) return;
    const i = rows.findIndex(r => r.classList.contains('sel'));
    const r = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + (e.key === 'j' ? 1 : -1)))];
    tabPass = true; r.click(); tabPass = false; r.scrollIntoView({ block: 'nearest' });
  }
});
function setTheme(t) {
  try { localStorage.setItem('dugout:theme', t); } catch {}
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  for (const b of document.querySelectorAll('#themeSeg [data-theme]')) b.setAttribute('aria-pressed', String(b.dataset.theme === t));
}
const themePref = () => { try { return localStorage.getItem('dugout:theme') || 'system'; } catch { return 'system'; } };
$('#themeSeg').onclick = e => { const b = e.target.closest('[data-theme]'); if (b) setTheme(b.dataset.theme); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (themePref() === 'system') setTheme('system'); });
setTheme(themePref());
// 액션 카드(C안 타임라인 기본 / A안 레일)와 커밋·머지·푸시(A2 타임라인 기본 / C2 레일)는 독립 교차 선택
function setCardStyle(s) {
  const v = s === 'rail' ? 'rail' : 'timeline';
  try { localStorage.setItem('dugout:cardstyle', v); } catch {}
  document.documentElement.dataset.cardStyle = v;
  for (const b of document.querySelectorAll('#cardSeg [data-cardstyle]')) b.setAttribute('aria-pressed', String(b.dataset.cardstyle === v));
}
function setGitStyle(s) {
  const v = s === 'rail' ? 'rail' : 'timeline';
  try { localStorage.setItem('dugout:gitstyle', v); } catch {}
  document.documentElement.dataset.gitStyle = v;
  for (const b of document.querySelectorAll('#gitSeg [data-gitstyle]')) b.setAttribute('aria-pressed', String(b.dataset.gitstyle === v));
}
$('#cardSeg').onclick = e => { const b = e.target.closest('[data-cardstyle]'); if (b) setCardStyle(b.dataset.cardstyle); };
$('#gitSeg').onclick = e => { const b = e.target.closest('[data-gitstyle]'); if (b) setGitStyle(b.dataset.gitstyle); };
setCardStyle((() => { try { return localStorage.getItem('dugout:cardstyle') || 'timeline'; } catch { return 'timeline'; } })());
setGitStyle((() => { try { return localStorage.getItem('dugout:gitstyle') || 'timeline'; } catch { return 'timeline'; } })());
// 말을 보낸 뒤: 맨 아래(최신 대화)로 내릴지, 보던 곳에 둘지. 정하지 않았으면 내린다. 1:1 채널·토론과 열린 세션이 같이 쓴다
const sendDown = () => { try { return localStorage.getItem('dugout:senddown') !== '0'; } catch { return true; } };
const drawSendDown = () => { for (const b of document.querySelectorAll('#sendSeg [data-down]')) b.setAttribute('aria-pressed', String((b.dataset.down === '1') === sendDown())); };
$('#sendSeg').onclick = e => { const b = e.target.closest('[data-down]'); if (!b) return; try { localStorage.setItem('dugout:senddown', b.dataset.down); } catch {} drawSendDown(); };
drawSendDown();
// 목록을 나누는 시간. 서버(tags.json)에 두어 앱과 브라우저가 같은 값을 쓴다. 목록에 없는 값이 저장돼 있으면 그것도 보여 준다
const TIME_PICKS = { read: ['minute', [0, 5, 15, 30, 60]], stale: ['hour', [0, 3, 6, 12, 24, 72]], auto: ['day', [0, 1, 2, 7, 14, 30]] };
function drawTimes() {
  for (const b of document.querySelectorAll('#pullSeg [data-pullset]')) b.setAttribute('aria-pressed', String(Number(b.dataset.pullset) === TIMES().pull));
  for (const k of ['test', 'git', 'tree', 'code']) for (const b of document.querySelectorAll(`#own${k}Seg [data-own${k}]`)) b.setAttribute('aria-pressed', String(Number(b.dataset['own' + k]) === TIMES()[k]));
  for (const b of document.querySelectorAll('#restSeg [data-rest]')) b.setAttribute('aria-pressed', String(Number(b.dataset.rest) === TIMES().rest));
  for (const b of document.querySelectorAll('#clockSeg [data-clock]')) b.setAttribute('aria-pressed', String(Number(b.dataset.clock) === clockOf()));
  for (const s of document.querySelectorAll('[data-time]')) {
    const [unit, picks] = TIME_PICKS[s.dataset.time], v = TIMES()[s.dataset.time]; s.disabled = v == null; if (v == null) continue;
    s.innerHTML = [...new Set([...picks, v])].sort((a, b) => a - b).map(n => `<option value="${n}">${esc(n ? tr(`set.${unit}s`, { n }) : tr('set.never'))}</option>`).join(''); s.value = String(v);
  }
}
async function saveTime(k, v) {
  $('#timeErr').textContent = '';
  const r = await api('/api/times', { json: { [k]: v } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) $('#timeErr').textContent = r.error; else { DASHDATA.times = r; refresh().catch(() => {}); }
  drawTimes(); renderSet(true);
}
$('#pullSeg').onclick = e => { const b = e.target.closest('[data-pullset]'); if (b) saveTime('pull', Number(b.dataset.pullset)); };
for (const k of ['test', 'git', 'tree', 'code']) $(`#own${k}Seg`).onclick = e => { const b = e.target.closest(`[data-own${k}]`); if (b) saveTime(k, Number(b.dataset['own' + k])); };
$('#restSeg').onclick = e => { const b = e.target.closest('[data-rest]'); if (b) saveTime('rest', Number(b.dataset.rest)); };
$('#setPane-brief').addEventListener('change', e => { const s = e.target.closest('[data-time]'); if (s) saveTime(s.dataset.time, Number(s.value)); });
$('#clockSeg').onclick = async e => {
  const b = e.target.closest('[data-clock]'); if (!b) return; await saveTime('clock', Number(b.dataset.clock));
  if (current && lastView) applyView(lastView); if (HIST && $('#turns')) { const l = $('#agentBody'), top = l.scrollTop; drawTurns(HIST.who); l.scrollTop = top; } // 열어 둔 대화의 시각도 바로 바꾼다
};

// ---------- 입력 ----------
// 크게 쓰기 (대화방과 열린 세션의 입력칸). 길게 쓰는 자리라 Enter는 줄바꿈이고 ⌘/Ctrl+Enter로 보낸다. 보내거나 Esc를 누르면 작아진다
function setBig(box, on) {
  box.classList.toggle('big', on);
  const b = box.querySelector('[data-big]'), word = on ? tr('common.shrink') : tr('common.expand');
  b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', word); b.title = word;
  box.querySelector('textarea').dispatchEvent(new Event('input')); // 글 길이에 맞는 높이로 다시 잰다
}
for (const b of document.querySelectorAll('[data-big]')) {
  const box = b.closest('.composer'), ta = box.querySelector('textarea'), send = box.querySelector('#send, #agentSend');
  b.onclick = () => { setBig(box, !box.classList.contains('big')); if (!ta.disabled) ta.focus(); };
  send.addEventListener('click', () => setBig(box, false));
  box.addEventListener('keydown', e => {
    if (!box.classList.contains('big') || e.target !== ta || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return setBig(box, false); }
    if (e.key !== 'Enter') return;
    e.stopPropagation(); // 작을 때의 "Enter로 보내기"를 막는다
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); send.click(); }
  }, true);
}
// 올리는 중인 그림 표시들. 다 올라가기 전에 보내면 그림 대신 이 글자가 간다
const UPLOADING = new Set(), uploading = ta => [...UPLOADING].some(m => ta.value.includes(m));
const saysSome = ta => ta.value.split('\n').some(l => l.trim() && !QUOTE_LINE.test(l)); // 인용만 있고 답이 없으면 아직 보낼 말이 아니다
function syncSend() { $('#send').disabled = input.disabled || !saysSome(input) || uploading(input); }
// 높이를 재려고 잠깐 줄이면 대화 칸이 그만큼 커지면서 스크롤이 밀린다. 사용자가 올린 것으로 알지 않게, 맨 아래였으면 맨 아래로, 아니면 보던 자리로 되돌린다
function fitInput(ta, max, box, low, down) {
  if (hasQuote(ta.value)) max = Math.max(max, Math.min(360, Math.round(innerHeight * .4))); // 답글을 여러 개 달면 한눈에 보이게 더 키운다
  const end = low(), top = box.scrollTop;
  ta.box.style.maxHeight = `${max}px`; ta.fitText();
  if (end) down(); else box.scrollTop = top;
}
const logDown = () => { const l = $('#log'); l.scrollTop = l.scrollHeight; logTop = l.scrollTop; }, agentDown = () => { const l = $('#agentBody'); l.scrollTop = l.scrollHeight; agentTop = l.scrollTop; };
function grow() { hint(input); fitInput(input, 200, $('#log'), logLow, logDown); }
input.oninput = () => { if (current) { DRAFTS[current] = input.value; if (!input.value.trim()) delete DRAFTS[slotKey(current)]; } grow(); syncSend(); };
// 그림 붙여넣기·끌어다 놓기: 서버에 저장하고 입력칸에 "[<이미지 태그>: 경로]"를 넣는다. 보내면 AI가 그 경로의 그림을 열어 본다
const insertAt = (ta, t) => { const a = ta.selectionStart, pre = ta.shown.slice(0, a); // 고른 자리에 넣는다. 사용자가 친 것처럼 넣어서 앞의 "[이미지 #1]"과 커서가 그대로다
  ta.setRangeText(`${pre && !/\s$/.test(pre) ? ' ' : ''}${t} `, a, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); };
async function addImages(ta, files) {
  // 자리는 한꺼번에 잡아 둔다. 올리는 사이 다른 대화로 가도 처음 고른 대화에 들어간다
  const marks = files.map(() => `[${tr('chat.uploadingMark')} ${Math.random().toString(36).slice(2, 6)}]`); if (!marks.length) return;
  for (const m of marks) UPLOADING.add(m); insertAt(ta, marks.join(' '));
  for (const [i, f] of files.entries()) {
    const mark = marks[i], b = await fitUpload(f), r = await api('/api/upload', { method: 'POST', headers: { 'content-type': b.type }, body: b }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
    const tag = r.path ? `[${tr('chat.imageTag')}: ${r.path}]` : '', put = s => s.replace(mark + ' ', tag ? `${tag} ` : '').replace(mark, tag); UPLOADING.delete(mark);
    if (ta.value.includes(mark)) {
      const tail = ta.shown.length - ta.selectionEnd; ta.value = put(ta.value);
      ta.setSelectionRange(ta.shown.length - tail, ta.shown.length - tail); ta.dispatchEvent(new Event('input'));
    } else for (const [k, v] of Object.entries(DRAFTS)) if (typeof v === 'string' && v.includes(mark)) DRAFTS[k] = put(v);
    if (r.error) popup(r.error);
  }
}
// 폰 사진은 10MB를 넘거나 서버가 못 받는 형식(HEIC)일 수 있다. 그런 것만 긴 쪽 4096px 이하의 JPEG로 바꿔 올린다
const PIC_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], PIC_MAX = 9e6;
async function fitUpload(f) {
  if (PIC_TYPES.includes(f.type) && (f.size <= PIC_MAX || f.type === 'image/gif')) return f;
  const u = URL.createObjectURL(f), i = new Image(); i.src = u;
  try {
    await i.decode(); const k = Math.min(1, 4096 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(b => r(b ?? f), 'image/jpeg', .9));
  } catch { return f; } finally { URL.revokeObjectURL(u); }
}
// + 단추: 파일을 고르는 창을 연다. 폰에서는 사진 보관함과 카메라가 뜬다
let picFor = null;
for (const b of document.querySelectorAll('[data-addpic]')) b.onclick = () => { picFor = b.closest('.composer, #cmdForm').querySelector('textarea'); if (!picFor.disabled) $('#picFile').click(); };
$('#picFile').onchange = e => { const l = imagesOf(e.target.files); e.target.value = ''; if (!picFor || picFor.disabled) return; if (!matchMedia('(pointer:coarse)').matches) picFor.focus(); addImages(picFor, l); };
const imagesOf = l => [...(l ?? [])].filter(f => f.type?.startsWith('image/'));
for (const ta of [input, $('#agentIn'), cmdIn]) {
  ta.addEventListener('paste', e => { const l = imagesOf(e.clipboardData?.files); if (l.length) { e.preventDefault(); addImages(ta, l); } });
  ta.addEventListener('dragover', e => { if ([...(e.dataTransfer?.items ?? [])].some(i => i.type.startsWith('image/'))) e.preventDefault(); });
  ta.addEventListener('drop', e => { const l = imagesOf(e.dataTransfer?.files); if (l.length) { e.preventDefault(); addImages(ta, l); } });
}
input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#send').click(); } };
$('#send').onclick = async () => {
  const raw = input.value.trim(), id = current; if (!raw || !id || !saysSome(input)) return;
  if (/^\/vsc$/i.test(raw)) { // 작업 폴더를 VS Code로 연다. 채팅에는 남기지 않는다
    input.value = ''; delete DRAFTS[id]; grow(); syncSend();
    const r = await post('vsc', {}); if (r.error) popup(r.error); return;
  }
  const text = raw, slot = DRAFTS[slotKey(id)];
  input.value = ''; delete DRAFTS[id]; delete DRAFTS[slotKey(id)]; grow(); syncSend();
  if (sendDown()) { toNow(); autoscroll = true; logTop = 0; $('#log').scrollTop = $('#log').scrollHeight; } else autoscroll = false;
  const r = await post('message', { text, slot, ...(curState?.coach && DASHDATA && { talks: projTalks(curState.coach).flat().map(x => x.id) }) });
  if (r.error) DRAFTS[slotKey(id)] = slot;
  if (r.error && current !== id) DRAFTS[id] = raw;
  else if (r.error) { DRAFTS[id] = input.value = raw; grow(); syncSend(); $('#log').insertAdjacentHTML('beforeend', sys(r.error)); }
  else refresh();
};


// 프로필 카드: 메시지의 아바타나 이름을 누르면 열리고, 여기서 모델을 바꾼다
let profile = null;
// CLI별 모델 목록 (CLI 호출이 느려서 한 번만 받는다)
const MODELS = {};
const modelsOf = cli => MODELS[cli] ??= api(`/api/models/${encodeURIComponent(cli)}`).then(r => r.json()).catch(() => []).then(l => { if (!l.length) delete MODELS[cli]; return l; }); // 로그인 전의 빈 목록을 붙들지 않는다
function closeProfile() { if (MP && profile?.contains(MP.btn)) closePick(); profile?.remove(); profile = null; }
function showProfile(who, anchor) {
  closeProfile();
  const m = curState?.members.find(x => x.id === who);
  // 기준은 그 메시지의 아바타
  const r = (anchor.closest('.m')?.querySelector('.gut .who') ?? anchor).getBoundingClientRect();
  profile = document.createElement('div');
  profile.className = 'profile';
  profile.innerHTML = `<div class="top">${av(who, labelOf(who))}<div><b>${esc(labelOf(who))}</b><small>${esc(m ? (curState.mode === 'solo' ? tr('new.modeSolo') : m.base ? tr('chat.memberBase') : tr('chat.memberInvited')) : tr('chat.memberLeft'))}</small></div></div>`
    + (m ? `<div class="lb">${esc(tr('common.model'))}<button type="button" class="mp-btn box" aria-haspopup="dialog" aria-expanded="false"></button></div><div class="note">${esc(tr('chat.modelNote'))}</div>` : '')
    + (m?.room && isGroup() && itemOf(m.room) ? `<button type="button" class="btn sm" data-chatgo="${esc(m.room)}">${esc(tr('grp.openChat'))}</button>` : '')
    + (m && curState.mode !== 'solo' && !isGroup() ? `<label>${esc(tr('chat.duty'))}<select class="roleSel"><option value="">${esc(tr('chat.dutyCustom'))}</option>${Object.keys(STYLES.duties).map(n => `<option value="${esc(n)}" ${m.role?.name === n ? 'selected' : ''}>${esc(dutyName(n))}</option>`).join('')}</select></label>
      <textarea class="roleDuty" aria-label="${esc(tr('chat.dutyAria'))}" placeholder="${esc(tr('chat.dutyPlaceholder'))}">${esc(m.role ? dutyShown(m.role) : '')}</textarea><button type="button" class="btn sm roleSave">${esc(tr('chat.dutySave'))}</button>` : '');
  document.body.append(profile);
  const go = profile.querySelector('[data-chatgo]'); if (go) go.onclick = () => { closeProfile(); open(go.dataset.chatgo); };
  // 슬랙처럼 아바타 오른쪽에 위를 맞춰 띄우고, 화면 아래로 넘치면 위로 올린다 (카드 높이는 목록을 불러온 뒤 기준)
  const h = Math.max(210, profile.offsetHeight);
  profile.style.left = Math.min(r.right + 8, innerWidth - profile.offsetWidth - 8) + 'px';
  profile.style.top = Math.max(8, Math.min(r.top, innerHeight - h - 8)) + 'px';
  if (!m) return;
  const rs = profile.querySelector('.roleSel'), rd = profile.querySelector('.roleDuty');
  if (rs) {
    rs.onchange = () => { if (rs.value) rd.value = dutyDefault(rs.value) || STYLES.duties[rs.value]; };
    profile.querySelector('.roleSave').onclick = async () => {
      const duty = rd.value.trim(), r = await post('role', { who, role: duty ? { name: rs.value, duty, blind: !!m.role?.blind && m.role.name === rs.value } : null });
      if (r.error) return popup(r.error);
      closeProfile();
    };
  }
  const btn = profile.querySelector('.mp-btn'), show = c => drawPickBtn(btn, { ...c, dft: true });
  show(memberCur(m));
  btn.onclick = () => openPick(btn, { cur: BTN.get(btn), apply: async n => { const r = await post('model', { who, model: joinModel(n.model, n.effort) }); if (!r.error) show(n); return r.error ?? ''; } });
}
for (const id of ['#log', '#inRoom']) $(id).addEventListener('click', e => { const w = e.target.closest('[data-who]'); if (w) showProfile(w.dataset.who, w); });
document.addEventListener('mousedown', e => { if (profile && !profile.contains(e.target) && !e.target.closest('[data-who], .mp')) closeProfile(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeProfile(); });

// 채널 메뉴: 우클릭, 폰에서는 길게 누르기
let ctxMenu = null, longPressed = false, pressTimer = null;
function closeCtx(focus) { const b = ctxMenu?.from; ctxMenu?.remove(); ctxMenu = null; if (b) { b.setAttribute('aria-expanded', 'false'); if (focus === true) (b.isConnected ? b : document.getElementById(b.id))?.focus(); } }
// 우클릭(폰은 길게 누르기) 메뉴: 색 태그 일곱 개(같은 색을 다시 누르면 뗀다), 저절로 보관된 것은 [보관 해제], 방은 [채널 삭제]
const itemOf = id => DASHDATA && [...rooms(DASHDATA), ...(DASHDATA.sessions ?? [])].find(x => x.id === id);
async function tagIt(id, color) {
  const r = await (await api('/api/tag', { method: 'POST', body: JSON.stringify({ id, color }) }).catch(() => new Response('{}'))).json().catch(() => ({}));
  if (r.error) popup(r.error); refresh();
}
// 컨텍스트 링 게이지 (1:1 방, 열린 세션). 옆의 모델·노력 수준 버튼은 picker.js
// 한 번에 담을 수 있는 크기. window = 기록에 적힌 실제 값(Codex). Claude는 4.5까지와 Opus 4.1·Sonnet 4 등이 20만, 그 뒤는 100만 (platform.claude.com 모델 표, 2026-12-21)
const CTX_200K = /claude-3|(opus|sonnet|haiku)-4-([0-5](-|$)|\d{8})/;
const ctxLimit = (m, window, input = 0) => window || (/gemini|agy|1m|1000k/i.test(m ?? '') || (/claude|opus|sonnet|haiku|fable/i.test(m ?? '') && !CTX_200K.test(m)) || input > 200_000 ? 1_000_000 : 200_000);
// 얼마나 찼는지 보이는 동그라미. 색은 levelOf가 정한다 (.ring.warn, .ring.hot)
const levelOf = pct => pct >= 85 ? 'hot' : pct >= 70 ? 'warn' : '';
function ringSvg(pct) { const r = 7, c = 2 * Math.PI * r, off = c * (1 - pct / 100); return `<svg viewBox="0 0 20 20" aria-hidden="true"><circle class="bg" cx="10" cy="10" r="${r}"/><circle class="fg" cx="10" cy="10" r="${r}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg>`; }
// cap = 사용자가 정한 압축 크기 (Claude의 autoCompactWindow). cli = 이 컴퓨터에 기록이 있는 AI. Claude는 안에 든 것까지 물어볼 수 있다. 없으면(다른 기기의 대화) 찬 정도만 보인다
function renderCtxRing(el, input, model, window, cap, cli) {
  if (!el) return;
  if (!input) { el.hidden = true; RING.delete(el); ROT.delete(el); if (MP?.btn === el) closePick(); return; }
  const lim = Math.min(ctxLimit(model, window, input), cap || Infinity), pct = Math.min(100, Math.round((input / lim) * 100));
  el.hidden = false; RING.set(el, { input, lim, cli, draw: [input, model, window, cap, cli] });
  for (const k of ['warn', 'hot']) el.classList.toggle(k, levelOf(pct) === k);
  el.title = tr('tok.ctx', { pct, in: tok(input), lim: tok(lim) }) + rotWord(el);
  el.setAttribute('aria-label', el.title);
  rotLight(el); syncHtml(el, ringSvg(pct) + rotDot(el));
}
const drawRing = el => { const r = RING.get(el); if (r) renderCtxRing(el, ...r.draw); };
const canCloseAgent = x => x && (x.source === 'tmux' || x.source === 'pty' || (x.source === 'peer' && ['tmux', 'pty'].includes(x.via)) || (x.source === 'orca' && x.kind === 'terminal'));
// 읽은 답이 남아 있을 때만 안 읽음으로 되돌릴 수 있다
const canUnread = x => x.id && !x.archived && !isNew(x) && x.status !== 'working' && !!x.reply && (x.source ? !!timeOf(x) : x.last?.kind !== 'user');
// lycao가 지울 수 없는 채팅을 연 앱의 이름
const appName = x => (x.source === 'peer' ? x.via : x.source) === 'orca' ? 'Orca' : x.term ? x.where : tr('ctx.otherApp');
// extra = 맨 위에 더 넣을 것 { label, sub, run }. 채널 위쪽 ⋯ 메뉴가 쓴다 (search.js)
function showCtx(ch, x, y, extra = []) {
  closeCtx();
  const id = ch.dataset.id ?? ch.dataset.agent ?? ch.dataset.go, room = !!ch.dataset.id || ch.dataset.k === 'room', it = itemOf(id) ?? {};
  const closable = !room && canCloseAgent(it);
  const soloCli = !room ? it.agent : it.mode === 'solo' ? it.members?.[0]?.cli : null;
  const curVar = soloCli ? varOf(id) : 0;
  ctxMenu = document.createElement('div');
  ctxMenu.className = 'ctx';
  ctxMenu.innerHTML = extra.map((x, i) => `<button type="button" class="ex" data-act="extra" data-x="${i}">${esc(x.label)}<small>${esc(x.sub)}</small></button>`).join('') + `<div class="tags" role="group" aria-label="${esc(tr('nav.tags'))}">${TAGS.map(([c]) => [c, tagWord(c)]).map(([c, w]) => `<button type="button" class="tg ${c}" data-tag="${c}" aria-pressed="${it.tag === c}" aria-label="${esc(it.tag === c ? tr('tag.remove', { name: w }) : w)}" title="${esc(it.tag === c ? tr('tag.remove', { name: w }) : w)}"></button>`).join('')}</div>`
    + (soloCli ? `<div class="vars" role="group" aria-label="${esc(tr('ctx.iconColor'))}">${[0, 1, 2, 3].map(v => `<button type="button" data-avvar="${v}" aria-pressed="${curVar === v}" title="${esc(tr('ctx.iconN', { n: v + 1 }))}"><div class="av${v ? ` v${v}` : ''}" style="background:${faceOf(soloCli) ? `url(${apiUrl(`/avatars/${faceOf(soloCli)}.png`)}) center/cover` : colorOf(soloCli)}">${faceOf(soloCli) ? '' : esc(initial(AGENT_LABEL[soloCli] ?? soloCli))}</div></button>`).join('')}</div>` : '')
    + `<button type="button" data-act="pin">${esc(PINNED.has(id) ? tr('act.unpin') : tr('act.pin'))}</button>`
    + (canUnread(it) ? `<button type="button" data-act="unread">${esc(tr('act.markUnread'))}</button>` : '')
    + (it.mode !== 'group' ? `<button type="button" data-act="ignore">${esc(tr(ignored(id) ? 'act.unignore' : 'act.ignore'))}</button>` : '')
    + (it.archived === 'auto' ? `<button type="button" data-tag="">${esc(tr('act.unarchive'))}</button>` : '')
    + (room && !isFar(id) ? `<button type="button" class="danger" data-act="delete">${esc(tr('act.delete'))}</button>`
      : closable ? `<button type="button" class="danger" data-act="close">${esc(tr('ctx.closeSession'))}</button>`
      : `<button type="button" data-act="hide">${esc(tr('act.hide'))}</button><button type="button" class="danger no" data-act="none" aria-disabled="true">${esc(tr('act.delete'))}<small>${esc(isFar(id) && room ? tr('ctx.farDelete', { host: it.host ?? '' }) : tr('ctx.noDelete', { app: appName(it) }))}</small></button>`);
  document.body.append(ctxMenu);
  ctxMenu.style.left = Math.min(x, innerWidth - ctxMenu.offsetWidth - 8) + 'px';
  ctxMenu.style.top = Math.min(y, innerHeight - ctxMenu.offsetHeight - 8) + 'px';
  ctxMenu.querySelector('button')?.focus({ preventScroll: true });
  ctxMenu.onclick = async e => {
    const b = e.target.closest('button'); if (!b || b.dataset.act === 'none') return;
    closeCtx();
    if (b.dataset.act === 'extra') { e.stopPropagation(); return extra[b.dataset.x].run(); } // 여는 클릭이 바깥 클릭으로도 처리되어 바로 닫히지 않게
    if (b.dataset.avvar != null) return setAvVar(id, Number(b.dataset.avvar));
    if (b.dataset.act === 'pin') return togglePin(id);
    if (b.dataset.act === 'ignore') return setIgnore({ id }, !ignored(id));
    if (b.dataset.act === 'unread') return markUnread(it);
    if (b.dataset.tag != null) return tagIt(id, b.dataset.tag && b.dataset.tag !== it.tag ? b.dataset.tag : null);
    const title = ch.title || it.title || tr('ctx.thisChat');
    if (b.dataset.act === 'close') {
      if (!(await popup('', { title: tr('ctx.confirmClose', { title }), ok: tr('ctx.closeSession'), danger: true }))) return;
      return takeOut(id, `/api/sessions/${encodeURIComponent(id)}/close`);
    }
    if (b.dataset.act === 'hide') return takeOut(id, `/api/sessions/${encodeURIComponent(id)}/hide`, { on: true });
    const [delTitle, delNote] = tr('ctx.confirmDelete', { title }).split('\n');
    if (!(await popup('', { title: delTitle, note: delNote ?? '', ok: tr('act.delete'), danger: true }))) return;
    if (await takeOut(id, `/api/rooms/${encodeURIComponent(id)}/delete`)) loadTrash();
  };
}
// 메뉴 하나를 x, y에 띄운다. items = [[글, 할 일, 'danger'?, 앞에 붙일 아이콘?]]
function menuAt(x, y, items) {
  closeCtx();
  ctxMenu = document.createElement('div'); ctxMenu.className = 'ctx';
  ctxMenu.innerHTML = items.map(([t, , c, ico], i) => `<button type="button" data-i="${i}" class="${c ?? ''}${ico ? ' ic' : ''}">${ico ?? ''}${esc(t)}</button>`).join('');
  document.body.append(ctxMenu);
  ctxMenu.style.left = Math.min(x, innerWidth - ctxMenu.offsetWidth - 8) + 'px';
  ctxMenu.style.top = Math.min(y, innerHeight - ctxMenu.offsetHeight - 8) + 'px';
  ctxMenu.querySelector('button')?.focus({ preventScroll: true });
  ctxMenu.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; closeCtx(); items[b.dataset.i][1](); };
}
// 프로젝트 삭제: lycao에서만 뺀다 (폴더와 대화 파일은 그대로). 되살리기는 프로젝트 옆 +로 같은 폴더를 다시 추가 (lib/projects.mjs addProject)
async function removeProj(name, on = true) {
  const [rmTitle, rmNote] = tr('ctx.confirmRemoveProj', { name }).split('\n');
  if (on && !(await popup('', { title: rmTitle, note: rmNote ?? '', ok: tr('act.removeProj'), danger: true }))) return;
  const r = await api('/api/projects/remove', { json: { name, on } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
  if (r.error) return popup(r.error);
  $('#navSay').textContent = tr(on ? 'nav.projRemoved' : 'nav.projRestored', { name });
  if (on && PROJECT === name) pickFilter('hq');
  refresh();
}
// 태그 이름 바꾸기: 그 줄이 입력칸으로 바뀐다. Enter = 저장, Esc = 취소, 비우면 색 이름으로
let renaming = null;
const renameRow = (c, w) => `<div class="fl"><span class="tg tgd ${c}"></span><input class="rn" data-rn="${c}" value="${esc(w)}" maxlength="20" aria-label="${esc(tr('tag.renameAria', { name: tr(`tag.${c}`) }))}"></div>`;
function startRename(c) { renaming = c; renderNav(); const i = $(`#tagnav [data-rn="${c}"]`); i?.focus(); i?.select(); }
async function endRename(save) {
  const i = $('#tagnav input.rn'), c = renaming; if (!c) return; renaming = null;
  if (save && i && i.value.trim() !== tagWord(c)) {
    const r = await api('/api/tag-name', { json: { color: c, name: i.value } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') }));
    if (r.error) popup(r.error); else DASHDATA.tagNames = { ...DASHDATA.tagNames, [c]: i.value.trim() || undefined };
  }
  renderNav(); $(`#tagnav [data-f="tag-${c}"]`)?.focus();
  refresh();
}
$('#tagnav').addEventListener('keydown', e => { if (!e.target.matches('input.rn')) return; if (e.key === 'Enter') { e.preventDefault(); endRename(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endRename(false); } });
$('#tagnav').addEventListener('focusout', e => { if (e.target.matches('input.rn')) endRename(true); });
// 원래 폴더를 이 컴퓨터의 파일 관리자로 연다. 폰에서는 창이 여기에 안 뜨므로 메뉴에 넣지 않는다 (isLocal)
async function openProj(name) { const r = await api('/api/projects/open', { json: { name } }).then(r => r.json()).catch(() => ({ error: tr('common.netError') })); if (r.error) popup(r.error); }
// 왼쪽 프로젝트 줄과 태그 줄의 우클릭(폰은 길게 누르기)
function sideMenu(el, x, y) {
  const p = el.closest('#projects [data-p], #projMore [data-p]')?.dataset.p, t = el.closest('#tagnav [data-f^="tag-"]')?.dataset.f.slice(4);
  if (p) { menuAt(x, y, [...(isLocal ? [[tr('act.openFolder'), () => openProj(p), '', ICON.folder]] : []), [tr(ignored(null, p) ? 'act.unignore' : 'act.ignore'), () => setIgnore({ project: p }, !ignored(null, p)), '', ignored(null, p) ? ICON_EYE : ICON_EYE_OFF], [tr('act.removeProj'), () => removeProj(p), 'danger', ICON.trash]]); return true; }
  if (t) { menuAt(x, y, [[tr('act.rename'), () => startRename(t)], ...(DASHDATA?.tagNames?.[t] ? [[tr('tag.resetTo', { name: tr(`tag.${t}`) }), async () => { renaming = t; renderNav(); $('#tagnav input.rn').value = ''; endRename(true); }]] : [])]); return true; }
  return false;
}
$('#side').addEventListener('contextmenu', e => { if (sideMenu(e.target, e.clientX, e.clientY)) e.preventDefault(); });
{ let timer = null;
  $('#side').addEventListener('touchstart', e => { const t = e.touches[0], el = e.target; if (!el.closest('#tagnav [data-f], #projects [data-p], #projMore [data-p]')) return; longPressed = false; timer = setTimeout(() => { if (!dragging && sideMenu(el, t.clientX, t.clientY)) longPressed = true; }, 500); }, { passive: true });
  for (const ev of ['touchend', 'touchmove', 'touchcancel']) $('#side').addEventListener(ev, () => clearTimeout(timer), { passive: true }); }
// 메시지 복사·인용 답장: 보이는 글 그대로. 폰에서 http로 열면 clipboard가 없어서 옛 방식으로 복사한다
const QUOTE_SVG = '<svg class="qi" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 11H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6c0 2.5-1.5 4.5-4 5"/><path d="M20 11h-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6c0 2.5-1.5 4.5-4 5"/></svg>';
// 보낸 말: '> '로 시작하는 줄 묶음마다 인용 상자로 그린다. 답글 여러 개는 인용과 답이 번갈아 온다. 코드블록 안은 그대로 둔다
function userBubbleHtml(raw, images = 0) {
  const parts = []; let code = false;
  for (const l of String(raw ?? '').split('\n')) {
    const q = !code && QUOTE_LINE.test(l); if (/^\s*```/.test(l)) code = !code;
    if (parts.at(-1)?.q !== q) parts.push({ q, l: [] }); parts.at(-1).l.push(q ? l.replace(/^>\s?/, '') : l);
  }
  const out = parts.map((x, i) => ({ q: x.q, t: x.q ? x.l.join('\n').trim() : x.l.join('\n').replace(i ? /^\n+/ : /^$/, '').replace(i < parts.length - 1 ? /\n+$/ : /$^/, '') })).filter(x => x.t);
  return out.map((x, i) => x.q ? `<div class="mq${i ? ' nx' : ''}">${QUOTE_SVG}<span>${esc(x.t)}</span></div>` : withImgs(esc(x.t))).join('')
    + (images ? `${out.length && !out.at(-1).q ? '\n' : ''}${esc(tr('chat.photoCount', { n: images }))}` : '');
}
// 답글: 인용을 입력칸에 '> ' 줄로 넣고, 바로 아래에 답을 이어 쓴다. 여러 개면 인용과 답이 차례로 놓인다. 말풍선으로 보이는 것은 picBox가 한다
function clipQuote(raw, exact) {
  const lines = String(raw ?? '').trim().split('\n').map(l => l.trimEnd()).filter((l, i, a) => l || (i > 0 && a[i - 1])), cap = exact ? 1000 : 100; // 답 전체에 다는 답글은 어느 답인지 알아볼 만큼만
  const text = exact ? lines.join('\n') : lines.filter(Boolean).slice(0, 2).join('\n');
  return text.length > cap ? text.slice(0, cap).trimEnd() + '…' : !exact && lines.filter(Boolean).length > 2 ? text + '…' : text;
}
function insertQuote(raw, inChat, exact = false) {
  const ta = inChat ? input : $('#agentIn'), q = clipQuote(raw, exact); if (ta.disabled || !q) return;
  const had = ta.value.trimEnd(); ta.focus();
  ta.value = `${had ? `${had}\n\n` : ''}${q.split('\n').map(l => `> ${l}`).join('\n')}\n\n`;
  ta.setSelectionRange(ta.shown.length, ta.shown.length); ta.dispatchEvent(new Event('input')); ta.box.scrollTop = ta.box.scrollHeight;
}
// 드래그로 선택한 대화 글 바로 위에 "채팅에 추가" 플로팅 버튼 표시
let selPick = null;
const selBtn = $('#selQuote');
const hideSelQuote = () => { selPick = null; selBtn.hidden = true; };
function updateSelQuote() {
  const s = window.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return hideSelQuote();
  const text = s.toString().trim(); if (!text) return hideSelQuote();
  const node = s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement;
  const inLog = !!node?.closest?.('#log .text'), inAgent = !!node?.closest?.('#agentBody .text');
  if (!inLog && !inAgent) return hideSelQuote();
  if (inLog && input.disabled) return hideSelQuote();
  if (inAgent && ($('#agentIn').disabled || $('#agentView > footer').hidden)) return hideSelQuote();
  const rect = s.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) return hideSelQuote();
  selPick = { text, inChat: inLog };
  selBtn.hidden = false;
  const w = selBtn.offsetWidth || 112, h = selBtn.offsetHeight || 32;
  const top = rect.top - h - 8 >= 8 ? rect.top - h - 8 : Math.min(innerHeight - h - 8, rect.bottom + 8);
  const left = Math.max(8, Math.min(innerWidth - w - 8, rect.left + rect.width / 2 - w / 2));
  selBtn.style.top = `${Math.round(top)}px`;
  selBtn.style.left = `${Math.round(left)}px`;
}
selBtn.addEventListener('mousedown', e => e.preventDefault());
selBtn.addEventListener('click', () => {
  if (!selPick) return;
  const { text, inChat } = selPick;
  window.getSelection()?.removeAllRanges();
  hideSelQuote();
  insertQuote(text, inChat, true);
});
document.addEventListener('mouseup', () => setTimeout(updateSelQuote, 0));
document.addEventListener('selectionchange', () => { const s = window.getSelection(); if (!s || s.isCollapsed) hideSelQuote(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSelQuote(); });
$('#log').addEventListener('scroll', hideSelQuote, { passive: true });
$('#agentBody').addEventListener('scroll', hideSelQuote, { passive: true });
// 누른 버튼 바로 아래에 잠깐 뜨는 말풍선. 아래에 자리가 없으면 위에 뜬다
const tipEl = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'tip' })); tipEl.setAttribute('role', 'status');
function tip(at, text) {
  tipEl.textContent = text; const r = at.getBoundingClientRect(), h = tipEl.offsetHeight, w = tipEl.offsetWidth / 2 + 8;
  tipEl.style.left = `${Math.min(innerWidth - w, Math.max(w, r.left + r.width / 2))}px`; tipEl.style.top = `${r.bottom + 6 + h > innerHeight ? r.top - 6 - h : r.bottom + 6}px`;
  clearTimeout(tipEl.off); tipEl.off = setTimeout(() => { tipEl.textContent = ''; }, 1500);
}
document.addEventListener('click', async e => {
  const q = e.target.closest('[data-quote]');
  if (q) {
    const raw = q.closest('.turn, .m')?.querySelector('.text:not(.steps *)')?.innerText ?? '';
    insertQuote(raw, !!q.closest('#chat'), false);
    return;
  }
  // 답 전체, 또는 코드블록 하나(그 안의 글만)
  const b = e.target.closest('[data-copy], [data-copycode]'); if (!b) return;
  const text = 'copycode' in b.dataset ? b.parentElement.querySelector('pre').textContent.replace(/\n$/, '') : b.closest('.turn, .m')?.querySelector('.text:not(.steps *)')?.innerText ?? '';
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text }); ta.style.cssText = 'position:fixed;opacity:0'; document.body.append(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch {} ta.remove();
  }
  const say = tr(ok ? 'act.copied' : 'common.copyFail');
  b.classList.toggle('done', ok); if (ok) b.innerHTML = ICON.check; b.title = say; tip(b, say);
  clearTimeout(b.back); b.back = setTimeout(() => { b.classList.remove('done'); b.innerHTML = ICON.copy; b.title = tr('act.copy'); }, 1500);
});
async function renameSrv(s, clear = false) {
  if (!s?.key) return;
  const next = clear ? '' : await popup(tr('srv.renamePrompt', { name: srvName(s) }), { value: s.customLabel ?? s.label ?? '' });
  if (next === null) return;
  const r = await srvApi(s.project, '/rename', { key: s.key, label: next });
  if (r.error) return popup(r.error);
  await Promise.all([refresh(), PROJECT ? loadServers() : Promise.resolve(), isSrv(s) ? loadServer() : Promise.resolve()]);
}
const CTX_ROW = '.dr[data-id], .dr[data-agent], .dr[data-sid]';
{ const box = $('#dashList');
  const projMenu = (el, x, y) => { const p = el.closest('.hqr')?.querySelector('[data-ignore="proj"]')?.dataset.of; if (!p) return false; menuAt(x, y, [[tr('act.ignore'), () => setIgnore({ project: p }), '', ICON_EYE_OFF]]); return true; };
  box.addEventListener('contextmenu', e => {
    if (projMenu(e.target, e.clientX, e.clientY)) return e.preventDefault();
    const ch = e.target.closest(CTX_ROW); if (!ch) return;
    if (ch.dataset.sid) {
      const s = srvList().find(x => x.id === ch.dataset.sid); if (!s?.key) return;
      e.preventDefault();
      menuAt(e.clientX, e.clientY, [[tr('act.rename'), () => renameSrv(s)], ...(s.customLabel ? [[tr('ctx.resetName'), () => renameSrv(s, true)]] : [])]);
      return;
    }
    e.preventDefault(); showCtx(ch, e.clientX, e.clientY);
  });
  box.addEventListener('touchstart', e => {
    if (e.target.closest('.hqh[data-n]')) { const t = e.touches[0], el = e.target; longPressed = false; pressTimer = setTimeout(() => { longPressed = projMenu(el, t.clientX, t.clientY); }, 500); return; }
    const ch = e.target.closest(CTX_ROW); if (!ch) return;
    longPressed = false;
    const t = e.touches[0];
    pressTimer = setTimeout(() => { longPressed = true; showCtx(ch, t.clientX, t.clientY); }, 500);
  }, { passive: true });
  for (const ev of ['touchend', 'touchmove', 'touchcancel']) box.addEventListener(ev, () => clearTimeout(pressTimer), { passive: true });
}
document.addEventListener('mousedown', e => { if (ctxMenu && !ctxMenu.contains(e.target)) closeCtx(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCtx(true); });
const syncEnd = (box, btn) => { if (box && btn) btn.hidden = !(box.id === 'log' && LOGEND[current] != null) && box.scrollHeight - box.scrollTop - box.clientHeight < 240; };
// 스크롤 신호는 한 박자 늦게 온다. 위로 올린 직후에 새 말이 그려져도 끌려 내려가지 않게, 마지막 신호 때의 자리(top)보다 올라가 있는지 직접 본다
const rolledUp = (l, top) => l.scrollTop < top - 1 && l.scrollHeight - l.scrollTop - l.clientHeight >= 60;
// 맨 아래를 따라가는 것은 위로 올렸을 때만 그만둔다. 멀리 있다는 것만으로 그만두면, 맨 아래로 내려가는 도중에 그림이 뜨거나 답이 길어질 때 거기서 멈춘다
let logTop = 0;
const logLow = () => autoscroll && !rolledUp($('#log'), logTop);
// 내린 자리를 바로 적는다. 진행 상황이 짧아지면 자리도 같이 올라가는데, 적지 않으면 곧이어 길어질 때 사용자가 올린 것으로 안다
const followLog = () => { if (logLow()) logDown(); };
$('#log').onscroll = () => { const l = $('#log'); if (rolledUp(l, logTop)) autoscroll = false; else if (l.scrollHeight - l.scrollTop - l.clientHeight < 60) autoscroll = LOGEND[current] == null; logTop = l.scrollTop; syncEnd(l, $('#logEnd')); };
let agentTop = 0, agentAtEnd = true;
$('#agentBody').addEventListener('scroll', () => {
  const l = $('#agentBody'), near = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
  if (agentPin && (agentPin.down ? !near && l.scrollTop < agentTop : near)) agentPin = null; // 위로 올렸거나, 맨 아래로 내렸다
  if (near) agentAtEnd = true; else if (l.scrollTop < agentTop - 1) agentAtEnd = false;
  agentTop = l.scrollTop; syncEnd(l, $('#agentEnd'));
}, { passive: true });
// 맨 아래를 보고 있으면 그림이 늦게 뜨거나 입력칸이 커져도 맨 아래에 있는다. 위쪽을 읽고 있으면 그 줄이 그대로 있는다
const agentLow = () => !rolledUp($('#agentBody'), agentTop) && (agentPin && agentPin.id === currentAgent ? agentPin.down : agentAtEnd);
const followAgent = () => { if (agentLow()) agentDown(); };
function stickEnd(box, low, down) {
  box.addEventListener('load', e => {
    const i = e.target; if (!i.dataset?.up || !i.naturalWidth) return;
    const was = i.offsetHeight, above = i.getBoundingClientRect().top < box.getBoundingClientRect().top;
    i.style.cssText = IMG_SIZE[i.dataset.up] = imgSize(i.naturalWidth, i.naturalHeight, !!i.closest('.made'));
    if (low()) down(); else if (above) box.scrollTop += i.offsetHeight - was;
  }, true); // load는 위로 올라오지 않아서 내려가는 길에 잡는다
  new ResizeObserver(down).observe(box);
}
// 답에 띄운 HTML이 알려 준 높이로 맞추고, 지금 테마를 알려 준다. 우리가 띄운 틀이 보낸 것만 듣는다
const visTheme = w => w?.postMessage({ lycaoTheme: document.documentElement.dataset.theme }, '*');
addEventListener('message', e => {
  const f = [...document.querySelectorAll('.vis iframe, #visDlg iframe, .fview iframe')].find(x => x.contentWindow === e.source); if (!f) return;
  if (e.data?.lycaoReady) return visTheme(e.source);
  const h = Number(e.data?.lycaoHeight); if (!(h > 0) || f.closest('#visDlg, .fview')) return;
  const inLog = !!f.closest('#log'), box = inLog ? $('#log') : $('#agentBody'), was = f.offsetHeight, low = inLog ? logLow() : agentLow(), above = f.getBoundingClientRect().top < box.getBoundingClientRect().top, px = Math.min(Math.ceil(h), VIS_MAX);
  if (px === was) return; f.style.height = `${VIS_H[f.src.split('/').pop()] = px}px`;
  if (low) inLog ? followLog() : followAgent(); else if (above) box.scrollTop += px - was;
});
new MutationObserver(() => { for (const f of document.querySelectorAll('.vis iframe, #visDlg iframe, .fview iframe')) visTheme(f.contentWindow); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
for (const box of ['#log', '#agentBody']) $(box).addEventListener('click', e => { const b = e.target.closest('[data-visbig]'); if (!b) return; const name = b.previousElementSibling.textContent; $('#visName').textContent = name; $('#visBody').innerHTML = (box === '#log' ? visFrame(current, b.dataset.visbig, esc(name)) : visFrame(currentArch ?? currentAgent, b.dataset.visbig, esc(name), currentArch ? archVisUrl : orcaVisUrl)).replace(/ style="[^"]*"/, ''); $('#visDlg').showModal(); });
$('#visClose').onclick = () => $('#visDlg').close();
$('#visDlg').addEventListener('click', e => { if (e.target === $('#visDlg')) $('#visDlg').close(); });
$('#visDlg').addEventListener('close', () => { $('#visBody').innerHTML = ''; });
// 폴더에서 바로 띄운 그림의 파일이 이미 없다
document.addEventListener('error', e => { const i = e.target; if (i.dataset?.up?.startsWith('file?')) i.closest('.upimg').outerHTML = `<div class="visno">${esc(i.alt)} · ${esc(tr('vis.gone'))}</div>`; }, true);
stickEnd($('#log'), logLow, followLog); stickEnd($('#agentBody'), agentLow, followAgent);
// 맨 아래로. 멀리서부터 미끄러져 내려가면 맥 앱과 Safari가 지나는 자리를 그리지 못해 화면이 텅 빈다. 바로 위까지 건너뛰고 마지막만 미끄러진다
function slideEnd(box) {
  const near = box.scrollHeight - box.clientHeight * 1.5; if (box.scrollTop < near) box.scrollTop = near;
  box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
}
$('#logEnd').onclick = () => { toNow(); autoscroll = true; logTop = 0; slideEnd($('#log')); };
$('#agentEnd').onclick = () => { agentPin = null; agentAtEnd = true; agentTop = 0; slideEnd($('#agentBody')); };
// 오른쪽 칸 하나를 둘이 나눠 쓴다: 토큰 단추 = 사용량(use), 참가자 단추 = 대화상대(who). 연 단추를 다시 누르면 닫는다
function openSide(view) {
  const p = $('#people'), on = !!view && !(p.classList.contains('open') && p.dataset.view === view); if (view) p.dataset.view = view; p.classList.toggle('open', on);
  if (!on && MP?.btn === $('#inviteBtn')) closePick();
  const h = $('#sideH'); h.dataset.i18n = p.dataset.view === 'use' ? 'use.title' : 'chat.people'; h.textContent = tr(h.dataset.i18n); $('#tokOpen').setAttribute('aria-expanded', String(on && view === 'use')); $('#peopleBtn').setAttribute('aria-expanded', String(on && view === 'who'));
  if (on && view === 'use') { drawSubUse(); loadUsage(); }
}
$('#tokOpen').onclick = () => openSide('use');
$('#peopleBtn').onclick = () => openSide('who');
$('#closePeople').onclick = () => openSide(null);
$('#inviteBtn').onclick = e => {
  if (!current || !curState) return;
  const solo = curState.mode === 'solo', clis = pickClis(solo ? cliOf(curState.members?.[0]?.id) : firstCli()), cli = clis[0] ?? 'claude';
  openPick(e.currentTarget, { cur: { cli, model: null, effort: null }, clis, def: false, fresh: true, multi: {
    closeOnAdd: solo,
    onAdd: async n => {
      const at = current, beforeIds = new Set((curState?.members ?? []).map(m => m.id));
      const r = await post('join', { who: n.cli, model: joinModel(n.model, n.effort) });
      if (r.error) return { error: r.error };
      if (r.id && current === at) { await refresh(); if (!wide()) openSide(null); open(r.id); return {}; }
      return { at, beforeIds };
    },
    onEffort: async (effort, added) => {
      if (!current || current !== added?.at) return '';
      const target = (curState?.members ?? []).find(m => !added.beforeIds?.has(m.id) && cliOf(m.id) === added.cli);
      if (!target) return '';
      const r = await post('model', { who: target.id, model: joinModel(splitModel(target.model).model, effort) });
      return r.error ?? '';
    },
  } });
};
$('#people').onclick = async e => {
  const l = e.target.closest('[data-leave]');
  if (!current || !l) return;
  l.disabled = true; l.textContent = tr('room.removing');
  const r = await post('leave', { who: l.dataset.leave });
  if (r.error) { l.disabled = false; l.textContent = tr('act.kick'); popup(r.error); }
};
$('#stop').onclick = () => current && post('stop');

// 맥 앱에서 누른 글자가 0.3초 넘게 늦으면 얼마나, 어디서 늦었는지 이 컴퓨터에 적는다 (lib/stall.mjs). 어떤 키인지는 적지 않는다
//   밀린 키는 한꺼번에 오니 10초에 한 번만, 가장 오래 기다린 첫 것을 적는다
let stallAt = -1e9, screenAt = 0;
addEventListener('resize', () => { screenAt = performance.now(); });
addEventListener('keydown', e => {
  const got = performance.now(), wait = got - e.timeStamp; if (!APP_KEY || !e.isTrusted || got - stallAt < 10_000 || wait > 120_000) return;
  requestAnimationFrame(() => setTimeout(() => {
    const now = performance.now(), draw = now - got; if ((wait < 300 && draw < 300) || now - stallAt < 10_000) return; stallAt = now;
    api('/api/stall', { json: { wait, draw, up: now / 1000, moved: (now - screenAt) / 1000, work: document.querySelectorAll('.dr.working').length, nodes: document.querySelectorAll('*').length, w: innerWidth, h: innerHeight, dpr: devicePixelRatio } }).catch(() => {});
  }));
}, true);
