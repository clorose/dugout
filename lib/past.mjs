// /clear로 비운 앞 대화. 채널 기록에서 빼서 <ROOT>/.past/<채널>-<비운 때>/ 에 새 파일로 남긴다 (Claude Code가 /clear마다 새 jsonl로 시작하는 것과 같다)
//   history.jsonl 채널 기록 그대로 · meta.json 목록에 보일 것(목록을 그릴 때 대화를 읽지 않는다) · shown/ 답에 띄운 그림
//   저절로 지우지 않는다. 왼쪽 메뉴의 지난 대화에서 보고 지운다 (lib/archive.mjs가 저장해 둔 Claude Code 대화와 함께 보여 준다)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ROOT, loadHistory, loadState, replaceHistory } from './room.mjs';
import { projectOf } from './dashboard.mjs';
import { isClear } from './commands.mjs';
import { loadTitles } from './titles.mjs';

const KEY = 'past:', NONE = '기타'; // 지난 대화 목록의 번호 앞에 붙인다. NONE = 폴더를 모르는 대화 (lib/archive.mjs와 같다)
const pastDir = (root = ROOT) => join(root, '.past');
const dirOf = id => { const n = String(id).slice(KEY.length); return isPast(id) && /^[\p{L}\p{N}._-]+$/u.test(n) && !/^\.|\.\./.test(n) ? join(pastDir(), n) : null; };
const TRASH = 'trash:'; // 휴지통에 있는 채팅도 같은 모양으로 보여 준다. 보기만 하고, 지우기는 lib/trash.mjs가 한다
const seeDir = id => { const n = String(id).startsWith(TRASH) ? String(id).slice(TRASH.length) : null; return n == null ? dirOf(id) : /^[\p{L}\p{N}._-]+$/u.test(n) && !/^\.|\.\./.test(n) ? join(ROOT, '.trash', n) : null; };
export const isPast = id => typeof id === 'string' && id.startsWith(KEY);
export const canSee = id => isPast(id) || typeof id === 'string' && id.startsWith(TRASH);
const write = (f, t) => { writeFileSync(f + '.tmp', t, { mode: 0o600 }); renameSync(f + '.tmp', f); };
const lines = es => es.map(e => JSON.stringify(e) + '\n').join('');
const imagesOf = es => new Set(es.flatMap(e => [e, ...(e.steps ?? [])]).flatMap(e => Object.values(e.vis ?? {}).filter(v => typeof v === 'string')));
const oneLine = s => { const l = String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? ''; return l.length > 80 ? l.slice(0, 80) + '…' : l; };
const isTalk = e => e.kind === 'user' || e.kind === 'ai';
const metaOf = (es, base) => { const t = es.filter(isTalk); return { ...base, title: oneLine(t.find(e => e.kind === 'user')?.text) || base.room, first_at: t[0]?.ts ?? null, last_at: t.at(-1)?.ts ?? null, n: t.length, size: Buffer.byteLength(lines(es)) }; };

// 비운 자리(cleared) 앞의 대화를 채널에서 뺀다 → 채널에 남은 기록. 여러 번 비웠으면 대화마다 파일 하나
//   파일을 다 쓴 뒤에만 채널에서 뺀다. 그사이 꺼졌으면 다음에 같은 이름으로 다시 쓴다. 쓴 토큰의 합은 비운 자리(used)에 남겨 누적이 줄지 않게 한다
export function keepPast(dir, root = dirname(dir)) {
  const all = loadHistory(dir), cut = all.findLastIndex(e => e.event === 'cleared'); if (cut <= 0) return all;
  const st = loadState(dir), id = basename(dir), at = projectOf(dir, st), m = st.members[0];
  const base = { room: loadTitles(root)[id]?.title || st.title || id, project: at ? basename(at) : NONE, cli: m.cli ?? m.id, label: m.label };
  for (let i = 0, from = 0; i <= cut; i++) {
    if (all[i].event !== 'cleared') continue;
    const old = all.slice(from, i).filter(e => !(e.kind === 'user' && isClear(e.text))), to = join(pastDir(root), `${id}-${all[i].ts}`), tmp = join(pastDir(root), `.${id}-${all[i].ts}`); from = i + 1;
    if (!old.some(isTalk)) continue;
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(join(tmp, 'shown'), { recursive: true, mode: 0o700 });
    write(join(tmp, 'history.jsonl'), lines(old)); write(join(tmp, 'meta.json'), JSON.stringify(metaOf(old, base)));
    for (const f of imagesOf(old)) try { cpSync(join(dir, 'shown', f), join(tmp, 'shown', f)); /* 큰 영상의 링크는 링크로 옮긴다 */ } catch {}
    rmSync(to, { recursive: true, force: true }); renameSync(tmp, to);
  }
  const used = all.slice(0, cut + 1).reduce((a, e) => { const u = e.usage ?? e.used; return u ? { input: a.input + (u.input || 0), cached: a.cached + (u.cached || 0), output: a.output + (u.output || 0) } : a; }, { input: 0, cached: 0, output: 0 });
  const rest = all.slice(cut); rest[0] = { ...rest[0], ...(used.input + used.output > 0 && { used }) }; replaceHistory(dir, rest);
  const live = imagesOf(rest); for (const f of imagesOf(all)) if (!live.has(f)) rmSync(join(dir, 'shown', f), { force: true });
  return rest;
}

// 목록: [{ id, room, title, project, cli, label, first_at, last_at, n, size }]
//   한 번 읽은 meta.json은 기억해 두고 새로 생긴 폴더만 읽는다. 비운 대화는 말 하나를 지울 때만 바뀐다(removePast가 잊게 한다)
const METAS = new Map();
export function listPast() {
  let names = []; try { names = readdirSync(pastDir()).filter(n => !n.startsWith('.')); } catch {}
  const have = new Set(names); for (const n of METAS.keys()) if (!have.has(n)) METAS.delete(n);
  return names.flatMap(n => { try { if (!METAS.has(n)) METAS.set(n, JSON.parse(readFileSync(join(pastDir(), n, 'meta.json'), 'utf8'))); return [{ ...METAS.get(n), id: KEY + n }]; } catch { return []; } });
}
const read = d => readFileSync(join(d, 'history.jsonl'), 'utf8').split('\n').map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } });
const aboutOf = d => { const f = join(d, 'meta.json'); if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8')); const m = loadState(d)?.members?.[0]; return { cli: m?.cli ?? m?.id ?? 'claude', label: m?.label ?? 'AI' }; };
// 열린 세션과 같은 모양. 말의 자리(at)는 줄 번호다. 답하는 도중에 한 일(steps)은 답 앞에 접힌다
const rawItems = (id, e, at) => e?.kind === 'user' ? [{ at, uuid: `${id}#${at}`, role: 'user', text: e.text, ts: e.ts }]
  : e?.kind === 'ai' ? [...(e.steps ?? []).map(s => s.tool ? { at, uuid: `${id}#${at}`, role: 'tool', text: '', ts: e.ts, ...s } : { at, uuid: `${id}#${at}`, role: 'think', text: s.think ?? s.text ?? '', ts: e.ts }), { at, uuid: `${id}#${at}`, role: 'ai', text: e.text, ts: e.ts, ...(e.took && { took: e.took }), ...(e.usage && { usage: e.usage }), ...(e.vis && { vis: e.vis }) }]
  : e?.event === 'compacted' ? [{ ...e, at, role: 'compact', text: '' }] : [];
// 휴지통의 채팅: 여러 AI가 말한 그룹 채팅·토론이 있어 말마다 이름을 붙이고, 중단한 답도 거기까지 보여 준다. 말의 번호(uuid)가 없으면 화면에 지우기 버튼이 나오지 않는다
const itemsOf = (id, e, at) => {
  if (!id.startsWith(TRASH)) return rawItems(id, e, at);
  if (e?.event === 'did') return (e.steps ?? []).map(s => s.tool ? { at, role: 'tool', text: '', ts: e.ts, ...s } : s.think ? { at, role: 'think', text: s.think, ts: e.ts } : { at, role: 'ai', text: s.text ?? '', ts: e.ts }).map(x => ({ ...x, ...(e.label && { who: e.label, cli: e.cli ?? e.id }) }));
  return rawItems(id, e, at).map(({ uuid, ...x }) => e.kind === 'ai' && e.label ? { ...x, who: e.label, cli: e.cli ?? e.id } : x);
};
//   around = 그 말(<대화>#<줄>)의 앞뒤, after = 그 줄 뒤로. 뒤에 더 있으면 end에 마지막 줄을 준다
export function pastTurns(id, before = null, limit = 40, { around = null, after = null } = {}) {
  const d = seeDir(id); if (!d || !existsSync(join(d, 'history.jsonl'))) return null;
  const at = around ? Number(around.split('#')[1]) : null;
  if (at > 0 || after != null) {
    const all = read(d), up = at > 1 ? pastTurns(id, at, limit) : { ...aboutOf(d), id, key: id, items: [], start: 0 }, l = []; let i = after ?? at - 1, n = 0;
    while (i < all.length && n < limit) { const x = itemsOf(id, all[i], ++i); if (x.length) { l.push(...x); n++; } }
    return { ...up, ...(after != null && { start: 0 }), items: [...(after != null ? [] : up.items), ...l], end: all.slice(i).some(e => itemsOf(id, e, 1).length) ? i : 0 };
  }
  const all = read(d), items = []; let i = Math.min(before ? before - 1 : all.length, all.length), n = 0;
  while (i > 0 && n < limit) { const x = itemsOf(id, all[--i], i + 1); if (x.length) { items.unshift(...x); n++; } }
  return { ...aboutOf(d), id, key: id, items, start: all.slice(0, i).some(e => itemsOf(id, e, 1).length) ? i + 1 : 0 };
}
export const pastShown = seeDir; // 답에 띄운 그림이 있는 폴더 (lib/visuals.mjs의 shownPath)

// 지우기. 되돌릴 수 없다 → 지운 대화·말 수. 말 하나를 지우면 줄 자리는 비워 두어 다른 말의 번호가 밀리지 않는다
export function removePast(kind, id) {
  if (kind === 'project') { const l = listPast().filter(x => x.project === id); for (const x of l) rmSync(dirOf(x.id), { recursive: true, force: true }); return { sessions: l.length, turns: l.reduce((a, x) => a + x.n, 0) }; }
  const [key, line] = String(id).split('#'), d = dirOf(key); if (!d || !existsSync(d)) return null;
  const meta = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8')), all = read(d);
  if (kind === 'session') { rmSync(d, { recursive: true, force: true }); return { sessions: 1, turns: meta.n }; }
  const hit = all[line - 1]; if (!hit) return null;
  all[line - 1] = {}; const left = imagesOf(all.filter(Boolean)); for (const f of imagesOf([hit])) if (!left.has(f)) rmSync(join(d, 'shown', f), { force: true });
  while (all.at(-1) === null) all.pop();
  METAS.delete(basename(d)); write(join(d, 'history.jsonl'), lines(all.map(e => e ?? {}))); write(join(d, 'meta.json'), JSON.stringify(metaOf(all.map(e => e ?? {}), meta)));
  return { sessions: 0, turns: 1 };
}
