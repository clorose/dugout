// 쉬는 대화 압축: AI는 앞 대화를 얼마 동안 캐시에 두고 싸게 다시 읽는다. 그 시간이 지나면 다음 말에 대화 전체를 새로 넣어야 해서,
//   지나기 6분 전에 /compact로 줄여 둔다. 큰 대화(20만 토큰부터)만 한다. 기본이 켜짐이고 설정에서 AI마다 끈다 (tags.json의 times, 아래 packKey)
//   캐시를 두는 시간: Claude는 1시간(기록에 적힌 대로), Codex는 30분(OpenAI가 GPT-5.6부터 보장하는 시간. 읽을 때마다 다시 30분),
//   Antigravity는 정해진 시간이 없어서 기록 331개로 쟀다. 30분까지는 열에 여덟이 남아 있고 1시간이 넘으면 대부분 사라져서 30분으로 본다 (2026-12-31)
//   여기서는 때가 된 1:1 채널을 찾아 작업(task.json의 compact)만 남긴다. 줄이는 것은 그 채널의 프로세스가 한다 (debate.mjs의 idleCompact)
//   Orca나 터미널에서 연 대화는 건드리지 않는다. 캐시가 5분짜리인 Claude 대화는 이미 늦어서 하지 않는다
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, INDEX, isRoom, loadState, loadHistory, sinceClear, lockHolder, isBusy, hasTask, postTask, listInbox, cliOf } from './room.mjs';
import { cacheOf } from './transcript.mjs';
import { fileOf, ringOf } from './context.mjs';
import { timesOf } from './tags.mjs';
import { ensureRunner } from './runner.mjs';

export const HOUR = 3600_000, TTL = { claude: HOUR, codex: HOUR / 2, agy: HOUR / 2 }, LEAD = 360_000, BIG = 200_000, SPARE = 120_000; // SPARE = 캐시가 사라지기 직전에는 시작하지 않는다
export const packKey = cli => ({ claude: 'compact', codex: 'compactCodex', agy: 'compactAgy' })[cli] ?? null;
export const restMin = cli => (TTL[cli] - LEAD) / 60_000; // 몇 분 쉬면 압축하나
export const packOf = cli => TTL[cli] ? { key: packKey(cli), min: restMin(cli) } : null; // 설정 화면에 보일 것: 켜고 끄는 칸의 이름과, 몇 분 쉬면 압축하는지
const inTime = (at, ttl, now) => now >= at + ttl - LEAD && now < at + ttl - SPARE;
// c = { at: 마지막으로 읽은 때, ttl: 캐시를 두는 시간, context: 대화에 든 양, window: 한 번에 담는 양(알 때만) }. 담는 양이 작은 모델은 20만이 되기 전에 가득 차서 절반부터 한다
export const isDue = (c, now) => !!c && c.ttl >= HOUR / 2 && c.context >= Math.min(BIG, (c.window ?? Infinity) / 2) && inTime(c.at, c.ttl, now);

function dueRoom(dir, now, times) {
  if (now - statSync(join(dir, 'history.jsonl')).mtimeMs > HOUR) return null; // 이미 늦었다. 오래된 채널은 여기서 걸러 더 읽지 않는다
  const st = loadState(dir), m = st?.members?.[0]; if (st?.mode !== 'solo' || !m?.sessionId || m.fork || !times[packKey(cliOf(m))] || st.worktree?.done || !existsSync(st.cwd)) return null;
  const last = sinceClear(loadHistory(dir)).findLast(e => ['user', 'ai', 'end'].includes(e.kind) || e.event === 'compacted'); if (last?.kind !== 'ai') return null; // 답이 잘 끝난 대화만. 이미 압축했으면 또 하지 않는다
  const c = cacheOfRoom(cliOf(m), m.sessionId, st.cwd, last.ts, now); if (!isDue(c, now) || st.idleTried === c.at) return null;
  if (isBusy(dir) || hasTask(dir) || listInbox(dir).length || (lockHolder(dir) && (st.tasks?.length || st.asking?.length))) return null;
  return c.at;
}
// Claude는 마지막으로 읽은 때와 캐시 시간이 기록에 있다. 다른 AI는 마지막 답이 끝난 때부터 센다
function cacheOfRoom(cli, id, cwd, at, now) {
  if (cli === 'claude') return cacheOf(fileOf(cli, id, cwd));
  const r = inTime(at, TTL[cli], now) ? ringOf(fileOf(cli, id, cwd)) : null; // 때가 아니면 기록을 찾지 않는다
  return r && { at, ttl: TTL[cli], context: r.input, window: r.window };
}
export function compactIdle({ now = Date.now(), run = ensureRunner } = {}) {
  const times = timesOf(); if (!Object.keys(TTL).some(c => times[packKey(c)])) return [];
  let ids = []; try { ids = readdirSync(INDEX); } catch {}
  return ids.filter(id => {
    const dir = join(ROOT, id);
    try { const at = isRoom(dir) ? dueRoom(dir, now, times) : null; if (at == null) return false; postTask(dir, { op: 'compact', at }); run(dir); return true; } catch { return false; }
  });
}
