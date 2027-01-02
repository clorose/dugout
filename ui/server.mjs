#!/usr/bin/env node
// lycao 웹 UI 서버.
//   node --watch ui/server.mjs [--port 4747]   (--watch: 서버 코드가 바뀌면 자동 재시작)
// 방 폴더(~/.dugout)를 읽어 목록을 보여주고, 메시지가 오면 토론 프로세스(debate.mjs --room)를 띄우며,
// 방의 변화를 SSE로 브라우저에 밀어준다. 대기 중인 방은 파일일 뿐이라 자원을 쓰지 않는다.

import '../lib/watch-env.mjs';
import '../lib/move-root.mjs'; // 데이터 폴더를 정하는 다른 모듈보다 먼저
import http from 'node:http';
import { homedir } from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { readFileSync, realpathSync, readdirSync, statSync, writeFileSync, mkdirSync, renameSync, rmSync, existsSync, watchFile, unwatchFile } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip, gzipSync, constants } from 'node:zlib';
import { commandsOf, forgetCommands } from '../lib/commands.mjs';
import { adapters, BASE } from '../adapters/index.mjs';
import {
  ROOT, newRoomId, isRoom, loadState, saveState, createRoom, loadHistory, appendHistory, applyControlIfIdle, markSeen, seenAt, INDEX,
  postToInbox, listInbox, takeInbox, slotInbox, moveInbox, groupInbox, isHeld, postControl, answerAsk, stopTask, hasInbox, lockHolder, isBusy, hasTask, postTask, docTarget, cliOf,
} from '../lib/room.mjs';
import { ensureRunner, sendNow, stopAndGo } from '../lib/runner.mjs';
import { roomCommand, pickedFiles, workerOf } from '../lib/engine.mjs';
import { asksOf, cancelAsk } from '../lib/ask.mjs';
import { openGroup, branchGroup } from '../lib/group.mjs';
import { reviewTarget, openReview } from '../lib/review.mjs';
import { openWorkspace, openOf } from '../lib/workspace.mjs';
import { withMail } from '../lib/mail.mjs';
import { mergeView, mergeFileDiff, writeTitle, openTree } from '../lib/merge.mjs';
import { makeWorktree, workDir, discardWorktree, idleWorktrees, dirtyCount, treeState, intoOf, mainOf } from '../lib/worktree.mjs';
import { counted, forget, gapOf, hasCommit, homeOf, topOf } from '../lib/branch.mjs';
import { pullRoom, pullView, setAutoPull } from '../lib/pull.mjs';
import { animalName } from '../lib/animal-name.mjs';
import { modelSettings, editModels } from '../lib/models.mjs';
import { planRoles, styleList, STYLES, DUTIES, cleanRole, kindOf } from '../lib/roles.mjs';
import { plan, dispatch } from '../lib/dispatch.mjs';
import { briefing, briefPlan } from '../lib/briefing.mjs';
import { headquarters } from '../lib/hq.mjs';
import { jobs, working, approve, dismiss } from '../lib/commander.mjs';
import { loadManager, saveManager, managerState, managerSettings, tickManager } from '../lib/manager.mjs';
import { blocked, fromHere } from '../lib/guard.mjs';
import { openCode, openFolder } from '../lib/open-ui.mjs';
import { noteStall } from '../lib/stall.mjs';
import { loadAliases, saveAlias } from '../lib/aliases.mjs';
import { indexedRooms, dashboard, searchRooms } from '../lib/dashboard.mjs';
import { addHqLog, forgetTalk, hqLog } from '../lib/hq-log.mjs';
import { numbers } from '../lib/numbers.mjs';
import { canCoach, catchUp, coachLeft, coaches, homeLeft, homeView, noteShown, openCoach, toMain } from '../lib/coach.mjs';
import { homeNow } from '../lib/home-folder.mjs';
import { dropFiles, homeFiles, keepFiles, showFile } from '../lib/home-files.mjs';
import { freeHome, keptText } from '../lib/tidy.mjs';
import { say, sayNow, take, slot, move, setGroup, setWhen, whenOf, passing, queueOf, heldOf, deliver } from '../lib/queue.mjs';
import { peerRooms, relayRoom, peerUpload } from '../lib/peer-rooms.mjs';
import { canCloud, cloudView, giveCloud } from '../lib/cloud-give.mjs';
import { watchView, watchedBy, giveWork, addWatch, removeWatch, checkWatches, hasWatches, watchedRooms, roomAnswer, tellRoom, waitsFromHq } from '../lib/watch.mjs';
import { findInRoom } from '../lib/room-find.mjs';
import { adopt, pastChats, earlier, markMoved } from '../lib/adopt.mjs';
import { rotOf, score } from '../lib/rot.mjs';
import { withAgents } from '../lib/subagents.mjs';
import { roomRing, ringOf, insideOf, fileOf, claudeCap } from '../lib/context.mjs';
import { orcaLinkOn, setOrcaLink, chatVisual } from '../lib/orca-chat.mjs';
import { sessionFile, liveSessions, collectSessions, sessionDetail, sessionHistory, sessionOfMark, keyToSession, closeSession, stopSession, stopSessionTask, setSessionOptions, hideSession, hiddenSessions, markSessionSeen, markSessionUnseen, CLIS } from '../lib/live.mjs';
import { openSessions } from '../lib/sessions.mjs';
import { syncArchive, listArchive, archivedTurns, removeArchived, setArchive, searchArchive } from '../lib/archive.mjs';
import { pastShown } from '../lib/past.mjs';
import { hasTmux, startSession } from '../lib/tmux.mjs';
import { hasPty, startPtySession } from '../lib/pty.mjs';
import { hasRelays, runRelays, wakeText, noteLanded, landedFor } from '../lib/relay.mjs';
import { dropMerge, mergeOrAsk, settleMerges } from '../lib/conflict.mjs';
import { watchPeer } from '../lib/peer-server.mjs';
import { allRunning, reposWithServers, serversOf, scriptsOf, addServer, removeServer, renameServer, startServer, stopServer, restartServer, serverLog, marks } from '../lib/servers.mjs';
import { ackLoad, loadNow, stopLoad, tickLoad } from '../lib/load.mjs';
import { projectOrder, moveProject, removeProject, removedProjects, withoutRemoved, addProject, projectPaths, resolveProjectPath } from '../lib/projects.mjs';
import { lite, markOf, sameUpTo } from '../lib/lite-history.mjs';
import { moveTrees } from '../lib/move-trees.mjs';
import { codeChanges, codeFind, codeFolder, codeFolders, codeList, codeRead, codeSave } from '../lib/code.mjs';
import { sweepTrees, sweptTrees, removeTree } from '../lib/tree-sweep.mjs';
import { codeSince, releaseOld } from '../lib/code-stamp.mjs';
import { compactIdle, packOf } from '../lib/idle-compact.mjs';
import { formatView, setFormat } from '../lib/commit-format.mjs';
import { setTag, setTagName, setTimes, setIgnored, timesOf, loadTags } from '../lib/tags.mjs';
import { setTitle, linkTitle, loadTitles } from '../lib/titles.mjs';
import { saveUpload, uploadPath, MAX_UPLOAD } from '../lib/uploads.mjs';
import { smallImage } from '../lib/small.mjs';
import { shownPath, shownHeaders, framed, isMedia, sendMedia, withLocalImages } from '../lib/visuals.mjs';
import { findFile, readFile as openedFile } from '../lib/files.mjs';
import { loadChangelog } from '../lib/changelog.mjs';
import { checkUpdate, codeReady, fetchCode, nextNotes, updateInfo, watchSource } from '../lib/update.mjs';
import { pushing } from '../lib/push.mjs';
import { checkSetup } from '../lib/setup.mjs';
import { fetchSkill, installSkill, listSkills, lookRepo, removeSkill, setSkill } from '../lib/skills.mjs';
import { aiVersions, autoUpdateAi, updateAi } from '../lib/ai-update.mjs';
import { usageNow } from '../lib/usage.mjs';
import { SUPPORTED_LOCALES, clearI18nCache, resolveLocale, saveLocalePref, withLocale, requestLocale, noteSeenLocale, tt } from '../lib/i18n.mjs';
import { purgeTrash, trashRoom, listTrash, restoreTrash, deleteTrash, emptyTrash, readTrash, viewTrash } from '../lib/trash.mjs';
import { createHash } from 'node:crypto';
import { tilde, untilde, groupRoots, rootsLocked, addRoot, removeRoot, initRoots, under, isDir, byName, subdirs, checkCwd, ASKS, SCAN_SKIP, makeFolder } from '../lib/folders.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[process.argv.indexOf('--port') + 1]) || 4747;
mkdirSync(ROOT, { recursive: true });

// ---------- 유틸 ----------
const safeId = id => /^[\p{L}\p{N}._-]+$/u.test(id) && !id.includes('..');
const dirOf = id => join(ROOT, id);
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
// 화면 파일: index.html, app.css, app/*.js, 문구(locales)
const uiFiles = () => ['index.html', 'app.css', ...readdirSync(join(here, 'app')).filter(f => f.endsWith('.js')).sort().map(f => `app/${f}`), ...SUPPORTED_LOCALES.map(l => `../locales/${l.code}.json`)].map(f => join(here, f));
// 화면 판: 화면 파일이 바뀌면 열린 탭이 알아서 새로고침한다 (바뀐 시각이 다를 때만 다시 읽는다). 문구만 바뀌면 서버가 다시 켜지지 않으므로 읽어 둔 문구도 여기서 버린다
let UI = { at: '', v: '' };
const uiVersion = () => { try { const fs = uiFiles(), at = fs.map(f => `${f}:${statSync(f).mtimeMs}`).join(); if (at !== UI.at) { clearI18nCache(); const h = createHash('sha1'); for (const f of fs) h.update(readFileSync(f)); UI = { at, v: h.digest('hex').slice(0, 12) }; } } catch {} return UI.v; };
const readBody = req => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const noFolder = (dir, st) => st.cwd === dir || st.cwd.startsWith(ROOT + '/') && !homeOf(st.cwd); // 방 폴더뿐이고 프로젝트가 없다. 채팅의 워크트리를 읽는 리뷰 토론은 아니다
const mailFace = id => { const m = /^[\w\p{L}\p{N}.-]+$/u.test(id) && isRoom(dirOf(id)) ? loadState(dirOf(id))?.members?.[0] : null; return m && { cli: cliOf(m), label: m.label }; }; // 주고받은 채팅의 얼굴 (lib/mail.mjs)
const publicState = st => st && (({ session, ...st }) => ({ ...st, members: st.members.map(({ sessionId, ...m }) => m) }))(st);
// 1:1 채널에서 뒤에서 도는 것과 서브에이전트 (lib/subagents.mjs)
const tasksFor = (dir, st) => { const m = st?.mode === 'solo' ? st.members?.[0] : null, l = st?.tasks ?? []; return m && cliOf(m) === 'claude' && lockHolder(dir) ? withAgents(fileOf('claude', st.session ?? m.sessionId, st.cwd), l, st.status === 'running') : l; };

// 토론 프로세스가 끝나는 순간 들어온 메시지·작업이 남지 않게 주기적으로 확인.
// 메시지·작업을 넣으면 최근 바뀐 방 표시(.index)가 남으니 그것만 본다 (전체 방을 훑지 않는다)
setInterval(() => {
  let ids = []; try { ids = readdirSync(INDEX); } catch {}
  for (const id of ids) if (isRoom(dirOf(id)) && (hasInbox(dirOf(id)) || hasTask(dirOf(id)))) ensureRunner(dirOf(id));
}, 2000);

// 세션의 대기열. sent = 보냈지만 AI가 아직 안 읽은 말 (waiting에도 나오면 한 번만)
const queueView = (id, d) => { const sent = d ? passing(id, d.turns?.items, d.working) : []; return { queue: queueOf(id), held: heldOf(id), when: whenOf(), watches: watchView(id), ...(d && { sent, waiting: (d.waiting ?? []).filter(w => !sent.includes(w)) }) }; };
// 컨텍스트 창: 안에 든 것과 Rot 지수. max = 화면이 아는 한 번에 담을 수 있는 크기
//   only=rot = 신호등이 쓸 지수만(안에 든 것은 읽지 않는다), used = 기록을 읽지 않는 AI가 쓴 양. 찬 정도로만 센다
async function contextOf(file, url) {
  const q = url.searchParams, max = Number(q.get('max')), used = Number(q.get('used')); if (used > 0 && max > 0) return { rot: score({ pct: Math.min(100, used / max * 100) }) };
  if (!file) return {};
  if (q.get('only') === 'rot') return { rot: await rotOf(file, max > 0 ? (ringOf(file)?.input ?? 0) / max * 100 : 0) };
  const n = ringOf(file)?.input ?? 0, [inside, rot] = await Promise.all([insideOf(file), rotOf(file, max > 0 ? n / max * 100 : 0)]);
  return { ...inside, rot };
}
// 때가 된 세션에 기다리던 말을 보낸다 (lib/queue.mjs)
setInterval(() => deliver().catch(() => {}), 2000);
// 쉬는 대화 압축: 캐시가 사라지기 전에 큰 대화를 줄여 둔다 (lib/idle-compact.mjs)
setInterval(compactIdle, 30_000);
// 자동 업데이트를 켜 둔 AI를 한 시간마다 확인한다 (lib/ai-update.mjs)
for (const go of [f => setTimeout(f, 60_000), f => setInterval(f, 3600_000)]) go(() => autoUpdateAi().catch(e => console.error(e.message)));
// 업데이트 전에 켜진 채 쉬는 채팅을 끝내, 다음 메시지부터 새 코드로 답하게 한다 (lib/code-stamp.mjs)
const newSince = codeSince(); let releasing = false;
const refreshOld = async () => { if (releasing) return; releasing = true; try { await releaseOld(newSince); } finally { releasing = false; } };
refreshOld(); setInterval(refreshOld, 30_000);
// 예전 자리에 있는 작업 폴더를 쉬는 채팅부터 옮긴다 (lib/move-trees.mjs)
let movingTrees = false;
const tidyTrees = async () => { if (movingTrees) return; movingTrees = true; try { await moveTrees(); } catch (e) { console.error(e.message); } finally { movingTrees = false; } };
setTimeout(tidyTrees, 5000); setInterval(tidyTrees, 60_000);
// 쓰지 않는 워크트리를 한 시간마다 치운다 (lib/tree-sweep.mjs)
const openFolders = async () => { const away = [], chats = [...indexedRooms(), ...await liveSessions(away), ...away]; return { chats, open: chats.map(x => x.at ?? x.project).filter(Boolean).map(untilde) }; };
let sweeping = false;
const sweep = async () => { if (sweeping) return; sweeping = true; try { const { chats, open } = await openFolders(), names = [...new Set(chats.map(x => x.projectName).filter(Boolean))], at = (await Promise.all(names.map(n => folderOf(n, chats).catch(() => null)))).filter(Boolean).map(untilde); await sweepTrees(at, { open }); } catch (e) { console.error(e.message); } finally { sweeping = false; } };
setTimeout(sweep, 60_000); setInterval(sweep, 3600e3);
// 지켜보기: 지켜보던 대화가 일을 마치면 지켜보는 대화에 알린다. 열린 세션과 채널 모두 (lib/watch.mjs)
let watching = false;
const tellTalk = async (id, t) => tellRoom(id, t) || say(id, t, { hold: true, keep: true });
// 화면의 버튼으로 거는 것. op가 없으면 다른 대화를 기다리고, give면 이 대화가 끝나면 넘긴다. task = 할 일 (빈 글이면 답만 보낸다)
function setWatch(id, b) {
  const task = typeof b.task === 'string' ? b.task.trim().slice(0, 4000) : null;
  if (b.op === 'remove') removeWatch(id, b.watch); else if (b.op === 'give') giveWork(id, b.subject, { title: b.title, to: b.to, task }); else addWatch(id, b.subject, { title: b.title, once: b.once !== false, task });
}
// AI가 이름으로 고를 수 있는 대화 (lib/relay.mjs). 다른 기기의 세션은 뺀다
const talksNow = async () => [
  ...indexedRooms().filter(r => r.archived !== 'tag' && r.mode !== 'group').map(r => ({ id: r.id, title: r.title, project: r.projectName, cwd: loadState(dirOf(r.id))?.cwd, ai: r.members.map(m => m.label).join(', '), at: r.mtime, working: r.status === 'working', canTell: r.mode === 'solo' && !r.closed })),
  ...(await collectSessions({ peers: false })).filter(s => s.source !== 'remote').map(s => ({ id: s.id, title: s.title, project: s.projectName, cwd: s.project, ai: s.agent, at: s.reply?.ts ?? s.since, working: s.status === 'working', canTell: s.canReply !== false })),
];
let settling = false;
setInterval(async () => { if (settling) return; settling = true; try { await settleMerges(); } catch (e) { console.error(e.message); } finally { settling = false; } }, 3000);
setInterval(async () => { if (watching) return; watching = true; try {
  if (hasRelays()) await runRelays({ talks: talksNow, back: tellTalk, say: tellTalk });
  if (hasWatches()) await checkWatches([...await collectSessions(), ...watchedRooms()], { detail: async id => roomAnswer(id) ?? sessionDetail(id), say: tellTalk, ask: wakeText, over: landedFor });
} catch (e) { console.error(e.message); } finally { watching = false; } }, 3000);
// 자율 감독 루프 (lib/manager.mjs): 사용자가 켠 경우에만 15초마다 허들 대화를 점검·실행한다
// mgrError = 점검이 안 되고 있는 까닭. 화면이 감독 옆에 빨갛게 보인다. 앞의 점검이 1분 넘게 안 끝나는 것도 고장이다 (시계로 재지 않는다. 맥이 잠들었다 깨면 고장이 아닌데도 1분이 지나 있다)
let managing = false, mgrStuck = 0, mgrError = null, mgrSoon = null;
async function buildHqRows() {
  const off = new Set(removedProjects()), [sessions, servers] = (await Promise.all([liveSessions(), allRunning()])).map(l => withoutRemoved(l, off));
  const rooms = withoutRemoved(indexedRooms(), off), d = dashboard(rooms, sessions);
  const active = new Set([...d.waiting, ...d.merge, ...d.working, ...d.recent, ...d.archived, ...sessions].map(x => x.projectName).concat(servers.map(s => s.project)).filter(Boolean));
  const order = await projectOrder(active);
  return headquarters({ rooms, sessions, servers, order });
}
async function runManager() {
  if (!loadManager().enabled) { mgrError = null; return; }
  if (managing) { if (++mgrStuck >= 4) mgrError = tt('mgr.stuck'); return; }
  managing = true;
  try { tickManager({ hqRows: await buildHqRows() }); mgrError = null; } catch (e) { mgrError = e.message; console.error(e.message); } finally { managing = false; mgrStuck = 0; }
}
setInterval(runManager, 15_000);
// 채팅의 AI가 이 컴퓨터에서 소리를 내거나 CPU를 많이 쓰는지 본다 (lib/load.mjs). 채널이면 그 채널, 아니면 프로세스에 남은 Claude 세션 표시로 대화를 찾는다
const loadOwner = new Map(); setInterval(() => loadOwner.clear(), 600e3);
const roomTitle = id => { const r = indexedRooms().find(r => r.id === id); return r && { id, title: r.title }; };
async function loadChat({ room, pid }) {
  if (room) return roomTitle(room) ?? { id: room, title: loadState(dirOf(room))?.title ?? room };
  if (loadOwner.has(pid)) return loadOwner.get(pid);
  const mark = (await marks([pid])).get(pid); let x = null;
  if (mark?.claude) { const r = indexedRooms().find(r => loadState(dirOf(r.id))?.members?.some(m => m.sessionId === mark.claude)), s = r ?? sessionOfMark(mark, await collectSessions({ peers: false }), new Set(openSessions().map(s => s.id))); x = s ? { id: s.id, title: s.title } : null; }
  loadOwner.set(pid, x); return x;
}
setInterval(() => tickLoad({ chatOf: loadChat }).catch(e => console.error(e.message)), 3000);

// 삭제한 방은 휴지통(~/.lycao/.trash)으로 옮기고 30일 뒤 지운다. 꺼내서 복구하거나 영구 삭제할 수 있다 (lib/trash.mjs)
purgeTrash();
setInterval(purgeTrash, 3600e3);
// 지난 대화 저장 (켰을 때만). 늘어난 만큼만 읽는다
setTimeout(syncArchive, 3000); setInterval(syncArchive, 60_000);

// ---------- 작업 폴더 ----------
// 묶음 = 등록한 프로젝트 폴더(lib/folders.mjs의 groupRoots). 묶음 바로 아래 폴더를 요청할 때마다 읽어서 가나다순으로 준다 (캐시 없음).
// deep = 더 안쪽에 있는 저장소 (이름으로 거를 때 같이 찾는다)
initRoots();
// 즐겨찾기·숨긴 폴더·숨긴 묶음은 ~/.dugout/folders.json (서버에 있어서 어느 기기에서 열어도 같다). 경로는 ~/… 꼴로 저장
// kids = 안으로 들어갈 하위 폴더가 있는지 (› 표시용)
const folderInfo = p => ASKS.has(p) ? { path: tilde(p), name: p.split('/').pop(), git: false, guide: null, kids: true } : ({ path: tilde(p), name: p.split('/').pop(), git: existsSync(join(p, '.git')), guide: ['CLAUDE.md', 'AGENTS.md'].find(f => existsSync(join(p, f))) ?? null, kids: subdirs(p).length > 0 });

let finding = false; // Finder 창은 한 번에 하나만 띄운다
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
  // (전체 방이 아니라 최근에 바뀐 방에서만 고른다)
  const recent = [];
  for (const r of indexedRooms()) {
    const cwd = r.project && untilde(r.project);
    if (cwd && isDir(cwd) && !recent.some(x => x.path === tilde(cwd))) recent.push({ ...folderInfo(cwd), at: r.mtime });
  }
  const prefs = loadPrefs();
  const groups = groupRoots().filter(isDir).map(r => ({ path: tilde(r), name: r.split('/').pop(), ...(({ top, deep }) => ({ folders: top.map(folderInfo), deep: deep.map(folderInfo) }))(under(r)) })).sort((a, b) => byName(a.name, b.name));
  const favorites = prefs.favorites.map(untilde).filter(isDir).map(folderInfo);
  // prefs.favorites(경로 문자열)가 폴더 정보를 덮어쓰지 않게 prefs를 먼저 펼친다
  return { ...prefs, locked: rootsLocked(), groups, recent: recent.slice(0, 5), favorites };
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
// 참가자별 고를 수 있는 모델 (CLI 호출이 느려서 10분 캐시)
const modelCache = new Map();
async function listModels(ad) {
  const c = modelCache.get(ad.name);
  if (c && Date.now() - c.at < 600e3) return c.list;
  let list = [];
  try { list = await ad.models?.() ?? []; } catch {}
  if (list.length) modelCache.set(ad.name, { at: Date.now(), list }); // 로그인 전의 빈 목록을 붙들지 않는다
  return list;
}

// 그 명령이 PATH에 있는지 (띄울 수 있는 CLI만 보여 준다)
const onPath = cmd => new Promise(r => execFile('/bin/sh', ['-c', `command -v ${cmd}`], err => r(!err)));
// 서버마다 그걸 켠 대화를 붙인다 (닫힌 대화면 owner가 null)
function withOwner(servers, sessions) {
  const open = servers.some(s => s.mark) ? new Set(openSessions().map(s => s.id)) : null;
  return servers.map(({ mark, ...s }) => { const x = sessionOfMark(mark, sessions, open); return { ...s, owner: x && { id: x.id, title: x.title } }; });
}
// 프로젝트의 폴더: 등록한 경로, 없으면 그 프로젝트에서 한 대화의 폴더
const folderOf = async (name, chats) => name ? await resolveProjectPath(name) ?? chats.find(x => x.projectName === name && x.project)?.project : null;
// ---------- 라우팅 ----------
// 요청 하나에서 난 예외로 서버 전체가 꺼지지 않게 한다 (잘못 인코딩된 주소 등)
// 요청마다 그 화면의 언어로 답한다 (오류 글, 서버가 지어 주는 이름)
let writing = 0; // 처리 중인 부탁(GET이 아닌 것)의 수
const server = http.createServer((req, res) => withLocale(requestLocale(String(req.headers['accept-language'] ?? '')), () => handle(req, res).catch(e => {
  console.error(e);
  if (!res.headersSent) json(res, 400, { error: tt('err.badRequest') }); else res.end();
})));
// 글(화면 파일, 문구, JSON)은 압축해서 보낸다. 폰에서 밖의 신호로 열 때 기다리는 시간이 줄어든다. 그림은 이미 압축돼 있어 그대로 보낸다
function squeeze(req, res) {
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) return;
  const head = res.writeHead, end = res.end; let held = null;
  res.writeHead = (code, h = {}) => { if (/^(text\/(html|css|javascript)|application\/json)/.test(h['content-type'] ?? '') && !h['content-length'] && !h['content-encoding']) held = [code, h]; else head.call(res, code, h); return res; };
  res.end = (body, ...a) => {
    if (!held) return end.call(res, body, ...a);
    const [code, h] = held, b = Buffer.from(body ?? ''), z = b.length > 1400 ? gzipSync(b, { level: 4 }) : null; held = null;
    head.call(res, code, z ? { ...h, 'content-encoding': 'gzip', vary: 'accept-encoding' } : h); return end.call(res, z ?? b);
  };
}
async function handle(req, res) {
  squeeze(req, res);
  const no = blocked(req);
  if (no) return json(res, 403, { error: no });
  if (req.method !== 'GET') { writing++; res.once('close', () => writing--); }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') {
    // 다른 페이지가 이 화면을 투명하게 깔아 놓고 누르게 하지 못하게 한다. 답에 띄운 HTML(lib/visuals.mjs)이 스스로 인터넷 주소로 옮겨 가는 것도 막는다
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "frame-ancestors 'none'; frame-src 'self'", 'x-frame-options': 'DENY' });
    return res.end(readFileSync(join(here, 'index.html')));
  }
  const part = p.match(/^\/(app\.css|app\/[a-z]+\.js)$/);
  if (req.method === 'GET' && part) {
    const f = join(here, part[1]);
    if (!existsSync(f)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': `text/${f.endsWith('.css') ? 'css' : 'javascript'}; charset=utf-8`, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }); return res.end(readFileSync(f));
  }
  const face = p.match(/^\/avatars\/([a-z]+)\.png$/);
  if (req.method === 'GET' && face) {
    const f = join(here, '..', 'discord', 'avatars', `${face[1]}.png`);
    if (!existsSync(f)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' }); return res.end(readFileSync(f));
  }
  if (req.method === 'GET' && (p === '/vendor/sortable.min.js' || p === '/vendor/highlight.min.js')) { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=86400' }); return res.end(readFileSync(join(here, p.slice(1)))); }
  if (req.method === 'GET' && p === '/api/adapters') return json(res, 200, Object.values(adapters).map(a => ({ id: a.name, label: a.label, base: BASE.includes(a.name), model: a.defaultModel?.startsWith('latest:') ? tt('common.latestAuto') : (a.defaultModel ?? null), latest: !!a.defaultModel?.startsWith('latest:'), usual: a.usual?.() ?? null, effort: !!a.canEffort, perms: a.perms ?? [], pack: packOf(a.name), live: !!a.live }))); // latest면 화면이 고른 언어로 다시 쓴다 (목록은 처음 한 번만 받아 가므로)
  if (req.method === 'GET' && p === '/api/setup') return json(res, 200, await checkSetup());
  // 스킬 (lib/skills.mjs). GET = 목록, POST { op: set | remove | look | get | put } → 바뀐 목록과 결과
  if (req.method === 'GET' && p === '/api/skills') return json(res, 200, { skills: listSkills() });
  if (req.method === 'POST' && p === '/api/skills') {
    const b = await readBody(req) ?? {}, more = {};
    try {
      if (b.op === 'set') setSkill({ name: b.name, ai: b.ai, on: b.on === true }); else if (b.op === 'remove') removeSkill(b.name);
      else if (b.op === 'look') { const r = await lookRepo(b.url); Object.assign(more, { repo: r.repo, list: r.skills }); } else if (b.op === 'get') more.got = await fetchSkill({ repo: b.repo, skill: b.skill, update: b.update });
      else if (b.op === 'put') more.name = installSkill({ token: b.token, ais: b.ais }); else return json(res, 400, { error: 'op' });
      if (['set', 'remove', 'put'].includes(b.op)) forgetCommands(); return json(res, 200, { skills: listSkills(), ...more });
    } catch (e) { return json(res, 400, { error: e.message, skills: listSkills() }); }
  }
  // AI CLI의 버전과 업데이트 (lib/ai-update.mjs). look=0이면 새 버전이 있는지 밖에 묻지 않는다
  if (req.method === 'GET' && p === '/api/ai-update') return json(res, 200, await aiVersions({ look: url.searchParams.get('look') !== '0', force: url.searchParams.get('force') === '1' }));
  if (req.method === 'POST' && p === '/api/ai-update') { try { updateAi((await readBody(req))?.id); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
  if (req.method === 'GET' && p === '/api/usage') return json(res, 200, await usageNow({ fresh: url.searchParams.get('fresh') === '1' })); // 구독 한도. 설정의 내 모델이나 채팅의 사용량 칸을 볼 때만 부른다
  // 내 모델과 기능별 모델 (lib/models.mjs). CLI가 가진 모델 목록은 /api/models/<cli>
  if (req.method === 'GET' && p === '/api/models') return json(res, 200, modelSettings());
  if (req.method === 'POST' && p === '/api/models') {
    const b = await readBody(req);
    try { return json(res, 200, editModels(b)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'GET' && p === '/api/changelog') { const cl = loadChangelog({ locale: url.searchParams.get('lang') ?? 'ko', dir: url.searchParams.get('next') === '1' ? nextNotes() : undefined }); return json(res, 200, { version: cl.version, releases: cl.releases }); }
  // 새 버전 확인 (lib/update.mjs). GET은 어떻게 깔았는지만, POST는 npm에 묻는다
  if (req.method === 'GET' && p === '/api/update') return json(res, 200, updateInfo());
  if (req.method === 'POST' && p === '/api/update') { const b = await readBody(req); return json(res, 200, b.install === true ? await fetchCode() : await checkUpdate({ force: b.force === true })); }
  // 다국어(i18n) 사전 및 언어 설정 (lib/i18n.mjs)
  if (req.method === 'GET' && p === '/api/i18n') {
    uiVersion(); // 바뀐 문구가 있으면 새로 읽게
    const r = resolveLocale({ queryLang: url.searchParams.get('lang') ?? '', acceptLanguage: String(req.headers['accept-language'] ?? ''), envLang: process.env.LC_ALL || process.env.LANG || '' });
    noteSeenLocale(r.locale);
    return json(res, 200, { locale: r.locale, pref: r.pref, supported: r.supported, messages: r.messages, fallback: r.fallback });
  }
  if (req.method === 'POST' && p === '/api/i18n') {
    const b = await readBody(req);
    try {
      saveLocalePref(String(b?.locale ?? ''));
      const r = resolveLocale({ acceptLanguage: String(req.headers['accept-language'] ?? ''), envLang: process.env.LC_ALL || process.env.LANG || '' });
      noteSeenLocale(r.locale);
      return json(res, 200, { locale: r.locale, pref: r.pref, supported: r.supported, messages: r.messages, fallback: r.fallback });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 휴지통 (~/.lycao/.trash/) 조회 · 복구 · 영구 삭제 · 비우기
  if (req.method === 'GET' && p === '/api/trash') return json(res, 200, { items: listTrash() });
  if (req.method === 'DELETE' && p === '/api/trash') {
    try { return json(res, 200, emptyTrash()); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  const tm = p.match(/^\/api\/trash\/([^/]+)(?:\/(restore|file))?$/);
  if (tm) {
    const id = decodeURIComponent(tm[1]), act = tm[2];
    try {
      if (req.method === 'GET' && !act) return json(res, 200, viewTrash(id, { q: url.searchParams.get('q') ?? '', page: Number(url.searchParams.get('page')) }));
      if (req.method === 'GET' && act === 'file') return sendFile(req, res, url, { read: (path, from) => readTrash(id, path, from) });
      if (req.method === 'POST' && act === 'restore') return json(res, 200, restoreTrash(id));
      if (req.method === 'DELETE' && !act) return json(res, 200, deleteTrash(id));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // Claude Code 묶음: Orca가 켜져 있으면 Orca의 채팅·터미널(답장 가능), 아니면 ~/.claude/sessions(보기만)
  // 열린 세션 = Orca 채팅·터미널 + tmux 칸 + 그 밖의 Claude Code 세션 (lib/live.mjs)
  if (req.method === 'GET' && p === '/api/dashboard') {
    // 삭제한 프로젝트는 처음부터 뺀다 → 왼쪽 메뉴·입력 대기·허들 어디에도 안 보인다
    const off = new Set(removedProjects()), away = [], [sessions, servers] = (await Promise.all([liveSessions(away), allRunning()])).map(l => withoutRemoved(l, off));
    const hidden = new Set(hiddenSessions()), rooms = withoutRemoved([...indexedRooms({ quick: true }), ...(await peerRooms()).filter(r => !hidden.has(r.id) || !away.push(r))], off).sort((a, b) => b.mtime - a.mtime), d = dashboard(rooms, sessions);
    for (const r of rooms) if (r.landed) noteLanded(r.id); // 다른 곳에서 합친 채팅은 물음을 거둔다
    const active = new Set([...d.waiting, ...d.merge, ...d.working, ...d.recent, ...d.archived, ...sessions].map(x => x.projectName).concat(servers.map(s => s.project)).filter(Boolean));
    const order = await projectOrder(active);
    for (const x of [...d.waiting, ...d.merge, ...d.working, ...d.recent, ...sessions]) if (x.source !== 'peer' && x.source !== 'remote' && !x.host) { const g = gapOf(untilde(x.at ?? x.project ?? '')); for (const k of ['behind', 'ahead']) if (g?.[k]) x[k] = { n: g[k], base: g.base }; if (x.pullStuck && hasCommit(untilde(x.at ?? x.project ?? ''), x.pullStuck) !== false) delete x.pullStuck; } // 채팅 줄의 'n커밋 뒤'와 'main에 없는 커밋 n개'
    // 숨긴 채팅의 워크트리는 워크트리 탭에 안 나오므로 거기 남은 것을 그 줄에 적는다. 원래 폴더의 것은 코치 줄의 '정리'에 나온다
    for (const x of away) if (!['peer', 'remote'].includes(x.source) && !x.host && x.project) { const at = untilde(x.project), t = topOf(at); if (t?.tree) { const files = dirtyCount(t.top), g = gapOf(at); if (files || g?.ahead) x.left = { files, commits: g?.ahead ?? 0, base: g?.base }; } }
    return json(res, 200, { ...d, hidden: withoutRemoved(away, off), coaches: coaches(), servers: withOwner(servers, sessions), order, projectPaths: projectPaths(), hq: headquarters({ rooms, sessions, servers, order }), nos: Object.fromEntries(numbers()), waits: waitsFromHq(), hqLog: hqLog(), removed: [...off], tagNames: loadTags().names, times: timesOf(), ignored: loadTags().ignored, jobs: jobs(), load: loadNow(), manager: { ...managerState(), error: mgrError }, ui: uiVersion(), code: codeReady(), appVersion: loadChangelog().version });
  }
  // AI가 낸 소리·과부하: 끄거나({ stop }) 끝난 일을 확인한 것으로 적는다({ ok })
  if (req.method === 'POST' && p === '/api/load') {
    const b = await readBody(req); if (b.stop) return await stopLoad(String(b.stop)) ? json(res, 200, { ok: true }) : json(res, 409, { error: tt('err.loadGone') });
    ackLoad(); return json(res, 200, { ok: true });
  }
  // 맥 앱에서 글자가 늦게 나온 순간 (lib/stall.mjs)
  if (req.method === 'POST' && p === '/api/stall') return noteStall(await readBody(req)) ? json(res, 200, { ok: true }) : json(res, 400, { error: tt('err.badRequest') });
  // 붙여넣은 이미지 저장 → { path }. 본문은 그림 그대로, 종류는 content-type
  if (req.method === 'POST' && p === '/api/upload') {
    const chunks = []; let n = 0, over = false;
    for await (const c of req) { n += c.length; if (n > MAX_UPLOAD) { over = true; break; } chunks.push(c); }
    if (over) return json(res, 413, { error: tt('err.uploadTooBig') });
    try { return json(res, 200, { path: saveUpload(Buffer.concat(chunks), req.headers['content-type']) }); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'GET' && p.startsWith('/api/upload/')) {
    const name = decodeURIComponent(p.slice(12)), f = uploadPath(name), far = f ? null : await peerUpload(name); if (!f && !far) return json(res, 404, { error: tt('err.noImage') });
    const type = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[name.split('.').pop()];
    const less = await smallImage(f, url.searchParams.get('small'));
    res.writeHead(200, { 'content-type': less?.type ?? type, 'cache-control': 'max-age=86400', 'x-content-type-options': 'nosniff' }); return res.end(less?.buf ?? far ?? readFileSync(f));
  }
  // 태그 달기·떼기 (회색 = 보관). { id, color: 'red'… | null }
  if (req.method === 'POST' && p === '/api/tag') {
    const b = await readBody(req);
    try { setTag(String(b?.id ?? ''), b?.color ?? null); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트 추가·경로 확인 (사용자가 +로 고른 프로젝트만 깔끔하게 추가)
  if (req.method === 'POST' && p === '/api/projects/add') {
    const b = await readBody(req);
    try { return json(res, 200, addProject(checkCwd(b?.cwd ?? ''))); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'GET' && p === '/api/projects/path') {
    const name = url.searchParams.get('name') ?? '';
    return json(res, 200, { path: name ? await resolveProjectPath(name) : null });
  }
  // 프로젝트의 코치 (lib/coach.mjs). 처음 열면 방을 만들고 AI는 부르지 않는다. { name } → { id }
  if (req.method === 'POST' && p === '/api/projects/coach') {
    const name = String((await readBody(req))?.name ?? '');
    try { return json(res, 200, { id: openCoach(name, await folderOf(name, [...indexedRooms(), ...await liveSessions()])) }); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트의 원래 폴더를 늘 main으로 (lib/home-folder.mjs). GET = 누르기 전에 보여 줄 것, POST { name, do: 'main' | 'pull', tell }
  if (p === '/api/projects/home' && (req.method === 'GET' || req.method === 'POST')) {
    const b = req.method === 'POST' ? await readBody(req) : null, name = String((b ? b.name : url.searchParams.get('name')) ?? '');
    try {
      const at = await folderOf(name, [...indexedRooms(), ...await liveSessions()]); if (!at) throw new Error(tt('coach.noFolder', { project: name }));
      if (!b) return json(res, 200, await homeView(at));
      if (b.do === 'pull') return json(res, 200, catchUp(at));
      if (b.do !== 'main') return json(res, 400, { error: tt('err.badRequest') });
      return json(res, 200, await toMain(at, { tell: b.tell === true, say: (id, t) => say(id, t, { hold: true, keep: true }) }));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 원래 폴더의 커밋 안 한 파일 (lib/home-files.mjs). GET = 목록, file을 주면 그 파일의 내용. POST { name, do: 'keep' | 'drop', files, title }
  if (p === '/api/projects/files' && (req.method === 'GET' || req.method === 'POST')) {
    const b = req.method === 'POST' ? await readBody(req) : null, q = k => url.searchParams.get(k), name = String((b ? b.name : q('name')) ?? '');
    try {
      const found = await folderOf(name, [...indexedRooms(), ...await liveSessions()]); if (!found) throw new Error(tt('coach.noFolder', { project: name })); const at = untilde(found);
      if (!b) return json(res, 200, q('file') ? showFile(at, q('file')) : { files: homeFiles(at), branch: (await homeNow(at))?.branch });
      if (!['keep', 'drop'].includes(b.do) || !Array.isArray(b.files)) return json(res, 400, { error: tt('err.badRequest') });
      const want = new Set(b.files), picks = homeFiles(at).filter(x => want.has(x.file)), title = String(b.title ?? '').split('\n')[0].trim().slice(0, 200); if (picks.length < want.size) throw new Error(tt('tidy.changed'));
      if (b.do === 'keep' && !title) throw new Error(tt('merge.needTitle'));
      await freeHome(at); if (b.do === 'drop') return json(res, 200, dropFiles(at, picks));
      const r = await keepFiles(at, title, picks); return json(res, 200, { ...r, ...((r.secret.length || !r.n) && { note: keptText(r) }) });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트의 원래 폴더를 이 컴퓨터의 파일 관리자로 연다. { name }. 경로는 받지 않는다
  if (req.method === 'POST' && p === '/api/projects/open') {
    const name = String((await readBody(req))?.name ?? '');
    try {
      if (!fromHere(req)) throw new Error(tt('err.openHere'));
      const at = await folderOf(name, [...indexedRooms(), ...await liveSessions()]); if (!at) throw new Error(tt('coach.noFolder', { project: name }));
      await openFolder(untilde(at)); return json(res, 200, { ok: true });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 이 프로젝트에서 열린 채팅이 없는 워크트리 (보기만). 프로젝트 화면이 열 때와 30초마다 부른다
  if (req.method === 'GET' && p === '/api/projects/worktrees') {
    const name = url.searchParams.get('name') ?? '', away = [], chats = [...indexedRooms(), ...await liveSessions(away), ...away]; // 숨긴 채팅도 열려 있다
    const at = await folderOf(name, chats);
    return json(res, 200, { home: at ? await homeLeft(at) : null, worktrees: at ? (await idleWorktrees(untilde(at), chats.map(x => x.at ?? x.project).filter(Boolean).map(untilde))).map(w => ({ ...w, path: tilde(w.path) })) : [], swept: at ? sweptTrees(mainOf(untilde(at))).map(x => ({ branch: x.branch ?? x.head, at: x.at })) : [] });
  }
  // 프로젝트의 코드 탭 (lib/code.mjs). GET name = 폴더들, +dir = 그 폴더의 파일 목록, +file = 그 파일(raw=1이면 그림 자체, had = 화면이 가진 것의 hash). POST { name, dir, file, text, base, hash } = 저장
  if (p === '/api/projects/code' && (req.method === 'GET' || req.method === 'POST')) {
    const b = req.method === 'POST' ? await readBody(req) : null, q = k => String((b ? b[k] : url.searchParams.get(k)) ?? '');
    try {
      const away = [], chats = [...indexedRooms(), ...await liveSessions(away), ...away], found = await folderOf(q('name'), chats); if (!found) throw new Error(tt('coach.noFolder', { project: q('name') }));
      const at = untilde(found);
      if (!b && !q('dir')) { const real = x => { try { return realpathSync(untilde(x)); } catch { return null; } }, used = chats.map(x => ({ id: x.id, title: x.title, at: real(x.at ?? x.project ?? '') })).filter(x => x.at && x.title); return json(res, 200, { folders: (await codeFolders(at)).map(w => { const r = real(w.path); return { ...w, path: tilde(w.path), chats: w.home ? [] : used.filter(x => x.at === r || x.at.startsWith(r + '/')).map(({ id, title }) => ({ id, title })) }; }) }); }
      const w = await codeFolder(at, untilde(q('dir')));
      if (b) return json(res, 200, await codeSave(w, b.file, b));
      const ac = new AbortController(); res.on('close', () => ac.abort()); // 화면이 그만두면 git도 끈다
      if (q('find')) { // 한 줄에 하나씩, 찾는 대로 보낸다
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' }); await codeFind(w, q('find'), x => { if (!res.destroyed) res.write(`${JSON.stringify(x)}\n`); }, { only: q('only') === '1', signal: ac.signal }).catch(() => {}); return res.end();
      }
      if (q('changes')) return json(res, 200, await codeChanges(w, { signal: ac.signal }));
      if (!q('file')) return json(res, 200, { lists: Object.fromEntries(await Promise.all(url.searchParams.getAll('at').slice(0, 50).map(async d => [d, await codeList(w, d).catch(e => ({ error: e.message }))]))) });
      const f = await codeRead(w, q('file'), q('had'));
      if (q('raw') === '1') { if (f.kind !== 'image') return json(res, 404, { error: tt('err.noImage') }); res.writeHead(200, { ...shownHeaders(`x.${f.ext}`), 'cache-control': 'no-cache' }); return res.end(f.buf); }
      const { buf, ...o } = f; return json(res, 200, o);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'POST' && p === '/api/projects/worktrees/remove') {
    try {
      const b = await readBody(req), { chats, open } = await openFolders(), at = await folderOf(String(b?.name ?? ''), chats); if (!at) throw new Error(tt('coach.noFolder', { project: String(b?.name ?? '') }));
      return json(res, 200, await removeTree(untilde(at), untilde(String(b.path ?? '')), open));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트 삭제·되살리기 (lycao에서만 뺀다. 폴더는 그대로). { name, on: true | false }
  if (req.method === 'POST' && p === '/api/projects/remove') {
    const b = await readBody(req);
    try { return json(res, 200, removeProject(b?.name, b?.on !== false)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 목록을 나누는 시간. { read?: 분, stale?: 시간, auto?: 일 } (0 = 하지 않음)
  if (req.method === 'POST' && p === '/api/times') {
    const b = await readBody(req);
    try { return json(res, 200, setTimes(b)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 커밋 형식. { mode: 'off' | 'file' | 'text', path?, text? } (lib/commit-format.mjs)
  if (req.method === 'GET' && p === '/api/commit-format') return json(res, 200, formatView());
  if (req.method === 'POST' && p === '/api/commit-format') {
    const b = await readBody(req);
    try { return json(res, 200, setFormat(b)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 브리핑에서 무시하기·되돌리기. { id, title | project, on }
  if (req.method === 'POST' && p === '/api/ignore') {
    const b = await readBody(req);
    try { return json(res, 200, setIgnored({ ...b, on: b?.on !== false })); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 태그 이름 바꾸기. { color, name } (빈 이름 = 색 이름으로 되돌리기)
  if (req.method === 'POST' && p === '/api/tag-name') {
    const b = await readBody(req);
    try { setTagName(String(b?.color ?? ''), String(b?.name ?? '')); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트 옮기기: 전체 순서가 아니라 "이것을 저것 앞으로"만 받는다 (PC와 폰이 서로의 순서를 덮어쓰지 않게)
  if (req.method === 'POST' && p === '/api/projects/move') {
    const b = await readBody(req);
    try { return json(res, 200, moveProject(b.name, b.before ?? null, Array.isArray(b.shown) ? b.shown : [])); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 레포의 개발 서버 (lib/servers.mjs). 브라우저는 명령을 보내지 못하고, 찾은 서버 중에서 고르기만 한다
  if (req.method === 'GET' && p === '/api/repos') return json(res, 200, { repos: await reposWithServers() });
  // 로그 주소는 output이다. log?id=…는 브라우저의 광고 차단기가 막는다
  const pm = p.match(/^\/api\/repos\/([^/]+)\/servers(?:\/(start|stop|restart|output|scripts|add|remove|rename))?$/);
  if (pm) {
    const name = decodeURIComponent(pm[1]), act = pm[2];
    try {
      if (req.method === 'GET' && !act) return json(res, 200, { servers: withOwner(await serversOf(name), await liveSessions()) });
      if (req.method === 'GET' && act === 'output') { const text = await serverLog(name, url.searchParams.get('id')); return text == null ? json(res, 404, { error: tt('err.noLog') }) : json(res, 200, { text }); }
      if (req.method === 'GET' && act === 'scripts') return json(res, 200, { scripts: await scriptsOf(name) });
      if (req.method === 'POST' && act === 'add') return json(res, 200, await addServer(name, (await readBody(req)).key));
      if (req.method === 'POST' && act === 'remove') return json(res, 200, await removeServer(name, (await readBody(req)).key));
      if (req.method === 'POST' && act === 'rename') { const b = await readBody(req); return json(res, 200, await renameServer(name, b.key, b.label)); }
      if (req.method === 'POST' && act === 'start') return json(res, 200, await startServer(name, (await readBody(req)).key));
      if (req.method === 'POST' && act === 'stop') return json(res, 200, await stopServer(name, (await readBody(req)).id));
      if (req.method === 'POST' && act === 'restart') return json(res, 200, await restartServer(name, (await readBody(req)).id));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 대화형 세션 띄우기: lycao가 직접 터미널을 연다 (lib/pty.mjs). node-pty를 못 읽는 기기면 tmux로. 띄울 수 있는 CLI 목록은 설치된 것만
  if (req.method === 'GET' && p === '/api/sessions/clis') {
    if (!hasPty() && !await hasTmux()) return json(res, 200, { tmux: false, clis: [] });
    const clis = await Promise.all(Object.entries(CLIS).map(async ([id, c]) => (await onPath(c.cmd[0])) ? { id, label: c.label, firstArg: c.firstArg } : null));
    return json(res, 200, { tmux: true, clis: clis.filter(Boolean) });
  }
  if (req.method === 'POST' && p === '/api/sessions') {
    const b = await readBody(req);
    try { const o = { cli: b.cli, cwd: checkCwd(b.cwd ?? ''), text: b.text }; return json(res, 201, hasPty() ? await startPtySession(o) : await startSession(o)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 세션 하나: 대화 마지막 쪽(GET), 그 앞 대화(history?key=&before=), 답장(message), 선택 창 키(keys, tmux만), 끝내기(close, tmux와 Orca 터미널)
  const sm = p.match(/^\/api\/sessions\/([^/]+)(?:\/(message|options|queue|keys|stop|stop-task|close|hide|seen|history|watch|title|context|file))?$/);
  if (sm) {
    // tmux 칸 id에 %가 있어서, 인코딩 안 하고 보낸 주소(tmux:%0)도 그대로 받는다 (잘못된 인코딩으로 서버가 죽지 않게)
    let id = sm[1]; try { id = decodeURIComponent(id); } catch {}
    const act = sm[2];
    try {
      // 읽어 가는 것만으로는 본 것이 아니다. 사용자가 그 화면을 보고 있을 때 화면이 seen으로 알린다
      if (req.method === 'GET' && !act) { const d = await sessionDetail(id); linkTitle(id, sessionFile(id)); if (d?.usage && d.agent === 'claude' && d.source !== 'peer') d.usage = { ...d.usage, cap: claudeCap() }; return d ? json(res, 200, { ...d, ...queueView(id, d) }) : json(res, 404, { error: tt('err.noSession') }); }
      if (req.method === 'GET' && act === 'context') { if (!sessionFile(id)) await sessionDetail(id); return json(res, 200, await contextOf(id.startsWith('r:') ? null : sessionFile(id), url)); } // 다른 컴퓨터의 대화(r:)는 여기서 이어 켤 수 없다
      if (req.method === 'GET' && act === 'file') { const x = (await collectSessions({ peers: false })).find(x => x.id === id), cwd = x && !x.host && x.project; return sendFile(req, res, url, cwd ? { cwd: cwd.replace(/^~(?=\/|$)/, homedir()) } : null); }
      if (req.method === 'GET' && act === 'history') { const h = await sessionHistory(id, url.searchParams.get('key'), Math.max(0, Number(url.searchParams.get('before')) || 0)); return h ? json(res, 200, h) : json(res, 404, { error: tt('err.noHistory') }); }
      if (req.method === 'POST' && act === 'seen') { const b = await readBody(req); if (b.unread) markSessionUnseen(id, Number(b.at)); else markSessionSeen(id); return json(res, 200, { ok: true }); }
      if (req.method === 'POST' && act === 'message') { const b = await readBody(req), r = await say(id, b.text, { slot: b.slot ?? null }); markSessionSeen(id); return json(res, 200, { ...r, ...queueView(id) }); }
      // 기다리는 말: take = 꺼내기(고치기, 빼기), now = 지금 보내기, move = 순서, when = 언제 보낼지
      if (req.method === 'POST' && act === 'watch') { const b = await readBody(req); setWatch(id, b); return json(res, 200, queueView(id)); }
      if (req.method === 'POST' && act === 'queue') { const b = await readBody(req); let r = {}; if (b.op === 'now') await sayNow(id, b.item); else if (b.op === 'move') move(id, b.item, b.before); else if (b.op === 'group') setGroup(id, b.item, b.g); else if (b.op === 'when') setWhen(b.when); else if (b.op === 'take') r = { slot: slot(id, b.item), text: take(id, b.item) }; return json(res, 200, { ...r, ...queueView(id) }); }
      if (req.method === 'POST' && act === 'options') { const { model, effort } = await readBody(req); return json(res, 200, await setSessionOptions(id, { model, effort })); }
      if (req.method === 'POST' && act === 'title') { const b = await readBody(req), s = (await collectSessions()).find(x => x.id === id); if (!s) return json(res, 404, { error: tt('err.noSession') }); if (!sessionFile(id)) await sessionDetail(id).catch(() => null); return json(res, 200, { title: setTitle(id, b.title, s, sessionFile(id)) }); }
      if (req.method === 'POST' && act === 'keys') return json(res, 200, await keyToSession(id, (await readBody(req)).key));
      if (req.method === 'POST' && act === 'stop') return json(res, 200, await stopSession(id));
      if (req.method === 'POST' && act === 'stop-task') return json(res, 200, await stopSessionTask(id, (await readBody(req)).task));
      if (req.method === 'POST' && act === 'close') return json(res, 200, await closeSession(id));
      if (req.method === 'POST' && act === 'hide') { const b = await readBody(req); return json(res, 200, hideSession(id, b?.on !== false)); }
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // Orca 채팅을 조종하려고 이 컴퓨터의 Orca 접속 정보를 읽어도 되는지 (기본 꺼짐, lib/orca-chat.mjs)
  if (p === '/api/orca-link') {
    if (req.method === 'GET') return json(res, 200, { on: orcaLinkOn() });
    if (req.method === 'POST') return json(res, 200, setOrcaLink((await readBody(req)).on));
  }
  // 하던 대화 가져오기: 이 컴퓨터의 지난 대화 목록(사용자가 창을 열 때만 읽는다)과 1:1 채널로 옮기기 (lib/adopt.mjs)
  if (req.method === 'GET' && p === '/api/chats') return json(res, 200, pastChats({ q: url.searchParams.get('q') ?? '', page: Number(url.searchParams.get('page')) || 1 }));
  if (req.method === 'POST' && p === '/api/adopt') {
    const b = await readBody(req);
    try { return json(res, 201, await adopt(typeof b.room === 'string' ? { room: b.room } : typeof b.id === 'string' ? { id: b.id, fresh: b.fresh === true } : { key: String(b.key ?? '') })); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 지난 대화: 목록, 켜고 끄기, 대화 한 쪽, 지우기
  if (p === '/api/archive' || p.startsWith('/api/archive/')) {
    try {
      const q = url.searchParams;
      if (req.method === 'GET' && p === '/api/archive') { const n = Number(q.get('limit')); return json(res, 200, await listArchive({ project: q.get('project') || null, limit: Math.min(1000, Number.isFinite(n) && n > 0 ? Math.floor(n) : 50), before: q.has('beforeId') ? { at: Number(q.get('beforeAt')) || 0, id: q.get('beforeId') } : null })); }
      if (req.method === 'GET' && p === '/api/archive/search') return json(res, 200, await searchArchive({ q: String(q.get('q') ?? '').slice(0, 200), before: Number(q.get('before')) || null }));
      if (req.method === 'GET' && p === '/api/archive/turns') { const t = await archivedTurns(q.get('id') ?? '', Number(q.get('before')) || null, 40, { around: q.get('around'), after: q.has('after') ? Number(q.get('after')) || 0 : null }); return t ? json(res, 200, t) : json(res, 404, { error: tt('err.noArchived') }); }
      if (req.method === 'GET' && p === '/api/archive/shown') { const d = pastShown(q.get('id') ?? ''); return sendShown(req, res, d && shownPath(d, q.get('name') ?? ''), q.get('name')); }
      const b = req.method === 'POST' ? await readBody(req) : null;
      if (b && p === '/api/archive') { await setArchive({ on: b.on, ...(typeof b.db === 'string' && { db: b.db }) }); syncArchive(); return json(res, 200, await listArchive()); }
      if (b && p === '/api/archive/delete') return json(res, 200, await removeArchived(b.kind, String(b.id ?? '')));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 한 번에 지시: 나눈 결과를 먼저 돌려주고(plan), 사용자가 확인한 항목만 보낸다(dispatch)
  if (req.method === 'POST' && p === '/api/plan') {
    const b = await readBody(req);
    if (!b.text?.trim()) return json(res, 400, { error: tt('err.needInstruction') });
    try { return json(res, 200, await plan(b.text.trim(), { rows: Array.isArray(b.rows) ? b.rows.slice(0, 1000) : [], preview: b.preview === true })); } catch (e) { return json(res, 500, { error: e.message }); }
  }
  if (req.method === 'POST' && p === '/api/dispatch') {
    const b = await readBody(req);
    if (!Array.isArray(b.items) || !b.items.length) return json(res, 400, { error: tt('err.nothingToSend') });
    return json(res, 200, await dispatch(b.items));
  }
  // 브리핑의 지난 기록을 남기고, 고른 채팅의 마지막 답 전문을 준다 (AI는 부르지 않는다)
  if (req.method === 'POST' && p === '/api/hq/log') { const e = addHqLog(await readBody(req) ?? {}); return e ? json(res, 200, e) : json(res, 400, { error: tt('err.badRequest') }); }
  if (req.method === 'GET' && p === '/api/hq/last') { const id = url.searchParams.get('id') ?? ''; return json(res, 200, { text: String((roomAnswer(id) ?? await sessionDetail(id).catch(() => null))?.text ?? '') }); }
  // 브리핑: 안 본 답을 AI가 한 줄씩 정리해 저장한다. 허들이 그 줄을 보여 준다 (답이 바뀐 대화만 새로 정리한다)
  // 무엇이 들어가는지 먼저 보여 주고(GET, AI를 부르지 않는다), 고른 대화만 정리한다(POST). 고르지 않은 요청으로는 AI를 부르지 않는다
  if (req.method === 'GET' && p === '/api/briefing') { try { return json(res, 200, await briefPlan()); } catch (e) { return json(res, 500, { error: e.message }); } }
  if (req.method === 'POST' && p === '/api/briefing') {
    const { ids } = await readBody(req) ?? {}; if (!Array.isArray(ids) || !ids.length || !ids.every(x => typeof x === 'string')) return json(res, 400, { error: tt('err.briefPick') });
    try { const r = await briefing({ save: true, ids }); return json(res, 200, { items: r.items.map(({ kind, id, title, projectName, line, ask, draft }) => ({ kind, id, title, projectName, line, ask, draft })) }); } catch (e) { return json(res, 500, { error: e.message }); }
  }
  // 감독이 보류한 답장 보내기(send), 보고 치우기(drop)
  if (req.method === 'POST' && p === '/api/commander') {
    const b = await readBody(req);
    try { return json(res, 200, b.op === 'send' ? await approve(String(b.id)) : dismiss(String(b.id))); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 자율 감독 설정 조회·저장·수동 1회 점검 (lib/manager.mjs)
  if (req.method === 'GET' && p === '/api/manager') return json(res, 200, managerSettings());
  if (req.method === 'POST' && p === '/api/manager') {
    const b = await readBody(req);
    // 켜면 15초를 기다리지 않고 곧 점검한다. 버튼을 차례로 눌러 지나가는 모드로는 돌지 않게 3초 둔다
    try { saveManager(b); clearTimeout(mgrSoon); mgrSoon = setTimeout(runManager, 3000); return json(res, 200, managerSettings()); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'POST' && p === '/api/manager/tick') {
    try {
      const r = tickManager({ hqRows: await buildHqRows(), force: true });
      return json(res, 200, { started: r.started.length, manager: managerState() });
    } catch (e) { return json(res, 500, { error: e.message }); }
  }
  // 프로젝트 별칭: 한 번에 지시에서 "뷰티 블로그"처럼 부르는 이름 (path 없이 보내면 지운다)
  if (req.method === 'GET' && p === '/api/aliases') return json(res, 200, loadAliases());
  if (req.method === 'POST' && p === '/api/aliases') {
    const b = await readBody(req);
    try { return json(res, 200, saveAlias(b.alias, b.path ? tilde(checkCwd(b.path)) : null)); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'GET' && p === '/api/search') return json(res, 200, searchRooms(url.searchParams.get('q'), { offset: Number(url.searchParams.get('offset')) || 0, mode: url.searchParams.get('mode'), ...(url.searchParams.has('limit') && { limit: Math.min(1000, Number(url.searchParams.get('limit')) || 30) }) }));
  // 토론 방식 목록과 역할 이름 (새 채널에서 고른다)
  if (req.method === 'GET' && p === '/api/styles') return json(res, 200, { styles: styleList(), duties: DUTIES });
  // 주제에 맞춰 각자 할 일을 정한다. 방은 아직 만들지 않는다. prev와 ask를 주면 그 안을 고친다
  if (req.method === 'POST' && p === '/api/debate/plan') {
    const b = await readBody(req), seats = Array.isArray(b.seats) ? b.seats : [];
    if (!String(b.text ?? '').trim()) return json(res, 400, { error: tt('err.needTopic') });
    if (seats.length < 2 || seats.length > 20) return json(res, 400, { error: tt('err.needTwo') });
    const prev = b.prev && STYLES[b.prev.style] ? { style: b.prev.style, roles: seats.map((_, i) => cleanRole(b.prev.roles?.[i])), files: Array.isArray(b.prev.files) ? b.prev.files.map(String).slice(0, 500) : [] } : null;
    let cwd; try { cwd = b.cwd?.trim() ? checkCwd(b.cwd.trim()) : null; } catch (e) { return json(res, 400, { error: e.message }); }
    return json(res, 200, await planRoles({ style: STYLES[b.style] ? b.style : '토론', text: String(b.text).trim(), seats: seats.map(s => ({ label: String(s.label) })), cwd, prev, ask: String(b.ask ?? '') }));
  }
  if (req.method === 'GET' && p === '/api/folders') return json(res, 200, listFolders());
  // 하위 폴더로 들어갈 때: 그 폴더 바로 아래를 가나다순으로
  if (req.method === 'GET' && p === '/api/folders/children') {
    let dir; try { dir = checkCwd(url.searchParams.get('path') ?? ''); } catch (e) { return json(res, 400, { error: e.message }); }
    return json(res, 200, subdirs(dir).filter(n => dir !== homedir() || !SCAN_SKIP.has(n)).map(n => folderInfo(join(dir, n))));
  }
  if (req.method === 'GET' && p === '/api/folders/status') {
    let dir; try { dir = checkCwd(url.searchParams.get('path') ?? ''); } catch (e) { return json(res, 400, { error: e.message }); }
    if (url.searchParams.has('tree')) return json(res, 200, { tree: treeState(dir) });
    return json(res, 200, { dirty: existsSync(join(dir, '.git')) ? await gitDirty(dir) : null });
  }
  // 새 폴더: { at: 넣을 폴더, name, git }. → 만든 폴더와 새 목록
  if (req.method === 'POST' && p === '/api/folders/new') { try { const made = makeFolder(await readBody(req)); return json(res, 200, { made: folderInfo(made), ...listFolders() }); } catch (e) { return json(res, 400, { error: e.message }); } }
  // Finder에서 고르기: 맥 앱에서만 부른다. 창은 lycao가 켜진 맥에 뜬다. 취소하면 path가 없다
  if (req.method === 'POST' && p === '/api/folders/finder') {
    if (process.platform !== 'darwin' || finding) return json(res, 200, {});
    finding = true; const got = await new Promise(r => execFile('osascript', ['-e', 'activate', '-e', 'POSIX path of (choose folder)'], { encoding: 'utf8', timeout: 300_000 }, (e, out) => r(e ? '' : out.trim()))); finding = false;
    if (!got) return json(res, 200, {}); try { return json(res, 200, { path: tilde(checkCwd(got)) }); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  // 프로젝트 폴더 등록·해제: { add: "~/code" } 또는 { remove: "~/code" }. 해제해도 폴더는 그대로다
  if (req.method === 'POST' && p === '/api/folders/roots') {
    const b = await readBody(req);
    try { if (b?.remove) removeRoot(b.remove); else addRoot(b?.add); return json(res, 200, listFolders()); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (req.method === 'POST' && p === '/api/folders/prefs') return json(res, 200, savePrefs(await readBody(req)));
  const mm = p.match(/^\/api\/models\/([^/]+)$/);
  if (req.method === 'GET' && mm) {
    const ad = adapters[mm[1]];
    if (!ad) return json(res, 404, { error: tt('err.unknownMember') });
    return json(res, 200, await listModels(ad));
  }

  // 새 채팅을 클라우드에서 시작하기 전에 보여 줄 것 (lib/cloud.mjs)
  if (req.method === 'GET' && p === '/api/cloud') { try { return json(res, 200, cloudView(checkCwd(url.searchParams.get('cwd') ?? ''))); } catch (e) { return json(res, 400, { error: e.message }); } }
  if (req.method === 'POST' && p === '/api/rooms') {
    const b = await readBody(req);
    const text = b.text?.trim();
    if (b.mode === 'group') { // 작업 폴더를 정하고 AI를 초대한 그룹 채팅 (lib/group.mjs)
      let id; try {
        const odd = Array.isArray(b.seats) && b.seats.find(x => !adapters[x?.cli]); if (odd) throw new Error(tt('err.unknownMemberNamed', { name: odd?.cli })); if (!b.cwd?.trim()) throw new Error(tt('err.groupNeedsCwd'));
        id = openGroup({ seats: b.seats, cwd: checkCwd(b.cwd.trim()), title: String(b.title ?? ''), text: text ?? '' });
      } catch (e) { return json(res, 400, { error: e.message }); }
      if (text) { postToInbox(dirOf(id), text); ensureRunner(dirOf(id)); }
      return json(res, 201, { id });
    }
    const autoTitle = b.mode === 'solo' && !b.title?.trim(); // 1:1은 임시 이름으로 시작하고 AI가 한 번 짓는다
    const title = b.title?.trim() || (autoTitle ? animalName() : text ? text.split('\n')[0].slice(0, 30) : null);
    // seats = [{ cli, model }] 말하는 순서대로. 같은 CLI가 여러 번 와도 된다. 없으면 기본 멤버
    const seats = Array.isArray(b.seats) && b.seats.length ? b.seats : BASE.map(cli => ({ cli }));
    let review = null; if (b.review && b.mode !== 'solo') { try { review = reviewTarget(b.review); } catch (e) { return json(res, 400, { error: e.message }); } } // 채팅의 작업을 리뷰하는 토론 (lib/review.mjs)
    const bad = seats.find(x => !adapters[x?.cli]);
    if (bad) return json(res, 400, { error: tt('err.unknownMemberNamed', { name: bad?.cli }) });
    const id = newRoomId(title);
    try {
      // 작업 폴더를 안 고르면 방 폴더 (다른 방 기록을 읽지 않게). 1:1 작업은 폴더가 있어야 한다
      if (b.mode === 'solo' && !b.cwd?.trim()) throw new Error(tt('err.soloNeedsCwd'));
      if (b.mode === 'solo' && b.cloud) { canCloud(seats[0].cli); cloudView(checkCwd(b.cwd.trim())); }
      const cwd = review ? review.cwd : b.cwd?.trim() ? checkCwd(b.cwd.trim()) : dirOf(id);
      const files = b.mode !== 'solo' && !review && b.cwd?.trim() && Array.isArray(b.files) && b.files.length ? pickedFiles(cwd, b.files) : [];
      const wt = b.mode === 'solo' && !(b.here === true && homeOf(cwd)) ? makeWorktree(cwd, id, { name: autoTitle ? title : null }) : null; // here = 이미 있는 워크트리에서 바로 일한다
      let st;
      try {
        st = createRoom(dirOf(id), {
          title, autoTitle, with: seats.map(x => x.model ? `${x.cli}:${x.model}` : x.cli).join(','), mode: b.mode || 'debate',
          maxRounds: b.maxRounds, lang: b.lang || null, cwd: wt ? workDir(wt) : cwd, roles: b.mode !== 'solo' && Array.isArray(b.roles) ? b.roles.slice(0, seats.length) : [],
          chair: b.mode !== 'solo' && b.chair && adapters[String(b.chair).split(':')[0]] ? b.chair : null,
        });
      } catch (e) { if (wt) discardWorktree(wt); throw e; }
      if (b.mode === 'solo' && b.cloud) st.members[0].cloud = { skip: Array.isArray(b.cloud.skip) ? b.cloud.skip.map(String) : [] };
      if (wt) st.worktree = wt; if (wt || b.cloud) saveState(dirOf(id), st);
      if (review) { openReview(dirOf(id), st, review); saveState(dirOf(id), st); }
      if (files.length) openWorkspace(dirOf(id), st, cwd, files); // 고른 파일만 복사해 놓고 토론한다
    } catch (e) { return json(res, 400, { error: e.message }); }
    if (text) { postToInbox(dirOf(id), text); ensureRunner(dirOf(id)); }
    return json(res, 201, { id });
  }

  // Orca 채팅의 답에 띄운 HTML. 우리 채널의 것과 똑같이 가둔다
  const ov = p.match(/^\/api\/sessions\/([\w-]+)\/visual\/([\w.-]+)$/);
  if (ov && req.method === 'GET') {
    const dest = req.headers['sec-fetch-dest'], v = dest && dest !== 'iframe' ? null : await chatVisual(ov[1], ov[2]);
    if (!v) return json(res, 404, { error: tt('err.noImage') });
    res.writeHead(200, shownHeaders('x.html')); return res.end(framed(withLocalImages(v.html, v.dir), readFileSync(join(here, 'app.css'), 'utf8')));
  }

  // 짝 기기의 1:1 채널 (p:<기기>:<그쪽 채널>). 그쪽 lycao가 처리하고 여기서는 전달만 한다 (lib/peer-rooms.mjs)
  const fm = p.match(/^\/api\/rooms\/(p(?:%3a|:)[^/]+)\/([\w-]+)(?:\/([^/]+))?$/i);
  if (fm) return relayRoom(req, res, { full: decodeURIComponent(fm[1]), act: fm[2], rest: fm[3] && decodeURIComponent(fm[3]), search: url.search });
  return roomRoute(req, res, url);
}
// 답에 띄운 그림·HTML 하나 (f = 찾은 파일, 없으면 404)
async function sendShown(req, res, f, name) {
  const html = f && name.endsWith('.html'), dest = req.headers['sec-fetch-dest'];
  if (f && isMedia(name) && sendMedia(req, res, f)) return;
  if (!f || isMedia(name) || (html && dest && dest !== 'iframe')) return json(res, 404, { error: tt('err.noImage') });
  const less = html ? null : await smallImage(f, new URL(req.url, 'http://x').searchParams.get('small'));
  if (less) { res.writeHead(200, { ...shownHeaders(name), 'content-type': less.type }); return res.end(less.buf); }
  res.writeHead(200, shownHeaders(name)); return res.end(html ? framed(readFileSync(f, 'utf8'), readFileSync(join(here, 'app.css'), 'utf8')) : readFileSync(f));
}
// 답 속 링크로 연 파일 (lib/files.mjs). raw=1이면 그림·HTML 자체를, 아니면 이름과 글을 준다. where = 그 대화의 폴더, 없으면(다른 기기의 대화) 열지 않는다
function sendFile(req, res, url, where) {
  const q = url.searchParams, dest = req.headers['sec-fetch-dest'];
  if (!where) return json(res, 200, { no: 'far' });
  const from = q.get('from'), base = from && !where.read && findFile(from, where); // 연 문서 안의 링크는 그 문서가 있는 폴더에서 찾는다
  const f = where.read ? where.read(q.get('path'), from) : openedFile(q.get('path'), { ...where, from: base && !base.no ? base.full : null });
  if (q.get('raw') !== '1') { const { buf, ...o } = f; return json(res, 200, f.kind === 'html' ? { ...o, text: undefined } : o); }
  if (['audio', 'video'].includes(f.kind) && sendMedia(req, res, f.full)) return;
  if (f.kind === 'image') { res.writeHead(200, { ...shownHeaders(`x.${f.ext}`), 'cache-control': 'no-cache' }); return res.end(f.buf); }
  if (dest === 'iframe' && f.kind !== 'html') { res.writeHead(404, shownHeaders('x.html')); return res.end(framed(`<p>${tt('err.noImage')}</p>`, readFileSync(join(here, 'app.css'), 'utf8'))); }
  if (f.kind !== 'html' || (dest && dest !== 'iframe')) return json(res, 404, { error: tt('err.noImage') });
  res.writeHead(200, shownHeaders('x.html')); return res.end(framed(withLocalImages(f.text, dirname(f.full)), readFileSync(join(here, 'app.css'), 'utf8')));
}
// 채널 하나를 다루는 길. 짝 기기의 요청도 lib/peer-server.mjs가 걸러서 여기로 보낸다
async function roomRoute(req, res, url) {
  const p = url.pathname;
  // 답에 띄운 그림·HTML (lib/visuals.mjs). HTML은 답 안의 틀에서만 연다
  const sv = p.match(/^\/api\/rooms\/([^/]+)\/shown\/([^/]+)$/);
  if (sv && req.method === 'GET') {
    const id = decodeURIComponent(sv[1]), name = decodeURIComponent(sv[2]); return sendShown(req, res, safeId(id) && shownPath(dirOf(id), name), name);
  }

  const m = p.match(/^\/api\/rooms\/([^/]+)\/(events|seen|message|queue|stop|stop-task|unask|join|leave|delete|model|perm|cloud|answer|role|summary|doc|work|merge|pull|discard|switch|title|context|commands|watch|before|part|find|left|file|vsc)$/);
  if (m && safeId(decodeURIComponent(m[1]))) {
    const id = decodeURIComponent(m[1]); const action = m[2]; const dir = dirOf(id);
    if (!isRoom(dir)) return json(res, 404, { error: tt('err.noRoom') });

    if (action === 'file' && req.method === 'GET') { const st = loadState(dir); return sendFile(req, res, url, { cwd: st?.cwd, worktree: st?.worktree, room: dir }); }
    if (action === 'events') {
      // 긴 대화는 기록이 몇 MB다. 압축하고, tail=1이면 두 번째부터는 앞에서 보낸 것과 달라진 곳(from번째)부터만 보낸다. 말마다 전부 다시 보내면 폰에서는 다 받기 전에 다음 것이 온다
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') ? createGzip({ level: 4 }) : null, tail = url.searchParams.get('tail') === '1', slim = tail && url.searchParams.get('slim') === '1'; // slim = 앞쪽 말은 줄여 보내고, have에 적힌 데까지는 보내지 않는다 (lib/lite-history.mjs)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', ...(gz && { 'content-encoding': 'gzip', vary: 'accept-encoding' }) }); gz?.pipe(res);
      const put = t => { if (gz) { gz.write(t); gz.flush(constants.Z_SYNC_FLUSH); } else res.write(t); };
      let sent = null;
      const files = [join(dir, 'history.jsonl'), join(dir, 'state.json'), join(dir, 'asks.json'), join(dir, 'inbox'), join(ROOT, 'watches.json')];
      let ring = 'null', tasks = '';
      const send = () => {
        const st = loadState(dir), r = roomRing(st), history = loadHistory(dir), shown = withMail(history, mailFace, { notes: !!st?.coach }), lines = history.map(e => JSON.stringify(e)); ring = JSON.stringify(r);
        const bg = tasksFor(dir, st); tasks = JSON.stringify(bg);
        let from = 0; if (slim && !sent) from = sameUpTo(url.searchParams.get('have'), lines); else if (tail && sent) while (from < sent.length && from < lines.length && sent[from] === lines[from]) from++; sent = lines;
        put(`data: ${JSON.stringify({ ping: true, ring: r, ...(from && { from }), state: st && { ...publicState(st), tasks: bg }, into: st?.worktree ? intoOf(st.worktree) : null, named: loadTitles()[id]?.title ?? null, kind: kindOf(st), history: slim ? lite(shown, from, st?.asking?.map(a => a.id)) : shown.slice(from), ...(slim && { mark: markOf(lines) }), running: !!lockHolder(dir) && st?.status === 'running', alive: !!lockHolder(dir), pendingTask: hasTask(dir), queue: listInbox(dir), held: isHeld(dir), watches: watchView(id), watchers: watchedBy(id), asks: asksOf(dir), when: st?.mode === 'solo' && st.feed ? whenOf() : null, push: !!adapters[cliOf(st?.members?.[0] ?? {})]?.push, cwd: st && tilde(openOf(st)?.src ?? st.cwd), noCwd: !!st && !openOf(st) && noFolder(dir, st), ...(st?.mode === 'debate' && { worker: workerOf(st, history)?.label }) })}\n\n`);
      };
      send();
      const listener = () => send();
      for (const f of files) watchFile(f, { interval: 400 }, listener);
      // 답하는 동안의 진행 상황은 자주 바뀌어서 따로, 그것만 보낸다 (debate.mjs의 progress.json). 답이 끝나면 null
      const prog = join(dir, 'progress.json');
      const sendProgress = () => { let d = 'null'; try { d = readFileSync(prog, 'utf8'); } catch {} put(`event: progress\ndata: ${d}\n\n`); const r = JSON.stringify(roomRing(loadState(dir))); if (r !== ring) put(`event: ring\ndata: ${ring = r}\n\n`); };
      sendProgress(); watchFile(prog, { interval: 200 }, sendProgress);
      // 서브에이전트가 하는 일은 방의 파일이 아니라 Claude의 기록에서 바뀐다
      const agents = setInterval(() => { const t = JSON.stringify(tasksFor(dir, loadState(dir))); if (t !== tasks) put(`event: tasks\ndata: ${tasks = t}\n\n`); }, 2000);
      const ping = setInterval(() => put('event: ping\ndata: 1\n\n'), 5000); // 화면이 끊긴 것을 아는 표시 (session.js의 linkRoom)
      req.on('close', () => { gz?.destroy(); for (const f of files) unwatchFile(f, listener); unwatchFile(prog, sendProgress); clearInterval(agents); clearInterval(ping); });
      return;
    }

    // 사용자가 실제로 본 마지막 답의 시각까지 본 것으로 적는다 (탭을 띄워만 두고 자리를 비웠을 때 온 답은 안 본 것이다)
    if (req.method === 'POST' && action === 'seen') {
      const b = await readBody(req), at = Math.min(Number(b.at) || 0, Date.now());
      if (b.unread && at) markSeen(dir, Math.min(seenAt(dir), at - 1)); // 나중에 답하려고 안 읽은 것으로 되돌린다
      else if (at > seenAt(dir)) markSeen(dir, at);
      return json(res, 200, { ok: true });
    }

    // 코치 화면의 남은 작업 (lib/coach.mjs). git을 여러 번 불러서 화면이 가끔만 묻는다
    if (req.method === 'GET' && action === 'left') return loadState(dir)?.coach ? json(res, 200, await coachLeft(dir)) : json(res, 400, { error: tt('err.badRequest') });
    if (req.method === 'GET' && action === 'context') { const st = loadState(dir), m = st?.mode === 'solo' ? st.members?.[0] : null; return json(res, 200, await contextOf(m && cliOf(m) !== 'agy' && fileOf(cliOf(m), m.sessionId, st.cwd), url)); }
    // 입력칸에 /를 치면 뜨는 목록. 토론에는 없다
    if (req.method === 'GET' && action === 'commands') { const st = loadState(dir), m = st?.mode === 'solo' ? st.members?.[0] : null; return json(res, 200, m && adapters[cliOf(m)] ? await commandsOf(adapters[cliOf(m)], st.cwd) : []); }
    // /vsc: 이 채팅의 작업 폴더를 VS Code로 연다. AI에게 보내지 않는다
    if (req.method === 'POST' && action === 'vsc') { try { if (!fromHere(req)) throw new Error(tt('err.openHere')); const at = loadState(dir)?.cwd; if (!at) throw new Error(tt('err.badRequest')); await openCode(untilde(at)); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (req.method === 'POST' && action === 'title') { try { return json(res, 200, { title: setTitle(id, (await readBody(req)).title) }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (req.method === 'POST' && action === 'message') {
      const b = await readBody(req);
      if (!b.text?.trim()) return json(res, 400, { error: tt('err.emptyMessage') });
      if (Array.isArray(b.talks) && loadState(dir)?.coach) noteShown(dir, b.talks);
      postToInbox(dir, b.text.trim(), b.slot ?? null);
      ensureRunner(dirOf(id));
      return json(res, 200, { ok: true });
    }
    // 다른 곳에서 옮겨 온 채널의 앞 대화 (lib/adopt.mjs)
    // 줄여 보낸 앞쪽 말의 전문 (lib/lite-history.mjs)
    if (req.method === 'GET' && action === 'part') { const n = k => Math.max(0, Math.trunc(Number(url.searchParams.get(k))) || 0); return json(res, 200, { items: withMail(loadHistory(dir).slice(n('from'), n('to')), mailFace, { notes: !!loadState(dir)?.coach }) }); }
    if (req.method === 'GET' && action === 'find') { const ac = new AbortController(); res.on('close', () => ac.abort()); return json(res, 200, await findInRoom(id, dir, url.searchParams.get('q'), { signal: ac.signal })); }
    if (req.method === 'GET' && action === 'before') { const at = url.searchParams.get('at'); return json(res, 200, await earlier(id, at == null ? null : Number(at)).catch(() => null) ?? { items: [], start: 0 }); }
    // 1:1 채널만 다른 대화의 답을 받는다 (토론에 넣으면 토론이 새로 시작된다). 넘기기(give)는 토론도 된다
    if (req.method === 'POST' && action === 'watch') { try { const b = await readBody(req); if (!['remove', 'give'].includes(b.op) && loadState(dir)?.mode !== 'solo') return json(res, 400, { error: tt('err.badRequest') }); setWatch(id, b); return json(res, 200, { watches: watchView(id) }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (req.method === 'POST' && action === 'queue') { try { const b = await readBody(req); let r = {}; if (b.op === 'move') moveInbox(dir, b.item, b.before); else if (b.op === 'take') r = { slot: slotInbox(dir, b.item), text: takeInbox(dir, b.item) }; else if (b.op === 'group') groupInbox(dir, b.item, b.g); else if (b.op === 'now') sendNow(dir, b.item); else if (b.op === 'when') setWhen(b.when); return json(res, 200, { ...r, queue: listInbox(dir), held: isHeld(dir), when: whenOf() }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (req.method === 'POST' && (action === 'join' || action === 'leave')) {
      const b = await readBody(req);
      // join의 who는 CLI 이름 (같은 CLI를 또 넣을 수 있다), leave의 who는 참가자 ID
      const st = loadState(dir);
      if (action === 'join' && !adapters[b.who]) return json(res, 400, { error: tt('err.unknownMemberNamed', { name: b.who }) });
      if (action === 'join' && st.mode === 'solo') { try { return json(res, 201, { id: branchGroup(id, { cli: b.who, model: b.model ?? null }) }); } catch (e) { return json(res, 400, { error: e.message }); } } // 1:1에 초대하면 분기해 그룹 채팅을 연다
      if (action === 'leave' && !st.members.some(m => m.id === b.who)) return json(res, 400, { error: tt('err.notMember', { name: b.who }) });
      if (action === 'leave' && st.members.length <= 2) return json(res, 400, { error: tt(st.mode === 'group' ? 'err.groupTwo' : 'err.needTwo') });
      postControl(dir, action, b.who, b.model);
      applyControlIfIdle(dir);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && action === 'model') {
      const b = await readBody(req);
      const st = loadState(dir), m = st?.members.find(m => m.id === b.who);
      if (!m) return json(res, 400, { error: tt('err.notMember', { name: b.who }) });
      // cli가 다르면 그 AI로 바꾼다 (1:1 작업만. 토론은 초대하고 내보낸다)
      if (b.cli && b.cli !== cliOf(m)) {
        if (!Object.hasOwn(adapters, b.cli)) return json(res, 400, { error: tt('err.unknownMemberNamed', { name: b.cli }) });
        if (st.mode !== 'solo') return json(res, 400, { error: tt('err.swapSoloOnly') });
        if (st.coach && !canCoach(b.cli)) return json(res, 400, { error: tt('coach.needsRead', { name: adapters[b.cli].label }) });
        postControl(dir, 'swap', b.who, b.model, { cli: b.cli });
      } else postControl(dir, 'model', b.who, b.model);
      applyControlIfIdle(dir);
      return json(res, 200, { ok: true });
    }
    // 클라우드 (lib/cloud.mjs): 보낼 것 보기(GET), 전환(POST { on, skip }), 일만 맡기기(POST { give: 글, skip })
    if (action === 'cloud' && ['GET', 'POST'].includes(req.method)) {
      try {
        const st = loadState(dir), m = st?.members[0]; if (st?.mode !== 'solo' || st.coach) throw new Error(tt('cloud.soloOnly'));
        if (req.method === 'GET') return json(res, 200, cloudView(st.cwd));
        const b = await readBody(req), skip = Array.isArray(b.skip) ? b.skip.map(String) : [], model = typeof b.model === 'string' && b.model ? b.model : null;
        if (b.give !== undefined) return json(res, 201, { id: giveCloud(dir, id, { text: b.give, skip, model }) });
        if (b.on && st.given) throw new Error(tt('cloud.soloOnly'));
        if (b.on) { canCloud(b.cli ?? cliOf(m)); cloudView(st.cwd); if (b.cli && b.cli !== cliOf(m)) postControl(dir, 'swap', m.id, model, { cli: b.cli }); else if (model !== (m.model ?? null)) postControl(dir, 'model', m.id, model); }
        postControl(dir, 'cloud', null, null, { on: b.on === true, skip }); applyControlIfIdle(dir);
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && action === 'perm') {
      const b = await readBody(req), st = loadState(dir), m = st?.members.find(m => m.id === b.who);
      if (!m) return json(res, 400, { error: tt('err.notMember', { name: b.who }) });
      if (st.mode !== 'solo') return json(res, 400, { error: tt('err.permSoloOnly') });
      if (st.coach) return json(res, 400, { error: tt('coach.readOnly') });
      if (!adapters[cliOf(m)]?.perms?.includes(b.perm)) return json(res, 400, { error: tt('err.permMissing', { name: m.label }) });
      postControl(dir, 'perm', b.who, null, { perm: b.perm });
      applyControlIfIdle(dir);
      return json(res, 200, { ok: true });
    }
    // AI가 도구를 써도 되는지 물은 것에 답한다
    if (req.method === 'POST' && action === 'answer') {
      const b = await readBody(req);
      try { answerAsk(dir, b.ask, b.allow, b.answers); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && action === 'stop-task') {
      const b = await readBody(req);
      try { stopTask(dir, b.task); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && action === 'role') {
      const b = await readBody(req), st = loadState(dir);
      if (!st?.members.some(m => m.id === b.who)) return json(res, 400, { error: tt('err.notMember', { name: b.who }) });
      if (st.mode === 'solo' || st.mode === 'group') return json(res, 400, { error: tt('err.dutyDebateOnly') });
      postControl(dir, 'role', b.who, null, { role: cleanRole(b.role) });
      applyControlIfIdle(dir);
      return json(res, 200, { ok: true });
    }
    // 결론 정리 요청. writer = 정리할 참가자 ID (없으면 결론을 제안한 사람), dest = 저장할 작업 폴더 (작업 폴더 없이 한 토론만)
    if (req.method === 'POST' && action === 'summary') {
      const b = await readBody(req);
      const st = loadState(dir);
      if (st.mode === 'solo') return json(res, 400, { error: tt('err.soloNoConclusion') });
      if (lockHolder(dir) || hasTask(dir)) return json(res, 400, { error: tt('err.busyForDoc') });
      if (!docTarget(loadHistory(dir))) return json(res, 400, { error: tt('err.noConclusion') });
      if (b.writer && !st.members.some(m => m.id === b.writer)) return json(res, 400, { error: tt('err.notMember', { name: b.writer }) });
      let dest = null;
      if (b.dest) { try { dest = checkCwd(b.dest); } catch (e) { return json(res, 400, { error: e.message }); } }
      else if (openOf(st)) { /* 원래 폴더에 저장한다 (debate.mjs) */ }
      else if (noFolder(dir, st)) return json(res, 400, { error: tt('err.docNeedsFolder') });
      postTask(dir, { op: 'doc', writer: b.writer || null, dest });
      ensureRunner(dirOf(id));
      return json(res, 200, { ok: true });
    }
    // 정리한 문서 보기. 기록에 남은 문서만 (아무 경로나 읽지 않게)
    const docOf = ts => loadHistory(dir).find(e => e.kind === 'doc' && e.ts === Number(ts));
    if (req.method === 'GET' && action === 'doc') {
      const d = docOf(url.searchParams.get('ts'));
      if (!d) return json(res, 404, { error: tt('err.noDoc') });
      try { return json(res, 200, { name: d.name, path: tilde(d.path), text: readFileSync(d.path, 'utf8') }); }
      catch { return json(res, 404, { error: tt('err.fileGone', { path: tilde(d.path) }) }); }
    }
    // 이 문서로 작업: 정리한 참가자와 1:1 작업 방을 만들고 문서대로 하라고 보낸다.
    // 같은 폴더에서 토론했고 CLI가 세션을 가를 수 있으면(Claude) 토론 세션을 갈라서 이어 간다 → 문서에 없는 맥락까지 안고 작업한다.
    // 아니면 새 세션이 문서를 읽고 시작한다 (Claude 세션은 폴더별로 저장돼서 다른 폴더에서는 이어 갈 수 없다)
    if (req.method === 'POST' && action === 'work') {
      const b = await readBody(req);
      const d = docOf(b.ts);
      if (!d) return json(res, 404, { error: tt('err.noDoc') });
      if (!existsSync(d.path)) return json(res, 400, { error: tt('err.fileGone', { path: tilde(d.path) }) });
      const st = loadState(dir);
      const src = st.members.find(m => m.id === d.id);
      const cli = src?.cli ?? d.cli ?? d.id.replace(/-\d+$/, '');
      if (!adapters[cli]) return json(res, 400, { error: tt('err.unknownMemberNamed', { name: cli }) });
      const title = tt('room.taskTitle', { title: d.title });
      const nid = newRoomId(title);
      try { createRoom(dirOf(nid), { title, with: src?.model ? `${cli}:${src.model}` : cli, mode: 'solo', cwd: d.cwd }); }
      catch (e) { return json(res, 400, { error: e.message }); }
      const inherit = !!(src?.sessionId && !src.cloud && adapters[cli].canFork && resolve(st.cwd) === resolve(d.cwd));
      const ns = loadState(dirOf(nid));
      ns.from = { room: id, doc: d.ts };
      if (inherit) Object.assign(ns.members[0], { sessionId: src.sessionId, fork: true });
      saveState(dirOf(nid), ns);
      postToInbox(dirOf(nid), tt('room.workPerDoc', { path: relative(d.cwd, d.path) }));
      ensureRunner(dirOf(nid));
      return json(res, 201, { id: nid, inherit });
    }
    // 토론을 같은 방에서 작업으로 전환 (Discord !작업과 같은 엔진 명령)
    if (req.method === 'POST' && action === 'switch') {
      const b = await readBody(req);
      const name = b?.to === 'solo' ? '작업' : null; // 채팅을 토론으로 바꾸지는 않는다. 리뷰는 새 토론을 연다 (POST /api/rooms의 review)
      if (!name || loadState(dir)?.coach || loadState(dir)?.mode === 'group') return json(res, 400, { error: tt('err.needSwitchMode') });
      const r = await roomCommand(dir, { name, args: String(b?.args ?? '') });
      if (r.send) { postToInbox(dir, r.send); ensureRunner(dir); return json(res, 200, { ok: true, text: r.text ?? null }); }
      return json(res, 400, { error: r.text ?? tt('err.cannotSwitch') });
    }
    // 머지 화면: 합칠 곳, 커밋할 파일, AI가 적어 둔 제목. 적어 둔 제목이 없으면 화면이 ?title로, 파일 diff는 ?file=로 따로 받는다
    if (req.method === 'GET' && action === 'merge') {
      const st = loadState(dir);
      try {
        if (url.searchParams.has('file')) return json(res, 200, { diff: mergeFileDiff(st, url.searchParams.get('file')) });
        return json(res, 200, url.searchParams.has('title') ? { title: openTree(st) ? await writeTitle(st, openTree(st)) : '' } : mergeView(dir, st));
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // 기본 브랜치의 새 커밋: 볼 것(GET), 받기(POST), 이 채팅만 자동으로 받기를 켜고 끄기(POST { auto }. 설정이 개별 설정일 때만 쓴다) (lib/pull.mjs)
    if (action === 'pull' && ['GET', 'POST'].includes(req.method)) {
      try {
        if (req.method === 'GET') return json(res, 200, pullView(dir));
        const b = await readBody(req); if (typeof b?.auto === 'boolean') { pullView(dir); setAutoPull(dir, b.auto); return json(res, 200, { auto: b.auto }); }
        const r = await pullRoom(dir), at = loadState(dir).worktree.path; forget(); gapOf(at); await counted(); return json(res, 200, r); // 목록의 ↓n이 받은 뒤에도 남지 않게 다시 세어 둔다
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // 작업 브랜치 합치기·되돌리기 (Discord의 !머지 · !버리기와 같은 엔진 명령). 결과는 방 기록에도 남긴다
    if (req.method === 'POST' && (action === 'merge' || action === 'discard')) {
      if (action === 'merge') { const b = await readBody(req), r = await mergeOrAsk(dir, { ...(typeof b?.title === 'string' && { title: b.title }), ...(Array.isArray(b?.skip) && { skip: b.skip.map(String) }), ...(b?.one === true && { one: true }) }); return json(res, r.ok ? 200 : 400, r.ok ? r : { error: r.error ?? tt('err.cannotDo') }); } // 충돌하면 이 채팅의 AI에게 맡긴다 (lib/conflict.mjs)
      const r = await roomCommand(dir, { name: '버리기', args: '' });
      if (!r.closed && !r.done) return json(res, 400, { error: r.text ?? tt('err.cannotDo') });
      const text = r.text.split('\n')[0].replace(/^(✅|↩️)\s*/u, '');
      appendHistory(dir, loadHistory(dir), { kind: 'system', event: action, text, git: r.git });
      return json(res, 200, { ok: true, text });
    }
    if (req.method === 'POST' && action === 'delete') {
      try { await trashRoom(id); forgetTalk(id); return json(res, 200, { ok: true }); }
      catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && action === 'unask') return json(res, 200, { ok: cancelAsk(dir, String((await readBody(req))?.id ?? '')) }); // 다른 채팅에 물은 것을 거둔다 (lib/ask.mjs)
    if (req.method === 'POST' && action === 'stop') {
      dropMerge(dir); return json(res, 200, { ok: !!stopAndGo(dir) }); // 중단하면 해결 뒤 이어서 머지하기로 한 것도 거둔다
    }
  }
  json(res, 404, { error: 'not found' });
}

try { markMoved(); } catch (e) { console.error(e); }
// 새 코드로 바꾸려고 앱이 끝나라고 하면(lib/desktop.mjs) 하던 푸시·감독의 일·저장을 마치고 끝난다. 그동안은 화면이 그대로 돌아간다
process.on('SIGUSR2', () => { let calm = 0; setInterval(() => { calm = writing || pushing() || working() ? 0 : calm + 1; if (calm >= 5) process.exit(0); }, 100); });
watchSource();
server.listen(PORT, '127.0.0.1', () => console.log(`lycao UI: http://localhost:${PORT}`));
// lycao끼리 통신: lycao pair로 켠 기기에서만 Tailscale 주소로 듣는다 (lib/peer-server.mjs). 기본은 꺼짐
watchPeer({ rooms: (req, res, url) => withLocale(requestLocale(String(req.headers['accept-language'] ?? '')), () => roomRoute(req, res, url)) });
