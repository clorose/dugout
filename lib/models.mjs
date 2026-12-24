// 내 모델: 사용자가 등록한 모델과 기능마다 쓸 모델. 웹 설정 창(GET·POST /api/models)이 고치고, 브리핑·지시 나누기·토론 역할·감독이 읽는다.
//   <ROOT>/models.json { models: [{ id: 'codex:gpt-6-luna', name }], base: 기본 모델의 id, fns: { briefing: id } }
//   기능별 모델에서 고르면 목록에 없던 모델도 함께 등록한다(auto). 어느 기능도 쓰지 않게 되면 auto인 것은 목록에서 빠진다
//   id는 "CLI:모델" 또는 "CLI:모델@노력 수준"(lib/effort.mjs). 모델이 비어 있으면("codex:") 그 CLI가 정한 기본 모델을 쓴다
//   fns에 없는 기능은 base를 쓴다. 등록한 모델을 빼면 그 모델을 쓰던 기능은 base로, base를 빼면 남은 첫 모델로 넘어간다
// 파일이 없으면(설정을 고친 적이 없으면) 설정이 생기기 전과 똑같이 LEGACY의 모델을 쓴다
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adapters } from '../adapters/index.mjs';
import { ROOT } from './root.mjs';
import { tt } from './i18n.mjs';
import { EFFORTS, splitEffort, withEffort } from './effort.mjs';

const LEGACY = { briefing: 'claude:haiku', split: 'claude:haiku', roles: 'claude:sonnet', manager: 'claude:sonnet', coach: 'claude:sonnet' };
export const FUNCTIONS = Object.keys(LEGACY); // 브리핑, 지시 나누기, 토론 역할 정하기, 감독, 프로젝트 코치
// 설정이 생기기 전에 쓰던 감독 이름 (manager.json의 by, commander.json에 남은 지난 일)
const OLD = { sonnet: 'claude:sonnet', opus: 'claude:opus', fable: 'claude:fable', haiku: 'claude:haiku', codex: 'codex:' };
const own = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);

// → { id, cli, model } | null. 모델 이름은 CLI의 인자로 들어가므로 '-'로 시작하거나 빈칸이 든 것은 받지 않는다
export function parseModel(id) {
  if (own(OLD, id)) id = OLD[id];
  const m = typeof id === 'string' && id.length <= 200 && id.match(/^([a-z]+):((?!-)[^\s\p{C}]*)$/u);
  return m && own(adapters, m[1]) && adapters[m[1]].setup ? { id, cli: m[1], model: m[2] || null } : null; // setup이 없는 Cursor는 아직 못 쓴다
}

const FILE = root => join(root, 'models.json');
const cleanName = s => String(s ?? '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, 80);
// 저장된 것 중 쓸 수 있는 것만 읽는다. 파일이 없거나 깨졌으면 null
function saved(root) {
  let raw; try { raw = JSON.parse(readFileSync(FILE(root), 'utf8')); } catch { return null; }
  if (!Array.isArray(raw?.models)) return null;
  const models = [];
  for (const x of raw.models) { const id = parseModel(x?.id)?.id; if (id && !models.some(m => m.id === id)) models.push({ id, name: cleanName(x.name), ...(x.auto === true && { auto: true }) }); }
  const has = id => models.some(m => m.id === id);
  return { models, base: has(raw.base) ? raw.base : models[0]?.id ?? null, fns: Object.fromEntries(FUNCTIONS.map(f => [f, raw.fns?.[f]]).filter(([, id]) => has(id))) };
}
// 설정이 생기기 전에 고른 감독 모델
const oldManager = root => { try { return parseModel(JSON.parse(readFileSync(join(root, 'manager.json'), 'utf8')).by)?.id ?? null; } catch { return null; } };
// 지금 실제로 쓰고 있는 모델을 등록한 것으로 본다. 설정을 처음 고칠 때 여기서 시작해서, 고치지 않은 기능의 모델은 바뀌지 않는다
function inUse(root) {
  const manager = oldManager(root) ?? LEGACY.manager, base = LEGACY.roles, fns = { briefing: LEGACY.briefing, split: LEGACY.split, ...(manager !== base && { manager }) };
  return { models: [...new Set([base, ...Object.values(fns)])].map(id => ({ id, name: '' })), base, fns };
}
// duggle을 쓴 적이 있는가 (방이나 감독 설정이 있다). 처음 켠 사람은 빈 목록에서 시작한다
function usedBefore(root) {
  if (existsSync(join(root, 'manager.json')) || existsSync(join(root, 'commander.json'))) return true;
  try { return readdirSync(root).some(n => existsSync(join(root, n, 'state.json'))); } catch { return false; }
}
export const configured = (root = ROOT) => existsSync(FILE(root));
const load = root => saved(root) ?? (usedBefore(root) ? inUse(root) : { models: [], base: null, fns: {} });
function save(s, root) {
  mkdirSync(root, { recursive: true });
  writeFileSync(FILE(root) + '.tmp', JSON.stringify(s, null, 2), { mode: 0o600 }); renameSync(FILE(root) + '.tmp', FILE(root));
}

// 화면에 보일 이름. Claude의 별칭(sonnet)은 늘 최신 모델을 가리켜서 버전을 붙이지 않는다. 노력 수준은 뒤에 붙인다 ("Opus · 높음")
export function nameOf(id, root = ROOT) {
  const m = parseModel(id); if (!m) return String(id ?? '');
  const { effort } = splitEffort(m.model);
  return [bareName(m, root), effort && tt(`effort.${effort}`)].filter(Boolean).join(' · ');
}
function bareName({ id, cli, model }, root) {
  const m = { id, cli, model: splitEffort(model).model };
  if (!m.model) return adapters[m.cli].label;
  if (m.cli === 'claude' && /^[a-z]+$/.test(m.model)) return m.model[0].toUpperCase() + m.model.slice(1);
  return saved(root)?.models.find(x => x.id === m.id)?.name || m.model.split('/').pop();
}
// → { configured, fresh, models: [{ id, cli, model, name, effort }], base, fns, functions, efforts }. name에는 노력 수준이 없다 (화면이 고른 언어로 붙인다). fresh = 처음 켠 사람 (웹이 첫 실행 안내를 보여 준다)
export function modelSettings(root = ROOT) {
  const s = load(root);
  return { configured: configured(root), fresh: !configured(root) && !usedBefore(root), models: s.models.map(({ id }) => ({ ...parseModel(id), name: bareName(parseModel(id), root), effort: splitEffort(parseModel(id).model).effort })), base: s.base, fns: s.fns, functions: FUNCTIONS, efforts: EFFORTS };
}
export const isRegistered = (id, root = ROOT) => load(root).models.some(m => m.id === parseModel(id)?.id);
// 그 기능이 쓸 모델의 id. 등록한 모델을 모두 뺐으면 null (몰래 다른 모델을 부르지 않는다)
export function modelFor(fn, root = ROOT) {
  const s = saved(root);
  return s ? s.fns[fn] ?? s.base : fn === 'manager' ? oldManager(root) ?? LEGACY.manager : LEGACY[fn];
}

// 기능이나 기본 모델로 고른 것. 목록에 없으면 등록한다
function pick(s, { id, name }) {
  const m = parseModel(id); if (!m) throw new Error(tt('err.modelBadId'));
  if (!s.models.some(x => x.id === m.id)) s.models.push({ id: m.id, name: cleanName(name), auto: true });
  s.base ??= m.id;
  return m.id;
}
const known = (s, id) => { const m = parseModel(id); if (!m || !s.models.some(x => x.id === m.id)) throw new Error(tt('err.modelNotMine')); return m.id; };
const EDIT = {
  start() {}, // 첫 실행 안내를 마쳤거나 건너뛰었다. 지금 목록(비어 있을 수 있다)을 그대로 적어 안내가 다시 뜨지 않게 한다
  add(s, { id, name }) {
    const m = parseModel(id); if (!m) throw new Error(tt('err.modelBadId'));
    const had = s.models.find(x => x.id === m.id); if (had) delete had.auto; else s.models.push({ id: m.id, name: cleanName(name) });
    s.base ??= m.id;
  },
  remove(s, { id }) {
    id = known(s, id);
    s.models = s.models.filter(x => x.id !== id);
    for (const f of Object.keys(s.fns)) if (s.fns[f] === id) delete s.fns[f];
    if (s.base === id) s.base = s.models[0]?.id ?? null;
  },
  base(s, change) { s.base = pick(s, change); },
  // 노력 수준을 바꾼다 (없으면 그 CLI가 정한 대로). id가 바뀌므로 이 모델을 쓰던 기능도 새 id를 가리키게 한다
  effort(s, { id, effort }) {
    id = known(s, id); if (effort && !EFFORTS.includes(effort)) throw new Error(tt('err.modelBadId'));
    const m = parseModel(id), to = `${m.cli}:${withEffort(m.model, effort)}`; if (to === id) return;
    const at = s.models.findIndex(x => x.id === id);
    if (s.models.some(x => x.id === to)) s.models.splice(at, 1); else s.models[at] = { ...s.models[at], id: to };
    if (s.base === id) s.base = to;
    for (const f of Object.keys(s.fns)) if (s.fns[f] === id) s.fns[f] = to;
  },
  // id가 없으면 기본 모델을 따른다
  fn(s, { fn, id, name }) {
    if (!FUNCTIONS.includes(fn)) throw new Error(tt('err.modelBadFn'));
    if (id) s.fns[fn] = pick(s, { id, name }); else delete s.fns[fn];
  },
};
// 하나씩 고친다 (통째로 받으면 폰과 PC에서 같이 열어 둔 설정 창이 서로 되돌린다) → modelSettings
export function editModels(change, root = ROOT) {
  if (!own(EDIT, change?.op)) throw new Error(tt('err.modelBadId'));
  const s = load(root);
  EDIT[change.op](s, change);
  s.models = s.models.filter(m => !m.auto || m.id === s.base || Object.values(s.fns).includes(m.id));
  save(s, root);
  return modelSettings(root);
}

// 모델을 불러 답을 받는다 (읽기 전용 한 차례) → { text, usage, … }
export function askModel(id, prompt, { cwd = ROOT, timeoutMs = 120_000 } = {}) {
  const m = parseModel(id); if (!m) throw new Error(tt('err.modelNone'));
  return adapters[m.cli].turn({ prompt, cwd, timeoutMs, ...(m.model && { model: m.model }) });
}
// 그 기능에 정해 둔 모델로 부른다 → 답 글
export const askFor = (fn, opts) => async prompt => (await askModel(modelFor(fn), prompt, opts)).text;
