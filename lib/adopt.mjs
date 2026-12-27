// 하던 대화 가져오기: Orca나 터미널에서 하던 대화를 1:1 채널로 옮겨 이어서 한다 (웹 POST /api/adopt)
//   앞 대화는 채널 기록에 옮겨 적고, AI는 원래 세션을 갈라서(fork) 이어 간다. 원래 대화 파일과 채팅은 고치지 않는다
//   가를 수 없는 AI(Antigravity·OpenCode)와 기록 파일을 못 찾은 대화는 새 세션이 옮겨 적은 대화를 읽고 이어 간다
//   git 저장소면 lycao 워크트리를 만들어 하던 커밋과 커밋 안 한 변경까지 옮긴다 (lib/worktree.mjs의 move). 하던 폴더가 Orca 워크트리여도 그 폴더 없이 이어 간다. 저장소가 아니면 하던 폴더에서 한다
//   Claude 세션은 시작한 폴더나 같은 저장소의 워크트리에서만 이을 수 있다 (2026-12-23에 실제 claude로 확인)
//   새 대화로 넘기기(fresh): 길어진 대화를 새 세션이 읽고 이어 간다. 앞 내용을 다 기억하는 세션을 버리는 것이라 사용자가 고를 때만 한다. 1:1 채널도 된다(room)
//   지난 대화 목록은 사용자가 창을 열 때만 읽는다. 아무 데도 보내거나 저장하지 않는다
import { existsSync, mkdirSync, openSync, readSync, closeSync, fstatSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, basename, dirname, sep } from 'node:path';
import { adapters } from '../adapters/index.mjs';
import { ROOT, newRoomId, createRoom, loadState, saveState, loadHistory, sinceClear, appendHistory, markSeen, isOwn, isRoom, isBusy, hasTask, listInbox, cliOf, packedEvent } from './room.mjs';
import { CLAUDE_DIR, folderOf, readTurns, usageOf } from './transcript.mjs';
import { readCodexTurns, codexUsageOf, codexMeta, codexStatusOf, recentRollouts } from './codex-sessions.mjs';
import { openSessions } from './sessions.mjs';
import { collectSessions, sessionDetail, sessionFile, talkOf } from './live.mjs';
import { splitEffort, withEffort } from './effort.mjs';
import { checkCwd, tilde, untilde } from './folders.mjs';
import { projectOf } from './archive.mjs';
import { loadTitles, talkTitles } from './titles.mjs';
import { setTag, setMoved, seedMoved, loadTags, ARCHIVE } from './tags.mjs';
import { makeWorktree, workDir, removeWorktree } from './worktree.mjs';
import { carriedNote } from './engine.mjs';
import { moveWatches } from './watch.mjs';
import { tt } from './i18n.mjs';

const KEEP = 400; // 옮겨 적을 말의 수
const isCodex = file => basename(file).startsWith('rollout-');

// 기록에서 읽은 말 → 채널 기록. AI가 일하면서 한 말은 마지막 답의 '한 일'로 접는다 (순수 함수)
//   at = 말에 시각이 없을 때 적을 때 (Orca가 준 말에는 시각이 없다)
export function toHistory(items, { id, cli, label, at = Date.now() }) {
  const out = []; let said = [], turn = 0;
  const flush = () => {
    const last = said.pop(); if (!last) return;
    out.push({ ts: last.ts ?? out.at(-1)?.ts ?? at, kind: 'ai', id, cli, label, turn: ++turn, text: last.text, ...(said.length && { steps: said.map(x => ({ text: x.text })) }) });
    said = [];
  };
  for (const x of items) {
    if (x.role === 'ai') { said.push(x); continue; }
    if (x.role === 'hook') { if (said.length) { flush(); out.push({ ts: x.ts ?? out.at(-1).ts, kind: 'system', event: 'hook', text: 'Stop hook feedback', why: x.text }); } continue; } // Hook 앞의 답도 답으로 남긴다
    if (x.role === 'compact') { flush(); out.push({ ts: x.ts || (out.at(-1)?.ts ?? at), ...packedEvent(x) }); continue; }
    if (x.role !== 'user') continue;
    const text = [x.images ? tt('adopt.images', { n: x.images }) : '', x.text].filter(Boolean).join('\n'); if (!text) continue;
    flush(); out.push({ ts: x.ts ?? out.at(-1)?.ts ?? at, kind: 'user', text });
  }
  flush();
  return out;
}

// 기록 파일의 앞부분 → { cwd, entry, first: 처음 시킨 말, title }
const HEAD = 256 * 1024, heads = new Map();
export function headOf(file, mtime) {
  const c = heads.get(file); if (c?.mtime === mtime) return c.head;
  let text = '', fd; try { fd = openSync(file, 'r'); const b = Buffer.alloc(Math.min(HEAD, fstatSync(fd).size)); readSync(fd, b, 0, b.length, 0); text = b.toString('utf8'); } catch { return null; } finally { if (fd != null) closeSync(fd); }
  const head = { cwd: null, entry: null, title: null };
  if (isCodex(file)) { const m = codexMeta(file); head.cwd = m?.cwd ?? null; head.entry = m?.originator ?? null; head.id = m?.id ?? null; }
  else for (const l of text.split('\n')) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    // 도중에 다른 폴더로 옮긴 대화도 시작한 폴더에서 이어야 한다
    if (e.cwd && (!head.cwd || folderOf(head.cwd) !== basename(dirname(file)))) head.cwd = e.cwd;
    head.entry ??= e.entrypoint ?? null; if (e.aiTitle || e.customTitle) head.title = e.customTitle ?? e.aiTitle;
  }
  heads.set(file, { mtime, head });
  return head;
}
const line = s => { const l = String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? ''; return l.length > 80 ? `${l.slice(0, 80)}…` : l; };
const firstSaid = new Map();
function titleOf(file, head) {
  if (head.title) return head.title;
  if (!firstSaid.has(file)) { let t = ''; try { const n = Math.min(HEAD, statSync(file).size), r = isCodex(file) ? readCodexTurns(file, { before: n, limit: Infinity }) : readTurns(file, { before: n, limit: Infinity }); t = r.items.find(x => x.role === 'user' && x.text && !x.cmd)?.text ?? ''; } catch {} if (!t) return ''; firstSaid.set(file, line(t)); }
  return firstSaid.get(file);
}

// 이 컴퓨터의 지난 Claude·Codex 대화. 사람이 한 것만: 프로그램이 부른 것(claude -p, codex exec)과 lycao 방의 것은 뺀다
const byProgram = e => /^sdk|exec$|^lycao$/.test(e ?? '');
const real = p => { try { return realpathSync(p); } catch { return p; } };
function chatFiles() {
  const root = join(CLAUDE_DIR(), 'projects'), out = [];
  let dirs = []; try { dirs = readdirSync(root); } catch {}
  for (const d of dirs) { let fs = []; try { fs = readdirSync(join(root, d)); } catch { continue; } for (const f of fs) if (f.endsWith('.jsonl')) try { const s = statSync(join(root, d, f)); if (s.size) out.push({ file: join(root, d, f), at: s.mtimeMs, cli: 'claude' }); } catch {} }
  return [...out, ...recentRollouts(Infinity).map(x => ({ ...x, cli: 'codex' }))].sort((a, b) => b.at - a.at);
}
// → { items: [{ key, cli, title, project, cwd, at }], total, page, pages }
export const PAGE = 20;
export function pastChats({ q = '', page = 1 } = {}) {
  const usable = new Map(), here = c => { if (!usable.has(c)) { let ok = false; try { ok = !!checkCwd(c); } catch {} usable.set(c, ok); } return usable.get(c); }; // 폴더가 없어졌으면 이어 갈 수 없다
  const own = [ROOT, real(ROOT)].map(r => r + sep), want = q.trim().toLowerCase(), names = talkTitles(), list = [];
  for (const { file, at, cli } of chatFiles()) {
    const h = headOf(file, at); if (!h?.cwd || byProgram(h.entry) || own.some(r => h.cwd.startsWith(r)) || !here(h.cwd)) continue;
    if (isOwn(cli === 'codex' ? h.id : basename(file, '.jsonl'))) continue;
    const orig = titleOf(file, h); if (!orig) continue; // 아무 말도 안 한 대화
    const title = names.get(basename(file, '.jsonl')) ?? orig; // lycao에서 바꾼 이름. 원래 제목으로도 찾는다
    const x = { key: `${cli}:${basename(file, '.jsonl')}`, cli, title, project: projectOf(h.cwd), cwd: tilde(h.cwd), at };
    if (!want || [x.title, orig, x.project, x.cwd].some(t => t.toLowerCase().includes(want))) list.push(x);
  }
  const pages = Math.max(1, Math.ceil(list.length / PAGE)), p = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  return { items: list.slice((p - 1) * PAGE, p * PAGE), total: list.length, page: p, pages };
}
const fileOfKey = key => { const [cli, name] = String(key ?? '').split(/:(.*)/s); return chatFiles().find(x => x.cli === cli && basename(x.file, '.jsonl') === name)?.file ?? null; };

// 1:1 채널을 새 세션으로 넘긴다
const isTalk = e => e.kind === 'user' || e.kind === 'ai' || e.event === 'did'; // did = 새 말을 읽기 전까지 한 일 (debate.mjs)
function renew(id) {
  const old = /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) ? join(ROOT, id) : null, st = old && isRoom(old) ? loadState(old) : null; if (st?.mode !== 'solo') throw new Error(tt('err.adoptGone'));
  if (isBusy(old) || hasTask(old) || listInbox(old).length) throw new Error(tt('err.adoptBusy'));
  const m = st.members[0], cli = cliOf(m), title = loadTitles()[id]?.title ?? st.title, rid = newRoomId(title ?? ''), dir = join(ROOT, rid), wt = st.worktree && !st.worktree.done && existsSync(st.cwd) ? st.worktree : null, none = !wt && (st.cwd === old || st.cwd.startsWith(ROOT + sep));
  if (none) mkdirSync(dir, { recursive: true });
  const next = createRoom(dir, { title, autoTitle: !!st.autoTitle && title === st.title, with: m.model ? `${cli}:${m.model}` : cli, mode: 'solo', cwd: none ? dir : wt ? st.cwd : checkCwd(st.cwd) }), me = next.members[0];
  if (wt) next.worktree = wt; // 작업하던 워크트리는 새 채널이 이어받는다
  if (m.perm) me.perm = m.perm;
  const full = loadHistory(old), all = full.filter(isTalk), past = sinceClear(full).filter(isTalk).slice(-KEEP).map(({ usage, ...e }) => e.kind === 'ai' ? { ...e, id: me.id, cli } : e); // 쓴 토큰은 원래 대화의 것이다
  next.turn = past.findLast(e => e.kind === 'ai')?.turn ?? 0; next.from = { chat: id, fresh: true, file: join(old, 'history.jsonl'), start: all.length - past.length };
  const log = []; for (const e of past) appendHistory(dir, log, e);
  appendHistory(dir, log, { ts: Date.now(), kind: 'system', event: 'adopted', text: [tt('adopt.read', { name: me.label }), all.length > KEEP ? tt('adopt.moreRead', { n: past.length }) : '', tt('adopt.originRoom')].filter(Boolean).join(' ') });
  saveState(dir, next); markSeen(dir); settle(id, rid);
  if (wt) saveState(old, { ...loadState(old), worktree: { ...wt, done: 'moved' } }); // 두 채널에서 따로 합치지 않게
  return { id: rid, remembers: false };
}
// 색 태그와 '끝나면 답 받기'가 따라간다. 고정과 테두리 색은 화면이 옮긴다 (ui/app/adopt.js)
//   원래 것이 채널이면 보관하고, 열린 세션이면 이전했다고 표시한다 (lib/tags.mjs). lycao가 닫을 수 없는 것을 까닭 없이 숨기지 않는다
function settle(from, to, session = false) { const tag = loadTags().tags[from]; if (tag && tag !== ARCHIVE) setTag(to, tag); moveWatches(from, to); if (session) setMoved(from, to); else setTag(from, ARCHIVE); }
// 전에 옮긴 것도 같은 표시로 바꾼다. 웹 서버가 켜질 때 부르고, 한 번 하면 다시 훑지 않는다
export const markMoved = () => seedMoved(() => readdirSync(ROOT).flatMap(rid => {
  if (rid.startsWith('.') || !isRoom(join(ROOT, rid))) return [];
  const st = loadState(join(ROOT, rid)), id = st?.from?.chat; return id && !/^(claude|codex):/.test(id) && !isRoom(join(ROOT, id)) && basename(st.from.file ?? '') !== 'history.jsonl' ? [{ id, to: rid, at: st.created }] : [];
}).sort((a, b) => a.at - b.at)); // 두 번 옮겼으면 나중 것

// 옮겨 적은 것보다 앞의 대화를 원래 기록에서 이어 읽는다. at = 앞서 받은 start (처음이면 null) → { items: 채널 기록 모양, start: 더 읽을 자리(0이면 끝) } | null: 읽을 기록이 없다
//   이 기능이 없을 때 옮긴 채널은 자리를 적어 두지 않아서, 원래 기록을 찾아 옮겨 적은 첫 말보다 앞을 읽는다
const MORE = 100;
export async function earlier(room, at = null) {
  const dir = join(ROOT, room), st = loadState(dir), me = st?.members?.[0]; let { file, start } = st?.from ?? {}; if (!st?.from || !me) return null;
  const known = Number.isFinite(at) && at >= 0;
  if (!file) { const { chat } = st.from; file = /^(claude|codex):/.test(chat) ? fileOfKey(chat) : (await sessionDetail(chat).catch(() => null), sessionFile(chat)); }
  if (!file || !existsSync(file)) return null;
  if (basename(file) === 'history.jsonl') { // 채널에서 넘긴 대화. 자리는 말의 순서다
    const was = loadHistory(dirname(file)); if (was[0]?.event === 'cleared') return { items: [], start: 0 }; // 그 채널을 비웠다
    const all = was.filter(isTalk), end = known ? Math.min(at, all.length) : start ?? 0, from = Math.max(0, end - MORE);
    return { items: all.slice(from, end).map(({ usage, ...e }) => e), start: from };
  }
  const read = (before, limit) => isCodex(file) ? readCodexTurns(file, { before, limit }) : readTurns(file, { before, limit, think: 'hook' });
  if (!known && start == null) { const first = loadHistory(dir)[0]?.ts, r = read(null, Infinity), i = r.items.findIndex(x => x.ts >= first); start = i > 0 ? r.items[i].at : 0; }
  const end = known ? at : start; if (!(end > 0)) return { items: [], start: 0 };
  const r = read(end, MORE); return { items: toHistory(r.items, { id: me.id, cli: me.cli ?? me.id, label: me.label }), start: r.start };
}

// { id: 열린 세션 }, { room: 1:1 채널 } 또는 { key: 지난 대화 } → { id: 새 방, remembers: AI가 원래 세션을 이어 가는가 }
export async function adopt({ id = null, key = null, room = null, fresh = false } = {}) {
  if (room != null) return renew(room);
  let cli, file, title, folder, items, more = false, at;
  if (id != null) {
    if (/^(p|r):/.test(id)) throw new Error(tt('err.adoptElsewhere'));
    const s = (await collectSessions({ peers: false })).find(x => x.id === id), d = s && await sessionDetail(id);
    if (!d) throw new Error(tt('err.noSession'));
    if (d.working || s.status === 'working') throw new Error(tt('err.adoptBusy')); // 반쯤 한 답에서 갈라지지 않게
    cli = d.agent; file = sessionFile(id); at = s.reply?.ts ?? s.since ?? undefined; title = s.title; folder = s.project && untilde(s.project);
    const t = talkOf(id, KEEP) ?? d.turns; items = (t?.items ?? []).filter(x => !['think', 'tool'].includes(x.role)); more = !!t?.limited || t?.start > 0;
  } else {
    file = fileOfKey(key); if (!file) throw new Error(tt('err.adoptGone'));
    const st = statSync(file), sid = basename(file, '.jsonl');
    if (isCodex(file) ? codexStatusOf(file)?.working && Date.now() - st.mtimeMs < 120_000 : openSessions().some(s => s.id === sid && s.status === 'working')) throw new Error(tt('err.adoptBusy'));
    cli = isCodex(file) ? 'codex' : 'claude'; title = titleOf(file, headOf(file, statSync(file).mtimeMs));
  }
  const ad = Object.hasOwn(adapters, cli) ? adapters[cli] : null; if (!ad) throw new Error(tt('err.adoptNoAi', { name: cli }));
  let session = null, usage = null, start = 0;
  if (file) {
    const h = headOf(file, statSync(file).mtimeMs), codex = isCodex(file), r = codex ? readCodexTurns(file, { limit: KEEP }) : readTurns(file, { limit: KEEP, think: 'hook' });
    items = r.items; start = r.start; more = start > 0; usage = codex ? codexUsageOf(file) : usageOf(file);
    folder = h?.cwd ?? folder;
    const sid = codex ? h?.id : basename(file, '.jsonl');
    if (!fresh && ad.canFork && sid && (codex || folderOf(folder) === basename(dirname(file)))) session = sid;
  }
  const cwd = checkCwd(folder ?? '');
  const model = usage?.model ? withEffort(usage.model, ad.canEffort ? usage.effort : null) : null;
  title = line(title) || tt('adopt.title');
  const rid = newRoomId(title), dir = join(ROOT, rid);
  const wt = makeWorktree(cwd, rid, { move: true }); let st;
  try { st = createRoom(dir, { title, with: model ? `${cli}:${model}` : cli, mode: 'solo', cwd: wt ? workDir(wt) : cwd }); } catch (e) { if (wt) removeWorktree(wt); throw e; }
  if (wt) st.worktree = wt;
  const me = st.members[0], past = toHistory(items, { id: me.id, cli, label: me.label, at });
  if (ad.perms?.includes(usage?.perm)) me.perm = usage.perm;
  if (session) Object.assign(me, { sessionId: session, fork: true });
  st.turn = past.findLast(e => e.kind === 'ai')?.turn ?? 0;
  st.from = { chat: id ?? key, ...(fresh && { fresh: true }), ...(file && { file, start }) }; // start = 옮겨 적은 것보다 앞쪽을 읽을 자리
  const log = []; for (const e of past) appendHistory(dir, log, e);
  appendHistory(dir, log, { ts: Date.now(), kind: 'system', event: 'adopted', text: [tt(session ? 'adopt.kept' : 'adopt.read', { name: me.label }), more ? tt(session ? 'adopt.moreKept' : 'adopt.moreRead', { n: past.length }) : '', id != null ? tt('adopt.origin') : '', wt ? tt('adopt.tree', { path: tilde(workDir(wt)) }) + carriedNote(wt) : tt('adopt.folder', { path: tilde(cwd) })].filter(Boolean).join(' ') });
  saveState(dir, st); markSeen(dir);
  if (id != null) settle(id, rid, true);
  return { id: rid, remembers: !!session };
}
