// 한 번에 지시: "1/ my-app은 커밋 2/ 블로그는 테스트 돌려" 같은 글을 프로젝트별로 나눠서 각 프로젝트에 보낸다.
//   나누기: 가벼운 모델(Claude Haiku)이 프로젝트 후보 목록을 보고 나눈다. 줄임말("블로그")도 후보에서 찾는다
//   애매하면(블로그가 여럿) 고르지 않고 후보를 돌려줘서 사용자에게 묻는다. 사용자가 고르면 그 말을 별칭으로 저장할 수 있다
//   등록된 별칭(lib/aliases.mjs)은 AI 판단보다 먼저 쓴다
//   받는 곳: 그 프로젝트에서 가장 최근의, 아직 안 끝난 작업 방. 없으면 새 작업 방을 연다 (git이면 브랜치를 따로 만든다)
//   커밋·머지 요청: AI에게 넘기지 않고 그 프로젝트의 머지 대기 작업을 dugout이 직접 합친다
// 웹은 나눈 결과를 먼저 보여 주고, 사용자가 확인하면 보낸다 (plan → dispatch)
import { join, basename } from 'node:path';
import { realpathSync } from 'node:fs';
import { ROOT, appendHistory, loadHistory } from './room.mjs';
import { adapters } from '../adapters/index.mjs';
import { indexedRooms } from './dashboard.mjs';
import { prepareRoom, openRoom, sendToRoom, roomCommand } from './engine.mjs';
import { projectFolders, tilde, untilde } from './folders.mjs';
import { loadAliases, resolveAlias } from './aliases.mjs';

const real = p => { try { return realpathSync(p); } catch { return p; } };

const PROMPT = (projects, aliases, text) => `사용자가 여러 프로젝트에 한 번에 지시했다. 프로젝트별로 나눠라.

프로젝트 후보 (이름: 경로 · 사용자가 등록한 별칭):
${projects.map(p => { const al = Object.entries(aliases).filter(([, v]) => real(untilde(v)) === real(p)).map(([a]) => a); return `- ${basename(p)}: ${tilde(p)}${al.length ? ` · 별칭: ${al.join(', ')}` : ''}`; }).join('\n')}

규칙:
- said는 사용자가 그 프로젝트를 부른 말 그대로다 (예: "블로그", "뷰티 블로그", "wizord"). 이름을 안 불렀으면 null.
- 별칭과 같은 말이면 그 프로젝트다.
- 아니면 후보에서 맞는 프로젝트를 찾는다. 줄임말·한글 이름도 후보 이름과 맞춰 본다 (예: "블로그" → my-blog).
- 맞을 만한 후보가 둘 이상이면 고르지 말고 path를 null, candidates에 그 경로들을 넣는다 (예: "블로그"인데 my-blog와 beauty-blog가 있다). 하나뿐이면 path에 넣고 candidates는 빈 배열.
- 맞는 후보가 없으면 path는 null, candidates는 빈 배열.
- text는 그 프로젝트의 AI에게 보낼 지시다. 사용자 말을 그대로 쓰고, 앞의 번호("1/", "2.")와 프로젝트 이름("~는")만 뺀다. 다음 지시로 이어 주는 끝말("돌리고", "하고")은 맺는 말("돌려", "해")로 바꾼다.
- 커밋·머지·합치기만 하라는 지시면 merge를 true로. 다른 일도 같이 시키면 false.
- 파일을 읽거나 도구를 쓰지 말고 바로 답한다.

출력은 JSON 배열 하나만:
[{"said": "사용자가 부른 말", "path": "후보의 경로 그대로 또는 null", "candidates": [], "text": "보낼 지시", "merge": false}]

사용자 지시:
${text}`;

// 기본 나누기: Claude Haiku. 테스트는 ai를 바꿔 끼운다
export async function haiku(prompt) {
  const r = await adapters.claude.turn({ prompt, cwd: ROOT, model: 'haiku', timeoutMs: 120_000 });
  return r.text;
}
function parseItems(out) {
  const m = String(out).match(/\[[\s\S]*\]/);
  if (!m) throw new Error('지시를 프로젝트별로 나누지 못했습니다. 다시 해 보거나 각 프로젝트 채널에서 지시해 주세요.');
  const arr = JSON.parse(m[0]);
  return arr.filter(x => x && typeof x.text === 'string' && x.text.trim()).map(x => ({
    said: typeof x.said === 'string' && x.said.trim() ? x.said.trim() : null,
    path: typeof x.path === 'string' ? x.path : null,
    candidates: Array.isArray(x.candidates) ? x.candidates.filter(c => typeof c === 'string') : [],
    text: x.text.trim(), merge: !!x.merge,
  }));
}

// 그 프로젝트에서 이어 받을 작업 방: 가장 최근의, 머지·버리기 전인 작업 방
function targetOf(path, rooms) {
  const key = real(untilde(path));
  return rooms.find(r => r.mode === 'solo' && r.project && real(untilde(r.project)) === key && !r.closed) ?? null;
}

// 프로젝트 하나로 갈 때 받을 곳: 이어 받을 작업 방, 머지할 작업
function destOf(p, rooms) {
  const t = targetOf(tilde(p), rooms);
  const m = rooms.find(r => r.status === 'merge' && !r.copy && r.project && real(untilde(r.project)) === real(p));
  return { path: tilde(p), name: basename(p), target: t && { id: t.id, title: t.title, status: t.status }, mergeTarget: m ? { id: m.id, title: m.title, status: m.status } : null };
}
// 항목 하나를 프로젝트에 잇는다. 웹에서 사용자가 프로젝트를 바꿀 때도 같은 규칙 (projects의 target · mergeTarget)
export function resolveItem(it, d) {
  if (!d) return { ...it, path: null, name: null, target: null };
  return { ...it, path: d.path, name: d.name, target: it.merge ? d.mergeTarget : d.target, error: it.merge && !d.mergeTarget ? '머지할 작업이 없습니다.' : null };
}

// → { items: [{ said, path, name, text, merge, target, candidates, error }], projects: [{ path, name, target, mergeTarget }] }
//   candidates가 있으면 애매해서 고르지 않은 것 (사용자가 골라야 보낼 수 있다)
export async function plan(text, { ai = haiku } = {}) {
  const rooms = indexedRooms();
  const aliases = loadAliases();
  const fromAliases = Object.values(aliases).map(untilde);
  const projects = projectFolders([...rooms.map(r => r.project && untilde(r.project)).filter(Boolean), ...fromAliases]);
  const items = parseItems(await ai(PROMPT(projects, aliases, text)));
  const known = new Map(projects.map(p => [real(p), p]));
  const dests = new Map(projects.map(p => [real(p), destOf(p, rooms)]));
  const destOfPath = x => x && dests.get(real(untilde(x)));
  // 최근에 일한 프로젝트 (방이 최근에 움직인 순서, 8개까지)
  const recent = [...new Set(rooms.map(r => r.project && destOfPath(r.project)?.path).filter(Boolean))].slice(0, 8);
  return {
    projects: [...dests.values()],
    items: items.map(({ candidates, ...it }) => {
      // 등록된 별칭이 있으면 AI가 뭐라 했든 그 프로젝트
      const byAlias = destOfPath(resolveAlias(it.said, aliases));
      const d = byAlias ?? destOfPath(it.path && known.has(real(untilde(it.path))) ? it.path : null);
      if (d) return { ...resolveItem(it, d), candidates: [] };
      const cands = [...new Set(candidates.map(c => destOfPath(c)).filter(Boolean))];
      if (cands.length > 1) return { ...resolveItem(it, null), candidates: cands.map(c => c.path), ambiguous: true, error: `${it.said ? `"${it.said}"` : '어느 프로젝트'}가 여러 개입니다. 골라 주세요.` };
      if (cands.length === 1) return { ...resolveItem(it, cands[0]), candidates: [] };
      // 못 찾으면 묻는다. 고르기 쉽게 최근에 일한 프로젝트를 먼저 보여 준다
      return { ...resolveItem(it, null), candidates: recent, error: it.said ? `"${it.said}"가 어느 프로젝트인가요? 골라 주세요.` : '어느 프로젝트인가요? 골라 주세요.' };
    }),
  };
}

// 확인한 항목을 보낸다 → { results: [{ name, ok, text, id }] }
export async function dispatch(items, { send = sendToRoom } = {}) {
  const rooms = indexedRooms(), results = [];
  for (const it of items) {
    const name = it.path ? basename(untilde(it.path)) : '?';
    try {
      if (!it.path || !it.text?.trim()) throw new Error('프로젝트나 지시가 비었습니다.');
      if (it.merge) {
        const r = rooms.find(x => x.id === it.target?.id && x.status === 'merge');
        if (!r) throw new Error('머지할 작업이 없습니다.');
        const dir = join(ROOT, r.id);
        const out = await roomCommand(dir, { name: '머지', args: '' });
        if (!out.closed) throw new Error(out.text);
        const text = out.text.split('\n')[0].replace(/^✅\s*/u, '');
        appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'merge', text });
        results.push({ name, ok: true, text, id: r.id });
        continue;
      }
      const t = it.target?.id ? rooms.find(x => x.id === it.target.id && x.mode === 'solo' && !x.closed) : targetOf(it.path, rooms);
      if (t) { send(join(ROOT, t.id), it.text.trim()); results.push({ name, ok: true, text: `#${t.title}에 보냈습니다.`, id: t.id }); continue; }
      const key = tilde(real(untilde(it.path)));
      const p = await prepareRoom({ key, text: it.text.trim(), task: true });
      if (p.error) throw new Error(p.error);
      const { dir, header } = openRoom({ key, cwd: untilde(key), task: true, seats: p.seats, title: p.title });
      appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'open', text: header.replace(/\*\*|`/g, '').replace(' · 멈추려면 !중단', '') });
      send(dir, p.text);
      results.push({ name, ok: true, text: '새 작업 채널을 열어 보냈습니다.', id: basename(dir) });
    } catch (e) { results.push({ name, ok: false, text: e.message }); }
  }
  return { results };
}
