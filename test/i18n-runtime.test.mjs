// 서버·Discord·명령줄이 고른 언어로 말하는지, 언어 팩과 코드의 값이 어긋나지 않는지   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 진짜 ~/.duggle 을 읽지 않게 임시 폴더로 (저장된 언어 설정도 여기서 읽는다)
const root = mkdtempSync(join(tmpdir(), 'duggle-i18n-'));
process.env.DUGGLE_ROOT = root;
delete process.env.DUGGLE_LANG;

const { t, tt, withLocale, currentLocale, noteSeenLocale, requestLocale, saveLocalePref, SUPPORTED_LOCALES } = await import('../lib/i18n.mjs');
const { STYLES, STYLE_ID, DUTIES, DUTY_ID, roleFrom, cleanRole, showRoleText, isDefaultDuty } = await import('../lib/roles.mjs');
const { parseCommand, projectCommand, styleMenu, COMMANDS } = await import('../lib/engine.mjs');
const { choices, cliFor, CHOICES } = await import('../lib/members.mjs');
const { proposalLabel, voteLabel } = await import('../lib/room.mjs');
const { SLASH } = await import('../discord/commands.mjs');

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'locales');
const pack = code => JSON.parse(readFileSync(join(LOCALES_DIR, `${code}.json`), 'utf8'));
const OTHERS = SUPPORTED_LOCALES.map(l => l.code).filter(c => c !== 'ko');
const HANGUL = /[가-힣]/;

test('지금 언어: 요청 범위 > DUGGLE_LANG > 저장한 설정 > 웹에서 본 언어 > 한국어', async () => {
  assert.equal(currentLocale(), 'ko', '아무것도 없으면 한국어');
  assert.equal(tt('err.noRoom'), t('ko', 'err.noRoom'));
  // 터미널의 LANG은 보지 않는다 (셸이 en_US.UTF-8인 한국어 사용자의 Discord·명령줄이 영어로 바뀌지 않게)
  const lang = process.env.LANG; process.env.LANG = 'en_US.UTF-8';
  assert.equal(currentLocale(), 'ko');
  if (lang === undefined) delete process.env.LANG; else process.env.LANG = lang;

  noteSeenLocale('ja');
  assert.equal(currentLocale(), 'ja', '웹 화면이 마지막으로 쓴 언어');
  saveLocalePref('en', root);
  assert.equal(currentLocale(), 'en', '저장한 설정이 먼저');
  assert.equal(requestLocale('ja,en;q=0.5'), 'en', '저장한 설정이 있으면 브라우저 언어보다 먼저');
  process.env.DUGGLE_LANG = 'zh-CN';
  assert.equal(currentLocale(), 'zh-CN', '토론 프로세스에는 환경 변수로 넘긴다');
  // 요청 범위는 await 뒤에도 이어지고, 동시에 도는 다른 요청과 섞이지 않는다
  const seen = await Promise.all(['ja', 'en'].map(l => withLocale(l, async () => { await new Promise(r => setTimeout(r, 5)); return [currentLocale(), tt('err.noRoom')]; })));
  assert.deepEqual(seen, [['ja', t('ja', 'err.noRoom')], ['en', t('en', 'err.noRoom')]]);
  delete process.env.DUGGLE_LANG;
  saveLocalePref('auto', root);
  assert.equal(requestLocale('ja,en;q=0.5'), 'ja', '자동이면 브라우저 언어');
  noteSeenLocale('ko'); // 아래 테스트는 한국어에서 시작한다
  assert.equal(currentLocale(), 'ko');
});

test('다른 언어 팩에는 한글이 남아 있지 않다', () => {
  for (const code of OTHERS) assert.deepEqual(Object.entries(pack(code)).filter(([, v]) => HANGUL.test(v)).map(([k]) => k), [], code);
});

test('한국어 팩의 토론 방식·역할 문구는 코드(lib/roles.mjs)의 값과 같다', () => {
  // 코드의 값은 프롬프트와 판정에 쓰고 팩의 값은 화면에 보인다. 한쪽만 고치면 여기서 걸린다
  const ko = pack('ko');
  for (const [name, s] of Object.entries(STYLES)) for (const f of ['title', 'when', 'what']) if (s[f]) assert.equal(ko[`style.${STYLE_ID[name]}.${f}`], s[f], `${name}.${f}`);
  assert.deepEqual(Object.keys(DUTY_ID), Object.keys(DUTIES));
  for (const [name, duty] of Object.entries(DUTIES)) {
    assert.equal(ko[`duty.${DUTY_ID[name]}.name`], name);
    assert.equal(ko[`duty.${DUTY_ID[name]}.text`], duty);
  }
});

test('기록에 한국어로 남는 제안 이름과 표는 보여 줄 때만 고른 언어로 바뀐다', () => {
  for (const v of ['제안', '수정안 3', '의장 결론']) assert.equal(proposalLabel(v), v);
  for (const v of ['찬성', '반대', '형식 오류 · 집계 안 됨', '수정안 2 등록']) assert.equal(voteLabel(v), v);
  withLocale('en', () => {
    assert.equal(proposalLabel('수정안 3'), 'Revision 3');
    assert.equal(voteLabel('찬성'), 'Agree');
    for (const v of ['제안', '수정안 3', '의장 결론', '찬성', '반대', '형식 오류 · 집계 안 됨', '제안 등록', '수정안 2 등록']) assert.ok(!HANGUL.test(voteLabel(proposalLabel(v))), v);
  });
});

test('안내에 나오는 "!명령"은 어느 언어에서든 실제로 있는 명령이다', () => {
  const names = SLASH.map(c => c.name);
  for (const { code } of SUPPORTED_LOCALES) {
    const told = Object.entries(pack(code)).filter(([k]) => /^(eng|bot|fmt)\./.test(k)).flatMap(([k, v]) => [...v.matchAll(/!([\p{L}]+)/gu)].map(m => [k, m[1]]));
    assert.ok(told.length >= 60, `${code}: 명령을 ${told.length}개 읽었다`);
    assert.deepEqual(told.filter(([, w]) => !names.includes(parseCommand(`!${w}`).name)).map(([k, w]) => `${k}: !${w}`), [], code);
  }
  // 한국어가 아닌 안내는 영어 이름을 쓴다
  for (const code of OTHERS) assert.ok(!HANGUL.test(t(code, 'eng.commands')), code);
  assert.ok(COMMANDS.includes('`!토론 주제`'));
});

test('다른 언어의 안내에 나오는 참가자·역할 이름을 그대로 쓸 수 있다', () => {
  assert.equal(choices(), CHOICES);
  for (const code of OTHERS) withLocale(code, () => {
    for (const name of choices().split(', ')) assert.ok(cliFor(name), `${code}: ${name}`);
    for (const [name, id] of Object.entries(DUTY_ID)) {
      const shown = tt(`duty.${id}.name`);
      assert.deepEqual(roleFrom(shown), roleFrom(name), `${code}: ${shown}`);
      assert.equal(cleanRole({ name: shown.toUpperCase(), duty: 'x' }).name, name, '화면에서 고른 언어의 이름으로 보내도 기준 이름으로 저장한다');
      assert.ok(isDefaultDuty(name, tt(`duty.${id}.text`)));
      assert.ok(!HANGUL.test(showRoleText(roleFrom(name))), `${code}: ${showRoleText(roleFrom(name))}`);
    }
  });
  assert.equal(showRoleText(roleFrom('크리틱')), `크리틱: ${DUTIES.크리틱}`);
  assert.deepEqual(roleFrom('비용을 따진다'), { name: '', duty: '비용을 따진다' });
});

test('엔진의 명령 답변: 한국어는 그대로이고, 다른 언어에서는 한글이 섞이지 않는다', async () => {
  const ko = (await projectCommand('i18n-test', { name: '명령어', args: '' })).text;
  assert.ok(ko.startsWith('채널에서 쓸 수 있는 명령: `!토론 주제`'), ko);
  for (const code of OTHERS) await withLocale(code, async () => {
    const texts = [styleMenu(), ...(await Promise.all(['명령어', '역할', '참가자', '의장', '레드팀'].map(name => projectCommand('i18n-test', { name, args: '' })))).map(r => r.text)];
    for (const text of texts) assert.ok(!HANGUL.test(text), `${code}: ${text}`);
  });
});

test('"/" 메뉴: 언어별 이름과 설명이 Discord 규칙에 맞는다', () => {
  // 이름: 소문자, 글자·숫자·-_ 만, 32자까지. 설명: 1~100자. 한 명령 안에서 옵션 이름은 언어마다 겹치지 않는다
  const check = (x, path) => {
    for (const [l, v] of Object.entries(x.name_localizations ?? {})) assert.ok(/^[-_\p{L}\p{N}]{1,32}$/u.test(v) && v === v.toLowerCase(), `${path} 이름 ${l}: ${v}`);
    for (const [l, v] of Object.entries({ ko: x.description, ...x.description_localizations })) assert.ok(v.length >= 1 && v.length <= 100, `${path} 설명 ${l}: ${v.length}자`);
  };
  for (const c of SLASH) {
    assert.ok(c.name_localizations && c.description_localizations, c.name);
    check(c, c.name);
    for (const o of c.options) { check(o, `${c.name}.${o.name}`); for (const ch of o.choices ?? []) assert.ok(ch.name_localizations, `${c.name}.${o.name}.${ch.name}`); }
    for (const l of Object.keys(c.name_localizations)) { const ns = c.options.map(o => o.name_localizations[l]); assert.equal(new Set(ns).size, ns.length, `${c.name} ${l}`); }
    // 다른 언어의 이름으로 "!명령"을 써도 같은 명령이다
    assert.equal(parseCommand(`!${c.name_localizations['en-US']}`).name, c.name);
    // README.md: 영어 "!명령"은 모두 "/" 메뉴에도 있다. 언어 팩이 없는 Discord 언어(프랑스어 등)에서도 한국어가 아니라 영어 이름으로 보인다
    assert.equal(c.name_localizations.fr, c.name_localizations['en-US']); assert.equal(c.description_localizations.de, c.description_localizations['en-US']);
    assert.equal(c.name_localizations.ko, undefined);
  }
  for (const l of Object.keys(SLASH[0].name_localizations)) { const ns = SLASH.map(c => c.name_localizations[l]); assert.equal(new Set(ns).size, ns.length, l); }
});
