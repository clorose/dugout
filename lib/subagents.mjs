// 지금 도는 서브에이전트가 무엇을 하는지 (Claude만). 1:1 채널과 열린 세션이 함께 쓴다. 읽기만 한다
//   Claude Code는 서브에이전트마다 <대화 기록 이름>/subagents/에 agent-<ID>.meta.json(시킨 도구 호출)과 agent-<ID>.jsonl(그 대화)을 남긴다. 서브에이전트가 띄운 것도 같은 폴더에 있다
//   meta의 finished는 끝나야 붙고, 중단하면 안 붙는다. 그래서 도는지는 시킨 쪽의 기록으로 안다: 백그라운드로 켰으면 tasks, 끝나기를 기다리면 결과가 없는 도구 호출
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { usageOf, tasksOf, openCalls, lastDid } from './transcript.mjs';

const DEEP = 3; // 서브에이전트가 또 띄운 것을 어디까지 따라가나
const METAS = new Map(); // 폴더 → Map(meta 파일 이름 → { id, call, what }). 이 값들은 바뀌지 않아서 한 번만 읽는다
function metasIn(dir) {
  let names; try { names = readdirSync(dir); } catch { return null; }
  const m = METAS.get(dir) ?? new Map(); METAS.set(dir, m); if (METAS.size > 100) METAS.delete(METAS.keys().next().value);
  for (const f of names) {
    const id = /^agent-([\w-]+)\.meta\.json$/.exec(f)?.[1]; if (!id || m.has(id)) continue;
    try { const x = JSON.parse(readFileSync(join(dir, f), 'utf8')); m.set(id, { id, call: x.toolUseId, what: String(x.description ?? '') }); } catch {} // 아직 쓰는 중이면 다음에 읽는다
  }
  return m;
}
// tasks = 백그라운드로 도는 것 [{ id, what, at }], busy = 답하는 중인가 (기다리는 서브에이전트는 답하는 중에만 있다)
// → tasks에서 서브에이전트인 것에 agent: { model, step: { tool, what }, tokens }를 붙이고, 기다리는 서브에이전트를 뒤에 더한 것. 더한 것은 하나만 끌 수 없어서 id가 없다
export function withAgents(file, tasks, busy) {
  const dir = file && join(file.replace(/\.jsonl$/, ''), 'subagents'), metas = dir && metasIn(dir); if (!metas?.size) return tasks;
  const seen = new Set(), more = [];
  const look = (id, x) => {
    const f = join(dir, `agent-${id}.jsonl`), u = usageOf(f), step = lastDid(f);
    return { ...x, what: x.what || metas.get(id).what, agent: { ...(u?.model && { model: u.model }), ...(step && { step }), ...(u?.context && { tokens: u.context + u.output }) } }; // Claude Code가 세는 것과 같다: 마지막에 읽은 양 + 쓴 양
  };
  const inside = (f, deep) => {
    if (deep > DEEP) return;
    const calls = openCalls(f); if (calls.size) for (const { id, call } of metas.values()) if (calls.has(call)) add(id, calls.get(call), deep);
    if (deep) for (const t of tasksOf(f)) if (metas.has(t.id)) add(t.id, t.at, deep, t.what);
  };
  const add = (id, at, deep, what) => { if (seen.has(id)) return; seen.add(id); more.push(look(id, { what, at })); inside(join(dir, `agent-${id}.jsonl`), deep + 1); };
  const mine = tasks.map(t => { if (!metas.has(t.id)) return t; seen.add(t.id); return look(t.id, t); });
  for (const id of [...seen]) inside(join(dir, `agent-${id}.jsonl`), 1);
  if (busy) inside(file, 0);
  return [...mine, ...more];
}
