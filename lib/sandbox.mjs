// 격리: 참가자가 홈의 프로젝트 폴더와 개인 폴더를 못 읽게 가두고, 빈 폴더에서 실행한다.
// 격리된 참가자는 파일 없이 대화만 보고 말한다. 다른 참가자가 대화에 인용한 내용은 그대로 전달된다 (막는 건 직접 읽기다).
//   macOS: sandbox-exec. 막을 폴더를 적는 방식 (홈의 번호 폴더, 작업 폴더, 방 기록, 개인 폴더)
//   Linux·WSL: bubblewrap(bwrap). 홈을 빈 폴더로 덮고 그 CLI가 쓰는 폴더만 다시 보이게 한다. WSL의 윈도우 드라이브(/mnt)도 가린다
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { ROOT } from './room.mjs';
import { groupRoots } from './folders.mjs';

const hasBwrap = () => spawnSync('bwrap', ['--version'], { stdio: 'ignore' }).status === 0;
let ok;
export const canIsolate = () => ok ??= process.platform === 'darwin' ? existsSync('/usr/bin/sandbox-exec') : process.platform === 'linux' && hasBwrap();

// Linux에서 격리해도 다시 보이게 할 홈 안의 폴더 (실행 파일, 로그인 정보, 세션 기록). 없는 것은 건너뛴다
const COMMON = ['.local/bin', '.local/share/mise', '.local/share/pnpm', '.nvm', '.volta', '.npm-global', '.bun'];
const OWN = {
  claude: ['.claude', '.claude.json', '.local/share/claude', '.cache/claude', '.local/state/claude'],
  codex: ['.codex'],
  agy: ['.gemini', '.antigravity', '.cache/antigravity', '.config/antigravity'],
  glm: ['.config/opencode', '.local/share/opencode', '.cache/opencode', '.local/state/opencode'],
  opencode: ['.config/opencode', '.local/share/opencode', '.cache/opencode', '.local/state/opencode'],
  cursor: ['.cursor', '.config/cursor', '.local/share/cursor-agent'],
};

// cwd = 방의 작업 폴더. 번호 폴더 밖에 있어도 막는다
function blocked(cwd) {
  const H = homedir();
  const list = [...groupRoots(), ROOT, cwd, ...['.ssh', '.aws', '.gnupg', '.kube', '.docker', 'Desktop', 'Documents', 'Downloads', 'dotfiles', 'Library/Mobile Documents'].map(n => join(H, n))];
  // 샌드박스는 링크를 따라간 실제 경로로 비교한다
  return [...new Set(list.filter(p => p && existsSync(p)).map(p => realpathSync(p)))];
}
const quote = p => `"${p.replace(/[\\"]/g, '\\$&')}"`;
const inside = (p, dir) => p === dir || p.startsWith(dir + '/');

// → { sandbox: [감싸는 명령과 인자], cwd: 실행할 빈 폴더 }
// key = 방과 참가자 (세션이 폴더별로 저장되는 CLI가 있어서 같은 폴더를 계속 쓴다), cli = 그 참가자의 CLI 이름 (Linux에서 열어 줄 폴더)
export function isolation(key, cwd, cli) {
  const base = join(tmpdir(), 'ai-debate-isolated'), name = key.replace(/[^\p{L}\p{N}._-]+/gu, '-');
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  if (process.platform === 'darwin') {
    const profile = join(base, `${name}.sb`);
    writeFileSync(profile, `(version 1)\n(allow default)\n(deny file-read* file-write*\n${blocked(cwd).map(p => `  (subpath ${quote(p)})`).join('\n')})\n`);
    return { sandbox: ['/usr/bin/sandbox-exec', '-f', profile], cwd: dir };
  }
  const H = homedir();
  const hide = [H, ...blocked(cwd).filter(p => !inside(p, H)), ...(existsSync('/mnt/c') ? ['/mnt'] : [])];
  const open = [...COMMON, ...(OWN[cli] ?? [])].map(p => join(H, p));
  return {
    sandbox: ['bwrap', '--dev-bind', '/', '/', ...hide.flatMap(p => ['--tmpfs', p]), ...open.flatMap(p => ['--bind-try', p, p]),
      ...(inside(dir, H) ? ['--bind', dir, dir] : []), '--chdir', dir, '--die-with-parent', '--'],
    cwd: dir,
  };
}
