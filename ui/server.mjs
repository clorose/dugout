#!/usr/bin/env node
// ai-debate 웹 UI 서버. 의존성 없음.
//   node --watch ui/server.mjs [--port 4747]   (--watch: 서버 코드가 바뀌면 자동 재시작)
// 방 폴더(~/.ai-debate)를 읽어 목록을 보여주고, 메시지가 오면 토론 프로세스(debate.mjs --room)를 띄우며,
// 방의 변화를 SSE로 브라우저에 밀어준다. 대기 중인 방은 파일일 뿐이라 자원을 쓰지 않는다.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, renameSync, rmSync, existsSync, openSync, closeSync, watchFile, unwatchFile } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { adapters, BASE } from '../adapters/index.mjs';
import {
  ROOT, newRoomId, isRoom, loadState, saveState, createRoom, loadHistory, applyControl,
  postToInbox, postControl, hasInbox, lockHolder, acquireLock, releaseLock,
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
// 토론 프로세스가 끝나는 순간 들어온 메시지가 남지 않게 주기적으로 확인
setInterval(() => {
  for (const id of readdirSync(ROOT)) if (isRoom(dirOf(id)) && hasInbox(dirOf(id))) ensureRunner(id);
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
      members: st.members.map(m => ({ id: m.id, label: m.label })),
      last: last && { kind: last.kind, label: last.label, text: last.text, ts: last.ts },
      running: !!lockHolder(dir) && st.status === 'running',
      mtime: last?.ts ?? st.created ?? statSync(dir).mtimeMs,
    };
  }).sort((a, b) => b.mtime - a.mtime);
}

// 작업 폴더 고르기용: 최근에 쓴 폴더 + 프로젝트 폴더
// 프로젝트 = 홈의 번호 폴더(~/10_AI, ~/20_Dev …) 아래 3단계까지에서 .git, package.json 같은 표시가 있는 폴더.
// ~/20_Dev 바로 아래 폴더는 표시가 없어도 넣는다. AI_DEBATE_PROJECTS(쉼표 구분)로 찾을 곳을 바꿀 수 있다.
// 최근에 작업한 순서로 (폴더와 git 기록 중 늦은 수정 시각). 훑는 데 시간이 들어서 1분 캐시
const SCAN_ROOTS = process.env.AI_DEBATE_PROJECTS?.split(',').map(s => s.trim().replace(/^~/, homedir())).filter(Boolean)
  ?? readdirSync(homedir()).filter(n => /^\d\d_/.test(n)).map(n => join(homedir(), n));
const ALWAYS = join(homedir(), '20_Dev');
const MARKERS = ['.git', 'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'CLAUDE.md', 'AGENTS.md'];
const SKIP = new Set(['node_modules', 'venv', '.venv', '__pycache__', 'dist', 'build']);
const tilde = p => p.startsWith(homedir()) ? '~' + p.slice(homedir().length) : p;
const mtime = p => { try { return statSync(p).mtimeMs; } catch { return 0; } };
const activity = p => Math.max(mtime(p), mtime(join(p, '.git', 'index')));
const subdirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.') && !SKIP.has(d.name)).map(d => join(p, d.name)); } catch { return []; } };
const isProject = p => MARKERS.some(m => existsSync(join(p, m)));
function scanProjects() {
  const found = new Set(subdirs(ALWAYS));
  const walk = (p, depth) => { for (const d of subdirs(p)) { if (isProject(d)) found.add(d); else if (depth < 3) walk(d, depth + 1); } };
  for (const r of SCAN_ROOTS) walk(r, 1);
  return [...found].map(p => [p, activity(p)]).sort((a, b) => b[1] - a[1]).map(([p]) => p);
}
let projectCache = { at: 0, list: [] };
function listFolders() {
  // 작업 폴더 없이 만든 방은 방 폴더가 cwd라 최근 목록에서 뺀다
  const recent = [...new Set(listRooms().map(r => loadState(dirOf(r.id))?.cwd).filter(c => c && !c.startsWith(ROOT)))];
  if (Date.now() - projectCache.at > 60e3) projectCache = { at: Date.now(), list: scanProjects() };
  const projects = projectCache.list;
  return { recent: recent.map(tilde), projects: projects.filter(p => !recent.includes(p)).map(tilde) };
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
    const id = newRoomId(title);
    try {
      createRoom(dirOf(id), {
        title, with: BASE.join(','), first: b.first || null, maxRounds: b.maxRounds, lang: b.lang || null,
        // 작업 폴더를 안 고르면 방 폴더 (다른 방 기록을 읽지 않게)
        cwd: b.cwd?.trim() ? resolve(b.cwd.trim().replace(/^~/, homedir())) : dirOf(id),
      });
    } catch (e) { return json(res, 400, { error: e.message }); }
    if (text) { postToInbox(dirOf(id), text); ensureRunner(id); }
    return json(res, 201, { id });
  }

  const m = p.match(/^\/api\/rooms\/([^/]+)\/(events|message|stop|join|leave|delete|model)$/);
  if (m && safeId(decodeURIComponent(m[1]))) {
    const id = decodeURIComponent(m[1]); const action = m[2]; const dir = dirOf(id);
    if (!isRoom(dir)) return json(res, 404, { error: '방이 없습니다.' });

    if (action === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const files = [join(dir, 'history.jsonl'), join(dir, 'state.json')];
      const send = () => {
        const st = loadState(dir);
        res.write(`data: ${JSON.stringify({ state: publicState(st), history: loadHistory(dir), running: !!lockHolder(dir) && st?.status === 'running' })}\n\n`);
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
      if (!adapters[b.who]) return json(res, 400, { error: `알 수 없는 참가자: ${b.who}` });
      if (action === 'leave' && BASE.includes(b.who)) return json(res, 400, { error: '고정 멤버는 나갈 수 없습니다.' });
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
