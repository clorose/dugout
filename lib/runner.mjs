// 이 방에 토론 프로세스(debate.mjs --room)가 없으면 띄운다. 웹 서버와 Discord 봇이 같이 쓴다.
// 부른 쪽과 분리해서 띄운다 (서버나 봇이 재시작돼도 진행 중인 토론은 끝까지 간다). 오류 출력은 방 폴더의 stderr.log로.
import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasInbox, listInbox, lockHolder, nowInbox, stopRoom } from './room.mjs';
import { isClear } from './commands.mjs';
import { currentLocale } from './i18n.mjs';

const LIVE_IDLE = 30 * 60_000; // 1:1 작업의 AI를 다음 말까지 켜 두는 시간 (debate.mjs)

const DEBATE = fileURLToPath(new URL('../debate.mjs', import.meta.url));

export function ensureRunner(dir) {
  if (lockHolder(dir)) return;
  const err = openSync(join(dir, 'stderr.log'), 'a');
  const child = spawn(process.execPath, [DEBATE, '--room', dir], { stdio: ['ignore', 'ignore', err], detached: true, env: { ...process.env, LYCAO_LANG: currentLocale(), LYCAO_LIVE_IDLE: process.env.LYCAO_LIVE_IDLE ?? LIVE_IDLE } }); // 토론이 남기는 알림 글도 지금 언어로
  closeSync(err);
  child.unref();
}

// 하던 일을 멈추고, 기다리던 말이 있으면 프로세스가 끝나는 대로 바로 보낸다. AI가 아직 읽지 않은 말도 끝나면서 대기열로 돌아온다 (debate.mjs의 settleSent)
export function stopAndGo(dir) {
  const r = stopRoom(dir); if (!r) return null;
  let n = 0; const t = setInterval(() => { if (lockHolder(dir) && ++n < 300) return; clearInterval(t); if (!lockHolder(dir) && hasInbox(dir)) ensureRunner(dir); }, 50);
  return r;
}

// 지금 보내기. 답하는 중에 말은 바로 끼워 넣지만(debate.mjs의 feed) /clear는 끼워 넣을 수 없어서, 하던 답을 멈추고 비운다
export function sendNow(dir, id) {
  const text = listInbox(dir).find(x => x.id === id)?.text; nowInbox(dir, id);
  if (!isClear(text) || !stopAndGo(dir)) ensureRunner(dir);
}
