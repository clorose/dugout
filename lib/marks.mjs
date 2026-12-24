// AI가 답의 맨 끝에 따로 적어 duggle에 알리는 줄. 떼어서 쓰고 화면에는 보이지 않는다
//   [[merge: 커밋 제목]] 합쳐도 된다고 본다 (lib/merge.mjs), [[title: 새 제목]] 대화 제목을 바꾼다 (사용자가 바꾸자고 했을 때)
//   맨 끝에 있는 것만 본다. 본문에서 이 형식을 설명한 것은 그대로 둔다
const LINE = /(?:^|\n)[ \t]*\[\[(merge|title):[ \t]*([^\n]*?)[ \t]*\]\]\s*$/i;
export const oneLine = (s, max = 100) => [...String(s ?? '').replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, max).join('').trim();
// 답 → { text, merge?: 커밋 제목, title?: 새 대화 제목 }
export function takeMarks(raw) {
  let text = raw, m; const out = {};
  while ((m = String(text ?? '').match(LINE))) { const k = m[1].toLowerCase(), v = oneLine(m[2]); if (v && !(k in out)) out[k] = v; text = text.slice(0, m.index).trimEnd(); }
  return { text, ...out };
}
