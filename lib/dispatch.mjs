// 한 번에 지시: "1/ wizord는 커밋 2/ 마작은 테스트 돌려" 같은 글을 프로젝트별로 나눠서 각 프로젝트에 보낸다.
//   나누기: 가벼운 모델(Claude Haiku)이 프로젝트 후보 목록을 보고 나눈다. 줄임말("마작")도 후보에서 찾는다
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

const real = p => { try { return realpathSync(p); } catch { return p; } };

const PROMPT = (projects, text) => `사용자가 여러 프로젝트에 한 번에 지시했다. 프로젝트별로 나눠라.

프로젝트 후보 (이름: 경로):
${projects.map(p => `- ${basename(p)}: ${tilde(p)}`).join('\n')}

규칙:
- 지시마다 후보에서 가장 맞는 프로젝트 하나를 고른다. 줄임말·한글 이름도 후보 이름과 맞춰 본다 (예: "마작" → augment_mahjong). 맞는 후보가 없으면 path를 null로.
- text는 그 프로젝트의 AI에게 보낼 지시다. 사용자 말을 그대로 쓰고, 앞의 번호("1/", "2.")와 프로젝트 이름("~는")만 뺀다. 다음 지시로 이어 주는 끝말("돌리고", "하고")은 맺는 말("돌려", "해")로 바꾼다.
- 커밋·머지·합치기만 하라는 지시면 merge를 true로. 다른 일도 같이 시키면 false.
- 파일을 읽거나 도구를 쓰지 말고 바로 답한다.

출력은 JSON 배열 하나만:
[{"path": "후보의 경로 그대로 또는 null", "text": "보낼 지시", "merge": false}]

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
  return arr.filter(x => x && typeof x.text === 'string' && x.text.trim()).map(x => ({ path: typeof x.path === 'string' ? x.path : null, text: x.text.trim(), merge: !!x.merge }));
}

// 그 프로젝트에서 이어 받을 작업 방: 가장 최근의, 머지·버리기 전인 작업 방
function targetOf(path, rooms) {
  const key = real(untilde(path));
  return rooms.find(r => r.mode === 'solo' && r.project && real(untilde(r.project)) === key && !r.closed) ?? null;
}

// → { items: [{ path, name, text, merge, target: { id, title, status } | null, error }] }
export async function plan(text, { ai = haiku } = {}) {
  const rooms = indexedRooms();
  const projects = projectFolders(rooms.map(r => r.project && untilde(r.project)).filter(Boolean));
  const items = parseItems(await ai(PROMPT(projects, text)));
  const known = new Map(projects.map(p => [real(p), p]));
  return {
    items: items.map(it => {
      const p = it.path && known.get(real(untilde(it.path)));
      if (!p) return { ...it, path: null, name: null, target: null, error: '어느 프로젝트인지 못 찾았습니다.' };
      const t = targetOf(tilde(p), rooms);
      const merge = it.merge && rooms.find(r => r.status === 'merge' && r.project && real(untilde(r.project)) === real(p));
      return {
        path: tilde(p), name: basename(p), text: it.text, merge: it.merge,
        target: it.merge ? (merge ? { id: merge.id, title: merge.title, status: merge.status } : null) : t && { id: t.id, title: t.title, status: t.status },
        error: it.merge && !merge ? '머지할 작업이 없습니다.' : null,
      };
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
      const t = it.target?.id && rooms.find(x => x.id === it.target.id && x.mode === 'solo' && !x.closed);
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
