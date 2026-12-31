// E2E 공용 준비 코드: 임시 폴더만 쓰는 lycao 웹 서버를 빈 포트로 띄운다.
//
// 안전 장치 (실제 AI·실제 홈에 닿지 않게):
//   - PATH = <임시>/bin:/usr/bin:/bin 뿐이다. <임시>/bin에는 가짜 claude·codex·opencode·agy·osascript·tmux·lsof만 있고,
//     불릴 때마다 <임시>/log/<이름>.jsonl에 남긴다. node는 process.execPath 절대 경로로 띄운다.
//   - HOME = <임시>/home. 프로젝트 폴더, ~/.codex, 홈 훑기가 모두 임시 폴더 안에서 끝난다.
//   - 서버를 띄우기 전에 같은 환경에서 `command -v`로 다섯 이름이 모두 가짜로 풀리는지 확인하고, 아니면 띄우지 않는다.
//   - 끌 때는 우리가 띄운 pid(서버, 더미 프로세스, 방의 토론 프로세스)만 끈다.
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, appendFileSync, chmodSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FAKE_TOOLS = ['claude', 'codex', 'opencode', 'agy', 'osascript', 'tmux', 'lsof'];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}

// 가짜 실행 파일 하나가 이름(첫 인자)에 따라 흉내 낸다. CommonJS (임시 폴더에 package.json이 없다)
const FAKE_JS = String.raw`
const fs = require('fs'), path = require('path');
const [tool, ...args] = process.argv.slice(2);
const base = path.dirname(__dirname);
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(base, 'fake', f), 'utf8')); } catch { return d; } };
const logFile = path.join(base, 'log', tool + '.jsonl');
const count = () => { try { return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
const log = rec => fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), args, cwd: process.cwd(), ...rec }) + '\n');
const stdin = () => new Promise(r => { let b = ''; process.stdin.on('data', d => b += d); process.stdin.on('end', () => r(b)); process.stdin.on('error', () => r(b)); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arg = k => { const i = args.indexOf(k); return i < 0 ? null : args[i + 1]; };

(async () => {
  if (tool === 'osascript') { log({}); return; }
  if (tool === 'lsof') {
    const st = read('lsof.json', { listen: [] }); log({});
    if (args.includes('-iTCP')) for (const s of st.listen) console.log('p' + s.pid + '\nn*:' + s.port);
    else if (arg('-d') === 'cwd') { const want = (arg('-p') || '').split(','); for (const s of st.listen) if (want.includes(String(s.pid))) console.log('p' + s.pid + '\nn' + s.cwd); }
    return;
  }
  if (tool === 'tmux') {
    const file = path.join(base, 'fake', 'tmux.json'), st = read('tmux.json', { panes: [] }), cmd = args[0], t = arg('-t');
    if (cmd === '-V') { console.log('tmux 3.4'); return; }
    if (cmd === 'list-panes') { for (const p of st.panes) console.log([p.paneId, p.session, p.pid, p.cwd, p.title || ''].join('\t')); return; }
    if (cmd === 'capture-pane') { process.stdout.write((st.panes.find(p => p.paneId === t) || {}).screen || ''); return; }
    if (cmd === 'load-buffer') { const text = await stdin(); fs.writeFileSync(path.join(base, 'fake', 'buf-' + arg('-b')), text); return; }
    if (cmd === 'paste-buffer') { let text = ''; try { text = fs.readFileSync(path.join(base, 'fake', 'buf-' + arg('-b')), 'utf8'); } catch {} log({ op: 'paste', pane: t, text }); return; }
    if (cmd === 'send-keys') { log({ op: 'key', pane: t, key: args[args.length - 1] }); return; }
    if (cmd === 'kill-pane') { log({ op: 'kill', pane: t }); st.panes = st.panes.filter(p => p.paneId !== t); fs.writeFileSync(file, JSON.stringify(st)); return; }
    log({ op: 'refused' }); console.error('가짜 tmux: 지원하지 않는 명령 ' + cmd); process.exit(1);
  }
  // 버전과 업데이트 (lib/ai-update.mjs). 버전은 versions.json, 업데이트하면 latest.json의 것이 된다. updating이 있으면 지울 때까지 기다린다
  if (args[0] === '--version') { console.log(read('versions.json', {})[tool] || '1.0.0'); return; }
  if (args[0] === 'update' || args[0] === 'upgrade') { log({ op: 'update' }); while (fs.existsSync(path.join(base, 'fake', 'updating'))) await sleep(50); const v = read('latest.json', {})[tool]; if (!v || v === 'bad') { console.error('가짜 업데이트 실패'); process.exit(1); } fs.writeFileSync(path.join(base, 'fake', 'versions.json'), JSON.stringify({ ...read('versions.json', {}), [tool]: v })); return; }
  // AI CLI: 목록 명령은 빈 출력, 그 밖에는 프롬프트(stdin)를 읽고 규칙에 맞는 답을 낸다
  if (args[0] === 'models') { log({ op: 'models' }); for (const l of read('models.json', {})[tool] || []) console.log(l); return; }
  // 로그인 상태 확인 (lib/setup.mjs). fakeState('login.json', { codex: false })로 로그아웃한 것처럼 보이게 한다
  if (args[0] === 'auth' || args[0] === 'login') {
    const on = read('login.json', {})[tool] !== false; log({ op: 'login' });
    if (tool === 'claude') console.log(JSON.stringify({ loggedIn: on }));
    else if (tool === 'opencode') console.log(on ? 'Z.AI Coding Plan stored' : 'no credentials');
    else { console.log(on ? 'Logged in' : 'Not logged in'); process.exit(on ? 0 : 1); }
    return;
  }
  if (tool === 'agy' && arg('-p') === '/usage') { log({ op: 'usage' }); console.log('{}'); return; } // 구독 한도 (lib/usage.mjs). 빈 답 = 못 읽었다
  // 규칙에 맞는 답을 낸다. ask = { tool, input }이면 그 도구를 써도 되는지 묻고(켜 둔 AI만), 거절하면 reply 대신 denied로 답한다
  const turn = async ({ prompt, ask }) => {
    const n = count() + 1;
    const rule = read('rules.json', []).find(r => (r.tool || tool) === tool && (!r.match || prompt.includes(r.match)) && (!r.nth || r.nth === n)) || {};
    log({ op: 'turn', n, prompt, pid: process.pid });
    const no = rule.ask && ask && !(await ask(rule.ask.tool, rule.ask.input));
    if (rule.hold) for (let i = 0; i < 600 && fs.existsSync(path.join(base, 'fake', rule.hold)); i++) await sleep(50);
    if (rule.fail) throw rule.fail;
    if (rule.write) fs.writeFileSync(path.join(process.cwd(), rule.write.file), rule.write.text); // 작업 폴더의 파일을 고친 것처럼
    return no ? rule.denied || '거절됨' : rule.reply != null ? rule.reply : '가짜 ' + tool + '의 ' + n + '번째 답입니다.';
  };
  if (require('./_live-cli.cjs')(args, turn, request => log({ op: 'control', request, pid: process.pid }))) return;
  let reply; try { reply = await turn({ prompt: tool === 'agy' ? arg('-p') || '' : await stdin() }); } // agy는 프롬프트를 -p 인자로만 받는다
   catch (e) { console.error(String(e)); process.exit(1); }
  if (tool === 'claude') console.log(JSON.stringify({ result: reply, session_id: 'fake-claude-session', usage: { input_tokens: 1200, output_tokens: 80 } }));
  else if (tool === 'codex') {
    const out = arg('-o'); if (out) fs.writeFileSync(out, reply);
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'fake-codex-thread' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 900, output_tokens: 60 } }));
  } else if (tool === 'agy') console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: 'fake-agy-conversation', response: reply, usage: { input_tokens: 700, output_tokens: 40 } }));
  else console.log(reply);
})();
`;

async function waitForServer(url, proc, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode != null) throw new Error(`서버가 바로 끝났습니다 (exit ${proc.exitCode})`);
    try { if ((await fetch(`${url}/api/dashboard`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`서버가 ${timeoutMs}ms 안에 뜨지 않았습니다: ${url}`);
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// → app. projects = 서버를 띄우기 전에 만들어 둘 프로젝트 폴더 이름(서버가 프로젝트 폴더 목록을 1분 동안 기억한다),
//   gitProjects = 그중 git 저장소로 만들 것, sessions = 열린 세션 시험용(지어낸 Claude 기록 폴더 + 가짜 tmux),
//   register = false면 프로젝트 폴더를 등록하지 않은, 처음 쓰는 상태로 띄운다,
//   first = true면 모델을 등록하지 않은, lycao를 처음 켠 상태로 띄운다 (첫 실행 안내가 뜬다),
//   seed(app) = 서버를 띄우기 직전에 부른다 (방·휴지통·파일 심기)
export async function launch({ projects = [], gitProjects = [], sessions = false, seed = null, register = true, first = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-e2e-')));
  const dir = Object.fromEntries(['home', 'root', 'bin', 'log', 'fake', 'dummy', 'claude'].map(n => [n, join(base, n)]));
  for (const d of Object.values(dir)) mkdirSync(d, { recursive: true });
  const work = join(dir.home, 'work'); mkdirSync(work);
  writeFileSync(join(dir.bin, 'fake.js'), FAKE_JS);
  copyFileSync(new URL('../test/_live-cli.cjs', import.meta.url), join(dir.bin, '_live-cli.cjs'));
  for (const t of FAKE_TOOLS) { const f = join(dir.bin, t); writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${join(dir.bin, 'fake.js')}" ${t} "$@"\n`); chmodSync(f, 0o755); }

  const env = {
    PATH: `${dir.bin}:/usr/bin:/bin`, HOME: dir.home, TMPDIR: process.env.TMPDIR ?? '/tmp', LANG: 'ko_KR.UTF-8', USER: 'e2e', LOGNAME: 'e2e', SHELL: '/bin/sh',
    LYCAO_ROOT: dir.root, LYCAO_AI_LATEST: join(dir.fake, 'latest.json'), ...(register ? { DUGOUT_PROJECTS: work } : {}),
    DUGOUT_ORCA: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: join(dir.bin, 'lsof'),
    DUGOUT_TMUX: sessions ? join(dir.bin, 'tmux') : '/nonexistent', DUGOUT_CLAUDE_DIR: sessions ? dir.claude : '/nonexistent',
    GIT_AUTHOR_NAME: 'E2E Tester', GIT_AUTHOR_EMAIL: 'e2e@example.invalid', GIT_COMMITTER_NAME: 'E2E Tester', GIT_COMMITTER_EMAIL: 'e2e@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  // 띄우기 전에 확인: 서버가 이름으로 부를 실행 파일이 전부 가짜 폴더에서 풀린다
  const where = execFileSync('/bin/sh', ['-c', `for t in ${FAKE_TOOLS.join(' ')}; do command -v $t || echo "없음:$t"; done`], { env, encoding: 'utf8' }).trim().split('\n');
  const stray = where.filter(p => !p.startsWith(dir.bin + '/'));
  if (stray.length) { rmSync(base, { recursive: true, force: true }); throw new Error(`가짜가 아닌 실행 파일로 풀립니다: ${stray.join(', ')}`); }

  const pids = new Set();
  const git = (cwd, ...a) => execFileSync('/usr/bin/git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const app = {
    base, env, work, where, root: dir.root, home: dir.home, claudeDir: dir.claude, url: null, proc: null,
    proj: name => join(work, name),
    git,
    // 지어낸 데이터 심기
    seedRoom(id, { title, mode = 'solo', cwd, status = 'done', members = [{ id: 'claude', cli: 'claude', label: 'Claude', model: 'sonnet' }], history = [], seen = null, state = {} }) {
      const d = join(dir.root, id); mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'state.json'), JSON.stringify({ version: 2, mode, title, cwd: cwd ?? d, status, maxRounds: 6, first: members[0].id, members, createdAt: Date.now() - 3600_000, ...state }, null, 2));
      writeFileSync(join(d, 'history.jsonl'), history.map(h => JSON.stringify(h)).join('\n') + (history.length ? '\n' : ''));
      if (seen != null) { writeFileSync(join(d, 'seen'), String(seen)); utimesSync(join(d, 'seen'), seen / 1000, seen / 1000); } // 읽은 시각은 파일이 바뀐 때로 안다
      mkdirSync(join(dir.root, '.index'), { recursive: true }); writeFileSync(join(dir.root, '.index', id), '');
      return d;
    },
    // 이미 있는 방의 기록 끝에 덧붙인다 (새 답이 온 것처럼)
    appendHistory(id, entry) { appendFileSync(join(dir.root, id, 'history.jsonl'), JSON.stringify(entry) + '\n'); writeFileSync(join(dir.root, '.index', id), ''); },
    seedTrash(id, { title, mode = 'solo', cwd, deletedAgo = 3600_000 }) {
      const d = join(dir.root, '.trash', id); mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'state.json'), JSON.stringify({ version: 2, mode, title, cwd, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }] }));
      writeFileSync(join(d, 'history.jsonl'), '');
      writeFileSync(join(d, 'deleted-at'), String(Date.now() - deletedAgo));
    },
    roomDir: id => join(dir.root, id),
    state: id => JSON.parse(readFileSync(join(dir.root, id, 'state.json'), 'utf8')),
    history: id => readFileSync(join(dir.root, id, 'history.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)),
    rootJson(name, fallback = null) { try { return JSON.parse(readFileSync(join(dir.root, name), 'utf8')); } catch { return fallback; } },
    roomIds: () => readdirSync(dir.root).filter(n => !n.startsWith('.') && existsSync(join(dir.root, n, 'history.jsonl'))),
    // 가짜 실행 파일이 불린 기록. tool = claude | codex | opencode | agy | osascript | tmux | lsof
    calls(tool) { try { return readFileSync(join(dir.log, `${tool}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } },
    aiCalls() { return ['claude', 'codex', 'opencode', 'agy'].flatMap(t => app.calls(t).filter(c => c.op === 'turn').map(c => ({ tool: t, ...c }))).sort((a, b) => a.at - b.at); }, // 불린 순서대로
    // 가짜 AI의 답 규칙: [{ tool?, match?(프롬프트에 든 글), nth?, reply?, hold?(이 이름의 파일이 있는 동안 기다린다), fail?, write?({ file, text } 작업 폴더에 파일을 쓴다) }]
    rules(list) { writeFileSync(join(dir.fake, 'rules.json'), JSON.stringify(list)); },
    hold(name) { writeFileSync(join(dir.fake, name), '1'); },
    release(name) { rmSync(join(dir.fake, name), { force: true }); },
    fakeState(name, value) { writeFileSync(join(dir.fake, name), JSON.stringify(value)); },
    // 아무 일도 안 하는 더미 프로세스. 이름이 claude면 프로세스 표에서 Claude Code로 보인다. 터미널에 묶이지 않게 따로 띄운다
    dummy(name) {
      const f = join(dir.dummy, `${name}.js`); writeFileSync(f, 'setInterval(() => {}, 1 << 30);\n');
      const p = spawn(process.execPath, [f], { stdio: 'ignore', detached: true, env: { PATH: '/usr/bin:/bin', HOME: dir.home } }); p.unref(); pids.add(p.pid);
      return p.pid;
    },
    killDummy(pid) { try { process.kill(pid, 'SIGKILL'); } catch {} pids.delete(pid); },
    // 지어낸 Claude Code 세션 (sessions: true일 때). pid = 살아 있는 더미 프로세스
    claudeSession({ pid, id, cwd, name, status = 'idle', turns = [], at = Date.now() - 60_000 }) {
      mkdirSync(join(dir.claude, 'sessions'), { recursive: true });
      writeFileSync(join(dir.claude, 'sessions', `${pid}.json`), JSON.stringify({ pid, kind: 'interactive', cwd, sessionId: id, name, status, entrypoint: 'cli', statusUpdatedAt: at }));
      const folder = join(dir.claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(folder, { recursive: true });
      const file = join(folder, `${id}.jsonl`);
      if (!existsSync(file)) writeFileSync(file, '');
      for (const t of turns) app.claudeTurn({ id, cwd }, t);
      return file;
    },
    claudeStatus({ pid, id, cwd, name }, status) { app.claudeSession({ pid, id, cwd, name, status, at: Date.now() }); },
    // 기록 한 줄: { role: 'user' | 'ai' | 'think', text, ts, end: 차례의 마지막 답 } | { role: 'tool', name, input, ts }
    claudeTurn({ id, cwd }, { role, text, perm, end, name, input, ts = Date.now() }) {
      const file = join(dir.claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`), timestamp = new Date(ts).toISOString();
      const e = role === 'user' ? { type: 'user', message: { role: 'user', content: text }, ...(perm && { permissionMode: perm }), timestamp }
        : role === 'think' ? { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: text }] }, timestamp }
        : role === 'tool' ? { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${ts}`, name, input }] }, timestamp }
        : { type: 'assistant', message: { role: 'assistant', model: 'claude-sonnet-4-5', ...(end && { stop_reason: 'end_turn' }), content: [{ type: 'text', text }], usage: { input_tokens: 2100, output_tokens: 150 } }, timestamp };
      appendFileSync(file, JSON.stringify(e) + '\n');
    },
    async stop() {
      // 붙들어 둔 가짜 AI를 풀고, 방마다 도는 토론 프로세스(서버와 따로 뜬다)를 lock의 pid로 끈다
      try { for (const f of readdirSync(dir.fake)) if (f.startsWith('hold')) rmSync(join(dir.fake, f), { force: true }); } catch {}
      const runners = [];
      try { for (const id of readdirSync(dir.root)) { try { const pid = Number(readFileSync(join(dir.root, id, 'room.lock'), 'utf8').trim().split(/\s+/)[0]); if (pid > 1) runners.push(pid); } catch {} } } catch {}
      if (app.proc && app.proc.exitCode == null) { app.proc.kill('SIGTERM'); await new Promise(r => { app.proc.once('exit', r); setTimeout(r, 2000); }); if (app.proc.exitCode == null) app.proc.kill('SIGKILL'); }
      for (const pid of [...runners, ...pids]) { try { process.kill(pid, 'SIGKILL'); } catch {} }
      // 끈 프로세스가 거둬질 때까지 잠깐 기다린 뒤, 남은 것이 있으면 알려 준다
      const mine = [app.proc?.pid, ...runners, ...pids].filter(Boolean);
      for (let i = 0; i < 40 && mine.some(alive); i++) await new Promise(r => setTimeout(r, 50));
      const left = mine.filter(alive);
      rmSync(base, { recursive: true, force: true });
      return { left };
    },
  };

  for (const name of projects) mkdirSync(join(work, name), { recursive: true });
  for (const name of gitProjects) {
    const p = join(work, name); mkdirSync(p, { recursive: true });
    writeFileSync(join(p, 'README.md'), `# ${name}\n`);
    git(p, 'init', '-q', '-b', 'main'); git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', '처음 커밋');
  }
  if (!first) writeFileSync(join(dir.root, 'models.json'), JSON.stringify({ models: [{ id: 'claude:sonnet', name: '' }, { id: 'claude:haiku', name: '' }], base: 'claude:sonnet', fns: { briefing: 'claude:haiku', split: 'claude:haiku' } }));
  if (seed) await seed(app);

  const port = await getFreePort();
  app.url = `http://127.0.0.1:${port}`;
  app.proc = spawn(process.execPath, ['ui/server.mjs', '--port', String(port)], { cwd: REPO, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; app.proc.stderr.on('data', d => { err = (err + d).slice(-4000); });
  app.stderr = () => err;
  try { await waitForServer(app.url, app.proc); } catch (e) { await app.stop(); throw new Error(`${e.message}\n${err}`); }
  return app;
}

// ---------- 화면 쪽 도우미 ----------
// 5초 주기를 기다리지 않고 화면의 갱신 함수를 바로 부른다 (ui/index.html의 전역 refresh)
export const refreshNow = page => page.evaluate(() => refresh());
// 설정 창의 '일반' 칸에서 언어를 바꾸고 창을 닫는다
export async function pickLang(page, locale) {
  await page.evaluate(() => openSet('app')); // 폰에서는 설정 버튼이 메뉴 화면에만 있다
  await page.selectOption('#langSel', locale);
  await page.locator('#setClose').click();
}
export const overflowX = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// 첫 화면이 다 그려질 때까지 기다린다. 첫 갱신 뒤에 왼쪽 메뉴 개수(토론·지난 대화·휴지통)를 받아 목록을 한 번씩 더 그리므로,
//   그것까지 끝난 뒤에 시작한다 (그리는 도중의 요소를 잡으면 '붙어 있지 않은 요소' 오류가 난다)
export async function gotoApp(page, app, path = '') {
  const tail = ['/api/search', '/api/archive', '/api/trash'].map(u => page.waitForResponse(r => new URL(r.url()).pathname === u).then(r => r.finished()));
  await page.goto(app.url + path);
  await Promise.all(tail);
  await page.waitForFunction(() => /^v\d/.test(document.querySelector('#verBtn')?.textContent ?? '')); // 폰에서는 왼쪽 메뉴가 가려져 있어서 보이는지가 아니라 글자로 본다
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))));
}
// 프로젝트 줄의 앞쪽(첫 글자 칸)을 누른다. 이름이 짧고 배지가 없으면 줄 한가운데에 '새 채팅(+)' 버튼이 놓여서, 가운데를 누르면 새 채널 화면이 열린다
export async function openProject(page, name) {
  await page.locator(`#projects [data-p="${name}"]`).click({ position: { x: 22, y: 16 } });
  await page.locator('#listTitle').filter({ hasText: name }).waitFor();
}
export async function openRoomRow(page, title) { await page.locator('#dashList .dr', { hasText: title }).first().click(); await page.locator('#chat').waitFor(); }
// 콘솔·페이지 오류 모으기
export function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}
export const ago = ms => Date.now() - ms;
// 글 위를 실제 마우스로 끌어서 고른다 (선택 인용 버튼은 mouseup에서만 뜬다). → 고른 글
export async function dragSelect(page, locator, width = 140) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  const y = b.y + 10, x0 = b.x + 2, x1 = b.x + Math.min(width, b.width - 4);
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, y, { steps: 4 });
  await page.mouse.move(x1, y, { steps: 4 });
  await page.mouse.up();
  return page.evaluate(() => window.getSelection().toString().trim());
}
