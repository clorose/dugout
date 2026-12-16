// 열린 세션: tmux 칸 읽기·보내기·띄우기(가짜 tmux 명령)와 세 출처 합치기.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-live-'));
process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const LOG = join(tmp, 'calls.jsonl'), FAKE = join(tmp, 'tmux');
// 받은 인자(와 붙여 넣은 글)를 기록하고, 명령마다 정해 둔 출력을 낸다
writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2);
let input = ''; if (a[0] === 'load-buffer') input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(input ? [...a, input] : a) + '\\n');
if (a[0] === '-V') console.log('tmux 3.8');
else if (a[0] === 'list-panes') console.log(['%1\\twork\\t100\\t/tmp/p/my-app\\tt', '%2\\tdugout-codex-x\\t200\\t/tmp/p/api\\tt', '%3\\tshell\\t300\\t/tmp/p/x\\tt'].join('\\n'));
else if (a[0] === 'capture-pane') console.log('╭────╮\\n│ 테스트 5개 통과했어 │\\n╰────╯\\n› \\n  ? for shortcuts');
else if (a[0] === 'new-session') console.log('%9');
`);
chmodSync(FAKE, 0o755);
process.env.DUGOUT_TMUX = FAKE;
const { tmuxPanes, agentOf, screenLine, sendText, sendKey, startSession, capture } = await import('../lib/tmux.mjs');
const { mergeSessions, hostOf, sessionOfMark } = await import('../lib/live.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const calls = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];

// 프로세스 표: 칸 %1(셸 100 → claude 101), 칸 %2(셸 200 → node 201 → codex), 칸 %3(셸만), Orca 안의 claude 401
const table = new Map([
  [100, { ppid: 50, args: '-zsh' }], [101, { ppid: 100, args: '/Users/u/.local/share/claude/versions/2.1.346' }],
  [200, { ppid: 50, args: '-zsh' }], [201, { ppid: 200, args: 'node /opt/homebrew/bin/codex' }],
  [300, { ppid: 50, args: '-zsh' }], [50, { ppid: 1, args: 'tmux new-session -d -s work' }],
  [400, { ppid: 1, args: '/Applications/Orca.app/Contents/MacOS/Orca' }], [401, { ppid: 400, args: 'claude' }],
  [500, { ppid: 1, args: 'login' }], [501, { ppid: 500, args: 'claude' }],
]);

test('칸 안의 AI CLI를 찾는다 (셸만 있는 칸은 뺀다)', async () => {
  assert.equal(agentOf('node /x/bin/codex --yolo'), 'codex');
  assert.equal(agentOf('/Users/u/.local/share/claude/versions/2.1.346'), 'claude');
  assert.equal(agentOf('vim notes.md'), null);
  assert.equal(agentOf('opencode run -m zai-coding-plan/glm-5.4'), 'glm');
  const panes = await tmuxPanes(table);
  assert.deepEqual(panes.map(p => [p.paneId, p.agent, p.agentPid]), [['%1', 'claude', 101], ['%2', 'codex', 201]]);
  assert.equal(hostOf(401, table), 'orca');
  assert.equal(hostOf(101, table), 'tmux');
  assert.equal(hostOf(501, table), null);
});

test('화면 미리보기는 테두리·입력칸을 건너뛴 마지막 글 줄', async () => {
  assert.equal(screenLine(await capture('%2')), '테스트 5개 통과했어');
  // OpenCode: 위쪽 탭 줄, 모델 줄, 오른쪽 옆 칸, 아래 경로 줄은 건너뛴다
  const oc = [' • 숫자 6만 답하기     • 숫자 9만 답하기     +', '  ┃  숫자 9만 답해', '     9                                    1% used',
    '     Build · GLM-5.4 · 10.0s · 266.7 tok/s', '  ┃', '  ┃  Build · GLM-5.4 Z.AI Coding Plan', '  ╹▀▀▀▀', '  ~/dugout-tmux-test            12.3K (1%)  ctrl+p commands'].join('\n');
  assert.equal(screenLine(oc), '9');
});

test('보내기는 붙여 넣기 + Enter, 키는 정해 둔 것만, 띄우기는 백그라운드 세션', async () => {
  rmSync(LOG, { force: true });
  await sendText('%2', ' 첫 줄\n둘째 줄 ');
  await sendKey('%1', 'Down');
  await assert.rejects(sendKey('%1', 'C-c'), /보낼 수 없는 키/);
  await assert.rejects(sendText('%1', '  '), /보낼 글이 없습니다/);
  const r = await startSession({ cli: 'claude', cwd: '/tmp/p/my-app', text: "it's 테스트" });
  assert.equal(r.id, 'tmux:%9');
  await assert.rejects(startSession({ cli: 'cursor', cwd: '/tmp' }), /띄울 수 없는 CLI/);
  await startSession({ cli: 'opencode', cwd: '/tmp/p/x', text: '안녕' });
  const c = calls();
  const buf = c[0][2];
  assert.match(buf, /^dugout-send-[0-9a-f]{12}$/); // 보낼 때마다 다른 버퍼 (동시에 보내도 섞이지 않게)
  assert.deepEqual(c[0], ['load-buffer', '-b', buf, '-', '첫 줄\n둘째 줄']);
  assert.deepEqual(c[1], ['paste-buffer', '-p', '-d', '-b', buf, '-t', '%2']);
  assert.deepEqual(c[2], ['send-keys', '-t', '%2', 'Enter']);
  assert.deepEqual(c[3], ['send-keys', '-t', '%1', 'Down']);
  const ns = c.find(x => x[0] === 'new-session');
  assert.equal(ns.at(-1), `'claude' 'it'\\''s 테스트'`, '첫 메시지를 셸에 안전하게 넘긴다');
  assert.ok(ns.includes('-d') && ns.includes('/tmp/p/my-app'));
  // OpenCode는 첫 메시지를 --prompt 뒤에 넘긴다
  assert.equal(c.filter(x => x[0] === 'new-session').at(-1).at(-1), `'opencode' '--prompt' '안녕'`);
});

test('세 출처를 합친다: 같은 세션은 답장할 수 있는 쪽 하나만', () => {
  const now = 1_000_000;
  const claude = [
    { pid: 101, id: 's-tmux', name: '랭킹 고치기', entrypoint: 'cli', cwd: '/tmp/p/my-app', status: 'working', since: now - 5000, reply: { label: '지시', text: '고쳐줘' } },
    { pid: 401, id: 's-orca', name: 'Orca 안', entrypoint: 'cli', cwd: '/tmp/p/x', status: 'idle', since: now - 9000, reply: null },
    { pid: 501, id: 's-term', name: '그냥 터미널', entrypoint: 'cli', cwd: '/tmp/p/y', status: 'idle', since: now - 1000, reply: { label: 'Claude', text: '끝' } },
  ];
  const panes = [
    { paneId: '%1', session: 'work', cwd: '/tmp/p/my-app', agent: 'claude', agentPid: 101 },
    { paneId: '%2', session: 'dugout-codex-x', cwd: '/tmp/p/api', agent: 'codex', agentPid: 201, screen: '› \n테스트 통과' },
  ];
  const orca = [{ id: 'o1', kind: 'chat', agent: 'claude', title: 'Orca 채팅', projectName: 'z', status: 'idle', since: now - 2000, text: '전문', pane: 'p' }];
  const list = mergeSessions({ orca, panes, claude, table, now });
  const by = Object.fromEntries(list.map(x => [x.id, x]));
  assert.deepEqual(list.map(x => x.id).sort(), ['cc:s-term', 'o1', 'tmux:%1', 'tmux:%2']);
  assert.deepEqual([by['tmux:%1'].title, by['tmux:%1'].status, by['tmux:%1'].canReply], ['랭킹 고치기', 'working', true]);
  assert.deepEqual([by['tmux:%2'].title, by['tmux:%2'].agent, by['tmux:%2'].reply.text], ['Codex 세션', 'codex', '테스트 통과']);
  assert.equal(by['cc:s-term'].canReply, false);
  assert.equal(by.o1.text, undefined, '목록에는 전문을 싣지 않는다');
  assert.equal(list[0].id, 'tmux:%1', '일하는 중 먼저');
  // Orca가 꺼져 있으면 Orca 안의 Claude도 보기만으로 보인다
  assert.ok(mergeSessions({ orca: null, panes: [], claude, table, now }).some(x => x.id === 'cc:s-orca'));
});

test('안 본 답: 처음 보는 세션은 본 것으로, 그 뒤에 끝난 답만 답 기다림', async () => {
  const { markUnseen, markSessionSeen } = await import('../lib/live.mjs');
  const now = 1_000_000;
  // 처음 봄: 이미 끝나 있던 세션도 본 것으로 친다, 일하는 중인 세션도 지금 본 것
  let r = markUnseen([{ id: 'a', status: 'idle', reply: { ts: now - 5000 } }, { id: 'b', status: 'working', since: now - 100 }], {}, now);
  assert.deepEqual(r.list.map(x => x.unseen), [false, false]);
  assert.ok(r.changed);
  // b가 끝났다 → 답 기다림. 닫힌 세션(c)은 표에서 빠진다
  r = markUnseen([{ id: 'a', status: 'idle', reply: { ts: now - 5000 } }, { id: 'b', status: 'idle', since: now + 3000 }], { ...r.seen, c: 1 }, now + 4000);
  assert.deepEqual(r.list.map(x => x.unseen), [false, true]);
  assert.deepEqual(Object.keys(r.seen).sort(), ['a', 'b']);
  // 열어 보면 내려간다
  markSessionSeen('b', now + 5000);
  const saved = JSON.parse(readFileSync(join(process.env.DUGOUT_ROOT, 'sessions-seen.json'), 'utf8'));
  assert.equal(markUnseen([{ id: 'b', status: 'idle', since: now + 3000 }], saved, now + 6000).list[0].unseen, false);
});

test('서버에 남은 표시로 그걸 켠 대화를 찾는다', () => {
  const list = [{ id: 'o1', source: 'orca', kind: 'terminal', pane: 't1:a' }, { id: 'o2', source: 'orca', kind: 'chat', pane: 'c1:b' }, { id: 'tmux:%1', source: 'tmux', claudeId: 's1' }];
  const id = (mark, open = []) => sessionOfMark(mark, list, new Set(open))?.id ?? null;
  assert.equal(id({ claude: 's9', orca: 't1:a' }, ['s9']), 'o1');
  assert.equal(id({ claude: 'old', orca: 't1:a' }, ['s9']), null); // 같은 칸에서 새 대화를 시작했다
  assert.equal(id({ claude: 's8', orca: 'c1:b' }), 'o2');
  assert.equal(id({ claude: 's1', orca: null }), 'tmux:%1');
  assert.equal(id(null), null);
});
