#!/usr/bin/env node
// ai-debate 웹 UI 서버. 의존성 없음.
//   node --watch ui/server.mjs [--port 4747]   (--watch: 서버 코드가 바뀌면 자동 재시작)
// 방 폴더(~/.ai-debate)를 읽어 목록을 보여주고, 메시지가 오면 토론 프로세스(debate.mjs --room)를 띄우며,
// 방의 변화를 SSE로 브라우저에 밀어준다. 대기 중인 방은 파일일 뿐이라 자원을 쓰지 않는다.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, renameSync, rmSync, existsSync, openSync, closeSync, watchFile, unwatchFile } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { adapters, BASE } from '../adapters/index.mjs';
import {
  ROOT, newRoomId, isRoom, loadState, saveState, createRoom, loadHistory, applyControl,
  postToInbox, postControl, hasInbox, lockHolder, acquireLock, releaseLock, hasTask, postTask, docTarget,
} from '../lib/room.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const DEBATE = join(here, '..', 'debate.mjs');
const PORT = Number(process.argv[process.argv.indexOf('--port') + 1]) || 4747;
mkdirSync(ROOT, { recursive: true });

// ---------- 유틸 ----------
const safeId = id => /^[\p{L}\p{N}._-]+$/u.test(id) && !id.includes('..');
const dirOf = id => join(ROOT, id);
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const publicState = st => st && ({ ...st, members: st.members.map(({ sessionId, ...m }) => m) });

// 이 방에 토론 프로세스가 없으면 띄운다.
// 서버와 분리해서 띄운다 (node --watch로 서버가 재시작돼도 진행 중인 토론은 끝까지 간다). 오류 출력은 방 폴더의 stderr.log로.
function ensureRunner(id) {
  const dir = dirOf(id);
  if (lockHolder(dir)) return;
  const err = openSync(join(dir, 'stderr.log'), 'a');
  const child = spawn(process.execPath, [DEBATE, '--room', dir], { stdio: ['ignore', 'ignore', err], detached: true });
  closeSync(err);
  child.unref();
}
// 토론 프로세스가 끝나는 순간 들어온 메시지·작업이 남지 않게 주기적으로 확인
setInterval(() => {
  for (const id of readdirSync(ROOT)) if (isRoom(dirOf(id)) && (hasInbox(dirOf(id)) || hasTask(dirOf(id)))) ensureRunner(id);
}, 2000);

// 삭제한 방은 휴지통(~/.ai-debate/.trash)으로 옮기고 30일 뒤 지운다. 꺼내서 ~/.ai-debate로 옮기면 복구.
const TRASH = join(ROOT, '.trash');
const TRASH_DAYS = 30;
function purgeTrash() {
  let names = []; try { names = readdirSync(TRASH); } catch { return; }
  for (const n of names) {
    const d = join(TRASH, n);
    let at; try { at = Number(readFileSync(join(d, 'deleted-at'), 'utf8')); } catch { try { at = statSync(d).mtimeMs; } catch { continue; } }
    if (Date.now() - at > TRASH_DAYS * 864e5) rmSync(d, { recursive: true, force: true });
  }
}
purgeTrash();
setInterval(purgeTrash, 3600e3);
async function trashRoom(id) {
  const dir = dirOf(id);
  const pid = lockHolder(dir);
  if (pid) { // 토론 중이면 멈추고 프로세스가 끝날 때까지 기다린다 (끝나면서 기록을 쓰므로)
    try { process.kill(pid, 'SIGINT'); } catch {}
    for (let i = 0; i < 50 && lockHolder(dir); i++) await new Promise(r => setTimeout(r, 200));
    if (lockHolder(dir)) throw new Error('토론 프로세스가 멈추지 않습니다. 잠시 뒤 다시 시도하세요.');
  }
  mkdirSync(TRASH, { recursive: true });
  let dest = join(TRASH, id);
  for (let i = 2; existsSync(dest); i++) dest = join(TRASH, `${id}-${i}`);
  renameSync(dir, dest);
  writeFileSync(join(dest, 'deleted-at'), String(Date.now()));
}

function listRooms() {
  return readdirSync(ROOT).filter(id => isRoom(dirOf(id))).map(id => {
    const dir = dirOf(id);
    const st = loadState(dir) ?? { members: [] };
    const h = loadHistory(dir);
    const last = h.findLast(e => e.kind === 'user' || e.kind === 'ai' || e.kind === 'end');
    return {
      id, title: st.title || h.find(e => e.kind === 'user')?.text.slice(0, 30) || '새 대화방',
      members: st.members.map(m => ({ id: m.id, cli: m.cli ?? m.id, label: m.label })), mode: st.mode ?? 'debate',
      last: last && { kind: last.kind, label: last.label, text: last.text, ts: last.ts },
      running: !!lockHolder(dir) && st.status === 'running',
      mtime: last?.ts ?? st.created ?? statSync(dir).mtimeMs,
    };
  }).sort((a, b) => b.mtime - a.mtime);
}

// ---------- 작업 폴더 ----------
// 묶음 = 홈의 번호 폴더(~/10_AI, ~/20_Dev …). 묶음 바로 아래 폴더를 요청할 때마다 읽어서 가나다순으로 준다 (캐시 없음).
// AI_DEBATE_PROJECTS(쉼표 구분)로 묶음을 바꿀 수 있다.
// 즐겨찾기·숨긴 폴더·숨긴 묶음은 ~/.ai-debate/folders.json (서버에 있어서 어느 기기에서 열어도 같다). 경로는 ~/… 꼴로 저장
const HOME = homedir();
const tilde = p => p === HOME || p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p;
const untilde = p => p.replace(/^~(?=$|\/)/, HOME);
const groupRoots = () => process.env.AI_DEBATE_PROJECTS?.split(',').map(s => untilde(s.trim())).filter(Boolean)
  ?? readdirSync(HOME).filter(n => /^\d\d_/.test(n)).map(n => join(HOME, n));
const isDir = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
// 숫자 → 영어 → 한글 → 나머지 순, 같은 종류 안에서는 대소문자 무시
const kindOf = n => /^\d/.test(n) ? 0 : /^[a-z]/i.test(n) ? 1 : /^[\uac00-\ud7a3\u3131-\u318e]/.test(n) ? 2 : 3;
const byName = (a, b) => kindOf(a) - kindOf(b) || a.localeCompare(b, 'ko', { sensitivity: 'base', numeric: true });
// 숨김 폴더와 빌드·패키지 폴더는 고를 일이 없어서 뺀다
const SKIP = new Set(['node_modules', 'venv', '.venv', '__pycache__', 'dist', 'build', 'target']);
const subdirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && !SKIP.has(d.name) && (d.isDirectory() || (d.isSymbolicLink() && isDir(join(p, d.name))))).map(d => d.name).sort(byName); } catch { return []; } };
// kids = 안으로 들어갈 하위 폴더가 있는지 (› 표시용)
const folderInfo = p => ({ path: tilde(p), name: p.split('/').pop(), git: existsSync(join(p, '.git')), guide: ['CLAUDE.md', 'AGENTS.md'].find(f => existsSync(join(p, f))) ?? null, kids: subdirs(p).length > 0 });

const PREFS = join(ROOT, 'folders.json');
const loadPrefs = () => { try { const j = JSON.parse(readFileSync(PREFS, 'utf8')); return { favorites: j.favorites ?? [], hidden: j.hidden ?? [], hiddenRoots: j.hiddenRoots ?? [] }; } catch { return { favorites: [], hidden: [], hiddenRoots: [] }; } };
function savePrefs(b) {
  const list = v => Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string'))] : [];
  const prefs = { favorites: list(b.favorites), hidden: list(b.hidden), hiddenRoots: list(b.hiddenRoots) };
  writeFileSync(PREFS, JSON.stringify(prefs, null, 2));
  return prefs;
}

function listFolders() {
  // 최근 = 방에서 쓴 폴더, 마지막 대화 순. 작업 폴더 없이 만든 방은 방 폴더가 cwd라 뺀다
  const recent = [];
  for (const r of listRooms()) {
    const cwd = loadState(dirOf(r.id))?.cwd;
    if (cwd && !cwd.startsWith(ROOT) && isDir(cwd) && !recent.some(x => x.path === tilde(cwd))) recent.push({ ...folderInfo(cwd), at: r.mtime });
  }
  const prefs = loadPrefs();
  // 하위 폴더가 없는 묶음은 뺀다
  const groups = groupRoots().filter(isDir).map(r => ({ path: tilde(r), name: r.split('/').pop(), folders: subdirs(r).map(n => folderInfo(join(r, n))) })).filter(g => g.folders.length).sort((a, b) => byName(a.name, b.name));
  const favorites = prefs.favorites.map(untilde).filter(isDir).map(folderInfo);
  // prefs.favorites(경로 문자열)가 폴더 정보를 덮어쓰지 않게 prefs를 먼저 펼친다
  return { ...prefs, groups, recent: recent.slice(0, 5), favorites };
}
// 커밋 안 한 변경 수. 폴더마다 git을 불러야 해서 목록과 따로 받는다
function gitDirty(p) {
  return new Promise(r => {
    const child = spawn('git', ['status', '--porcelain'], { cwd: p, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; const t = setTimeout(() => child.kill(), 5000);
    child.stdout.on('data', d => out += d);
    child.on('error', () => { clearTimeout(t); r(null); });
    child.on('close', code => { clearTimeout(t); r(code === 0 ? out.split('\n').filter(Boolean).length : null); });
  });
}
// 방을 만들 때 받는 작업 폴더: 홈 안의 실제로 있는 폴더만
function checkCwd(raw) {
  const p = resolve(untilde(raw));
  if (p !== HOME && !p.startsWith(HOME + '/')) throw new Error(`홈 폴더 안의 폴더만 고를 수 있습니다: ${raw}`);
  if (!isDir(p)) throw new Error(`없는 폴더입니다: ${raw}`);
  return p;
}

// 참가자별 고를 수 있는 모델 (CLI 호출이 느려서 10분 캐시)
const modelCache = new Map();
async function listModels(ad) {
  const c = modelCache.get(ad.name);
  if (c && Date.now() - c.at < 600e3) return c.list;
  let list = [];
  try { list = await ad.models?.() ?? []; } catch {}
  modelCache.set(ad.name, { at: Date.now(), list });
  return list;
}

// ---------- 라우팅 ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(readFileSync(join(here, 'index.html')));
  }
  if (req.method === 'GET' && p === '/api/adapters') return json(res, 200, Object.values(adapters).map(a => ({ id: a.name, label: a.label, base: BASE.includes(a.name), model: a.defaultModel?.startsWith('latest:') ? '최신 모델 자동' : (a.defaultModel ?? null) })));
  if (req.method === 'GET' && p === '/api/rooms') return json(res, 200, listRooms());
  if (req.method === 'GET' && p === '/api/folders') return json(res, 200, listFolders());
  // 하위 폴더로 들어갈 때: 그 폴더 바로 아래를 가나다순으로
  if (req.method === 'GET' && p === '/api/folders/children') {
    let dir; try { dir = checkCwd(url.searchParams.get('path') ?? ''); } catch (e) { return json(res, 400, { error: e.message }); }
    return json(res, 200, subdirs(dir).map(n => folderInfo(join(dir, n))));
  }
  if (req.method === 'GET' && p === '/api/folders/status') {
    let dir; try { dir = checkCwd(url.searchParams.get('path') ?? ''); } catch (e) { return json(res, 400, { error: e.message }); }
    return json(res, 200, { dirty: existsSync(join(dir, '.git')) ? await gitDirty(dir) : null });
  }
  if (req.method === 'POST' && p === '/api/folders/prefs') return json(res, 200, savePrefs(await readBody(req)));
  const mm = p.match(/^\/api\/models\/([^/]+)$/);
  if (req.method === 'GET' && mm) {
    const ad = adapters[mm[1]];
    if (!ad) return json(res, 404, { error: '알 수 없는 참가자' });
    return json(res, 200, await listModels(ad));
  }

  if (req.method === 'POST' && p === '/api/rooms') {
    const b = await readBody(req);
    const text = b.text?.trim();
    const title = b.title?.trim() || (text ? text.split('\n')[0].slice(0, 30) : null);
    // seats = [{ cli, model }] 말하는 순서대로. 같은 CLI가 여러 번 와도 된다. 없으면 기본 멤버
    const seats = Array.isArray(b.seats) && b.seats.length ? b.seats : BASE.map(cli => ({ cli }));
    const bad = seats.find(x => !adapters[x?.cli]);
    if (bad) return json(res, 400, { error: `알 수 없는 참가자: ${bad?.cli}` });
    const id = newRoomId(title);
    try {
      // 작업 폴더를 안 고르면 방 폴더 (다른 방 기록을 읽지 않게). 1:1 작업은 폴더가 있어야 한다
      if (b.mode === 'solo' && !b.cwd?.trim()) throw new Error('1:1 작업은 작업 폴더를 골라야 합니다.');
      const cwd = b.cwd?.trim() ? checkCwd(b.cwd.trim()) : dirOf(id);
      createRoom(dirOf(id), {
        title, with: seats.map(x => x.model ? `${x.cli}:${x.model}` : x.cli).join(','), mode: b.mode || 'debate',
        maxRounds: b.maxRounds, lang: b.lang || null, cwd,
      });
    } catch (e) { return json(res, 400, { error: e.message }); }
    if (text) { postToInbox(dirOf(id), text); ensureRunner(id); }
    return json(res, 201, { id });
  }

  const m = p.match(/^\/api\/rooms\/([^/]+)\/(events|message|stop|join|leave|delete|model|summary|doc|work)$/);
  if (m && safeId(decodeURIComponent(m[1]))) {
    const id = decodeURIComponent(m[1]); const action = m[2]; const dir = dirOf(id);
    if (!isRoom(dir)) return json(res, 404, { error: '방이 없습니다.' });

    if (action === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const files = [join(dir, 'history.jsonl'), join(dir, 'state.json')];
      const send = () => {
        const st = loadState(dir);
        res.write(`data: ${JSON.stringify({ state: publicState(st), history: loadHistory(dir), running: !!lockHolder(dir) && st?.status === 'running', pendingTask: hasTask(dir), cwd: st && tilde(st.cwd), noCwd: !!st && (st.cwd === dir || st.cwd.startsWith(ROOT + '/')) })}\n\n`);
      };
      send();
      const listener = () => send();
      for (const f of files) watchFile(f, { interval: 400 }, listener);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { for (const f of files) unwatchFile(f, listener); clearInterval(ping); });
      return;
    }

    if (req.method === 'POST' && action === 'message') {
      const b = await readBody(req);
      if (!b.text?.trim()) return json(res, 400, { error: '빈 메시지' });
      postToInbox(dir, b.text.trim());
      ensureRunner(id);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (action === 'join' || action === 'leave')) {
      const b = await readBody(req);
      // join의 who는 CLI 이름 (같은 CLI를 또 넣을 수 있다), leave의 who는 참가자 ID
      const st = loadState(dir);
      if (action === 'join' && !adapters[b.who]) return json(res, 400, { error: `알 수 없는 참가자: ${b.who}` });
      if (action === 'join' && st.mode === 'solo') return json(res, 400, { error: '1:1 작업 방에는 초대할 수 없습니다.' });
      if (action === 'leave' && !st.members.some(m => m.id === b.who)) return json(res, 400, { error: `참가자가 아닙니다: ${b.who}` });
      if (action === 'leave' && st.members.length <= 2) return json(res, 400, { error: '토론은 둘 이상이 있어야 합니다.' });
      postControl(dir, action, b.who, b.model);
      // 토론 중이 아니면 바로 반영 (토론 중이면 다음 턴 전에 토론 프로세스가 반영)
      if (acquireLock(dir)) {
        try {
          const st = loadState(dir); const h = loadHistory(dir);
          for (const ev of applyControl(dir, st, h)) if (ev.op === 'leave') { delete st.votes?.[ev.member.id]; }
          saveState(dir, st);
        } finally { releaseLock(dir); }
      }
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && action === 'model') {
      const b = await readBody(req);
      if (!loadState(dir)?.members.some(m => m.id === b.who)) return json(res, 400, { error: `참가자가 아닙니다: ${b.who}` });
      postControl(dir, 'model', b.who, b.model);
      // 토론 중이 아니면 바로 반영 (토론 중이면 다음 차례 전에 토론 프로세스가 반영)
      if (acquireLock(dir)) {
        try { const st = loadState(dir); applyControl(dir, st, loadHistory(dir)); saveState(dir, st); }
        finally { releaseLock(dir); }
      }
      return json(res, 200, { ok: true });
    }
    // 결론 정리 요청. writer = 정리할 참가자 ID (없으면 결론을 제안한 사람), dest = 저장할 작업 폴더 (작업 폴더 없이 한 토론만)
    if (req.method === 'POST' && action === 'summary') {
      const b = await readBody(req);
      const st = loadState(dir);
      if (st.mode === 'solo') return json(res, 400, { error: '1:1 작업 방에는 정리할 결론이 없습니다.' });
      if (lockHolder(dir) || hasTask(dir)) return json(res, 400, { error: '진행 중인 일이 끝난 뒤에 정리할 수 있습니다.' });
      if (!docTarget(loadHistory(dir))) return json(res, 400, { error: '정리할 결론이 없습니다.' });
      if (b.writer && !st.members.some(m => m.id === b.writer)) return json(res, 400, { error: `참가자가 아닙니다: ${b.writer}` });
      let dest = null;
      if (b.dest) { try { dest = checkCwd(b.dest); } catch (e) { return json(res, 400, { error: e.message }); } }
      else if (st.cwd === dir || st.cwd.startsWith(ROOT + '/')) return json(res, 400, { error: '작업 폴더 없이 한 토론이라 저장할 폴더를 골라야 합니다.' });
      postTask(dir, { op: 'doc', writer: b.writer || null, dest });
      ensureRunner(id);
      return json(res, 200, { ok: true });
    }
    // 정리한 문서 보기. 기록에 남은 문서만 (아무 경로나 읽지 않게)
    const docOf = ts => loadHistory(dir).find(e => e.kind === 'doc' && e.ts === Number(ts));
    if (req.method === 'GET' && action === 'doc') {
      const d = docOf(url.searchParams.get('ts'));
      if (!d) return json(res, 404, { error: '문서가 없습니다.' });
      try { return json(res, 200, { name: d.name, path: tilde(d.path), text: readFileSync(d.path, 'utf8') }); }
      catch { return json(res, 404, { error: `파일이 없습니다. 옮겼거나 지웠습니다: ${tilde(d.path)}` }); }
    }
    // 이 문서로 작업: 정리한 참가자와 1:1 작업 방을 만들고 문서대로 하라고 보낸다.
    // 같은 폴더에서 토론했고 CLI가 세션을 가를 수 있으면(Claude) 토론 세션을 갈라서 이어 간다 → 문서에 없는 맥락까지 안고 작업한다.
    // 아니면 새 세션이 문서를 읽고 시작한다 (Claude 세션은 폴더별로 저장돼서 다른 폴더에서는 이어 갈 수 없다)
    if (req.method === 'POST' && action === 'work') {
      const b = await readBody(req);
      const d = docOf(b.ts);
      if (!d) return json(res, 404, { error: '문서가 없습니다.' });
      if (!existsSync(d.path)) return json(res, 400, { error: `파일이 없습니다. 옮겼거나 지웠습니다: ${tilde(d.path)}` });
      const st = loadState(dir);
      const src = st.members.find(m => m.id === d.id);
      const cli = src?.cli ?? d.cli ?? d.id.replace(/-\d+$/, '');
      if (!adapters[cli]) return json(res, 400, { error: `알 수 없는 참가자: ${cli}` });
      const title = `${d.title} 작업`;
      const nid = newRoomId(title);
      try { createRoom(dirOf(nid), { title, with: src?.model ? `${cli}:${src.model}` : cli, mode: 'solo', cwd: d.cwd }); }
      catch (e) { return json(res, 400, { error: e.message }); }
      const inherit = !!(src?.sessionId && adapters[cli].canFork && resolve(st.cwd) === resolve(d.cwd));
      const ns = loadState(dirOf(nid));
      ns.from = { room: id, doc: d.ts };
      if (inherit) Object.assign(ns.members[0], { sessionId: src.sessionId, fork: true });
      saveState(dirOf(nid), ns);
      postToInbox(dirOf(nid), `${relative(d.cwd, d.path)} 대로 작업해줘.`);
      ensureRunner(nid);
      return json(res, 201, { id: nid, inherit });
    }
    if (req.method === 'POST' && action === 'delete') {
      try { await trashRoom(id); return json(res, 200, { ok: true }); }
      catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && action === 'stop') {
      const pid = lockHolder(dir);
      if (pid) { process.kill(pid, 'SIGINT'); return json(res, 200, { ok: true }); }
      return json(res, 200, { ok: false });
    }
  }
  json(res, 404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => console.log(`ai-debate UI: http://localhost:${PORT}`));
