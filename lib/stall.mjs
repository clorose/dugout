// 맥 앱에서 글자가 늦게 나온 순간의 기록. <ROOT>/stall.jsonl (0600, 마지막 200줄). 이 컴퓨터에만 남고, 친 글자는 받지도 적지도 않는다
//   wait = 키를 누르고 화면이 그것을 받을 때까지(ms). 길면 앱의 창이 막힌 것이다
//   draw = 받고 나서 화면을 다시 그릴 때까지(ms). 길면 화면이 막힌 것이다
//   up = 화면을 연 지 몇 초, moved = 마지막으로 모니터나 창 크기가 바뀐 지 몇 초, work = 일하는 대화 수, nodes = 화면의 요소 수
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './root.mjs';

const FILE = join(ROOT, 'stall.jsonl'), KEEP = 200, KEYS = ['wait', 'draw', 'up', 'moved', 'work', 'nodes', 'w', 'h', 'dpr'];
export function noteStall(b) {
  const row = { at: new Date().toISOString() }; for (const k of KEYS) if (Number.isFinite(b?.[k])) row[k] = Math.round(b[k] * 10) / 10;
  if (row.wait == null || row.draw == null) return false;
  let had = []; try { had = readFileSync(FILE, 'utf8').trim().split('\n').filter(Boolean); } catch {}
  writeFileSync(`${FILE}.tmp`, [...had, JSON.stringify(row)].slice(-KEEP).join('\n') + '\n', { mode: 0o600 }); renameSync(`${FILE}.tmp`, FILE); return true;
}
