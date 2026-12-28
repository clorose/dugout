// 브리핑: 프로젝트마다 지금 상황을 모은다 (웹 첫 화면).
//   n = 왼쪽 프로젝트 순서의 자리. 화면에는 글자(A, B)로 보인다. 조용한 프로젝트도 자리는 그대로다. 채팅의 번호(no)는 lib/numbers.mjs가 매긴다
//   상황은 AI 없이 만든다: 상태, 답의 첫 줄, 답 끝의 질문. AI가 정리한 것(브리핑, lib/briefing.mjs)이 저장돼 있으면 그것을 쓴다
import { join } from 'node:path';
import { ROOT, loadHistory, sinceClear } from './room.mjs';
import { sessionDetail } from './live.mjs';
import { savedLines } from './briefing.mjs';
import { sessionWait, timesOf } from './tags.mjs';
import { numbers, numberTalks } from './numbers.mjs';
import { tt } from './i18n.mjs';

// 답 끝에서 사용자에게 묻는 말 (마지막 세 줄 안에서 물음표로 끝나는 줄) → 글 | null
export function askOf(text) {
  const lines = String(text ?? '').replace(/```[\s\S]*?(```|$)/g, '').split('\n').map(l => l.trim()).filter(Boolean).slice(-3);
  const at = lines.findLastIndex(l => /[?？][*_`"'”’)\]]*$/.test(l)); if (at < 0) return null;
  const clean = l => l.replace(/\*\*|`/g, '').replace(/^(#+|[-*>]|\d+[.)])\s+/, '');
  // "어느 쪽이야?"처럼 짧은 질문은 앞줄이 있어야 무슨 말인지 안다
  const l = clean(lines[at]).length < 20 && at ? `${clean(lines[at - 1]).replace(/[^\s.,!?:;…。！？]$/, '$&.')} ${clean(lines[at])}` : clean(lines[at]);
  return l.length > 160 ? '…' + l.slice(-160) : l;
}

const key = x => `${x.id} ${x.at}`;
// 끝난 답의 질문. 답이 바뀐 대화만 한 번 읽는다. 화면을 기다리게 하지 않고 뒤에서 하나씩 읽는다
const ASKS = new Map(); let reading = false;
async function readAsks(list) {
  if (reading) return; reading = true;
  try {
    for (const x of list) {
      if (ASKS.has(key(x))) continue;
      const text = x.kind === 'room' ? sinceClear(loadHistory(join(ROOT, x.id))).findLast(e => e.kind === 'ai')?.text : (await sessionDetail(x.id).catch(() => null))?.text;
      for (const k of ASKS.keys()) if (k.startsWith(`${x.id} `)) ASKS.delete(k);
      ASKS.set(key(x), askOf(text));
    }
  } finally { reading = false; }
}

const fromRoom = r => ({ kind: 'room', id: r.id, title: r.title, project: r.projectName, agents: (r.members ?? []).map(m => m.cli), debate: r.mode !== 'solo',
  ...(r.asking && r.asking !== 'perm' && r.asking !== true && { form: r.asking }), status: r.asking ? 'blocked' : r.status, unseen: !!r.unseen, archived: !!r.archived, tag: r.tag ?? null, at: r.mtime, readAt: r.readAt ?? 0, text: r.reply?.text ?? '', files: r.files ?? 0, commits: r.commits ?? 0, canReply: r.mode === 'solo' && !r.closed, ...(r.askOf && { perm: r.askOf }), ...(r.mergeAsk && { mergeAsk: r.mergeAsk }) });
const fromSession = x => ({ kind: 'session', id: x.id, title: x.title ?? tt('common.untitled'), project: x.projectName, agents: [x.agent], debate: false,
  status: ['blocked', 'waiting'].includes(x.state) ? 'blocked' : x.status === 'working' ? 'working' : (x.wait ?? sessionWait(x)) ? 'waiting' : 'idle',
  unseen: !!x.unseen, archived: !!x.archived, tag: x.tag ?? null, at: x.reply?.ts ?? x.since ?? 0, readAt: x.readAt ?? 0, text: x.reply?.text ?? '', canReply: !!x.canReply });

// 지시를 받을 대화: 나에게 묻고 있는 것, 그다음 가장 최근 것 (lib/dispatch.mjs도 이 순서를 쓴다)
export const byTarget = (a, b) => (b.ask ? 1 : 0) - (a.ask ? 1 : 0) || (b.at ?? 0) - (a.at ?? 0);
const RANK = { blocked: 0, ask: 1, merge: 2, waiting: 3, working: 4 };

// → [{ n, name, talks: [손댈 대화와 일하는 대화. perm = 허락을 기다리는 것 { id, tool, what }, mergeAsk = 합칠지 물은 커밋 제목], target: { kind, id } | null, servers: [포트] }]. talks가 비면 조용한 프로젝트
//   프로젝트가 없는 대화는 번호 없이(n: null) 맨 끝에 모은다
export function situation({ rooms, sessions, servers = [], order, asks = ASKS, lines = savedLines(), now = Date.now() }) {
  const all = [...rooms.filter(r => r.mode !== 'group').map(fromRoom), /* 그룹 채팅은 감독과 브리핑이 보지 않는다 */ ...sessions.map(fromSession)].map(x => {
    const done = x.status !== 'working' && x.status !== 'blocked', b = done && lines[x.id]?.at === x.at ? lines[x.id] : null, q = done && !x.debate ? asks.get(key(x)) ?? null : null;
    const ask = x.status === 'blocked' || !!(b?.ask || q);
    return { ...x, ask, line: b?.line || (ask && q) || x.text, draft: b?.draft ?? '', brief: !!b };
  });
  // 위 칸에 남는 것: 입력 대기·허락 대기·머지 대기·일하는 중. 읽었는지는 안 본다. 보관한 것은 뺀다 (일하는 중은 보관과 상관없이 보인다)
  const shown = x => x.status === 'working' || !x.archived && ['merge', 'waiting', 'blocked'].includes(x.status);
  const rank = x => RANK[x.status === 'blocked' ? 'blocked' : x.ask ? 'ask' : x.status] ?? 3;
  const row = (name, n) => {
    const mine = all.filter(x => (x.project ?? null) === name), t = mine.filter(x => x.canReply).sort(byTarget)[0];
    return { n, name, talks: mine.filter(shown).sort((a, b) => rank(a) - rank(b) || b.at - a.at).map(({ project, archived, ...x }) => x),
      target: t ? { kind: t.kind, id: t.id } : null, servers: servers.filter(s => s.project === name).flatMap(s => s.ports) };
  };
  const rows = order.map((name, i) => row(name, i + 1)), rest = row(null, null);
  if (rest.talks.length) rows.push(rest);
  return rows;
}
// 활동 중: 일하는 중, 안 읽은 답, 허락 대기, 읽은 지 얼마 안 된 답. 진행 중 화면의 actGroupOf(ui/app/list.js)와 같은 기준이다. 허락 대기는 읽었어도 AI가 멈춰 있어 늘 활동 중이다
const isLive = (t, times, now) => t.status === 'working' || t.status === 'blocked' || t.unseen || now - t.readAt < times.read * 60_000;
// 화면이 5초마다 부른다. live = 활동 중. 번호(no)는 브리핑에 나오는 채팅에만 매긴다: 활동 중인 것, 설정에서 켰으면(rest) 대기 중인 것까지. 한참 멈춰 접힌 것과 보관한 것에는 매기지 않는다
//   대기 중으로 넘어간 채팅은 하루 동안 쓰던 번호를 그대로 갖는다 (lib/numbers.mjs)
export function headquarters(x, times = timesOf(), now = Date.now()) {
  const rows = situation(x), stale = t => times.stale && now - t.at > times.stale * 3600_000; for (const r of rows) for (const t of r.talks) { t.live = isLive(t, times, now); t.listed = !!(t.live || times.rest && !stale(t)); } // listed = 왼쪽 목록에 나온다. 감독도 이것만 본다 (lib/manager.mjs)
  numberTalks(rows.flatMap(r => r.talks.filter(t => t.listed).map(t => t.id)), now);
  const nos = numbers(); for (const r of rows) for (const t of r.talks) t.no = nos.get(t.id);
  readAsks([...x.rooms.filter(r => r.mode === 'solo' && ['waiting', 'merge'].includes(r.status)).map(fromRoom), ...x.sessions.filter(s => s.status !== 'working').map(fromSession)]
    .filter(t => t.text && !t.archived)).catch(() => {});
  return rows;
}
// 그 대화가 나에게 묻고 있는지 (받을 대화를 고를 때)
export const asking = (id, at) => !!ASKS.get(`${id} ${at}`);
