// Discord에서 쓴 참가자 이름을 알아듣는다: "클로드 즈푸 제미나이", "클로드:opus, 코덱스"
import { adapters } from '../adapters/index.mjs';

// 앞의 것이 안내에 보이는 이름. 여기 없는 CLI는 Discord에서 부를 수 없다 (Cursor는 아직 안 쓴다)
const NAMES = {
  claude: ['클로드'],
  codex: ['코덱스'],
  glm: ['즈푸', '지푸', 'zhipu'],
  agy: ['제미나이', 'gemini', 'antigravity', '안티그래비티'],
  opencode: ['오픈코드'],
};
export const CHOICES = Object.keys(NAMES).map(cli => NAMES[cli][0]).join(', ');
const flat = s => s.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
const cliFor = word => Object.keys(NAMES).find(cli => [cli, ...NAMES[cli]].some(n => flat(n) === flat(word)));
const words = text => text.split(/[\s,]+/).filter(Boolean);

// 모델은 CLI가 알려 준 목록에서 찾는다. 틀린 이름으로 시작하면 토론 도중에야 오류가 난다
async function modelFor(cli, word) {
  const list = await adapters[cli].models();
  const keys = m => [m.id, m.id.split('/').pop(), m.name].map(flat);
  const exact = list.find(m => keys(m).includes(flat(word)));
  if (exact) return exact.id;
  const near = list.filter(m => keys(m).some(k => k.includes(flat(word))));
  if (near.length === 1) return near[0].id;
  const show = (near.length ? near : list).slice(0, 20).map(m => `\`${m.id.split('/').pop()}\``).join(', ');
  throw new Error(near.length ? `${adapters[cli].label} 모델 "${word}"에 맞는 것이 여럿입니다: ${show}` : `${adapters[cli].label}에 "${word}" 모델이 없습니다.${show ? ` 고를 수 있는 모델: ${show}` : ''}`);
}

// → [{ cli, model }]
export async function parseSeats(text) {
  const seats = [];
  for (const w of words(text)) {
    const [name, model] = w.split(/:(.*)/s);
    const cli = cliFor(name);
    if (!cli) throw new Error(`모르는 참가자입니다: ${name}\n부를 수 있는 참가자: ${CHOICES}`);
    seats.push({ cli, model: model ? await modelFor(cli, model) : null });
  }
  return seats;
}

// 방에 있는 참가자를 이름(Claude 2), ID(claude-2), 한글 이름(클로드, 클로드2)으로 찾는다
export function findMembers(text, members) {
  return words(text).map(w => {
    const [, base, n] = flat(w).match(/^(.*?)(\d*)$/);
    const cli = cliFor(base);
    const same = members.filter(m => (m.cli ?? m.id) === cli);
    const hit = n ? same.filter(m => (m.id.match(/-(\d+)$/)?.[1] ?? '1') === n) : same;
    if (!hit.length) throw new Error(`이 토론에 없는 참가자입니다: ${w}`);
    if (hit.length > 1) throw new Error(`${w}가 여럿입니다. 번호를 붙여 주세요: ${hit.map(m => m.label.replace(' ', '')).join(', ')}`);
    return hit[0];
  });
}

export const showSeat = ({ cli, model }) => adapters[cli].label + (model ? ` (${model.split('/').pop()})` : '');
