// 열린 세션을 모으고, 하나를 열고, 보내고, 끝내는 길 (lib/live.mjs의 collectSessions·sessionDetail·sendToSession·closeSession).   node --test
//   바깥 도구는 모두 가짜다: orca·tmux는 DUGOUT_ORCA·DUGOUT_TMUX로, 구현이 이름으로 부르는 ps·osascript(lib/live.mjs:29,132, lib/macterm.mjs:8,39)는
//   PATH에 가짜 실행 파일 폴더 하나만 두어 바꾼다. HOME도 임시 폴더라 진짜 ~/.claude·~/.codex·~/.lycao는 읽지 않는다.
//   tty는 지어낸 값(/dev/ttys99x)만 쓴다. lycao 터미널(pty:)의 유효한 id, 붙은 기기(p:), SSH(r:) 세션을 여는 길은 여기서 다루지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-route-')));
const BIN = join(tmp, 'bin'), HOME = join(tmp, 'home'), ROOT = join(tmp, 'root'), CLAUDE = join(tmp, 'claude'), CODEX = join(tmp, 'codex');
for (const d of [BIN, HOME, ROOT, join(CLAUDE, 'sessions'), join(CODEX, 'sessions', '2026', '12', '20')]) mkdirSync(d, { recursive: true });
const OLD = { PATH: process.env.PATH, HOME: process.env.HOME };
process.env.PATH = BIN; process.env.HOME = HOME;
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_CLAUDE_DIR = CLAUDE; process.env.DUGOUT_CODEX_DIR = CODEX;
delete process.env.DUGOUT_PROJECTS; delete process.env.AI_DEBATE_PROJECTS;
const LOG = join(tmp, 'calls.jsonl'), SCENARIO = join(tmp, 'scenario.json');
// 가짜 하나를 네 이름으로 둔다. 받은 인자를 기록하고 시나리오 파일대로 답한다
const FAKE = `#!${process.execPath}
const fs = require('fs'), bin = require('path').basename(process.argv[1]), a = process.argv.slice(2);
let sc = {}; try { sc = JSON.parse(fs.readFileSync(${JSON.stringify(SCENARIO)}, 'utf8')); } catch {}
let input = ''; if (bin === 'osascript' || (bin === 'tmux' && a[0] === 'load-buffer')) input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ bin, args: a, ...(bin === 'tmux' && input && { input }) }) + '\\n');
const ok = result => console.log(JSON.stringify({ ok: true, result }));
if (bin === 'ps') {
  if (a[0] === '-A') process.stdout.write((sc.table || []).join('\\n') + '\\n');
  else if (a[0] === 'eww') process.stdout.write((sc.env || {})[a[a.length - 1]] || '');
  else process.stdout.write((sc.ttys || []).join('\\n') + '\\n');
} else if (bin === 'osascript') {
  if (a.length === 1) process.stdout.write(sc.apps || ''); else console.log(sc.write || 'ok');
} else if (bin === 'tmux') {
  if ((sc.tmuxFail || []).includes(a[0])) { process.stderr.write('no server running'); process.exit(1); }
  if (a[0] === '-V') console.log('tmux 3.8');
  else if (a[0] === 'list-panes') console.log((sc.panes || []).join('\\n'));
  else if (a[0] === 'capture-pane') process.stdout.write(sc.screen || '');
} else if (bin === 'orca') {
  const key = a[0] + ' ' + a[1];
  if (key === 'agent list') ok({ agents: sc.agents || [] });
  else if (key === 'terminal list') ok({ terminals: sc.terminals || [] });
  else if (key === 'agent read') ok({ entries: sc.entries || [], ...(sc.limited && { limited: true }) });
  else ok({});
}
`;
const ORCA = join(tmp, 'orca'), TMUX = join(tmp, 'tmux');
for (const f of [join(BIN, 'ps'), join(BIN, 'osascript'), ORCA, TMUX]) { writeFileSync(f, FAKE); chmodSync(f, 0o755); }
process.env.DUGOUT_ORCA = ORCA; process.env.DUGOUT_TMUX = TMUX;
const { collectSessions, liveSessions, sessionDetail, sessionHistory, stepOf, sendToSession, keyToSession, closeSession, stopSession, stopSessionTask, hideSession } = await import('../lib/live.mjs');
const { busyOf } = await import('../lib/watch.mjs');
test.after(() => { process.env.PATH = OLD.PATH; process.env.HOME = OLD.HOME; rmSync(tmp, { recursive: true, force: true }); });

const darwin = process.platform === 'darwin', ESC = '\x1b', ME = process.pid; // 살아 있는 pid가 필요한 Claude 세션은 이 테스트 프로세스의 pid를 쓴다
const calls = bin => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(c => (!bin || c.bin === bin) && c.args[0] !== '-V') : [];
// 테스트마다 기록·시나리오·Claude 세션 파일을 새로 깐다
const reset = (scenario = {}) => {
  rmSync(LOG, { force: true }); writeFileSync(SCENARIO, JSON.stringify(scenario));
  rmSync(join(CLAUDE, 'sessions'), { recursive: true, force: true }); mkdirSync(join(CLAUDE, 'sessions'), { recursive: true });
  for (const f of ['hidden-sessions.json', 'sessions-seen.json']) rmSync(join(ROOT, f), { force: true });
};
const dir = (...p) => { const d = join(HOME, 'code', ...p); mkdirSync(d, { recursive: true }); return d; };
const ccSession = (id, cwd, o = {}) => writeFileSync(join(CLAUDE, 'sessions', `${id}.json`), JSON.stringify({ pid: ME, kind: 'interactive', entrypoint: 'cli', status: 'idle', statusUpdatedAt: 1000, sessionId: id, cwd, name: id, ...o }));
const TS = s => `2026-12-20T03:00:${String(s).padStart(2, '0')}Z`;
const cl = (type, content, s = 0, more = {}) => ({ type, timestamp: TS(s), message: { role: type, content }, ...more });
const claudeFile = (cwd, id, list) => { const d = join(CLAUDE, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(d, { recursive: true }); const f = join(d, `${id}.jsonl`); writeFileSync(f, list.map(x => JSON.stringify(x)).join('\n') + '\n'); return f; };
const rollout = (name, cwd, list) => { const f = join(CODEX, 'sessions', '2026', '12', '20', `rollout-${name}.jsonl`); writeFileSync(f, [{ type: 'session_meta', timestamp: TS(0), payload: { id: name, cwd } }, ...list].map(x => JSON.stringify(x)).join('\n') + '\n'); return f; };
const cxUser = (text, s) => ({ type: 'response_item', timestamp: TS(s), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
const cxAnswer = (text, s, phase = 'final_answer') => ({ type: 'response_item', timestamp: TS(s), payload: { type: 'message', role: 'assistant', phase, content: [{ type: 'output_text', text }] } });
const cxEvent = (type, s, more = {}) => ({ type: 'event_msg', timestamp: TS(s), payload: { type, ...more } });
const chat = (id, cwd, o = {}) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', worktreeId: `r::${cwd}`, repo: 'wizord', workspace: 'main', hostId: 'local', paneKey: `structured-${id}:x`, title: '정리', lastAssistantMessage: '끝났어', updatedAt: 100, ...o });
const said = list => list.map(([role, text]) => ({ kind: 'message', role, text }));
// tmux 칸 %2: 셸 200 → node 201 → codex.  칸 %3: 셸 300만 있음
const codexPane = cwd => ({ panes: [`%2\tbackend\t200\t${cwd}\tt`, `%3\tshell\t300\t${cwd}\tt`], table: ['  200     1 -zsh', '  201   200 node /opt/homebrew/bin/codex', '  300     1 -zsh'] });
const inITerm = { ttys: [`${ME} ttys999`], apps: 'iterm:/dev/ttys999\n' };

let fakeOk = false;
test('가짜 실행 파일 확인: PATH에는 가짜 폴더뿐이고 ps·osascript를 이름으로 부르면 가짜가 받는다', async () => {
  assert.equal(process.env.PATH, BIN);
  reset({ table: ['  7  1 lycao-fake-ps'], write: 'lycao-fake-osascript' });
  const run = (cmd, args) => new Promise((resolve, reject) => { const p = execFile(cmd, args, (err, out) => err ? reject(err) : resolve(String(out).trim())); p.stdin.end(''); });
  assert.equal(await run('ps', ['-A', '-o', 'pid=,ppid=,args=']), '7  1 lycao-fake-ps');
  assert.equal(await run('osascript', ['-', '확인']), 'lycao-fake-osascript');
  assert.deepEqual(calls().map(c => c.bin), ['ps', 'osascript']);
  fakeOk = true;
});
// 위 확인이 실패하면 나머지는 돌리지 않는다 (진짜 ps·osascript에 닿을 수 있다)
const T = (name, opts, fn) => { if (!fn) { fn = opts; opts = {}; } return test(name, opts, t => fakeOk ? fn(t) : t.skip('가짜 실행 파일 확인이 실패했다')); };
const macOnly = { skip: !darwin && 'iTerm2·Terminal.app 답장은 macOS에서만 된다' };

// ---------- collectSessions · liveSessions ----------
// [L1·EP] README: 열린 세션은 여러 곳(Orca, tmux, 그냥 터미널의 Claude)에서 모은다
T('Orca 채팅, tmux 칸, 그냥 터미널의 Claude를 한 목록으로 모은다', async () => {
  const api = dir('api'), blog = dir('blog');
  reset({ agents: [chat('o-chat', dir('wizord'))], ...codexPane(api), screen: '• 마이그레이션을 끝냈습니다\n› ' });
  ccSession('s-term', blog);
  const by = Object.fromEntries((await collectSessions()).map(x => [x.id, x]));
  assert.deepEqual(Object.keys(by).sort(), ['cc:s-term', 'o-chat', 'tmux:%2']);
  assert.deepEqual([by['o-chat'].source, by['o-chat'].canReply, by['o-chat'].projectName], ['orca', true, 'wizord']);
  assert.deepEqual([by['tmux:%2'].source, by['tmux:%2'].agent, by['tmux:%2'].title, by['tmux:%2'].project, by['tmux:%2'].canReply], ['tmux', 'codex', 'backend', '~/code/api', true]);
  assert.deepEqual(by['tmux:%2'].reply, { label: 'Codex', text: '마이그레이션을 끝냈습니다' }, '기록이 없는 Codex 칸은 화면에서 읽는다');
  assert.deepEqual([by['cc:s-term'].source, by['cc:s-term'].project, by['cc:s-term'].canReply], ['claude', '~/code/blog', false], '터미널 앱 밖의 Claude는 보기만');
});

// [L1·EP] README 표: 맥 iTerm2에서 켠 Claude Code는 답장도 된다
T('iTerm2 탭 안에서 켠 Claude는 답장할 수 있는 세션으로 모인다', macOnly, async () => {
  reset({ ...inITerm });
  ccSession('s-iterm', dir('blog'));
  const [x] = await collectSessions();
  assert.deepEqual([x.id, x.canReply, x.where, x.term], ['cc:s-iterm', true, 'iTerm2', 'iterm']);
});

// [L1·EP] README: Codex는 대화 기록으로 마지막 답과 상태(일하는 중·끝남)를 읽는다
T('tmux의 Codex는 화면이 아니라 대화 기록으로 상태와 마지막 말을 읽는다', async () => {
  const api = dir('codex-status');
  reset({ ...codexPane(api), screen: '화면에는 다른 글' });
  const f = rollout('status', api, [cxEvent('task_started', 2), cxUser('전체 테스트 돌려줘', 2)]);
  let x = (await collectSessions()).find(s => s.id === 'tmux:%2');
  assert.deepEqual([x.status, x.since, x.reply], ['working', Date.parse(TS(2)), { label: null, text: '전체 테스트 돌려줘', ts: Date.parse(TS(2)) }]);
  writeFileSync(f, [cxAnswer('모두 통과했습니다', 8), cxEvent('task_complete', 9)].map(l => JSON.stringify(l)).join('\n') + '\n', { flag: 'a' });
  x = (await collectSessions()).find(s => s.id === 'tmux:%2');
  assert.deepEqual([x.status, x.since, x.reply], ['idle', Date.parse(TS(9)), { label: 'Codex', text: '모두 통과했습니다', ts: Date.parse(TS(8)) }]);
});

// [L1·EP] README "묶는 방법": 하위 폴더에서 켠 세션도 원래 레포 이름으로 묶는다
T('레포의 하위 폴더에서 켠 세션은 레포 이름으로 묶인다', async () => {
  const web = dir('shop', 'packages', 'web'); mkdirSync(join(HOME, 'code', 'shop', '.git'), { recursive: true });
  reset();
  ccSession('s-web', web);
  const [x] = await collectSessions();
  assert.deepEqual([x.id, x.project, x.projectName], ['cc:s-web', '~/code/shop/packages/web', 'shop']);
});

// [L3·Neg] ARCHITECTURE: 숨긴 외부 세션은 목록에서 뺀다
T('숨긴 세션은 모은 목록에 나오지 않고, 풀면 다시 나온다', async () => {
  reset({ agents: [chat('o-keep', dir('wizord'), { updatedAt: 2 }), chat('o-hide', dir('wizord'), { updatedAt: 1 })] });
  hideSession('o-hide');
  const away = [];
  assert.deepEqual((await collectSessions({ away })).map(x => x.id), ['o-keep']);
  assert.deepEqual(away.map(x => x.id), ['o-hide']);
  hideSession('o-hide', false);
  assert.deepEqual((await collectSessions()).map(x => x.id), ['o-keep', 'o-hide']);
});

// [L2·EP·invalid] README: Orca와 tmux는 없어도 된다
T('Orca가 없고 tmux 서버가 안 떠 있어도 Claude 세션은 모인다', async () => {
  reset({ tmuxFail: ['list-panes'], table: ['  400     1 /Applications/Orca.app/Contents/MacOS/Orca', `  ${ME}   400 claude`] });
  ccSession('s-alone', dir('blog'));
  process.env.DUGOUT_ORCA = join(tmp, '없는-orca');
  try { assert.deepEqual((await collectSessions()).map(x => x.id), ['cc:s-alone'], 'Orca가 꺼져 있으면 Orca 안에서 켠 Claude도 보기만으로 남긴다'); }
  finally { process.env.DUGOUT_ORCA = ORCA; }
});

// [L1·EP] ARCHITECTURE: Orca는 백그라운드 셸만 돌아도 working이라 한다 → 그 칸(ORCA_AGENT_PANE)의 Claude가 shell이면 쉬는 것으로 본다
T('Orca가 일하는 중이라 한 터미널도 그 칸의 Claude가 백그라운드 셸만 돌리면 쉬는 세션으로 모인다', macOnly, async () => {
  const term = chat('o-term', dir('wizord'), { kind: 'terminal', state: 'working', paneKey: 'tabS:leafS', lastAssistantMessage: '**서버를 켰습니다**\n로그는 아래' });
  reset({ agents: [term], env: { [ME]: `claude ORCA_AGENT_PANE=tabS:leafS TERM=xterm-256color` } });
  ccSession('s-in-orca', dir('wizord'), { entrypoint: 'orca', status: 'shell', statusUpdatedAt: 5000 });
  const list = await collectSessions();
  assert.deepEqual(list.map(x => x.id), ['o-term'], 'Orca 안의 Claude는 Orca 쪽 하나만 보인다');
  assert.deepEqual([list[0].status, list[0].state, list[0].shell, list[0].since, list[0].reply], ['idle', 'done', true, 5000, { label: 'Claude', text: '서버를 켰습니다' }]);
});

// [ST] README: lycao가 처음 본 세션은 본 것으로 치고, 그 뒤에 끝난 답만 안 본 답이다. 본 시각은 sessions-seen.json. 닫힌 세션도 남긴다 (Orca를 껐다 켜면 안 읽은 답이 읽은 것이 된다)
T('열린 세션에 안 본 답을 표시하고, 닫힌 세션의 본 시각도 남긴다', async () => {
  const blog = dir('blog'), seenFile = join(ROOT, 'sessions-seen.json');
  reset({ agents: [chat('o-seen', dir('wizord'))] });
  ccSession('s-seen', blog, { statusUpdatedAt: 5000 });
  assert.deepEqual((await liveSessions()).map(x => [x.id, x.unseen]).sort(), [['cc:s-seen', false], ['o-seen', false]]);
  const seen = JSON.parse(readFileSync(seenFile, 'utf8'));
  assert.deepEqual(Object.keys(seen).sort(), ['cc:s-seen', 'o-seen']);
  assert.equal(seen['cc:s-seen'], 5000, '처음 본 세션의 지난 답은 그 답이 온 때 읽은 것으로 친다');
  // Orca 채팅은 닫히고, Claude는 그 뒤에 일을 마쳤다
  writeFileSync(SCENARIO, JSON.stringify({}));
  ccSession('s-seen', blog, { statusUpdatedAt: Date.now() + 60_000 });
  assert.deepEqual((await liveSessions()).map(x => [x.id, x.unseen]), [['cc:s-seen', true]]);
  assert.deepEqual(JSON.parse(readFileSync(seenFile, 'utf8')), seen, '닫힌 세션의 것도 본 시각을 그대로 둔다');
});

// ---------- sessionDetail · sessionHistory · stepOf ----------
// [L1·EP][Seq] README: 열린 세션이면 시킨 말과 답 전체(위로 올리면 처음까지 이어 읽는다). Orca는 기록 파일을 안 알려 줘서 최근 대화로 찾는다
T('Orca 세션을 열면 맥에 남은 기록에서 대화를 읽고, 위쪽은 겹치지 않게 이어 읽는다', async () => {
  const wiz = dir('wizord-detail'), list = [];
  for (let i = 0; i < 50; i++) { list.push(cl('user', `${i}번째 지시입니다`, i)); list.push(cl('assistant', `${i}번째 답입니다`, i)); }
  list.push({ type: 'assistant', timestamp: TS(59), message: { id: 'm-last', role: 'assistant', model: 'claude-opus', content: '마지막 답입니다.\n\n자세한 내용은 여기까지', usage: { input_tokens: 120, output_tokens: 30 } } });
  claudeFile(wiz, 'sess-orca-1', list);
  reset({ agents: [chat('o-detail', wiz, { lastAssistantMessage: '마지막 답입니다. 자세한 내용은 여기까지' })], entries: said([['user', '48번째 지시입니다'], ['assistant', '48번째 답입니다'], ['user', '49번째 지시입니다'], ['assistant', '49번째 답입니다'], ['assistant', '마지막 답입니다.\n\n자세한 내용은 여기까지']]) });
  const d = await sessionDetail('o-detail');
  assert.deepEqual([d.id, d.source, d.canReply, d.working, d.waiting, d.title], ['o-detail', 'orca', true, false, [], '정리']);
  assert.equal(d.text, '마지막 답입니다.\n\n자세한 내용은 여기까지', 'AGENTS: 답장하는 곳에는 마지막 답 전문');
  assert.deepEqual([d.turns.key, d.turns.items.length, d.turns.items[0].text, d.turns.items.at(-1).text], ['sess-orca-1', 80, '10번째 답입니다', '마지막 답입니다.\n\n자세한 내용은 여기까지']);
  assert.ok(d.turns.start > 0);
  assert.deepEqual(d.usage, { input: 120, cached: 0, output: 30, context: 120, model: 'claude-opus' });
  const older = await sessionHistory('o-detail', 'sess-orca-1', d.turns.start);
  assert.deepEqual([older.items.length, older.items[0].text, older.items.at(-1).text, older.start], [21, '0번째 지시입니다', '10번째 지시입니다', 0]);
  // [L3·Neg] /clear로 새 대화가 되어 key가 달라졌으면 옛 대화를 이어 붙이지 않는다
  assert.equal(await sessionHistory('o-detail', '다른-대화-key', d.turns.start), null);
});

// [L1·EP] Orca는 답이 끝나도 백그라운드 명령이 돌면 working이라 한다 → 연 화면도 목록처럼 쉬는 중이고, 무엇이 도는지 보인다
T('답이 끝나고 백그라운드 명령만 도는 Orca 채팅을 열면 답하는 중이 아니고 도는 명령이 나온다', async () => {
  const wiz = dir('wizord-bg'), run = [cl('user', '빌드 돌려줘', 1), cl('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'make', description: '빌드 기다리기' } }], 2, { message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'make', description: '빌드 기다리기' } }], usage: { input_tokens: 1, output_tokens: 1 } } }), cl('user', [{ type: 'tool_result', tool_use_id: 't1', content: '' }], 3, { toolUseResult: { backgroundTaskId: 'b1' } }), cl('assistant', '돌려 뒀습니다', 4)];
  claudeFile(wiz, 'sess-bg', run);
  const entries = said([['user', '빌드 돌려줘'], ['assistant', '돌려 뒀습니다']]), open = async (status, startedAt = 0) => { reset({ agents: [chat('o-bg', wiz, { state: 'working', lastAssistantMessage: '돌려 뒀습니다' })], entries, env: { [ME]: 'claude ORCA_AGENT_SESSION_ID=o-bg' } }); ccSession('sess-bg', wiz, { entrypoint: 'orca', status, startedAt }); return sessionDetail('o-bg'); }, row = async () => (await collectSessions({ peers: false })).find(x => x.id === 'o-bg');
  let d = await open('idle'); assert.deepEqual([d.working, d.status, d.state, d.tasks], [false, 'idle', 'done', [{ what: '빌드 기다리기', at: Date.parse(TS(3)) }]], 'Orca에 닿지 않아 끌 수 없으면 ID가 없다'); { const r = await row(); assert.deepEqual([r.status, r.shell, busyOf(r)], ['idle', true, true], '목록에도 도는 것이 보이고, 이 대화가 끝나기를 기다리는 쪽은 더 기다린다'); }
  await assert.rejects(stopSessionTask('o-bg', 'b1')); await assert.rejects(stopSessionTask('o-bg', undefined));
  d = await open('busy'); assert.deepEqual([d.working, d.status, d.tasks.length], [true, 'working', 1]);
  d = await open('idle', Date.parse(TS(30))); assert.deepEqual([d.working, d.tasks], [false, undefined], '다시 켠 Claude에는 앞서 돌던 것이 없다'); { const r = await row(); assert.deepEqual([r.shell, busyOf(r)], [false, false]); }
});

// [L2·EP] README: 기록을 찾지 못한 Orca 세션은 Orca가 주는 최근 대화만 보인다
T('기록을 찾지 못한 Orca 세션은 Orca가 준 최근 대화만 보이고 틈도 알 수 없다', async () => {
  reset({ agents: [chat('o-lost', dir('no-transcript'), { lastAssistantMessage: '고쳤습니다' })], limited: true, entries: said([['user', '로그인 고쳐줘'], ['assistant', '고쳤습니다']]) });
  const d = await sessionDetail('o-lost');
  assert.deepEqual(d.turns, { key: null, items: [{ at: 0, role: 'user', text: '로그인 고쳐줘', ts: null }, { at: 1, role: 'ai', text: '고쳤습니다', ts: null }], start: 0, limited: true });
  assert.deepEqual([d.text, d.canReply, 'usage' in d], ['고쳤습니다', true, false]);
  assert.equal(await stepOf('o-lost'), null);
  assert.equal(await sessionHistory('o-lost', null, 0), null);
});

// [L1·EP] README: 터미널에서 직접 친 대기 중인 말은 보이기만 한다. ARCHITECTURE: 대기열은 도구 결과가 새로 남은 때(stepOf)를 틈으로 본다
T('일하는 중인 Orca Claude 세션은 Claude 쪽에 대기 중인 말과 마지막으로 도구를 마친 때를 알려 준다', async () => {
  const cwd = dir('busy');
  claudeFile(cwd, 'sess-busy', [
    cl('user', '배포 스크립트 고쳐줘', 1), cl('assistant', [{ type: 'text', text: '스크립트를 읽어 볼게요' }, { type: 'tool_use', id: 't1', name: 'Read' }], 2),
    cl('user', [{ type: 'tool_result', tool_use_id: 't1' }], 3), cl('assistant', [{ type: 'tool_use', id: 't2', name: 'Bash' }], 4),
    { type: 'queue-operation', operation: 'enqueue', content: '끝나면 커밋도 해줘' },
  ]);
  reset({ agents: [chat('o-busy', cwd, { state: 'working', lastAssistantMessage: '스크립트를 읽어 볼게요' })], entries: said([['user', '배포 스크립트 고쳐줘'], ['assistant', '스크립트를 읽어 볼게요']]) });
  const d = await sessionDetail('o-busy');
  assert.deepEqual([d.working, d.waiting, d.turns.key], [true, ['끝나면 커밋도 해줘'], 'sess-busy']);
  assert.deepEqual(await stepOf('o-busy'), { at: Date.parse(TS(3)), pending: true });
});

// [L2·EP·invalid] 없는 세션은 열리지 않는다
T('없는 Orca 세션, 없는 tmux 칸, 모르는 Claude 세션은 열리지 않는다', async () => {
  reset({ agents: [], ...codexPane(dir('api')) });
  assert.equal(await sessionDetail('o-없음'), null);
  assert.equal(await sessionDetail('tmux:%404'), null);
  assert.equal(await sessionDetail('tmux:%3'), null, 'AI가 없는 칸');
  assert.equal(await sessionDetail('cc:모르는-세션'), null);
});

// [L1·EP] README: tmux 칸은 화면도 같이 보인다. Codex는 대화 기록에서 대화·토큰·상태를 읽는다
T('tmux의 Codex 칸을 열면 대화 기록과 화면을 같이 준다', async () => {
  const api = dir('codex-detail');
  rollout('detail', api, [
    { type: 'turn_context', timestamp: TS(1), payload: { cwd: api, model: 'gpt-5.4' } }, cxEvent('task_started', 2), cxUser('테스트 고쳐줘', 2), cxAnswer('확인 중', 3, 'commentary'),
    cxEvent('token_count', 4, { info: { total_token_usage: { input_tokens: 9000, cached_input_tokens: 6000, output_tokens: 300 }, last_token_usage: { input_tokens: 4000 } } }),
    cxAnswer('모두 통과시켰습니다.\n자세한 로그는 생략', 5), cxEvent('task_complete', 6),
  ]);
  reset({ ...codexPane(api), screen: '• 모두 통과시켰습니다.\n› \n\n' });
  const d = await sessionDetail('tmux:%2');
  assert.deepEqual([d.id, d.source, d.agent, d.title, d.working, d.waiting, d.canReply, d.attach], ['tmux:%2', 'tmux', 'codex', 'backend', false, [], true, 'tmux attach -t backend']);
  assert.equal(d.text, '모두 통과시켰습니다.\n자세한 로그는 생략');
  assert.deepEqual(d.turns.items.map(x => [x.role, x.text]), [['user', '테스트 고쳐줘'], ['think', '확인 중'], ['ai', '모두 통과시켰습니다.\n자세한 로그는 생략']]);
  assert.deepEqual([d.turns.key, d.turns.start], ['rollout-detail', 0]);
  assert.deepEqual(d.usage, { input: 9000, cached: 6000, output: 300, context: 4000, model: 'gpt-5.4' });
  assert.equal(d.screen, '• 모두 통과시켰습니다.\n›');
  assert.deepEqual(calls('tmux').filter(c => c.args[0] === 'capture-pane').map(c => c.args), [['capture-pane', '-p', '-J', '-S', '-60', '-t', '%2']]);
});

// [L2·EP] README: Claude Code와 Codex 말고는 화면만 보인다
T('기록을 못 읽는 AI의 tmux 칸은 화면만 준다', async () => {
  const cwd = dir('opencode');
  reset({ panes: [`%5\tscratch\t500\t${cwd}\tt`], table: ['  500     1 -zsh', '  501   500 opencode'], screen: '  ┃  요약을 끝냈습니다' });
  const d = await sessionDetail('tmux:%5');
  assert.deepEqual([d.agent, d.turns, d.text, d.screen, 'usage' in d, d.working, d.canReply], ['opencode', null, '', '  ┃  요약을 끝냈습니다', false, false, true]);
  assert.equal(await stepOf('tmux:%5'), null);
});

// [L1·EP][DT] README 표: 그냥 터미널의 Claude는 보기만, iTerm2 안이면 답장도 된다
T('그냥 터미널의 Claude 세션을 열면 기록을 읽고, 답장이 되는지는 터미널 앱 안인지로 정한다', async () => {
  const cwd = dir('cc-detail');
  claudeFile(cwd, 's-detail', [cl('user', '린트 고쳐줘', 1), cl('assistant', '린트를 고쳤습니다.\n남은 경고는 없습니다', 2)]);
  reset({ ttys: [`${ME} ttys995`], apps: 'iterm:/dev/ttys999\n' }); // 이 Claude의 tty는 어느 터미널 앱에도 없다
  ccSession('s-detail', cwd);
  const d = await sessionDetail('cc:s-detail');
  assert.deepEqual([d.id, d.source, d.agent, d.text, d.working, d.waiting, d.canReply, 'term' in d], ['cc:s-detail', 'claude', 'claude', '린트를 고쳤습니다.\n남은 경고는 없습니다', false, [], false, false]);
  assert.deepEqual([d.turns.key, d.turns.items.map(x => x.role)], ['s-detail', ['user', 'ai']]);
});
T('iTerm2 탭 안의 Claude 세션을 열면 답장할 수 있다고 알린다', macOnly, async () => {
  const cwd = dir('cc-iterm');
  claudeFile(cwd, 's-detail-iterm', [cl('user', '린트 고쳐줘', 1), cl('assistant', '고쳤습니다', 2)]);
  reset({ ...inITerm });
  ccSession('s-detail-iterm', cwd, { status: 'busy' });
  const d = await sessionDetail('cc:s-detail-iterm');
  assert.deepEqual([d.canReply, d.term, d.working], [true, 'iterm', true]);
});

// ---------- sendToSession ----------
// [L1·EP] ARCHITECTURE: Orca 채팅은 orca agent send. README: [지금 보내기]는 틈을 기다리지 않는다
T('Orca 채팅에는 agent send로 보내고, 지금 보내기는 --now를 붙인다', async () => {
  reset({ agents: [chat('o-send', dir('wizord'))] });
  assert.deepEqual(await sendToSession('o-send', '커밋해'), { ok: true });
  await sendToSession('o-send', '멈추고 이것부터', { now: true });
  assert.deepEqual(calls('orca').filter(c => c.args[1] === 'send').map(c => c.args), [['agent', 'send', 'orca_session_id:o-send', '커밋해', '--json'], ['agent', 'send', 'orca_session_id:o-send', '멈추고 이것부터', '--now', '--json']]);
  assert.deepEqual(calls('tmux').concat(calls('osascript')), [], '다른 길로는 나가지 않는다');
});

// [L1·EP] ARCHITECTURE: tmux 칸에는 paste-buffer + Enter
T('tmux 세션에는 그 칸에 붙여 넣고 Enter를 보낸다', async () => {
  reset();
  assert.deepEqual(await sendToSession('tmux:%2', '테스트 돌려'), { ok: true });
  const c = calls('tmux');
  assert.deepEqual(c.map(x => x.args[0]), ['load-buffer', 'paste-buffer', 'send-keys']);
  assert.deepEqual([c[0].input, c[1].args.at(-1), c[2].args], ['테스트 돌려', '%2', ['send-keys', '-t', '%2', 'Enter']]);
  assert.deepEqual(calls('orca'), []);
});

// [L1·EP] ARCHITECTURE: iTerm2 안의 Claude에는 AppleScript로 bracketed paste + Enter
T('iTerm2 안의 Claude에는 그 tty의 탭에 붙여 넣기와 Enter를 보낸다', macOnly, async () => {
  reset({ ...inITerm });
  ccSession('s-send', dir('blog'));
  assert.deepEqual(await sendToSession('cc:s-send', '커밋해'), { ok: true });
  assert.deepEqual(calls('osascript').filter(c => c.args.length > 1).map(c => c.args), [['-', '/dev/ttys999', `${ESC}[200~커밋해${ESC}[201~`, '0', '', '1']]);
  assert.deepEqual(await keyToSession('cc:s-send', 'Down'), { ok: true });
  assert.deepEqual(calls('osascript').filter(c => c.args.length > 1).at(-1).args, ['-', '/dev/ttys999', `${ESC}[B`, '0']);
});

// [L3·Neg] README 표: 그 밖의 Claude Code 세션(다른 터미널 앱)과 다른 기기의 SSH 세션은 보기만 → 아무 데도 쓰지 않는다
T('터미널 앱 밖의 Claude 세션에는 보내지 않고 보기만 된다고 알린다', async () => {
  reset({ ttys: [`${ME} ttys995`], apps: 'iterm:/dev/ttys999\n' });
  ccSession('s-view', dir('blog'));
  await assert.rejects(sendToSession('cc:s-view', '커밋해'), koRe('err.readOnlyLocal'));
  await assert.rejects(keyToSession('cc:s-view', 'Enter'), koRe('err.readOnlyLocal'));
  await assert.rejects(sendToSession('cc:닫힌-세션', '커밋해'), koRe('err.readOnlyLocal'));
  assert.deepEqual(calls('osascript').filter(c => c.args.length > 1), [], '쓰는 스크립트는 한 번도 부르지 않는다');
  assert.deepEqual(calls('tmux').concat(calls('orca')), []);
});
T('다른 기기의 SSH 세션에는 보내지 않고 보기만 된다고 알린다', async () => {
  reset();
  await assert.rejects(sendToSession('r:win:abc-123', '커밋해'), koRe('err.readOnlyRemote'));
  assert.deepEqual(calls(), []);
});

// [L2·EP·invalid] 세션 id가 정해진 꼴이 아니면 tmux·터미널 데몬에 넘기지 않는다 (id에 실린 글자가 명령 인자가 되지 않게). 꼴마다 따로 본다
for (const [id, why] of [['tmux:abc', koRe('err.notTmux')], ['tmux:%1; kill-server', koRe('err.notTmux')], ['tmux:-t', koRe('err.notTmux')], ['pty:zz', koRe('err.notPty')], ['pty:../../x', koRe('err.notPty')], ['pty:A1B2C3D4E', koRe('err.notPty')]]) {
  T(`꼴이 틀린 세션 id에는 보내지도, 키를 누르지도, 끝내지도 않는다: ${id}`, async () => {
    reset();
    await assert.rejects(sendToSession(id, '커밋해'), why);
    await assert.rejects(keyToSession(id, 'Enter'), why);
    await assert.rejects(closeSession(id), why);
    assert.deepEqual(calls(), []);
    assert.equal(existsSync(join(ROOT, 'pty.sock')), false, '터미널 데몬을 띄우지 않았다');
  });
}

// [L1·EP][L3·Neg] README: 선택 창에는 ↑ ↓ Enter Esc 버튼으로 답한다 → tmux 칸에는 정해 둔 키만
T('tmux 세션의 선택 창에는 정해 둔 키만 보낸다', async () => {
  reset();
  assert.deepEqual(await keyToSession('tmux:%2', 'Down'), { ok: true });
  await assert.rejects(keyToSession('tmux:%2', 'C-c'), koRe('err.keyNotAllowed'));
  assert.deepEqual(calls('tmux').map(c => c.args), [['send-keys', '-t', '%2', 'Down']]);
});

// ---------- stopSession ----------
// 쉬는 Claude에서 Esc는 되감기 창을 열 수 있어서, 일하는 중일 때만 누른다
T('일하는 중인 Claude에만 Esc를 누르고, 쉬는 중이면 아무 키도 누르지 않는다', macOnly, async () => {
  const cwd = dir('blog'), typed = () => calls('osascript').filter(c => c.args.length > 1).map(c => c.args);
  claudeFile(cwd, 's-stop', [cl('user', '고쳐줘', 1)]);
  reset({ ...inITerm }); ccSession('s-stop', cwd);
  assert.deepEqual(await stopSession('cc:s-stop'), { stopped: false }); assert.deepEqual(typed(), []);
  ccSession('s-stop', cwd, { status: 'busy' });
  assert.deepEqual(await stopSession('cc:s-stop'), { stopped: true }); assert.deepEqual(typed(), [['-', '/dev/ttys999', ESC, '0']]);
});
T('Orca 터미널은 일하는 중인 그 칸에만 Esc를 보낸다', async () => {
  const term = (id, leaf, state) => chat(id, dir('wizord'), { kind: 'terminal', paneKey: `tabS:${leaf}`, state });
  reset({ agents: [term('o-stop', 'l1', 'working'), term('o-rest', 'l2', 'done')], terminals: [{ handle: 'term_1', tabId: 'tabS', leafId: 'l1', writable: true }, { handle: 'term_2', tabId: 'tabS', leafId: 'l2', writable: true }] });
  assert.deepEqual([await stopSession('o-stop'), await stopSession('o-rest')], [{ stopped: true }, { stopped: false }]);
  assert.deepEqual(calls('orca').filter(c => c.args[1] === 'send').map(c => c.args), [['terminal', 'send', '--terminal', 'term_1', '--text', ESC, '--json']]);
  await assert.rejects(stopSession('o-gone')); await assert.rejects(stopSession('r:win:abc-123'), koRe('err.readOnlyRemote'));
});

// ---------- closeSession ----------
// [L1·EP] README: tmux 세션은 [세션 끝내기]로 끝낸다
T('AI가 도는 tmux 칸은 그 칸 하나를 끝낸다', async () => {
  reset({ ...codexPane(dir('api')) });
  assert.deepEqual(await closeSession('tmux:%2'), { ok: true });
  assert.deepEqual(calls('tmux').filter(c => c.args[0] === 'kill-pane').map(c => c.args), [['kill-pane', '-t', '%2']]);
});

// [L3·Neg] 구현 주석: 누르는 사이에 AI가 끝나고 셸이나 편집기만 남은 칸은 닫지 않는다
T('AI가 없는 tmux 칸은 끝내지 않는다', async () => {
  reset({ ...codexPane(dir('api')) });
  await assert.rejects(closeSession('tmux:%3'), koRe('err.paneNoAi'));
  await assert.rejects(closeSession('tmux:%404'), koRe('err.paneNoAi'));
  assert.deepEqual(calls('tmux').filter(c => c.args[0] === 'kill-pane'), []);
});

// [L3·Neg] README: 그냥 터미널의 Claude는 그 터미널에서 끝낸다 (lycao가 닫을 수 없다)
T('그냥 터미널의 Claude 세션은 끝내지 않고 그 터미널에서 끝내라고 알린다', async () => {
  reset({ ...inITerm });
  ccSession('s-close', dir('blog'));
  await assert.rejects(closeSession('cc:s-close'), koRe('err.readOnlyClose'));
  assert.deepEqual(calls(), []);
});

// [DT] README: Orca 터미널은 [세션 끝내기]로 끝내고, Orca 채팅은 Orca에서 우클릭해 지운다
T('Orca 터미널은 그 칸을 닫고, Orca 채팅은 닫지 않는다', async () => {
  reset({ agents: [chat('o-close-term', dir('wizord'), { kind: 'terminal', paneKey: 'tabC:leafC' }), chat('o-close-chat', dir('wizord'))], terminals: [{ handle: 'term_C', tabId: 'tabC', leafId: 'leafC', writable: true }] });
  assert.deepEqual(await closeSession('o-close-term'), { ok: true });
  await assert.rejects(closeSession('o-close-chat'), koRe('err.orcaChatDelete'));
  assert.deepEqual(calls('orca').filter(c => c.args[1] === 'close').map(c => c.args), [['terminal', 'close', '--terminal', 'term_C', '--json']]);
});

// ---------- 숨긴 채팅과 워크트리 (웹 API) ----------
// 이 파일의 가짜 orca·ps·osascript를 물려받는 임시 서버. git 때문에 PATH에 /usr/bin:/bin을 덧붙이되 가짜가 먼저다
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'pipe', env: { PATH: '/usr/bin:/bin', HOME, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });
// 커밋 하나가 있는 저장소와 이름마다의 워크트리 (브랜치 이름 = 워크트리 이름)
const shopWith = (name, trees) => {
  const main = dir(name); git(main, 'init', '-q', '-b', 'main'); writeFileSync(join(main, 'a.txt'), '1\n'); git(main, 'add', '-A'); git(main, 'commit', '-qm', 'i');
  return { main, ...Object.fromEntries(trees.map(t => { const p = join(tmp, 'wts', name, t); git(main, 'worktree', 'add', '-q', '-b', t, p); return [t, p]; })) };
};
const withServer = async fn => {
  const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  assert.ok(![4747, 4790].includes(port));
  const env = { PATH: `${BIN}:/usr/bin:/bin`, HOME, LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, DUGOUT_CLAUDE_DIR: CLAUDE, DUGOUT_CODEX_DIR: CODEX, DUGOUT_ORCA: ORCA, DUGOUT_TMUX: TMUX, DUGOUT_LSOF: '/nonexistent' };
  const server = spawn(process.execPath, [fileURLToPath(new URL('../ui/server.mjs', import.meta.url)), '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((r, no) => { server.stdout.once('data', r); server.once('exit', () => no(new Error('서버가 꺼짐'))); });
    await fn(async path => (await fetch(`http://127.0.0.1:${port}${path}`)).json());
  } finally { if (server.exitCode === null && server.signalCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone; } }
};

// [Reg] [ST] 숨긴 채팅도 열려 있다: 그 워크트리는 '열린 채팅이 없는 워크트리'가 아니고, 실제로 닫히면 다시 나온다
T('워크트리 목록: 숨긴 채팅의 워크트리는 그 채팅이 열려 있는 동안 나오지 않고, 닫히면 다시 나온다', async () => {
  const at = shopWith('api-shop', ['hid', 'free']), mine = chat('o-main', at.main, { repo: 'api-shop' });
  reset({ agents: [mine, chat('o-hid', at.hid, { repo: 'api-shop' })] }); hideSession('o-hid');
  await withServer(async get => {
    const branches = async () => (await get('/api/projects/worktrees?name=api-shop')).worktrees.map(w => w.branch).sort();
    assert.deepEqual(await branches(), ['free']);
    writeFileSync(SCENARIO, JSON.stringify({ agents: [mine] }));
    assert.deepEqual(await branches(), ['free', 'hid']);
  });
});

// [Reg] [DT] [L3·Neg] 숨긴 채팅 줄의 left: 워크트리에 남은 것이 있을 때만. 깨끗한 워크트리와 원래 폴더의 채팅에는 없다
T('대시보드: 숨긴 채팅의 워크트리에 커밋 안 한 파일이나 안 합친 커밋이 있으면 그 줄에 left가 붙는다', async () => {
  const at = shopWith('left-shop', ['work', 'ahead', 'clean']);
  for (const t of ['work', 'ahead']) { writeFileSync(join(at[t], 'done.txt'), '1\n'); git(at[t], 'add', '-A'); git(at[t], 'commit', '-qm', t); }
  writeFileSync(join(at.work, 'x.txt'), '1\n'); writeFileSync(join(at.work, 'y.txt'), '1\n'); writeFileSync(join(at.main, 'home.txt'), '1\n');
  // 남은 것이 있는 쪽의 updatedAt을 낮춰 뒤에 세게 한다: 그쪽이 다 세어졌을 때 없어야 할 쪽도 이미 센 것이다
  const ids = { 'o-clean': at.clean, 'o-home': at.main, 'o-ahead': at.ahead, 'o-work': at.work };
  reset({ agents: Object.entries(ids).map(([id, cwd], i) => chat(id, cwd, { repo: 'left-shop', updatedAt: 100 - i })) });
  for (const id of Object.keys(ids)) hideSession(id);
  await withServer(async get => {
    const read = async () => Object.fromEntries((await get('/api/dashboard')).hidden.map(x => [x.id, x.left]));
    const want = { files: 2, commits: 1, base: 'main' }, only = { files: 0, commits: 1, base: 'main' };
    let got = await read();
    for (let i = 0; i < 50 && !(got['o-work']?.files === 2 && got['o-work'].commits === 1 && got['o-ahead']); i++) { await new Promise(r => setTimeout(r, 100)); got = await read(); }
    got = await read();
    assert.deepEqual(Object.keys(got).sort(), Object.keys(ids).sort());
    assert.deepEqual([got['o-work'], got['o-ahead'], got['o-clean'], got['o-home']], [want, only, undefined, undefined]);
  });
});
