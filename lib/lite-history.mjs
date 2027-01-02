// 채팅을 열 때 화면에 보내는 기록을 줄인다. 긴 채팅은 몇 MB라서 폰에서는 열 때마다 몇 초씩 걸린다 (화면은 ui/app/session.js의 linkRoom, room.js의 loadPart)
//   lite: 마지막 KEEP개만 그대로 보내고, 그 앞은 긴 값(답 전문, 한 일, 변경 내용)을 빼고 lite 표시를 붙인다. 개수와 자리는 그대로라서 화면은 토큰 합계와 순서를 전과 같이 센다
//   화면은 위로 올릴 때 뺀 것을 /part로 받아 채운다
//   markOf: 화면이 이미 가진 기록과 같은지 견주는 표시 (<개수>.<해시>). 화면이 다시 열 때 돌려주고, 같으면 그 뒤에 늘어난 것만 보낸다
import { createHash } from 'node:crypto';

const KEEP = 80, LONG = 100, WHOLE = new Set(['usage', 'used', 'git', 'merge', 'mail', 'to']); // WHOLE = 화면이 안 보이는 줄에서도 읽는 것
// from = history의 첫 줄이 전체에서 몇 번째인지, asking = 답을 기다리는 허락 요청의 ID들 (오래됐어도 화면 끝에 보인다)
export function lite(history, from = 0, asking = []) {
  const end = history.findLastIndex(e => e.kind === 'end'), cut = history.length - KEEP, ids = new Set(asking); // 마지막 결론에는 '정리' 카드가 붙는다
  return history.slice(from).map((e, i) => {
    if (from + i >= cut || from + i === end || e.event === 'ask' && ids.has(e.ask)) return e;
    const o = {}; let less = false;
    for (const [k, v] of Object.entries(e)) {
      if (WHOLE.has(k) || (typeof v === 'string' ? v.length : v && typeof v === 'object' ? JSON.stringify(v).length : 0) <= LONG) { o[k] = v; continue; }
      less = true; if (typeof v === 'string') o[k] = v.slice(0, 40);
    }
    return less ? { ...o, lite: true } : e;
  });
}
const hash = lines => { const h = createHash('sha1'); for (const l of lines) h.update(l).update('\n'); return h.digest('hex').slice(0, 16); };
export const markOf = lines => `${lines.length}.${hash(lines)}`;
// 화면이 준 표시가 지금 기록의 앞부분과 같으면 그 개수, 아니면 0
export function sameUpTo(mark, lines) {
  const n = Number(/^(\d+)\.[0-9a-f]{16}$/.exec(mark ?? '')?.[1]) || 0;
  return n && n <= lines.length && markOf(lines.slice(0, n)) === mark ? n : 0;
}
