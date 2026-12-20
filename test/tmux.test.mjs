// tmux 칸의 AI 세션: 찾기·화면·보내기·띄우기 (lib/tmux.mjs). 가짜 tmux와 가짜 opencode만 쓴다.   node --test
//   PATH에는 가짜 실행 파일 폴더 하나만 둔다. GLM을 띄울 때 구현이 `opencode models`를 이름으로 부르기 때문이다(진짜 opencode에 닿지 않게)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-tmux-'));
const BIN = join(tmp, 'bin'); mkdirSync(BIN);
const OLD_PATH = process.env.PATH;
process.env.PATH = BIN;
process.env.DUGGLE_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
const LOG = join(tmp, 'calls.jsonl'), SCENARIO = join(tmp, 'scenario.json'), OC_LOG = join(tmp, 'opencode-calls.jsonl'), FAKE = join(BIN, 'tmux');
const PANES = ['%1\twork\t100\t/tmp/p/my-app\tt', '%2\tdugout-codex-x\t200\t/tmp/p/api\tt', '%3\tshell\t300\t/tmp/p/x\tt'];
const SCREEN = '╭────╮\n│ 테스트 5개 통과했어 │\n╰────╯\n› \n  ? for shortcuts\n';
// 받은 인자(와 붙여 넣은 글)를 기록하고, 시나리오 파일에 정해 둔 출력·실패를 낸다
writeFileSync(FAKE, `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
let sc = {}; try { sc = JSON.parse(fs.readFileSync(${JSON.stringify(SCENARIO)}, 'utf8')); } catch {}
let input = ''; if (a[0] === 'load-buffer') input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(input ? [...a, input] : a) + '\\n');
if ((sc.fail || []).includes(a[0])) { process.stderr.write(sc.failMessage || 'no server running'); process.exit(1); }
if (a[0] === '-V') console.log('tmux 3.8');
else if (a[0] === 'list-panes') console.log((sc.panes || ${JSON.stringify(PANES)}).join('\\n'));
else if (a[0] === 'capture-pane') process.stdout.write(sc.screen == null ? ${JSON.stringify(SCREEN)} : sc.screen);
else if (a[0] === 'new-session') console.log('%9');
`);
writeFileSync(join(BIN, 'opencode'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(OC_LOG)}, JSON.stringify(process.argv.slice(2)) + '\\n');
console.log(['anthropic/claude-sonnet', 'zai-coding-plan/glm-4.6', 'zai-coding-plan/glm-5.4', 'zai-coding-plan/glm-5.4-air'].join('\\n'));
`);
chmodSync(FAKE, 0o755); chmodSync(join(BIN, 'opencode'), 0o755);
process.env.DUGOUT_TMUX = FAKE;
const { CLIS, KEYS, agentOf, tmuxPanes, capture, activity, screenLine, sendText, sendKey, startSession, closePane, projectNameOf } = await import('../lib/tmux.mjs');
test.after(() => { process.env.PATH = OLD_PATH; rmSync(tmp, { recursive: true, force: true }); });

// hasTmux()가 한 번만 묻는 -V는 어느 테스트에서 불릴지 모르니 뺀다
const calls = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(a => a[0] !== '-V') : [];
const reset = (scenario = {}) => { rmSync(LOG, { force: true }); writeFileSync(SCENARIO, JSON.stringify(scenario)); };

let fakeOk = false;
test('가짜 실행 파일 확인: PATH에는 가짜 폴더뿐이고 opencode를 이름으로 부르면 가짜가 받는다', async () => {
  assert.equal(process.env.PATH, BIN);
  const out = await new Promise((resolve, reject) => execFile('opencode', ['models'], (err, o) => err ? reject(err) : resolve(o)));
  assert.match(out, /zai-coding-plan\/glm-5\.4/);
  assert.deepEqual(readFileSync(OC_LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)), [['models']]);
  fakeOk = true;
});
// 위 확인이 실패하면 나머지는 돌리지 않는다 (진짜 실행 파일에 닿을 수 있다)
const T = (name, fn) => test(name, t => fakeOk ? fn(t) : t.skip('가짜 실행 파일 확인이 실패했다'));

// 프로세스 표: 칸 %1(셸 100 → claude 101), 칸 %2(셸 200 → node 201 → codex), 칸 %3(셸만)
const table = new Map([
  [100, { ppid: 50, args: '-zsh' }], [101, { ppid: 100, args: '/Users/u/.local/share/claude/versions/2.1.346' }],
  [200, { ppid: 50, args: '-zsh' }], [201, { ppid: 200, args: 'node /opt/homebrew/bin/codex' }],
  [300, { ppid: 50, args: '-zsh' }], [50, { ppid: 1, args: 'tmux new-session -d -s work' }],
]);

// ---------- agentOf ----------
// [L1·EP][DT] README "열린 세션" 표: tmux 칸에서 Claude Code, Codex, Antigravity, OpenCode, GLM을 찾는다
T('프로세스 인자로 어느 AI인지 가린다 (셸·편집기는 AI가 아니다)', () => {
  const rows = [
    ['node /x/bin/codex --yolo', 'codex'],
    ['/Users/u/.local/share/claude/versions/2.1.346', 'claude'],
    ['vim notes.md', null],
    ['opencode run -m zai-coding-plan/glm-5.4', 'glm'],
    ['claude --resume', 'claude'],
    ['agy', 'agy'],
    ['/opt/homebrew/bin/opencode', 'opencode'],
    ['node /opt/x/lib/claude.mjs', 'claude'],
    ['node /opt/x/lib/codex.js', 'codex'],
    ['-zsh', null],
  ];
  for (const [args, want] of rows) assert.equal(agentOf(args), want, `agentOf(${JSON.stringify(args)})`);
});

// [L2·EP] ARCHITECTURE: Orca와 같이 gemini는 Antigravity(agy)로 본다
T('gemini로 뜬 프로세스는 Antigravity(agy)다', () => {
  assert.equal(agentOf('gemini'), 'agy');
  assert.equal(agentOf('node /opt/homebrew/bin/gemini'), 'agy');
});

// [L2·EP·invalid] 인자를 모르는 프로세스(표에 없는 pid)는 AI가 아니다
T('인자가 없으면 AI가 아니다', () => {
  for (const args of [undefined, null, '']) assert.equal(agentOf(args), null, `agentOf(${JSON.stringify(args)})`);
});

// [Prio] ARCHITECTURE: GLM은 opencode로 뜬다. 모델이 인자에 보이면 opencode보다 GLM이 먼저다
T('opencode라도 GLM 모델이 인자에 보이면 GLM이다', () => {
  assert.equal(agentOf('opencode --standalone'), 'opencode');
  assert.equal(agentOf('opencode --standalone -m zai-coding-plan/glm-5.4'), 'glm');
});

// [L3·Neg] ARCHITECTURE "tmux 칸에서 AI CLI 찾기": 편집기로 claude라는 파일을 연 칸은 AI 칸이 아니다 (답장하면 편집기에 붙여 넣기+Enter가 들어간다)
test('편집기·셸 명령의 인자가 AI 이름이어도 AI 칸으로 잡지 않는다', { todo: '불일치 3: lib/tmux.mjs:33-36이 둘째 인자도 CLI 이름으로 봐서 `vim claude`가 claude로 잡힌다' }, () => {
  for (const args of ['vim claude', 'cat codex', 'less /tmp/notes/opencode']) assert.equal(agentOf(args), null, `agentOf(${JSON.stringify(args)})`);
});

// ---------- tmuxPanes ----------
// [L1·EP] AI가 도는 칸만, 어느 프로세스가 AI인지와 함께 준다
T('칸 안의 AI CLI를 찾는다 (셸만 있는 칸은 뺀다)', async () => {
  reset();
  const panes = await tmuxPanes(table);
  assert.deepEqual(panes.map(p => [p.paneId, p.agent, p.agentPid]), [['%1', 'claude', 101], ['%2', 'codex', 201]]);
  assert.deepEqual(panes[0], { paneId: '%1', session: 'work', cwd: '/tmp/p/my-app', title: 't', pid: 100, agentPid: 101, agent: 'claude' });
  assert.deepEqual(calls(), [['list-panes', '-a', '-F', '#{pane_id}\t#{session_name}\t#{pane_pid}\t#{pane_current_path}\t#{pane_title}']]);
});

// [L1·EP] duggle이 띄운 세션은 셸 없이 AI가 칸의 프로세스 자체일 수 있다
T('칸의 프로세스가 곧 AI여도 찾는다', async () => {
  reset({ panes: ['%4\tdugout-claude-abc\t700\t/tmp/p/blog\tt'] });
  const panes = await tmuxPanes(new Map([[700, { ppid: 50, args: 'claude 블로그 글 고쳐줘' }]]));
  assert.deepEqual(panes.map(p => [p.paneId, p.agent, p.agentPid, p.pid]), [['%4', 'claude', 700, 700]]);
});

// [L2·BV][Assumption] 구현 주석: 칸의 셸부터 세 단계 아래까지 찾는다. 3단계는 찾고 4단계는 못 찾는다
T('AI를 칸의 셸에서 세 단계 아래까지만 찾는다', async () => {
  reset({ panes: ['%5\tdeep\t800\t/tmp/p/a\tt', '%6\tdeeper\t900\t/tmp/p/b\tt'] });
  const t = new Map([
    [800, { ppid: 1, args: '-zsh' }], [801, { ppid: 800, args: 'sh run.sh' }], [802, { ppid: 801, args: 'node wrapper.js' }], [803, { ppid: 802, args: 'codex' }],
    [900, { ppid: 1, args: '-zsh' }], [901, { ppid: 900, args: 'sh run.sh' }], [902, { ppid: 901, args: 'sh inner.sh' }], [903, { ppid: 902, args: 'node wrapper.js' }], [904, { ppid: 903, args: 'codex' }],
  ]);
  assert.deepEqual((await tmuxPanes(t)).map(p => [p.paneId, p.agentPid]), [['%5', 803]]);
});

// [Prio] ARCHITECTURE: duggle이 띄운 GLM은 프로세스로는 opencode라서 세션 이름 dugout-glm-…으로 가린다
T('dugout-glm- 세션의 opencode만 GLM으로 본다', async () => {
  reset({ panes: ['%7\tdugout-glm-k3x9a\t1000\t/tmp/p/a\tt', '%8\twork\t1100\t/tmp/p/b\tt', '%9\tdugout-glm-zzzzz\t1200\t/tmp/p/c\tt'] });
  const t = new Map([[1000, { ppid: 1, args: 'opencode --standalone' }], [1100, { ppid: 1, args: 'opencode' }], [1200, { ppid: 1, args: 'codex' }]]);
  assert.deepEqual((await tmuxPanes(t)).map(p => [p.paneId, p.agent]), [['%7', 'glm'], ['%8', 'opencode'], ['%9', 'codex']]);
});

// [L2·EP·invalid] README: tmux는 없어도 된다. tmux 서버가 안 떠 있으면 칸이 없는 것이다
T('tmux 서버가 없어 list-panes가 실패하면 빈 목록이다', async () => {
  reset({ fail: ['list-panes'] });
  assert.deepEqual(await tmuxPanes(table), []);
});

// ---------- capture · screenLine · activity ----------
// [L1·EP] 기존 단언: 테두리·입력칸을 건너뛴 마지막 글 줄
T('화면 미리보기는 테두리·입력칸을 건너뛴 마지막 글 줄', async () => {
  reset();
  assert.equal(screenLine(await capture('%2')), '테스트 5개 통과했어');
  // OpenCode: 위쪽 탭 줄, 모델 줄, 오른쪽 옆 칸, 아래 경로 줄은 건너뛴다
  const oc = [' • 숫자 6만 답하기     • 숫자 9만 답하기     +', '  ┃  숫자 9만 답해', '     9                                    1% used',
    '     Build · GLM-5.4 · 10.0s · 266.7 tok/s', '  ┃', '  ┃  Build · GLM-5.4 Z.AI Coding Plan', '  ╹▀▀▀▀', '  ~/dugout-tmux-test            12.3K (1%)  ctrl+p commands'].join('\n');
  assert.equal(screenLine(oc), '9');
});

// [L1·EP] ARCHITECTURE: 화면은 capture-pane. 줄 수를 넘기고 끝의 빈 줄은 뗀다
T('화면은 그 칸의 마지막 N줄을 capture-pane으로 읽고 끝 공백을 뗀다', async () => {
  reset({ screen: '첫 줄\n둘째 줄  \n\n   \n' });
  assert.equal(await capture('%5', 40), '첫 줄\n둘째 줄');
  await capture('%6');
  assert.deepEqual(calls(), [['capture-pane', '-p', '-J', '-S', '-40', '-t', '%5'], ['capture-pane', '-p', '-J', '-S', '-80', '-t', '%6']]);
});

// [DT][Assumption] 화면에서 마지막 답을 짐작하는 규칙 (문서에는 "화면으로 짐작"까지만 있다)
T('미리보기 한 줄: 답 표시가 붙은 줄이 먼저고, 도구 줄·장식·빈 화면은 답이 아니다', () => {
  const rows = [
    ['Codex 답 표시(•)', '• 테스트를 모두 통과시켰습니다\n\n› 다음 지시를 입력\n  ? for shortcuts', '테스트를 모두 통과시켰습니다'],
    ['도구 줄(• Ran)은 건너뛰고 그 위의 답', '• 로그인 버그를 고쳤습니다\n• Ran pnpm test\n› ', '로그인 버그를 고쳤습니다'],
    ['빈 화면', '', ''],
    ['장식과 입력칸뿐', '╭────╮\n│    │\n╰────╯\n› \n  ? for shortcuts', ''],
  ];
  for (const [name, screen, want] of rows) assert.equal(screenLine(screen), want, name);
});

// [L2·BV] 미리보기는 140자까지, 넘으면 줄이고 …를 붙인다
T('미리보기는 140자까지 그대로, 141자부터 줄인다', () => {
  assert.equal(screenLine('가'.repeat(140)), '가'.repeat(140));
  assert.equal(screenLine('가'.repeat(141)), '가'.repeat(140) + '…');
  assert.equal(screenLine('마이그레이션 끝', 4), '마이그레…');
});

// [ST] README: Claude·Codex 말고는 화면이 바뀌는지로 일하는 중을 짐작한다. 처음 본 화면은 일하는 중으로 치지 않는다
T('화면 변화 시각: 처음 본 화면은 1분 전으로, 같은 화면은 그대로, 바뀌면 그때로', () => {
  const pane = '%activity-1', t0 = 1_800_000_000_000;
  assert.equal(activity(pane, '화면 A', t0), t0 - 60_000);
  assert.equal(activity(pane, '화면 A', t0 + 5_000), t0 - 60_000);
  assert.equal(activity(pane, '화면 B', t0 + 9_000), t0 + 9_000);
  assert.equal(activity(pane, '화면 B', t0 + 20_000), t0 + 9_000);
  assert.equal(activity('%activity-2', '화면 B', t0 + 20_000), t0 - 40_000, '칸마다 따로 센다');
});

// ---------- sendText · sendKey · closePane ----------
// [L1·EP] ARCHITECTURE: 보내기는 paste-buffer + Enter
T('보내기는 붙여 넣기 뒤 Enter다 (여러 줄도 한 번에, 버퍼 이름은 보낼 때마다 다르다)', async () => {
  reset();
  assert.deepEqual(await sendText('%2', ' 첫 줄\n둘째 줄 '), { ok: true });
  const c = calls(), buf = c[0][2];
  assert.match(buf, /^dugout-send-[0-9a-f]{12}$/); // 보낼 때마다 다른 버퍼 (동시에 보내도 섞이지 않게)
  assert.deepEqual(c, [['load-buffer', '-b', buf, '-', '첫 줄\n둘째 줄'], ['paste-buffer', '-p', '-d', '-b', buf, '-t', '%2'], ['send-keys', '-t', '%2', 'Enter']]);
});

// [L2·EP·invalid] 빈 글은 보내지 않는다. tmux를 부르지도 않는다
T('빈 글은 보내지 않고 tmux도 부르지 않는다', async () => {
  reset();
  await assert.rejects(sendText('%1', '  '), /보낼 글이 없습니다/);
  await assert.rejects(sendText('%1', null), /보낼 글이 없습니다/);
  assert.deepEqual(calls(), []);
});

// [L3·Neg] 붙여 넣기가 실패하면 Enter를 보내지 않는다 (그 칸에 남아 있던 글이 대신 실행되면 안 된다)
T('붙여 넣기가 실패하면 tmux의 이유를 알리고 Enter를 보내지 않는다', async () => {
  reset({ fail: ['paste-buffer'], failMessage: "can't find pane: %404\n" });
  await assert.rejects(sendText('%404', '커밋해'), /^Error: can't find pane: %404$/);
  assert.deepEqual(calls().map(a => a[0]), ['load-buffer', 'paste-buffer']);
});

// [L1·EP] README: 선택 창에는 ↑ ↓ Enter Esc 버튼으로 답한다 (Tab 포함 다섯 개)
T('선택 창에 답하는 키 다섯 개는 그대로 보낸다', async () => {
  reset();
  assert.deepEqual(KEYS, ['Enter', 'Escape', 'Up', 'Down', 'Tab']);
  for (const key of ['Enter', 'Escape', 'Up', 'Down', 'Tab']) assert.deepEqual(await sendKey('%1', key), { ok: true }, key);
  assert.deepEqual(calls(), ['Enter', 'Escape', 'Up', 'Down', 'Tab'].map(key => ['send-keys', '-t', '%1', key]));
});

// [L3·Neg] 정해 둔 키가 아니면 보내지 않는다 (C-c 같은 키로 세션을 죽이지 못하게)
T('정해 두지 않은 키는 거절하고 tmux를 부르지 않는다', async () => {
  reset();
  for (const key of ['C-c', 'q', 'enter', '', undefined]) await assert.rejects(sendKey('%1', key), /보낼 수 없는 키/, `sendKey(${JSON.stringify(key)})`);
  assert.deepEqual(calls(), []);
});

// [L1·EP] README: tmux 세션은 [세션 끝내기]로 끝낸다. 그 칸 하나만 닫는다
T('칸 끝내기는 그 칸에 kill-pane 한 번이다', async () => {
  reset();
  assert.deepEqual(await closePane('%7'), { ok: true });
  assert.deepEqual(calls(), [['kill-pane', '-t', '%7']]);
});

// ---------- startSession ----------
// [L1·EP] ARCHITECTURE: 띄우기는 new-session -d (백그라운드). README: Claude Code는 첫 메시지도 같이 넘긴다
T('Claude를 백그라운드 세션으로 띄우고 첫 메시지를 셸에 안전하게 넘긴다', async () => {
  reset();
  const r = await startSession({ cli: 'claude', cwd: '/tmp/p/my-app', text: "it's 테스트" });
  assert.equal(r.id, 'tmux:%9');
  assert.equal(r.paneId, '%9');
  assert.match(r.session, /^dugout-claude-[0-9a-z]{1,5}$/);
  const ns = calls().find(x => x[0] === 'new-session');
  assert.equal(ns.at(-1), `'claude' 'it'\\''s 테스트'`, '첫 메시지를 셸에 안전하게 넘긴다');
  assert.ok(ns.includes('-d') && ns.includes('/tmp/p/my-app'));
  assert.deepEqual(ns, ['new-session', '-d', '-s', r.session, '-x', '200', '-y', '50', '-c', '/tmp/p/my-app', '-P', '-F', '#{pane_id}', `'claude' 'it'\\''s 테스트'`]);
});

// [DT] README: 첫 메시지는 Claude Code·Codex·OpenCode·GLM만 넘긴다 (Antigravity는 못 넘긴다). OpenCode는 --prompt 뒤에
T('첫 메시지를 넘기는 방법은 CLI마다 다르고, Antigravity와 빈 글은 넘기지 않는다', async () => {
  const rows = [
    [{ cli: 'opencode', cwd: '/tmp/p/x', text: '안녕' }, `'opencode' '--prompt' '안녕'`],
    [{ cli: 'codex', cwd: '/tmp/p/x', text: ' 테스트 돌려 ' }, `'codex' '테스트 돌려'`],
    [{ cli: 'agy', cwd: '/tmp/p/x', text: '안녕' }, `'agy'`],
    [{ cli: 'claude', cwd: '/tmp/p/x' }, `'claude'`],
    [{ cli: 'codex', cwd: '/tmp/p/x', text: '   ' }, `'codex'`],
  ];
  for (const [arg, want] of rows) {
    reset();
    const r = await startSession(arg);
    assert.equal(calls().find(x => x[0] === 'new-session').at(-1), want, JSON.stringify(arg));
    assert.ok(r.session.startsWith(`dugout-${arg.cli}-`), JSON.stringify(arg));
  }
  assert.deepEqual(Object.keys(CLIS).sort(), ['agy', 'claude', 'codex', 'glm', 'opencode']);
});

// [L2·EP·invalid] 띄울 수 없는 CLI(Cursor 등)는 거절하고 tmux를 부르지 않는다
T('모르는 CLI는 띄우지 않는다', async () => {
  reset();
  await assert.rejects(startSession({ cli: 'cursor', cwd: '/tmp' }), /띄울 수 없는 CLI/);
  assert.deepEqual(calls(), []);
});

// [L1·EP] README·ARCHITECTURE: GLM은 opencode --standalone으로 띄우고, Z.ai 코딩 플랜의 최신 GLM 모델을 설정 환경 변수로 넘기며, 세션 이름은 dugout-glm-…
T('GLM은 opencode --standalone에 최신 GLM 모델을 환경 변수로 넘겨 dugout-glm- 세션으로 띄운다', async () => {
  reset();
  const r = await startSession({ cli: 'glm', cwd: '/tmp/p/x', text: '안녕' });
  assert.match(r.session, /^dugout-glm-[0-9a-z]{1,5}$/);
  // 가짜 opencode models: glm-4.6, glm-5.4, glm-5.4-air(버전 숫자가 아님) → 최신은 glm-5.4
  assert.equal(calls().find(x => x[0] === 'new-session').at(-1), `OPENCODE_CONFIG_CONTENT='{"model":"zai-coding-plan/glm-5.4"}' 'opencode' '--standalone' '--prompt' '안녕'`);
});

// ---------- projectNameOf ----------
// [L1·EP][L2·EP] 프로젝트 이름은 작업 폴더의 마지막 이름, 폴더를 모르면 없다
T('프로젝트 이름은 작업 폴더의 마지막 이름이다', () => {
  assert.equal(projectNameOf('/Users/u/code/my-app'), 'my-app');
  assert.equal(projectNameOf(''), null);
  assert.equal(projectNameOf(undefined), null);
});
