// 이 방에 토론 프로세스(debate.mjs --room)가 없으면 띄운다. 웹 서버와 Discord 봇이 같이 쓴다.
// 부른 쪽과 분리해서 띄운다 (서버나 봇이 재시작돼도 진행 중인 토론은 끝까지 간다). 오류 출력은 방 폴더의 stderr.log로.
import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockHolder } from './room.mjs';

const DEBATE = fileURLToPath(new URL('../debate.mjs', import.meta.url));

export function ensureRunner(dir) {
  if (lockHolder(dir)) return;
  const err = openSync(join(dir, 'stderr.log'), 'a');
  const child = spawn(process.execPath, [DEBATE, '--room', dir], { stdio: ['ignore', 'ignore', err], detached: true });
  closeSync(err);
  child.unref();
}
