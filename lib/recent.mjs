// 채팅 밖의 AI에게 그 채팅의 최근 대화를 건넬 때 쓰는 글 (리뷰 토론, 다른 채팅에 묻기). 파일과 명령 결과는 빼고 주고받은 말만 넣는다
import { fmtEntry, sinceClear } from './room.mjs';
const EACH = 3000, TOTAL = 30_000;
// 긴 말은 앞과 뒤를 남긴다. 결론이 뒤에 있을 때가 많다
export const clip = (s, max) => s.length <= max ? s : `${s.slice(0, Math.floor(max * 0.4))}\n…\n${s.slice(-Math.floor(max * 0.6))}`;
export function recentTalk(history, n = 20) {
  const out = []; let size = 0;
  for (const e of sinceClear(history).filter(e => (e.kind === 'user' || e.kind === 'ai' || e.kind === 'chair') && e.text?.trim()).slice(-n).reverse()) {
    const s = clip(fmtEntry(e), EACH); if (out.length && size + s.length > TOTAL) break;
    size += s.length; out.unshift(s);
  }
  return out.join('\n\n');
}
