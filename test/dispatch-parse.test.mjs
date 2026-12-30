// 한 번에 지시의 글 읽기: 번호로 나누기, "머지해"라고만 한 말 가리기, 항목을 받을 곳에 잇기.   node --test
// 근거: README.md "지시" (번호는 줄 맨 앞, 번호 뒤의 말은 다음 번호까지, 번호 없는 지시는 맨 위, "머지해"는 lycao가 직접)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-dparse-'));
Object.assign(process.env, { LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_PROJECTS: join(tmp, 'dev'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
mkdirSync(join(tmp, 'root', '.index'), { recursive: true });
const { parseNumbers, splitNumbers, MERGE, resolveItem } = await import('../lib/dispatch.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const p = text => parseNumbers(text)?.map(x => [x.no, x.text]) ?? null;

// ---------- 번호로 나누기 ----------
test('README의 예 "1/ 커밋해 3/ 테스트 돌려"는 1번과 3번으로 나뉜다', () => {
  // [L1·EP]
  assert.deepEqual(p('1/ 커밋해 3/ 테스트 돌려'), [[1, '커밋해'], [3, '테스트 돌려']]);
});

test('번호를 줄마다 써도 나뉘고, 번호 밑에 번호 없이 쓴 줄은 앞 번호에 붙는다', () => {
  // [L1·EP] README "번호 뒤의 말은 줄이 바뀌어도 다음 번호가 나올 때까지 그 번호로 간다"
  assert.deepEqual(p('1/ 커밋해\n메시지는 한국어로\n\n2/ 테스트 돌려'), [[1, '커밋해\n메시지는 한국어로'], [2, '테스트 돌려']]);
});

test('줄 맨 앞의 "1."과 "1)"도 번호다', () => {
  // [Assumption] README에는 "1/" 꼴만 나온다. 구현 주석 `"3." "3)"은 줄 맨 앞에서만 번호다`
  assert.deepEqual(p('1. 커밋해\n2) 테스트 돌려'), [[1, '커밋해'], [2, '테스트 돌려']]);
});

test('글 속의 "3."과 "3)"은 번호가 아니다', () => {
  // [L3·Neg] README "번호는 줄 맨 앞에 있어야 번호다"
  assert.deepEqual(p('1/ 버전을 3. 으로 올려'), [[1, '버전을 3. 으로 올려']]);
  assert.deepEqual(p('1/ 목록의 3) 항목만 고쳐'), [[1, '목록의 3) 항목만 고쳐']]);
  assert.deepEqual(p('1/ 3.5배로 늘려'), [[1, '3.5배로 늘려']]);
});

test('글 속의 분수와 날짜("2/3", "12/25")는 번호가 아니다', () => {
  // [L3·Neg] README "글 속의 `3/`은 번호가 아니다"
  assert.deepEqual(p('1/ 2/3만 고쳐'), [[1, '2/3만 고쳐']]);
  assert.deepEqual(p('1/ 12/25까지 끝내'), [[1, '12/25까지 끝내']]);
  assert.deepEqual(p('2/ src/3/index.ts 고쳐'), [[2, 'src/3/index.ts 고쳐']]);
});

test('번호 여러 개를 쉼표로 묶으면 같은 말이 번호마다 간다', () => {
  // [L1·EP]
  assert.deepEqual(p('1,3/ 보고해'), [[1, '보고해'], [3, '보고해']]);
  assert.deepEqual(p('1 , 2 ,4/ 테스트 돌려'), [[1, '테스트 돌려'], [2, '테스트 돌려'], [4, '테스트 돌려']]);
});

test('번호는 세 자리까지다', () => {
  // [L2·BV][Assumption] 자릿수 상한은 문서에 없다
  assert.deepEqual(p('999/ 커밋해'), [[999, '커밋해']]);
  assert.equal(p('1000/ 커밋해'), null);
});

test('번호로 시작하지 않는 글은 번호 지시가 아니다', async t => {
  // [L3·Neg] 번호 없는 글을 번호로 잘못 나누면 엉뚱한 프로젝트로 간다
  for (const text of ['', '   ', '커밋해', 'app은 커밋하고 api는 테스트 돌려', '버전 3/ 정도로 올려', '오늘 12/25 일정 확인해', '/3 은 뭐야']) {
    await t.test(JSON.stringify(text), () => { assert.equal(parseNumbers(text), null); assert.equal(splitNumbers(text), null); });
  }
});

test('번호 없는 말이 맨 위에 있으면 번호만 있는 지시가 아니고, 맨 위 말과 번호 줄을 따로 돌려준다', () => {
  // [L1·EP] README "번호 없는 지시는 맨 위에 쓴다"
  const text = '커밋 내용 확인하고 답해\n2/ 테스트 돌려';
  assert.equal(parseNumbers(text), null);
  assert.deepEqual(splitNumbers(text), { head: '커밋 내용 확인하고 답해', parts: [{ no: 2, text: '테스트 돌려' }] });
  assert.deepEqual(splitNumbers('2/ 테스트 돌려'), { head: '', parts: [{ no: 2, text: '테스트 돌려' }] });
});

// 불일치 D5: README는 줄 맨 앞만 번호라고 하는데, 구현은 첫 번호만 줄 맨 앞인지 보고 그 뒤로는 빈칸 뒤의 "N/"을 모두 번호로 읽는다.
//   README의 예("1/ 커밋해 3/ 테스트 돌려")도 한 줄에 번호가 둘이라, 문장 그대로는 둘 다 만족할 수 없다. 문서를 먼저 정해야 한다
test('번호 줄 안에 쓴 "3/"은 번호가 아니다', { todo: '불일치 D5: "1/ 버전을 3/ 정도로 올려"가 3번 채팅으로도 나뉜다. README:185(줄 맨 앞만 번호)와 README:184의 예가 서로 어긋난다 (lib/dispatch.mjs:111-113)' }, () => {
  // [L3·Neg] README "번호는 줄 맨 앞에 있어야 번호다(글 속의 `3/`은 번호가 아니다)"
  assert.deepEqual(p('1/ 버전을 3/ 정도로 올려'), [[1, '버전을 3/ 정도로 올려']]);
});
test('번호 줄 안의 "50 / 100"은 번호가 아니다', () => {
  // [L3·Neg]
  assert.deepEqual(p('1/ 진행률 50 / 100으로 맞춰'), [[1, '진행률 50 / 100으로 맞춰']]);
});

// ---------- "머지해"라고만 한 말 ----------
test('"머지해"라고만 한 말은 lycao가 직접 머지할 말이다', async t => {
  // [L1·EP] README `"머지해"는 머지할 작업이 있으면 lycao가 직접 한다`
  for (const text of ['머지해', '머지', '머지해줘', '머지 해 줘', '머지해 주세요', '머지해!', '머지해.']) await t.test(JSON.stringify(text), () => assert.equal(MERGE.test(text), true));
});

test('커밋·합치기·가져오기라고만 한 말도 직접 머지할 말이다', async t => {
  // [Assumption] README에는 "머지해"만 있다. 구현 머리말 "커밋·머지 요청: … lycao가 직접 합친다"
  for (const text of ['커밋', '커밋해', '합쳐줘', '합치기', '가져와', '가져오기']) await t.test(JSON.stringify(text), () => assert.equal(MERGE.test(text), true));
});

test('하지 말라는 말, 묻는 말, 다른 일이 섞인 말은 직접 머지할 말이 아니다', async t => {
  // [L3·Neg] README `"머지해"라고만 보내면` — 조금이라도 다른 뜻이면 AI에게 글로 간다
  for (const text of ['머지하지 마', '머지 하지마', '머지할까?', '머지해?', '머지해도 돼?', '머지하고 푸시해', '머지해 그리고 푸시해', '테스트 돌리고 머지해', '머지해\n그리고 브랜치도 지워',
    '머지 취소해', '머지 말고 리베이스해', '커밋 메시지 고쳐', '커밋하지 마', '합쳐도 될지 봐줘', '']) {
    await t.test(JSON.stringify(text), () => assert.equal(MERGE.test(text), false));
  }
});

// ---------- 항목을 받을 곳에 잇기 ----------
const session = { kind: 'session', id: 'orca:1', title: '로그인', status: 'idle' };
const taskRoom = { kind: 'room', id: 'r-open', title: '랭킹', status: 'waiting' };
const mergeRoom = { id: 'r-merge', title: '결제 고치기', status: 'merge' };
const dest = (target, mergeTarget) => ({ path: '~/dev/shop', name: 'shop', options: target ? [target] : [], target, mergeTarget });
const item = (text, merge) => ({ said: null, text, merge, n: 1, candidates: [] });

test('받을 곳 표: 머지하라는 말인지 × 머지할 작업이 있는지 × 먼저 고른 대화', async t => {
  // [DT] README `"머지해"는 머지할 작업이 있으면 lycao가 직접 한다`, 구현 주석 `머지할 작업이 없는데 열린 세션이 있으면 … 그 세션에 시키는 말이다`
  const cases = [
    ['머지 아님 × 머지할 작업 있음 × 세션 → 그 세션에 글로', item('테스트 돌려', false), dest(session, mergeRoom), { merge: false, target: session, error: null }],
    ['머지 아님 × 없음 × 대화 없음 → 받을 대화 없이(새 작업 방)', item('테스트 돌려', false), dest(null, null), { merge: false, target: null, error: null }],
    ['머지 × 머지할 작업 있음 × 세션 → 직접 머지', item('머지해', true), dest(session, mergeRoom), { merge: true, target: mergeRoom, error: null }],
    ['머지 × 머지할 작업 있음 × 작업 방 → 직접 머지', item('머지해', true), dest(taskRoom, mergeRoom), { merge: true, target: mergeRoom, error: null }],
    ['머지 × 없음 × 세션 → 그 세션에 글로', item('머지해', true), dest(session, null), { merge: false, target: session, error: null }],
  ];
  for (const [name, it, d, want] of cases) await t.test(name, () => {
    const r = resolveItem(it, d);
    assert.deepEqual({ merge: r.merge, target: r.target, error: r.error }, want);
    assert.deepEqual([r.path, r.name, r.text], ['~/dev/shop', 'shop', it.text], '프로젝트와 지시 글은 그대로 실린다');
  });
  await t.test('머지 × 없음 × 작업 방 → 머지할 작업이 없다고 알린다', () => {
    // [Assumption] 세션이 아니면 글로 넘기지 않고 오류로 돌려준다
    const r = resolveItem(item('머지해', true), dest(taskRoom, null));
    assert.deepEqual([r.merge, r.target, r.error], [true, null, ko('plan.noMerge')]);
  });
  await t.test('머지 × 없음 × 대화 없음 → 머지할 작업이 없다고 알린다', () => {
    const r = resolveItem(item('머지해', true), dest(null, null));
    assert.deepEqual([r.merge, r.target, r.error], [true, null, ko('plan.noMerge')]);
  });
});

test('프로젝트를 못 찾은 항목은 받을 곳 없이 돌려준다', () => {
  // [L2·EP·invalid]
  const r = resolveItem(item('테스트 돌려', false), null);
  assert.deepEqual([r.path, r.name, r.target, r.text], [null, null, null, '테스트 돌려']);
});

// ---------- 채팅은 숫자, 프로젝트는 글자, "N번"과 "끝나면" ----------
test('글자는 프로젝트의 자리다. 소문자는 줄 맨 앞에서만, 뒤에 영문·숫자가 붙은 것은 번호가 아니다', () => {
  assert.deepEqual(parseNumbers('B/ 새 화면\n36/ 테스트'), [{ n: 2, text: '새 화면' }, { no: 36, text: '테스트' }]);
  assert.deepEqual(parseNumbers('4, B/ 보고해'), [{ no: 4, text: '보고해' }, { n: 2, text: '보고해' }]); assert.deepEqual(parseNumbers('b/ 새 화면'), [{ n: 2, text: '새 화면' }]); assert.equal(parseNumbers('AA/ 봐')[0].n, 27);
  assert.deepEqual(p('5/ 폴더 b/ 안을 봐'), [[5, '폴더 b/ 안을 봐']]);
  for (const t of ['A/B 테스트 해', 'I/O 고쳐', 'src/ 고쳐', 'ui/ 고쳐', '1-2/ 고쳐', '2026-12/ 보고서']) assert.equal(parseNumbers(t), null, t);
});
test('"36번 커밋해"도 번호다. 줄 맨 앞이나 쉼표 뒤가 아닌 "3번"은 글이다', () => {
  assert.deepEqual(p('36번 커밋해, 4번은 테스트 돌리고, 5번에 문서 봐 줘'), [[36, '커밋해'], [4, '테스트 돌리기'], [5, '문서 봐 줘']]);
  assert.deepEqual(p('4, 5번 커밋해'), [[4, '커밋해'], [5, '커밋해']]); assert.deepEqual(p('1/ 테스트 3번 돌려'), [[1, '테스트 3번 돌려']]);
  for (const t of ['테스트 3번 돌려', '이번 주 일정', '3번째 줄 고쳐']) assert.equal(parseNumbers(t), null, t);
});
test('"7번 끝나면 8번에 …"는 7번이 끝난 뒤 8번에 시키는 말이다', () => {
  assert.deepEqual(parseNumbers('7번 끝나면 8번에 이어서 해'), [{ no: 8, after: 7, text: '이어서 해' }]); assert.deepEqual(parseNumbers('7/ 끝나면 B/ 새 화면 만들어'), [{ n: 2, after: 7, text: '새 화면 만들어' }]);
  for (const w of ['when done', 'once finished,', '終わったら', '完成后，']) assert.deepEqual(parseNumbers(`7/ ${w} 8/ go`), [{ no: 8, after: 7, text: 'go' }]);
  assert.deepEqual(parseNumbers('7/ done 8/ go'), [{ no: 7, text: 'done' }, { no: 8, text: 'go' }]);
  assert.deepEqual(parseNumbers('7번 끝나면 8번에 맞추고, 4번은 테스트'), [{ no: 8, after: 7, text: '맞추기' }, { no: 4, text: '테스트' }]);
});
test('쓰는 동안에는 번호만 쓴 것도 돌려준다. 나눌 때는 할 말이 없는 번호를 버린다', () => {
  assert.deepEqual(splitNumbers('12/', { all: true }).parts, [{ no: 12, text: '' }]); assert.deepEqual(splitNumbers('12/').parts, []);
});
test('"커밋해"는 머지할 작업이 없으면 받을 작업 방의 AI에게 간다', () => {
  const room = { kind: 'room', id: 'r1', title: '방', status: 'waiting' };
  for (const text of ['커밋해', 'commit', 'コミットして', '提交一下']) { const r = resolveItem({ text, merge: true }, { path: '~/a', name: 'a', target: room, mergeTarget: null }); assert.deepEqual([r.merge, r.target?.id, r.error], [false, 'r1', null], text); }
});
