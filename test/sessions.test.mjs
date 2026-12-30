// 열려 있는 Claude Code 세션 읽기 (lib/sessions.mjs).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-cc-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const { openSessions, lastTurns, claudeTranscript } = await import('../lib/sessions.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const sdir = join(tmp, 'claude', 'sessions');
// 테스트마다 세션 폴더를 비우고 시작한다 (앞 테스트가 남긴 세션에 기대지 않게)
const fresh = () => { rmSync(sdir, { recursive: true, force: true }); mkdirSync(sdir, { recursive: true }); };
// 세션 파일 이름은 아무래도 된다(안의 pid를 본다). 살아 있는 pid가 필요해서 이 테스트 프로세스의 pid를 쓴다
const session = (name, o) => writeFileSync(join(sdir, `${name}.json`), JSON.stringify({ pid: process.pid, kind: 'interactive', entrypoint: 'cli', status: 'idle', statusUpdatedAt: 1000, ...o }));
const line = (type, content, extra = {}) => JSON.stringify({ type, timestamp: '2026-12-10T08:00:00Z', message: { role: type, content }, ...extra });
const transcript = (cwd, id, lines) => { const pdir = join(tmp, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(pdir, { recursive: true }); const f = join(pdir, `${id}.jsonl`); writeFileSync(f, lines.join('\n') + '\n'); return f; };
const TALK = [
  line('user', '테스트 고쳐줘'),
  line('assistant', [{ type: 'thinking', thinking: '...' }]),
  line('assistant', [{ type: 'text', text: '하위 에이전트 말' }], { isSidechain: true }),
  line('user', [{ type: 'tool_result', content: 'ok' }]),
  line('assistant', [{ type: 'text', text: '고쳤어.\n둘째 줄' }]),
  line('user', '<command-name>/clear</command-name>'),
];

// [L1·EP][L3·Neg] 끝난 세션의 남은 파일과 헤드리스 호출은 열린 세션이 아니다
test('살아 있는 대화형 세션만, 끝부분에서 마지막 지시와 답을 읽는다', () => {
  fresh();
  const cwd = '/tmp/proj/my_app';
  transcript(cwd, 's1', [line('user', '아주 옛날 지시'), 'x'.repeat(300 * 1024), ...TALK]);
  session('live', { sessionId: 's1', cwd, entrypoint: 'orca' });
  session('dead', { pid: process.pid + 1e6, sessionId: 'dead', cwd }); // 끝난 프로세스
  session('headless', { pid: process.ppid, sessionId: 's2', cwd: '/tmp/other', kind: 'print' }); // 헤드리스 호출
  session('channel', { pid: process.ppid, sessionId: 's3', cwd: '/tmp/other', entrypoint: 'sdk-cli' }); // [Reg] lycao 채널이 켜 둔 claude -p. kind는 interactive로 적힌다

  const [s, ...rest] = openSessions();
  assert.equal(rest.length, 0);
  assert.deepEqual([s.projectName, s.where, s.status], ['my_app', 'Orca', 'idle']);
  assert.deepEqual([s.reply.label, s.reply.text], ['Claude', '고쳤어.']);
  assert.equal(s.reply.ts, Date.parse('2026-12-10T08:00:00Z'));
});

// [DT] 쉬는 세션은 마지막 답을, 일하는 세션은 마지막 지시를 보인다. /clear 같은 명령은 지시가 아니다
test('일하는 중인 세션은 마지막 답 대신 마지막 지시를 보인다', () => {
  fresh();
  const cwd = '/tmp/proj/my_app';
  transcript(cwd, 's1', TALK);
  session('live', { sessionId: 's1', cwd, status: 'busy' });
  assert.deepEqual([openSessions()[0].status, openSessions()[0].reply.text], ['working', '테스트 고쳐줘']);
  assert.equal(openSessions()[0].reply.label, null);
});

// [L2·BV] ARCHITECTURE: 마지막 답은 기록의 끝부분 512KB만 읽는다 → 그보다 앞에 있는 지시는 읽지 않는다
test('기록의 끝 512KB보다 앞에 있는 지시는 읽지 않는다', () => {
  fresh();
  const tool = line('user', [{ type: 'tool_result', content: 'x'.repeat(10_000) }]); // 한 줄 약 10KB
  const far = '/tmp/proj/far', near = '/tmp/proj/near';
  transcript(far, 'far', [line('user', '아주 옛날 지시'), ...Array(70).fill(tool)]); // 지시 뒤에 약 700KB
  transcript(near, 'near', [line('user', '아주 옛날 지시'), ...Array(30).fill(tool)]); // 지시 뒤에 약 300KB
  session('far', { sessionId: 'far', cwd: far, status: 'busy', statusUpdatedAt: 2 });
  session('near', { sessionId: 'near', cwd: near, status: 'busy', statusUpdatedAt: 1 });
  const [a, b] = openSessions();
  assert.deepEqual([a.id, a.reply ?? null], ['far', null]);
  assert.deepEqual([b.id, b.reply.text], ['near', '아주 옛날 지시']);
});

// [L2·EP·invalid] Claude를 안 쓰는 기기(세션 폴더 없음), 깨진 파일, 폴더를 모르는 세션, 다른 파일
test('세션 폴더가 없으면 빈 목록이다', () => {
  rmSync(sdir, { recursive: true, force: true });
  assert.deepEqual(openSessions(), []);
  assert.equal(claudeTranscript({ id: 's1' }), null);
});
test('깨진 세션 파일, 작업 폴더가 없는 세션, json이 아닌 파일은 건너뛴다', () => {
  fresh();
  writeFileSync(join(sdir, 'broken.json'), '{"pid": 1, "kind": "interac');
  writeFileSync(join(sdir, 'notes.txt'), JSON.stringify({ pid: process.pid, kind: 'interactive', cwd: '/tmp/proj/txt', sessionId: 'txt' }));
  session('no-cwd', { sessionId: 'no-cwd' });
  session('ok', { sessionId: 'ok', cwd: '/tmp/proj/ok' });
  assert.deepEqual(openSessions().map(s => s.id), ['ok']);
});

// [L2·EP] 방금 켜서 아직 기록 파일이 없는 세션도 목록에 나온다 (마지막 말만 없다)
test('기록 파일이 아직 없는 세션은 마지막 말 없이 나온다', () => {
  fresh();
  session('new', { sessionId: 'brand-new', cwd: '/tmp/proj/new-app', name: '새 대화' });
  const [s] = openSessions();
  assert.deepEqual([s.id, s.name, s.status, s.reply ?? null, s.pid, s.cwd, s.project, s.projectName], ['brand-new', '새 대화', 'idle', null, process.pid, '/tmp/proj/new-app', '/tmp/proj/new-app', 'new-app']);
});

// [DT] 켠 곳: Orca가 띄운 것은 Orca, 터미널에서 켠 것(cli)은 터미널, 그 밖은 Claude가 적은 그대로
test('켠 곳은 Claude가 적은 entrypoint로 가린다', () => {
  for (const [entrypoint, where] of [['orca', 'Orca'], ['cli', ko('src.terminal')], ['sdk-ts', 'sdk-ts'], [undefined, null]]) {
    fresh();
    session('s', { sessionId: 's', cwd: '/tmp/proj/w', entrypoint });
    const [s] = openSessions();
    assert.deepEqual([s.where, s.entrypoint], [where, entrypoint ?? null], `entrypoint ${entrypoint}`);
  }
});

// [DT] 상태: busy만 일하는 중이다. 백그라운드 셸(shell)·허락 대기(waiting)는 쉬는 중으로 치되 상태 이름을 그대로 싣는다 (대기열·지켜보기가 이 값으로 가린다)
test('busy만 일하는 중이고, 그 밖의 상태는 쉬는 중으로 읽되 상태 이름을 그대로 싣는다', () => {
  for (const [status, want] of [['busy', ['working', 'busy']], ['idle', ['idle', 'idle']], ['shell', ['idle', 'shell']], ['waiting', ['idle', 'waiting']], [undefined, ['idle', null]]]) {
    fresh();
    session('s', { sessionId: 's', cwd: '/tmp/proj/st', status });
    const [s] = openSessions();
    assert.deepEqual([s.status, s.state], want, `status ${status}`);
  }
});

// [Prio] 상태가 바뀐 시각이 먼저, 없으면 갱신 시각, 둘 다 없으면 없다
test('바뀐 시각은 상태가 바뀐 시각, 없으면 갱신 시각을 쓴다', () => {
  for (const [name, o, want] of [['둘 다 있음', { statusUpdatedAt: 500, updatedAt: 900 }, 500], ['갱신 시각만', { statusUpdatedAt: undefined, updatedAt: 900 }, 900], ['둘 다 없음', { statusUpdatedAt: undefined }, null]]) {
    fresh();
    session('s', { sessionId: 's', cwd: '/tmp/proj/since', ...o });
    assert.equal(openSessions()[0].since, want, name);
  }
});

// [Inv] 목록은 일하는 중 먼저, 그 안에서는 최근에 바뀐 순
test('목록은 일하는 중 먼저, 그다음 최근에 바뀐 순이다', () => {
  fresh();
  session('a', { sessionId: 'idle-old', cwd: '/tmp/proj/a', statusUpdatedAt: 100 });
  session('b', { sessionId: 'busy-old', cwd: '/tmp/proj/b', status: 'busy', statusUpdatedAt: 50 });
  session('c', { sessionId: 'idle-new', cwd: '/tmp/proj/c', statusUpdatedAt: 900 });
  session('d', { sessionId: 'busy-new', cwd: '/tmp/proj/d', status: 'busy', statusUpdatedAt: 700 });
  assert.deepEqual(openSessions().map(s => s.id), ['busy-new', 'busy-old', 'idle-new', 'idle-old']);
});

// [L1·EP][L2·EP] 마지막 지시와 답은 미리보기 한 줄(첫 줄, 굵게·코드 표시 없이)과 시각이다
test('기록 끝에서 마지막 지시와 마지막 답을 한 줄씩 읽는다', () => {
  const f = transcript('/tmp/proj/last', 'last', [line('user', '로그인 고쳐줘\n자세한 건 이슈 참고'), line('assistant', [{ type: 'text', text: '## **끝났습니다**\n`auth.ts`를 고쳤어요' }]), line('user', '<command-name>/compact</command-name>')]);
  const ts = Date.parse('2026-12-10T08:00:00Z');
  assert.deepEqual(lastTurns(f), { user: { text: '로그인 고쳐줘', ts }, reply: { text: '끝났습니다', ts } });
  const empty = transcript('/tmp/proj/last', 'only-tools', [line('user', [{ type: 'tool_result', content: 'ok' }])]);
  assert.deepEqual(lastTurns(empty), { user: undefined, reply: undefined });
  assert.deepEqual(lastTurns(join(tmp, '없는-기록.jsonl')), { user: undefined, reply: undefined });
});

// [L1·EP][L2·EP·invalid] 열린 세션의 기록 파일은 pid나 세션 ID로 찾는다. 기록이 없거나 모르는 세션은 없다
test('열린 세션의 기록 파일을 pid나 세션 ID로 찾는다', () => {
  fresh();
  const f = transcript('/tmp/proj/find', 'has-file', TALK);
  session('with', { sessionId: 'has-file', cwd: '/tmp/proj/find' });
  session('without', { pid: process.ppid, sessionId: 'no-file', cwd: '/tmp/proj/find' });
  assert.equal(claudeTranscript({ id: 'has-file' }), f);
  assert.equal(claudeTranscript({ pid: process.pid }), f);
  assert.equal(claudeTranscript({ id: 'no-file' }), null, '기록 파일이 아직 없다');
  assert.equal(claudeTranscript({ id: '모르는-세션' }), null);
  assert.equal(claudeTranscript({ pid: 2 ** 22 + 7 }), null);
  assert.equal(claudeTranscript({}), null);
});
