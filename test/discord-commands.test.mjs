// Discord "/" 메뉴 테스트: 메뉴 모양, "!" 명령과의 대조, 고른 것을 "!명령" 글로 바꾸기.   node --test
// 기대값의 근거: README.md "Discord" 절의 명령 표와 "모든 ! 명령은 / 메뉴로도 똑같이 쓴다", AGENTS.md "Discord 명령을 늘리면 / 메뉴에도 함께 넣는다",
// Discord API의 명령 등록 제약(이름 32자, 설명 100자, 옵션 25개, 필수 옵션 먼저). 문서에 없는 것은 [Assumption]
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

// 엔진을 불러오면 데이터 폴더가 정해지므로 먼저 임시 폴더로 돌린다
const TMP = mkdtempSync(join(tmpdir(), 'lycao-commands-'));
for (const k of Object.keys(process.env)) if (/^(LYCAO|DUGOUT|AI_DEBATE)_/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: join(TMP, 'home'), LYCAO_ROOT: join(TMP, 'root'), DUGOUT_ROOT: join(TMP, 'root') });
test.after(() => rmSync(TMP, { recursive: true, force: true }));

const { SLASH, slashText } = await import('../discord/commands.mjs');
const { parseCommand, COMMANDS, TASK_HELP, ENGLISH_HELP } = await import('../lib/engine.mjs');
const README = readFileSync(fileURLToPath(new URL('../README-ko.md', import.meta.url)), 'utf8');
const DISCORD_DOC = README.split('\n## Discord\n')[1].split('\n## ')[0];

const names = SLASH.map(c => c.name);
const bangs = text => [...text.matchAll(/`!([\p{L}]+)/gu)].map(m => m[1]); // `!토론 주제` → 토론

// ---------- "!" 명령과 "/" 메뉴 ----------
test('README의 Discord 절에 나온 "!" 명령은 모두 "/" 메뉴에 있다', () => {
  // [Inv] 근거: README "모든 ! 명령은 입력칸에 /를 치면 나오는 메뉴로도 똑같이 쓴다"
  const doc = [...new Set(bangs(DISCORD_DOC).map(w => parseCommand(`!${w}`).name))];
  for (const must of ['토론', '레드팀', '코드리뷰', '아이디어', '역할', '시작', '취소', '참가자', '초대', '내보내기', '격리', '격리해제', '순서', '의장', '폴더', '중단', '작업', '머지', '버리기', '가져오기', '브리핑', '알림']) assert.ok(doc.includes(must), `README에서 읽음: ${must}`);
  assert.deepEqual(doc.filter(n => !names.includes(n)), [], '메뉴에 없는 명령');
});

test('README에 적힌 영어 명령도 메뉴에 있는 명령으로 바뀐다', () => {
  // [Inv] 근거: README "- 영어 명령도 받는다: !participants, !invite, …"
  const line = DISCORD_DOC.split('\n').find(l => l.includes('영어') && l.includes('!participants'));
  const english = [...line.matchAll(/!([a-z]+)/g)].map(m => m[1]);
  assert.ok(english.length >= 20, `영어 명령을 읽었다: ${english.length}개`);
  for (const w of english) assert.ok(names.includes(parseCommand(`!${w}`).name), `!${w} → ${parseCommand(`!${w}`).name}`);
});

test('봇이 도움말에서 알려 주는 "!" 명령은 모두 "/" 메뉴에 있다', () => {
  // [Inv] 근거: AGENTS.md "Discord 명령을 늘리면 discord/commands.mjs의 / 메뉴에도 함께 넣는다"
  const told = [...bangs(COMMANDS), ...bangs(TASK_HELP), ...[...ENGLISH_HELP.matchAll(/!([a-z]+)/g)].map(m => m[1])].map(w => parseCommand(`!${w}`).name);
  assert.ok(told.length >= 30);
  assert.deepEqual([...new Set(told)].filter(n => !names.includes(n)), []);
});

test('메뉴의 이름은 그대로 "!" 명령 이름이다', () => {
  // [Inv] 메뉴에서 고른 것이 다른 명령으로 읽히면 "!"와 "/"가 다르게 동작한다
  for (const n of names) assert.deepEqual(parseCommand(`!${n}`), { name: n, args: '' }, n);
});

// ---------- 메뉴 모양 ----------
test('메뉴 이름은 겹치지 않는다', () => {
  // [Inv] 겹치면 Discord가 등록을 통째로 거절한다
  assert.equal(new Set(names).size, names.length);
});

test('메뉴 항목은 Discord가 받는 모양이다 (이름 32자, 설명 100자, 옵션 25개, 필수 옵션 먼저)', () => {
  // [L2·BV] 근거: Discord API의 명령 등록 제약. 하나라도 어기면 메뉴 전체가 등록되지 않는다
  assert.ok(SLASH.length >= 1 && SLASH.length <= 100);
  const okName = s => /^[-_\p{L}\p{N}]{1,32}$/u.test(s) && s === s.toLowerCase();
  for (const c of SLASH) {
    assert.equal(c.type, 1, c.name);
    assert.ok(okName(c.name), `이름: ${c.name}`);
    assert.ok(c.description.length >= 1 && c.description.length <= 100, `${c.name} 설명 ${c.description.length}자`);
    assert.ok(c.options.length <= 25, c.name);
    assert.equal(new Set(c.options.map(o => o.name)).size, c.options.length, `${c.name} 옵션 이름이 겹침`);
    const firstOptional = c.options.findIndex(o => !o.required);
    assert.ok(firstOptional < 0 || c.options.slice(firstOptional).every(o => !o.required), `${c.name}: 필수 옵션이 선택 옵션 뒤에 있다`);
    for (const o of c.options) {
      assert.equal(o.type, 3, `${c.name}.${o.name}은 글자 옵션`);
      assert.ok(okName(o.name), `${c.name} 옵션 이름: ${o.name}`);
      assert.ok(o.description.length >= 1 && o.description.length <= 100, `${c.name}.${o.name} 설명 ${o.description.length}자`);
      assert.ok((o.choices ?? []).length <= 25);
      for (const ch of o.choices ?? []) assert.ok(ch.name.length >= 1 && ch.name.length <= 100 && typeof ch.value === 'string');
    }
  }
});

test('DM에서도 쓸 수 있는 것은 브리핑과 알림뿐이고, 모두 서버에 설치하는 명령이다', () => {
  // [L3·Neg] 근거: README "입력 대기와 남은 일 정리 (DM으로)", "채팅 끝남 알림". 나머지는 채널·스레드가 있어야 뜻이 있다
  assert.deepEqual(SLASH.filter(c => c.contexts.includes(1)).map(c => c.name).sort(), ['브리핑', '알림'].sort());
  for (const c of SLASH) { assert.ok(c.contexts.includes(0), c.name); assert.deepEqual(c.integration_types, [0], c.name); }
});

test('알림 메뉴에서 고를 수 있는 값은 켜기와 끄기다', () => {
  // [L1·EP] 근거: README "!알림 켜기, !알림 끄기"
  const o = SLASH.find(c => c.name === '알림').options[0];
  assert.deepEqual(o.choices.map(c => c.value), [ko('slash.on'), ko('slash.off')]);
  assert.ok(!o.required, '비우면 지금 상태를 본다');
});

test('이름이 꼭 필요한 명령은 메뉴에서도 이름을 꼭 받는다', () => {
  // [L1·EP] 근거: README "!초대 이름, !내보내기 이름", "!격리 이름, !격리해제 이름", "!순서 이름"
  for (const n of ['초대', '내보내기', '격리', '격리해제', '순서']) assert.deepEqual(SLASH.find(c => c.name === n).options.map(o => [o.name, o.required]), [[ko('slash.opt.name'), true]], n);
});

// ---------- 고른 것 → "!명령" 글 ----------
const opt = o => Object.entries(o).map(([name, value]) => ({ name, type: 3, value }));
const TEXTS = [
  ['옵션이 없는 명령', { name: '참가자' }, '!참가자'],
  ['옵션을 비우고 보낸 명령', { name: ko('nav.debates'), options: [] }, '!토론'],
  ['주제를 적은 토론', { name: ko('style.redteam.title'), options: opt({ 주제: '결제를 새로 짜자' }) }, '!레드팀 결제를 새로 짜자'],
  ['작업: 메뉴에는 할일이 먼저지만 글은 이름이 먼저', { name: '작업', options: opt({ 할일: '파일 만들어', 이름: '코덱스' }) }, '!작업 코덱스 파일 만들어'],
  ['작업: 이름을 빼면 할 일만', { name: '작업', options: opt({ 할일: '파일 만들어' }) }, '!작업 파일 만들어'],
  ['역할: 옵션이 거꾸로 와도 이름이 먼저', { name: ko('chat.duty'), options: opt({ 할일: '크리틱', 이름: '클로드2' }) }, '!역할 클로드2 크리틱'],
  ['알림 켜기', { name: '알림', options: opt({ 상태: ko('slash.on') }) }, '!알림 켜기'],
  ['브리핑 시각', { name: ko('nav.hq'), options: opt({ 시각: '9시' }) }, '!브리핑 9시'],
  ['폴더 경로', { name: ko('srv.infoDir'), options: opt({ 경로: '~/code/my-app' }) }, '!폴더 ~/code/my-app'],
  ['공백뿐인 값은 뺀다', { name: ko('srv.infoDir'), options: opt({ 경로: '   ' }) }, '!폴더'],
];
for (const [name, data, want] of TEXTS) test(`메뉴에서 고른 것을 글로: ${name}`, () => {
  // [DT] 근거: README Discord 표의 "!" 명령 모양 (예: "!작업 코덱스 할 일", "!역할 클로드2 크리틱")
  assert.equal(slashText(data), want);
});

test('메뉴에서 고른 것을 글로 바꾼 뒤 "!" 명령으로 읽으면 같은 명령과 같은 내용이다', () => {
  // [Inv] 근거: README "/ 메뉴로도 똑같이 쓴다"
  assert.deepEqual(parseCommand(slashText({ name: '작업', options: opt({ 할일: '랭킹 정렬 고쳐줘', 이름: '코덱스' }) })), { name: '작업', args: '코덱스 랭킹 정렬 고쳐줘' });
  assert.deepEqual(parseCommand(slashText({ name: '코드리뷰', options: opt({ 주제: 'src/pay.ts의\n환불 처리' }) })), { name: '코드리뷰', args: 'src/pay.ts의\n환불 처리' });
  assert.deepEqual(parseCommand(slashText({ name: '중단' })), { name: '중단', args: '' });
});

test('메뉴에 없는 이름이 와도 죽지 않고 그 이름의 "!" 글로 넘긴다', () => {
  // [L2·EP·invalid] [Assumption] 옛 메뉴가 남아 있던 서버에서 온 것. 뒤에서 모르는 명령으로 안내한다
  assert.equal(slashText({ name: '없는명령', options: opt({ 주제: '무시' }) }), '!없는명령');
});
