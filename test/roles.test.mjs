// 토론 방식과 맡은 일: 시작 전에 정하기, 말할 차례마다 다시 넣기, 공격자끼리 첫 발언 가리기 (가짜 CLI)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-roles-')), bin = join(tmp, 'bin'), root = join(tmp, 'rooms'), LOG = join(tmp, 'log.jsonl');
for (const d of [bin, root]) mkdirSync(d, { recursive: true });
process.env.DUGOUT_ROOT = root;
const { planRoles, roleFrom, turnRule, DUTIES } = await import('../lib/roles.mjs');
const { parseCommand, makeDraft, reviseDraft, draftRole, draftText, openRoom, roomCommand, projectCommand } = await import('../lib/engine.mjs');
const { loadState, loadHistory } = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const seats = [{ cli: 'claude' }, { cli: 'claude' }, { cli: 'codex' }];
const answer = o => async () => `설명\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;

test('명령 뒤에는 늘 주제만 온다. "!클로드2 역할 …"도 알아듣는다', () => {
  assert.deepEqual(parseCommand('!토론 아이디어 정리하는 방법'), { name: '토론', args: '아이디어 정리하는 방법' });
  assert.deepEqual(parseCommand('!redteam 결제 계획'), { name: '레드팀', args: '결제 계획' });
  assert.deepEqual(parseCommand('!클로드2 역할 크리틱'), { name: '역할', args: '클로드2 크리틱' });
  assert.deepEqual(parseCommand('!role claude2 비용'), { name: '역할', args: 'claude2 비용' });
});

test('말하는 순서: 공격 전원 → 방어 → 재확인, 아이디어는 두 번씩', () => {
  const m = (id, name, blind) => ({ id, role: name && { name, duty: 'x', blind } }), say = ids => [{ kind: 'user' }, ...ids.map(id => ({ kind: 'ai', id }))];
  const see = (ms, ids) => { const r = turnRule(ms, say(ids)); return [r.next?.map(x => x.id) ?? null, r.canEnd]; };
  const red = [m('a', '방어'), m('b', '공격', true), m('c', '공격', true)];
  assert.deepEqual(see(red, []), [['b', 'c'], false]);
  assert.deepEqual(see(red, ['b']), [['c'], false]);
  assert.deepEqual(see(red, ['b', 'c']), [['a'], false]);
  assert.deepEqual(see(red, ['b', 'c', 'a']), [['b', 'c'], false]);
  assert.deepEqual(see(red, ['b', 'c', 'a', 'c', 'b']), [null, true]);
  const idea = [m('a', '아이디어', true), m('b', '아이디어', true)];
  assert.deepEqual(see(idea, ['a', 'b']), [['a', 'b'], false]);
  assert.deepEqual(see(idea, ['a', 'b', 'b', 'a']), [null, true]);
  assert.deepEqual(see([m('a', '찬성쪽'), m('b')], []), [null, true], '토론은 의장이 정한다');
});

test('직접 쓴 역할은 그대로, 아는 이름만 쓰면 할 일이 붙는다', () => {
  assert.deepEqual(roleFrom('비용'), { name: '', duty: '비용' });
  assert.deepEqual(roleFrom('크리틱'), { name: '크리틱', duty: DUTIES['크리틱'] });
});

test('역할 정하기: 주제에 맞춰 쓴 것을 쓰고, 고친 것만 바꾸고, 실패하면 알린다', async () => {
  let asked;
  const ai = async p => { asked = p; return answer({ roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다' }, { name: '공격', duty: '장애를 본다' }] })(); };
  const base = { key: 'k', cwd: null, text: '결제를 새로 짜자', title: '결제', seats };
  const d = await makeDraft({ ...base, style: '레드팀' }, { ai });
  assert.match(asked, /1\. Claude 1 · 방어\n2\. Claude 2 · 공격\n3\. Codex · 공격/);
  assert.deepEqual(d.roles.map(r => [r.name, !!r.blind]), [['방어', false], ['공격', true], ['공격', true]]);
  assert.match(draftText(d), /\*\*Codex\*\* · 공격: 장애를 본다\n- \*\*의장 Claude\*\*/);
  const r = await reviseDraft(d, '2번은 비용도 보게 해', { ai });
  assert.match(asked, /2\. Claude 2 · 공격: 환불을 본다[\s\S]*2번은 비용도 보게 해/);
  assert.equal(r.text, '결제를 새로 짜자');
  // 직접 고치기. 방어를 옮기면 하던 참가자가 공격이 되고, 주제에 맞춰 쓴 할 일도 넘겨받는다
  assert.deepEqual(draftRole(d, '클로드2 비용이 얼마나 드는지 따진다').draft.roles.map(x => x.duty), ['계획을 지킨다', '비용이 얼마나 드는지 따진다', '장애를 본다']);
  assert.deepEqual(draftRole(d, '코덱스 방어').draft.roles.map(x => [x.name, x.duty]), [['공격', '장애를 본다'], ['공격', '환불을 본다'], ['방어', '계획을 지킨다']]);
  assert.match(draftRole(d, '클로드 비용').text, /번호를 붙여/);
  // 토론: 역할 예시를 Claude에게 주지 않는다
  await makeDraft({ ...base, style: '토론' }, { ai: async p => { asked = p; return answer({ roles: [{ name: '새로 짜자', duty: 'a' }, { name: '고쳐 쓰자', duty: 'b' }, { name: '기간', duty: 'c' }] })(); } });
  for (const n of ['크리틱', '회의론자', '설계자', '공격']) assert.ok(!asked.includes(n), n);
  // 실패: 처음이면 기본 역할로(토론은 비워) 두고, 고칠 때면 앞의 안을 둔다. 모두 알린다
  for (const bad of [async () => { throw new Error('연결 안 됨'); }, async () => '모르겠습니다', answer({ roles: [{ duty: 'x' }] }), answer({ roles: [1, 2, 3].map(() => ({ name: '방어', duty: 'x' })) })]) {
    const f = await planRoles({ style: '레드팀', text: 't', seats, ai: bad });
    assert.deepEqual(f.roles.map(x => x.name), ['방어', '공격', '공격']); assert.ok(f.fallback);
    const k = await reviseDraft(d, '고쳐', { ai: bad });
    assert.deepEqual(k.roles, d.roles); assert.match(draftText(k), /그대로 뒀습니다/);
  }
  assert.match(draftText(await makeDraft({ ...base, style: '토론' }, { ai: async () => '' })), /역할을 정하지 못했습니다/);
});

const FAKE = `#!/usr/bin/env node
const fs = require('fs'), p = fs.readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop();
const chair = p.includes('[진행 요청]');
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, chair, p }) + '\\n');
const reply = chair ? '\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ end: true, next: 'Claude 1', conclusion: '결론' }) + '\\n\\u0060\\u0060\\u0060' : '발언' + process.pid;
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's' + process.pid, usage: {} }));
else for (const o of [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
`;
for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG };
const debate = (...args) => new Promise((res, rej) => spawn(process.execPath, [new URL('../debate.mjs', import.meta.url).pathname, ...args], { env, stdio: 'ignore' }).on('exit', c => c ? rej(new Error(`exit ${c}`)) : res()));
const calls = () => readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('레드팀: 맨 앞이 방어여도 공격 뒤에 말하고, 재확인 전에는 안 끝나며, 맡은 일은 차례마다 들어간다', { timeout: 60000 }, async () => {
  const roles = [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다', blind: true }, { name: '공격', duty: '장애를 본다', blind: true }];
  const { dir, header } = openRoom({ key: 'k', cwd: tmp, seats, title: '결제', roles });
  assert.match(header, /Claude 1\(방어\), Claude 2\(공격\), Codex\(공격\)/);
  await debate('--room', dir, '결제를 새로 짜자');
  // 가짜 의장은 매번 끝내자고 한다. 그래도 공격 2 → 방어 → 공격 2까지 간 다음에 끝난다
  const ai = loadHistory(dir).filter(e => e.kind === 'ai'), said = ai.map(e => e.text), talk = calls().filter(c => !c.chair).map(c => c.p);
  assert.deepEqual(ai.map(e => e.id), ['claude-2', 'codex', 'claude', 'claude-2', 'codex'].map((id, i) => i < 3 ? id : ai[i].id)); assert.deepEqual([ai[3].id, ai[4].id].sort(), ['claude-2', 'codex']);
  assert.equal(loadHistory(dir).at(-1).kind, 'end');
  for (const [i, e] of ai.entries()) assert.ok(talk[i].includes(`[당신이 맡은 일] ${e.role.name}: ${e.role.duty}`));
  assert.ok(!talk[1].includes(said[0]) && talk[1].includes('당신이 말한 뒤에 보여 드립니다'));
  assert.ok(talk[2].includes(said[0]) && talk[2].includes(said[1]), '방어는 공격을 다 본다');
  assert.ok(talk[ai.findLastIndex(e => e.id === 'codex')].includes(said[0]), '두 번째 차례에는 가렸던 말을 본다');
  // 안내와 남의 역할은 처음 한 번만
  assert.ok(talk[0].includes('다른 참가자가 맡은 일') && !talk[3].includes('다른 참가자가 맡은 일'));
  const chair = calls().filter(c => c.chair).map(c => c.p);
  assert.ok(chair[0].includes('Codex = 공격: 장애를 본다') && !chair[1].includes('Codex = 공격'));
  assert.match(chair[0], /아직 끝낼 수 없습니다. 다음에 말할 수 있는 참가자: Codex/);

  // 도중에 바꾸면 저장되고 기록에 남는다. 방어를 옮기면 둘 다 바뀐다
  assert.deepEqual(await roomCommand(dir, parseCommand('!역할 코덱스 방어')), { ack: true });
  assert.deepEqual(loadState(dir).members.map(m => m.role.name), ['공격', '공격', '방어']);
  await roomCommand(dir, parseCommand('!역할 클로드2 비용'));
  assert.deepEqual(loadState(dir).members[1].role, { name: '', duty: '비용' });
  assert.equal(loadHistory(dir).at(-1).text, 'Claude 2 님이 맡은 일: 비용');
  assert.match((await roomCommand(dir, parseCommand('!역할'))).text, /\*\*Claude 2\*\* · 비용[\s\S]*\*\*크리틱\*\*/);
  await roomCommand(dir, parseCommand('!역할 클로드2 없음')); assert.equal(loadState(dir).members[1].role, undefined);
  assert.match((await roomCommand(dir, parseCommand('!레드팀 다른 거'))).text, /새 토론은 채널에서/);
  assert.match((await projectCommand('k', parseCommand('!토론'))).text, /`!레드팀 주제`: "이 계획 괜찮아\?"/);
  assert.match((await projectCommand('k', parseCommand('!레드팀'))).text, /주제를 같이/);
});

test('터미널에서도 역할을 준다 (--role)', { timeout: 30000 }, async () => {
  rmSync(LOG, { force: true });
  const before = new Set(readdirSync(root));
  await debate('주제', '--with', 'claude,claude', '--cwd', tmp, '--max-rounds', '1', '--role', 'claude-2=반대한다. 꼭 해야 하는지 따진다');
  const dir = join(root, readdirSync(root).find(f => !before.has(f) && !f.startsWith('.')));
  assert.deepEqual(loadState(dir).members.map(m => m.role?.duty), [undefined, '반대한다. 꼭 해야 하는지 따진다']);
  assert.ok(calls()[1].p.includes('[당신이 맡은 일] 반대한다. 꼭 해야 하는지 따진다'));
  await assert.rejects(debate('주제', '--role', 'glm=x', '--cwd', tmp));
});

test('맡은 일을 보고 토론 이름을 정한다. 1:1은 이름이 없다', async () => {
  const { kindOf } = await import('../lib/roles.mjs');
  const st = (...names) => ({ mode: 'debate', members: names.map(name => ({ role: name && { name } })) });
  assert.equal(kindOf(st('방어', '공격', '공격')), '레드팀');
  assert.equal(kindOf(st('검사', '변호')), '코드리뷰');
  assert.equal(kindOf(st('아이디어', '아이디어')), '아이디어');
  for (const x of [st(null, null), st('공격', '비용'), st('공격', null)]) assert.equal(kindOf(x), '토론');
  assert.equal(kindOf({ mode: 'solo', members: [{}] }), null);
});
