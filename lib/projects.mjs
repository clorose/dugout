// 왼쪽 프로젝트 순서. 사용자가 정한 자리에 고정하고, 새 답이 와도 옮기지 않는다 (새 답은 배지로만 알린다)
//   처음에는 Orca의 레포 순서를 따르고, 새로 보이는 프로젝트는 맨 끝에 붙인다. PC와 폰이 같은 순서를 쓴다
//   <ROOT>/project-order.json { order: 본 적 있는 프로젝트 이름 전부, pinned: 사용자가 옮긴 것, removed: 사용자가 삭제한 것 }
//   삭제 = dugout에서만 뺀다. 폴더와 대화 파일은 그대로다. 그 폴더에서 새 대화가 생겨도 다시 보이지 않고, 되살리면 돌아온다
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { orcaRepos } from './orca.mjs';
import { repoByName } from './servers.mjs';

const FILE = () => join(ROOT, 'project-order.json');
const load = () => { try { const s = JSON.parse(readFileSync(FILE(), 'utf8')); return { order: s.order ?? [], pinned: s.pinned ?? [], removed: s.removed ?? [] }; } catch { return null; } };
function save(s) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(s)); renameSync(FILE() + '.tmp', FILE()); }

// 순서에 없는 이름을 끝에 붙인다 (순수 함수)
export function extend(order, orca, active) {
  const has = new Set(order), add = [];
  for (const n of [...orca, ...[...active].sort((a, b) => a.localeCompare(b))]) if (n && !has.has(n)) { has.add(n); add.push(n); }
  return [...order, ...add];
}
// name을 before 앞으로 옮긴다. before가 없으면 맨 끝 (순수 함수)
export function place(order, name, before) {
  const rest = order.filter(n => n !== name), i = before == null ? -1 : rest.indexOf(before);
  return i < 0 ? [...rest, name] : [...rest.slice(0, i), name, ...rest.slice(i)];
}

let repos = null; // Orca 레포 목록. 자주 안 바뀌어서 1분 동안 기억한다
async function orcaNames() {
  if (!repos || Date.now() - repos.at > 60_000) repos = { at: Date.now(), names: await orcaRepos() ?? repos?.names ?? null };
  return repos.names;
}
// active = 대화나 켜진 서버가 있는 프로젝트 → 왼쪽에 보일 이름들, 순서대로
// 보이는 것: 지금 대화나 서버가 있는 것, Orca에 등록된 것, 사용자가 옮겨 둔 것(폴더가 남아 있을 때)
export async function projectOrder(active) {
  const orca = await orcaNames(), old = load(), order = extend(old?.order ?? [], orca ?? [], active), pinned = old?.pinned ?? [];
  // Orca가 잠깐 대답하지 않을 때 처음 순서를 굳히지 않는다
  if ((old || orca) && order.length !== old?.order.length) save({ ...old, order, pinned });
  const on = new Set([...active, ...(orca ?? [])]);
  for (const n of pinned) if (!on.has(n) && await repoByName(n)) on.add(n);
  const off = new Set(old?.removed ?? []);
  return order.filter(n => on.has(n) && !off.has(n));
}
// shown = 그 화면에 보이던 순서. 아직 저장 안 된 이름이 있어도 놓은 자리가 맞게 한다
export function moveProject(name, before, shown = []) {
  if (typeof name !== 'string' || !name) throw new Error('옮길 프로젝트가 없습니다.');
  const s = load() ?? { order: [], pinned: [], removed: [] };
  const has = new Set(s.order), order = [...s.order, ...shown.filter(n => typeof n === 'string' && !has.has(n))];
  if (!order.includes(name)) throw new Error('모르는 프로젝트입니다.');
  save({ ...s, order: place(order, name, before), pinned: [...new Set([...s.pinned, name])] });
  return { ok: true };
}

// 삭제한 프로젝트 이름들
export const removedProjects = () => load()?.removed ?? [];
// list에서 삭제한 프로젝트의 것(projectName 또는 project)을 뺀다. 입력 대기·지휘통제실·브리핑이 모두 이걸 거친다
export function withoutRemoved(list, off = new Set(removedProjects())) {
  return off.size ? list.filter(x => !off.has(x.projectName ?? x.project)) : list;
}
// on = true면 삭제, false면 되살리기
export function removeProject(name, on = true) {
  if (typeof name !== 'string' || !name) throw new Error('프로젝트 이름이 없습니다.');
  const s = load() ?? { order: [], pinned: [], removed: [] }, rest = s.removed.filter(n => n !== name);
  save({ ...s, removed: on ? [...rest, name] : rest });
  return { ok: true };
}
