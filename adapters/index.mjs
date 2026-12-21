// 참가자 어댑터 레지스트리. 새 CLI를 붙이려면 adapters/<name>.mjs를 만들고 여기 한 줄 추가.
// base: true = 토론 고정 멤버(퇴장 불가). 나머지는 손님으로 참여/퇴장 가능.
import claude from './claude.mjs';
import codex from './codex.mjs';
import glm from './glm.mjs';
import opencode from './opencode.mjs';
import agy from './agy.mjs';
import cursor from './cursor.mjs';
import { tt } from '../lib/i18n.mjs';

export const adapters = { claude, codex, glm, agy, opencode, cursor };
export const BASE = ['claude', 'codex'];

export function getAdapter(name) {
  const a = typeof name === 'string' && Object.hasOwn(adapters, name) ? adapters[name] : null;
  if (!a) throw new Error(tt('err.adapterUnknown', { name, list: Object.keys(adapters).join(', ') }));
  return a;
}
