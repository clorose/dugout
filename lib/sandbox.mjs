// 격리: 참가자가 홈의 프로젝트 폴더와 개인 폴더를 못 읽게 가두고, 빈 폴더에서 실행한다.
// 격리된 참가자는 파일 없이 대화만 보고 말한다. 다른 참가자가 대화에 인용한 내용은 그대로 전달된다 (막는 건 직접 읽기다).
// 홈 전체를 막고 그 CLI가 실행에 쓰는 폴더(실행 파일, 로그인 정보, 세션 기록)만 다시 연다. 폴더 정리 방식과 상관없다
//   macOS: sandbox-exec 규칙
//   Linux·WSL: bubblewrap(bwrap). 홈을 빈 폴더로 덮고 열 폴더만 다시 보이게 한다. WSL의 윈도우 드라이브(/mnt)도 가린다
// 홈 밖에 있는 작업 폴더와 방 기록도 막는다
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { ROOT } from './room.mjs';
import { groupRoots, isDir } from './folders.mjs';

const hasBwrap = () => spawnSync('bwrap', ['--version'], { stdio: 'ignore' }).status === 0;
let ok;
export const canIsolate = () => ok ??= process.platform === 'darwin' ? existsSync('/usr/bin/sandbox-exec') : process.platform === 'linux' && hasBwrap();

// 읽기만 열 폴더 (나머지는 읽기·쓰기)
const READ_ONLY = new Set(['Library/Keychains']);
// 격리해도 다시 열 홈 안의 폴더. 없는 것은 건너뛴다. CLI가 업데이트되며 새 폴더를 쓰면 격리했을 때만 실패한다 → 여기 추가
const COMMON = ['.local/bin', '.local/share/mise', '.local/share/pnpm', '.nvm', '.volta', '.npm-global', '.bun'];
const OWN = {
  // Library/Keychains: 맥 Claude는 로그인 정보를 키체인에 둔다. 읽기만 연다 (파일은 암호화돼 있고, 꺼내는 건 macOS가 항목마다 허락한 앱에만 해 준다)
  claude: ['.claude', '.claude.json', '.local/share/claude', '.cache/claude', '.local/state/claude', 'Library/Keychains'],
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
const ancestors = p => { const out = []; for (let d = dirname(p); d !== dirname(d); d = dirname(d)) out.push(d); return out; };
const quote = p => `"${p.replace(/[\\"]/g, '\\$&')}"`;
const inside = (p, dir) => p === dir || p.startsWith(dir + '/');

// → { sandbox: [감싸는 명령과 인자], cwd: 실행할 폴더 }
// key = 방과 참가자 (세션이 폴더별로 저장되는 CLI가 있어서 같은 폴더를 계속 쓴다), cli = 그 참가자의 CLI 이름 (Linux에서 열어 줄 폴더)
// work = 작업 모드: 이 폴더에서 실행하고, work와 open의 폴더는 읽고 쓸 수 있게 연다 (워크트리와 저장소의 .git). 없으면 빈 폴더에서 실행하고 open만 연다
export function isolation(key, cwd, cli, { work = null, open: extra = [] } = {}) {
  const base = join(tmpdir(), 'dugout-isolated'), name = key.replace(/[^\p{L}\p{N}._-]+/gu, '-');
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  const H = homedir();
  const rel = [...COMMON, ...(OWN[cli] ?? [])];
  const open = rel.filter(p => !READ_ONLY.has(p)).map(p => join(H, p)), readOnly = rel.filter(p => READ_ONLY.has(p)).map(p => join(H, p));
  // 홈 밖에 있는 작업 폴더·방 기록 (홈 안은 홈을 통째로 막아서 이미 막힌다)
  const outside = blocked(cwd).filter(p => !inside(p, H));
  const allowed = [...(work ? [work] : []), ...extra].filter(p => existsSync(p)).map(p => realpathSync(p));
  if (process.platform === 'darwin') {
    // 홈 전체를 막고, 그 CLI가 쓰는 폴더만 다시 연다 (뒤에 오는 규칙이 앞 규칙을 이긴다)
    const realHome = realpathSync(H);
    const rule = p => /\.[\w-]+$/.test(p) && !isDir(p) ? `(literal ${quote(p)})` : `(subpath ${quote(p)})`;
    const profile = join(base, `${name}.sb`);
    writeFileSync(profile, [
      '(version 1)', '(allow default)',
      `(deny file-read* file-write* (subpath ${quote(realHome)}))`,
      `(allow file-read* file-write*\n${open.filter(p => existsSync(p)).map(p => `  ${rule(realpathSync(p))}`).join('\n')})`,
      ...readOnly.filter(p => existsSync(p)).map(p => `(allow file-read* ${rule(realpathSync(p))})`),
      // 파일을 원자적으로 바꾸는 CLI가 임시 파일을 홈 바로 아래에 만든다 (~/.claude.json.tmp.*)
      ...(OWN[cli] ?? []).filter(p => !p.includes('/') && /\.json$/.test(p)).map(p => `(allow file-read* file-write* (regex #"^${realHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/${p.replace(/\./g, '\\.')}"))`),
      `(allow file-read-metadata (literal ${quote(realHome)}) (literal ${quote(dirname(realHome))}))`,
      ...(outside.length ? [`(deny file-read* file-write*\n${outside.map(p => `  (subpath ${quote(p)})`).join('\n')})`] : []),
      // 작업 모드의 워크트리는 막힌 폴더 안에 있어서 맨 뒤에서 다시 연다. 그 위 폴더들은 속성만 보게 한다
      // (Claude는 파일을 고치기 전에 경로의 링크를 위로 따라가며 확인하고, 확인이 안 되면 고치지 않는다)
      ...(allowed.length ? [
        `(allow file-read* file-write*\n${allowed.map(p => `  (subpath ${quote(p)})`).join('\n')})`,
        `(allow file-read-metadata\n${[...new Set(allowed.flatMap(ancestors))].map(p => `  (literal ${quote(p)})`).join('\n')})`,
      ] : []),
    ].join('\n') + '\n');
    return { sandbox: ['/usr/bin/sandbox-exec', '-f', profile], cwd: work ?? dir };
  }
  const hide = [H, ...outside, ...(existsSync('/mnt/c') ? ['/mnt'] : [])];
  return {
    sandbox: ['bwrap', '--dev-bind', '/', '/', ...hide.flatMap(p => ['--tmpfs', p]), ...open.flatMap(p => ['--bind-try', p, p]), ...readOnly.flatMap(p => ['--ro-bind-try', p, p]),
      ...(inside(dir, H) ? ['--bind', dir, dir] : []), ...allowed.flatMap(p => ['--bind', p, p]), '--chdir', work ?? dir, '--die-with-parent', '--'],
    cwd: work ?? dir,
  };
}
