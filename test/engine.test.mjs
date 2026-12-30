// 엔진: 명령 읽기, 채널(프로젝트)의 참가자·의장 설정, 시작할 참가자와 글 정하기, 방 만들기, 시작 전 초안 (AI를 부르지 않는다)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-engine-')), root = join(tmp, 'root'), work = join(tmp, 'work');
for (const d of [root, work, join(tmp, 'home')]) mkdirSync(d, { recursive: true });
// 진짜 데이터 폴더·홈·git 설정을 읽지 않게 한다
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, HOME: join(tmp, 'home'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const E = await import('../lib/engine.mjs');
const R = await import('../lib/room.mjs');
const { adapters } = await import('../adapters/index.mjs');
const { canIsolate } = await import('../lib/sandbox.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

let seq = 0;
const key = () => `channel-${++seq}`; // 테스트마다 다른 채널(프로젝트)
const cmd = (k, text) => E.projectCommand(k, E.parseCommand(text));
const rooms = () => readdirSync(root).filter(f => !f.startsWith('.') && R.isRoom(join(root, f)));
const says = re => e => { assert.match(e.message, re); return true; };
// 모델 목록은 CLI가 알려 주는 것이라 테스트가 정한 목록으로 바꿔 끼운다 (진짜 CLI와 ~/.codex를 읽지 않는다)
function fakeModels(t) {
  const list = { claude: [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }], codex: [{ id: 'gpt-5.1', name: 'GPT-5.1' }], glm: [], agy: [] };
  for (const cli of Object.keys(list)) t.mock.method(adapters[cli], 'models', async () => list[cli]);
}
const git = (cwd, ...args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
// 커밋 하나가 있는 저장소
function repo() {
  const dir = realpathSync(mkdtempSync(join(tmp, 'repo-')));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'pay.ts'), 'export const fee = 100;\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

// ---------- 명령 읽기 ----------
test('명령: 느낌표에 붙은 낱말이 명령이고 나머지는 그대로 인자다', async t => {
  // [L1·EP] README Discord 표 "`!초대 이름`", "`!참가자`", "스레드에 `!중단`"
  const rows = [
    ['!초대 클로드:opus, 코덱스', { name: '초대', args: '클로드:opus, 코덱스' }],
    ['!참가자', { name: '참가자', args: '' }],
    ['  !중단  ', { name: '중단', args: '' }],
    ['!작업   로그인 버그 고쳐  ', { name: '작업', args: '로그인 버그 고쳐' }],
    ['!레드팀 결제를 새로 짜자\n환불도 같이 본다', { name: '레드팀', args: '결제를 새로 짜자\n환불도 같이 본다' }],
  ];
  for (const [text, want] of rows) await t.test(JSON.stringify(text), () => assert.deepEqual(E.parseCommand(text), want));
});

test('명령: README에 적힌 영어 명령은 같은 뜻의 한국어 명령으로 읽는다', async t => {
  // [DT] README "영어로도 쓸 수 있다: !participants, !invite, !kick, …". 한국어 이름은 README Discord 표에서 가져왔다
  const rows = { participants: '참가자', invite: '초대', kick: '내보내기', order: '순서', isolate: '격리', unisolate: '격리해제', folder: '폴더', task: '작업', debate: '토론', review: '토론', redteam: '레드팀', codereview: '코드리뷰', ideas: '아이디어', role: '역할', start: '시작', cancel: '취소', stop: '중단', merge: '머지', discard: '버리기', briefing: '브리핑', notify: '알림' };
  for (const [en, ko] of Object.entries(rows)) await t.test(`!${en} → !${ko}`, () => assert.deepEqual(E.parseCommand(`!${en} my-app`), { name: ko, args: 'my-app' }));
  // README 목록에는 없지만 명령 안내(ENGLISH_HELP)가 사용자에게 알려 주는 두 개
  for (const [en, ko] of [['chair', '의장'], ['take', '가져오기']]) await t.test(`!${en} → !${ko} (안내 문구에만 있음)`, () => {
    assert.ok(E.ENGLISH_HELP.includes(`!${en}`));
    assert.deepEqual(E.parseCommand(`!${en}`), { name: ko, args: '' });
  });
});

test('명령: 영어는 대소문자를 가리지 않고, 풀어 쓴 한글(NFD)도 같은 명령이다', async t => {
  // [L2·EP] [Assumption] 문서에는 없다. 폰 자판이 첫 글자를 대문자로 바꾸고, macOS는 한글을 풀어 보낼 때가 있다
  await t.test('!Invite', () => assert.deepEqual(E.parseCommand('!Invite gpt'), { name: '초대', args: 'gpt' }));
  await t.test('!REDTEAM', () => assert.deepEqual(E.parseCommand('!REDTEAM 결제 계획'), { name: '레드팀', args: '결제 계획' }));
  await t.test('NFD 한글', () => assert.deepEqual(E.parseCommand('!토론 주제'.normalize('NFD')).name, '토론'));
});

test('명령이 아닌 글은 명령으로 읽지 않는다', async t => {
  // [L3·Neg] README "채널에 주제만: 그냥 토론". 주제 글이 명령으로 읽히면 토론이 시작되지 않는다
  for (const text of ['랭킹 기준을 정하자', '! 토론 주제', '!', '먼저 !토론 써 봐', '!!토론', '']) await t.test(JSON.stringify(text), () => assert.equal(E.parseCommand(text), null));
});

test('명령: 주제가 "역할"로 시작해도 역할 명령으로 바꾸지 않는다', async t => {
  // [L3·Neg] "!클로드2 역할 크리틱"만 역할 명령으로 받는다(참가자 이름일 때). 다른 명령의 주제를 가로채면 안 된다
  await t.test('!토론 역할 …', () => assert.deepEqual(E.parseCommand('!토론 역할 나누기를 어떻게 할까'), { name: '토론', args: '역할 나누기를 어떻게 할까' }));
  await t.test('!작업 role …', () => assert.deepEqual(E.parseCommand('!작업 role 문서 정리해'), { name: '작업', args: 'role 문서 정리해' }));
});

test('낱말 나누기: 띄어쓰기와 쉼표로 나눈다', () => {
  // [L1·EP] README "`!초대 클쨩:opus, Claude:haiku`"처럼 쉼표와 띄어쓰기를 섞어 쓴다
  assert.deepEqual(E.words('클쨩:opus, Claude:haiku  코덱스,GLM'), ['클쨩:opus', 'Claude:haiku', '코덱스', 'GLM']);
  assert.deepEqual(E.words(' , '), []);
});

// ---------- 채널의 참가자 ----------
test('참가자를 안 정한 채널은 Claude와 Codex이고 의장은 Claude다', async () => {
  // [L1·EP] README "참가자를 안 정한 채널은 Claude와 Codex다", "Discord 토론도 의장(기본 Claude)이 진행한다", "먼저 말할 참가자 (⭐)"
  const k = key();
  assert.deepEqual(E.seatsOf(k), [{ cli: 'claude', model: null }, { cli: 'codex', model: null }]);
  assert.equal(E.hasSeats(k), false);
  assert.equal(E.chairOf(k), 'claude');
  const { text } = await cmd(k, '!참가자');
  assert.match(text, /\*\*Claude ⭐, Codex\*\*/);
  assert.match(text, koRe('eng.chairIs', { name: 'Claude' }));
  assert.equal(E.hasSeats(k), false, '보기만 해서는 저장하지 않는다');
});

test('!초대: 적은 순서대로 뒤에 붙고 다른 채널에는 영향이 없다', async t => {
  // [L1·EP] README "`!초대 이름`", "명령을 채널에 쓰면 그 채널의 다음 토론부터" · [L3·Neg] 다른 채널
  fakeModels(t);
  const k = key(), other = key();
  const { text } = await cmd(k, '!초대 z.ai AGY');
  assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['claude', 'codex', 'glm', 'agy']);
  assert.match(text, /\*\*Claude ⭐, Codex, GLM, Antigravity\*\*/);
  assert.match(text, koRe('eng.fromNext'));
  assert.equal(E.hasSeats(k), true);
  assert.deepEqual(E.seatsOf(other), [{ cli: 'claude', model: null }, { cli: 'codex', model: null }]);
  assert.equal(E.hasSeats(other), false);
});

test('!초대: 같은 AI를 모델을 달리해 또 넣으면 번호와 모델로 구분해 보여 준다', async t => {
  // [L1·EP] README "같은 CLI를 여러 번 넣을 수 있고, 자리마다 모델을 따로 정한다 … 이름은 Claude 1, Claude 2…"
  fakeModels(t);
  const k = key();
  const { text } = await cmd(k, '!초대 클로드:opus');
  assert.deepEqual(E.seatsOf(k), [{ cli: 'claude', model: null }, { cli: 'codex', model: null }, { cli: 'claude', model: 'opus' }]);
  assert.match(text, /\*\*Claude 1 ⭐, Codex, Claude 2 \(opus\)\*\*/);
});

test('!초대: 모르는 이름이나 없는 모델이면 이유를 알리고 참가자를 바꾸지 않는다', async t => {
  // [L2·EP·invalid] 원인마다 따로 · [L3·Neg] 실패하면 저장하지 않는다
  fakeModels(t);
  for (const [name, text, why] of [['모르는 이름', '!초대 GLM 바드', koRe('err.memberUnknown', { name: '바드' })], ['없는 모델', '!초대 클로드:없는거', koRe('err.modelMissing', { name: 'Claude', word: '없는거' })]]) await t.test(name, async () => {
    const k = key();
    assert.match((await cmd(k, text)).text, why);
    assert.equal(E.hasSeats(k), false);
    assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['claude', 'codex']);
  });
});

test('!내보내기: 셋에서 하나를 빼면 둘이 남고, 둘에서는 뺄 수 없다', async t => {
  // [L2·BV] 3명(뺌) / 2명(못 뺌). README "토론은 둘 이상이 남아 있어야 해서 둘일 때는 내보낼 수 없다"
  fakeModels(t);
  const k = key();
  await cmd(k, '!초대 GLM');
  assert.match((await cmd(k, '!내보내기 코덱스')).text, /\*\*Claude ⭐, GLM\*\*/);
  assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['claude', 'glm']);
  assert.equal((await cmd(k, '!내보내기 GLM')).text, ko('eng.needTwo'));
  assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['claude', 'glm']);
});

test('!내보내기: 같은 AI가 여럿이면 번호로 고른 자리만 뺀다', async t => {
  // [L1·EP] README "같은 AI가 여럿이면 `!내보내기 클로드2`처럼 번호를 붙인다" · [L3·Neg] 번호 없는 이름으로는 아무도 빼지 않는다
  fakeModels(t);
  const k = key();
  await cmd(k, '!초대 클로드:opus');
  assert.match((await cmd(k, '!내보내기 클로드')).text, koRe('err.memberAmbiguous', { name: '클로드', list: 'Claude1, Claude2' }));
  assert.equal(E.seatsOf(k).length, 3);
  await cmd(k, '!내보내기 클로드1');
  assert.deepEqual(E.seatsOf(k), [{ cli: 'codex', model: null }, { cli: 'claude', model: 'opus' }]);
});

test('!내보내기: 채널에 없는 참가자면 없다고 알린다', async () => {
  // [L2·EP·invalid] 원인: 채널에 없음
  const k = key();
  assert.equal((await cmd(k, '!내보내기 GLM')).text, ko('err.memberNotInChannel', { name: 'GLM' }));
  assert.equal(E.hasSeats(k), false);
});

test('!순서: 적은 참가자를 맨 앞(⭐)에 세우고 나머지는 원래 순서대로 둔다', async t => {
  // [L1·EP] README "`!순서 이름`으로 적은 참가자를 맨 앞에 세운다(⭐)"
  fakeModels(t);
  const k = key();
  await cmd(k, '!초대 GLM');
  assert.match((await cmd(k, '!순서 코덱스')).text, /\*\*Codex ⭐, Claude, GLM\*\*/);
  assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['codex', 'claude', 'glm']);
  await t.test('여럿을 적으면 적은 순서대로 앞에 선다', async () => {
    await cmd(k, '!순서 GLM 클로드');
    assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['glm', 'claude', 'codex']);
  });
  await t.test('없는 참가자면 순서를 바꾸지 않는다', async () => {
    assert.equal((await cmd(k, '!순서 제미나이')).text, ko('err.memberNotInChannel', { name: '제미나이' }));
    assert.deepEqual(E.seatsOf(k).map(s => s.cli), ['glm', 'claude', 'codex']);
  });
});

test('!격리와 !격리해제: 자물쇠가 붙었다가 떨어진다', { skip: !canIsolate() && '이 기기는 격리(sandbox-exec·bwrap)를 못 쓴다' }, async () => {
  // [ST] 안 격리 → 격리 → 안 격리. README "격리 (파일 못 읽게): `!격리 이름`, `!격리해제 이름`", "격리된 참가자(🔒)"
  const k = key();
  const on = await cmd(k, '!격리 GPT');
  assert.match(on.text, /\*\*Claude ⭐, Codex 🔒\*\*/);
  assert.ok(on.text.includes(E.HELP_ISOLATE));
  assert.deepEqual(E.seatsOf(k).map(s => !!s.isolated), [false, true]);
  const off = await cmd(k, '!격리해제 GPT');
  assert.match(off.text, /\*\*Claude ⭐, Codex\*\*/);
  assert.deepEqual(E.seatsOf(k).map(s => !!s.isolated), [false, false]);
});

test('이름 없이 쓴 명령이나 모르는 명령에는 쓸 수 있는 명령을 알려 주고 아무것도 바꾸지 않는다', async t => {
  // [L2·EP] README Discord 표의 명령 목록 · [L3·Neg] 안내만 하고 저장하지 않는다
  for (const text of ['!초대', '!내보내기', '!순서', '!격리', '!help', '!없는명령 클로드']) await t.test(text, async () => {
    const k = key(), r = await cmd(k, text);
    assert.match(r.text, koRe('eng.channelHelp')); for (const s of ko('eng.commands').match(/`![^`]+`/g)) assert.ok(r.text.includes(s), s);
    assert.equal(E.hasSeats(k), false);
  });
});

test('채널의 !역할은 이름만 써도 되는 역할을 알려 준다', async () => {
  // [L1·EP] README "크리틱 같은 아는 이름만 쓰면 기본 할 일이 붙는다", "역할 보기·바꾸기 (토론 스레드)"
  const { text } = await cmd(key(), '!역할');
  for (const name of ['critic', 'skeptic', 'attack', 'defense', 'prosecutor', 'advocate'].map(d => ko(`duty.${d}.name`))) assert.ok(text.includes(`**${name}**`), name);
});

// ---------- 채널의 의장 ----------
test('!의장: 이름을 주면 그 AI가, 모델을 붙이면 그 모델이 다음 토론의 의장이다', async t => {
  // [L1·EP] README "의장 바꾸기·끄기 (채널): `!의장 이름`", "`--chair claude:opus`"
  fakeModels(t);
  await t.test('이름만', async () => { const k = key(); const { text } = await cmd(k, '!의장 코덱스'); assert.match(text, koRe('eng.chairIs', { name: 'Codex' })); assert.match(text, koRe('eng.fromNext')); assert.equal(E.chairOf(k), 'codex'); });
  await t.test('이름:모델', async () => { const k = key(); assert.match((await cmd(k, '!의장 클로드:opus')).text, koRe('eng.chairIs', { name: 'Claude(opus)' })); assert.equal(E.chairOf(k), 'claude:opus'); });
  await t.test('인자 없이 쓰면 보기만 한다', async () => { const k = key(); await cmd(k, '!의장 코덱스'); assert.match((await cmd(k, '!의장')).text, koRe('eng.chairIs', { name: 'Codex' })); assert.equal(E.chairOf(k), 'codex'); });
});

test('!의장 없음: 의장을 끄면 찬반으로 끝낸다고 알리고, 다시 켤 수 있다', async t => {
  // [ST] 기본(Claude) → 없음 → Codex. README "`!의장 없음`이면 찬반 투표로 끝낸다" · [L3·Neg] 다른 채널의 의장은 그대로
  fakeModels(t);
  const k = key(), other = key();
  assert.match((await cmd(k, '!의장 없음')).text, koRe('eng.chairNone'));
  assert.equal(E.chairOf(k), null);
  assert.equal(E.chairOf(other), 'claude');
  await cmd(k, '!의장 코덱스');
  assert.equal(E.chairOf(k), 'codex');
});

test('!의장: 끄는 말은 없음·끄기·none·off 모두 받는다', async t => {
  // [L2·EP] "없음"은 README, 나머지 셋은 [Assumption] (문서에 없다. 영어 명령 !chair와 짝)
  for (const word of ['없음', '끄기', 'none', 'OFF']) await t.test(word, async () => { const k = key(); await cmd(k, `!의장 ${word}`); assert.equal(E.chairOf(k), null); });
});

test('!의장: 모르는 이름이면 이유를 알리고 의장을 바꾸지 않는다', async t => {
  // [L2·EP·invalid] · [L3·Neg] 꺼 둔 의장이 실패한 명령 때문에 켜지면 안 된다
  fakeModels(t);
  const k = key();
  await cmd(k, '!의장 없음');
  assert.match((await cmd(k, '!의장 바드')).text, koRe('err.memberUnknown', { name: '바드' }));
  assert.equal(E.chairOf(k), null);
});

// ---------- 시작할 참가자와 글 ----------
test('토론 준비: 채널 참가자 전원이 말하고, 제목은 첫 줄이다', async () => {
  // [L1·EP] README "채널에 주제만: 그냥 토론", "토론방 = 스레드 (채널에 메시지를 쓰면 생긴다)"
  const text = '랭킹은 최근 7일 기준으로 할까?\n주말 편차도 같이 보자';
  assert.deepEqual(await E.prepareRoom({ key: key(), text }), { seats: [{ cli: 'claude', model: null }, { cli: 'codex', model: null }], text, title: '랭킹은 최근 7일 기준으로 할까?' });
});

test('토론 준비: 제목은 첫 줄의 30자까지다', async t => {
  // [L2·BV] 30자 / 31자 · [Assumption] 길이 30은 문서에 없다
  await t.test('30자는 그대로', async () => assert.equal((await E.prepareRoom({ key: key(), text: '가'.repeat(30) })).title, '가'.repeat(30)));
  await t.test('31자는 30자로', async () => assert.equal((await E.prepareRoom({ key: key(), text: `${'나'.repeat(30)}다` })).title, '나'.repeat(30)));
});

test('토론 준비: 글이 없으면 시작하지 않는다', async () => {
  // [L2·EP·invalid]
  assert.deepEqual(await E.prepareRoom({ key: key(), text: '' }), { error: ko('eng.needText') });
});

test('작업 준비: 이름을 안 쓰면 채널 맨 앞(⭐)이 맡고 글은 그대로 간다', async t => {
  // [L1·EP] README "첫 단어가 참가자 이름이면 그 AI가, 아니면 채널 참가자의 맨 앞(⭐)이 맡는다" · [L3·Neg] 이름이 아닌 첫 단어는 할 일에 남는다
  fakeModels(t);
  const k = key();
  assert.deepEqual(await E.prepareRoom({ key: k, text: '로그인 버그 고쳐', task: true }), { seats: [{ cli: 'claude', model: null }], text: '로그인 버그 고쳐', title: '로그인 버그 고쳐' });
  await t.test('!순서로 맨 앞을 바꾸면 그 참가자가 맡는다', async () => {
    // [Seq] !순서 → !작업
    await cmd(k, '!순서 코덱스');
    assert.deepEqual((await E.prepareRoom({ key: k, text: '문서 정리해', task: true })).seats, [{ cli: 'codex', model: null }]);
  });
});

test('작업 준비: 첫 단어가 참가자 이름이면 그 AI가 맡고 이름은 할 일에서 뺀다', async () => {
  // [L1·EP] README "`!작업 코덱스 할 일`"
  assert.deepEqual(await E.prepareRoom({ key: key(), text: '짚쨩 테스트 추가해', task: true }), { seats: [{ cli: 'codex', model: null }], text: '테스트 추가해', title: '테스트 추가해' });
});

test('작업 준비: 이름으로 부른 AI는 채널에 정해 둔 모델과 격리를 따른다', async () => {
  // [L1·EP] README "채널 참가자의 모델과 격리 설정을 따른다"
  const k = key();
  E.saveSeats(k, [{ cli: 'claude', model: null }, { cli: 'codex', model: 'gpt-5.1', isolated: true }]);
  assert.deepEqual((await E.prepareRoom({ key: k, text: '코덱스 환불 버그 고쳐', task: true })).seats, [{ cli: 'codex', model: 'gpt-5.1', isolated: true }]);
});

test('작업 준비: 채널에 없는 AI도 이름으로 부르면 기본 모델로 맡는다', async t => {
  // [L1·EP] README "`!작업 코덱스 할 일`" (이름이면 그 AI). 모델을 붙여 부를 수도 있다
  fakeModels(t);
  const k = key();
  const plain = await E.prepareRoom({ key: k, text: 'GLM 캐시 만료 고쳐', task: true });
  assert.deepEqual([plain.seats.map(s => [s.cli, s.model, !!s.isolated]), plain.text], [[['glm', null, false]], '캐시 만료 고쳐']);
  const model = await E.prepareRoom({ key: k, text: '클로드:opus 캐시 만료 고쳐', task: true });
  assert.deepEqual([model.seats.map(s => [s.cli, s.model]), model.text], [[['claude', 'opus']], '캐시 만료 고쳐']);
});

test('작업 준비: 할 일이 없으면 시작하지 않고 쓰는 법을 알려 준다', async t => {
  // [L2·EP·invalid] 원인마다 따로: 빈 글 / 이름만 / 없는 모델
  fakeModels(t);
  await t.test('빈 글', async () => assert.match((await E.prepareRoom({ key: key(), text: '', task: true })).error, koRe('eng.needTask')));
  await t.test('이름만', async () => assert.match((await E.prepareRoom({ key: key(), text: '코덱스', task: true })).error, koRe('eng.needTask')));
  await t.test('없는 모델', async () => assert.match((await E.prepareRoom({ key: key(), text: '클로드:없는거 고쳐', task: true })).error, koRe('err.modelMissing', { name: 'Claude', word: '없는거' })));
});

test('가져간 변경 안내: 가져간 파일이 있을 때만 개수를 붙인다', async t => {
  // [L2·BV] 0개 / 2개. README "원래 폴더의 커밋 안 된 변경(새 파일 포함)도 가져가서 시작한다" · [Assumption] 문구
  await t.test('워크트리 없음', () => assert.equal(E.carriedNote(null), ''));
  await t.test('0개', () => assert.equal(E.carriedNote({ carried: {} }), ''));
  await t.test('2개', () => assert.equal(E.carriedNote({ carried: { 'pay.ts': 'abc', 'old.ts': null } }), ko('eng.carried', { n: '2' })));
});

// ---------- 방 만들기 ----------
test('토론 방 만들기: 채널의 참가자와 의장으로 방을 만들고 어느 채널 것인지 적어 둔다', () => {
  // [L1·EP] README "Discord 토론도 의장(기본 Claude)이 진행한다" · 부작용: 데이터 폴더에 방이 생긴다
  const k = key(), before = rooms().length;
  const { dir, state, header } = E.openRoom({ key: k, cwd: work, seats: E.seatsOf(k), title: '랭킹 기준 정하기' });
  assert.equal(rooms().length, before + 1);
  assert.ok(dir.startsWith(root + '/') && dir.endsWith('랭킹-기준-정하기'));
  const saved = R.loadState(dir);
  assert.deepEqual([saved.mode, saved.project, saved.cwd, saved.title, saved.first], ['debate', k, work, '랭킹 기준 정하기', 'claude']);
  assert.deepEqual(saved.members.map(m => m.id), ['claude', 'codex']);
  assert.deepEqual([saved.chair.id, saved.chair.cli, saved.chair.model], ['chair', 'claude', null]);
  assert.deepEqual(state, saved);
  assert.equal(header, ko('eng.header', { summary: `Claude, Codex${ko('eng.headChair', { name: 'Claude' })} · ${ko('eng.whereFolder', { path: work })}` }));
});

test('토론 방 만들기: 의장을 꺼 둔 채널은 의장 없이, 모델을 정한 채널은 그 모델의 의장으로 만든다', async t => {
  // [DT] README "`!의장 없음`이면 찬반 투표로 끝낸다", "`!의장 클로드:opus`"
  fakeModels(t);
  await t.test('의장 없음', async () => {
    const k = key(); await cmd(k, '!의장 없음');
    const { state, header } = E.openRoom({ key: k, cwd: work, seats: E.seatsOf(k), title: '의장 없는 토론' });
    assert.equal(state.chair, null);
    assert.doesNotMatch(header, koRe('common.chair'));
  });
  await t.test('의장 클로드:opus', async () => {
    const k = key(); await cmd(k, '!의장 클로드:opus');
    const { state, header } = E.openRoom({ key: k, cwd: work, seats: E.seatsOf(k), title: '오퍼스 의장 토론' });
    assert.deepEqual([state.chair.cli, state.chair.model], ['claude', 'opus']);
    assert.match(header, koRe('eng.headChair', { name: 'Claude(opus)' }));
  });
});

test('토론 방 만들기: 작업 폴더 없이도 만든다', () => {
  // [L2·EP] README "`#토론`(또는 `#debate`)은 작업 폴더 없이 토론한다"
  const k = key();
  const { dir, state, header } = E.openRoom({ key: k, cwd: null, seats: E.seatsOf(k), title: '폴더 없는 토론' });
  assert.equal(state.cwd, dir);
  assert.match(header, koRe('eng.whereNone'));
});

test('토론 방 만들기: 자리마다 정한 모델과 격리가 참가자에게 그대로 간다', { skip: !canIsolate() && '이 기기는 격리(sandbox-exec·bwrap)를 못 쓴다' }, () => {
  // [L1·EP] README "자리마다 모델을 따로 정한다", "격리된 참가자(🔒)"
  const { state, header } = E.openRoom({ key: key(), cwd: work, seats: [{ cli: 'claude', model: 'opus' }, { cli: 'claude', model: 'sonnet', isolated: true }, { cli: 'codex', model: null }], title: '모델 비교' });
  assert.deepEqual(state.members.map(m => [m.id, m.label, m.model, !!m.isolated]), [['claude', 'Claude 1', 'opus', false], ['claude-2', 'Claude 2', 'sonnet', true], ['codex', 'Codex', null, false]]);
  assert.match(header, /^Claude 1, Claude 2 🔒, Codex · /);
});

test('토론 방 만들기: 쓸 수 없는 파일을 골랐으면 방을 만들지 않는다', () => {
  // [L2·EP·invalid] README "`.env` 같은 비밀 파일은 고르더라도 복사하지 않는다", 없는 파일 · [L3·Neg] 빠지는 것이 있으면 시작하지 않는다
  const src = mkdtempSync(join(tmp, 'src-'));
  writeFileSync(join(src, 'pay.ts'), 'export const fee = 100;\n');
  assert.deepEqual(E.pickedFiles(src, ['pay.ts']), ['pay.ts']);
  assert.throws(() => E.pickedFiles(src, ['pay.ts', 'refund.ts']), says(new RegExp(koRe('eng.badFiles').source + '.*refund\\.ts')));
  const before = readdirSync(root).sort();
  assert.throws(() => E.openRoom({ key: key(), cwd: src, seats: E.seatsOf('x'), title: '없는 파일 토론', files: ['pay.ts', 'refund.ts'] }), says(koRe('eng.badFiles')));
  assert.deepEqual(readdirSync(root).sort(), before, '데이터 폴더에 아무것도 생기지 않는다');
});

test('작업 방 만들기: git 저장소가 아니면 작업 폴더를 바로 고치는 1:1 방이다', () => {
  // [L1·EP] README "git 저장소가 아니면 작업 폴더를 바로 고친다" · 1:1 작업에는 의장이 없다
  const plain = mkdtempSync(join(tmp, 'plain-')), k = key();
  const { state, header } = E.openRoom({ key: k, cwd: plain, task: true, seats: [{ cli: 'codex', model: null }], title: '로그인 버그 고쳐' });
  assert.deepEqual([state.mode, state.chair, state.cwd, state.project, 'worktree' in state], ['solo', null, plain, k, false]);
  assert.deepEqual(state.members.map(m => m.id), ['codex']);
  assert.equal(header, ko('eng.header', { summary: `${ko('eng.headTask', { name: 'Codex', lock: '' })} · ${ko('eng.whereDirect', { path: plain })}` }));
});

test('작업 방 만들기: git 저장소면 작업마다 새 브랜치의 워크트리에서 시작하고 원래 폴더는 그대로다', () => {
  // [L1·EP] "작업마다 새 브랜치의 워크트리(`~/.lycao/worktrees/`)를 만들어 거기서 고친다. 원래 폴더는 `!머지` 전까지 그대로다"
  //         "원래 폴더의 커밋 안 된 변경(새 파일 포함)도 가져가서 시작한다"
  const src = repo();
  writeFileSync(join(src, 'pay.ts'), 'export const fee = 200;\n'); // 커밋 안 된 변경
  writeFileSync(join(src, 'refund.ts'), 'export const refund = true;\n'); // 새 파일
  const { dir, state, header } = E.openRoom({ key: key(), cwd: src, task: true, seats: [{ cli: 'claude', model: null }], title: '환불 처리 고쳐' });
  const id = dir.split('/').pop(), wt = state.worktree;
  assert.deepEqual([state.mode, git(state.cwd, 'branch', '--show-current'), wt.repo], ['solo', wt.branch, src]);
  assert.equal(realpathSync(state.cwd), realpathSync(join(root, 'worktrees', basename(state.worktree.repo), state.worktree.branch)));
  assert.equal(readFileSync(join(state.cwd, 'pay.ts'), 'utf8'), 'export const fee = 200;\n');
  assert.equal(readFileSync(join(state.cwd, 'refund.ts'), 'utf8'), 'export const refund = true;\n');
  assert.deepEqual(Object.keys(wt.carried).sort(), ['pay.ts', 'refund.ts']);
  // 원래 폴더: 브랜치도 파일도 그대로
  assert.equal(git(src, 'branch', '--show-current'), 'main');
  assert.equal(git(src, 'status', '--porcelain'), 'M pay.ts\n?? refund.ts');
  assert.deepEqual(R.loadState(dir).worktree, wt, '워크트리 정보가 방에 저장된다');
  assert.ok(koRe('eng.whereBranch', { branch: wt.branch }).test(header) && koRe('eng.carried', { n: '2' }).test(header), header);
});

test('작업 방 만들기: 방을 못 만들면 만들던 워크트리와 브랜치를 치운다', () => {
  // [L3·Neg] 실패한 작업의 브랜치가 사용자의 저장소에 남으면 안 된다 (1:1 작업에 참가자 둘 → 방 만들기 실패)
  const src = repo();
  assert.throws(() => E.openRoom({ key: key(), cwd: src, task: true, seats: [{ cli: 'claude', model: null }, { cli: 'codex', model: null }], title: '둘이서 작업' }), says(koRe('err.soloNeedsOne')));
  assert.equal(git(src, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal(git(src, 'worktree', 'list').split('\n').length, 1);
});

test('작업 방 만들기: 작업 폴더가 없으면 작업 폴더가 있어야 한다고 알린다', () => {
  // [L2·EP·invalid] README "1:1 작업은 작업 폴더가 있어야 한다"
  assert.throws(() => E.openRoom({ key: key(), cwd: null, task: true, seats: [{ cli: 'claude', model: null }], title: '폴더 없는 작업' }), says(koRe('eng.taskNeedsFolder')));
});

// ---------- 시작 전 초안 ----------
const draft = (k, more = {}) => ({ key: k, cwd: null, text: '결제를 새로 짜자', title: '결제 새로 짜기', style: '레드팀', seats: [{ cli: 'claude' }, { cli: 'claude' }, { cli: 'codex' }],
  roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다', blind: true }, { name: '공격', duty: '장애를 본다', blind: true }], ...more });

test('초안 보여 주기: 의장을 꺼 둔 채널이면 찬반으로 끝낸다고 적는다', async () => {
  // [DT] README "시작 전에 의장과 함께 먼저 보여 주고", "`!의장 없음`이면 찬반 투표로 끝낸다"
  const k = key();
  assert.match(E.draftText(draft(k)), koRe('eng.draftChair', { name: 'Claude' }));
  await cmd(k, '!의장 없음');
  assert.match(E.draftText(draft(k)), koRe('eng.draftNoChair'));
});

test('초안 보여 주기: 쓸 파일은 15개까지 적고 나머지는 개수만 적는다', async t => {
  // [L2·BV] 15개 / 16개 · [Assumption] 15는 문서에 없다. README "토론에 쓸 파일도 같이 고른다 … 먼저 보여 주고"
  const files = n => Array.from({ length: n }, (_, i) => `src/file-${i + 1}.ts`);
  await t.test('15개', () => { const text = E.draftText(draft(key(), { files: files(15) })); assert.match(text, koRe('eng.draftFiles', { n: '15' })); assert.ok(text.includes('`src/file-15.ts`')); assert.doesNotMatch(text, koRe('eng.andMore', { n: '1' })); });
  await t.test('16개', () => { const text = E.draftText(draft(key(), { files: files(16) })); assert.match(text, koRe('eng.draftFiles', { n: '16' })); assert.ok(!text.includes('`src/file-16.ts`')); assert.match(text, koRe('eng.andMore', { n: '1' })); });
  await t.test('파일을 안 골랐으면 파일 줄이 없다', () => assert.doesNotMatch(E.draftText(draft(key())), koRe('eng.draftFiles')));
});

test('초안의 !역할: 인자 없이 쓰면 지금 역할을 보여 주기만 한다', () => {
  // [L1·EP] README "시작 전 스레드에서: 고칠 점을 그냥 쓰기, `!역할`"
  const r = E.draftRole(draft(key()), '');
  assert.equal(r.draft, undefined);
  assert.ok(r.text.includes(`- **Claude 1** · ${ko('duty.defense.name')}: 계획을 지킨다\n- **Claude 2** · ${ko('duty.attack.name')}: 환불을 본다\n- **Codex** · ${ko('duty.attack.name')}: 장애를 본다`), r.text);
});

test('초안의 !역할: "없음"이면 그 참가자의 역할만 빼고, 앞서 붙은 실패 안내는 지운다', () => {
  // [L1·EP] README "`!역할 클로드2 없음`" · [L3·Neg] 다른 참가자의 역할과 초안의 나머지는 그대로, 넘긴 초안은 바뀌지 않는다
  const d = draft(key(), { fallback: '연결 안 됨' });
  const { draft: next } = E.draftRole(d, '클로드2 없음');
  assert.deepEqual(next.roles, [d.roles[0], null, d.roles[2]]);
  assert.equal(next.fallback, undefined);
  assert.deepEqual([next.text, next.title, next.style, next.seats], [d.text, d.title, d.style, d.seats]);
  assert.equal(d.roles[1].duty, '환불을 본다');
  assert.equal(d.fallback, '연결 안 됨');
});

test('초안의 !역할: 없는 참가자면 초안을 바꾸지 않고 알린다', () => {
  // [L2·EP·invalid]
  const r = E.draftRole(draft(key()), '제미나이 비용을 따진다');
  assert.equal(r.draft, undefined);
  assert.match(r.text, koRe('err.memberNotHere', { name: '제미나이' }));
});
