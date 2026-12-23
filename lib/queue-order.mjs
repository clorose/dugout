// 대기 중인 말의 순서와 번호. 열린 세션(lib/queue.mjs)과 채널(lib/room.mjs의 inbox)이 같이 쓴다. 전부 순수 함수다
//   같은 번호(g)는 한꺼번에 보내고, AI가 그 묶음을 다 끝내면 다음 번호를 보낸다. 번호는 늘 1부터 빈틈없이 다시 매긴다 (1, 3 → 1, 2)
import { tt } from './i18n.mjs';

// 번호 순으로 놓고(같은 번호는 놓인 순서 그대로) 다시 매긴다
export function regroup(items) {
  const sorted = items.map((x, i) => [x, i]).sort((a, b) => (a[0].g ?? 1) - (b[0].g ?? 1) || a[1] - b[1]).map(([x]) => x);
  let n = 0, last = null;
  return sorted.map(x => { const g = x.g ?? 1; if (g !== last) { n++; last = g; } return { ...x, g: n }; });
}
const pick = (items, id) => { const list = regroup(items), x = list.find(i => i.id === id); if (!x) throw new Error(tt('err.alreadySent')); return { x, rest: list.filter(i => i !== x) }; };
// id를 before 앞으로 옮긴다. before가 없으면 맨 뒤. 놓은 자리의 앞 말 번호를 따른다 (맨 위면 뒤 말 번호)
export function moved(items, id, before = null) {
  const { x, rest } = pick(items, id), at = rest.findIndex(i => i.id === before), k = at < 0 ? rest.length : at;
  rest.splice(k, 0, { ...x, g: rest[k - 1]?.g ?? rest[k]?.g ?? 1 });
  return regroup(rest);
}
// 번호 바꾸기. 바꾼 번호 묶음의 맨 뒤로 간다
export function grouped(items, id, g) {
  g = Math.floor(Number(g)); if (!(g >= 1 && g <= 999)) throw new Error(tt('err.groupMin'));
  const { x, rest } = pick(items, id), k = rest.findLastIndex(i => i.g <= g);
  rest.splice(k + 1, 0, { ...x, g: Math.min(g, (rest.at(-1)?.g ?? 0) + 1) });
  return regroup(rest);
}
// 이번에 보낼 것: 맨 앞 번호 묶음. 그 안에 /명령이나 보내다 실패한 것이 있으면 그 앞까지 (명령은 뒤의 글이 인자가 되지 않게 하나만 따로)
export function nextOut(items) {
  const first = items.filter(x => x.g === items[0].g), cmd = first.findIndex(x => x.text.startsWith('/') || x.err);
  return cmd < 0 ? first : first.slice(0, cmd || 1);
}
