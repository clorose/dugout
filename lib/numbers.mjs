// 번호: 채팅은 프로젝트와 상관없이 하나로 이어지는 숫자(36), 프로젝트는 글자(A, B, … Z, AA)다. 브리핑, 프로젝트 화면, 코치가 같은 번호를 쓴다
//   번호는 채팅에 붙는다. 순서가 바뀌거나 다른 채팅이 닫혀도 그대로다. 새 채팅은 비어 있는 가장 작은 번호를 받는다
//   브리핑에 나오는 채팅만 번호를 받는다(lib/hq.mjs). 브리핑에서 빠진 채팅(대기 중이 됐거나 닫힘)의 번호는 하루 뒤에 다시 쓴다. 그 안에 돌아오면 같은 번호고, 다른 앱이 잠깐 꺼졌다 켜져도 번호가 그대로고, 방금까지 쓰던 번호가 다른 채팅을 가리키지 않는다
// <ROOT>/numbers.json { 채팅 id: { n, gone? } }. 서버만 쓰고(numberTalks), 코치는 읽기만 한다(numbers)
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';

const FILE = () => join(ROOT, 'numbers.json'), KEEP = 864e5;
const load = () => { try { const o = JSON.parse(readFileSync(FILE(), 'utf8')); return new Map(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([, v]) => Number.isInteger(v?.n) && v.n > 0)); } catch { return new Map(); } };

export const numbers = () => new Map([...load()].map(([id, v]) => [id, v.n]));
// ids = 지금 브리핑에 나오는 채팅 전부, 번호를 매길 순서대로 → Map(id → 번호)
export function numberTalks(ids, now = Date.now()) {
  const m = load(), was = JSON.stringify([...m]), here = new Set(ids);
  for (const [id, v] of m) if (here.has(id)) delete v.gone; else if (!v.gone) v.gone = now; else if (now - v.gone > KEEP) m.delete(id);
  const used = new Set([...m.values()].map(v => v.n)); let next = 1;
  for (const id of here) if (!m.has(id)) { while (used.has(next)) next++; used.add(next); m.set(id, { n: next }); }
  if (JSON.stringify([...m]) !== was) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(Object.fromEntries(m)), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }
  return new Map([...here].map(id => [id, m.get(id).n]));
}
export const letterOf = n => (n > 26 ? letterOf(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
