import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  normalizeLocale,
  detectLocale,
  loadMessages,
  clearI18nCache,
  t,
  loadLocalePref,
  saveLocalePref,
  resolveLocale,
} from '../lib/i18n.mjs';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'locales');

test('normalizeLocale: 지역 코드와 대소문자·언더스코어를 지원 언어로 정규화한다', () => {
  assert.equal(normalizeLocale('ko'), 'ko');
  assert.equal(normalizeLocale('ko-KR'), 'ko');
  assert.equal(normalizeLocale('en_US'), 'en');
  assert.equal(normalizeLocale('EN-gb'), 'en');
  assert.equal(normalizeLocale('ja-JP'), 'ja');
  assert.equal(normalizeLocale('zh-Hans-CN'), 'zh-CN');
  assert.equal(normalizeLocale('zh_TW'), 'zh-CN');
  assert.equal(normalizeLocale('fr-FR'), DEFAULT_LOCALE);
  assert.equal(normalizeLocale('fr-FR', { strict: true }), null);
  assert.equal(normalizeLocale('', { strict: true }), null);
  assert.equal(normalizeLocale(null, { strict: true }), null);
});

test('detectLocale: Accept-Language 우선순위(q)와 환경 변수를 해석한다', () => {
  assert.equal(detectLocale('fr-FR,fr;q=0.9,en-US;q=0.8,ko;q=0.7'), 'en');
  assert.equal(detectLocale('ja;q=0.6,zh-CN;q=0.9'), 'zh-CN');
  assert.equal(detectLocale('de-DE', 'ja_JP.UTF-8'), 'ja');
  assert.equal(detectLocale('', 'en_US.UTF-8'), 'en');
  assert.equal(detectLocale('', ''), 'ko');
});

test('t: 번역 조회, {param} 치환, 폴백, 프로토타입 키 차단을 처리한다', () => {
  assert.equal(t('ko', 'mgr.mode.semi'), '반자동');
  assert.equal(t('en', 'mgr.mode.semi'), 'Semi-Auto');
  assert.equal(t('ja', 'mgr.mode.semi'), '半自動');
  assert.equal(t('zh-CN', 'mgr.mode.semi'), '半自动');
  assert.equal(t('ko', 'chat.imageTag'), '이미지');
  assert.equal(t('en', 'chat.imageTag'), 'Image');
  assert.equal(t('ja', 'chat.imageTag'), '画像');
  assert.equal(t('zh-CN', 'chat.imageTag'), '图片');
  assert.equal(t('en', 'hq.sumNeed', { n: 5 }), '5 to decide');
  assert.equal(t('ko', 'hq.sumNeed', { n: 3 }), '확인 필요 3개');
  // 없는 키는 키 문자열 그대로 반환
  assert.equal(t('en', 'no.such.key'), 'no.such.key');
  // 프로토타입 키는 번역으로 누출되지 않는다
  assert.equal(t('en', 'toString'), 'toString');
  assert.equal(t('en', 'constructor'), 'constructor');
});

test('loadLocalePref / saveLocalePref: 0600 권한으로 저장하고 잘못된 값은 거부한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lycao-i18n-'));
  try {
    assert.equal(loadLocalePref(dir), 'auto');
    assert.equal(saveLocalePref('en-US', dir), 'en');
    assert.equal(loadLocalePref(dir), 'en');
    const mode = statSync(join(dir, 'locale.json')).mode & 0o777;
    assert.equal(mode, 0o600);
    assert.equal(saveLocalePref('auto', dir), 'auto');
    assert.equal(loadLocalePref(dir), 'auto');
    assert.throws(() => saveLocalePref('xx-INVALID', dir), /지원하지 않는 언어/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveLocale: queryLang > 저장 설정 > Accept-Language 순으로 우선한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lycao-i18n-res-'));
  try {
    assert.equal(resolveLocale({ acceptLanguage: 'ja-JP', root: dir }).locale, 'ja');
    saveLocalePref('en', dir);
    assert.equal(resolveLocale({ acceptLanguage: 'ja-JP', root: dir }).locale, 'en');
    assert.equal(resolveLocale({ queryLang: 'zh-CN', acceptLanguage: 'ja-JP', root: dir }).locale, 'zh-CN');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('언어팩 키 일치: en·ja·zh-CN은 ko.json과 키와 자리표시자({param})가 완전히 같다', () => {
  clearI18nCache();
  const ko = JSON.parse(readFileSync(join(LOCALES_DIR, 'ko.json'), 'utf8'));
  const koKeys = Object.keys(ko).sort();
  assert.ok(koKeys.length >= 60, `ko.json 키 수: ${koKeys.length}`);

  const placeholders = str => [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]).sort();

  for (const { code } of SUPPORTED_LOCALES) {
    const dict = JSON.parse(readFileSync(join(LOCALES_DIR, `${code}.json`), 'utf8'));
    const keys = Object.keys(dict).sort();
    assert.deepEqual(keys, koKeys, `${code}.json 키 목록이 ko.json과 일치해야 한다`);
    for (const k of koKeys) {
      assert.equal(typeof dict[k], 'string', `${code}.${k}는 문자열`);
      assert.ok(dict[k].trim().length > 0, `${code}.${k}는 비어 있으면 안 된다`);
      assert.deepEqual(placeholders(dict[k]), placeholders(ko[k]), `${code}.${k} 자리표시자 일치`);
    }
    const loaded = loadMessages(code);
    assert.equal(Object.keys(loaded).length, koKeys.length);
  }
});

test('번역 파일에 같은 키가 두 번 없다 (뒤의 것이 앞의 것을 조용히 덮어쓴다)', () => {
  for (const { code: l } of SUPPORTED_LOCALES) {
    const keys = [...readFileSync(join(LOCALES_DIR, `${l}.json`), 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map(m => m[1]);
    assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], l);
  }
});

// locales/GLOSSARY.md 기준 자동 검사: ko.json 전체, 한국어 프롬프트, index.html, README-ko.md에 금지어가 남지 않게 막는다
test('한국어 용어집(locales/GLOSSARY.md) 준수: 금지어 0건', () => {
  const ROOT_DIR = join(LOCALES_DIR, '..');
  const ko = JSON.parse(readFileSync(join(LOCALES_DIR, 'ko.json'), 'utf8'));
  const promptsDir = join(LOCALES_DIR, 'prompts', 'ko');
  const promptFiles = readdirSync(promptsDir).filter(f => f.endsWith('.md')).sort();

  // 예외만 먼저 지운 뒤 금지어를 찾는다 (Discord 명령 !허락/!거절, 일반 동사 "읽기만 하-", 토론 "합치고 추리-", 따옴표 안 사용자 입력 예시 "합쳐")
  const stripExceptions = s => s
    .replace(/![허락거절]+/g, '')
    .replace(/읽기만\s*(?:합니다|하며|한다)/g, '')
    .replace(/합치고\s*추리[기며는고다림]/g, '')
    .replace(/"[^"]*합[쳐치][^"]*"/g, '')
    .replace(/민감 정보\(비밀값\)/g, '');

  const RULES = [
    ['허락', /허락/],
    ['거절', /거절/],
    ['대신 승인', /대신 승인/],
    ['읽기만', /읽기만/],
    ['권한 더 쓰기', /권한 더 쓰기/],
    ['합치기/합칠/합쳤/합치지', /합치기|합칠|합쳤|합치지|합쳐/],
    ['바꾼 파일/바뀐 파일', /바[꾼뀐] 파일/],
    ['그림/사진', /그림|사진/],
    ['단추', /단추/],
    ['표(DB 테이블)', /표를 만들/],
    ['포스트그레', /포스트그레/],
    ['짝 짓기/짝 코드/짝 기기', /짝\s*(?:짓기|지은|코드|기기)/],
    ['듣는 중/듣지 않음/듣기', /듣는 중|듣지 않|듣지 못했|듣기를 껐|듣기 시작/],
    ['띄우다/떠 있는 세션/켜져 있는/켜진 서버', /떠 있는 세션|띄우고|띄울 때|띄울 수 없는|띄울 명령|띄울까요|띄우는 중|띄우지 못|세션을 띄웁|세션으로 띄웁|세션을 띄울|안 떠 있으면|켜져 있는|켜져 있는지|켜진 서버|서버가 켜져 있|이미 켜져 있/],
    ['되살리다', /되살/],
    ['열쇠 파일', /열쇠 파일/],
    ['비밀값(단독)', /비밀값/],
    ['조종', /조종/],
    ['정하실', /정하실/],
    ['하던 대화/하던 일', /하던 대화|하던 일|하던 작업|하던 폴더/],
    ['쉬는 대화/쉬는 동안', /쉬는 대화|쉬는 동안/],
    ['한참 멈춘/오래 멈춘 대화', /한참 멈춘|오래 멈춘 대화/],
    ['넘게 답장 없음', /넘게 답장 없음/],
    ['계획 먼저', /계획 먼저/],
    ['말을 보낸 뒤/보던 곳에 있기/말을 걸면/시킨 말/앞의 말/최근 말', /말을 보낸 뒤|보던 곳에 있기|말을 걸면|말을 걸 수|시킨 말|앞의 말|최근 말/],
    ['답이 오면 알림', /답이 오면 알림/],
    ['쓴 공간/대화가 찬 정도/쓴 토큰', /쓴 공간|대화가 찬 정도|쓴 토큰/],
    ['다시 켜기/다시 켭니다', /다시 켜(?:기|ㅂ니다|지는)|다시 켭니다/],
    ['달라진 점', /달라진 점/],
    ['받는 중(다운로드)', /받는 중/],
    ['미커밋/미푸시/미머지/푸시 안 한/커밋 안 된 변경', /미커밋|미푸시|미머지|푸시 안 한|커밋 안 된 변경/],
    ['파일은 고치지/고치고/고칩니다/부를 AI/따로 부르기/에게 물어봄/답 내용/답을 기다리는/까닭/치우려면/덜 마친/고르세요·골라야', /파일[은을] (?:바로 )?고치(?:지|고|게|ㄴ다)|고칩니다|고칠 수|고쳤습니다|부를 AI|따로 부르기|에게 물어봄|(?<![응대])답 내용|답을 기다리는|까닭|치우려면|치운 뒤|치운 폴더|덜 마친|덜 마쳤|덜 끝났|고르세요|골라야 합니다|골라 주세요|다시 고르기|골라 보기|목록에서 빼기|즐겨찾기에서 빼기|뺀 파일:|찾은 것이 없습니다|앞 대화|바뀐 코드|새 답(?=\s|이|은|을|도| 없|\d)|읽지 않은 답|안 읽은 답|마지막 답(?=:|\s|을)|답 기다림|답하는 중|뒤에서 돌던|뒤에서 켠다|뒤에서 돕니다|영구 삭제|흐린 체크|(?<!심)링크로 연결된|링크가 들어 있어|지울 대화|앞에서 알린|보기 전용|겹칩니다|겹친 곳|AI 것으로|내 것으로|직접 고치기|직접 고침|안 쓰는 워크트리/],
    ['AI ~님 호칭', /(?<!아)님(?=[을를은는이가의 ."]|에게)/],
    ['옛 이름/오타(허들·짚쨩)', /허들|짚쨩/],
  ];

  const bad = [];
  const scan = (where, text) => {
    const clean = stripExceptions(text);
    for (const [label, re] of RULES) {
      if (re.test(clean)) bad.push(`${where} [${label}]: ${text.replace(/\s+/g, ' ').slice(0, 90)}`);
    }
  };

  for (const [k, v] of Object.entries(ko)) {
    scan(`locales/ko.json:${k}`, v);
    if (/^(?:cmd|mgr)\./.test(k) && !/(?:Placeholder|preset\d+Text)$/.test(k) && /(?:않았어|못했어|없어\.|있어\.|올렸어|정해 줘)/.test(v)) {
      bad.push(`locales/ko.json:${k} [반말]: ${v}`);
    }
  }
  for (const f of promptFiles) {
    for (const [i, line] of readFileSync(join(promptsDir, f), 'utf8').split('\n').entries()) {
      scan(`locales/prompts/ko/${f}:${i + 1}`, line);
    }
  }
  const html = readFileSync(join(ROOT_DIR, 'ui', 'index.html'), 'utf8')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  for (const [i, line] of html.split('\n').entries()) scan(`ui/index.html:${i + 1}`, line);
  for (const [i, line] of readFileSync(join(ROOT_DIR, 'README-ko.md'), 'utf8').split('\n').entries()) {
    scan(`README-ko.md:${i + 1}`, line);
  }

  assert.deepEqual(bad, [], `용어집 위반 ${bad.length}건:\n${bad.join('\n')}`);
});
