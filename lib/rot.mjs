// Rot 지수: 대화가 길어져 AI가 앞의 일을 놓치기 쉬운 정도(0~95). 점수만으로는 할 일을 알 수 없어서 까닭을 함께 낸다
//   찬 정도(40%를 넘은 만큼, 최대 40) + 압축 한 번에 7(최대 35), 둘을 더해 최대 55
//   도구 실패(최근 30번 중 15%를 넘은 만큼, 또는 세 번 잇따라, 최대 25) + 같은 곳 다시 읽기(최대 15)
//   30부터 초기, 50부터 주의, 75부터 심각. 기준은 정해진 연구 값이 아니라 쓰면서 정한 어림값이다
//   종료 코드 1은 실패로 세지 않는다. 찾은 것이 없는 grep, 다른 점이 있는 diff, 떨어진 테스트는 일하다 보면 나오는 결과다
import { createReadStream, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename } from 'node:path';

const cut = (n, max) => Math.max(0, Math.min(n, max));
// { pct: 찬 비율(0~100), compacts, fails, tries, row: 잇따른 실패, reads, file } → { score, level, why: [{ k, n, … }] (점수가 큰 것부터) }
export function score({ pct = 0, compacts = 0, fails = 0, tries = 0, row = 0, reads = 0, file = null }) {
  let full = cut((pct - 40) / 60, 1) * 40, comp = Math.min(compacts * 7, 35);
  if (full + comp > 55) full = 55 - comp;
  const fail = Math.max(tries >= 5 ? cut((fails / tries - 0.15) / 0.25, 1) * 25 : 0, row >= 3 ? cut(row / 5, 1) * 25 : 0), again = reads >= 2 ? cut((reads - 1) / 4, 1) * 15 : 0;
  const n = Math.round(full + comp + fail + again);
  const why = [[full, { k: 'full', n: Math.round(pct) }], [comp, { k: 'compact', n: compacts }], [fail, { k: 'fail', n: fails, of: tries }], [again, { k: 'reread', n: reads, file }]];
  return { score: n, level: n >= 75 ? 'bad' : n >= 50 ? 'warn' : n >= 30 ? 'early' : 'ok', why: why.filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).map(x => x[1]) };
}

const READ = 'Read', EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']), LAST = 30;
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.text ?? '').join('') : '';
export const isFail = b => !!b.is_error && !/^(Exit code 1\b|\[Tool call interrupted|\[Request interrupted|The user doesn't want)/.test(textOf(b.content).trim());
// 기록 파일 → { compacts, fails, tries, row, reads, file }. 파일이 커서(수십 MB) 줄마다 흘려 읽는다. 같은 줄이 두 번 적힌 것은 한 번만 센다
export async function signsOf(path) {
  const codex = basename(path).startsWith('rollout-'), done = new Set(), out = []; let compacts = 0, reads = new Map();
  for await (const l of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    if (codex) { if (/^\{[^{]*"type":"compacted"/.test(l)) compacts++; continue; }
    if (!/"(compact_boundary|tool_use|tool_result)"/.test(l)) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (o.isSidechain) continue; // 하위 에이전트가 한 일은 이 대화에 쌓이지 않는다
    if (o.subtype === 'compact_boundary') { if (!o.uuid || !done.has(o.uuid)) { done.add(o.uuid); compacts++; } reads = new Map(); continue; } // 압축 뒤에 다시 읽는 것은 당연하다
    if (!Array.isArray(o.message?.content)) continue;
    for (const b of o.message.content) {
      const key = b?.type === 'tool_use' ? `u${b.id}` : b?.type === 'tool_result' ? `r${b.tool_use_id}` : null; if (!key || done.has(key)) continue; done.add(key);
      const f = b.input?.file_path ?? b.input?.notebook_path;
      if (b.type === 'tool_result') out.push(isFail(b));
      else if (b.name === READ && f) { const at = `${f}\0${b.input.offset ?? ''}\0${b.input.pages ?? ''}`; reads.set(at, (reads.get(at) ?? 0) + 1); }
      else if (EDIT.has(b.name) && f) for (const k of [...reads.keys()]) if (k.startsWith(`${f}\0`)) reads.delete(k); // 고친 뒤에 다시 읽는 것도 당연하다
    }
  }
  const last = out.slice(-LAST), [most, n] = [...reads].reduce((a, b) => b[1] > a[1] ? b : a, ['', 0]);
  return { compacts, fails: last.filter(Boolean).length, tries: last.length, row: out.length - 1 - out.lastIndexOf(false), reads: n, file: n ? basename(most.split('\0')[0]) : null };
}
const kept = new Map(); // 기록 파일 → { at, size, p }. 바뀌지 않았으면 다시 읽지 않는다
// 찬 비율과 기록 파일로 낸 Rot 지수. 기록이 없으면 null
export async function rotOf(path, pct) {
  if (!path) return null;
  try {
    const { mtimeMs: at, size } = statSync(path); let had = kept.get(path);
    if (had?.at !== at || had.size !== size) { had = { at, size, p: signsOf(path) }; kept.delete(path); kept.set(path, had); if (kept.size > 20) kept.delete(kept.keys().next().value); }
    return score({ pct: Number.isFinite(pct) ? cut(pct, 100) : 0, ...await had.p });
  } catch { kept.delete(path); return null; }
}
