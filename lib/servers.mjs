// 레포에서 도는 개발 서버: 찾기 · 켜기 · 끄기 · 로그. AI 대화처럼 레포(프로젝트)에 딸린 것으로 본다.
//   떠 있는 서버: 포트를 열고 듣는 프로세스의 작업 폴더로 찾는다. 터미널에서 켰든 AI가 켰든 똑같이 나온다 (lsof가 있어야 한다)
//   포트를 열지 않는 프로그램(Discord 봇 등): 사용자가 [+]로 package.json의 스크립트를 골라 두면, 실행 중인 명령과 폴더로 찾는다
//   켤 수 있는 서버: package.json 같은 표시 파일로 켜는 명령을 짐작한다. 브라우저가 명령을 보내는 길은 없다 (찾은 것 중에서 고르기만 한다)
// lycao가 켠 서버는 lycao와 떨어져서 돈다 (lycao를 꺼도 계속 돈다). 출력은 <ROOT>/.servers/<key>.log
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, readdirSync, existsSync, statSync, realpathSync, mkdirSync, openSync, closeSync, readSync, fstatSync } from 'node:fs';
import { join, basename, dirname, relative } from 'node:path';
import { homedir } from 'node:os';
import { ROOT } from './room.mjs';
import { procTable } from './live.mjs';
import { agentOf } from './tmux.mjs';
import { roleOf, runsOnce } from './server-role.mjs';
import { groupRoots, projectFolders, tilde } from './folders.mjs';
import { tt } from './i18n.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };
const read = f => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const inside = (p, dir) => p === dir || p.startsWith(dir + '/');
const lsof = args => new Promise(r => execFile(process.env.DUGOUT_LSOF || (existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof'), args, { maxBuffer: 16 << 20, timeout: 10_000 }, (err, out) => r(out ?? ''))); // 일부 프로세스를 못 읽으면 코드 1로 끝나지만 나머지는 쓴다

// ---------- 레포 ----------
// 폴더 → { path: 원래 레포 폴더, worktree: 워크트리면 그 이름 }. 워크트리에서 도는 것도 원래 레포에 묶는다
export function repoOf(cwd) {
  const home = real(homedir()); if (!inside(cwd, home)) return null;
  for (let d = cwd; d !== '/' && d !== home; d = dirname(d)) {
    const g = join(d, '.git');
    if (!existsSync(g)) continue;
    if (statSync(g).isDirectory()) return { path: d, worktree: null };
    const m = read(g).match(/^gitdir:\s*(.+?)\/\.git\/worktrees\//m);
    return m ? { path: real(m[1]), worktree: basename(d), root: d } : { path: d, worktree: null };
  }
  // git이 아닌 폴더: 프로젝트를 모아 둔 폴더(~/20_Dev) 바로 아래 폴더
  for (const r of groupRoots().map(real)) if (cwd !== r && inside(cwd, r)) return { path: join(r, relative(r, cwd).split('/')[0]), worktree: null };
  return null;
}

// ---------- 떠 있는 서버 ----------
const secs = t => { const m = t.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/); return m ? (((+(m[1] ?? 0)) * 24 + +(m[2] ?? 0)) * 60 + +m[3]) * 60 + +m[4] : null; };
const chainOf = (pid, table) => { const v = [pid]; for (let p = table.get(pid)?.ppid; p > 1 && !v.includes(p); p = table.get(p)?.ppid) v.push(p); return v; };
const shellKind = args => { const [cmd, ...rest] = String(args ?? '').split(/\s+/); return !/(^|\/|^-)(sh|bash|zsh|fish|dash|ksh)$/.test(cmd) ? null : rest.some(a => /^-\w*c\w*$/.test(a)) ? 'runner' : 'interactive'; };
// 프로세스 → 떠 있은 초
const ages = pids => new Promise(r => pids.length ? execFile('ps', ['-o', 'pid=,etime=', '-p', pids.join(',')], (e, out) => r(new Map(String(out ?? '').split('\n').map(l => l.trim().split(/\s+/)).filter(x => x[1]).map(([p, t]) => [Number(p), secs(t)])))) : r(new Map()));
async function cwds(pids) {
  const out = new Map(); if (!pids.length) return out;
  let pid; for (const l of (await lsof(['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')])).split('\n')) { if (l[0] === 'p') pid = Number(l.slice(1)); else if (l[0] === 'n') out.set(pid, l.slice(1)); }
  return out;
}

// 서버를 켠 쪽의 흔적. 켠 프로그램이 꺼져도 서버에 남는다
//   환경 변수: Claude 세션 ID, Orca·tmux 칸. 필요한 값만 뽑고 나머지(토큰 등)는 버린다
//   출력이 파일로 가면 그 파일이 로그다 (devdock이 켠 것, AI가 백그라운드로 켠 것)
export const marks = pids => new Promise(r => execFile('ps', process.platform === 'darwin' ? ['-Eww', '-o', 'pid=,command=', '-p', pids.join(',')] : ['eww', '-o', 'pid=,command=', '-p', pids.join(',')], { maxBuffer: 64 << 20 }, (e, out) => {
  const get = (l, re) => [...l.matchAll(re)].at(-1)?.[1] ?? null;
  r(new Map(String(out ?? '').split('\n').filter(Boolean).map(l => [parseInt(l), { claude: get(l, / CLAUDE_CODE_SESSION_ID=([0-9a-f-]{36})(?= |$)/g), orca: get(l, / ORCA_PANE_KEY=([\w:-]+)(?= |$)/g), tmux: get(l, / TMUX_PANE=(%\d+)(?= |$)/g), term: / TERM_PROGRAM=/.test(l) }])));
}));
async function outputs(pids) {
  const out = new Map(); let pid, type;
  for (const l of (await lsof(['-a', '-d', '1', '-Fptn', '-p', pids.join(',')])).split('\n')) { if (l[0] === 'p') pid = Number(l.slice(1)); else if (l[0] === 't') type = l.slice(1); else if (l[0] === 'n' && type === 'REG') out.set(pid, l.slice(1)); }
  return out;
}
// 사용자가 추가한 스크립트 중 지금 도는 것 → Map(맨 위 pid → 스크립트). 패키지 매니저는 스크립트를 `sh -c <내용>`으로 띄운다
const runs = (args, c) => c.kind === 'sh'
  ? String(args ?? '').split(/\s+/).some(t => t === c.body || t === `./${c.body}` || t.endsWith(`/${c.body}`))
  : args.replace(/^\S*\//, '') === c.body || (shellKind(args) === 'runner' && args.endsWith(` -c ${c.body}`));
async function runningScripts(table) {
  const out = new Map(), want = Object.keys(loadAdded()).flatMap(added); if (!want.length) return out;
  const near = [...table].filter(([, v]) => want.some(c => runs(v.args, c))).map(([p]) => p), dirs = await cwds(near);
  for (const p of near) { const c = want.find(c => runs(table.get(p).args, c) && dirs.get(p) && real(dirs.get(p)) === c.dir); if (c) out.set(p, c); }
  for (const p of [...out.keys()]) if (chainOf(p, table).slice(1).some(x => out.get(x)?.key === out.get(p).key)) out.delete(p);
  return out;
}
let cache = null;
// → [{ pid, ports, cwd, repo, projectName, worktree, cmd, since, by }]
export async function runningServers({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < 3_000) return cache.list;
  const listen = new Map(); let pid;
  for (const l of (await lsof(['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1));
    else if (l[0] === 'n') { const port = Number(l.split(':').pop()); if (port) listen.set(pid, (listen.get(pid) ?? new Set()).add(port)); }
  }
  const table = await procTable(), picked = await runningScripts(table), list = [];
  const pids = [...new Set([...listen.keys(), ...picked.keys()])];
  if (pids.length) {
    const [dirs, etime, mark, files] = await Promise.all([cwds(pids), ages(pids), marks(pids), outputs(pids)]);
    const mine = await started(), withPorts = new Set([...listen.keys()].flatMap(p => chainOf(p, table)));
    for (const pid of pids) {
      if (!listen.has(pid) && withPorts.has(pid)) continue; // 아래 프로세스가 포트를 열었으면 그쪽 한 줄로 나온다
      const args = table.get(pid)?.args ?? '', cwd = dirs.get(pid);
      if (!cwd || agentOf(args)) continue; // AI CLI가 자기 일에 쓰려고 연 포트는 서버가 아니다
      const repo = repoOf(real(cwd)); if (!repo) continue;
      const chain = chainOf(pid, table), own = Object.keys(mine).find(k => chain.includes(mine[k].pid)) ?? null;
      const hit = picked.get(chain.find(p => picked.has(p))), key = own ?? hit?.key ?? null;
      const file = files.get(pid) ?? null, mk = own ? null : mark.get(pid);
      let by = own ? 'lycao' : /devdock\/logs\//.test(file ?? '') ? 'devdock' : mk?.claude ? 'claude' : null;
      for (const p of by ? [] : chain.slice(1)) {
        const a = table.get(p)?.args ?? '', ag = agentOf(a);
        if (ag || /\/\.claude\/shell-snapshots\//.test(a)) { by = ag ?? 'claude'; break; }
        if (shellKind(a) === 'interactive') { by = 'terminal'; break; }
      }
      if (!by && mk?.term) by = 'terminal';
      const t = etime.get(pid);
      list.push({ pid, ports: [...(listen.get(pid) ?? [])].sort((a, b) => a - b), cwd: real(cwd), repo: repo.path, projectName: basename(repo.path), worktree: repo.worktree, cmd: args, since: t == null ? null : Date.now() - t * 1000, by, key, script: hit?.script ?? null, about: roleOf(args, real(cwd)), file, mark: by === 'claude' ? mk : null, self: chainOf(process.pid, table).includes(pid) });
    }
  }
  cache = { at: Date.now(), list, ports: new Set([...listen.values()].flatMap(x => [...x])) };
  return list;
}

// ---------- 켤 수 있는 서버 ----------
const SKIP = new Set(['node_modules', 'venv', 'target', 'dist', 'build', '__pycache__', 'local', 'shared']);
const MARK = ['package.json', 'manage.py', 'pyproject.toml', 'requirements.txt', 'pom.xml', 'build.gradle', 'build.gradle.kts'];
function markers(dir, depth = 4, out = [], left = { n: 2000 }) {
  let es; try { es = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) if (e.isFile() && MARK.includes(e.name)) out.push(join(dir, e.name));
  if (depth) for (const e of es) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && left.n-- > 0) markers(join(dir, e.name), depth - 1, out, left);
  return out;
}
const upTo = (dir, top) => { const v = [dir]; while (v.at(-1) !== top && inside(dirname(v.at(-1)), top)) v.push(dirname(v.at(-1))); return v; };
function packageManager(pkg, dir, top) {
  const named = String(pkg.packageManager ?? '').match(/^(pnpm|yarn|bun|npm)/); if (named) return named[1];
  for (const d of upTo(dir, top)) for (const [f, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm']]) if (existsSync(join(d, f))) return pm;
  return 'npm';
}
// 다른 패키지의 서버를 켜 주기만 하는 스크립트 (pnpm -r dev, pnpm --filter web dev, turbo …)
const launches = body => !body.includes('&&') && (/^turbo\b/.test(body) || (/^(pnpm|npm|yarn|bun)\b/.test(body) && /(^|\s)(-r|--recursive|--parallel|--workspaces|--filter|-F|--workspace|-w)([\s=]|$)/.test(body)));
function pythonRun(dir, top) {
  for (const d of upTo(dir, top)) { if (existsSync(join(d, 'uv.lock'))) return 'uv run '; for (const v of ['.venv', 'venv']) if (existsSync(join(d, v, 'bin'))) return `${relative(dir, join(d, v)) || v}/bin/`; }
  return '';
}
const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
const pkgLabelOf = (pkg, script) => { const v = pkg?.lycao?.servers?.[script] ?? pkg?.duggle?.servers?.[script]; return typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : null; };
function detect(file, top) {
  const dir = dirname(file), text = read(file), name = basename(file), run = () => pythonRun(dir, top), py = () => run() ? `${run()}python` : 'python3';
  if (name === 'package.json') {
    let pkg; try { pkg = JSON.parse(text); } catch { return null; }
    const s = ['dev', 'start', 'serve'].find(k => typeof pkg.scripts?.[k] === 'string'); if (!s) return null;
    return { kind: launches(pkg.scripts[s]) ? 'launcher' : 'node', cmd: `${packageManager(pkg, dir, top)} run ${s}`, dir, script: s, body: pkg.scripts[s], scripts: pkg.scripts, pkgLabel: pkgLabelOf(pkg, s) };
  }
  if (name === 'manage.py') return { kind: 'Django', cmd: `${py()} manage.py runserver`, dir, port: 8000 };
  if (name === 'pyproject.toml' || name === 'requirements.txt') {
    if (existsSync(join(dir, 'manage.py'))) return null;
    const t = text.toLowerCase();
    if (t.includes('fastapi')) return { kind: 'FastAPI', cmd: `${run()}fastapi dev`, dir, port: 8000 };
    if (t.includes('flask')) return { kind: 'Flask', cmd: `${run()}flask run`, dir, port: 5000 };
    for (const lib of ['streamlit', 'gradio']) if (t.includes(lib)) {
      let f; try { f = readdirSync(dir).filter(n => n.endsWith('.py')).sort().find(n => new RegExp(`(import|from) ${lib}`).test(read(join(dir, n)))); } catch {}
      return f ? lib === 'streamlit' ? { kind: 'Streamlit', cmd: `${run()}streamlit run ${q(f)}`, dir, port: 8501 } : { kind: 'Gradio', cmd: `${py()} ${q(f)}`, dir } : null;
    }
    return null;
  }
  if (name === 'pom.xml') return text.includes('spring-boot') ? { kind: 'Spring Boot', cmd: `${existsSync(join(dir, 'mvnw')) ? './mvnw' : 'mvn'} spring-boot:run`, dir, port: 8080 } : null;
  return text.includes('org.springframework.boot') ? { kind: 'Spring Boot', cmd: `${existsSync(join(dir, 'gradlew')) ? './gradlew' : 'gradle'} bootRun`, dir, port: 8080 } : null;
}
const keyOf = (dir, kind) => createHash('sha1').update(`${dir}\n${kind}`).digest('hex').slice(0, 12);
// 레포의 package.json 전부 (다른 패키지를 켜는 명령을 따라갈 때)
const packages = top => { let v; return () => v ??= markers(top).filter(f => basename(f) === 'package.json').flatMap(f => { try { const p = JSON.parse(read(f)); return [{ dir: dirname(f), name: p.name, scripts: p.scripts ?? {}, pkg: p }]; } catch { return []; } }); };
// 이름이 흔한 뜻 그대로인 것. 명령만 봐서는 끝나는지 모를 때(node scripts/build.mjs) 쓴다
const ONCE_NAME = /^(build|lint|test|format|typecheck|type-check|check)(:|$)/;
// 레포의 package.json에 적힌 스크립트. build·lint처럼 돌리면 끝나는 것은 서버가 아니라서 뺀다
function scripts(top) {
  const all = packages(top);
  return all().flatMap(({ dir, pkg, scripts }) => {
    const pm = packageManager(pkg, dir, top);
    return Object.entries(scripts).filter(([script, body]) => typeof body === 'string' && !runsOnce(body, dir, scripts, all) && !(ONCE_NAME.test(script) && !roleOf(body, dir, scripts, all)))
      .map(([script, body]) => ({ kind: 'script', script, body: body.trim(), cmd: `${pm} run ${/^[\w:.-]+$/.test(script) ? script : q(script)}`, dir, key: keyOf(dir, `script:${script}`), name: dir === top ? script : basename(dir), scripts, pkgLabel: pkgLabelOf(pkg, script) }));
  });
}
// 레포의 실행 가능한 .sh 스크립트 (루트 및 2단계 하위 폴더, 빌드·테스트 같은 일회성 이름 제외)
const SH_ONCE = /^(build|lint|test|format|typecheck|type-check|check|clean|release|deploy|install|setup|init|ci)(?:[-_.]|$)/i;
function shellScripts(top) {
  const files = [];
  const walk = (dir, depth, left) => {
    let es; try { es = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (e.isFile() && e.name.endsWith('.sh') && !SH_ONCE.test(e.name.slice(0, -3))) files.push(join(dir, e.name));
      else if (depth && e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && left.n-- > 0) walk(join(dir, e.name), depth - 1, left);
    }
  };
  walk(top, 2, { n: 200 });
  return files.sort().map(f => {
    const rel = relative(top, f);
    return { kind: 'sh', script: rel, body: rel, cmd: `/bin/sh ${q(rel)}`, dir: top, key: keyOf(top, `sh:${rel}`), name: rel, scripts: {}, pkgLabel: null };
  });
}
// 무엇을 켜는 명령인가 (lib/server-role.mjs). package.json이 아닌 것은 파이썬·자바 서버 틀이라 백엔드이고, Streamlit·Gradio는 화면이다
const roleOfCand = (c, all) => c.kind === 'sh' ? null : c.body != null ? roleOf(c.body, c.dir, c.scripts, all) : { role: /^(Streamlit|Gradio)$/.test(c.kind) ? '화면' : '백엔드', tag: '', port: c.port ?? null, moves: true };
// 사용자가 [+]로 추가한 스크립트: { 레포 경로: [key] }. 명령이 아니라 key만 둔다. 무엇을 켤지는 늘 그 레포의 package.json이 정한다
// 자동으로 찾은 것 중 사용자가 뺀 것도 같은 모양으로 hidden.json에 둔다
const loadKeys = f => { try { const r = JSON.parse(readFileSync(join(DIR(), f), 'utf8')); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; } catch { return {}; } };
const loadAdded = () => loadKeys('added.json'), hiddenOf = top => loadKeys('hidden.json')[top] ?? [];
const namesOf = top => { const m = loadKeys('names.json')[top]; return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; };
function saveKeys(f, top, keys) {
  const all = loadKeys(f), file = join(DIR(), f); if (keys.length) all[top] = keys; else delete all[top];
  mkdirSync(DIR(), { recursive: true, mode: 0o700 }); writeFileSync(file + '.tmp', JSON.stringify(all)); renameSync(file + '.tmp', file);
  cache = repos = null;
}
export async function renameServer(name, key, label) {
  const repo = await repoByName(name);
  if (!repo || typeof key !== 'string' || !key) throw new Error(tt('err.srvRenameMissing'));
  const clean = String(label ?? '').trim().slice(0, 40);
  const all = loadKeys('names.json'), cur = { ...namesOf(repo) };
  if (clean) cur[key] = clean; else delete cur[key];
  if (Object.keys(cur).length) all[repo] = cur; else delete all[repo];
  const file = join(DIR(), 'names.json');
  mkdirSync(DIR(), { recursive: true, mode: 0o700 }); writeFileSync(file + '.tmp', JSON.stringify(all)); renameSync(file + '.tmp', file);
  cache = null;
  return { ok: true, label: clean || null };
}
const added = top => { const keys = loadAdded()[top]; return keys?.length ? [...scripts(top), ...shellScripts(top)].filter(c => keys.includes(c.key)) : []; };
// [+]에 보일 것: 뺀 것과, 아직 목록에 없는 스크립트(.sh 포함)
function pickable(repo) {
  const top = real(repo), all = startable(repo, { hidden: true }), off = hiddenOf(top), has = new Set(all.map(c => `${c.dir}\n${c.cmd}`));
  return [...all.filter(c => off.includes(c.key)), ...shellScripts(top).filter(c => !has.has(`${c.dir}\n${c.cmd}`)), ...scripts(repo).filter(c => !has.has(`${c.dir}\n${c.cmd}`))];
}
export async function scriptsOf(name) {
  const repo = await repoByName(name); if (!repo) return [];
  const all = packages(real(repo)), names = namesOf(repo);
  return pickable(repo).map(c => ({ key: c.key, script: c.script ?? c.kind, body: c.body ?? c.cmd, dir: relative(repo, c.dir), label: names[c.key] || c.pkgLabel || null, ...about(roleOfCand(c, all)) }));
}
export async function addServer(name, key) {
  const repo = await repoByName(name);
  if (!repo || !pickable(repo).some(c => c.key === key)) throw new Error(tt('err.srvScriptMissing'));
  const off = hiddenOf(repo);
  if (off.includes(key)) saveKeys('hidden.json', repo, off.filter(k => k !== key)); else saveKeys('added.json', repo, [...loadAdded()[repo] ?? [], key]);
  return { ok: true };
}
export async function removeServer(name, key) {
  const repo = await repoByName(name), c = repo && startable(repo).find(c => c.key === key);
  if (!c) throw new Error(tt('err.srvNotListed'));
  if ((await serversOf(name)).some(s => s.key === key && (s.on || s.starting))) throw new Error(tt('err.srvRunning'));
  if (c.kind === 'script' || c.kind === 'sh') saveKeys('added.json', repo, (loadAdded()[repo] ?? []).filter(k => k !== key)); else saveKeys('hidden.json', repo, [...hiddenOf(repo), key]);
  return { ok: true };
}
// hidden: 사용자가 뺀 것까지
export function startable(repo, { hidden = false } = {}) {
  const top = real(repo), off = hidden ? [] : hiddenOf(top), seen = new Set();
  const all = markers(top).map(f => detect(f, top)).filter(c => c && !seen.has(c.dir + c.kind) && seen.add(c.dir + c.kind));
  const own = all.filter(c => c.kind !== 'launcher');
  return [...(own.length ? own : all).map(c => ({ ...c, key: keyOf(c.dir, c.kind), name: c.dir === top ? '서버' : basename(c.dir) })).filter(c => !off.includes(c.key)), ...added(top)];
}
// 기본 포트가 차 있으면 다음 빈 포트로. vite·next는 스스로 옮기고, 그 밖의 Node 서버는 받는 방법을 알 수 없어 그대로 켠다
export function withPort(c, busy) {
  let port = c.port; if (!port || !busy.has(port)) return { cmd: c.cmd, env: {} };
  while (busy.has(port)) port++;
  return c.kind === 'Django' ? { cmd: `${c.cmd} ${port}`, env: {} } : c.kind === 'FastAPI' ? { cmd: `${c.cmd} --port ${port}`, env: {} } : c.kind === 'Streamlit' ? { cmd: `${c.cmd} --server.port ${port}`, env: {} }
    : { cmd: c.cmd, env: { [c.kind === 'Flask' ? 'FLASK_RUN_PORT' : 'SERVER_PORT']: String(port) } };
}

// ---------- 레포 하나의 서버 ----------
const DIR = () => join(ROOT, '.servers'), STATE = () => join(DIR(), 'started.json'), logFile = key => join(DIR(), `${key}.log`);
// lycao가 켠 것: { key: { pid, at } }
// 꺼진 것은 뺀다. 재부팅 뒤 같은 번호를 다른 프로세스가 받았을 수 있어서 뜬 시각도 맞춰 본다
async function started() {
  let m; try { m = JSON.parse(readFileSync(STATE(), 'utf8')); } catch { return {}; }
  const age = await ages(Object.values(m).map(v => v.pid));
  return Object.fromEntries(Object.entries(m).filter(([, v]) => age.has(v.pid) && Math.abs(Date.now() - age.get(v.pid) * 1000 - v.at) < 10_000));
}
function saveStarted(m) { mkdirSync(DIR(), { recursive: true, mode: 0o700 }); writeFileSync(STATE() + '.tmp', JSON.stringify(m)); renameSync(STATE() + '.tmp', STATE()); }
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// 이름 → 레포 폴더. 화면이 프로젝트를 이름으로 묶어서 이름으로 찾는다
export async function repoByName(name) {
  const run = (await runningServers()).find(s => s.projectName === name);
  return run?.repo ?? projectFolders().map(real).find(p => basename(p) === name && repoOf(p)?.path === p) ?? null;
}
const about = r => ({ role: r?.role ?? null, tag: r?.tag ?? '', port: r?.port ?? null });
// 떠 있는 서버와 켤 수 있는 서버를 짝짓는다. 같은 폴더에서 화면과 백엔드가 따로 돌 수 있어서, 무엇인지가 다르면 짝이 아니다
const isScreen = r => r && r.role === '화면';
const same = (s, c, r) => s.key ? s.key === c.key : c.kind !== 'script' && c.kind !== 'sh' && s.cwd === c.dir && !(s.about && r && isScreen(s.about) !== isScreen(r));
const view = (s, c, r, names = {}, extra = {}) => {
  const key = c?.key ?? s.key ?? null, custom = key ? names[key] || null : null;
  return { ...about(s.about ?? r), script: c?.script ?? s.script ?? null, id: `pid:${s.pid}`, key, project: s.projectName, name: c?.name ?? s.script ?? (s.worktree ? s.worktree : s.cwd === s.repo ? '서버' : basename(s.cwd)), label: custom || c?.pkgLabel || null, customLabel: custom, on: true, ports: s.ports, since: s.since, by: s.by, worktree: s.worktree, cmd: c?.cmd ?? s.cmd, dir: tilde(s.cwd), self: s.self, log: s.by === 'lycao' || !!s.file, mark: s.mark, ...extra };
};
// 하나의 명령(dev:all 등)이 여러 포트 프로세스를 띄웠으면 한 항목으로 묶는다
function mergeHit(hit, c, r, names) {
  if (hit.length === 1) return view(hit[0], c, r, names);
  const ports = [...new Set(hit.flatMap(s => s.ports))].sort((a, b) => a - b);
  const times = hit.map(s => s.since).filter(t => t != null);
  const roles = new Set(hit.map(s => s.about?.role).filter(Boolean));
  const mergedRole = roles.has('화면') && (roles.has('백엔드') || roles.has('백엔드 + 화면')) ? { ...about(r), role: '백엔드 + 화면' } : null;
  return view(hit[0], c, r, names, {
    ...(mergedRole ?? {}),
    ports,
    portRoles: Object.fromEntries(hit.flatMap(s => s.about?.role ? s.ports.map(p => [p, s.about.role]) : [])), // 포트마다 화면인지 백엔드인지
    pids: hit.map(s => s.pid),
    since: times.length ? Math.min(...times) : hit[0].since,
    self: hit.some(s => s.self),
    log: hit.some(s => s.by === 'lycao' || !!s.file),
  });
}
// 레포와 상관없이 지금 켜진 서버 전부. 오래 켜 둔 것부터 (켜 놓고 잊은 서버가 위로 온다)
export const allRunning = async () => {
  const allNames = loadKeys('names.json');
  return (await runningServers()).map(s => view(s, null, null, (s.repo && allNames[s.repo]) || {})).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
};
export async function serversOf(name) {
  const repo = await repoByName(name); if (!repo) return [];
  const run = (await runningServers()).filter(s => s.repo === repo), mine = await started(), used = new Set(), cands = startable(repo), all = packages(real(repo)), names = namesOf(repo);
  const roles = new Map(cands.map(c => [c, roleOfCand(c, all)])), matched = new Map();
  // 1) key가 정확히 일치하는 것(dev:all, .sh, lycao가 켠 서버)을 먼저 묶는다
  for (const c of cands) {
    const hit = run.filter(s => !used.has(s) && !s.worktree && s.key && s.key === c.key);
    if (hit.length) { hit.forEach(s => used.add(s)); matched.set(c, hit); }
  }
  // 2) 나머지(터미널 등 외부에서 켠 서버)는 폴더·역할로 짝짓는다
  for (const c of cands) {
    if (matched.has(c)) continue;
    const r = roles.get(c), hit = run.filter(s => !used.has(s) && !s.worktree && same(s, c, r));
    if (hit.length) { hit.forEach(s => used.add(s)); matched.set(c, hit); }
  }
  const out = [];
  for (const c of cands) {
    const r = roles.get(c), hit = matched.get(c);
    if (hit?.length) { out.push(mergeHit(hit, c, r, names)); continue; }
    // 다른 런처(dev:all 등)가 이 하위 폴더의 서버를 이미 띄웠으면 중복 꺼짐 줄을 만들지 않는다
    const covered = c.kind !== 'script' && c.kind !== 'sh' && [...used].some(u => !u.worktree && u.key && u.key !== c.key && u.cwd === c.dir && !(u.about && r && isScreen(u.about) !== isScreen(r)));
    if (covered) continue;
    const p = mine[c.key], starting = !!p, custom = names[c.key] || null;
    out.push({ ...about(r), script: c.script ?? null, busy: !starting && !!r && !r.moves && !!r.port && cache.ports.has(r.port), id: `key:${c.key}`, key: c.key, project: name, name: c.name, label: custom || c.pkgLabel || null, customLabel: custom, on: false, starting, pid: starting ? p.pid : null, cmd: c.cmd, dir: tilde(c.dir), log: existsSync(logFile(c.key)), since: starting ? p.at : null });
  }
  for (const s of run) if (!used.has(s)) out.push(view(s, null, null, names, { temp: true }));
  return out;
}
// 켤 수 있는 서버가 있는 레포 이름 전부 (대화도 떠 있는 서버도 없는 레포를 찾을 때)
// 레포가 많으면 오래 걸려서 1분 동안 기억하고, 훑는 사이에 다른 요청을 처리한다
let repos = null;
export function reposWithServers() {
  if (repos && (repos.busy || Date.now() - repos.at < 60_000)) return repos.names;
  const old = repos?.names; // 1분이 지나면 전에 찾은 것을 바로 주고 뒤에서 다시 훑는다
  const names = (async () => {
    const roots = new Set(groupRoots().map(real)), out = new Set(); let t = Date.now();
    for (const p of projectFolders().map(real)) {
      if (!roots.has(p) && existsSync(p) && repoOf(p)?.path === p && startable(p, { hidden: true }).length) out.add(basename(p));
      if (Date.now() - t > 20) { await new Promise(r => setImmediate(r)); t = Date.now(); }
    }
    return [...out].sort((a, b) => a.localeCompare(b));
  })();
  const mine = repos = { at: Date.now(), names: old ?? names, busy: true };
  names.then(() => Object.assign(mine, { at: Date.now(), names, busy: false }), () => { repos = null; });
  return old ?? names;
}

export async function startServer(name, key, { wait = 1500 } = {}) {
  const repo = await repoByName(name), c = repo && startable(repo).find(c => c.key === key);
  if (!c) throw new Error(tt('err.srvStartMissing'));
  const run = await runningServers({ fresh: true }), m = await started();
  if (run.some(s => !s.worktree && same(s, c, roleOfCand(c, packages(real(repo))))) || m[key]) throw new Error(tt('err.srvAlreadyOn'));
  const { cmd, env } = withPort(c, cache.ports);
  mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  const fd = openSync(logFile(key), 'w', 0o600);
  // node --watch로 도는 lycao의 환경이 넘어가면 켠 서버가 lycao에 붙으려 한다
  // lycao를 Claude나 Orca 안에서 켰을 때 그 흔적까지 넘어가면 켠 쪽을 잘못 알아본다
  const { WATCH_REPORT_DEPENDENCIES, NODE_CHANNEL_FD, NODE_OPTIONS, ...all } = process.env;
  const base = Object.fromEntries(Object.entries(all).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|ORCA_|TMUX)/.test(k)));
  const child = spawn('/bin/sh', ['-c', cmd], { cwd: c.dir, env: { ...base, ...env }, detached: true, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  const ended = new Promise(r => { child.once('error', e => r(e.message)); child.once('exit', code => r(tt('srv.exitCode', { code }))); });
  if (child.pid) saveStarted({ ...m, [key]: { pid: child.pid, at: Date.now() } });
  child.unref(); cache = null;
  const why = await Promise.race([ended, new Promise(r => setTimeout(r, wait, null))]);
  if (why) throw new Error(tt('err.srvDiedAtStart', { why, log: tail(logFile(key), 600) }).trim());
  return { ok: true };
}

// 끄기: 포트를 연 프로세스에서 위로 올라가 그 서버를 띄운 것(pnpm dev, sh -c)까지 함께 끈다.
// 대화형 셸, AI, 레포 밖의 프로세스, lycao 자신에서 멈춘다
export async function stopServer(name, id) {
  const s = (await serversOf(name)).find(x => x.id === id), pid = s && (s.on ? Number(s.id.slice(4)) : s.pid);
  if (!pid) throw new Error(tt('err.srvGone'));
  if (s.self) throw new Error(tt('err.srvSelf'));
  const table = await procTable(), own = new Set(chainOf(process.pid, table)), repo = await repoByName(name), startedMap = await started(), kept = new Set(Object.values(startedMap).map(v => v.pid));
  const minePids = new Set(s.pids ?? [pid]);
  if (s.key && startedMap[s.key]?.pid) minePids.add(startedMap[s.key].pid);
  const running = await runningServers();
  const me = running.find(x => x.pid === pid), others = running.filter(x => !minePids.has(x.pid) && x.cwd !== me?.cwd).map(x => chainOf(x.pid, table));
  const tops = new Set();
  for (const target of minePids) {
    const chain = chainOf(target, table), dirs = await cwds(chain);
    let top = target;
    for (const p of chain.slice(1)) {
      if (kept.has(top)) break; // lycao가 켠 것은 켠 프로세스까지만
      if (others.some(c => c.includes(p))) break; // pnpm -r처럼 다른 서버도 같이 띄운 것은 남긴다
      const a = table.get(p)?.args ?? '', d = dirs.get(p);
      if (own.has(p) || agentOf(a) || shellKind(a) === 'interactive' || !d || repoOf(real(d))?.path !== repo) break;
      if (/\/\.claude\/shell-snapshots\//.test(a)) { top = p; break; } // Claude가 명령 하나를 돌리려고 띄운 셸까지
      top = p;
    }
    tops.add(top);
  }
  const all = [...tops]; for (let i = 0; i < all.length; i++) for (const [p, v] of table) if (v.ppid === all[i] && !all.includes(p)) all.push(p);
  const kill = sig => { for (const p of all) try { process.kill(p, sig); } catch {} };
  kill('SIGTERM');
  for (let i = 0; i < 30 && all.some(alive); i++) await new Promise(r => setTimeout(r, 100));
  kill('SIGKILL'); cache = null;
  return { ok: true };
}

export async function restartServer(name, id) {
  const s = (await serversOf(name)).find(x => x.id === id);
  if (!s || !s.key) throw new Error(tt('err.srvStartMissing'));
  if (s.on || s.starting) await stopServer(name, s.id);
  return startServer(name, s.key);
}

function tail(file, bytes = 64 << 10) {
  let fd; try { fd = openSync(file, 'r'); } catch { return ''; }
  try { const n = fstatSync(fd).size, len = Math.min(n, bytes), b = Buffer.alloc(len); readSync(fd, b, 0, len, n - len); return b.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); } finally { closeSync(fd); }
}
// 파일 경로는 브라우저에서 받지 않는다. 그 레포의 서버 id로 여기서 찾는다
export async function serverLog(name, id) {
  const s = (await serversOf(name)).find(s => s.id === id && s.log); if (!s) return null;
  const run = s.on && (await runningServers()).find(x => `pid:${x.pid}` === id);
  return tail(run && run.by !== 'lycao' ? run.file : logFile(s.key));
}
