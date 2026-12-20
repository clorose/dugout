// 공통 다국어(i18n) 엔진.
// 지원 언어: ko(기본), en, ja, zh-CN.
// 언어 팩은 locales/<코드>.json 한 곳에 두고(SSoT), 웹 UI·서버·CLI가 함께 쓴다.

import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './room.mjs';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'locales');

export const DEFAULT_LOCALE = 'ko';

export const SUPPORTED_LOCALES = [
  { code: 'ko', name: '한국어' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'zh-CN', name: '简体中文' },
];

const SUPPORTED_SET = new Set(SUPPORTED_LOCALES.map(l => l.code));
const cache = new Map();

/**
 * 입력 문자열을 지원 로케일 코드로 정규화한다.
 * 알 수 없는 값이면 strict=true일 때 null, 아니면 DEFAULT_LOCALE('ko')을 돌려준다.
 */
export function normalizeLocale(raw, { strict = false } = {}) {
  if (typeof raw !== 'string') return strict ? null : DEFAULT_LOCALE;
  const s = raw.trim().replace(/_/g, '-');
  if (!s) return strict ? null : DEFAULT_LOCALE;
  const low = s.toLowerCase();
  if (low === 'ko' || low.startsWith('ko-')) return 'ko';
  if (low === 'en' || low.startsWith('en-')) return 'en';
  if (low === 'ja' || low.startsWith('ja-') || low === 'jp') return 'ja';
  if (low === 'zh' || low.startsWith('zh-')) return 'zh-CN';
  return strict ? null : DEFAULT_LOCALE;
}

/**
 * HTTP Accept-Language 헤더나 환경 변수(LANG/LC_ALL)에서 가장 알맞은 지원 로케일을 고른다.
 */
export function detectLocale(acceptLanguage = '', envLang = '') {
  if (typeof acceptLanguage === 'string' && acceptLanguage.trim()) {
    const items = acceptLanguage
      .split(',')
      .map(part => {
        const [tag, ...rest] = part.trim().split(';');
        const qPart = rest.find(r => r.trim().startsWith('q='));
        const q = qPart ? Number(qPart.trim().slice(2)) : 1;
        return { tag: tag.trim(), q: Number.isFinite(q) ? q : 0 };
      })
      .filter(x => x.tag && x.q > 0)
      .sort((a, b) => b.q - a.q);
    for (const item of items) {
      const norm = normalizeLocale(item.tag, { strict: true });
      if (norm) return norm;
    }
  }
  if (typeof envLang === 'string' && envLang.trim()) {
    const clean = envLang.split('.')[0];
    const norm = normalizeLocale(clean, { strict: true });
    if (norm) return norm;
  }
  return DEFAULT_LOCALE;
}

/**
 * 지정 로케일의 메시지 사전(key -> string)을 불러온다.
 * 프로토타입 오염을 막기 위해 null-prototype 객체로 캐시한다.
 */
export function loadMessages(locale = DEFAULT_LOCALE, { dir = LOCALES_DIR } = {}) {
  const code = normalizeLocale(locale);
  const key = `${dir}:${code}`;
  if (cache.has(key)) return cache.get(key);
  let parsed = {};
  try {
    parsed = JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf8'));
  } catch {
    if (code !== DEFAULT_LOCALE) return loadMessages(DEFAULT_LOCALE, { dir });
  }
  const dict = Object.create(null);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') dict[k] = v;
    }
  }
  cache.set(key, dict);
  return dict;
}

export function clearI18nCache() {
  cache.clear();
}

/**
 * 번역 문자열을 찾고 {name} 자리표시자를 치환한다.
 * 해당 언어에 없으면 기본 언어(ko), 거기에도 없으면 key 그대로 돌려준다.
 */
export function t(locale, key, params = null, opts = {}) {
  if (typeof key !== 'string' || !key) return '';
  const code = normalizeLocale(locale);
  const dict = loadMessages(code, opts);
  const fb = code === DEFAULT_LOCALE ? dict : loadMessages(DEFAULT_LOCALE, opts);
  let text = Object.hasOwn(dict, key) ? dict[key] : Object.hasOwn(fb, key) ? fb[key] : key;
  if (params && typeof params === 'object') {
    text = text.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (Object.hasOwn(params, k) && params[k] != null ? String(params[k]) : m));
  }
  return text;
}

const prefPath = (root = ROOT) => join(root, 'locale.json');

/**
 * 저장된 언어 설정('auto' | 'ko' | 'en' | 'ja' | 'zh-CN')을 읽는다.
 */
export function loadLocalePref(root = ROOT) {
  try {
    const raw = JSON.parse(readFileSync(prefPath(root), 'utf8'));
    if (raw?.locale === 'auto') return 'auto';
    const norm = normalizeLocale(raw?.locale, { strict: true });
    if (norm && SUPPORTED_SET.has(norm)) return norm;
  } catch {}
  return 'auto';
}

/**
 * 언어 설정을 <ROOT>/locale.json (권한 0600)에 저장한다.
 */
export function saveLocalePref(locale, root = ROOT) {
  const val = locale === 'auto' ? 'auto' : normalizeLocale(locale, { strict: true });
  if (!val) throw new Error(`지원하지 않는 언어입니다: ${locale}`);
  mkdirSync(root, { recursive: true });
  const p = prefPath(root);
  writeFileSync(p, JSON.stringify({ locale: val }, null, 2) + '\n', { mode: 0o600 });
  try { chmodSync(p, 0o600); } catch {}
  return val;
}

/**
 * 웹/CLI 요청에 대한 최종 로케일과 메시지 묶음을 계산한다.
 */
export function resolveLocale({ queryLang = '', acceptLanguage = '', envLang = '', root = ROOT } = {}) {
  const pref = loadLocalePref(root);
  const forced = normalizeLocale(queryLang, { strict: true });
  const locale = forced ?? (pref !== 'auto' ? pref : detectLocale(acceptLanguage, envLang));
  const messages = loadMessages(locale);
  const fallback = locale === DEFAULT_LOCALE ? messages : loadMessages(DEFAULT_LOCALE);
  return { locale, pref, supported: SUPPORTED_LOCALES, messages, fallback };
}
