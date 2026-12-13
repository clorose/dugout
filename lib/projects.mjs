// 왼쪽 프로젝트 순서. 사용자가 정한 자리에 고정하고, 새 답이 와도 옮기지 않는다 (새 답은 배지로만 알린다)
//   처음에는 Orca의 레포 순서를 따르고, 새로 보이는 프로젝트는 맨 끝에 붙인다. PC와 폰이 같은 순서를 쓴다
//   <ROOT>/project-order.json { order: 본 적 있는 프로젝트 이름 전부, pinned: 사용자가 옮긴 것 }
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { orcaRepos } from './orca.mjs';
import { repoByName } from './servers.mjs';

const FILE = () => join(ROOT, 'project-order.json');
const load = () => { try { const s = JSON.parse(readFileSync(FILE(), 'utf8')); return { order: s.order ?? [], pinned: s.pinned ?? [] }; } catch { return null; } };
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
  if ((old || orca) && order.length !== old?.order.length) save({ order, pinned });
  const on = new Set([...active, ...(orca ?? [])]);
  for (const n of pinned) if (!on.has(n) && await repoByName(n)) on.add(n);
  return order.filter(n => on.has(n));
}
// shown = 그 화면에 보이던 순서. 아직 저장 안 된 이름이 있어도 놓은 자리가 맞게 한다
export function moveProject(name, before, shown = []) {
  if (typeof name !== 'string' || !name) throw new Error('옮길 프로젝트가 없습니다.');
  const s = load() ?? { order: [], pinned: [] };
  const has = new Set(s.order), order = [...s.order, ...shown.filter(n => typeof n === 'string' && !has.has(n))];
  if (!order.includes(name)) throw new Error('모르는 프로젝트입니다.');
  save({ order: place(order, name, before), pinned: [...new Set([...s.pinned, name])] });
  return { ok: true };
}
