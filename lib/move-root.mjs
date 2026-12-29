// 이름을 바꾸기 전의 데이터 폴더(~/.duggle, ~/.dugout, ~/.ai-debate)를 ~/.lycao로 옮긴다. 웹 서버가 켜질 때 한 번, 다른 모듈이 폴더를 정하기 전에 한다
//   다른 곳(lib/root.mjs)에서는 옮기지 않는다. 시험이나 스크립트가 모듈을 불러오기만 해도 진짜 폴더가 옮겨지기 때문이다. 환경 변수로 폴더를 정했거나 ~/.lycao가 이미 있으면 그대로 둔다
//   옛 이름은 새 폴더로 가는 링크로 남긴다. 켜져 있는 채팅·터미널·앱이 옛 경로로 계속 읽고 쓰고, 기록에 남은 옛 경로도 열린다
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const list = d => { try { return readdirSync(d).map(n => join(d, n)); } catch { return []; } };
function moveRoot(home) {
  const to = join(home, '.lycao'), at = p => lstatSync(p, { throwIfNoEntry: false }); if (at(to)) return;
  const old = ['.duggle', '.dugout', '.ai-debate'].map(n => join(home, n)).find(p => at(p)?.isDirectory()); if (!old) return; // 링크는 폴더로 세지 않는다
  const link = `${old}.link`; rmSync(link, { force: true }); symlinkSync(to, link); // 링크를 먼저 만들어 옛 경로가 비는 틈을 줄인다
  try { renameSync(old, to); } catch (e) { rmSync(link, { force: true }); throw e; }
  try { renameSync(link, old); } catch (e) { rmSync(link, { force: true }); renameSync(to, old); throw e; }
  // git에 적힌 워크트리의 자리를 새 경로로 고친다
  for (const p of [...list(join(to, '.worktrees')), ...list(join(to, 'worktrees')).flatMap(list)]) if (existsSync(join(p, '.git'))) spawnSync('git', ['-C', p, 'worktree', 'repair'], { stdio: 'ignore', timeout: 10_000 });
}
if (!process.env.LYCAO_ROOT && !process.env.DUGOUT_ROOT && !process.env.AI_DEBATE_ROOT) try { moveRoot(homedir()); } catch (e) { console.error(e.message); } // 못 옮기면 옛 폴더를 그대로 쓴다
