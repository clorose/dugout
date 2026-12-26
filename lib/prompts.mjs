// AI에게 보내는 기본 글(프롬프트). 글은 locales/prompts/<언어>/<이름>.md에 두고(SSoT) 화면 언어에 맞는 것을 읽는다.
//   {값}            끼워 넣을 자리. 끼운 글 안의 {…}는 다시 바꾸지 않는다 (대화에 {project}라고 적혀 있어도 그대로)
//   <<이름>>…<</이름>>  그 값이 있을 때만 들어가는 부분
// 말은 언어마다 달라도 {값}·<<이름>>·JSON 모양은 같아야 한다 (test/prompts.test.mjs가 확인한다)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentLocale, t } from './i18n.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'locales', 'prompts');
const cache = new Map();

/** 기본 글 원문. 사용자가 고칠 때 보여 주는 것도 이것이다 */
export function promptText(name, locale = currentLocale()) {
  const key = `${locale}/${name}`;
  if (!cache.has(key)) cache.set(key, readFileSync(join(DIR, locale, `${name}.md`), 'utf8').trimEnd());
  return cache.get(key);
}

export function prompt(name, values = {}, locale = currentLocale()) {
  values = { tagUser: t(locale, 'tag.user'), tagChair: t(locale, 'tag.chair'), tagNotice: t(locale, 'tag.notice'), ...values }; // 대화 기록의 표시와 같은 값
  return promptText(name, locale)
    .replace(/<<(\w+)>>\n?([\s\S]*?)<<\/\1>>\n?/g, (_, k, body) => (values[k] ? body : ''))
    .replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(values, k) ? String(values[k] ?? '') : all));
}

// 대화·자료를 감싸는 표시. 한국어 글은 한국어 표시를, 나머지는 영어 표시를 쓴다 (md의 설명과 맞춘다)
const KO = { user: '사용자', none: '없음', unread: '(읽지 못함)', silent: '(말 없음)', cut: '…(가운데 생략)…', alias: '별칭', commit: '커밋', merge: '머지',
  reply: (n, x) => [`<답 번호="${n}" 프로젝트="${x.project}" 제목="${x.title}"${x.files != null ? ` 머지대기파일="${x.files}"` : ''}>`, '</답>'],
  todo: (n, x) => [`<할일 번호="${n}" 프로젝트="${x.project}">`, '</할일>'] };
const EN = { user: 'User', none: 'none', unread: '(could not be read)', silent: '(no message)', cut: '…(middle omitted)…', alias: 'aliases', commit: 'commit', merge: 'merge',
  reply: (n, x) => [`<reply n="${n}" project="${x.project}" title="${x.title}"${x.files != null ? ` files_waiting_to_merge="${x.files}"` : ''}>`, '</reply>'],
  todo: (n, x) => [`<todo n="${n}" project="${x.project}">`, '</todo>'] };
export const words = () => (currentLocale() === 'ko' ? KO : EN);

/** 최근 대화 14개. 마지막 둘은 길게 싣는다 */
export function talkText(turns, clip) {
  const w = words();
  return turns.slice(-14).map((t, i, l) => `[${t.role === 'user' ? w.user : 'AI'}]\n${clip(t.text, i >= l.length - 2 ? 12000 : 2000)}`).join('\n\n');
}
