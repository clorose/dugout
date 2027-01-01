// AI가 lycao의 머지·푸시를 두고 git으로 직접 하려는 것인가. 답 끝의 [[merge: …]]·[[push: …]]로 할 일이라 어떤 권한이든 묻지 않고 거절한다.
// 묻게 두면 rebase·merge·push를 할 때마다 승인 창이 뜨고, 승인하면 lycao가 모르는 사이에 기본 브랜치가 바뀐다.
//   Claude는 도구 직전의 훅에서, Codex는 명령 직전의 훅(lib/codex-hook.mjs)과 묻는 명령에서(lib/codex-live.mjs) 막는다. Antigravity는 도구 직전의 훅이 묻게 해서(lib/agy-hook.mjs) 막는다
//   막지 않는 것: 자기 워크트리 안의 커밋·머지·리베이스(충돌을 풀 때 쓴다), 태그와 다른 브랜치의 푸시(lycao가 대신 하지 못한다)
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { commands, unwrap, SHELLS } from './wide-search.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };
const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const VALUED = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']), PUSH_VALUED = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const name = ref => ref.replace(/^\+/, '').split(':').at(-1).replace(/^refs\/heads\//, '');

// 이 푸시가 기본 브랜치를 올리는가. 무엇을 올리는지 적지 않은 것은 올리는 것으로 본다
function pushes(args, into, now) {
  if (args.some(a => a === '-n' || a === '--dry-run')) return false;
  if (args.some(a => /^--(?:all|branches|mirror)$/.test(a))) return true;
  const refs = args.filter((a, i) => !a.startsWith('-') && !PUSH_VALUED.has(args[i - 1])).slice(1);
  if (!refs.length) return !args.includes('--tags');
  return refs.some((r, i) => r !== 'tag' && refs[i - 1] !== 'tag' && (name(r) === into || /^(?:HEAD|@)$/.test(name(r)) && now === into));
}

// guard = { repo: 머지할 폴더, tree: 이 채팅의 워크트리(없으면 null), into(): 머지할 브랜치 } → 'merge' | 'push' | null
export function ownGit(command, cwd, guard, home = homedir()) {
  if (!guard || !/\bgit\b/.test(String(command ?? ''))) return null;
  const to = (at, p) => resolve(at, p.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home));
  let at = cwd || home;
  for (const raw of commands(String(command))) {
    const w = unwrap(raw); if (!w.length) continue;
    const cmd = basename(w[0]), args = w.slice(1);
    if (cmd === 'cd' || cmd === 'pushd') { at = to(at, args.find(x => !x.startsWith('-')) ?? home); continue; }
    if (SHELLS.has(cmd)) { const i = args.findIndex(x => /^-\w*c$/.test(x)), hit = i >= 0 && args[i + 1] ? ownGit(args[i + 1], at, guard, home) : null; if (hit) return hit; continue; }
    if (cmd !== 'git') continue;
    let dir = at, i = 0;
    for (; args[i]?.startsWith('-'); i++) if (args[i] === '-C') dir = to(dir, args[++i] ?? '.'); else if (VALUED.has(args[i])) i++;
    const sub = args[i], rest = args.slice(i + 1), into = () => guard.into();
    if (sub === 'push') { const b = into(); if (pushes(rest, b, guard.tree ? null : b)) return 'push'; continue; }
    if (!guard.tree) continue; // 워크트리가 없는 채팅은 그 폴더에서 직접 머지한다
    const d = real(dir), base = inside(d, real(guard.repo)) && !inside(d, real(guard.tree));
    if (base && ['merge', 'rebase', 'cherry-pick', 'am'].includes(sub) && !rest.some(x => x === '--abort' || x === '--quit')) return 'merge';
    if (sub === 'branch' && rest.some(x => /^(?:-\w*[fM]|--force)$/.test(x)) && rest.includes(into()) || sub === 'update-ref' && rest.includes(`refs/heads/${into()}`)) return 'merge';
  }
  return null;
}

// 거절할 때마다 AI에게 lycao로 하라고 알린다. 그래도 한 차례에 세 번 하려 들면 AI를 꺼서 차례를 끝낸다. 되풀이할수록 토큰만 쓴다
//   check → null | { end: 이번에 끝낸다 }    denied(명령) = 다른 데서 이미 막은 것을 센다 (lib/codex-hook.mjs)    onDefied({ n, cmds }) = 끝낼 때 한 번    reset = 새 차례
export const STRIKES = 3;
export function gitGate(guard, onDefied) {
  let cmds = [];
  const denied = command => {
    cmds.push(String(command).slice(0, 500)); const end = cmds.length >= STRIKES;
    if (cmds.length === STRIKES) setImmediate(onDefied, { n: STRIKES, cmds }); // 거절하는 답을 먼저 보낸다
    return { end };
  };
  return {
    denied,
    reset() { cmds = []; },
    check(command, cwd) {
      return ownGit(command, cwd, guard) ? denied(command) : null;
    },
  };
}
