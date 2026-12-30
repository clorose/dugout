// 테스트가 화면·엔진의 문구를 확인할 때 쓰는 것. 문구를 적어 두지 않고 번역 파일에서 불러와, 문구를 고쳐도 테스트가 깨지지 않는다
// lib/i18n.mjs를 부르지 않는다: 부르는 순간 데이터 폴더가 정해져서, 임시 폴더를 정하기 전이면 진짜 ~/.lycao를 읽는다
import { readFileSync } from 'node:fs';
const KO = JSON.parse(readFileSync(new URL('../locales/ko.json', import.meta.url), 'utf8'));
const of = key => { if (!Object.hasOwn(KO, key)) throw new Error(`없는 문구: ${key}`); return KO[key]; }; // 키를 틀리면 조용히 통과하지 않게
export const ko = (key, params = {}) => of(key).replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);
// 값 자리에는 아무 글이나 받는 정규식. 주는 값은 그 글이어야 한다
const fill = (text, params) => new RegExp(text.split(/(\{\w+\})/).map(p => { const k = /^\{(\w+)\}$/.exec(p)?.[1]; return k && params[k] == null ? '[\\s\\S]*?' : String(k ? params[k] : p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join(''));
export const koRe = (key, params = {}) => fill(of(key), params);
export const has = (text, want) => want instanceof RegExp ? want.test(text) : text.includes(want);
// AI에게 보내는 글(locales/prompts/ko/<이름>.md)이 들어갔는지 보는 정규식. 그 부분(<<부분>>)의 첫 줄로 찾고, 부분을 안 주면 글의 첫 줄로 찾는다
const promptLine = (name, part) => {
  const all = readFileSync(new URL(`../locales/prompts/ko/${name}.md`, import.meta.url), 'utf8'), body = part ? all.split(`<<${part}>>`)[1]?.split(`<</${part}>>`)[0] : all;
  if (!body?.trim()) throw new Error(`없는 글: ${name} ${part ?? ''}`);
  return body.trim().split('\n')[0];
};
export const promptRe = (name, part, params = {}) => fill(promptLine(name, part), { tagUser: of('tag.user'), tagChair: of('tag.chair'), tagNotice: of('tag.notice'), ...params });
// 가짜 AI가 무슨 부탁을 받았는지 알아보는 글: 값이 들어가는 자리를 뺀 가장 긴 조각. includes로 찾을 때 쓴다
const piece = text => text.split(/\{\w+\}/).reduce((a, b) => (b.length > a.length ? b : a)).trim();
export const koPart = key => piece(of(key));
export const promptPart = (name, part) => piece(promptLine(name, part));
