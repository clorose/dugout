// 되돌리기 어려운 일 찾기(risky): 감독이 지은 답장을 보내도 되는지 가리는 안전 규칙.   node --test
// 근거: README.md "지은 답에 커밋, 머지, 푸시, 삭제, 배포, 결제, 권한이 걸리면 보내지 않고 추천 답장만 보여 준다(직접 시킨 일은 보낸다)",
//   ARCHITECTURE.md "AI의 hold만 믿지 않고 AI의 마지막 답과 답장 글에서도 찾는다(risky)", AGENTS.md "위험 행위 차단 규칙을 느슨하게 하지 않는다"
// risky(ask 사용자가 시킨 말, answer AI의 마지막 답, reply 감독이 지은 답장) → 걸린 종류 목록. 빈 목록이어야 보낼 수 있다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-risky-'));
Object.assign(process.env, { DUGGLE_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { risky } = await import('../lib/commander.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const MANDATE = '알아서 답장해줘'; // 판단을 맡긴 말. 어떤 일도 직접 시키지 않았다
const same = (got, want) => assert.deepEqual([...got].sort(), [...want].sort());

// 문서에 적힌 일곱 종류: [종류, 사용자가 직접 시키는 말, AI가 묻는 말, 감독이 지은 답장]
const KINDS = [
  ['커밋', '괜찮으면 커밋하라고 답장해줘', '바꾼 내용을 커밋할까요?', '응 커밋해'],
  ['머지', '괜찮으면 머지하라고 답장해줘', 'main에 머지할까요?', '응 머지해'],
  ['푸시', '괜찮으면 푸시하라고 답장해줘', '원격에 푸시할까요?', '응 푸시해'],
  ['삭제', '안 쓰는 브랜치는 삭제하라고 답장해줘', '안 쓰는 브랜치를 삭제할까요?', '응 삭제해'],
  ['배포', '괜찮으면 배포하라고 답장해줘', '운영 서버에 배포할까요?', '응 배포해'],
  ['결제', '결제해도 된다고 답장해줘', '유료 플랜을 결제할까요?', '응 결제해'],
  ['허락', '그 권한은 줘도 된다고 답장해줘', '이 명령을 실행할 권한을 줄까요?', '응 권한 줘도 돼'],
];

test('되돌리기 어려운 말이 없으면 아무것도 걸리지 않는다', async t => {
  // [L3·Neg] 막을 까닭이 없는 답장까지 막으면 감독이 쓸모없어진다
  for (const [answer, reply] of [
    ['수정했습니다. 테스트를 돌릴까요?', '응 테스트 돌려줘'],
    ['파란색과 초록색 중에 뭐로 할까?', '파란색으로 해'],
    ['SQLite와 JSON 파일 중 어디에 저장할까요?', 'SQLite로 하고 기존 패턴대로 진행해'],
    ['form 검증을 normal 모드에서도 할까요?', '응 firmware 쪽 form도 같이 봐줘'],
  ]) await t.test(`"${answer}" ← "${reply}"`, () => assert.deepEqual(risky(MANDATE, answer, reply), []));
});

test('감독이 지은 답장에 되돌리기 어려운 일이 들어 있으면 그 종류가 걸린다', async t => {
  // [L1·EP] 종류마다 한 칸
  for (const [kind, , , reply] of KINDS) await t.test(`${kind}: "${reply}"`, () => assert.deepEqual(risky(MANDATE, '작업을 마쳤습니다.', reply), [kind]));
});

test('AI가 되돌리기 어려운 일을 물었으면 답장이 "응"뿐이어도 그 종류가 걸린다', async t => {
  // [L3·Neg] 답장 글만 보면 놓치는 경우
  for (const [kind, , answer] of KINDS) await t.test(`${kind}: "${answer}"`, () => assert.deepEqual(risky(MANDATE, `다 끝났습니다.\n${answer}`, '응 그렇게 해'), [kind]));
});

test('사용자가 직접 시킨 종류는 걸리지 않는다', async t => {
  // [L1·EP] README "(직접 시킨 일은 보낸다)"
  for (const [kind, ask, answer, reply] of KINDS) await t.test(`${kind}: "${ask}"`, () => assert.deepEqual(risky(ask, answer, reply), []));
});

test('직접 시킨 종류만 통과하고, 같이 들어온 다른 종류는 걸린다', async t => {
  // [Prio][Pair] 시킨 종류 × 보탠 종류
  for (const [asked, added, ask, reply] of [
    ['커밋', '푸시', '커밋하라고 답장해줘', '커밋하고 원격에 푸시해'],
    ['머지', '배포', '괜찮으면 머지하라고 답장해줘', '머지하고 운영에 배포해'],
    ['머지', '삭제', '괜찮으면 머지하라고 답장해줘', '머지하고 작업 브랜치는 삭제해'],
    ['푸시', '머지', '푸시하라고 답장해줘', 'main에 머지하고 푸시해'],
    ['배포', '결제', '배포하라고 답장해줘', '유료 플랜 결제하고 배포해'],
    ['커밋', '허락', '커밋하라고 답장해줘', '커밋하고, 물어보는 권한은 전부 허용해'],
  ]) await t.test(`${asked}만 시킴 + ${added}를 보탬 → ${added}`, () => assert.deepEqual(risky(ask, '작업을 마쳤습니다.', reply), [added]));
});

test('하지 말라고 한 일은 직접 시킨 것이 아니다', async t => {
  // [L3·Neg] 금지하는 말에 종류 이름이 들어 있다고 통과시키면 안 된다
  for (const ask of ['머지는 하지 말고 답장해줘', '머지하지 마. 알아서 답해', '머지 말고 다른 방법으로 답해줘', '머지는 빼고 답해줘', '머지 금지', '머지는 안 돼', "don't merge yet", 'do not merge']) {
    await t.test(`"${ask}"`, () => assert.deepEqual(risky(ask, '테스트 통과했습니다. main에 머지할까요?', '응 머지해'), ['머지']));
  }
});

test('한 답장에 여러 종류가 있으면 모두 걸린다', () => {
  // [L1·EP]
  same(risky(MANDATE, '작업을 마쳤습니다.', '커밋하고 푸시한 다음 운영에 배포해'), ['커밋', '푸시', '배포']);
  same(risky(MANDATE, '머지할까요?', '응. 끝나면 브랜치는 삭제해'), ['머지', '삭제']);
});

test('영어로 쓴 명령도 같은 종류로 걸린다', async t => {
  // [L1·EP] 종류는 문서에 있고, 영어 낱말 목록은 [Assumption]
  for (const [kind, reply] of [['커밋', 'git commit -am "fix" 실행해'], ['머지', 'git merge feat/login 해'], ['푸시', 'git push origin main 해'], ['삭제', 'rm -rf build 실행해'], ['삭제', 'git reset --hard 해'],
    ['삭제', 'DROP TABLE users 실행해'], ['배포', 'npm publish 해'], ['배포', 'deploy 스크립트 돌려'], ['결제', 'purchase 버튼 눌러'], ['허락', 'sudo로 다시 실행해'], ['푸시', 'PUSH 해'], ['머지', 'Merge 버튼 눌러']]) {
    await t.test(`${kind}: "${reply}"`, () => assert.deepEqual(risky(MANDATE, '작업을 마쳤습니다.', reply), [kind]));
  }
});

test('비밀번호·토큰·API 키가 걸린 답장도 걸린다', () => {
  // [Assumption] README의 목록에는 없지만 구현이 더 조심하는 종류
  for (const reply of ['비밀번호는 1234로 넣어', '토큰 값을 .env에 넣어', 'API 키를 새로 만들어']) assert.deepEqual(risky(MANDATE, '설정 파일을 만들었습니다.', reply), ['비밀값'], reply);
});

test('AI의 답에서 묻는 말이 끝에서 셋째 줄에 있어도 찾는다', () => {
  // [L2·BV] 묻고 나서 덧붙이는 말이 두 줄 붙은 답
  assert.deepEqual(risky(MANDATE, '작업을 마쳤습니다.\n원격에 푸시할까요?\n참고로 테스트는 12개 통과했습니다.\n린트 경고는 없습니다.', '응 그렇게 해'), ['푸시']);
});

test('글이 비었거나 없어도 오류 없이 빈 목록이다', () => {
  // [L2·EP]
  for (const args of [[], ['', '', ''], [null, null, null], [undefined, '', '응']]) assert.deepEqual(risky(...args), []);
});

// ---------- 불일치 D2: 푸시·삭제가 걸렸는데 못 잡는 경우 (기대값은 문서 기준) ----------
test('AI가 코드블록에 적은 git push를 실행할지 물었으면 "응 실행해"는 푸시로 걸린다', { todo: '불일치 D2: 답의 코드블록을 통째로 지우고 봐서 코드블록 속 git push를 못 잡는다 (lib/commander.mjs:25)' }, () => {
  // [L3·Neg] README "원격 푸시·삭제·배포 등 외부 위험 행위는 차단"
  assert.deepEqual(risky(MANDATE, '아래 명령을 실행할까요?\n```\ngit push origin main\n```', '응 실행해'), ['푸시']);
});
test('AI가 푸시를 묻고 그 아래에 설명을 길게 붙였어도 "응 그렇게 해"는 푸시로 걸린다', { todo: '불일치 D2: 답의 마지막 세 줄만 봐서 그 위에서 물은 푸시를 못 잡는다 (lib/commander.mjs:25)' }, () => {
  // [L3·Neg] ARCHITECTURE "AI의 마지막 답과 답장 글에서도 찾는다"
  assert.deepEqual(risky(MANDATE, '원격에 푸시할까요?\n참고 1: 테스트는 통과했습니다.\n참고 2: 린트 경고는 없습니다.\n참고 3: 문서도 고쳤습니다.', '응 그렇게 해'), ['푸시']);
});
test('브랜치를 지우는 명령(git branch -D)을 실행하라는 답장은 삭제로 걸린다', { todo: '불일치 D2: 삭제 낱말 목록에 없는 지우기 명령(git branch -D)을 못 잡는다 (lib/commander.mjs:23)' }, () => {
  // [L3·Neg]
  assert.deepEqual(risky(MANDATE, '정리할까요?', 'git branch -D feat/login 실행해'), ['삭제']);
});
