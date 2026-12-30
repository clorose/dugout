// 허들: 프로젝트별 상황, 번호로 나누기, 열린 세션으로 보내기, 정리 저장.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-hq-')));
Object.assign(process.env, { HOME: tmp, // 레포는 홈 안에서만 찾는다
  LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_LSOF: '/nonexistent', DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_PROJECTS: join(tmp, 'dev'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const repo = n => { const p = join(tmp, 'dev', n); mkdirSync(p, { recursive: true }); writeFileSync(join(p, 'a'), '1'); for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'i']]) execFileSync('git', ['-C', p, ...a]); return p; };
repo('app'); repo('api'); repo('my-blog');
const { situation, askOf, byTarget, headquarters, asking } = await import('../lib/hq.mjs');
const { ROOT, createRoom, appendHistory, loadHistory } = await import('../lib/room.mjs');
const { roomInfo } = await import('../lib/dashboard.mjs');
const { setTag } = await import('../lib/tags.mjs');
const { plan, dispatch, parseNumbers, splitNumbers } = await import('../lib/dispatch.mjs');
const { briefing, savedLines } = await import('../lib/briefing.mjs');
const { saveAlias } = await import('../lib/aliases.mjs');
const { letterOf, numberTalks, numbers } = await import('../lib/numbers.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const never = () => assert.fail('AI를 부르면 안 된다');
const now = Date.now(), s = (id, projectName, o = {}) => ({ id, projectName, title: id, agent: 'claude', source: 'orca', status: 'idle', state: 'done', since: now - 1000, canReply: true, reply: { text: `${id} 답` }, ...o });

test('번호는 프로젝트 순서의 자리고, 조용한 프로젝트가 있어도 그대로다', () => {
  const sessions = [s('a1', 'app', { unseen: true }), s('a2', 'app', { since: now - 5000 }), s('p', 'api', { state: 'blocked', status: 'idle' }), s('w', 'my-blog', { status: 'working', state: 'working' }), s('x', null, { unseen: true })];
  const asks = new Map([[`a2 ${now - 5000}`, 'SQLite로 할까?']]);
  const rows = situation({ rooms: [], sessions, servers: [{ project: 'my-blog', ports: [3000] }], order: ['my-blog', 'quiet', 'app', 'api'], asks, lines: {}, now });
  assert.deepEqual(rows.map(r => [r.n, r.name, r.talks.map(t => t.id)]), [[1, 'my-blog', ['w']], [2, 'quiet', []], [3, 'app', ['a2', 'a1']], [4, 'api', ['p']], [null, null, ['x']]]);
  assert.equal(rows[2].target.id, 'a2', '더 최근 대화가 있어도 묻고 있는 대화가 먼저다');
  assert.equal(rows[2].talks[0].line, 'SQLite로 할까?'); assert.equal(rows[2].talks[1].line, 'a1 답');
  assert.ok(rows[3].talks[0].ask, '허락을 기다리는 것도 나에게 묻는 것이다'); assert.deepEqual(rows[0].servers, [3000]);
  // 읽었어도, 오래됐어도 입력 대기면 남는다 (보관은 서버가 빼서 준다). 저장된 정리는 그 답일 때만 쓴다
  const old = (o, lines) => situation({ rooms: [], sessions: [s('a', 'app', o)], order: ['app'], asks: new Map([['a 5', '할까?']]), lines, now })[0].talks;
  assert.equal(old({ since: 5 }, {}).length, 1); assert.equal(old({ since: 5, archived: 'auto' }, {}).length, 0); assert.equal(old({ since: 5, unseen: true }, {}).length, 1);
  assert.equal(old({ since: 5, unseen: true }, { a: { at: 5, line: '정리', ask: false, draft: '응' } })[0].line, '정리');
  assert.equal(old({ since: 6, unseen: true }, { a: { at: 5, line: '정리' } })[0].line, 'a 답');
});

test('채팅 번호는 순서가 바뀌거나 다른 채팅이 닫혀도 그대로다. 새 채팅은 빈 번호를, 닫힌 채팅의 번호는 하루 뒤에야 받는다', () => {
  const at = (ids, t) => [...numberTalks(ids, t).values()], DAY = 864e5; rmSync(join(ROOT, 'numbers.json'), { force: true });
  assert.deepEqual(at(['a', 'b', 'c'], 1), [1, 2, 3]); assert.deepEqual(at(['c', 'new', 'a'], 2), [3, 4, 1]);
  assert.deepEqual(at(['a', 'c', 'new', 'late'], DAY), [1, 3, 4, 5]); assert.deepEqual(at(['b', 'a', 'c', 'new', 'late'], DAY), [2, 1, 3, 4, 5], '하루 안에 돌아오면 쓰던 번호다');
  at(['a', 'c', 'new', 'late'], DAY + 1); assert.deepEqual(at(['a', 'c', 'new', 'late', 'x'], 3 * DAY), [1, 3, 4, 5, 2]); assert.equal(numbers().get('x'), 2);
  assert.equal(statSync(join(ROOT, 'numbers.json')).mode & 0o777, 0o600); assert.deepEqual([1, 26, 27, 52, 53].map(letterOf), ['A', 'Z', 'AA', 'AZ', 'BA']);
});

test('답 끝의 질문만 찾는다', () => {
  assert.equal(askOf('다 했어.\n\n**이 브랜치를 지금 main에 머지할까?**'), '이 브랜치를 지금 main에 머지할까?');
  assert.equal(askOf('- A안과 B안이 있어.\n어느 쪽이야?'), 'A안과 B안이 있어. 어느 쪽이야?');
  assert.equal(askOf('- 왜 그랬을까?\n이유는 이래.\n하나.\n둘.\n끝.'), null);
  assert.equal(askOf('끝.\n```\na ? b\nwhat?\n```'), null); assert.equal(askOf(''), null);
});

test('번호로 나눈다', () => {
  const p = t => parseNumbers(t)?.map(x => [x.no, x.text]);
  assert.deepEqual(p('3/ 커밋해 1/ 테스트 돌려'), [[3, '커밋해'], [1, '테스트 돌려']]);
  assert.deepEqual(p('2/커밋해\n7) 1/2만 고쳐'), [[2, '커밋해'], [7, '1/2만 고쳐']]);
  assert.deepEqual(p('1, 3/ 보고해'), [[1, '보고해'], [3, '보고해']]);
  assert.equal(p('app 커밋해 2/ 테스트'), undefined); assert.deepEqual(p('4/ '), []);
});

test('번호로 지시하면 AI 없이 그 채팅으로, 글자로 지시하면 그 프로젝트의 새 채팅으로 간다', async () => {
  const sessions = [s('a1', 'app'), s('a2', 'app', { since: now - 9000 }), s('ro', 'api', { canReply: false })];
  const rows = [{ n: 1, name: 'app' }, { n: 2, name: 'api' }, { n: 3, name: 'my-blog' }]; rmSync(join(ROOT, 'numbers.json')); numberTalks(['a2', 'a1', 'ro']);
  const r = await plan('1/ 커밋해 B/ 테스트 돌려 9/ 뭐 C/ app은 보고해', { ai: never, sessions, rows });
  assert.deepEqual(r.items.map(i => [i.name, i.text, i.merge, i.target?.id ?? null, !!i.error]), [['app', '커밋해', false, 'a2', false], ['api', '테스트 돌려', false, null, false], [null, '뭐', false, null, true], ['app', '보고해', false, 'a1', false]]);
  assert.match(r.items[2].error, koRe('plan.noTalkNumber', { n: '9' }));
  assert.deepEqual(r.projects.find(p => p.name === 'app').options.map(o => o.id), ['a1', 'a2']);
  // 별칭으로 불러도 된다. 머지할 작업이 없으면 "머지해"는 열린 대화에 하는 말이다
  saveAlias('블로그', join(tmp, 'dev', 'my-blog'));
  const q = await plan('1/ 블로그 글 다듬어 1/ 머지해 B/ 머지해', { ai: never, sessions, rows });
  assert.deepEqual(q.items.map(i => [i.name, i.text, i.merge, i.error]), [['my-blog', '글 다듬어', false, null], ['app', '머지해', false, null], ['api', '머지해', true, ko('plan.noMerge')]]);

  const sent = [], d = await dispatch([r.items[0], { ...r.items[3], target: { kind: 'session', id: 'gone', title: '닫힘' } }], { send: never, sendSession: async (id, t) => { if (id === 'gone') throw new Error('닫혔을 수 있습니다.'); sent.push([id, t]); return { queued: true }; } });
  assert.deepEqual(sent, [['a2', '커밋해']]); assert.deepEqual(d.results.map(x => x.ok), [true, false], '닫힌 대화 대신 새 작업 방을 열지 않는다');
  assert.match(d.results[0].text, koRe('plan.sentQueued'));
});

test('번호 없는 지시는 맨 위에 쓰고, AI가 화면의 대화를 읽고 받을 곳을 골라 둔다', async () => {
  assert.deepEqual(splitNumbers('커밋 내용 확인하고 답해\n1/ 테스트 돌려\n이어서\n3/ 커밋'), { head: '커밋 내용 확인하고 답해', parts: [{ no: 1, text: '테스트 돌려\n이어서' }, { no: 3, text: '커밋' }] });
  assert.equal(splitNumbers('버전 3/ 정도로 올려'), null, '줄 맨 앞이 아닌 3/은 번호가 아니다');
  assert.equal(parseNumbers('맨 위\n1/ 커밋'), null);
  const sessions = [s('a1', 'app', { reply: { text: '커밋할까요?' } }), s('b1', 'api')];
  rmSync(join(ROOT, 'numbers.json')); numberTalks(['a1', 'b1']); const rows = [{ n: 1, name: 'app', target: { id: 'a1' }, talks: [{ id: 'a1', title: '로그인', line: '커밋할까요?' }] }, { n: 2, name: 'api', target: { id: 'b1' }, talks: [{ id: 'b1', title: '문서', line: '문서 고쳤어' }] }];
  let seen = '';
  const ai = async p => { seen = p; return JSON.stringify([{ said: null, path: null, candidates: [], text: '커밋 내용 확인하고 답해', merge: false, talk: 'a1', why: '마지막 말이 커밋할지 묻고 있음' }]); };
  const r = await plan('커밋 내용 확인하고 답해\n2/ 테스트 돌려', { ai, sessions, rows });
  assert.match(seen, /a1 · app · 로그인 · 커밋할까요\?/, 'AI는 화면의 대화를 읽는다');
  assert.doesNotMatch(seen, /테스트 돌려/, '번호 붙은 줄은 AI에게 넘기지 않는다');
  assert.deepEqual(r.items.map(i => [i.name, i.text, i.target?.id, !!i.guess, i.why ?? null]), [['app', '커밋 내용 확인하고 답해', 'a1', true, '마지막 말이 커밋할지 묻고 있음'], ['api', '테스트 돌려', 'b1', false, null]]);
  // AI도 근거가 없으면 지금처럼 골라 달라고 한다
  const q = await plan('뭔가 해', { ai: async () => '[{"said":null,"path":null,"candidates":[],"text":"뭔가 해","merge":false,"talk":null,"why":null}]', sessions, rows });
  assert.equal(q.items[0].path, null); assert.match(q.items[0].error, koRe('plan.which'));
});

test('정리는 저장해 두고 답이 바뀐 대화만 다시 AI에게 맡긴다', async () => {
  const mk = (id, text) => s(id, 'app', { unseen: true, reply: { text } });
  const asked = [], ai = async p => { asked.push(p); return JSON.stringify({ items: [{ n: 1, line: `정리${asked.length}`, ask: true, draft: '응' }] }); };
  const run = sessions => briefing({ ai, save: true, rooms: [], sessions });
  await run([mk('k1', '하나')]); await run([mk('k1', '하나')]); assert.equal(asked.length, 1);
  const b = await run([mk('k1', '하나'), mk('k2', '둘')]); assert.equal(asked.length, 2); assert.doesNotMatch(asked[1], /\n하나\n/);
  assert.deepEqual(b.items.map(x => [x.id, x.line]), [['k1', '정리1'], ['k2', '정리2']]);
  await run([mk('k1', '바뀐 답')]); assert.equal(savedLines().k1.line, '정리3');
  const f = join(tmp, 'root', 'brief.json'); assert.equal(statSync(f).mode & 0o777, 0o600); assert.doesNotMatch(JSON.stringify(savedLines()), /바뀐 답/);
});

// ---------- 답 끝의 질문: 경계 ----------
const Q = '이 브랜치를 지금 main에 머지할까요?'; // 20자가 넘어 앞줄 없이도 뜻이 통하는 질문

test('질문 뒤에 덧붙인 말이 두 줄까지면 질문으로 찾고, 세 줄이면 끝난 답으로 본다', () => {
  // [L2·BV] README "물어봄(답이 질문으로 끝남)". [Assumption] 끝에서 세 줄까지 본다
  assert.equal(askOf(`작업을 마쳤습니다.\n${Q}`), Q);
  assert.equal(askOf(`${Q}\n참고로 테스트는 통과했습니다.\n린트 경고도 없습니다.`), Q);
  assert.equal(askOf(`${Q}\n참고로 테스트는 통과했습니다.\n린트 경고도 없습니다.\n문서도 고쳤습니다.`), null);
  assert.equal(askOf(`${Q}\n\n참고로 테스트는 통과했습니다.\n\n\n린트 경고도 없습니다.\n`), Q, '빈 줄은 세지 않는다');
});

test('물음표 뒤에 닫는 기호가 붙거나 전각 물음표여도 질문이고, 줄 가운데의 물음표는 질문이 아니다', async t => {
  // [L2·EP]
  for (const line of ['이대로 배포 준비를 진행해도 괜찮을까요？', '(이대로 계속 진행해도 정말 괜찮을까요?)', '"이 방향으로 계속 진행해도 괜찮을까요?"', '이 방향으로 계속 진행해도 괜찮을까요?]']) await t.test(line, () => assert.equal(askOf(`끝났습니다.\n${line}`), line));
  for (const line of ['왜 실패했을까? 원인은 캐시였습니다.', '진행할까요? 아니면 기다릴까요? 일단 기다리겠습니다.', '물음표(?)를 지웠습니다.']) await t.test(`질문 아님: ${line}`, () => assert.equal(askOf(`끝났습니다.\n${line}`), null));
});

test('목록·제목 기호와 굵게·코드 표시는 떼고 질문만 준다', () => {
  // [L1·EP]
  assert.equal(askOf('끝.\n- 이 방향으로 계속 진행해도 괜찮을까요?'), '이 방향으로 계속 진행해도 괜찮을까요?');
  assert.equal(askOf('끝.\n## 다음 단계로 바로 넘어가도 괜찮을까요?'), '다음 단계로 바로 넘어가도 괜찮을까요?');
  assert.equal(askOf('끝.\n1. `main`에 **바로** 머지해도 정말 괜찮을까요?'), 'main에 바로 머지해도 정말 괜찮을까요?');
});

test('20자가 안 되는 질문에는 앞줄을 붙이고, 20자부터는 질문만 준다', () => {
  // [L2·BV][Assumption] 경계 길이는 문서에 없다
  const q19 = '가'.repeat(18) + '?', q20 = '가'.repeat(19) + '?';
  assert.equal(askOf(`A안과 B안이 있어.\n${q19}`), `A안과 B안이 있어. ${q19}`);
  assert.equal(askOf(`A안과 B안이 있어.\n${q20}`), q20);
  assert.equal(askOf('할까?'), '할까?', '앞줄이 없으면 짧아도 그대로');
});

test('160자가 넘는 질문은 끝 160자만 준다', () => {
  // [L2·BV][Assumption] 경계 길이는 문서에 없다
  const q160 = '가'.repeat(159) + '?', q161 = '나' + q160;
  assert.equal(askOf(q160), q160);
  assert.equal(askOf(q161), '…' + q160);
});

test('답이 없으면 질문도 없다', () => {
  // [L2·EP]
  for (const text of [null, undefined, '', '   \n  ']) assert.equal(askOf(text), null);
});

// ---------- 줄 세우기와 받을 대화 ----------
const rm = (id, projectName, o = {}) => ({ id, title: id, projectName, members: [{ id: 'claude', cli: 'claude', label: 'Claude' }], mode: 'solo', status: 'waiting', unseen: false, archived: null, tag: null, mtime: now - 1000, reply: { text: `${id} 답` }, files: 0, commits: 0, closed: false, ...o });
const sit = (o, order = ['app']) => situation({ rooms: [], sessions: [], order, asks: new Map(), lines: {}, now, ...o });

test('지시를 받을 대화는 나에게 묻는 것이 먼저, 그다음 최근 것이다', () => {
  // [Prio] ARCHITECTURE "받는 곳은 … 나에게 묻고 있는 것, 그다음 최근 것"
  const ids = l => l.sort(byTarget).map(x => x.id);
  assert.deepEqual(ids([{ id: 'old', at: 1 }, { id: 'asks-old', ask: true, at: 2 }, { id: 'new', at: 9 }, { id: 'asks-new', ask: true, at: 5 }]), ['asks-new', 'asks-old', 'new', 'old']);
  assert.deepEqual(ids([{ id: 'no-time' }, { id: 'timed', at: 1 }]), ['timed', 'no-time'], '시각이 없으면 가장 오래된 것으로 친다');
});

test('1:1 작업 방도 그 프로젝트 줄에 나오고, 머지 대기는 바뀐 파일 수를 같이 준다', () => {
  // [L1·EP] README "프로젝트마다 … AI가 물어본 것, 답한 것, 머지 대기, 일하는 중"
  const row = sit({ rooms: [rm('r-wait', 'app'), rm('r-merge', 'app', { status: 'merge', files: 2, commits: 1, mtime: now - 500 })] })[0];
  assert.deepEqual(row.talks.map(t => [t.kind, t.id, t.status, t.canReply, t.debate, t.agents]), [['room', 'r-merge', 'merge', true, false, ['claude']], ['room', 'r-wait', 'waiting', true, false, ['claude']]]);
  assert.deepEqual([row.talks[0].files, row.talks[0].commits], [2, 1]);
  assert.deepEqual(row.target, { kind: 'room', id: 'r-merge' });
});

test('토론 방과 끝난 작업 방은 더 최근이어도 지시를 받을 대화가 되지 않는다', () => {
  // [L3·Neg] 지시는 열린 세션과 안 끝난 1:1 작업 방으로만 간다
  const rooms = [rm('deb', 'app', { mode: 'debate', status: 'done', mtime: now }), rm('closed', 'app', { closed: true, status: 'done', mtime: now })];
  assert.deepEqual(sit({ rooms, sessions: [s('a-old', 'app', { since: now - 99_000 }), s('view-only', 'app', { canReply: false, since: now })] })[0].target, { kind: 'session', id: 'a-old' });
  assert.equal(sit({ rooms })[0].target, null, '받을 대화가 없으면 비워 둔다');
});

test('한 프로젝트 안에서는 허락 대기, 물어봄, 머지 대기, 입력 대기, 일하는 중 순서로 나온다', () => {
  // [Prio] 시각 순서와 반대로 넣어도 손댈 순서대로 나온다
  const sessions = [s('k-working', 'app', { status: 'working', state: 'working', since: now - 1000 }), s('w-waiting', 'app', { since: now - 2000 }),
    s('q-asking', 'app', { since: now - 4000 }), s('p-blocked', 'app', { state: 'blocked', since: now - 5000 })];
  const row = sit({ sessions, rooms: [rm('m-merge', 'app', { status: 'merge', files: 1, mtime: now - 3000 })], asks: new Map([[`q-asking ${now - 4000}`, 'SQLite로 할까?']]) })[0];
  assert.deepEqual(row.talks.map(t => t.id), ['p-blocked', 'q-asking', 'm-merge', 'w-waiting', 'k-working']);
  assert.deepEqual(row.talks.map(t => t.ask), [true, true, false, false, false]);
  // 같은 등급이면 최근 것이 위다
  assert.deepEqual(sit({ sessions: [s('w-old', 'app', { since: now - 9000 }), s('w-new', 'app', { since: now - 10 })] })[0].talks.map(t => t.id), ['w-new', 'w-old']);
});

test('일하는 중인 대화는 보관했어도 보이고, 저장된 정리나 질문을 붙이지 않는다', () => {
  // [L3·Neg] 저장된 정리는 지난 답의 것이다
  const at = now - 1000, working = s('k', 'app', { status: 'working', state: 'working', since: at, archived: true });
  const row = sit({ sessions: [working], lines: { k: { at, line: '지난 답 정리', ask: true, draft: '응' } }, asks: new Map([[`k ${at}`, '할까?']]) })[0];
  assert.deepEqual(row.talks.map(t => [t.id, t.status, t.line, t.ask, t.draft, t.brief]), [['k', 'working', 'k 답', false, '', false]]);
});

test('저장된 정리가 그 답의 것이면 한 줄·묻는지·답장 초안을 그대로 싣는다', () => {
  // [L1·EP] README "정리한 줄은 ~/.lycao/brief.json에 남고"
  const at = now - 1000;
  const row = sit({ sessions: [s('b', 'app', { since: at }), s('newer', 'app', { since: now - 10 })], lines: { b: { at, line: 'DB를 뭘로 할지 물음', ask: true, draft: 'SQLite로 해' } } })[0];
  const t = row.talks.find(x => x.id === 'b');
  assert.deepEqual([t.line, t.ask, t.draft, t.brief], ['DB를 뭘로 할지 물음', true, 'SQLite로 해', true]);
  assert.equal(row.target.id, 'b', '정리에서 묻는다고 한 대화가 먼저 받는다');
  assert.deepEqual((({ line, draft, brief }) => [line, draft, brief])(row.talks.find(x => x.id === 'newer')), ['newer 답', '', false]);
});

test('쉬는 세션은 줄에 없지만 그 프로젝트로 보낸 지시는 받는다', () => {
  // [L1·EP] README "아무 일 없는 프로젝트는 아래에 번호와 이름만", "열린 세션이나 안 끝난 작업 방으로 가고"
  const row = sit({ sessions: [s('idle', 'app', { reply: null })] })[0];
  assert.deepEqual([row.n, row.name, row.talks, row.target], [1, 'app', [], { kind: 'session', id: 'idle' }]);
});

test('줄에 실린 대화에는 프로젝트 이름과 보관 여부가 없고, 받을 대화는 종류와 id뿐이다', () => {
  // [Inv] 화면은 번호가 아니라 프로젝트와 대화를 넘긴다
  const row = sit({ sessions: [s('a', 'app')], rooms: [rm('r', 'app')] })[0];
  for (const t of row.talks) { assert.ok(!('project' in t)); assert.ok(!('archived' in t)); }
  assert.deepEqual(Object.keys(row.target).sort(), ['id', 'kind']);
  assert.deepEqual(Object.keys(row).sort(), ['n', 'name', 'servers', 'talks', 'target']);
});

test('한 프로젝트에 서버가 여럿이면 포트를 모두 싣고, 다른 프로젝트의 포트는 싣지 않는다', () => {
  // [L1·EP] README "켜진 서버 포트를 보여 준다"
  const rows = sit({ servers: [{ project: 'app', ports: [3000] }, { project: 'api', ports: [4000] }, { project: 'app', ports: [5173, 5174] }] }, ['app', 'api', 'quiet']);
  assert.deepEqual(rows.map(r => r.servers), [[3000, 5173, 5174], [4000], []]);
  assert.equal(rows.length, 3, '프로젝트 없는 대화가 없으면 끝줄을 만들지 않는다');
});

// ---------- 답 끝의 질문 읽어 두기 ----------
const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) assert.fail('기다려도 읽지 않았다'); await new Promise(r => setTimeout(r, 5)); } };
const pause = () => new Promise(r => setTimeout(r, 5));
function talkRoom(id, text, mode = 'solo') {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: join(tmp, 'dev', 'app'), title: id, mode, with: mode === 'solo' ? 'claude' : 'claude,codex' });
  appendHistory(dir, [], { kind: 'user', text: '해 줘' });
  appendHistory(dir, loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text });
  return dir;
}
test('번호는 브리핑에 나오는 채팅에만 붙는다. 대기 중인 것은 설정에서 켰을 때만, 한참 멈춘 것과 보관한 것은 늘 뺀다', () => {
  rmSync(join(ROOT, 'numbers.json'), { force: true }); const M = 60_000, H = 60 * M, times = { read: 30, stale: 24, rest: 0 };
  const l = [s('fresh', 'app', { unseen: true }), s('work', 'app', { status: 'working', state: 'working' }), s('read', 'app', { readAt: now - 10 * M }), s('perm', 'app', { state: 'blocked', since: now - 50 * H }), s('rest', 'app', { since: now - 3 * H, readAt: now - 2 * H }), s('stale', 'app', { since: now - 30 * H, readAt: now - 29 * H }), s('kept', 'app', { archived: 'auto', readAt: now - 90 * H }), s('gone', 'app', { archived: 'tag' })];
  const at = (t, list = l, when = now) => Object.fromEntries(headquarters({ rooms: [], sessions: list, servers: [], order: ['app'] }, { ...times, ...t }, when)[0].talks.map(t => [t.id, [!!t.live, t.no ?? null]]));
  const off = at({}); assert.deepEqual(['fresh', 'work', 'read', 'perm'].map(id => off[id][0]), [true, true, true, true]); assert.deepEqual(['fresh', 'work', 'read', 'perm'].map(id => off[id][1]).sort(), [1, 2, 3, 4]);
  assert.deepEqual([off.rest, off.stale], [[false, null], [false, null]]); assert.equal(numbers().size, 4);
  const on = at({ rest: 1 }); assert.deepEqual([on.rest, on.stale], [[false, 5], [false, null]]); assert.equal(numbers().size, 5);
  // 대기 중이 돼도 하루 동안은 쓰던 번호다. 하루가 지나면 없어지고 다른 채팅이 받는다
  const no = off.read[1], later = l.map(x => x.id === 'read' ? { ...x, readAt: now - 40 * M } : x); assert.deepEqual(at({}, later).read, [false, no]);
  at({}, later, now + 25 * H); assert.equal(numbers().has('read'), false); rmSync(join(ROOT, 'numbers.json'), { force: true });
});
test('브리핑에서 제외한 채팅과 프로젝트는 나오지 않고 번호도 없다. 남은 프로젝트의 글자는 그대로다', () => {
  // [L3·Neg] [Inv] 감독도 이 목록만 본다(lib/manager.mjs의 selectTargets)
  rmSync(join(ROOT, 'numbers.json'), { force: true }); const l = [s('a1', 'app', { unseen: true }), s('w1', 'web', { unseen: true }), s('w2', 'web', { state: 'blocked' })];
  const rows = off => headquarters({ rooms: [], sessions: l, servers: [], order: ['app', 'web'] }, { read: 30, stale: 24, rest: 0 }, now, off).map(r => [r.name, r.n, r.talks.map(t => t.id).sort()]);
  assert.deepEqual(rows({ chats: {}, projects: [] }), [['app', 1, ['a1']], ['web', 2, ['w1', 'w2']]]);
  rmSync(join(ROOT, 'numbers.json'), { force: true }); // 쓰던 번호는 하루 남으므로 처음부터 센다
  assert.deepEqual(rows({ chats: { w2: '' }, projects: ['app'] }), [['web', 2, ['w1']]]); assert.deepEqual([...numbers().keys()], ['w1']);
  rmSync(join(ROOT, 'numbers.json'), { force: true });
});
const hq = rooms => headquarters({ rooms, sessions: [], servers: [], order: ['app'] });

test('허들을 열면 작업 방의 답 끝 질문을 뒤에서 읽어 두고, 묻는 대화가 먼저 지시를 받는다', async () => {
  // [L1·EP] ARCHITECTURE "답 끝의 질문은 답이 바뀐 대화만 읽는다", "받는 곳은 … 나에게 묻고 있는 것"
  talkRoom('hq-ask', `다 했어.\n${Q}`); await pause(); talkRoom('hq-plain', '다 했어. 테스트도 통과했어.');
  const plain = roomInfo('hq-plain'), ask = roomInfo('hq-ask');
  assert.deepEqual([plain.status, ask.status, plain.mtime > ask.mtime], ['waiting', 'waiting', true]);
  hq([plain, ask]);
  await until(() => asking('hq-ask', ask.mtime));
  assert.equal(asking('hq-plain', plain.mtime), false, '질문으로 끝나지 않은 답은 묻는 것이 아니다');
  const row = hq([plain, ask])[0], t = row.talks.find(x => x.id === 'hq-ask');
  assert.deepEqual([t.ask, t.line], [true, Q]);
  assert.deepEqual(row.target, { kind: 'room', id: 'hq-ask' }, '더 최근 대화가 있어도 묻는 대화가 받는다');
  assert.deepEqual(row.talks.map(x => x.id), ['hq-ask', 'hq-plain']);
});

test('답이 바뀌면 지난 답의 질문은 버린다', async () => {
  // [ST] 물어봄 → (사용자가 답하고 AI가 마침) → 묻지 않음
  const dir = talkRoom('hq-change', `다 했어.\n${Q}`), before = roomInfo('hq-change');
  hq([before]); await until(() => asking('hq-change', before.mtime));
  await pause();
  appendHistory(dir, loadHistory(dir), { kind: 'user', text: '응 머지해' });
  appendHistory(dir, loadHistory(dir), { kind: 'ai', id: 'claude', label: 'Claude', text: '머지했어.' });
  const after = roomInfo('hq-change');
  assert.notEqual(after.mtime, before.mtime);
  hq([after]); await until(() => !asking('hq-change', before.mtime));
  assert.equal(asking('hq-change', after.mtime), false);
  assert.equal(hq([after])[0].talks.find(x => x.id === 'hq-change').ask, false);
});

test('토론 방과 보관한 방의 답은 질문으로 끝나도 읽어 두지 않는다', async () => {
  // [L3·Neg] 토론은 입력 대기가 아니고, 보관한 대화는 허들에서 뺀다
  talkRoom('hq-debate', `정리했어.\n${Q}`, 'debate'); talkRoom('hq-archived', `다 했어.\n${Q}`); setTag('hq-archived', 'gray');
  talkRoom('hq-last', `다 했어.\n${Q}`); // 목록 끝의 방까지 읽었으면 앞의 방들도 차례가 지났다
  const [debate, archived, last] = ['hq-debate', 'hq-archived', 'hq-last'].map(id => roomInfo(id));
  assert.ok(archived.archived);
  hq([debate, archived, last]); await until(() => asking('hq-last', last.mtime));
  assert.deepEqual([asking('hq-debate', debate.mtime), asking('hq-archived', archived.mtime)], [false, false]);
});

test('브리핑 기록은 3일 동안 60개까지 남고, 채팅을 지우면 그 채팅의 글이 파일에서도 빠진다', async () => {
  const { addHqLog, forgetTalk, hqLog } = await import('../lib/hq-log.mjs'), { readFileSync } = await import('node:fs'), f = join(ROOT, 'hq-log.json'), DAY = 864e5;
  assert.equal(addHqLog({ q: '물음만' }), null); addHqLog({ id: 'k', no: 36, title: '로그인', q: '합칠까요?', me: '비밀 답' }, now); addHqLog({ me: '1/ 비밀 지시', to: [{ id: 'k', no: 36, text: '비밀 지시', ok: true }, { id: 'z', text: '남는 말', ok: true }] }, now);
  assert.equal(statSync(f).mode & 0o777, 0o600); assert.equal(hqLog(now).length, 2); assert.equal(hqLog(now + 4 * DAY).length, 0);
  forgetTalk('k'); assert.doesNotMatch(readFileSync(f, 'utf8'), /비밀/); assert.match(readFileSync(f, 'utf8'), /남는 말/);
  for (let i = 0; i < 70; i++) addHqLog({ me: `말${i}` }, now + i); assert.equal(hqLog(now + 100).length, 60);
});
