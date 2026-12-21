// 노력 수준: AI가 답하기 전에 얼마나 깊이 생각할지. 모델 이름 뒤에 붙여 적는다("opus@high", CLI의 기본 모델이면 "@high").
// 모델이 지나가는 모든 곳(방 참가자, 내 모델, 기능별 모델)이 이 글자를 그대로 나르고, 어댑터의 turn이 떼어 CLI 인자로 넘긴다
import { tt } from './i18n.mjs';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']; // 낮은 것부터. 모델마다 되는 것은 어댑터의 models()가 준다
const TAIL = new RegExp(`^(.*)@(${EFFORTS.join('|')})$`, 's');
// → { model, effort } 없는 것은 null
export function splitEffort(model) {
  const m = TAIL.exec(model ?? '');
  return m ? { model: m[1] || null, effort: m[2] } : { model: model || null, effort: null };
}
export const withEffort = (model, effort) => `${splitEffort(model).model ?? ''}${effort ? `@${effort}` : ''}`;
// 사람이 볼 이름: "glm-5.4", "opus · 높음"
export function modelText(model) {
  const s = splitEffort(model);
  return [s.model ? s.model.split('/').pop() : tt('common.defaultModel'), s.effort && tt(`effort.${s.effort}`)].filter(Boolean).join(' · ');
}
