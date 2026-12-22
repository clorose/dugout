// Discord의 "/" 메뉴. 고른 것을 같은 뜻의 "!명령" 글로 바꿔 넘기므로, "!"와 "/"는 늘 똑같이 동작한다 (명령 처리는 한 곳).
// 여기에는 메뉴에 보일 이름과 설명만 둔다. 글은 언어 팩(locales/*.json)의 slash.* 에 있다.
import { STYLES, STYLE_ID } from '../lib/roles.mjs';
import { englishName } from '../lib/engine.mjs';
import { t } from '../lib/i18n.mjs';

// 메뉴의 기본 이름·설명은 한국어이고, 보는 사람의 Discord 앱 언어가 한국어가 아니면 그 언어(언어 팩이 없으면 영어)로 보인다.
// 고른 결과로 오는 이름과 값은 언제나 기본(한국어)이라서 처리하는 쪽은 그대로다. 영어 밖의 언어도 명령 이름은 "!명령"과 같은 영어 이름을 쓴다
// Discord가 받는 언어 코드 (ko 제외). 목록에 없는 코드를 보내면 등록 전체가 거절된다: https://discord.com/developers/docs/reference#locales
const DISCORD_LOCALES = ['id', 'da', 'de', 'en-GB', 'en-US', 'es-ES', 'es-419', 'fr', 'hr', 'it', 'lt', 'hu', 'nl', 'no', 'pl', 'pt-BR', 'ro', 'fi', 'sv-SE', 'vi', 'tr', 'cs', 'el', 'bg', 'ru', 'uk', 'hi', 'th', 'zh-CN', 'ja', 'zh-TW'];
const PACK = { ja: 'ja', 'zh-CN': 'zh-CN' }; // 우리 언어 팩이 있는 Discord 언어. 나머지는 영어
const LOCALES = Object.fromEntries(DISCORD_LOCALES.map(l => [l, PACK[l] ?? 'en']));
const each = make => Object.fromEntries(Object.entries(LOCALES).map(([discord, locale]) => [discord, make(locale)]));
// 설명: 문구 키 하나, 또는 언어를 받아 글을 만드는 함수
const text = desc => typeof desc === 'function' ? desc : locale => t(locale, desc);
const described = desc => ({ description: text(desc)('ko'), description_localizations: each(text(desc)) });
const named = key => ({ name: t('ko', key), name_localizations: each(locale => t(locale, key)) });

const str = (key, desc, more = {}) => ({ type: 3, ...named(key), ...described(desc), max_length: 1500, ...more });
const pick = (key, desc, keys) => ({ type: 3, ...named(key), ...described(desc), choices: keys.map(k => ({ ...named(k), value: t('ko', k) })) });
const need = { required: true };
const who = (more = {}, desc = 'slash.who') => str('slash.opt.name', desc, more);
const DM = [0, 1]; // 서버와 봇 DM 양쪽
const styleDesc = n => locale => t(locale, 'slash.styleDesc', { when: t(locale, `style.${STYLE_ID[n]}.when`), what: t(locale, `style.${STYLE_ID[n]}.what`) });

// [명령 이름, 설명, 옵션, 쓸 수 있는 곳]
const LIST = [
  ...Object.keys(STYLES).map(n => [n, n === '토론' ? 'slash.debate' : styleDesc(n), [str('slash.opt.topic', 'slash.topic')]]),
  ['역할', 'slash.role', [who(), str('slash.opt.duty', 'slash.roleDuty')]],
  ['시작', 'slash.start'],
  ['취소', 'slash.cancel'],
  ['작업', 'slash.task', [str('slash.opt.duty', 'slash.taskWhat'), who()]],
  ['중단', 'slash.stop'],
  ['허락', 'slash.allow', [str('slash.opt.number', 'slash.askNumber')]],
  ['거절', 'slash.deny', [str('slash.opt.number', 'slash.askNumber')]],
  ['머지', 'slash.merge'],
  ['가져오기', 'slash.take'],
  ['버리기', 'slash.discard'],
  ['참가자', 'slash.participants'],
  ['초대', 'slash.invite', [who(need)]],
  ['내보내기', 'slash.kick', [who(need)]],
  ['순서', 'slash.order', [who(need)]],
  ['의장', 'slash.chair', [who({}, 'slash.chairWho')]],
  ['격리', 'slash.isolate', [who(need)]],
  ['격리해제', 'slash.unisolate', [who(need)]],
  ['폴더', 'slash.folder', [str('slash.opt.path', 'slash.folderPath')]],
  ['브리핑', 'slash.briefing', [str('slash.opt.time', 'slash.briefingTime')], DM],
  ['알림', 'slash.notify', [pick('slash.opt.state', 'slash.notifyState', ['slash.on', 'slash.off'])], DM],
  ['명령어', 'slash.help'],
];
export const SLASH = LIST.map(([name, desc, options = [], contexts = [0]]) => ({ type: 1, name, name_localizations: each(() => englishName(name)), ...described(desc), options, contexts, integration_types: [0] }));

// 메뉴에서 고른 것 → "!레드팀 주제". 값은 "!명령"이 읽는 순서로 놓는다
const ORDER = { 작업: ['이름', '할일'] };
export function slashText({ name, options = [] }) {
  const def = LIST.find(x => x[0] === name), order = ORDER[name] ?? (def?.[2] ?? []).map(o => o.name);
  return [`!${name}`, ...order.map(n => options.find(o => o.name === n)?.value).filter(v => v != null && String(v).trim())].join(' ');
}
