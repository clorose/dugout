// AI가 답의 맨 끝에 따로 적어 duggle에 알리는 줄. 떼어서 쓰고 화면에는 보이지 않는다
//   [[merge: 커밋 제목]] 합쳐도 된다고 본다 (lib/merge.mjs), [[title: 새 제목]] 대화 제목을 바꾼다 (사용자가 바꾸자고 했을 때)
//   [[wait: 대화 | 할 일]] 그 대화가 끝나면 깨워 달라, [[tell: 대화 | 할 말]] 그 대화에 시켜 달라 (lib/relay.mjs). 여러 줄 쓸 수 있다
//   맨 끝에 있는 것만 본다. 본문에서 이 형식을 설명한 것은 그대로 둔다
const LINE = /(?:^|\n)[ \t]*\[\[(merge|title|wait|tell):[ \t]*([^\n]*?)[ \t]*\]\]\s*$/i;
export const oneLine = (s, max = 100) => [...String(s ?? '').replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, max).join('').trim();
// 답 → { text, merge?: 커밋 제목, title?: 새 대화 제목, relays?: [{ op, to, text }] 적은 순서 }
export function takeMarks(raw) {
  let text = raw, m; const out = {}, relays = [];
  while ((m = String(text ?? '').match(LINE))) {
    const k = m[1].toLowerCase();
    if (k === 'wait' || k === 'tell') { const i = m[2].indexOf('|'), to = oneLine(i < 0 ? m[2] : m[2].slice(0, i), 200), what = i < 0 ? '' : oneLine(m[2].slice(i + 1), 4000); if (to && (what || k === 'wait')) relays.unshift({ op: k, to, text: what }); }
    else { const v = oneLine(m[2]); if (v && !(k in out)) out[k] = v; }
    text = text.slice(0, m.index).trimEnd();
  }
  return { text, ...out, ...(relays.length && { relays }) };
}
