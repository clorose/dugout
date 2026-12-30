// 참가자 이름 알아듣기: 한글·별칭 이름, "이름:모델", 방 안의 참가자 찾기 (모델 목록은 가짜를 끼운다. CLI를 부르지 않는다)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-members-'));
Object.assign(process.env, { LYCAO_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root') });
const { CHOICES, cliFor, parseSeats, findMembers, showSeat } = await import('../lib/members.mjs');
const { adapters } = await import('../adapters/index.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
// 오류 글 전체를 본다 (assert.throws에 정규식만 주면 'Error: …' 글과 비교한다)
const says = re => e => { assert.match(e.message, re); return true; };

// 모델 목록은 CLI가 알려 주는 것이라 테스트가 정한 목록으로 바꿔 끼운다 (진짜 CLI와 ~/.codex를 읽지 않게 넷 다 막는다)
const CLAUDE_MODELS = [{ id: 'anthropic/claude-opus-5', name: 'Opus 5' }, { id: 'anthropic/claude-sonnet-5', name: 'Sonnet 5' }, { id: 'anthropic/claude-haiku-5', name: 'Haiku 5' }];
function fakeModels(t, lists = {}) {
  const calls = {};
  for (const cli of ['claude', 'codex', 'glm', 'agy']) calls[cli] = t.mock.method(adapters[cli], 'models', async () => lists[cli] ?? (cli === 'claude' ? CLAUDE_MODELS : []));
  return cli => calls[cli].mock.callCount();
}

// ---------- 이름 → CLI ----------
test('부를 수 있는 참가자 안내는 클로드, 코덱스, GLM, 제미나이다', () => {
  // [L1·EP] README "클로드(…), 코덱스(…), GLM(…), 제미나이(…)를 부를 수 있고"
  assert.equal(CHOICES, '클로드, 코덱스, GLM, 제미나이');
});

test('README에 적힌 이름과 별명을 모두 알아듣는다', async t => {
  // [DT] README "클로드(클쨩, 클코), 코덱스(GPT, 짚쨩), GLM(지엘엠, z.ai), 제미나이(AGY, 제미니, 잼민이)" + 요청 파일의 CLI 이름
  const rows = { claude: ['클로드', '클쨩', '클코', 'claude'], codex: ['코덱스', 'GPT', '짚쨩', 'codex'], glm: ['GLM', '지엘엠', 'z.ai', 'glm'], agy: ['제미나이', 'AGY', '제미니', '잼민이', 'agy'] };
  for (const [cli, names] of Object.entries(rows)) for (const name of names) await t.test(`${name} → ${cli}`, () => assert.equal(cliFor(name), cli));
});

test('영어 이름은 대소문자를 가리지 않고, 풀어 쓴 한글(NFD)도 알아듣는다', async t => {
  // [L2·EP] [Assumption] README는 대문자(GPT, AGY)로만 적었다. lib/members.mjs 주석 "영어 이름은 대소문자·띄어쓰기를 가리지 않는다"가 근거다
  for (const [name, cli] of [['gpt', 'codex'], ['Claude', 'claude'], ['Z.AI', 'glm'], ['agy', 'agy'], ['클로드'.normalize('NFD'), 'claude'], ['제미나이'.normalize('NFD'), 'agy']]) {
    await t.test(`${name} → ${cli}`, () => assert.equal(cliFor(name), cli));
  }
});

test('안내에 없는 이름은 참가자가 아니다', async t => {
  // [L3·Neg] README의 부를 수 있는 참가자에 없는 이름. OpenCode와 Cursor는 CLI는 있어도 이름으로 부를 수 없다
  for (const name of ['바드', 'opencode', 'cursor', '클로드님', '']) await t.test(name || '(빈 글)', () => assert.equal(cliFor(name), undefined));
});

// ---------- "이름:모델" 여러 개 ----------
test('이름을 띄어쓰기나 쉼표로 여럿 적으면 적은 순서대로 자리가 된다', async t => {
  // [L1·EP] README "`!초대 이름`", "초대한 순서대로 말하고" · [L3·Neg] 모델을 안 적었으면 모델 목록을 묻지 않는다 (CLI 호출 없음)
  const asked = fakeModels(t);
  assert.deepEqual(await parseSeats('클로드 GLM, 제미나이,짚쨩'), [{ cli: 'claude', model: null }, { cli: 'glm', model: null }, { cli: 'agy', model: null }, { cli: 'codex', model: null }]);
  assert.deepEqual(['claude', 'codex', 'glm', 'agy'].map(asked), [0, 0, 0, 0]);
});

test('같은 AI를 모델을 달리해 여러 번 적을 수 있다', async t => {
  // [L1·EP] README "모델은 `클로드:opus`처럼 붙인다", "같은 CLI를 모델을 달리해 여러 명 넣을 수도 있다"
  fakeModels(t);
  assert.deepEqual(await parseSeats('클쨩:opus, Claude:haiku 코덱스'), [{ cli: 'claude', model: 'anthropic/claude-opus-5' }, { cli: 'claude', model: 'anthropic/claude-haiku-5' }, { cli: 'codex', model: null }]);
});

test('모델은 CLI가 알려 준 목록에서 ID, 짧은 ID, 표시 이름, 하나뿐인 비슷한 이름으로 찾는다', async t => {
  // [DT] [Assumption] 찾는 방법은 문서에 없다 (README는 `클로드:opus`만 보인다). 목록은 테스트가 끼운 것이다
  fakeModels(t);
  const rows = [['전체 ID', 'anthropic/claude-sonnet-5'], ['짧은 ID', 'claude-sonnet-5'], ['표시 이름(띄어쓰기 없이)', 'sonnet5'], ['대문자', 'SONNET5'], ['하나만 걸리는 앞부분', 'son']];
  for (const [name, word] of rows) await t.test(name, async () => assert.deepEqual(await parseSeats(`클로드:${word}`), [{ cli: 'claude', model: 'anthropic/claude-sonnet-5' }]));
});

test('모델 이름이 여럿에 걸리면 고르지 않고 후보를 알려 준다', async t => {
  // [L2·EP·invalid] 틀린 모델로 시작하면 토론 도중에야 오류가 난다. 원인: 여럿에 걸림
  fakeModels(t);
  await assert.rejects(parseSeats('클로드:claude'), e => {
    assert.match(e.message, koRe('err.modelAmbiguous', { name: 'Claude', word: 'claude' }));
    for (const id of ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5']) assert.ok(e.message.includes(`\`${id}\``), id);
    return true;
  });
});

test('없는 모델이면 고를 수 있는 모델을 알려 준다', async t => {
  // [L2·EP·invalid] 원인: 목록에 없음
  fakeModels(t);
  await assert.rejects(parseSeats('클로드:gemini-pro'), { message: ko('err.modelMissing', { name: 'Claude', word: 'gemini-pro' }) + ko('err.modelChoices', { list: '`claude-opus-5`, `claude-sonnet-5`, `claude-haiku-5`' }) });
});

test('모르는 이름이 하나라도 있으면 아무도 부르지 않고 부를 수 있는 이름을 알려 준다', async t => {
  // [L2·EP·invalid] 원인: 모르는 참가자 · [L3·Neg] 앞의 이름만 받아 일부만 초대하면 안 된다
  fakeModels(t);
  await assert.rejects(parseSeats('클로드 바드 코덱스'), says(koRe('err.memberUnknown', { name: '바드', choices: '클로드, 코덱스, GLM, 제미나이' })));
  await assert.rejects(parseSeats(':opus'), says(koRe('err.memberUnknown')));
});

test('이름을 하나도 안 적으면 자리가 없다', async () => {
  // [L2·BV] 0개
  assert.deepEqual(await parseSeats(''), []);
  assert.deepEqual(await parseSeats(' , '), []);
});

// ---------- 방 안의 참가자 찾기 ----------
const trio = () => [{ id: 'claude', cli: 'claude', label: 'Claude 1' }, { id: 'claude-2', cli: 'claude', label: 'Claude 2' }, { id: 'codex', cli: 'codex', label: 'Codex' }];

test('방 참가자를 한글 이름, 별명, 번호 붙인 이름, ID로 찾는다', async t => {
  // [DT] README "같은 AI가 여럿이면 `!내보내기 클로드2`처럼 번호를 붙인다"
  const rows = [['클로드2', 'claude-2'], ['클로드1', 'claude'], ['클쨩2', 'claude-2'], ['Claude2', 'claude-2'], ['claude-2', 'claude-2'], ['코덱스', 'codex'], ['GPT', 'codex'], ['codex', 'codex']];
  for (const [word, id] of rows) await t.test(`${word} → ${id}`, () => assert.deepEqual(findMembers(word, trio()).map(m => m.id), [id]));
  await t.test('여럿을 적으면 적은 순서대로', () => assert.deepEqual(findMembers('코덱스, 클로드2', trio()).map(m => m.id), ['codex', 'claude-2']));
});

test('같은 AI가 여럿인데 번호를 안 붙이면 고르지 않고 번호를 붙이라고 한다', () => {
  // [L2·EP·invalid] 원인: 여럿. README "같은 AI가 여럿이면 … 번호를 붙인다"
  assert.throws(() => findMembers('클로드', trio()), says(koRe('err.memberAmbiguous', { name: '클로드', list: 'Claude1, Claude2' })));
});

test('방에 없는 참가자는 찾지 못한다', async t => {
  // [L2·EP·invalid] 원인마다 따로: 없는 AI / 없는 번호 / 모르는 이름 · [L3·Neg] 하나라도 없으면 나머지도 돌려주지 않는다
  for (const [name, text, shown] of [['방에 없는 AI', 'GLM', 'GLM'], ['없는 번호', '클로드3', '클로드3'], ['모르는 이름', '바드', '바드'], ['여럿 중 하나가 없음', '코덱스 제미나이', '제미나이']]) {
    await t.test(name, () => assert.throws(() => findMembers(text, trio()), says(koRe('err.memberNotHere', { name: shown }))));
  }
});

test('같은 AI 둘 중 하나가 나간 뒤에는 번호 없이도 남은 참가자를 찾는다', async t => {
  // [L1·EP] 혼자 남으면 이름에서 번호를 뗀다(Claude). 사용자는 보이는 이름대로 부른다 · [L3·Neg] 나간 번호로는 못 찾는다
  const left = [{ id: 'claude-2', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }];
  await t.test('클로드', () => assert.deepEqual(findMembers('클로드', left).map(m => m.id), ['claude-2']));
  await t.test('클로드2', () => assert.deepEqual(findMembers('클로드2', left).map(m => m.id), ['claude-2']));
  await t.test('클로드1은 나갔다', () => assert.throws(() => findMembers('클로드1', left), koRe('err.memberNotHere', { name: '클로드1' })));
});

test('cli가 없는 예전 방의 참가자도 찾는다', () => {
  // [L2·EP] lib/room.mjs "예전 방은 cli가 없고 ID가 곧 CLI 이름이다" [Assumption]
  assert.deepEqual(findMembers('짚쨩', [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }]).map(m => m.id), ['codex']);
});

// ---------- 참가자 한 줄 표시 ----------
test('참가자 표시: 이름 뒤에 모델의 짧은 이름과 격리 표시를 붙인다', async t => {
  // [DT] README "격리된 AI(🔒)", 참가자 칩(이름·모델) · [Assumption] 괄호 모양
  const rows = [
    ['기본', [{ cli: 'claude', model: null }], 'Claude'],
    ['모델', [{ cli: 'codex', model: 'gpt-5.1' }], 'Codex (gpt-5.1)'],
    ['경로가 붙은 모델은 마지막 칸만', [{ cli: 'glm', model: 'zai-coding-plan/glm-5' }], 'GLM (glm-5)'],
    ['격리', [{ cli: 'claude', model: null, isolated: true }], 'Claude 🔒'],
    ['번호 붙은 이름 + 모델 + 격리', [{ cli: 'claude', model: 'opus', isolated: true }, 'Claude 2'], 'Claude 2 (opus) 🔒'],
  ];
  for (const [name, args, want] of rows) await t.test(name, () => assert.equal(showSeat(...args), want));
});

test('모델 뒤에 @노력 수준을 붙여 부르고, 그 AI에 없는 수준은 고를 수 있는 것을 알려 준다', async t => {
  fakeModels(t, { claude: CLAUDE_MODELS.map(m => ({ ...m, efforts: ['low', 'high'] })), glm: [{ id: 'z/glm-5', name: 'glm-5' }] });
  assert.deepEqual(await parseSeats('클로드:opus@high 클로드:@low'), [{ cli: 'claude', model: 'anthropic/claude-opus-5@high' }, { cli: 'claude', model: '@low' }]);
  await assert.rejects(parseSeats('클로드:opus@max'), /low, high/);
  await assert.rejects(parseSeats('GLM:glm-5@high'));
  assert.equal(showSeat({ cli: 'claude', model: 'opus@high' }), `Claude (opus · ${ko('effort.high')})`);
});
