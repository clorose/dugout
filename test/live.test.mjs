// 열린 세션: 출처 합치기, 안 본 답, 숨기기, Orca 상태 고치기 (lib/live.mjs의 순수 함수와 파일).   node --test
//   tmux 칸 읽기·보내기는 test/tmux.test.mjs, 가짜 실행 파일을 거치는 길(모으기·열기·보내기)은 test/live-route.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-live-'));
const ROOT = join(tmp, 'root');
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT;
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex');
process.env.DUGOUT_TMUX = join(tmp, '없는-tmux');
process.env.DUGOUT_ORCA = join(tmp, '없는-orca');
const { mergeSessions, hostOf, sessionOfMark, doneAt, markUnseen, markSessionSeen, markSessionUnseen, sessionSeenAt, hideSession, hiddenSessions, settleOrca } = await import('../lib/live.mjs');
const { sessionWait } = await import('../lib/tags.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 프로세스 표: 칸 %1(셸 100 → claude 101), 칸 %2(셸 200 → node 201 → codex), 칸 %3(셸만), Orca 안의 claude 401
const table = new Map([
  [100, { ppid: 50, args: '-zsh' }], [101, { ppid: 100, args: '/Users/u/.local/share/claude/versions/2.1.346' }],
  [200, { ppid: 50, args: '-zsh' }], [201, { ppid: 200, args: 'node /opt/homebrew/bin/codex' }],
  [300, { ppid: 50, args: '-zsh' }], [50, { ppid: 1, args: 'tmux new-session -d -s work' }],
  [400, { ppid: 1, args: '/Applications/Orca.app/Contents/MacOS/Orca' }], [401, { ppid: 400, args: 'claude' }],
  [500, { ppid: 1, args: 'login' }], [501, { ppid: 500, args: 'claude' }],
]);

// ---------- hostOf ----------
// [L1·EP] ARCHITECTURE: 프로세스 조상으로 Orca·tmux 안의 세션을 가린다
test('프로세스의 조상에서 그 세션을 띄운 곳(Orca·tmux)을 찾는다', () => {
  assert.equal(hostOf(401, table), 'orca');
  assert.equal(hostOf(101, table), 'tmux');
  assert.equal(hostOf(501, table), null);
});

// [L1·EP][L3·Neg] 리눅스의 tmux 서버는 "tmux: server"로 보인다. 경로에 tmux 글자만 든 프로세스는 tmux가 아니다
test('tmux 서버 표기는 알아보고, 이름에 tmux가 섞인 다른 프로세스는 tmux로 보지 않는다', () => {
  const t = new Map([
    [10, { ppid: 1, args: 'tmux: server (/tmp/tmux-501/default)' }], [11, { ppid: 10, args: 'claude' }],
    [20, { ppid: 1, args: '/opt/homebrew/bin/tmux' }], [21, { ppid: 20, args: 'claude' }],
    [30, { ppid: 1, args: 'sh /Users/u/tmux-notes/run.sh' }], [31, { ppid: 30, args: 'claude' }],
  ]);
  assert.equal(hostOf(11, t), 'tmux');
  assert.equal(hostOf(21, t), 'tmux');
  assert.equal(hostOf(31, t), null);
});

// [L2·EP·invalid] 표에 없는 pid는 어디서 띄웠는지 모른다
test('프로세스 표에 없는 pid는 띄운 곳이 없다', () => {
  assert.equal(hostOf(99999, table), null);
  assert.equal(hostOf(undefined, table), null);
});

// [L2·BV][Assumption] 구현은 조상을 12단계까지만 올라간다
test('조상은 12단계까지만 올라가 찾는다', () => {
  const chain = depth => { const t = new Map([[1000, { ppid: 1, args: 'tmux new-session' }]]); for (let i = 1; i <= depth; i++) t.set(1000 + i, { ppid: 1000 + i - 1, args: i === depth ? 'claude' : '-zsh' }); return t; };
  assert.equal(hostOf(1012, chain(12)), 'tmux', 'tmux가 12번째 조상');
  assert.equal(hostOf(1013, chain(13)), null, 'tmux가 13번째 조상');
});

// ---------- mergeSessions: tmux · Orca · 그 밖의 Claude Code ----------
const now = 1_000_000;
// 테스트마다 새 객체를 만든다 (화면 변화 기억이 칸 id별이라 칸 id도 테스트마다 다르게 준다)
const fixture = (codexPane = '%2') => ({
  claude: [
    { pid: 101, id: 's-tmux', name: '랭킹 고치기', entrypoint: 'cli', cwd: '/tmp/p/my-app', status: 'working', since: now - 5000, reply: { label: null, text: '고쳐줘' } },
    { pid: 401, id: 's-orca', name: 'Orca 안', entrypoint: 'cli', cwd: '/tmp/p/x', status: 'idle', since: now - 9000, reply: null },
    { pid: 501, id: 's-term', name: '그냥 터미널', entrypoint: 'cli', cwd: '/tmp/p/y', status: 'idle', since: now - 1000, reply: { label: 'Claude', text: '끝' } },
  ],
  panes: [
    { paneId: '%1', session: 'work', cwd: '/tmp/p/my-app', agent: 'claude', agentPid: 101 },
    { paneId: codexPane, session: 'dugout-codex-x', cwd: '/tmp/p/api', agent: 'codex', agentPid: 201, screen: '› \n테스트 통과' },
  ],
  orca: [{ id: 'o1', kind: 'chat', agent: 'claude', title: 'Orca 채팅', projectName: 'z', status: 'idle', since: now - 2000, text: '전문', pane: 'p' }],
});

// [L1·EP] README: 같은 세션이 두 곳에 나오면 답장할 수 있는 쪽 하나만 보인다
test('세 출처를 합친다: 같은 세션은 답장할 수 있는 쪽 하나만', () => {
  const { orca, panes, claude } = fixture('%merge-a');
  const list = mergeSessions({ orca, panes, claude, table, now });
  assert.deepEqual(list.map(x => x.id).sort(), ['cc:s-term', 'o1', 'tmux:%1', 'tmux:%merge-a']);
});

// [L1·EP] tmux 칸의 Claude는 Claude가 남긴 이름·상태를 쓰고 답장할 수 있다
test('tmux 칸의 Claude는 Claude 세션의 이름과 상태를 따르고 답장할 수 있다', () => {
  const { orca, panes, claude } = fixture('%merge-b');
  const by = Object.fromEntries(mergeSessions({ orca, panes, claude, table, now }).map(x => [x.id, x]));
  assert.deepEqual([by['tmux:%1'].title, by['tmux:%1'].status, by['tmux:%1'].canReply], ['랭킹 고치기', 'working', true]);
  assert.deepEqual([by['tmux:%1'].source, by['tmux:%1'].claudeId, by['tmux:%1'].where, by['tmux:%1'].attach, by['tmux:%1'].reply], ['tmux', 's-tmux', 'tmux', 'tmux attach -t work', { label: null, text: '고쳐줘' }]);
});

// [L1·EP] README: Claude·Codex 말고는(여기서는 기록을 못 읽은 Codex 칸) 화면으로 짐작한다. lycao가 띄운 세션은 이름 대신 AI 이름을 보인다
test('Claude가 아닌 tmux 칸은 화면에서 미리보기를 읽고, lycao가 띄운 세션은 "Codex 세션"으로 보인다', () => {
  const { orca, panes, claude } = fixture('%merge-c');
  const by = Object.fromEntries(mergeSessions({ orca, panes, claude, table, now }).map(x => [x.id, x]));
  assert.deepEqual([by['tmux:%merge-c'].title, by['tmux:%merge-c'].agent, by['tmux:%merge-c'].reply.text], [ko('live.sessionTitle', { name: 'Codex' }), 'codex', '테스트 통과']);
  assert.deepEqual([by['tmux:%merge-c'].status, by['tmux:%merge-c'].claudeId, by['tmux:%merge-c'].canReply, by['tmux:%merge-c'].reply.label], ['idle', null, true, 'Codex']);
});

// [L1·EP] 사용자가 직접 만든 tmux 세션은 그 세션 이름이 제목이다
test('사용자가 만든 tmux 세션의 Claude가 아닌 칸은 세션 이름이 제목이다', () => {
  const panes = [{ paneId: '%merge-d', session: 'backend', cwd: '/tmp/p/api', agent: 'opencode', agentPid: 201, screen: '' }];
  const [x] = mergeSessions({ orca: null, panes, claude: [], table, now });
  assert.deepEqual([x.id, x.title, x.attach, x.projectName, x.reply], ['tmux:%merge-d', 'backend', 'tmux attach -t backend', 'api', null]);
});

// [L3·Neg] README 표: 그 밖의 Claude Code 세션은 보기만. AGENTS: 목록에는 마지막 답 전문을 싣지 않는다(열 때 읽는다)
test('그냥 터미널의 Claude는 보기만 되고, Orca 세션은 목록에 답 전문을 싣지 않는다', () => {
  const { orca, panes, claude } = fixture('%merge-e');
  const by = Object.fromEntries(mergeSessions({ orca, panes, claude, table, now }).map(x => [x.id, x]));
  assert.equal(by['cc:s-term'].canReply, false);
  assert.deepEqual([by['cc:s-term'].source, by['cc:s-term'].claudeId, by['cc:s-term'].title, by['cc:s-term'].pid], ['claude', 's-term', '그냥 터미널', 501]);
  assert.equal(by.o1.text, undefined, '목록에는 전문을 싣지 않는다');
  assert.deepEqual([by.o1.source, by.o1.canReply], ['orca', true]);
});

// [Inv] 목록은 일하는 중이 먼저, 그 안에서는 최근에 바뀐 순
test('합친 목록은 일하는 중 먼저, 그다음 최근에 바뀐 순이다', () => {
  const { orca, panes, claude } = fixture('%merge-f');
  const list = mergeSessions({ orca, panes, claude, table, now });
  assert.equal(list[0].id, 'tmux:%1', '일하는 중 먼저');
  // 쉬는 세션: 그냥 터미널(now-1000) → Orca 채팅(now-2000) → 처음 본 Codex 칸(화면 변화 시각 = now-60000)
  assert.deepEqual(list.map(x => x.id), ['tmux:%1', 'cc:s-term', 'o1', 'tmux:%merge-f']);
});

// [L3·Neg] Orca가 꺼져 있으면 Orca 안의 Claude도 보기만으로 보인다
test('Orca가 꺼져 있으면 Orca 안에서 켠 Claude도 목록에 남는다', () => {
  const { claude } = fixture();
  const list = mergeSessions({ orca: null, panes: [], claude, table, now });
  assert.ok(list.some(x => x.id === 'cc:s-orca'));
  assert.deepEqual(list.map(x => x.id).sort(), ['cc:s-orca', 'cc:s-term', 'cc:s-tmux']);
});

// [DT] Orca가 켜져 있을 때만, Orca가 띄웠다고 Claude가 적은 세션(entrypoint)을 Orca 쪽에 맡기고 뺀다
test('Orca가 띄운 것으로 적힌 Claude 세션은 Orca가 켜져 있을 때만 뺀다', () => {
  const claude = [{ pid: 501, id: 's-entry', name: 'Orca 채팅의 Claude', entrypoint: 'orca', cwd: '/tmp/p/y', status: 'idle', since: now, reply: null }];
  assert.deepEqual(mergeSessions({ orca: [], panes: [], claude, table, now }).map(x => x.id), []);
  assert.deepEqual(mergeSessions({ orca: null, panes: [], claude, table, now }).map(x => x.id), ['cc:s-entry']);
});

// [ST][L2·BV] 화면이 바뀐 지 8초 안이면 일하는 중으로 본다. 일하는 중에는 화면 한 줄을 답으로 보이지 않는다
test('Claude가 아닌 tmux 칸은 화면이 바뀐 뒤 8초 동안 일하는 중이다', () => {
  const pane = screen => [{ paneId: '%merge-g', session: 'work', cwd: '/tmp/p/api', agent: 'codex', agentPid: 201, screen }];
  const at = (screen, t) => mergeSessions({ orca: null, panes: pane(screen), claude: [], table, now: t })[0];
  assert.deepEqual([at('• 첫 답', now).status, at('• 첫 답', now + 1000).status], ['idle', 'idle'], '처음 본 화면은 일하는 중이 아니다');
  const w = at('• 답을 쓰는 중', now + 2000);
  assert.deepEqual([w.status, w.reply, w.since], ['working', null, now + 2000]);
  assert.equal(at('• 답을 쓰는 중', now + 2000 + 7999).status, 'working');
  const done = at('• 답을 쓰는 중', now + 2000 + 8000);
  assert.deepEqual([done.status, done.reply], ['idle', { label: 'Codex', text: '답을 쓰는 중' }]);
});

// ---------- mergeSessions: lycao 터미널(pty) ----------
// [L1·EP] ARCHITECTURE: lycao 터미널은 pty:<id>. 터미널 pid = AI pid라 Claude는 그 pid로 상태를 잇는다
test('lycao 터미널의 Claude는 pid로 Claude 세션과 이어져 그 이름·상태·마지막 말을 쓴다', () => {
  const claude = [{ pid: 7001, id: 's-pty', name: '결제 리팩터링', entrypoint: 'cli', cwd: '/tmp/p/pay', status: 'working', state: 'busy', since: now - 300, reply: { label: null, text: '리팩터링해줘' } }];
  const ptys = [{ id: 'a1b2c3d4', cli: 'claude', cmd: 'claude', args: [], pid: 7001, cwd: '/tmp/p/pay', title: null, changedAt: now - 60_000 }];
  const list = mergeSessions({ orca: null, panes: [], ptys, claude, table, now });
  assert.deepEqual(list.map(x => x.id), ['pty:a1b2c3d4'], '같은 Claude가 cc:로 또 나오지 않는다');
  const [x] = list;
  assert.deepEqual({ source: x.source, kind: x.kind, agent: x.agent, session: x.session, title: x.title, project: x.project, projectName: x.projectName, where: x.where, status: x.status, state: x.state, since: x.since, reply: x.reply, claudeId: x.claudeId, canReply: x.canReply, attach: x.attach },
    { source: 'pty', kind: 'terminal', agent: 'claude', session: 'a1b2c3d4', title: '결제 리팩터링', project: '/tmp/p/pay', projectName: 'pay', where: 'lycao', status: 'working', state: 'busy', since: now - 300, reply: { label: null, text: '리팩터링해줘' }, claudeId: 's-pty', canReply: true, attach: 'lycao attach a1b2c3d4' });
});

// [DT] 어느 AI인지는 띄울 때 적은 CLI, 없으면 명령에서 찾는다 (lycao run <명령>)
test('lycao 터미널의 AI는 띄운 CLI 이름이나 명령으로 가린다', () => {
  const pty = o => ({ id: 'a1b2c3d4', args: [], pid: 7100, cwd: '/tmp/p/api', title: null, changedAt: now - 60_000, screen: '', ...o });
  const rows = [
    ['codex로 띄움', pty({ cli: 'codex', cmd: 'codex' }), 'codex', ko('live.sessionTitle', { name: 'Codex' })],
    ['glm으로 띄움(프로세스는 opencode)', pty({ cli: 'glm', cmd: 'opencode', args: ['--standalone'] }), 'glm', ko('live.sessionTitle', { name: 'GLM' })],
    ['lycao run node …/codex', pty({ cmd: 'node', args: ['/opt/homebrew/bin/codex'] }), 'codex', ko('live.sessionTitle', { name: 'Codex' })],
    ['lycao run agy', pty({ cmd: 'agy' }), 'agy', ko('live.sessionTitle', { name: 'Antigravity' })],
    ['터미널이 준 제목이 있으면 그 제목', pty({ cli: 'opencode', cmd: 'opencode', title: 'api 서버 손보기' }), 'opencode', 'api 서버 손보기'],
  ];
  for (const [name, t, agent, title] of rows) {
    const [x] = mergeSessions({ orca: null, panes: [], ptys: [t], claude: [], table, now });
    assert.deepEqual([x.agent, x.title], [agent, title], name);
  }
});

// [L2·BV] Claude가 아닌 lycao 터미널은 화면이 바뀐 지 8초 안이면 일하는 중, 쉬면 화면 한 줄이 마지막 답이다
test('Claude가 아닌 lycao 터미널은 화면이 바뀐 지 8초가 되면 쉬는 것으로 보고 화면 한 줄을 답으로 보인다', () => {
  const pty = changedAt => [{ id: 'b1b2c3d4', cli: 'codex', cmd: 'codex', args: [], pid: 7200, cwd: '/tmp/p/api', title: null, changedAt, screen: '• 마이그레이션을 끝냈습니다\n› ' }];
  const [w] = mergeSessions({ orca: null, panes: [], ptys: pty(now - 7999), claude: [], table, now });
  assert.deepEqual([w.status, w.reply, w.since], ['working', null, now - 7999]);
  const [i] = mergeSessions({ orca: null, panes: [], ptys: pty(now - 8000), claude: [], table, now });
  assert.deepEqual([i.status, i.reply, i.since, i.claudeId], ['idle', { label: 'Codex', text: '마이그레이션을 끝냈습니다' }, now - 8000, null]);
});

// ---------- mergeSessions: 맥 iTerm2 · Terminal.app ----------
// [L1·EP] README 표: 맥 iTerm2·Terminal.app에서 켠 Claude Code는 답장도 된다
test('iTerm2·Terminal.app 안의 Claude는 답장할 수 있고 어느 앱인지 적힌다', () => {
  const claude = [
    { pid: 501, id: 's-iterm', name: 'iTerm의 Claude', entrypoint: 'cli', cwd: '/tmp/p/y', status: 'idle', since: now - 1, reply: null },
    { pid: 601, id: 's-term', name: 'Terminal의 Claude', entrypoint: 'cli', cwd: '/tmp/p/y', status: 'idle', since: now - 2, reply: null },
    { pid: 701, id: 's-other', name: '다른 터미널 앱', entrypoint: 'cli', cwd: '/tmp/p/y', where: '터미널', status: 'idle', since: now - 3, reply: null },
  ];
  const list = mergeSessions({ orca: null, panes: [], claude, table, terms: new Map([[501, 'iterm'], [601, 'terminal']]), now });
  assert.deepEqual(list.map(x => [x.id, x.canReply, x.where, x.term]), [['cc:s-iterm', true, 'iTerm2', 'iterm'], ['cc:s-term', true, 'Terminal', 'terminal'], ['cc:s-other', false, '터미널', undefined]]);
});

// ---------- 안 본 답 ----------
// [DT] ARCHITECTURE: 일을 마친 시각 = 쉬는 중일 때 마지막 답 시각, 없으면 상태가 바뀐 시각
test('일을 마친 시각은 쉬는 세션의 마지막 답 시각이고, 없으면 상태가 바뀐 시각이다', () => {
  const rows = [
    ['일하는 중이면 없다', { status: 'working', since: 500, reply: { ts: 400 } }, null],
    ['마지막 답 시각', { status: 'idle', since: 500, reply: { ts: 400 } }, 400],
    ['답 시각이 없으면 상태가 바뀐 시각', { status: 'idle', since: 500, reply: { text: '끝' } }, 500],
    ['답이 없으면 상태가 바뀐 시각', { status: 'idle', since: 500, reply: null }, 500],
    ['둘 다 없으면 없다', { status: 'idle' }, null],
  ];
  for (const [name, x, want] of rows) assert.equal(doneAt(x), want, name);
});

// [L1·EP][ST] README: lycao가 처음 본 세션은 본 것으로 친다. 그 뒤에 끝난 답만 안 본 답이다
test('안 본 답: 처음 보는 세션은 본 것으로, 그 뒤에 끝난 답만 답 기다림', () => {
  const seenFile = join(ROOT, 'sessions-seen.json');
  rmSync(seenFile, { force: true });
  // 처음 봄: 이미 끝나 있던 세션도 본 것으로 친다, 일하는 중인 세션도 지금 본 것
  let r = markUnseen([{ id: 'a', status: 'idle', reply: { ts: now - 5000 } }, { id: 'b', status: 'working', since: now - 100 }], {}, now);
  assert.deepEqual(r.list.map(x => x.unseen), [false, false]);
  assert.deepEqual(r.list.map(x => x.readAt), [now - 5000, null], '처음 본 세션의 지난 답은 방금 읽은 것이 아니다');
  assert.ok(r.changed);
  // b가 끝났다 → 답 기다림. 목록에서 빠진 세션(c)의 본 시각은 남는다
  r = markUnseen([{ id: 'a', status: 'idle', reply: { ts: now - 5000 } }, { id: 'b', status: 'idle', since: now + 3000 }], { ...r.seen, c: 1 }, now + 4000);
  assert.deepEqual(r.list.map(x => x.unseen), [false, true]);
  assert.deepEqual(Object.keys(r.seen).sort(), ['a', 'b', 'c']);
  // 열어 보면 내려간다
  markSessionSeen('b', now + 5000);
  const saved = JSON.parse(readFileSync(seenFile, 'utf8'));
  assert.equal(markUnseen([{ id: 'b', status: 'idle', since: now + 3000 }], saved, now + 6000).list[0].unseen, false);
  assert.equal(markUnseen([{ id: 'b', status: 'idle', since: now + 3000 }], saved, now + 6000).list[0].readAt, now + 5000, '읽은 시각을 같이 준다');
  // 안 읽음으로 되돌리면 그 답이 다시 안 본 답이 된다. 이미 안 본 답이면 그대로 둔다
  markSessionUnseen('b', now + 3000);
  const back = JSON.parse(readFileSync(seenFile, 'utf8'));
  assert.equal(markUnseen([{ id: 'b', status: 'idle', since: now + 3000 }], back, now + 6000).list[0].unseen, true);
  markSessionUnseen('b', now + 9000); markSessionUnseen('b', NaN);
  assert.deepEqual(JSON.parse(readFileSync(seenFile, 'utf8')), back);
});

// [L2·BV] 끝난 시각이 본 시각보다 "뒤"여야 안 본 답이다
test('끝난 시각이 본 시각과 같으면 본 것이고, 1ms라도 뒤면 안 본 답이다', () => {
  const at = done => markUnseen([{ id: 'a', status: 'idle', reply: { ts: done } }], { a: 5000 }, 9000).list[0].unseen;
  assert.deepEqual([at(4999), at(5000), at(5001)], [false, false, true]);
});

// [L3·Neg] 본 시각 표가 그대로면 바뀌었다고 하지 않는다 (5초마다 파일을 다시 쓰지 않게)
test('아는 세션뿐이고 닫힌 세션도 없으면 본 시각 표는 바뀌지 않는다', () => {
  const r = markUnseen([{ id: 'a', status: 'idle', since: 100 }, { id: 'b', status: 'working' }], { a: 50, b: 60 }, 9000);
  assert.equal(r.changed, false);
  assert.deepEqual(r.seen, { a: 50, b: 60 });
  assert.equal(markUnseen([{ id: 'a', status: 'idle', since: 100 }], { a: 50, b: 60 }, 9000).changed, false, '빠진 세션도 남겨 두므로 바뀌지 않는다');
});

// 2026-12-23: Orca를 다시 켜는 동안 세션이 모두 사라졌다 돌아와 안 읽은 답이 전부 "방금 읽음"이 됐다
test('세션이 모두 사라졌다 돌아와도 안 읽은 답은 안 읽은 채로, 읽은 답은 읽은 시각 그대로 남는다', () => {
  const list = () => [{ id: 'read', status: 'idle', since: 100, reply: { text: '답' } }, { id: 'new', status: 'idle', since: 900, reply: { text: '답' } }], seen = { read: 500, new: 500 };
  const off = markUnseen([], seen, 5000), on = markUnseen(list(), off.seen, 9000);
  assert.deepEqual(on.list.map(x => [x.unseen, x.readAt]), [[false, 500], [true, null]]);
  // 기록이 없는 세션은 답이 온 때 읽은 것으로 친다. Orca 채팅은 답 시각(reply.ts) 없이 상태가 바뀐 시각(since)만 준다
  assert.deepEqual(markUnseen(list(), {}, 9000).list.map(x => x.readAt), [100, 900]);
  // 빠진 세션이 끝없이 쌓이지는 않는다: 오래전에 본 것부터 버린다
  const many = markUnseen([], Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`s${i}`, i + 1])), 9000);
  assert.deepEqual([Object.keys(many.seen).length, 's0' in many.seen, many.changed], [500, false, true]);
});

// [L2·EP·invalid] 본 적 없는 세션, 깨진 파일은 본 시각 0
test('본 시각을 모르는 세션은 0이고, 깨진 파일도 0으로 읽는다', () => {
  const seenFile = join(ROOT, 'sessions-seen.json');
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(seenFile, JSON.stringify({ 'cc:known': 1234 }));
  assert.equal(sessionSeenAt('cc:known'), 1234);
  assert.equal(sessionSeenAt('cc:never'), 0);
  writeFileSync(seenFile, '{깨진 파일');
  assert.equal(sessionSeenAt('cc:known'), 0);
});

// [Inv] 본 시각은 뒤로 가지 않는다 (늦게 도착한 옛 요청이 안 본 답을 되살리지 않게)
test('본 시각은 더 이른 시각으로 내려가지 않는다', () => {
  const seenFile = join(ROOT, 'sessions-seen.json');
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(seenFile, JSON.stringify({ 'cc:other': 7 }));
  markSessionSeen('cc:mono', 5000);
  markSessionSeen('cc:mono', 3000);
  assert.equal(sessionSeenAt('cc:mono'), 5000);
  markSessionSeen('cc:mono', 5001);
  assert.deepEqual(JSON.parse(readFileSync(seenFile, 'utf8')), { 'cc:other': 7, 'cc:mono': 5001 }, '다른 세션의 본 시각은 그대로다');
});

// ---------- 숨긴 세션 ----------
const hiddenFile = join(ROOT, 'hidden-sessions.json');
// [L1·EP] ARCHITECTURE: 닫을 수 없는 외부 세션은 hideSession(<ROOT>/hidden-sessions.json)으로 숨긴다
test('외부 세션을 숨기고 다시 보이게 한다', () => {
  rmSync(hiddenFile, { force: true });
  assert.deepEqual(hiddenSessions(), []);
  assert.deepEqual(hideSession('orca-chat-1'), { ok: true });
  hideSession('cc:s-term');
  assert.deepEqual(hiddenSessions(), ['orca-chat-1', 'cc:s-term']);
  assert.deepEqual(JSON.parse(readFileSync(hiddenFile, 'utf8')), ['orca-chat-1', 'cc:s-term']);
  hideSession('orca-chat-1', false);
  assert.deepEqual(hiddenSessions(), ['cc:s-term']);
});

// [L3·Neg] 같은 세션을 두 번 숨겨도 한 번만 적힌다. 숨기지 않은 세션을 풀어도 그대로다
test('같은 세션을 두 번 숨겨도 하나만 남고, 숨기지 않은 세션을 풀어도 목록은 그대로다', () => {
  rmSync(hiddenFile, { force: true });
  hideSession('o1'); hideSession('o2'); hideSession('o1');
  assert.deepEqual(hiddenSessions(), ['o2', 'o1']);
  hideSession('없는-세션', false);
  assert.deepEqual(hiddenSessions(), ['o2', 'o1']);
});

// [L2·EP·invalid] 세션 ID가 없거나 글자가 아니면 거절하고 파일을 만들지 않는다 (원인별로 따로 본다)
for (const [name, id] of [['빈 글자', ''], ['undefined', undefined], ['숫자', 42], ['배열', ['o1']]]) {
  test(`숨길 세션 ID가 ${name}이면 거절하고 파일을 건드리지 않는다`, () => {
    rmSync(hiddenFile, { force: true });
    assert.throws(() => hideSession(id), koRe('err.noSessionId'));
    assert.equal(existsSync(hiddenFile), false);
  });
}

// [L2·EP·invalid] 깨졌거나 목록이 아닌 파일은 빈 목록으로 읽는다
test('숨김 파일이 깨졌거나 목록이 아니면 숨긴 세션이 없는 것으로 본다', () => {
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(hiddenFile, '[깨짐'); assert.deepEqual(hiddenSessions(), []);
  writeFileSync(hiddenFile, JSON.stringify({ o1: true })); assert.deepEqual(hiddenSessions(), []);
  hideSession('o9');
  assert.deepEqual(hiddenSessions(), ['o9'], '깨진 파일 위에서도 다시 숨길 수 있다');
});

// [L2·BV][Assumption] 구현은 숨긴 세션을 1000개까지만 들고, 넘으면 가장 오래된 것부터 버린다. 파일은 나만 읽게(0600) 쓴다
test('숨긴 세션은 1000개까지 들고 있고 파일은 나만 읽을 수 있다', () => {
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(hiddenFile, JSON.stringify(Array.from({ length: 999 }, (_, i) => `old-${i}`)));
  hideSession('new-1');
  assert.equal(hiddenSessions().length, 1000);
  assert.equal(hiddenSessions()[0], 'old-0');
  hideSession('new-2');
  const list = hiddenSessions();
  assert.deepEqual([list.length, list[0], list.at(-2), list.at(-1)], [1000, 'old-1', 'new-1', 'new-2']);
  rmSync(hiddenFile, { force: true });
  hideSession('o1');
  assert.equal(statSync(hiddenFile).mode & 0o777, 0o600);
});

// ---------- settleOrca ----------
const orcaTerm = o => ({ id: 'o-term', kind: 'terminal', agent: 'claude', status: 'working', state: 'working', pane: 'tab1:leaf1', since: 100, text: '**빌드 끝**\n자세히는 아래', reply: null, ...o });
const paneEnv = pane => async () => ['TERM=xterm', `ORCA_AGENT_PANE=${pane}`, 'LANG=ko_KR.UTF-8'];
// [L1·EP] ARCHITECTURE: Orca는 백그라운드 셸만 돌아도 working이라 한다. 그 칸의 Claude 상태가 shell·idle이면 쉬는 것으로 본다
test('Orca가 일하는 중이라 해도 그 칸의 Claude가 백그라운드 셸만 돌리면 쉬는 것으로 고친다', async () => {
  const orca = [orcaTerm()];
  await settleOrca(orca, [{ pid: 4242, state: 'shell', since: 900 }], paneEnv('tab1:leaf1'));
  assert.deepEqual(orca[0], orcaTerm({ status: 'idle', state: 'done', shell: true, since: 900, reply: { label: 'Claude', text: '빌드 끝' } }));
});

// [L1·EP] Claude가 그냥 쉬는 중(idle)이면 셸 표시 없이 쉬는 것으로 고친다
test('그 칸의 Claude가 쉬는 중이면 백그라운드 셸 표시 없이 쉬는 것으로 고친다', async () => {
  const orca = [orcaTerm({ text: '' })];
  await settleOrca(orca, [{ pid: 4242, state: 'idle' }], paneEnv('tab1:leaf1'));
  assert.deepEqual([orca[0].status, orca[0].state, orca[0].shell, orca[0].since, orca[0].reply], ['idle', 'done', false, 100, null], 'Claude 쪽 시각이 없으면 Orca의 시각을, 답이 없으면 미리보기 없음을 그대로 둔다');
});

// 백그라운드가 도는 Orca 채팅에 말을 보내면 진행 중 목록에서 잠깐 사라졌다 나타나던 문제 (Orca는 앞의 답을 비웠고 Claude의 상태는 아직 그대로다)
test('Orca가 앞의 답을 비운 순간에도 기록의 마지막 답을 보여 목록에서 빠지지 않는다', async () => {
  const orca = [orcaTerm({ text: '' })];
  await settleOrca(orca, [{ pid: 4242, state: 'shell', since: 90, reply: { label: 'Claude', text: '앞의 답', ts: 80 } }], paneEnv('tab1:leaf1'));
  assert.deepEqual([orca[0].reply, sessionWait(orca[0])], [{ label: 'Claude', text: '앞의 답' }, true]);
});

// [L1·EP] Orca 채팅은 칸 대신 세션 ID를 환경 변수로 준다. 백그라운드 명령을 켜 둔 채 답을 마친 채팅이 '답하는 중'으로 남아 보낸 말이 대기열에 묶이던 문제
test('Orca 채팅도 답을 마치고 백그라운드 셸만 돌리면 쉬는 것으로 고친다', async () => {
  const chat = () => orcaTerm({ id: 'chat-1', kind: 'chat', pane: 'structured-agent-session-chat-1:x' });
  const orca = [chat(), { ...chat(), id: 'chat-2', pane: null }];
  await settleOrca(orca, [{ pid: 4242, state: 'shell', since: 900 }], async () => ['TERM=xterm', 'ORCA_AGENT_SESSION_ID=chat-1', 'ORCA_STRUCTURED_SESSION=1']);
  assert.deepEqual(orca.map(a => [a.id, a.status, a.state, a.shell]), [['chat-1', 'idle', 'done', true], ['chat-2', 'working', 'working', undefined]]);
});

// 목록의 일하는 중인 줄에 시킨 말이 비어 있고, 압축하는 동안에도 일하는 중이라고 나오던 문제
test('일하는 중인 Orca 채팅에 그 Claude가 받은 말과 압축하는 중인지를 넘겨준다', async () => {
  const orca = [orcaTerm({ id: 'chat-1', kind: 'chat', pane: null })], reply = { label: null, text: '버그 고쳐 줘', ts: 5 };
  await settleOrca(orca, [{ pid: 4242, state: 'busy', status: 'working', reply, packing: 77 }], async () => ['ORCA_AGENT_SESSION_ID=chat-1']);
  assert.deepEqual([orca[0].status, orca[0].reply, orca[0].packing], ['working', reply, 77]);
});

// Claude가 띄운 Claude는 같은 환경 변수를 물려받는다. 그것이 쉰다고 채팅을 쉬는 것으로 보면 보낸 말이 대기열을 건너뛰어 Orca로 바로 간다
test('채팅의 Claude가 띄운 다른 Claude의 상태는 채팅의 상태로 읽지 않는다', async () => {
  const env = async () => ['ORCA_AGENT_SESSION_ID=chat-1'], table = new Map([[10, { ppid: 1 }], [11, { ppid: 10 }], [12, { ppid: 11 }], [20, { ppid: 1 }]]);
  const state = async (...claude) => { for (const list of [claude, [...claude].reverse()]) { const o = [orcaTerm({ id: 'chat-1', kind: 'chat', pane: null })]; await settleOrca(o, list, env, table); claude.got = [...claude.got ?? [], o[0].state]; } assert.equal(claude.got[0], claude.got[1], '목록 순서와 상관없다'); return claude.got[0]; };
  const main = s => ({ pid: 10, state: s }), child = s => ({ pid: 12, state: s }), orphan = s => ({ pid: 20, state: s });
  assert.equal(await state(main('busy'), child('idle')), 'working');
  assert.equal(await state(main('shell'), child('busy')), 'done', '띄운 것이 일해도 채팅은 답을 마쳤다');
  assert.equal(await state(main('busy'), orphan('idle')), 'working', '부모가 먼저 꺼져 이어진 곳을 모르는 것');
  assert.equal(await state(main('idle'), orphan('idle')), 'done');
});

// [L3·Neg][DT] 고치면 안 되는 경우: 조건마다 따로 본다
for (const [name, orcaOver, cc, pane] of [
  ['Claude도 일하는 중(busy)', {}, { pid: 4242, state: 'busy' }, 'tab1:leaf1'],
  ['Claude가 허락을 기다리는 중(waiting)', {}, { pid: 4242, state: 'waiting' }, 'tab1:leaf1'],
  ['쉬는 Claude가 다른 칸의 것', {}, { pid: 4242, state: 'shell' }, 'tab9:leaf9'],
  ['Orca 세션이 Claude가 아님', { agent: 'codex' }, { pid: 4242, state: 'shell' }, 'tab1:leaf1'],
  ['Orca가 허락을 기다린다고 함(blocked)', { state: 'blocked', status: 'idle' }, { pid: 4242, state: 'shell' }, 'tab1:leaf1'],
  ['Orca가 칸을 알려 주지 않음', { pane: null }, { pid: 4242, state: 'shell' }, 'tab1:leaf1'],
]) {
  test(`Orca 상태를 고치지 않는다: ${name}`, async () => {
    const orca = [orcaTerm(orcaOver)], before = structuredClone(orca);
    await settleOrca(orca, [cc], paneEnv(pane));
    assert.deepEqual(orca, before);
  });
}

// [L3·Neg] 고칠 후보가 없으면 프로세스 환경을 읽지 않는다 (5초마다 ps를 띄우지 않게). Orca가 꺼져 있어도(null) 던지지 않는다
test('일하는 Orca Claude나 쉬는 Claude가 없으면 프로세스 환경을 읽지 않는다', async () => {
  let asked = 0; const env = async () => { asked++; return []; };
  await settleOrca(null, [{ pid: 4242, state: 'shell' }], env);
  await settleOrca([orcaTerm({ status: 'idle', state: 'done' })], [{ pid: 4242, state: 'shell' }], env);
  await settleOrca([orcaTerm()], [{ pid: 4242, state: 'busy' }], env);
  assert.equal(asked, 0);
  await settleOrca([orcaTerm()], [{ pid: 4242, state: 'shell' }, { pid: 4343, state: 'idle' }], env);
  assert.equal(asked, 2, '쉬는 Claude마다 한 번씩만 읽는다');
});

// ---------- sessionOfMark ----------
// [L1·EP][L3·Neg] ARCHITECTURE: 서버 프로세스에 남은 표시(Claude 세션 ID, Orca 칸)로 그걸 켠 대화를 찾는다
test('서버에 남은 표시로 그걸 켠 대화를 찾는다', () => {
  const list = [{ id: 'o1', source: 'orca', kind: 'terminal', pane: 't1:a' }, { id: 'o2', source: 'orca', kind: 'chat', pane: 'c1:b' }, { id: 'tmux:%1', source: 'tmux', claudeId: 's1' }];
  const id = (mark, open = []) => sessionOfMark(mark, list, new Set(open))?.id ?? null;
  assert.equal(id({ claude: 's9', orca: 't1:a' }, ['s9']), 'o1');
  assert.equal(id({ claude: 'old', orca: 't1:a' }, ['s9']), null); // 같은 칸에서 새 대화를 시작했다
  assert.equal(id({ claude: 's8', orca: 'c1:b' }), 'o2');
  assert.equal(id({ claude: 's1', orca: null }), 'tmux:%1');
  assert.equal(id(null), null);
});

// [L3·Neg] Claude 세션 표시가 없는 서버(터미널에서 직접 켠 것)는 어느 대화에도 잇지 않는다
test('Claude 세션 표시가 없는 서버는 칸이 같아도 대화에 잇지 않는다', () => {
  const list = [{ id: 'o1', source: 'orca', kind: 'chat', pane: 'c1:b' }, { id: 'tmux:%1', source: 'tmux', claudeId: undefined }];
  assert.equal(sessionOfMark({ orca: 'c1:b' }, list, new Set()), null);
  assert.equal(sessionOfMark({ claude: '', orca: 'c1:b' }, list, new Set()), null);
  assert.equal(sessionOfMark(undefined, list, new Set()), null);
});
