// 데이터 폴더의 위치. 다른 모듈을 하나도 불러오지 않는다 (lib/i18n.mjs처럼 어디서나 불러오는 모듈이 서로 물리지 않게).
import { existsSync, renameSync, lstatSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// 데이터 폴더. 예전 이름(~/.ai-debate)으로 쓰던 폴더가 있으면 처음 한 번 옮기고, 옛 경로는 새 폴더를 가리키는 링크로 남긴다
// (방 기록·워크트리에 옛 절대 경로가 남아 있어도, 옮기는 순간 돌고 있던 토론도 그대로 동작하게)
// 이름을 바꾸기 전부터 쓰던 폴더(~/.duggle, 그 전에는 ~/.dugout)가 있으면 그대로 쓴다 (돌고 있는 터미널 데몬·짝 설정이 그 안에 있어서 옮기지 않는다)
const legacy = () => { const at = n => join(homedir(), n), old = moveOldRoot(at('.dugout'), at('.ai-debate')); return [at('.lycao'), at('.duggle'), old].find(p => existsSync(p)) ?? at('.lycao'); };
// 이름이 duggle일 때 쓰던 환경 변수(DUGGLE_LANG 등)도 받는다. 새 이름을 준 것이 이긴다
for (const [k, v] of Object.entries(process.env)) if (k.startsWith('DUGGLE_')) process.env[`LYCAO_${k.slice(7)}`] ??= v;
export const ROOT = process.env.LYCAO_ROOT || process.env.DUGOUT_ROOT || process.env.AI_DEBATE_ROOT || legacy();
function moveOldRoot(root, old) {
  try {
    if (!existsSync(root) && existsSync(old) && !lstatSync(old).isSymbolicLink()) { renameSync(old, root); symlinkSync(root, old); }
  } catch {} // 옮기지 못하면 새 폴더로 시작한다 (옛 방은 그대로 남는다)
  return root;
}
