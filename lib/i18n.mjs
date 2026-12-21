// 공통 다국어(i18n) 엔진.
// 지원 언어: ko(기본), en, ja, zh-CN.
// 언어 팩은 locales/<코드>.json 한 곳에 두고(SSoT), 웹 UI·서버·CLI가 함께 쓴다.

import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './root.mjs';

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
  if (!val) throw new Error(tt('err.unsupportedLocale', { locale }));
  mkdirSync(root, { recursive: true });
  const p = prefPath(root);
  writeFileSync(p, JSON.stringify({ locale: val }, null, 2) + '\n', { mode: 0o600 });
  try { chmodSync(p, 0o600); } catch {}
  prefCache = null;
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

// ---------- 서버·봇·CLI가 쓰는 "지금 언어" ----------
// 순서: 처리 중인 요청의 언어(withLocale) → 환경 변수 DUGGLE_LANG → 저장한 언어 설정 → 마지막으로 본 웹 화면의 언어 → 한국어.
// 저장한 설정이 '자동'일 때 터미널의 LANG은 보지 않는다. 터미널 언어와 쓰는 언어가 다른 경우가 많아서다.
const scope = new AsyncLocalStorage();
let lastSeen = null;      // 설정이 '자동'일 때, 웹 화면이 마지막으로 쓴 언어 (요청 밖에서 도는 일에 쓴다). locale.json의 seen에도 남겨서 서버를 다시 켠 뒤와 Discord 봇도 따른다
let prefCache = null;     // { root, at, val, seen } 언어 설정 파일을 줄마다 다시 읽지 않게 1초 동안 기억한다

const loadSeen = root => { try { return normalizeLocale(JSON.parse(readFileSync(prefPath(root), 'utf8'))?.seen, { strict: true }); } catch { return null; } };
const cachedPref = root => {
  const now = Date.now();
  if (!prefCache || prefCache.root !== root || now - prefCache.at >= 1000) prefCache = { root, at: now, val: loadLocalePref(root), seen: loadSeen(root) };
  return prefCache.val;
};

/** fn이 도는 동안(그 안에서 기다리는 일까지) 쓸 언어를 정한다. 웹 요청 하나, Discord 메시지 하나를 감싼다. */
export function withLocale(locale, fn) {
  return scope.run({ locale: normalizeLocale(locale) }, fn);
}

/** 웹 화면이 지금 쓰는 언어를 알려 둔다. 설정이 '자동'일 때 요청 밖의 일(감독, 알림)이 이 언어를 따른다. */
export function noteSeenLocale(locale) {
  const next = normalizeLocale(locale, { strict: true });
  if (!next) return;
  lastSeen = next;
  if (loadLocalePref() !== 'auto' || loadSeen(ROOT) === next) return;
  try {
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(prefPath(ROOT), JSON.stringify({ locale: 'auto', seen: next }, null, 2) + '\n', { mode: 0o600 });
    prefCache = null;
  } catch {} // 못 적어도 이 서버가 켜져 있는 동안은 lastSeen으로 따른다
}

export function currentLocale(root = ROOT) {
  const inScope = scope.getStore()?.locale;
  if (inScope) return inScope;
  const env = normalizeLocale(process.env.DUGGLE_LANG ?? '', { strict: true });
  if (env) return env;
  const pref = cachedPref(root);
  if (pref !== 'auto') return pref;
  return lastSeen ?? prefCache.seen ?? DEFAULT_LOCALE;
}

/** 요청 하나의 언어: 저장한 설정이 있으면 그것, 없으면 브라우저의 Accept-Language. */
export function requestLocale(acceptLanguage = '', root = ROOT) {
  const pref = cachedPref(root);
  return pref !== 'auto' ? pref : detectLocale(acceptLanguage);
}

/** 지금 언어로 번역한다. lib·서버·봇·CLI에서 사용자에게 보이는 글은 모두 이걸 거친다. */
export const tt = (key, params = null) => t(currentLocale(), key, params);

// AI가 사용자에게 쓰는 글(브리핑·보고·고른 까닭)의 언어. 프롬프트는 한국어로 두고 "무슨 언어로 써라"에만 넣는다
const AI_LANG = { ko: '한국어', en: '영어(English)', ja: '일본어(日本語)', 'zh-CN': '중국어 간체(简体中文)' };
export const aiLang = () => AI_LANG[currentLocale()];
// 프롬프트가 온통 한국어면 "영어로 써라" 한 구절은 묻힌다. 그래서 프롬프트의 맨 끝에 그 언어로 한 번 더 적는다
//   own = 사용자가 읽을 칸, same = 상대 AI에게 보낼 칸과 어느 글의 언어를 따를지
const LANG_NAME = { ko: 'Korean', en: 'English', ja: 'Japanese (日本語)', 'zh-CN': 'Simplified Chinese (简体中文)' };
// 일본어는 영어로만 적으면 Haiku가 한국어로 쓴다(실제 호출로 확인). 그 언어로 한 번 더 적는다. 프롬프트가 한국어라 ko에는 필요 없다
const LANG_OWN = { en: ' Not in Korean.', ja: ' 必ず日本語で書くこと。韓国語で書いてはいけない。', 'zh-CN': ' 必须用简体中文书写，不要用韩语。' };
export const langName = () => LANG_NAME[currentLocale()];
export const langRule = (own, same = null) => `

OUTPUT LANGUAGE (this overrides the language of this prompt and any other language preference):
- ${own}: always write in ${LANG_NAME[currentLocale()]}, no matter what language the material is in.${LANG_OWN[currentLocale()] ?? ''}${same ? `
- ${same}` : ''}`;

/** 어느 언어로 쓰였든 그 문구인지 본다. 문구의 {값} 자리는 아무 글이나 받는다. 글의 맨 앞에서만 찾는다. */
export const startsWithAny = (text, key) => SUPPORTED_LOCALES.some(({ code }) =>
  new RegExp('^' + t(code, key).split(/\{\w+\}/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\n]+?')).test(String(text ?? '').trim()));
