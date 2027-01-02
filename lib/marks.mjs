// AI가 답의 맨 끝에 따로 적어 lycao에 알리는 줄. 떼어서 쓰고 화면에는 보이지 않는다
//   [[merge: 커밋 제목]] 합쳐도 된다고 본다 (lib/merge.mjs), [[title: 새 제목]] 대화 제목을 바꾼다 (사용자가 바꾸자고 했을 때)
//   [[wait: 대화 | 할 일]] 그 대화가 끝나면 깨워 달라, [[tell: 대화 | 할 말]] 그 대화에 시켜 달라 (lib/relay.mjs). 여러 줄 쓸 수 있다
//   [[done: 대화]] 기다리던 목적을 이뤘으니 그만 기다린다
//   [[ask: 대화 | 물음]] 그 대화의 AI에게 묻고 답을 받는다 (lib/ask.mjs)
//   [[push: 사용자가 한 말]] 합칠 브랜치를 푸시해 달라. 푸시를 시킨 말을 그대로 옮겨 적는다 (정말 한 말인지 lib/push.mjs가 본다). 머지하지 않은 것을 일부러 빼면 [[push: 사용자가 한 말 | skip]]
//   코치(lib/coach.mjs)만 쓰는 것: [[commit: 대화나 all | push: 사용자가 한 말]] 남은 작업이 있는 채팅에 커밋·머지(·푸시)를 시킨다 (lib/commit-ask.mjs), [[look: 무엇 | 대화]] 그 정보를 꺼내 본다
//   코치만: [[keep: 커밋 제목 | 파일이나 폴더 | …]] 원래 폴더의 커밋 안 한 파일을 커밋한다, [[drop: 파일이나 폴더 | …]] 버린다 (lib/tidy.mjs). text = 한 줄에 하나씩
//   맨 끝에 있는 것만 본다. 본문에서 이 형식을 설명한 것은 그대로 둔다
export const RELAY = '[lycao]'; // lycao가 대화에 넣은 말의 머리. 사용자가 한 말과 가린다
export const newHead = t => String(t ?? '').replace(/^\[duggle\]/, RELAY), ours = t => newHead(t).startsWith(RELAY); // 이름을 바꾸기 전에 쌓인 말은 [duggle]로 시작한다
const lineOf = ks => new RegExp(`(?:^|\\n)[ \\t]*\\[\\[(?:(${ks}):[ \\t]*([^\\n]*?)|push(?::[ \\t]*([^\\n]*?))?)[ \\t]*\\]\\]\\s*$`, 'i');
const LINE = lineOf('merge|title|wait|done|tell|ask'), COACH = lineOf('merge|title|wait|done|tell|commit|look|keep|drop');
export const oneLine = (s, max = 100) => [...String(s ?? '').replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, max).join('').trim();
// 답 → { text, merge?: 커밋 제목, title?: 새 대화 제목, relays?: [{ op, to, text }] 적은 순서, looks?: [{ what, id }] }
export function takeMarks(raw, { coach = false } = {}) {
  let text = raw, m; const out = {}, relays = [], looks = [], re = coach ? COACH : LINE;
  while ((m = String(text ?? '').match(re))) {
    const k = m[1]?.toLowerCase();
    if (!k) { if (!relays.some(r => r.op === 'push')) relays.unshift({ op: 'push', to: '', text: oneLine(m[3], 200) }); }
    else if (k === 'keep' || k === 'drop') {
      const l = m[2].split('|').map(s => s.trim()).filter(Boolean), to = k === 'keep' ? oneLine(l.shift()) : '';
      if (l.length && (to || k === 'drop')) relays.unshift({ op: k, to, text: l.join('\n') });
    }
    else if (!['merge', 'title'].includes(k)) {
      const i = m[2].indexOf('|'), to = oneLine(i < 0 ? m[2] : m[2].slice(0, i), 200), what = i < 0 ? '' : oneLine(m[2].slice(i + 1), 4000);
      if (to && k === 'look') looks.unshift({ what: to.toLowerCase(), id: what }); else if (to && (what || ['wait', 'done', 'commit'].includes(k))) relays.unshift({ op: k, to, text: what });
    }
    else { const v = oneLine(m[2]); if (v && !(k in out)) out[k] = v; }
    text = text.slice(0, m.index).trimEnd();
  }
  return { text, ...out, ...(relays.length && { relays }), ...(looks.length && { looks }) };
}
