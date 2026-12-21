// Discord에서 쓴 참가자 이름을 알아듣는다: "클로드 GLM 제미나이", "클로드:opus, 코덱스"
import { adapters } from '../adapters/index.mjs';
import { tt, currentLocale } from './i18n.mjs';
import { modelText, splitEffort, withEffort } from './effort.mjs';

// 앞의 것이 안내에 보이는 이름. 여기 없는 CLI는 Discord에서 부를 수 없다
// (Cursor는 아직 안 쓴다. OpenCode는 모델이 아니라 여러 모델을 부르는 도구라서 이름만으로는 누가 말하는지 알 수 없다)
const NAMES = {
// 영어 이름은 대소문자·띄어쓰기를 가리지 않는다 (CLI 이름 claude, codex, glm, agy도 받는다)
  claude: ['클로드', '클쨩', '클코', '클로드코드', 'claudecode'],
  codex: ['코덱스', '지피티', '짚쨩', 'gpt', '챗지피티', 'chatgpt', 'openai'],
  glm: ['GLM', '지엘엠', 'zai', 'z.ai', '즈푸', '지푸', 'zhipu'],
  agy: ['제미나이', '제미니', '잼민이', 'gemini', '안티그래비티', 'antigravity', '에이지와이'],
};
export const CHOICES = Object.keys(NAMES).map(cli => NAMES[cli][0]).join(', ');
// 한국어가 아닌 안내에 보여 줄 이름 (cliFor가 알아듣는 이름이어야 한다)
const LATIN = { claude: 'claude', codex: 'codex', glm: 'GLM', agy: 'gemini' };
export const choices = () => currentLocale() === 'ko' ? CHOICES : Object.keys(NAMES).map(cli => LATIN[cli] ?? cli).join(', ');
const flat = s => s.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
export const cliFor = word => Object.keys(NAMES).find(cli => [cli, ...NAMES[cli]].some(n => flat(n) === flat(word)));
const words = text => text.split(/[\s,]+/).filter(Boolean);

// 모델은 CLI가 알려 준 목록에서 찾는다. 틀린 이름으로 시작하면 토론 도중에야 오류가 난다
// 뒤에 노력 수준을 붙일 수 있다: "opus@high", 기본 모델이면 "@high"
async function modelFor(cli, spec) {
  const { model: word, effort } = splitEffort(spec), list = await adapters[cli].models();
  const id = word && findModel(cli, word, list), can = id ? list.find(m => m.id === id).efforts ?? [] : list[0]?.efforts ?? [];
  if (effort && !can.includes(effort)) throw new Error(tt('err.effortMissing', { name: adapters[cli].label, effort, list: can.join(', ') || '-' }));
  return withEffort(id, effort);
}
function findModel(cli, word, list) {
  const keys = m => [m.id, m.id.split('/').pop(), m.name].map(flat);
  const exact = list.find(m => keys(m).includes(flat(word)));
  if (exact) return exact.id;
  const near = list.filter(m => keys(m).some(k => k.includes(flat(word))));
  if (near.length === 1) return near[0].id;
  const show = (near.length ? near : list).slice(0, 20).map(m => `\`${m.id.split('/').pop()}\``).join(', ');
  throw new Error(near.length ? tt('err.modelAmbiguous', { name: adapters[cli].label, word, list: show }) : `${tt('err.modelMissing', { name: adapters[cli].label, word })}${show ? tt('err.modelChoices', { list: show }) : ''}`);
}

// → [{ cli, model }]
export async function parseSeats(text) {
  const seats = [];
  for (const w of words(text)) {
    const [name, model] = w.split(/:(.*)/s);
    const cli = cliFor(name);
    if (!cli) throw new Error(tt('err.memberUnknown', { name, choices: choices() }));
    seats.push({ cli, model: model ? await modelFor(cli, model) : null });
  }
  return seats;
}

// 방에 있는 참가자를 이름(Claude 2), ID(claude-2), 한글 이름(클로드, 클로드2)으로 찾는다
// missing = 못 찾았을 때 쓸 문구 키 (채널의 기본 참가자를 찾을 때는 '이 채널에 없는'으로 알린다)
export function findMembers(text, members, missing = 'err.memberNotHere') {
  return words(text).map(w => {
    const [, base, n] = flat(w).match(/^(.*?)(\d*)$/);
    const cli = cliFor(base);
    const same = members.filter(m => (m.cli ?? m.id) === cli);
    const hit = n ? same.filter(m => (m.id.match(/-(\d+)$/)?.[1] ?? '1') === n) : same;
    if (!hit.length) throw new Error(tt(missing, { name: w }));
    if (hit.length > 1) throw new Error(tt('err.memberAmbiguous', { name: w, list: hit.map(m => m.label.replace(' ', '')).join(', ') }));
    return hit[0];
  });
}

export const showSeat = ({ cli, model, isolated }, label = adapters[cli].label) => label + (model ? ` (${modelText(model)})` : '') + (isolated ? ' 🔒' : '');
