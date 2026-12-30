// 지난 대화의 본문 검색에 쓰는 글자 다루기. 저장하는 쪽(lib/archive-worker.mjs)과 찾는 쪽(lib/archive.mjs)이 같은 규칙으로 잘라야 찾아진다
//   한글·한자·가나는 두 글자씩 겹쳐 자른다: "결제를" → 결제 제를 를. 그래서 "결제"로 "결제를"을 찾는다. 끝의 한 글자는 한 글자만 쳤을 때 찾으려고 둔다
//   영어·숫자·코드는 낱말 그대로 두고 FTS5의 unicode61이 나눈다. 두 글자씩 자르면 색인만 커진다
const CJK = '\\p{Script=Hangul}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}', RUNS = new RegExp(`[${CJK}]+|[^${CJK}]+`, 'gu'), IS = new RegExp(`^[${CJK}]`, 'u'), WORD = /[\p{L}\p{N}]/u;
const norm = s => String(s ?? '').normalize('NFC').toLowerCase(); // 맥의 파일 이름은 한글이 자모로 풀려 있다
const pairs = (run, tail) => { const c = [...run], out = []; for (let i = 0; i + 1 < c.length; i++) out.push(c[i] + c[i + 1]); if (tail || c.length === 1) out.push(c.at(-1)); return out.join(' '); };
export const grams = s => (norm(s).match(RUNS) ?? []).map(r => IS.test(r) ? pairs(r, true) : r).join(' ');

const termsOf = q => norm(q).split(/\s+/).filter(t => WORD.test(t)).slice(0, 12);
// 찾을 말 → FTS5 식. 띄어 쓴 말은 모두 들어 있어야 한다. 찾을 것이 없으면 null
export function matchOf(q) {
  const l = termsOf(q).map(t => {
    const runs = (t.match(RUNS) ?? []).filter((r, i, a) => WORD.test(r) || i < a.length - 1), last = runs.at(-1), whole = IS.test(last) && [...last].length > 1; // 끝이 두 글자 넘는 한글이면 그대로, 아니면 그 말로 시작하는 것까지
    return `"${runs.map((r, i) => IS.test(r) ? pairs(r, i < runs.length - 1) : r).join(' ').replaceAll('"', ' ')}"${whole ? '' : '*'}`;
  });
  return l.length ? l.join(' AND ') : null;
}
// 목록에 보일 한 줄. 찾은 말이 가운데쯤 오게 자른다 → [{ t, hit }]
export function cutAround(body, q, { before = 30, size = 140 } = {}) {
  const text = String(body ?? '').normalize('NFC'), low = text.toLowerCase(), terms = termsOf(q).map(t => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean), at = Math.max(0, Math.min(...terms.map(t => low.indexOf(t)).filter(i => i >= 0), text.length));
  const from = at === text.length ? 0 : Math.max(0, at - before), line = `${from ? '…' : ''}${text.slice(from, from + size)}${from + size < text.length ? '…' : ''}`.replace(/\s+/g, ' ').trim(), l = line.toLowerCase(), out = [];
  for (let i = 0; i < line.length;) {
    let next = -1, len = 0; for (const t of terms) { const j = l.indexOf(t, i); if (j >= 0 && (next < 0 || j < next || j === next && t.length > len)) { next = j; len = t.length; } }
    if (next < 0) { out.push({ t: line.slice(i), hit: false }); break; }
    if (next > i) out.push({ t: line.slice(i, next), hit: false }); out.push({ t: line.slice(next, next + len), hit: true }); i = next + len;
  }
  return out;
}
