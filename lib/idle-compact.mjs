// 쉬는 대화 압축: Claude는 앞 대화를 1시간 동안 캐시에 두고 싸게 다시 읽는다. 그 시간이 지나면 다음 말에 대화 전체를 새로 넣어야 해서,
//   지나기 전(1시간의 90%, 54분)에 /compact로 줄여 둔다. 큰 대화(20만 토큰부터)만 한다. 기본이 켜짐이고 설정에서 끈다 (tags.json의 times.compact)
//   여기서는 때가 된 1:1 채널을 찾아 작업(task.json의 compact)만 남긴다. 줄이는 것은 그 채널의 프로세스가 한다 (debate.mjs의 idleCompact)
//   Orca나 터미널에서 연 대화는 건드리지 않는다. 캐시가 5분짜리인 대화(다른 AI 포함)는 이미 늦어서 하지 않는다
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, INDEX, isRoom, loadState, loadHistory, sinceClear, lockHolder, isBusy, hasTask, postTask, listInbox, cliOf } from './room.mjs';
import { cacheOf } from './transcript.mjs';
import { fileOf } from './context.mjs';
import { timesOf } from './tags.mjs';
import { ensureRunner } from './runner.mjs';

export const HOUR = 3600_000, SHARE = 0.9, BIG = 200_000, SPARE = 120_000; // SPARE = 캐시가 사라지기 직전에는 시작하지 않는다
// c = { at: 마지막으로 읽은 때, ttl: 캐시를 두는 시간, context: 대화에 든 양 }
export const isDue = (c, now) => !!c && c.ttl === HOUR && c.context >= BIG && now >= c.at + c.ttl * SHARE && now < c.at + c.ttl - SPARE;

function dueRoom(dir, now) {
  if (now - statSync(join(dir, 'history.jsonl')).mtimeMs > HOUR) return null; // 이미 늦었다. 오래된 채널은 여기서 걸러 더 읽지 않는다
  const st = loadState(dir), m = st?.members?.[0]; if (st?.mode !== 'solo' || !m?.sessionId || m.fork || cliOf(m) !== 'claude' || st.worktree?.done || !existsSync(st.cwd)) return null;
  const c = cacheOf(fileOf('claude', m.sessionId, st.cwd)); if (!isDue(c, now) || st.idleTried === c.at) return null;
  if (isBusy(dir) || hasTask(dir) || listInbox(dir).length || (lockHolder(dir) && (st.tasks?.length || st.asking?.length))) return null;
  const last = sinceClear(loadHistory(dir)).findLast(e => ['user', 'ai', 'end'].includes(e.kind)); // 답이 잘 끝난 대화만
  return last?.kind === 'ai' ? c.at : null;
}
export function compactIdle({ now = Date.now(), run = ensureRunner } = {}) {
  if (!timesOf().compact) return [];
  let ids = []; try { ids = readdirSync(INDEX); } catch {}
  return ids.filter(id => {
    const dir = join(ROOT, id);
    try { const at = isRoom(dir) ? dueRoom(dir, now) : null; if (at == null) return false; postTask(dir, { op: 'compact', at }); run(dir); return true; } catch { return false; }
  });
}
