// Discord 메시지 만들기 테스트: 긴 글 나누기, 대화 기록 한 건 → 메시지, 브리핑 DM.   node --test
// 기대값의 근거: README.md "Discord" 절(멘션, 의장, 작업 모드, 브리핑), Discord 메시지 길이 제한 2000자. 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { split, render, renderBriefing, LIMIT } from '../discord/format.mjs';
import { ko, koRe } from './_ko.mjs';

const OWNER = '1';
const fences = p => (p.match(/^```/gm) ?? []).length;

// ---------- 긴 글 나누기 ----------
// test/discord.test.mjs의 "긴 글 나누기"에서 옮겼다. 입력마다 따로 돌리고 단언은 그대로다
const code = '앞\n```js\n' + 'const a = 1;\n'.repeat(500) + '```\n뒤';
const LONG = [['코드 블록이 든 긴 글', code], ['한글 5000자 한 줄', '가'.repeat(5000)], ['이모지 3000개 한 줄', '😀'.repeat(3000)], ['코드 블록 안의 5000자 한 줄', '```\n' + 'x'.repeat(5000) + '\n```'], ['짧은 글', '짧다']];
for (const [name, src] of LONG) test(`긴 글 나누기: ${name}`, () => {
  // [Inv] 조각은 2000자 이하·비어 있지 않음·코드 블록이 닫힘·글자가 깨지지 않음·내용 보존
  const parts = split(src);
  for (const p of parts) {
    assert.ok(p.length <= 2000 && p.trim(), `길이 ${p.length}`);
    assert.equal((p.match(/^```/gm) ?? []).length % 2, 0, '코드 블록이 닫혀 있다');
    assert.ok(p.isWellFormed());
    assert.ok(!/^```\w*\n```$/.test(p), '빈 코드 블록');
  }
  const bare = s => s.replace(/```\w*/g, '').replace(/\n/g, '');
  assert.equal(bare(parts.join('')), bare(src));
});

test('긴 글 나누기: 코드 블록 한 줄이 제한 근처(1980~2004자)여도 넘치거나 빈 블록이 생기지 않는다', () => {
  // [L2·BV]
  for (let n = 1980; n < 2005; n++) for (const p of split('```\n' + 'x'.repeat(n) + '\n```')) assert.ok(p.length <= 2000 && !/^```\n```$/.test(p), `${n}자`);
});

test('긴 글 나누기: 제한은 2000자다', () => {
  // [L1·EP] 근거: Discord 메시지 길이 제한
  assert.equal(LIMIT, 2000);
});

for (const [n, want] of [[1999, 1], [2000, 1], [2001, 2]]) test(`긴 글 나누기: ${n}자 한 줄은 ${want}조각`, () => {
  // [L2·BV] max-1, max, max+1
  const src = 'a'.repeat(n), parts = split(src);
  assert.equal(parts.length, want);
  assert.equal(parts.join(''), src);
});

test('긴 글 나누기: 줄 단위로 나눈다 (줄 중간에서 자르지 않는다)', () => {
  // [L1·EP] [Assumption] format.mjs 주석 "긴 글을 줄 단위로 나눈다". 900자 줄 셋 = 2702자 → 두 줄 + 한 줄
  const l = ['가'.repeat(900), '나'.repeat(900), '다'.repeat(900)];
  assert.deepEqual(split(l.join('\n')), [`${l[0]}\n${l[1]}`, l[2]]);
});

test('긴 글 나누기: 빈 글과 공백뿐인 글은 조각이 없다', () => {
  // [L2·BV] Discord는 빈 메시지를 받지 않는다
  assert.deepEqual(split(''), []);
  assert.deepEqual(split('  \n\n \t\n'), []);
});

test('긴 글 나누기: 제한을 따로 주면 그 길이를 지킨다', () => {
  // [L2·BV]
  const src = '가나다라마바사아자차카타파하'.repeat(20), parts = split(src, 50);
  assert.ok(parts.length > 1 && parts.every(p => p.length <= 50));
  assert.equal(parts.join(''), src);
});

test('긴 글 나누기: 코드 블록이 조각을 넘어가면 다음 조각에서 같은 언어로 다시 연다', () => {
  // [Inv] [Assumption] format.mjs 주석 "코드 블록 중간에서 잘리면 닫고 다음 조각에서 다시 연다"
  const parts = split('```js\n' + 'const total = price * count;\n'.repeat(300) + '```');
  assert.ok(parts.length > 1);
  for (const p of parts) { assert.ok(p.startsWith('```js\n'), p.slice(0, 20)); assert.ok(p.endsWith('\n```')); assert.equal(fences(p), 2); }
});

test('긴 글 나누기: 한 줄 안에서 열고 닫은 백틱 세 개는 코드 블록으로 보지 않는다', () => {
  // [L3·Neg] 블록이 아닌데 닫는 줄을 덧붙이면 뒤 글이 통째로 코드가 된다
  const src = '```한 줄 코드```\n' + '설명 한 줄입니다.\n'.repeat(400);
  const parts = split(src);
  assert.ok(parts.length > 1);
  assert.equal(parts.reduce((n, p) => n + (p.match(/```/g) ?? []).length, 0), 2, '백틱 묶음은 원래 있던 둘뿐');
  assert.equal(parts.join('\n'), src, '줄 사이에서만 나뉘고 덧붙은 글자가 없다');
});

// ---------- AI 발언 ----------
const ai = more => ({ kind: 'ai', id: 'claude', label: 'Claude', text: '의견입니다', ...more });

test('AI 발언: 참가자 이름과 아이콘으로 올린다 (같은 AI의 2번은 같은 CLI 아이콘)', () => {
  // [L1·EP] 근거: README "참가자 ID는 claude, claude-2…, 이름은 Claude 1, Claude 2…"
  assert.deepEqual(render(ai(), OWNER), [{ content: '의견입니다', as: { cli: 'claude', label: 'Claude' } }]);
  assert.deepEqual(render(ai({ id: 'claude-2', label: 'Claude 2' }), OWNER)[0].as, { cli: 'claude', label: 'Claude 2' });
  assert.deepEqual(render(ai({ id: 'glm-3', label: 'GLM 3', cli: 'glm' }), OWNER)[0].as, { cli: 'glm', label: 'GLM 3' });
});

test('AI 발언: 맡은 일이 있으면 이름 옆에 붙인다', () => {
  // [L1·EP] 근거: ARCHITECTURE "member.role = { name, duty, blind }"
  assert.equal(render(ai({ id: 'claude-2', label: 'Claude 2', role: { name: '공격', duty: '허점을 찾는다' } }), OWNER)[0].as.label, `Claude 2 · ${ko('duty.attack.name')}`);
  assert.equal(render(ai({ role: { duty: '이름 없는 역할' } }), OWNER)[0].as.label, 'Claude');
});

test('AI 발언: 제안은 발언 뒤에 이름과 인용 블록으로 올린다', () => {
  // [L1·EP] 근거: README "제안 문안은 인용 블록으로"
  const as = { cli: 'claude', label: 'Claude' };
  assert.deepEqual(render(ai({ proposal: { name: '수정안 1', text: '세션은 redis에 둔다' } }), OWNER),
    [{ content: '의견입니다', as }, { content: `**📌 ${ko('prop.revision', { n: 1 })}**`, as }, { content: '>>> 세션은 redis에 둔다', as }]);
});

for (const [vote, want] of [['찬성', ko('fmt.voteYes')], ['반대', ko('fmt.voteNo')], ['보류', '-# 보류']]) test(`AI 발언: 표 "${vote}"`, () => {
  // [DT] 근거: README "찬반은 메시지 아래 칩으로". 찬성·반대가 아닌 값은 작게 [Assumption]
  assert.deepEqual(render(ai({ vote }), OWNER).map(p => p.content), ['의견입니다', want]);
});

test('AI 발언: 제안과 표가 같이 있으면 제안만 올린다', () => {
  // [Prio] [Assumption] 새 제안이 나오면 찬반이 초기화된다(README)
  const out = render(ai({ proposal: { name: '제안', text: '문안' }, vote: '찬성' }), OWNER).map(p => p.content);
  assert.deepEqual(out, ['의견입니다', `**📌 ${ko('prop.first')}**`, '>>> 문안']);
});

test('AI 발언: 주인을 부르지 않는다', () => {
  // [L3·Neg] AI가 쓴 글로는 알림이 가지 않는다
  assert.ok(render(ai({ text: `<@${OWNER}> @everyone 보세요`, proposal: { name: '제안', text: '문안' } }), OWNER).every(p => !p.ping));
});

// ---------- 의장 ----------
// test/discord.test.mjs에서 옮겼다. 단언은 그대로다
test('의장 메시지: 경고는 눈에 띄게, 지목은 작게, 그냥 계속이면 안 올린다', () => {
  const as = { cli: 'chair', label: ko('common.chair') };
  assert.deepEqual(render({ kind: 'chair', warn: '주제로 돌아가세요.', next: 'codex', text: '⚠️ 주제로 돌아가세요. 다음은 Codex 님.' }), [{ content: ko('fmt.warn', { warn: '주제로 돌아가세요.' }) + ko('fmt.nextIs', { name: 'Codex' }), as }]);
  assert.deepEqual(render({ kind: 'chair', warn: null, next: 'codex', text: '다음은 Codex 님.' }), [{ content: '-# 다음은 Codex 님.', as }]);
  assert.deepEqual(render({ kind: 'chair', warn: null, next: null, text: '계속합니다.' }), []);
});

test('의장 메시지: 다음 발언자 없이 경고만 하면 지목 줄이 없다', () => {
  // [L2·EP] 근거: README "논점 경고는 ⚠️ 논점 경고로"
  assert.deepEqual(render({ kind: 'chair', warn: '근거를 대세요.', next: null, text: '⚠️ 근거를 대세요.' }, OWNER).map(p => p.content), [ko('fmt.warn', { warn: '근거를 대세요.' })]);
});

test('의장 메시지: 토론을 마친다는 말은 의장 이름으로 올린다', () => {
  // [L1·EP] [Assumption]
  assert.deepEqual(render({ kind: 'chair', warn: null, next: null, text: '쟁점이 정리돼 토론을 마칩니다.' }, OWNER), [{ content: '🔨 쟁점이 정리돼 토론을 마칩니다.', as: { cli: 'chair', label: ko('common.chair') } }]);
});

// ---------- 사용자 · 끝 ----------
test('다른 곳에서 보낸 내 메시지는 봇 이름으로 그렇다고 밝혀 올린다', () => {
  // [L1·EP] [Assumption]
  assert.deepEqual(render({ kind: 'user', text: '터미널에서 보냄' }, OWNER), [{ content: `${ko('fmt.fromElsewhere')}\n터미널에서 보냄` }]);
});

const ENDS = [['consensus', '✅', true], ['max-rounds', '⏸️', true], ['error', '⚠️', true], ['aborted', '⏹️', false]];
for (const [status, icon, ping] of ENDS) test(`토론 끝(${status}): ${ping ? '주인을 부른다' : '직접 멈춘 것이라 부르지 않는다'}`, () => {
  // [DT] [L3·Neg] 근거: README Discord 표 "토론 끝 → 나를 멘션"
  const [head, ...rest] = render({ kind: 'end', status, text: '토론이 끝났습니다' }, OWNER);
  assert.equal(head.content, `${ping ? '<@1> ' : ''}${icon} **토론이 끝났습니다**`);
  assert.equal(!!head.ping, ping);
  assert.deepEqual(rest, []);
  assert.equal(head.as, undefined, '봇 이름으로 올린다');
});

test('토론 끝: 결론 문안은 인용으로, 찬반 현황은 작게 뒤따르고, 부르는 것은 첫 조각뿐이다', () => {
  // [Inv] 근거: README "결론은 대화 끝 블록으로", "나를 멘션"
  const out = render({ kind: 'end', status: 'consensus', text: '합의 도달 (제안)', proposal: { text: '세션은 redis에 둔다' }, tally: 'Claude 찬성\nCodex 찬성' }, OWNER);
  assert.deepEqual(out.map(p => p.content), ['<@1> ✅ **합의 도달 (제안)**', '>>> 세션은 redis에 둔다', '-# Claude 찬성 · Codex 찬성']);
  assert.deepEqual(out.map(p => !!p.ping), [true, false, false]);
});

test('토론 끝: 결론이 아주 길어도 조각마다 2000자를 넘지 않는다', () => {
  // [Inv] test/discord.test.mjs의 "긴 글 나누기"에서 옮겼다
  assert.ok(render({ kind: 'end', status: 'consensus', text: '합의', proposal: { text: '가\n'.repeat(3000) } }, '1').every(p => p.content.length <= 2000));
});

test('토론 끝: 끝 문구가 길어 여러 조각이 돼도 한 번만 부른다', () => {
  // [Inv]
  const out = render({ kind: 'end', status: 'max-rounds', text: '가나다 '.repeat(1500) }, OWNER);
  assert.ok(out.length > 1);
  assert.equal(out.filter(p => p.ping).length, 1);
  assert.ok(out[0].ping);
});

// ---------- 작업 · 파일 ----------
test('작업 차례 끝: 주인을 부르고 바뀐 파일 목록과 다음에 할 수 있는 일을 보여 준다', () => {
  // [L1·EP] 근거: README "AI가 한 번 답할 때마다 지금까지 바뀐 파일 목록과 함께 나를 멘션한다", "!머지", "!버리기"
  const [p, ...rest] = render({ kind: 'system', event: 'changes', text: '바뀐 파일 2개\n+ src/new.ts\n~ src/rank.ts' }, OWNER);
  assert.deepEqual(rest, []);
  assert.equal(p.ping, true);
  assert.ok(p.content.startsWith('<@1> 📝 **바뀐 파일 2개**\n```diff\n+ src/new.ts\n~ src/rank.ts\n```\n'));
  assert.match(p.content, koRe('fmt.changesHint')); assert.match(p.content, koRe('fmt.changesHint'));
});

test('작업 차례 끝: 합칠 파일이 없으면 끝났다고만 알린다', () => {
  // [L2·BV]
  const [p] = render({ kind: 'system', event: 'changes', text: '답변 완료' }, OWNER);
  assert.equal(p.content, '<@1> 📝 **답변 완료**');
});

test('토론에서 고른 파일: 주인을 다시 부르지 않고, 가져갈 파일이 있을 때만 !가져오기를 알려 준다', () => {
  // [L3·Neg] 근거: README "[가져오기](!가져오기)를 눌러야 원래 폴더로 옮기고 … [버리기](!버리기)는 그냥 치운다"
  const some = render({ kind: 'system', event: 'pick', files: [{ file: 'a.md', status: 'M' }], text: '의장이 가져갈 파일 1개를 골랐습니다\n~ a.md' }, OWNER);
  assert.ok(some.every(p => !p.ping && !p.content.includes('<@')));
  assert.ok(some[0].content.startsWith('📦 **의장이 가져갈 파일 1개를 골랐습니다**'));
  assert.match(some.at(-1).content, koRe('fmt.pickTake')); assert.match(some.at(-1).content, koRe('fmt.pickHint'));
  const none = render({ kind: 'system', event: 'pick', files: [], text: '가져갈 파일이 없습니다' }, OWNER).map(p => p.content).join('\n');
  assert.ok(!koRe('fmt.pickTake').test(none));
  assert.match(none, koRe('fmt.pickHint'));
});

test('토론에서 고른 파일: 바뀐 내용은 6000자까지만 올리고 나머지는 웹에서 보라고 알린다', () => {
  // [L2·BV] [Assumption]
  const short = '+짧은 변경\n'.repeat(10), long = '+줄\n'.repeat(1998) + 'A'.repeat(6) + 'B'.repeat(50); // 3자 × 1998 = 5994, A 6자까지가 6000자, 그 뒤는 B
  const text = e => render({ kind: 'system', event: 'pick', files: [{ file: 'a.md' }], text: '파일 1개', ...e }, OWNER).map(p => p.content).join('\n');
  assert.ok(!koRe('fmt.restOnWeb').test(text({ patch: short })));
  assert.ok(text({ patch: long }).includes('AAAAAA') && !text({ patch: long }).includes('B'));
  assert.match(text({ patch: long }), koRe('fmt.restOnWeb'));
});

test('토론에서 고른 파일: 바뀐 내용 안의 백틱 세 개가 코드 블록을 깨지 않는다', () => {
  // [Inv]
  const out = render({ kind: 'system', event: 'pick', files: [{ file: 'a.md' }], text: '파일 1개\n~ a.md', patch: '+```js\n+코드\n+```\n' }, OWNER);
  for (const p of out) assert.equal(fences(p.content) % 2, 0);
  assert.ok(!out.map(p => p.content).join('\n').includes('+```'));
});

test('모드 전환 알림은 눈에 띄게, 그 밖의 알림은 작게 한 줄로 올린다', () => {
  // [L1·EP] [Assumption]
  assert.deepEqual(render({ kind: 'system', event: 'mode', text: '작업 모드로 바꿨습니다' }, OWNER), [{ content: '🔀 **작업 모드로 바꿨습니다**' }]);
  assert.deepEqual(render({ kind: 'system', text: 'GLM 님이 들어왔습니다\n다음 차례부터 말합니다' }, OWNER), [{ content: '-# GLM 님이 들어왔습니다 · 다음 차례부터 말합니다' }]);
});

test('글이 없는 알림은 올리지 않는다', () => {
  // [L2·BV] Discord는 빈 메시지를 받지 않는다
  assert.deepEqual(render({ kind: 'system' }, OWNER), []);
  assert.deepEqual(render({ kind: 'system', text: '' }, OWNER), []);
});

const HUGE = '가나다라 마바사\n'.repeat(1200);
const KINDS = [
  ['AI 발언', { kind: 'ai', id: 'codex', label: 'Codex', text: HUGE, proposal: { name: '제안', text: HUGE } }],
  ['의장 경고', { kind: 'chair', warn: HUGE, next: 'codex', text: '다음은 Codex 님.' }],
  ['의장 지목', { kind: 'chair', next: 'codex', text: HUGE }],
  ['내 메시지', { kind: 'user', text: HUGE }],
  ['토론 끝', { kind: 'end', status: 'consensus', text: HUGE, proposal: { text: HUGE }, tally: HUGE }],
  ['작업 차례 끝', { kind: 'system', event: 'changes', text: '바뀐 파일 많음\n' + '+ src/file.ts\n'.repeat(900) }],
  ['고른 파일', { kind: 'system', event: 'pick', files: [{ file: 'a' }], text: '파일 많음\n' + '~ a.md\n'.repeat(900), patch: HUGE }],
  ['모드 전환', { kind: 'system', event: 'mode', text: HUGE }],
  ['그 밖의 알림', { kind: 'system', text: HUGE }],
];
for (const [name, e] of KINDS) test(`아주 긴 ${name}: 조각마다 2000자 이하이고 비어 있지 않으며 코드 블록이 닫혀 있다`, () => {
  // [Inv]
  const out = render(e, OWNER);
  assert.ok(out.length > 1);
  for (const p of out) { assert.ok(p.content.length <= 2000 && p.content.trim(), `길이 ${p.content.length}`); assert.equal(fences(p.content) % 2, 0); }
});

// ---------- 브리핑 DM ----------
const item = more => ({ kind: 'room', id: 'r1', title: '랭킹 정렬 고치기', projectName: 'my-app', line: '정렬 기준을 물어봄', canReply: true, ...more });

test('브리핑: 안 본 답은 번호를 붙여 한 줄씩, 남은 일도 한 줄씩, 답장하는 법을 끝에 알린다', () => {
  // [L1·EP] 근거: README "!브리핑은 입력 대기인 대화와 안 읽은 토론 결론을 번호를 붙여 한 줄씩, TODO.md에서 바로 할 일도 한 줄씩 … 1/ 응 그렇게 해 2/ 머지해처럼 답장"
  const out = renderBriefing({ items: [item({ ask: true, draft: '점수순으로 해' }), item({ id: 'r2', projectName: 'blog', title: '글 목록', line: '배포 끝남' })], todos: [{ projectName: 'my-app', line: '랭킹 화면' }], more: 0 });
  const l = out.split('\n');
  assert.equal(l[0], ko('fmt.briefHead', { n: '2' }));
  assert.equal(l[1], '**1. my-app** ❓ 정렬 기준을 물어봄');
  assert.equal(l[2], '-# 랭킹 정렬 고치기');
  assert.equal(l[3], '> 점수순으로 해');
  assert.equal(l[4], '**2. blog** 배포 끝남');
  assert.ok(out.includes(`${ko('fmt.todos')}\n- **my-app** 랭킹 화면`));
  assert.match(l.at(-1), koRe('fmt.briefHint')); assert.match(l.at(-1), /1\//);
});

test('브리핑: 남은 일만 있으면 안 본 답이 없다고 밝히고 답장 안내는 뺀다', () => {
  // [L2·EP] [L3·Neg]
  const out = renderBriefing({ items: [], todos: [{ projectName: 'blog', line: '댓글 기능' }], more: 0 });
  assert.equal(out, `${ko('fmt.briefNone')}\n${ko('fmt.todos')}\n- **blog** 댓글 기능`);
});

test('브리핑: 안 본 답만 있으면 남은 일 칸이 없다', () => {
  // [L2·EP]
  assert.ok(!renderBriefing({ items: [item()], todos: [], more: 0 }).includes('남은 일'));
});

test('브리핑: 다 싣지 못한 것은 개수에 넣어 세고 뺐다고 알린다', () => {
  // [L2·BV] 근거: README "한 번에 최근 20개까지 정리한다". 2개 싣고 3개 뺌 → 5개
  const out = renderBriefing({ items: [item(), item({ id: 'r2' })], todos: [], more: 3 });
  assert.ok(out.startsWith(`${ko('fmt.briefHead', { n: 5 })}\n`));
  assert.match(out, koRe('fmt.briefMore', { n: '3' }));
  assert.ok(!koRe('fmt.briefMore').test(renderBriefing({ items: [item()], todos: [], more: 0 })));
});

test('브리핑: 프로젝트 이름이 없으면 제목으로 부르고 둘째 줄을 두지 않는다', () => {
  // [L2·EP] [Assumption] 작업 폴더 없이 한 토론
  const out = renderBriefing({ items: [item({ projectName: null, title: '세션 저장소 토론', line: '결론 남' })], todos: [], more: 0 });
  assert.equal(out.split('\n')[1], '**1. 세션 저장소 토론** 결론 남');
  assert.ok(!out.split('\n')[2].startsWith('-# 세션'));
});

// [DT] 머지 대기 × 답장 가능
const MARKS = [[{}, '-# 랭킹 정렬 고치기'], [{ status: 'merge' }, `-# 랭킹 정렬 고치기${ko('fmt.briefMerge')}`], [{ canReply: false }, `-# 랭킹 정렬 고치기${ko('fmt.briefReadOnly')}`], [{ status: 'merge', canReply: false }, `-# 랭킹 정렬 고치기${ko('fmt.briefMerge')}${ko('fmt.briefReadOnly')}`]];
for (const [more, want] of MARKS) test(`브리핑 표시: ${want.slice(3)}`, () => {
  // [DT] 근거: README 열린 세션 표 "보기만", "머지 대기"
  assert.equal(renderBriefing({ items: [item(more)], todos: [], more: 0 }).split('\n')[2], want);
});

test('브리핑: 답장할 수 있는 대화가 하나도 없으면 답장 안내를 붙이지 않는다', () => {
  // [L3·Neg]
  assert.ok(!koRe('fmt.briefHint').test(renderBriefing({ items: [item({ canReply: false })], todos: [], more: 0 })));
  assert.ok(koRe('fmt.briefHint').test(renderBriefing({ items: [item({ canReply: false }), item({ id: 'r2' })], todos: [], more: 0 })));
});

test('브리핑: 여러 줄 초안은 줄마다 인용으로 붙인다', () => {
  // [L2·EP] 인용이 첫 줄에서 끊기면 나머지가 본문처럼 보인다
  const out = renderBriefing({ items: [item({ draft: '점수순으로 해\n동점이면 이름순' })], todos: [], more: 0 });
  assert.ok(out.includes('\n> 점수순으로 해\n> 동점이면 이름순'));
});
