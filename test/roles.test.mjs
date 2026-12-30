// 토론 방식과 맡은 일: 시작 전에 정하기, 말할 차례마다 다시 넣기, 공격자끼리 첫 발언 가리기 (가짜 CLI)   node --test
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-roles-')), bin = join(tmp, 'bin'), root = join(tmp, 'rooms');
for (const d of [bin, root]) mkdirSync(d, { recursive: true });
// LYCAO_ROOT가 먼저 읽히므로 둘 다 임시 폴더로 (셸에 LYCAO_ROOT가 있어도 진짜 데이터 폴더에 쓰지 않게)
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root });
const { planRoles, roleFrom, turnRule, DUTIES, styleList, isDefender, template, assign, cleanRole, showRole, shortRole, roleBlock, chairRoles, hideBlind, missedBlind, kindOf } = await import('../lib/roles.mjs');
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

// ---------- 말하는 순서 ----------
const m = (id, name, blind) => ({ id, role: name && { name, duty: 'x', blind } }), say = ids => [{ kind: 'user' }, ...ids.map(id => ({ kind: 'ai', id }))];
const order = r => [r.next?.map(x => x.id) ?? null, r.canEnd];
const see = (ms, ids) => order(turnRule(ms, say(ids)));

test('말하는 순서: 공격 전원 → 방어 → 재확인, 아이디어는 두 번씩', () => {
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

test('말하는 순서: 코드리뷰도 검사 전원 → 변호 → 재확인이고, 변호가 맨 앞 자리가 아니어도 같다', async t => {
  // [ST] README 코드리뷰 "변호 한 명, 나머지 검사. 순서는 레드팀과 같다"
  const review = [m('a', '검사'), m('b', '검사'), m('c', '변호')];
  for (const [name, said, want] of [['시작', [], [['a', 'b'], false]], ['검사 전원 뒤', ['a', 'b'], [['c'], false]], ['변호 뒤', ['a', 'b', 'c'], [['a', 'b'], false]], ['재확인 하나 남음', ['a', 'b', 'c', 'b'], [['a'], false]], ['재확인 끝', ['a', 'b', 'c', 'b', 'a'], [null, true]]]) {
    await t.test(name, () => assert.deepEqual(see(review, said), want));
  }
});

test('말하는 순서: 사용자가 또 말하면 그 뒤로 다시 공격부터 센다', () => {
  // [Seq] README "토론 중 사용자가 또 말하면 새로 센다". 끝낼 수 있던 토론도 새 말 뒤에는 못 끝낸다
  const red = [m('a', '방어'), m('b', '공격', true), m('c', '공격', true)];
  const done = say(['b', 'c', 'a', 'b', 'c']);
  assert.deepEqual(order(turnRule(red, done)), [null, true]);
  assert.deepEqual(order(turnRule(red, [...done, { kind: 'user' }])), [['b', 'c'], false]);
  assert.deepEqual(order(turnRule(red, [...done, { kind: 'user' }, { kind: 'ai', id: 'c' }])), [['b'], false]);
});

test('말하는 순서: 빈 답으로 건너뛴 차례는 말한 것으로 세고, 참여·역할 알림은 세지 않는다', () => {
  // [DT] README "그래도 비면 그 차례를 건너뛰고" → 같은 참가자만 계속 부르면 안 된다 · [L3·Neg] 알림은 발언이 아니다
  const red = [m('a', '방어'), m('b', '공격', true), m('c', '공격', true)];
  const skipped = { kind: 'system', id: 'b', label: 'B', text: 'B의 응답이 비어 있어 이번 차례를 건너뜁니다.' };
  assert.deepEqual(order(turnRule(red, [{ kind: 'user' }, skipped])), [['c'], false]);
  const notice = { kind: 'system', event: 'role', who: 'b', text: 'B 역할: 공격' };
  assert.deepEqual(order(turnRule(red, [{ kind: 'user' }, notice])), [['b', 'c'], false]);
});

test('말하는 순서: 방어가 말한 뒤에 들어온 공격자도 확인해야 끝낼 수 있다', () => {
  // [Seq] README "공격 전원 → 방어 → 공격자가 다시 확인 → 결론" + "들어온 참가자는 … 다음 차례부터 발언한다"
  const red = [m('a', '방어'), m('b', '공격', true), m('c', '공격', true), m('d', '공격', true)];
  assert.deepEqual(see(red, ['b', 'c', 'a', 'b', 'c']), [['d'], false]);
  assert.deepEqual(see(red, ['b', 'c', 'a', 'b', 'c', 'd']), [null, true]);
});

test('말하는 순서: 아이디어는 덜 말한 참가자부터 두 번씩 채운다', () => {
  // [ST] README 아이디어 "모두 따로 낸 뒤 → 합치고 추리기 → 결론"
  const idea = [m('a', '아이디어', true), m('b', '아이디어', true), m('c', '아이디어', true)];
  assert.deepEqual(see(idea, []), [['a', 'b', 'c'], false]);
  assert.deepEqual(see(idea, ['a', 'b', 'c', 'a']), [['b', 'c'], false]);
  assert.deepEqual(see(idea, ['a', 'b', 'c', 'a', 'c', 'b']), [null, true]);
});

test('말하는 순서: 따로 내는 참가자가 하나뿐이면 순서를 정하지 않는다', () => {
  // [L2·BV] blind 1명 / 2명. 서로 가릴 상대가 없으면 의장이 정한다
  assert.deepEqual(see([m('a', '공격', true), m('b', '비용')], []), [null, true]);
  assert.deepEqual(see([m('a', '공격', true), m('b', '공격', true)], []), [['a', 'b'], false]);
});

// ---------- 첫 발언 가리기 ----------
const A = { id: 'a', role: { name: '방어', duty: '계획을 지킨다' } }, B = { id: 'b', role: { name: '공격', duty: '환불', blind: true } }, C = { id: 'c', role: { name: '공격', duty: '장애', blind: true } };
const U = { kind: 'user', text: '결제를 새로 짜자' }, b1 = { kind: 'ai', id: 'b', text: '환불이 깨진다' }, c1 = { kind: 'ai', id: 'c', text: '장애 때 이중 결제' }, a1 = { kind: 'ai', id: 'a', text: '환불은 막았다' };

test('첫 발언 전의 공격자에게는 다른 공격자의 말만 가린다', () => {
  // [L1·EP] README "공격 전원(첫 발언 전에는 서로의 말을 못 본다)" · [L3·Neg] 사용자·의장·방어의 말은 가리지 않는다
  const chair = { kind: 'chair', id: 'chair', text: '다음은 C 님.' }, history = [U, b1, chair, a1];
  assert.deepEqual(hideBlind(C, [A, B, C], history, history), { shown: [U, chair, a1], hidden: [b1] });
});

test('방어와 이미 한 번 말한 공격자에게는 아무것도 가리지 않는다', async t => {
  // [L3·Neg] README "방어는 공격을 다 본다"(공격 전원 → 방어), 가리는 것은 첫 발언 전뿐이다
  await t.test('방어', () => { const h = [U, b1, c1]; assert.deepEqual(hideBlind(A, [A, B, C], h, h), { shown: h, hidden: [] }); });
  await t.test('한 번 말한 공격자', () => { const h = [U, b1, c1, a1]; assert.deepEqual(hideBlind(B, [A, B, C], h, h), { shown: h, hidden: [] }); });
  await t.test('역할이 없는 참가자', () => { const D = { id: 'd' }, h = [U, b1, c1]; assert.deepEqual(hideBlind(D, [B, C, D], h, h), { shown: h, hidden: [] }); });
});

test('첫 발언 때 가렸던 말은 두 번째 차례에 받는다', () => {
  // [Inv] 가린 것 = 나중에 받는 것 (README 레드팀 "공격자가 다시 확인"하려면 다른 공격을 알아야 한다)
  const first = [U, b1];
  const { hidden } = hideBlind(C, [A, B, C], first, first);
  const second = [U, b1, c1, a1];
  assert.deepEqual(missedBlind(C, [A, B, C], second), hidden);
  assert.deepEqual(missedBlind(C, [A, B, C], second), [b1]);
});

test('가렸던 말을 다시 주는 것은 한 번뿐이고, 가린 적 없는 참가자에게는 주지 않는다', async t => {
  // [L3·Neg] 같은 말을 차례마다 다시 넣지 않는다 · [L2·BV] 자기 발언 0개 / 1개 / 2개
  const members = [A, B, C], c2 = { kind: 'ai', id: 'c', text: '환불은 인정' };
  await t.test('아직 말 안 함 (0개)', () => assert.deepEqual(missedBlind(C, members, [U, b1]), []));
  await t.test('두 번 말함 (2개)', () => assert.deepEqual(missedBlind(C, members, [U, b1, c1, a1, c2]), []));
  await t.test('먼저 말한 공격자는 가린 것이 없다', () => assert.deepEqual(missedBlind(B, members, [U, b1, c1, a1]), []));
  await t.test('방어', () => assert.deepEqual(missedBlind(A, members, [U, b1, c1, a1]), []));
});

// ---------- 역할 글 ----------
test('직접 쓴 역할은 그대로, 아는 이름만 쓰면 할 일이 붙는다', () => {
  assert.deepEqual(roleFrom('비용'), { name: '', duty: '비용' });
  assert.deepEqual(roleFrom('크리틱'), { name: '크리틱', duty: DUTIES['크리틱'] });
});

test('직접 쓴 역할: 아는 이름 뒤에 말을 더 쓰면 풀어 쓰지 않고 쓴 그대로다', () => {
  // [L3·Neg] README "직접 쓴 할 일은 풀어 쓰지 않고 그대로 들어간다"
  assert.deepEqual(roleFrom('크리틱 비용도 본다'), { name: '', duty: '크리틱 비용도 본다' });
  assert.deepEqual(roleFrom('  결제 장애만 본다  '), { name: '', duty: '결제 장애만 본다' });
});

test('직접 쓴 역할: 공격과 아이디어만 첫 발언을 따로 내고, 빈 글은 역할이 아니다', async t => {
  // [DT] README "공격 전원(첫 발언 전에는 서로의 말을 못 본다)", 아이디어 "모두 따로 낸 뒤" · [L2·EP] 빈 값
  for (const name of ['공격', '아이디어']) await t.test(`${name}은 따로 낸다`, () => assert.equal(roleFrom(name).blind, true));
  for (const name of ['방어', '검사', '변호', '크리틱']) await t.test(`${name}은 다 보고 말한다`, () => assert.equal('blind' in roleFrom(name), false));
  for (const [name, text] of [['빈 글', ''], ['공백', '  \n'], ['null', null], ['undefined', undefined]]) await t.test(name, () => assert.equal(roleFrom(text), null));
});

test('토론 종류 목록: 레드팀은 방어, 코드리뷰는 변호를 한 명 두고 나머지는 두지 않는다', () => {
  // [DT] README 토론 종류 표
  assert.deepEqual(styleList().map(s => [s.name, s.defend]), [['토론', null], ['레드팀', '방어'], ['코드리뷰', '변호'], ['아이디어', null]]);
  assert.deepEqual(styleList().filter(s => s.name !== '토론').map(s => s.when), ['이 계획 괜찮아?', '이 코드 괜찮아?', '뭘 할지 모르겠어']);
});

test('종류의 기본 역할: 한 명이 지키고 나머지가 찾는다. 토론은 정해 둔 역할이 없다', async t => {
  // [DT] README "방어 한 명, 나머지 공격", "변호 한 명, 나머지 검사", "방어와 변호는 맨 앞 참가자(⭐)가 맡는다", "토론: 주제에 맞는 역할을 매번 새로 만든다"
  const names = (...args) => template(...args).map(r => r?.name ?? null);
  await t.test('레드팀 3명', () => assert.deepEqual(names('레드팀', 3), ['방어', '공격', '공격']));
  await t.test('레드팀: 공격만 따로 낸다', () => assert.deepEqual(template('레드팀', 3).map(r => !!r.blind), [false, true, true]));
  await t.test('코드리뷰 3명', () => assert.deepEqual(names('코드리뷰', 3), ['변호', '검사', '검사']));
  await t.test('코드리뷰: 지킬 자리를 정하면 그 자리가 변호', () => assert.deepEqual(names('코드리뷰', 3, 2), ['검사', '검사', '변호']));
  await t.test('아이디어 2명: 모두 따로 낸다', () => assert.deepEqual(template('아이디어', 2).map(r => [r.name, r.blind]), [['아이디어', true], ['아이디어', true]]));
  await t.test('토론 3명', () => assert.deepEqual(template('토론', 3), [null, null, null]));
  await t.test('0명', () => assert.deepEqual(template('레드팀', 0), []));
  await t.test('기본 할 일이 비어 있지 않다', () => { for (const r of [...template('레드팀', 2), ...template('코드리뷰', 2), ...template('아이디어', 1)]) assert.ok(r.duty.trim().length > 10, r.name); });
});

test('방어·변호로 치는 역할 이름', async t => {
  // [DT] README "방어와 변호는 …"
  for (const [name, want] of [['방어', true], ['변호', true], ['공격', false], ['검사', false], ['', false]]) await t.test(name || '(이름 없음)', () => assert.equal(isDefender({ name }), want));
  await t.test('역할 없음', () => assert.equal(isDefender(null), false));
});

test('역할 주기: 변호를 다른 참가자에게 주면 하던 참가자는 검사가 된다', () => {
  // [L1·EP] README "방어와 변호는 맨 앞 참가자(⭐)가 맡는다. 다른 참가자에게 주면 하던 참가자는 반대편이 된다"
  const old = { id: 'claude', role: { name: '변호', duty: '지적을 코드로 확인한다' } }, next = { id: 'codex' }, other = { id: 'glm', role: { name: '검사', duty: '환불 코드를 본다' } };
  const out = assign([old, next, other], next, { name: '변호', duty: '내가 짠 코드를 지킨다' });
  assert.deepEqual(out.map(([x, r]) => [x.id, r.name]), [['codex', '변호'], ['claude', '검사']]);
  assert.equal(out[0][1].duty, '내가 짠 코드를 지킨다');
  assert.ok(out[1][1].duty.trim().length > 10, '반대편의 할 일이 비어 있지 않다');
  assert.deepEqual(other.role, { name: '검사', duty: '환불 코드를 본다' }, '상관없는 참가자는 그대로');
});

test('역할 주기: 방어를 넘겨받은 참가자가 역할이 없었으면 하던 참가자는 따로 내는 공격이 된다', () => {
  // [DT] README "하던 참가자는 반대편이 된다" + "공격 전원(첫 발언 전에는 서로의 말을 못 본다)"
  const old = { id: 'claude', role: { name: '방어', duty: '계획을 지킨다' } }, next = { id: 'codex' };
  const [[, mine], [who, theirs]] = assign([old, next], next, { name: '방어', duty: '내가 지킨다' });
  assert.deepEqual([mine.name, who.id, theirs.name, theirs.blind], ['방어', 'claude', '공격', true]);
});

test('역할 주기: 방어가 아닌 역할, 방어가 없던 방, 방어 본인의 할 일 고치기, 빼기는 한 명만 바꾼다', async t => {
  // [L3·Neg] 맞바꾸기는 방어·변호가 옮겨 갈 때만 일어난다. 다른 참가자의 역할이 덩달아 바뀌면 안 된다
  const red = () => [{ id: 'a', role: { name: '방어', duty: '지킨다' } }, { id: 'b', role: { name: '공격', duty: '환불', blind: true } }, { id: 'c', role: { name: '공격', duty: '장애', blind: true } }];
  const who = out => out.map(([x]) => x.id);
  await t.test('공격자의 할 일을 직접 씀', () => { const ms = red(); assert.deepEqual(who(assign(ms, ms[1], { name: '', duty: '비용을 따진다' })), ['b']); });
  await t.test('방어가 없던 방에 방어를 줌', () => { const ms = [{ id: 'a' }, { id: 'b' }]; assert.deepEqual(who(assign(ms, ms[1], { name: '방어', duty: '지킨다' })), ['b']); });
  await t.test('방어 본인의 할 일을 고침', () => { const ms = red(); const out = assign(ms, ms[0], { name: '방어', duty: '환불만 지킨다' }); assert.deepEqual([who(out), out[0][1].duty], [['a'], '환불만 지킨다']); });
  await t.test('역할 빼기', () => { const ms = red(); assert.deepEqual(assign(ms, ms[1], null), [[ms[1], null]]); });
});

test('화면이 보낸 역할 정리: 앞뒤 공백을 떼고, 이름만 온 아는 역할에는 기본 할 일을 붙이고, 빈 것은 역할이 아니다', async t => {
  // [DT] README "크리틱 같은 아는 이름만 쓰면 기본 할 일이 붙는다", "직접 쓴 할 일은 … 그대로"
  await t.test('이름과 할 일', () => assert.deepEqual(cleanRole({ name: ' 반대 ', duty: ' 꼭 해야 하는지 따진다\n' }), { name: '반대', duty: '꼭 해야 하는지 따진다' }));
  await t.test('아는 이름만', () => { const r = cleanRole({ name: '크리틱' }); assert.equal(r.name, '크리틱'); assert.ok(r.duty.trim().length > 10); });
  await t.test('아는 이름 + 직접 쓴 할 일은 쓴 그대로', () => assert.deepEqual(cleanRole({ name: '크리틱', duty: '환불만 본다' }), { name: '크리틱', duty: '환불만 본다' }));
  for (const [name, r] of [['null', null], ['undefined', undefined], ['빈 객체', {}], ['공백뿐', { name: '  ', duty: '\n' }]]) await t.test(`${name} → 역할 없음`, () => assert.equal(cleanRole(r), null));
});

test('화면이 보낸 역할 정리: 따로 내기(blind)는 true일 때만 켠다', async t => {
  // [L3·Neg] blind가 잘못 켜지면 그 참가자는 첫 발언 때 다른 참가자의 말을 못 본다
  await t.test('true', () => assert.equal(cleanRole({ name: '공격', duty: 'x', blind: true }).blind, true));
  for (const v of ['true', 1, false, null, undefined]) await t.test(`${JSON.stringify(v)}는 켜지 않는다`, () => assert.equal('blind' in cleanRole({ name: '공격', duty: 'x', blind: v }), false));
});

test('역할 글 길이: 이름은 40자, 할 일은 1000자까지 받는다', async t => {
  // [L2·BV] [Assumption] 길이 한도는 문서에 없다. 차례마다 프롬프트에 들어가는 글이라 지금 한도를 고정한다
  await t.test('이름 40자 / 41자', () => assert.deepEqual([cleanRole({ name: '가'.repeat(40), duty: 'x' }).name.length, cleanRole({ name: '가'.repeat(41), duty: 'x' }).name.length], [40, 40]));
  await t.test('할 일 1000자 / 1001자', () => assert.deepEqual([cleanRole({ duty: '나'.repeat(1000) }).duty.length, cleanRole({ duty: '나'.repeat(1001) }).duty.length], [1000, 1000]));
  await t.test('!역할로 직접 쓴 할 일 1000자 / 1001자', () => assert.deepEqual([roleFrom('다'.repeat(1000)).duty.length, roleFrom('다'.repeat(1001)).duty.length], [1000, 1000]));
});

test('역할 보여 주기: 이름과 할 일을 이어 쓰고, 없으면 "없음"이다. 짧게 보일 때는 이름, 이름이 없으면 할 일 20자까지', async t => {
  // [DT] README "`!역할`"로 보기, 방 첫머리 "Claude 1(방어)" · [L2·BV] 20자 / 21자 [Assumption]
  await t.test('이름과 할 일', () => assert.equal(showRole({ name: '공격', duty: '환불을 본다' }), '공격: 환불을 본다'));
  await t.test('할 일만', () => assert.equal(showRole({ name: '', duty: '비용을 따진다' }), '비용을 따진다'));
  await t.test('없음', () => assert.deepEqual([showRole(null), showRole(undefined)], ['없음', '없음']));
  await t.test('짧게: 이름', () => assert.equal(shortRole({ name: '방어', duty: '계획을 지킨다' }), '방어'));
  await t.test('짧게: 할 일 20자', () => assert.equal(shortRole({ name: '', duty: '가'.repeat(20) }), '가'.repeat(20)));
  await t.test('짧게: 할 일 21자', () => assert.equal(shortRole({ name: '', duty: '가'.repeat(21) }), `${'가'.repeat(20)}…`));
  await t.test('짧게: 없음', () => assert.equal(shortRole(null), ''));
});

// ---------- 차례마다 넣는 글 ----------
const ROLE = { 공격: ko('duty.attack.name'), 방어: ko('duty.defense.name') }; // 기록에는 원래 이름, 화면과 프롬프트에는 번역한 이름
const me = { label: 'Claude 2', role: { name: '공격', duty: '환불을 본다', blind: true } };
const mates = [{ label: 'Claude 1', role: { name: '방어', duty: '계획을 지킨다' } }, { label: 'Codex', role: { name: '공격', duty: '장애를 본다', blind: true } }, { label: 'GLM' }];

test('차례마다 넣는 글: 평소에는 자기가 맡은 일 한 줄뿐이다', () => {
  // [L1·EP] README "말할 차례마다 자기 것만 짧게 다시 들어가서 끝까지 유지된다" · [L3·Neg] "(다른 참가자의 역할과 안내는 처음 한 번만)"
  assert.equal(roleBlock(me, mates, false), ko('dbt.myRole', { role: `${ko('duty.attack.name')}: 환불을 본다` }));
  assert.equal(roleBlock({ label: 'GLM' }, mates, false), '');
});

test('차례마다 넣는 글: 세션의 첫 차례에는 안내와 다른 참가자의 역할도 같이 준다', () => {
  // [L1·EP] README "결론에 동의하는지는 맡은 일과 상관없이 정하라고 함께 알린다. 다른 참가자와 의장도 누가 무엇을 맡았는지 안다"
  const text = roleBlock(me, mates, true);
  assert.ok(text.startsWith(`${ko('dbt.myRole', { role: `${ko('duty.attack.name')}: 환불을 본다` })}\n`));
  assert.match(text, koRe('dbt.myRoleNotes'));
  assert.ok(text.endsWith(ko('dbt.otherRoles', { list: `Claude 1 = ${ko('duty.defense.name')}: 계획을 지킨다\nCodex = ${ko('duty.attack.name')}: 장애를 본다` })), text);
  assert.ok(!text.includes('GLM'), '역할이 없는 참가자는 적지 않는다');
});

test('차례마다 넣는 글: 나는 역할이 없어도 첫 차례에는 남의 역할을 알고, 아무도 역할이 없으면 비어 있다', () => {
  // [DT] 내 역할 유무 × 남의 역할 유무
  assert.equal(roleBlock({ label: 'GLM' }, mates, true), ko('dbt.otherRoles', { list: `Claude 1 = ${ko('duty.defense.name')}: 계획을 지킨다\nCodex = ${ko('duty.attack.name')}: 장애를 본다` }));
  assert.equal(roleBlock({ label: 'GLM' }, [{ label: 'Claude' }, { label: 'Codex' }], true), '');
});

test('의장에게 주는 역할 목록: 역할이 있는 참가자만 적고, 아무도 없으면 비어 있다', () => {
  // [L1·EP] README "다른 참가자와 의장도 누가 무엇을 맡았는지 안다"
  const text = chairRoles([{ label: 'Claude 2', role: me.role }, ...mates]);
  for (const line of [`Claude 2 = ${ko('duty.attack.name')}: 환불을 본다`, `Claude 1 = ${ko('duty.defense.name')}: 계획을 지킨다`, `Codex = ${ko('duty.attack.name')}: 장애를 본다`]) assert.ok(text.includes(line), line);
  assert.ok(!text.includes('GLM'));
  assert.equal(chairRoles([{ label: 'Claude' }, { label: 'Codex' }]), '');
});

// ---------- 시작 전에 역할 정하기 ----------
const redAnswer = { roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다' }, { name: '공격', duty: '장애를 본다' }] };
const base = { key: 'k', cwd: null, text: '결제를 새로 짜자', title: '결제', seats };
// 레드팀 초안과, 역할을 정하는 AI가 받은 글
async function redDraft() {
  const asked = [];
  const ai = async p => { asked.push(p); return answer(redAnswer)(); };
  return { d: await makeDraft({ ...base, style: '레드팀' }, { ai }), ai, asked };
}
const named = [{ label: 'Claude 1' }, { label: 'Claude 2' }, { label: 'Codex' }];

test('역할 정하기: 주제에 맞춰 쓴 것을 쓰고 의장과 함께 보여 준다', async () => {
  const { d, asked } = await redDraft();
  assert.ok(asked[0].includes(`1. Claude 1 · ${ROLE.방어}\n2. Claude 2 · ${ROLE.공격}\n3. Codex · ${ROLE.공격}`));
  assert.deepEqual(d.roles.map(r => [r.name, !!r.blind]), [['방어', false], ['공격', true], ['공격', true]]);
  assert.match(draftText(d), new RegExp(`\\*\\*Codex\\*\\* · ${ROLE.공격}: 장애를 본다\n${koRe('eng.draftChair', { name: 'Claude' }).source}`));
});

test('역할 정하기: 말로 고치면 지금 안과 고칠 말을 같이 넘기고 주제는 그대로 둔다', async () => {
  const { d, ai, asked } = await redDraft();
  const r = await reviseDraft(d, '2번은 비용도 보게 해', { ai });
  assert.match(asked.at(-1), new RegExp(`2\\. Claude 2 · ${ROLE.공격}: 환불을 본다[\\s\\S]*2번은 비용도 보게 해`));
  assert.equal(r.text, '결제를 새로 짜자');
});

test('역할 정하기: 직접 고친다. 방어를 옮기면 하던 참가자가 공격이 되고, 주제에 맞춰 쓴 할 일도 넘겨받는다', async () => {
  const { d } = await redDraft();
  assert.deepEqual(draftRole(d, '클로드2 비용이 얼마나 드는지 따진다').draft.roles.map(x => x.duty), ['계획을 지킨다', '비용이 얼마나 드는지 따진다', '장애를 본다']);
  assert.deepEqual(draftRole(d, '코덱스 방어').draft.roles.map(x => [x.name, x.duty]), [['공격', '장애를 본다'], ['공격', '환불을 본다'], ['방어', '계획을 지킨다']]);
  assert.match(draftRole(d, '클로드 비용').text, koRe('err.memberAmbiguous'));
});

test('역할 정하기: 토론은 역할 예시를 Claude에게 주지 않는다', async () => {
  let asked;
  await makeDraft({ ...base, style: '토론' }, { ai: async p => { asked = p; return answer({ roles: [{ name: '새로 짜자', duty: 'a' }, { name: '고쳐 쓰자', duty: 'b' }, { name: '기간', duty: 'c' }] })(); } });
  for (const n of ['크리틱', '회의론자', '설계자', '공격']) assert.ok(!asked.includes(n), n);
});

test('역할 정하기 실패: 처음이면 기본 역할로 두고, 고칠 때면 앞의 안을 두고, 모두 이유를 알린다', async t => {
  // [L2·EP·invalid] 원인이 다르면 따로 본다. README "Claude가 쓰지 못하면 기본 할 일로 채우고(토론은 비워 두고) 그렇다고 알린다" · 이유 문구는 [Assumption]
  const { d } = await redDraft();
  const rows = [
    ['AI를 부르지 못함', async () => { throw new Error('연결 안 됨'); }, /연결 안 됨/],
    ['답에 JSON이 없음', async () => '모르겠습니다', koRe('roles.noRoles')],
    ['역할 수가 참가자 수와 다름', answer({ roles: [{ duty: 'x' }] }), koRe('roles.countMismatch')],
    ['방어가 셋', answer({ roles: [1, 2, 3].map(() => ({ name: '방어', duty: 'x' })) }), koRe('roles.oneDefender', { name: ko('duty.defense.name') })],
    ['방어가 없음', answer({ roles: [1, 2, 3].map(() => ({ name: '공격', duty: 'x' })) }), koRe('roles.oneDefender', { name: ko('duty.defense.name') })],
    ['할 일이 빈 역할', answer({ roles: [{ name: '방어', duty: '지킨다' }, { name: '공격', duty: '  ' }, { name: '공격', duty: '장애' }] }), koRe('roles.countMismatch')],
    ['깨진 JSON', async () => '{"roles": [{"name": "방어", }', /./],
  ];
  for (const [name, bad, why] of rows) await t.test(name, async () => {
    const f = await planRoles({ style: '레드팀', text: 't', seats, ai: bad });
    assert.deepEqual(f.roles.map(x => x.name), ['방어', '공격', '공격']); assert.ok(f.fallback);
    assert.match(f.fallback, why);
    const k = await reviseDraft(d, '고쳐', { ai: bad });
    assert.deepEqual(k.roles, d.roles); assert.match(draftText(k), koRe('eng.draftKept'));
    assert.match(k.fallback, why);
  });
});

test('역할 정하기 실패: 토론은 역할을 비워 두고 정하지 못했다고 알린다', async () => {
  const d = await makeDraft({ ...base, style: '토론' }, { ai: async () => '' });
  assert.match(draftText(d), koRe('bot.planFailed'));
  assert.deepEqual(d.roles, [null, null, null]);
});

test('역할 정하기: 따로 내기(blind)는 AI의 답이 아니라 토론 종류가 정한다', async () => {
  // [L3·Neg] README "공격 전원(첫 발언 전에는 서로의 말을 못 본다)". AI가 방어를 가리거나 공격을 열어 달라고 해도 따르지 않는다
  const ai = answer({ roles: [{ name: '방어', duty: '지킨다', blind: true }, { name: '공격', duty: '환불', blind: false }, { name: '공격', duty: '장애' }] });
  assert.deepEqual((await planRoles({ style: '레드팀', text: '결제', seats: named, ai })).roles.map(r => !!r.blind), [false, true, true]);
  const idea = answer({ roles: [{ name: '아이디어', duty: '수익 쪽' }, { name: '아이디어', duty: '운영 쪽', blind: false }, { name: '아이디어', duty: '기술 쪽' }] });
  assert.deepEqual((await planRoles({ style: '아이디어', text: '다음 기능', seats: named, ai: idea })).roles.map(r => !!r.blind), [true, true, true]);
});

test('역할 정하기: AI가 이름을 비우면 그 자리의 기본 이름을 쓴다', async () => {
  // [L2·EP] README "방어 한 명, 나머지 공격", "방어와 변호는 맨 앞 참가자(⭐)가 맡는다"
  const r = await planRoles({ style: '레드팀', text: '결제', seats: named, ai: answer({ roles: [{ duty: '계획을 지킨다' }, { name: ' ', duty: '환불을 본다' }, { duty: '장애를 본다' }] }) });
  assert.deepEqual(r.roles.map(x => [x.name, x.duty]), [['방어', '계획을 지킨다'], ['공격', '환불을 본다'], ['공격', '장애를 본다']]);
  assert.equal(r.fallback, undefined);
});

test('역할 정하기: 말로 고칠 때는 토론 종류를 바꾸지 않는다', async () => {
  // [Prio] [Assumption] 문서에는 없다. 고치는 중에 종류가 바뀌면 방어·순서 규칙이 통째로 달라진다
  const prev = { style: '레드팀', roles: template('레드팀', 3) };
  const r = await planRoles({ style: '아이디어', text: '결제', seats: named, prev, ask: '2번은 비용도', ai: answer(redAnswer) });
  assert.equal(r.style, '레드팀');
  assert.deepEqual(r.roles.map(x => x.name), ['방어', '공격', '공격']);
});

// ---------- 토론을 돌려서 확인 (가짜 CLI) ----------
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), p = fs.readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop();
const chair = (p.includes('${ko('dbt.chairAsk').split('{')[0]}') || p.includes('${ko('dbt.chairLast')}'));
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, chair, p }) + '\\n');
const reply = chair ? '\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ end: true, next: 'Claude 1', conclusion: '결론' }) + '\\n\\u0060\\u0060\\u0060' : '발언' + process.pid;
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's' + process.pid, usage: {} }));
else for (const o of [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
`;
for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
// 테스트마다 호출 기록 파일을 따로 둔다 (다른 테스트의 호출이 섞이지 않게)
let logs = 0;
function fakeRun() {
  const LOG = join(tmp, `log-${++logs}.jsonl`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG };
  const debate = (...args) => new Promise((res, rej) => spawn(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), ...args], { env, stdio: 'ignore' }).on('exit', c => c ? rej(new Error(`exit ${c}`)) : res()));
  const calls = () => readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  return { debate, calls };
}
const redRoles = () => [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다', blind: true }, { name: '공격', duty: '장애를 본다', blind: true }];

test('레드팀: 맨 앞이 방어여도 공격 뒤에 말하고, 재확인 전에는 안 끝나며, 맡은 일은 차례마다 들어간다', { timeout: 60000 }, async () => {
  const { debate, calls } = fakeRun();
  const { dir, header } = openRoom({ key: 'k', cwd: tmp, seats, title: '결제', roles: redRoles() });
  assert.match(header, new RegExp(`Claude 1\\(${ko('duty.defense.name')}\\), Claude 2\\(${ko('duty.attack.name')}\\), Codex\\(${ko('duty.attack.name')}\\)`));
  await debate('--room', dir, '결제를 새로 짜자');
  // 가짜 의장은 매번 끝내자고 한다. 그래도 공격 2 → 방어 → 공격 2까지 간 다음에 끝난다
  const ai = loadHistory(dir).filter(e => e.kind === 'ai'), said = ai.map(e => e.text), talk = calls().filter(c => !c.chair).map(c => c.p);
  assert.equal(ai.length, 5);
  assert.deepEqual(ai.slice(0, 3).map(e => e.id), ['claude-2', 'codex', 'claude']); assert.deepEqual([ai[3].id, ai[4].id].sort(), ['claude-2', 'codex']);
  assert.equal(loadHistory(dir).at(-1).kind, 'end');
  for (const [i, e] of ai.entries()) assert.ok(talk[i].includes(ko('dbt.myRole', { role: `${ROLE[e.role.name]}: ${e.role.duty}` })));
  assert.ok(!talk[1].includes(said[0]) && koRe('dbt.hidden').test(talk[1]));
  assert.ok(talk[2].includes(said[0]) && talk[2].includes(said[1]), '방어는 공격을 다 본다');
  assert.ok(talk[ai.findLastIndex(e => e.id === 'codex')].includes(said[0]), '두 번째 차례에는 가렸던 말을 본다');
  // 안내와 남의 역할은 처음 한 번만
  assert.ok(koRe('dbt.otherRoles').test(talk[0]) && !koRe('dbt.otherRoles').test(talk[3]));
  const chair = calls().filter(c => c.chair).map(c => c.p);
  assert.ok(chair[0].includes(`Codex = ${ko('duty.attack.name')}: 장애를 본다`) && !chair[1].includes(`Codex = ${ko('duty.attack.name')}`));
  assert.match(chair[0], koRe('dbt.chairWait', { names: 'Codex' }));
});

test('토론 방의 !역할: 도중에 바꾸면 저장되고 기록에 남는다. 방어를 옮기면 둘 다 바뀐다', async () => {
  // 토론을 돌리지 않아도 되는 부분이라 방만 만들어 확인한다 (쉬는 방은 바로 반영된다)
  const { dir } = openRoom({ key: 'k', cwd: tmp, seats, title: '결제 역할 바꾸기', roles: redRoles() });
  assert.deepEqual(await roomCommand(dir, parseCommand('!역할 코덱스 방어')), { ack: true });
  assert.deepEqual(loadState(dir).members.map(m => m.role.name), ['공격', '공격', '방어']);
  await roomCommand(dir, parseCommand('!역할 클로드2 비용'));
  assert.deepEqual(loadState(dir).members[1].role, { name: '', duty: '비용' });
  assert.equal(loadHistory(dir).at(-1).text, ko('sys.roleSet', { name: 'Claude 2', role: '비용' }));
  assert.match((await roomCommand(dir, parseCommand('!역할'))).text, new RegExp(`\\*\\*Claude 2\\*\\* · 비용[^]*\\*\\*${ko('duty.critic.name')}\\*\\*`));
  await roomCommand(dir, parseCommand('!역할 클로드2 없음')); assert.equal(loadState(dir).members[1].role, undefined);
  assert.match((await roomCommand(dir, parseCommand('!레드팀 다른 거'))).text, koRe('eng.alreadyDebating'));
});

test('채널의 !토론과 !레드팀: 주제 없이 쓰면 종류를 보여 주거나 주제를 적으라고 한다', async () => {
  assert.match((await projectCommand('k', parseCommand('!토론'))).text, koRe('eng.styleMenu'));
  assert.match((await projectCommand('k', parseCommand('!레드팀'))).text, koRe('eng.needTopic'));
});

test('터미널에서도 역할을 준다 (--role)', { timeout: 30000 }, async () => {
  const { debate, calls } = fakeRun();
  const before = new Set(readdirSync(root));
  await debate('주제', '--with', 'claude,claude', '--cwd', tmp, '--max-rounds', '1', '--role', 'claude-2=반대한다. 꼭 해야 하는지 따진다');
  const dir = join(root, readdirSync(root).find(f => !before.has(f) && !f.startsWith('.')));
  assert.deepEqual(loadState(dir).members.map(m => m.role?.duty), [undefined, '반대한다. 꼭 해야 하는지 따진다']);
  assert.ok(calls()[1].p.includes(ko('dbt.myRole', { role: '반대한다. 꼭 해야 하는지 따진다' })));
});

test('터미널: 방에 없는 참가자에게 역할을 주면 시작하지 않고 방도 만들지 않는다', { timeout: 30000 }, async () => {
  // [L2·EP·invalid] · [L3·Neg] 실패했는데 방이 남거나 AI를 부르면 안 된다
  const { debate, calls } = fakeRun();
  const before = readdirSync(root).filter(f => !f.startsWith('.')).sort();
  await assert.rejects(debate('주제', '--role', 'glm=x', '--cwd', tmp));
  assert.deepEqual(readdirSync(root).filter(f => !f.startsWith('.')).sort(), before);
  assert.throws(() => calls(), /ENOENT/, 'AI를 한 번도 부르지 않았다');
});

test('맡은 일을 보고 토론 이름을 정한다. 1:1은 이름이 없다', async () => {
  const st = (...names) => ({ mode: 'debate', members: names.map(name => ({ role: name && { name } })) });
  assert.equal(kindOf(st('방어', '공격', '공격')), '레드팀');
  assert.equal(kindOf(st('검사', '변호')), '코드리뷰');
  assert.equal(kindOf(st('아이디어', '아이디어')), '아이디어');
  for (const x of [st(null, null), st('공격', '비용'), st('공격', null)]) assert.equal(kindOf(x), '토론');
  assert.equal(kindOf({ mode: 'solo', members: [{}] }), null);
});
