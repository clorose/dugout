// 열어 둔 채팅 안에서 찾기(⌘F). 화면에는 앞쪽 말이 줄여서 가므로(lib/lite-history.mjs) 전문이 있는 서버가 찾는다. 화면은 ui/app/find.js
//   사람의 말과 AI의 답만 찾는다. 굵게·코드 표시(* `)는 화면에 보이지 않으므로 빼고 견준다
//   다른 곳에서 옮겨 온 채팅은 옮기기 전의 말도 찾는다. 원래 기록을 뒤에서부터 읽다가 MAX개를 찾으면 멈춘다
import { loadHistory } from './room.mjs';
import { earlier } from './adopt.mjs';

const MAX = 2000, flat = s => String(s ?? '').replace(/[*`]/g, '').toLowerCase();
// → { hits: [말의 시각, 오래된 것부터], more }
export async function findInRoom(id, dir, q, { signal } = {}) {
  q = flat(String(q ?? '').slice(0, 200)); if (!q.trim()) return { hits: [], more: false };
  const pick = l => l.filter(e => ['user', 'ai'].includes(e.kind) && e.ts && flat(e.text).includes(q)).map(e => e.ts); let hits = pick(loadHistory(dir));
  for (let at = null; hits.length <= MAX && !signal?.aborted;) { const r = await earlier(id, at).catch(() => null); if (!r) break; hits = [...pick(r.items), ...hits]; if (!(r.start > 0) || r.start === at) break; at = r.start; }
  return { hits: hits.slice(-MAX), more: hits.length > MAX };
}
