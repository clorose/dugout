// ---------- 글꼴과 글자 크기 (설정의 화면) ----------
// 기기마다 깔린 글꼴이 달라서 이 기기의 localStorage에만 둔다: dugout:font, codefont = 글꼴 이름(없으면 기기 기본), dugout:editfont(연 파일과 변경 내용), termfont(터미널 화면과 서버 로그) = 없으면 codefont를 따른다, dugout:fontsize = s | l(없으면 보통)
//   app.css의 --font, --code, --edit, --term이 글꼴이고, 글자 크기는 모두 calc(…px*var(--fz))다. 그리기 전에 index.html의 첫 스크립트가 같은 값을 먼저 건다
const FONT_KEYS = { font: 'dugout:font', code: 'dugout:codefont', edit: 'dugout:editfont', term: 'dugout:termfont' }, FONTS = Object.keys(FONT_KEYS);
const FONT_LIST = {
  font: ['Pretendard', 'Pretendard Variable', 'Jetendard', 'SUIT', 'SUIT Variable', 'Wanted Sans', 'Wanted Sans Variable', 'Spoqa Han Sans Neo', 'IBM Plex Sans KR', 'Noto Sans KR', 'Noto Sans CJK KR', 'Apple SD Gothic Neo', 'Malgun Gothic', 'NanumGothic', 'Nanum Gothic', 'NanumSquare', 'NanumSquare Neo', 'NanumBarunGothic', 'Gmarket Sans', 'KoPubWorldDotum', 'NanumMyeongjo', 'Nanum Myeongjo', 'Noto Serif KR', 'AppleMyungjo', 'Batang', 'Inter', 'Inter Variable', 'Helvetica Neue', 'Segoe UI', 'Roboto', 'Arial', 'Georgia', 'Hiragino Sans', 'Noto Sans JP', 'Yu Gothic', 'Meiryo', 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei'],
  code: ['SF Mono', 'Menlo', 'Monaco', 'Consolas', 'D2Coding', 'D2Coding ligature', 'D2CodingLigature Nerd Font', 'Jetendard', 'JetBrains Mono', 'JetBrainsMono Nerd Font', 'JetBrainsMono Nerd Font Mono', 'Fira Code', 'FiraCode Nerd Font', 'FiraCode Nerd Font Mono', 'Hack', 'Hack Nerd Font', 'Hack Nerd Font Mono', 'MesloLGS NF', 'MesloLGS Nerd Font', 'MesloLGM Nerd Font Mono', 'Cascadia Code', 'Cascadia Mono', 'Source Code Pro', 'IBM Plex Mono', 'Geist Mono', 'Monaspace Neon', 'Sarasa Mono K', 'NanumGothicCoding', 'Nanum Gothic Coding', 'Ubuntu Mono', 'DejaVu Sans Mono', 'Courier New'],
};
const fontName = s => String(s ?? '').replace(/["'\\;{}<>\p{C}]/gu, '').trim().slice(0, 80), fontOf = k => { try { return fontName(localStorage.getItem(FONT_KEYS[k])); } catch { return ''; } };
// 이 기기에 있는 글꼴만 남긴다: 없는 글꼴은 뒤에 적은 글꼴로 그려져서 너비가 같다. 맥 앱(WebKit)의 캔버스는 직접 설치한 글꼴을 못 써서 화면 요소로 잰다
function fontsHere(names) {
  const bases = ['monospace', 'serif', 'sans-serif'], box = document.createElement('div'); box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:nowrap;font-size:40px;line-height:1';
  const put = f => { const s = document.createElement('span'); s.style.cssText = 'position:absolute'; s.style.fontFamily = f; s.textContent = 'mmmiiWW@#\uac00\ub098\ud7a3\u6f22\u3042019'; box.append(s); return s; };
  const plain = bases.map(put), each = names.map(n => bases.map(b => put(`"${n}", ${b}`)));
  document.body.append(box); const w = s => s.getBoundingClientRect().width, p = plain.map(w), have = names.filter((_, i) => each[i].some((s, j) => w(s) !== p[j])); box.remove();
  const key = n => n.replace(/ /g, ''); return have.filter((n, i) => have.findIndex(x => key(x) === key(n)) === i); // NanumGothic과 Nanum Gothic은 같은 글꼴이다
}
const fontSize = () => { try { return ['s', 'l'].find(x => x === localStorage.getItem('dugout:fontsize')) ?? 'm'; } catch { return 'm'; } };
const keepLook = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch {} };
function applyFont() {
  const s = document.documentElement; for (const k of FONTS) { const n = fontOf(k); if (n) s.style.setProperty(`--${k}`, `"${n}"`); else s.style.removeProperty(`--${k}`); }
  const z = fontSize(); if (z === 'm') delete s.dataset.fs; else s.dataset.fs = z;
  for (const ta of document.querySelectorAll('.picin > textarea')) { if (ta.value) ta.value = ta.value; ta.fitText(); } // 쓰던 글의 이미지 뱃지 자리를 새 너비로 다시 잡는다
}
const FONT_OWN = {}; // 직접 입력을 골랐다
function drawFont() {
  const here = { font: fontsHere(FONT_LIST.font), code: fontsHere(FONT_LIST.code) };
  for (const k of FONTS) {
    const now = fontOf(k), have = here[k] ?? here.code, own = !!FONT_OWN[k] || !!now && !have.includes(now), sel = $(`#${k}Sel`), inp = $(`#${k}Own`);
    sel.innerHTML = `<option value="">${esc(tr(here[k] ? 'set.fontSystem' : 'set.fontSame'))}</option>${have.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}<option value="*">${esc(tr('set.fontOwn'))}</option>`;
    sel.value = own ? '*' : now; inp.hidden = !own; if (own && document.activeElement !== inp) inp.value = now;
    $(`#${k}Err`).textContent = own && now && !fontsHere([now]).length ? tr('set.fontMissing') : '';
  }
  for (const b of document.querySelectorAll('#sizeSeg [data-size]')) b.setAttribute('aria-pressed', String(b.dataset.size === fontSize()));
}
for (const k of FONTS) {
  $(`#${k}Sel`).onchange = e => { FONT_OWN[k] = e.target.value === '*'; if (!FONT_OWN[k]) { keepLook(FONT_KEYS[k], e.target.value); applyFont(); } drawFont(); if (FONT_OWN[k]) $(`#${k}Own`).focus(); };
  $(`#${k}Own`).onchange = e => { keepLook(FONT_KEYS[k], fontName(e.target.value)); applyFont(); drawFont(); };
}
$('#sizeSeg').onclick = e => { const b = e.target.closest('[data-size]'); if (!b) return; keepLook('dugout:fontsize', b.dataset.size === 'm' ? '' : b.dataset.size); applyFont(); drawFont(); };
applyFont();
