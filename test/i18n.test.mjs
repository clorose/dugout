import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs';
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
  assert.equal(t('en', 'mgr.doneSummary', { n: 5 }), 'Manager Activity (5)');
  assert.equal(t('ko', 'mgr.doneSummary', { n: 3 }), '감독 처리 기록 (3)');
  // 없는 키는 키 문자열 그대로 반환
  assert.equal(t('en', 'no.such.key'), 'no.such.key');
  // 프로토타입 키는 번역으로 누출되지 않는다
  assert.equal(t('en', 'toString'), 'toString');
  assert.equal(t('en', 'constructor'), 'constructor');
});

test('loadLocalePref / saveLocalePref: 0600 권한으로 저장하고 잘못된 값은 거부한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'duggle-i18n-'));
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
  const dir = mkdtempSync(join(tmpdir(), 'duggle-i18n-res-'));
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
