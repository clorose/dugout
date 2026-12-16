// 지휘통제실: 프로젝트별 상황, 번호로 나누기, 열린 세션으로 보내기, 정리 저장.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-hq-')));
Object.assign(process.env, { HOME: tmp, // 레포는 홈 안에서만 찾는다
  DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_PROJECTS: join(tmp, 'dev'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
mkdirSync(join(process.env.DUGOUT_ROOT, '.index'), { recursive: true });
const repo = n => { const p = join(tmp, 'dev', n); mkdirSync(p, { recursive: true }); writeFileSync(join(p, 'a'), '1'); for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'i']]) execFileSync('git', ['-C', p, ...a]); return p; };
repo('app'); repo('api'); repo('my-blog');
const { situation, askOf } = await import('../lib/hq.mjs');
const { plan, dispatch, parseNumbers, splitNumbers } = await import('../lib/dispatch.mjs');
const { briefing, savedLines } = await import('../lib/briefing.mjs');
const { saveAlias } = await import('../lib/aliases.mjs');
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

test('답 끝의 질문만 찾는다', () => {
  assert.equal(askOf('다 했어.\n\n**이 브랜치를 지금 main에 머지할까?**'), '이 브랜치를 지금 main에 머지할까?');
  assert.equal(askOf('- A안과 B안이 있어.\n어느 쪽이야?'), 'A안과 B안이 있어. 어느 쪽이야?');
  assert.equal(askOf('- 왜 그랬을까?\n이유는 이래.\n하나.\n둘.\n끝.'), null);
  assert.equal(askOf('끝.\n```\na ? b\nwhat?\n```'), null); assert.equal(askOf(''), null);
});

test('번호로 나눈다', () => {
  const p = t => parseNumbers(t)?.map(x => [x.n, x.text]);
  assert.deepEqual(p('3/ 커밋해 1/ 테스트 돌려'), [[3, '커밋해'], [1, '테스트 돌려']]);
  assert.deepEqual(p('2/커밋해\n7) 1/2만 고쳐'), [[2, '커밋해'], [7, '1/2만 고쳐']]);
  assert.deepEqual(p('1, 3/ 보고해'), [[1, '보고해'], [3, '보고해']]);
  assert.equal(p('app 커밋해 2/ 테스트'), undefined); assert.deepEqual(p('4/ '), []);
});

test('번호로 지시하면 AI 없이 그 프로젝트에 열린 대화로 간다', async () => {
  const sessions = [s('a1', 'app'), s('a2', 'app', { since: now - 9000 }), s('ro', 'api', { canReply: false })];
  const rows = [{ n: 1, name: 'app', target: { id: 'a2' } }, { n: 2, name: 'api', target: null }, { n: 3, name: 'my-blog' }];
  const r = await plan('1/ 커밋해 2/ 테스트 돌려 9/ 뭐 3/ app은 보고해', { ai: never, sessions, rows });
  assert.deepEqual(r.items.map(i => [i.name, i.text, i.merge, i.target?.id ?? null, !!i.error]), [['app', '커밋해', false, 'a2', false], ['api', '테스트 돌려', false, null, false], [null, '뭐', false, null, true], ['app', '보고해', false, 'a1', false]]);
  assert.match(r.items[2].error, /9번 프로젝트가 없습니다/);
  assert.deepEqual(r.projects.find(p => p.name === 'app').options.map(o => o.id), ['a1', 'a2']);
  // 별칭으로 불러도 된다. 머지할 작업이 없으면 "머지해"는 열린 대화에 하는 말이다
  saveAlias('블로그', join(tmp, 'dev', 'my-blog'));
  const q = await plan('1/ 블로그 글 다듬어 1/ 머지해 2/ 머지해', { ai: never, sessions, rows });
  assert.deepEqual(q.items.map(i => [i.name, i.text, i.merge, i.error]), [['my-blog', '글 다듬어', false, null], ['app', '머지해', false, null], ['api', '머지해', true, '머지할 작업이 없습니다.']]);

  const sent = [], d = await dispatch([r.items[0], { ...r.items[3], target: { kind: 'session', id: 'gone', title: '닫힘' } }], { send: never, sendSession: async (id, t) => { if (id === 'gone') throw new Error('닫혔을 수 있습니다.'); sent.push([id, t]); return { queued: true }; } });
  assert.deepEqual(sent, [['a2', '커밋해']]); assert.deepEqual(d.results.map(x => x.ok), [true, false], '닫힌 대화 대신 새 작업 방을 열지 않는다');
  assert.match(d.results[0].text, /대기열/);
});

test('번호 없는 지시는 맨 위에 쓰고, AI가 화면의 대화를 읽고 받을 곳을 골라 둔다', async () => {
  assert.deepEqual(splitNumbers('커밋 내용 확인하고 답해\n1/ 테스트 돌려\n이어서\n3/ 커밋'), { head: '커밋 내용 확인하고 답해', parts: [{ n: 1, text: '테스트 돌려\n이어서' }, { n: 3, text: '커밋' }] });
  assert.equal(splitNumbers('버전 3/ 정도로 올려'), null, '줄 맨 앞이 아닌 3/은 번호가 아니다');
  assert.equal(parseNumbers('맨 위\n1/ 커밋'), null);
  const sessions = [s('a1', 'app', { reply: { text: '커밋할까요?' } }), s('b1', 'api')];
  const rows = [{ n: 1, name: 'app', target: { id: 'a1' }, talks: [{ id: 'a1', title: '로그인', line: '커밋할까요?' }] }, { n: 2, name: 'api', target: { id: 'b1' }, talks: [{ id: 'b1', title: '문서', line: '문서 고쳤어' }] }];
  let seen = '';
  const ai = async p => { seen = p; return JSON.stringify([{ said: null, path: null, candidates: [], text: '커밋 내용 확인하고 답해', merge: false, talk: 'a1', why: '마지막 말이 커밋할지 묻고 있음' }]); };
  const r = await plan('커밋 내용 확인하고 답해\n2/ 테스트 돌려', { ai, sessions, rows });
  assert.match(seen, /a1 · app · 로그인 · 커밋할까요\?/, 'AI는 화면의 대화를 읽는다');
  assert.doesNotMatch(seen, /테스트 돌려/, '번호 붙은 줄은 AI에게 넘기지 않는다');
  assert.deepEqual(r.items.map(i => [i.name, i.text, i.target?.id, !!i.guess, i.why ?? null]), [['app', '커밋 내용 확인하고 답해', 'a1', true, '마지막 말이 커밋할지 묻고 있음'], ['api', '테스트 돌려', 'b1', false, null]]);
  // AI도 근거가 없으면 지금처럼 골라 달라고 한다
  const q = await plan('뭔가 해', { ai: async () => '[{"said":null,"path":null,"candidates":[],"text":"뭔가 해","merge":false,"talk":null,"why":null}]', sessions, rows });
  assert.equal(q.items[0].path, null); assert.match(q.items[0].error, /골라 주세요/);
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
