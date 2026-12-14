#!/usr/bin/env node
// Discord에서 토론하기.
//   node discord/bot.mjs --setup   봇 토큰 저장 (처음 한 번)
//   node discord/bot.mjs           실행
//
// 채널 = 프로젝트 폴더(이름으로 찾는다), 스레드 = 토론방.
// 채널에 쓴 메시지로 스레드와 방을 만들고, 방 폴더의 기록을 스레드로 옮긴다. 스레드에 쓴 글은 방의 inbox로 들어간다.
// 토론은 debate.mjs가 따로 돌리므로 봇이 꺼져도 계속되고, 봇이 다시 켜지면 밀린 발언을 마저 올린다.
// 봇 주인의 메시지만 받는다.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync, statSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ROOT, isRoom, loadState, loadHistory, hasInbox, lockHolder, acquireLock, releaseLock } from '../lib/room.mjs';
import { ensureRunner } from '../lib/runner.mjs';
import { projectFolders, tilde, checkCwd } from '../lib/folders.mjs';
import { adapters } from '../adapters/index.mjs';
import { makeRest, connectGateway } from './api.mjs';
import { render, renderBriefing, split } from './format.mjs';
import { sessionSeenAt } from '../lib/live.mjs';
import { briefing, reply, parseReplies, parseTime, dayOf, isDue } from '../lib/briefing.mjs';
import { orcaAgents, fullAnswer, sendToAgent } from '../lib/orca.mjs';
import { parseCommand, projectCommand, roomCommand, prepareRoom, openRoom, sendToRoom, hasSeats, seatsOf, saveSeats, makeDraft, reviseDraft, draftText, draftRole, isStyle } from '../lib/engine.mjs';
import { SLASH, slashText } from './commands.mjs';

const AVATARS = join(ROOT, '.discord', 'avatars.json'); // 웹훅 ID → 올린 아바타 그림의 해시
const HOME_DIR = join(ROOT, '.discord'); // config.json(토큰), room.lock(봇은 하나만)
const CONFIG = join(HOME_DIR, 'config.json');
const log = (...a) => console.log(new Date().toLocaleTimeString('sv'), ...a);
const die = msg => { console.error(msg); process.exit(1); };
const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (typeof WebSocket === 'undefined') die('Node 22 이상이 필요합니다.');
mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });

// 채널 보기, 메시지, 스레드(만들기·쓰기), 기록 읽기, 반응, 웹훅 관리
const PERMS = [10, 11, 35, 38, 16, 6, 29].reduce((a, b) => a | 1n << BigInt(b), 0n);
const inviteUrl = id => `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot+applications.commands&permissions=${PERMS}`;

// ---------- 설정 ----------
if (process.argv.includes('--setup')) {
  process.stdout.write('봇 토큰을 붙여 넣고 Enter (화면에는 안 보입니다): ');
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (c, e, cb) => cb() }), terminal: process.stdin.isTTY });
  const token = (await rl.question('')).trim(); rl.close(); console.log();
  let app; try { app = await makeRest(token)('GET', '/applications/@me'); } catch (e) { die(`토큰을 확인하지 못했습니다. ${e.message}`); }
  writeFileSync(CONFIG, JSON.stringify({ ...readJson(CONFIG), token }, null, 2), { mode: 0o600 });
  chmodSync(CONFIG, 0o600);
  console.log(`저장했습니다: ${tilde(CONFIG)}\n\n아래 주소로 봇을 서버에 초대하세요:\n${inviteUrl(app.id)}`);
  process.exit(0);
}

const config = readJson(CONFIG);
if (!config?.token) die('봇 토큰이 없습니다. 먼저 실행하세요: node discord/bot.mjs --setup');
if (!acquireLock(HOME_DIR)) die(`Discord 봇이 이미 켜져 있습니다 (pid ${lockHolder(HOME_DIR)}).`);
process.on('exit', () => releaseLock(HOME_DIR));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));

const rest = makeRest(config.token);
let app; try { app = await rest('GET', '/applications/@me'); } catch (e) { die(`Discord에 접속하지 못했습니다. ${e.message}`); }
// 팀 소유 앱은 owner가 사람이 아니라서 설정에 직접 적어야 한다
const OWNER = config.owner ?? (app.team ? null : app.owner?.id);
if (!OWNER) die(`팀 소유 봇입니다. ${tilde(CONFIG)}에 "owner": "내 Discord 사용자 ID"를 넣으세요.`);

// ---------- 채널 → 작업 폴더 ----------
// Discord 채널 이름은 소문자에 공백이 없어서 글자와 숫자만 맞춰 본다 (30_TRPG = 30-trpg). 맥의 한글 폴더 이름은 풀어쓰기일 수 있어 NFC로
const norm = s => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const FREE = ['토론', 'debate']; // 작업 폴더 없이 토론하는 채널
// 채널마다 !폴더로 정한 작업 폴더: { 채널 ID: "~/경로" | "none"(폴더 없이 토론) }
const FOLDERS = join(HOME_DIR, 'folders.json');
const savedFolder = channel => readJson(FOLDERS)?.[channel];
const saveFolder = (channel, value) => writeFileSync(FOLDERS, JSON.stringify({ ...readJson(FOLDERS), [channel]: value }, null, 2));
// 이름이 같은 폴더 (번호 폴더와 그 바로 아래)
// 이름이 같은 프로젝트 폴더 (번호 폴더, 홈 아래 git 저장소, 전에 쓴 작업 폴더 중에서)
const recentFolders = () => readdirSync(ROOT).map(id => loadState(join(ROOT, id))?.cwd).filter(c => c && !c.startsWith(ROOT + '/'));
const byFolderName = name => projectFolders(recentFolders()).filter(p => norm(p.split('/').pop()) === norm(name));
const NOT_FOUND = '`!폴더 경로`(예: `!폴더 ~/code/my-app`)나 `!폴더 폴더이름`으로 지정해 주세요. 폴더 없이 토론하려면 `!폴더 없음`.';
// → { cwd } | { error } | null (못 찾음)
function folderFor(channel, id) {
  const saved = savedFolder(id);
  if (saved === 'none') return { cwd: null };
  if (saved) { try { return { cwd: checkCwd(saved) }; } catch (e) { return { error: `${e.message}\n${NOT_FOUND}` }; } }
  const name = norm(channel);
  const set = Object.entries(config.folders ?? {}).find(([k]) => norm(k) === name)?.[1];
  if (set) { try { return { cwd: checkCwd(set) }; } catch (e) { return { error: e.message }; } }
  if (FREE.includes(name)) return { cwd: null };
  const hits = byFolderName(channel);
  if (hits.length > 1) return { error: `이름이 같은 폴더가 여럿입니다: ${hits.map(tilde).join(', ')}\n${NOT_FOUND}` };
  return hits.length ? { cwd: hits[0] } : null;
}

// ---------- 방 ↔ 스레드 ----------
// 방 폴더의 discord.json = { channel, thread, sent: 올린 기록 수, part: 올리던 기록에서 보낸 조각 수, pending: 기록에 아직 안 나온 내 Discord 메시지 }
const links = new Map(); // 스레드 ID → { dir, link }
const linkFile = dir => join(dir, 'discord.json');
const saveLink = ({ dir, link }) => { if (!isRoom(dir)) return; const tmp = `${linkFile(dir)}.tmp`; writeFileSync(tmp, JSON.stringify(link)); renameSync(tmp, linkFile(dir)); };
for (const id of readdirSync(ROOT)) {
  const dir = join(ROOT, id), link = isRoom(dir) && readJson(linkFile(dir));
  if (link && !link.closed) links.set(link.thread, { dir, link });
}

// ---------- 보내기 ----------
// 참가자마다 웹훅을 하나씩 둬서 이름과 아바타가 따로 보이게 한다 (채널마다 처음 말할 때 만든다)
const hooks = new Map(); // 채널 ID → Promise<웹훅 목록>
async function hookFor(channel, cli) {
  if (!hooks.has(channel)) hooks.set(channel, await rest('GET', `/channels/${channel}/webhooks`));
  const list = hooks.get(channel), name = cli === 'chair' ? '의장' : adapters[cli]?.label ?? cli;
  let h = list.find(h => h.application_id === app.id && h.token && h.name === name);
  // ~/.dugout/.discord/avatars/<cli>.png가 있으면 그걸 쓴다 (저장소에 넣지 않을 그림, 예: 공식 로고). 없으면 저장소의 공개용 그림
  const local = join(HOME_DIR, 'avatars', `${cli}.png`);
  const png = existsSync(local) ? local : new URL(`./avatars/${cli}.png`, import.meta.url);
  const img = existsSync(png) ? readFileSync(png) : null, avatar = img && `data:image/png;base64,${img.toString('base64')}`;
  if (!h) list.push(h = await rest('POST', `/channels/${channel}/webhooks`, { name, avatar }));
  // 아바타 그림이 바뀌었으면 이미 있는 웹훅에도 반영한다 (웹훅마다 마지막으로 올린 그림의 해시를 기억한다)
  const sha = img && createHash('sha1').update(img).digest('hex'), seen = readJson(AVATARS) ?? {};
  if (sha && seen[h.id] !== sha) {
    try { await rest('PATCH', `/webhooks/${h.id}`, { avatar }); } catch (e) { log('아바타를 바꾸지 못함:', e.message); }
    writeFileSync(AVATARS, JSON.stringify({ ...seen, [h.id]: sha }));
  }
  return h;
}
const say = (channel, content, ping) => rest('POST', `/channels/${channel}/messages`, { content, flags: 4, allowed_mentions: { parse: [], users: ping ? [OWNER] : [] } });
async function post(link, { content, as, ping }) {
  if (!as) return say(link.thread, content, ping);
  for (let retry = false; ; retry = true) {
    const h = await hookFor(link.channel, as.cli);
    // flags 4 = 링크 미리보기 끄기. AI가 쓴 글의 멘션은 모두 무시한다
    try { return await rest('POST', `/webhooks/${h.id}/${h.token}?wait=true&thread_id=${link.thread}`, { content, username: as.label, flags: 4, allowed_mentions: { parse: [] } }, { auth: false }); }
    catch (e) { if (e.code !== 10015 || retry) throw e; hooks.delete(link.channel); } // 누가 웹훅을 지웠으면 다시 만든다
  }
}

// 방 기록에서 아직 안 올린 것을 순서대로 올린다. 조각마다 어디까지 올렸는지 저장해서 다시 켜도 이어진다
async function pump(room) {
  const { dir, link } = room;
  const history = loadHistory(dir);
  while (link.sent < history.length) {
    const e = history[link.sent];
    const mine = e.kind === 'user' ? link.pending.indexOf(e.text) : -1;
    const parts = mine >= 0 ? [] : render(e, OWNER); // Discord에서 쓴 글은 이미 스레드에 있다
    while (link.part < parts.length) {
      try { await post(link, parts[link.part]); }
      catch (err) {
        if (err.code === 10003) { link.closed = true; saveLink(room); links.delete(link.thread); log('스레드가 지워져 연결을 끊음:', dir); return; }
        if (err.status !== 400) throw err;
        log('Discord가 받지 않은 메시지를 건너뜀:', err.message); // 다시 보내도 같아서 뒤 발언까지 막힌다
      }
      link.part++; saveLink(room);
    }
    if (mine >= 0) link.pending.splice(mine, 1);
    link.sent++; link.part = 0; saveLink(room);
  }
}
async function tick(room) {
  const { dir, link } = room;
  if (room.busy || Date.now() < (room.waitUntil ?? 0) || !isRoom(dir)) return;
  room.busy = true;
  try {
    // 토론 프로세스가 끝나는 순간 들어온 메시지가 남지 않게
    if (hasInbox(dir)) ensureRunner(dir);
    const size = statSync(join(dir, 'history.jsonl')).size;
    if (size !== room.size) { await pump(room); room.size = size; }
    // 누가 생각 중이면 "입력 중" 표시 (10초 동안 보인다)
    if (lockHolder(dir) && Date.now() - (room.typedAt ?? 0) > 8000 && loadState(dir)?.speaking) {
      room.typedAt = Date.now();
      await rest('POST', `/channels/${link.thread}/typing`).catch(() => {});
    }
    room.fails = 0;
  } catch (e) {
    room.fails = (room.fails ?? 0) + 1;
    const wait = Math.min(60, 2 ** room.fails);
    room.waitUntil = Date.now() + wait * 1000;
    log(`스레드에 올리지 못함, ${wait}초 뒤 다시 시도:`, e.message);
  } finally { room.busy = false; }
}
setInterval(() => { for (const room of links.values()) tick(room); }, 1000);

// ---------- 받기 ----------
// Discord는 긴 글을 붙여 넣으면 message.txt로 바꾼다 → 글 파일은 본문에 붙인다
async function textOf(msg) {
  const out = [msg.content.trim()], skipped = [];
  for (const a of msg.attachments ?? []) {
    if (!/^text\//.test(a.content_type ?? '') || a.size > 200_000) { skipped.push(a.filename); continue; }
    const res = await fetch(a.url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`첨부 파일을 받지 못했습니다: ${a.filename}`);
    out.push((await res.text()).trim());
  }
  return { text: out.filter(Boolean).join('\n\n'), skipped };
}
function deliver(room, text) {
  room.link.pending.push(text); saveLink(room);
  sendToRoom(room.dir, text);
}

// ---------- 명령 ----------
// 명령 처리는 엔진(lib/engine.mjs)이 하고, 여기서는 결과를 Discord에 보여 준다
const seen = msg => rest('PUT', `/channels/${msg.channel_id}/messages/${msg.id}/reactions/${encodeURIComponent('👀')}/@me`).catch(() => {});
const commandOf = msg => parseCommand(msg.content);
// 채널 → 프로젝트 키: 작업 폴더가 있으면 그 폴더(웹과 같은 키), 없으면 채널 ID
// 예전에는 기본 참가자를 채널 ID로 저장했다 (.discord/seats.json) → 처음 쓸 때 옮긴다
const LEGACY_SEATS = readJson(join(HOME_DIR, 'seats.json')) ?? {};
function projectKey(ch, folder = folderFor(ch.name, ch.id)) {
  const key = folder?.cwd ? tilde(folder.cwd) : `discord:${ch.id}`;
  if (!hasSeats(key)) {
    const old = LEGACY_SEATS[ch.id] ?? (key !== `discord:${ch.id}` && hasSeats(`discord:${ch.id}`) ? seatsOf(`discord:${ch.id}`) : null);
    if (old) saveSeats(key, old);
  }
  return key;
}
async function show(res, msg, room) {
  if (res.send) { deliver(room, res.send); await seen(msg); }
  if (res.ack) await seen(msg);
  if (res.closed) { room.link.closed = true; saveLink(room); links.delete(msg.channel_id); }
  if (res.text) for (const part of split(res.text)) await say(msg.channel_id, part);
  if (res.closed) await rest('PATCH', `/channels/${msg.channel_id}`, { archived: true }).catch(() => {});
}

async function folderCommand(args, ch) {
  if (args) {
    if (['없음', 'none'].includes(args.toLowerCase())) saveFolder(ch.id, 'none');
    else {
      let p;
      if (/^[~/.]/.test(args)) { try { p = checkCwd(args); } catch (e) { return say(ch.id, e.message); } }
      else {
        const hits = byFolderName(args);
        if (hits.length !== 1) return say(ch.id, hits.length ? `이름이 같은 폴더가 여럿입니다: ${hits.map(tilde).join(', ')}\n경로로 지정해 주세요. 예: \`!폴더 ${tilde(hits[0])}\`` : `"${args}" 폴더를 찾지 못했습니다. 경로로 지정해 주세요. 예: \`!폴더 ~/20_Dev/${args}\``);
        p = hits[0];
      }
      saveFolder(ch.id, tilde(p));
    }
  }
  const f = folderFor(ch.name, ch.id);
  if (!f) return say(ch.id, `이 채널(#${ch.name})에 맞는 작업 폴더를 못 찾았습니다.\n${NOT_FOUND}`);
  if (f.error) return say(ch.id, f.error);
  return say(ch.id, `이 채널의 작업 폴더: **${f.cwd ? tilde(f.cwd) : '없음 (폴더 없이 토론)'}**${args ? '\n-# 다음 토론부터 적용' : '\n-# 바꾸려면 !폴더 경로'}`);
}

// 스레드의 방이 어느 프로젝트인지 (예전 방은 state에 없어서 채널로 찾는다)
async function roomProject(room) {
  if (loadState(room.dir)?.project) return undefined;
  return projectKey(await rest('GET', `/channels/${room.link.channel}`));
}

// ---------- 시작 전 토론 ----------
// "!토론 주제"는 바로 시작하지 않는다. 스레드를 열어 방식과 각자 할 일을 먼저 보여 주고, 주인이 고치거나 [시작]을 눌러야 방을 만든다.
// drafts.json = { 스레드 ID: { channel, key, cwd, text, title, seats, style, roles, files } } (역할을 정하기 전이면 style이 없다)
const DRAFTS = join(HOME_DIR, 'drafts.json');
const drafts = readJson(DRAFTS) ?? {};
const saveDrafts = () => writeFileSync(DRAFTS, JSON.stringify(drafts));
const planning = new Set(); // 지금 역할을 정하고 있는 스레드
const BUTTONS = [{ type: 1, components: [{ type: 2, style: 3, label: '시작', custom_id: 'draft:start' }, { type: 2, style: 2, label: '취소', custom_id: 'draft:cancel' }] }];
async function showDraft(id) {
  const parts = split(draftText(drafts[id]));
  for (const [i, content] of parts.entries()) await rest('POST', `/channels/${id}/messages`, { content, flags: 4, allowed_mentions: { parse: [] }, ...(i === parts.length - 1 && { components: BUTTONS }) });
}
// 역할을 정하는 데 시간이 걸려서 기다리지 않는다 (그사이 다른 메시지를 받는다)
function plan(id, make) {
  planning.add(id);
  const typing = setInterval(() => rest('POST', `/channels/${id}/typing`).catch(() => {}), 8000);
  rest('POST', `/channels/${id}/typing`).catch(() => {});
  make().then(async next => {
    if (!drafts[id]) return; // 그사이 취소했다
    drafts[id] = { ...drafts[id], ...next }; saveDrafts();
    await showDraft(id);
  }).catch(async e => { log('역할을 정하지 못함:', e.message); await say(id, `역할을 정하지 못했습니다. ${e.message}`).catch(() => {}); })
    .finally(() => { clearInterval(typing); planning.delete(id); });
}
async function onDraft(id, command, msg) {
  const d = drafts[id];
  if (command?.name === '취소') {
    delete drafts[id]; saveDrafts();
    await say(id, '토론을 시작하지 않고 닫았습니다.');
    return rest('PATCH', `/channels/${id}`, { archived: true }).catch(() => {});
  }
  if (planning.has(id)) return say(id, '-# 역할을 정하는 중입니다. 끝나면 보여 드립니다.');
  if (command?.name === '시작' && d.style) {
    delete drafts[id]; saveDrafts();
    try { return await startRoom({ channel: d.channel, thread: id, key: d.key, cwd: d.cwd, seats: d.seats, title: d.title, roles: d.roles, files: d.files, text: d.text }); }
    catch (e) { drafts[id] = d; saveDrafts(); throw e; }
  }
  if (command?.name === '역할' && d.style) {
    const r = draftRole(d, command.args);
    if (r.text) { for (const part of split(r.text)) await say(id, part); return; }
    drafts[id] = r.draft; saveDrafts();
    return showDraft(id);
  }
  if (command && command.name !== '시작') return say(id, '아직 시작하지 않은 토론입니다. 쓸 수 있는 명령: `!시작`, `!취소`, `!역할`\n-# 역할을 고치려면 명령 없이 그냥 말하세요. 참가자를 바꾸려면 `!취소`한 뒤 채널에서 `!초대`, `!내보내기`를 쓰세요.');
  // 정하던 중에 봇이 꺼졌으면 처음부터 다시 정한다
  if (!d.style) return plan(id, () => makeDraft({ ...d, style: d.asked }));
  const { text } = await textOf(msg);
  if (!text) return;
  await seen(msg);
  plan(id, () => reviseDraft(d, text));
}
// 방을 만들어 스레드에 잇고 첫 글을 보낸다
async function startRoom({ channel, thread, key, cwd, task, seats, title, roles, files, text, note = '', hint = '' }) {
  const { dir, header } = openRoom({ key, cwd, task, seats, title, roles, files });
  const fresh = { dir, link: { channel, thread, sent: 0, part: 0, pending: [] } };
  saveLink(fresh);
  await say(thread, `-# ${header}${note}${hint}`).catch(e => log(e.message));
  links.set(thread, fresh);
  deliver(fresh, text);
  log(`새 ${task ? '작업' : '토론'}:`, dir);
}

async function onMessage(msg) {
  if (msg.author?.id !== OWNER || msg.webhook_id || ![0, 19].includes(msg.type)) return;
  if (!msg.guild_id) return onDirect(msg);
  const room = links.get(msg.channel_id);
  if (room && !isRoom(room.dir)) { links.delete(msg.channel_id); return say(msg.channel_id, '이 토론방은 지워졌습니다. 채널에서 새로 시작해 주세요.'); }

  const command = commandOf(msg);
  if (command?.name === '브리핑') return briefingCommand(command.args, msg);
  if (command?.name === '알림') return notifyCommand(command.args, msg);

  if (!room && drafts[msg.channel_id]) return onDraft(msg.channel_id, command, msg);

  // 스레드에 쓴 글: 진행 중이면 끼어들기, 끝났으면 이어서 토론
  if (room) {
    if (command) return show(await roomCommand(room.dir, command, { project: await roomProject(room) }), msg, room);
    const { text, skipped } = await textOf(msg);
    if (text) {
      deliver(room, text);
      await seen(msg);
    }
    if (skipped.length) await say(msg.channel_id, `-# 글 파일만 전달할 수 있어서 뺐습니다: ${skipped.join(', ')}`);
    return;
  }

  // 채널에 쓴 글: 새 토론
  const ch = await rest('GET', `/channels/${msg.channel_id}`);
  if (ch.type !== 0) return;
  const task = command?.name === '작업', debate = isStyle(command?.name) && !!command.args; // "!토론"만 쓰면 어떤 토론이 있는지 알려 준다
  if (command?.name === '폴더') return folderCommand(command.args, ch);
  if (command && !task && !debate) { for (const part of split((await projectCommand(projectKey(ch), command)).text)) await say(ch.id, part); return; }
  const folder = folderFor(ch.name, ch.id);
  const what = task ? '작업' : '토론';
  if (!folder) return say(ch.id, `이 채널(#${ch.name})에 맞는 작업 폴더를 못 찾아서 ${what}을 시작하지 않았습니다.\n${NOT_FOUND}`);
  if (folder.error) return say(ch.id, folder.error);
  if (task && !folder.cwd) return say(ch.id, `작업은 작업 폴더가 있어야 합니다. 이 채널은 폴더 없이 토론하는 채널입니다.\n${NOT_FOUND}`);
  const { text: raw, skipped } = await textOf(command ? { ...msg, content: command.args } : msg);
  const key = projectKey(ch, folder);
  const ready = await prepareRoom({ key, text: raw, task });
  if (ready.error) return say(ch.id, ready.error);

  const thread = await rest('POST', `/channels/${ch.id}/messages/${msg.id}/threads`, { name: task ? `🛠️ ${ready.title}` : ready.title, auto_archive_duration: 10080 });
  const note = skipped.length ? ` · 전달 안 된 파일: ${skipped.join(', ')}` : '';
  try {
    if (debate) {
      const base = { key, cwd: folder.cwd, text: ready.text, title: ready.title, seats: ready.seats }, style = command.name;
      drafts[thread.id] = { channel: ch.id, ...base, asked: style }; saveDrafts();
      await say(thread.id, `-# 주제에 맞춰 각자 할 일을 정하고 있습니다. 시작하기 전에 먼저 보여 드립니다.${note}`);
      return plan(thread.id, () => makeDraft({ ...base, style }));
    }
    await startRoom({ channel: ch.id, thread: thread.id, key, cwd: folder.cwd, task, seats: ready.seats, title: ready.title, text: ready.text, note, hint: task ? '' : '\n-# 다음에 역할을 나눠서 토론하려면 채널에서 `!토론 주제`' });
  } catch (e) { await say(thread.id, `${what}을 시작하지 못했습니다. ${e.message}`); }
}

// ---------- Orca 채팅 알림 ----------
// Orca의 채팅·터미널이 일을 마치고, 사용자가 10분 동안 이어서 시키지도 웹에서 열어 보지도 않으면 주인에게 DM으로 마지막 답을 보낸다. 그 DM에 답장하면 그 채팅에 그대로 들어간다.
// orca.json = { 알림 메시지 ID: Orca 세션 ID | { brief: 브리핑 항목들 } } (최근 것만 남긴다)
const ORCA_MAP = join(HOME_DIR, 'orca.json');
const KEEP_MSGS = 500;
let dm = null; // 주인과의 DM 채널 ID
const dmChannel = async () => dm ??= (await rest('POST', '/users/@me/channels', { recipient_id: OWNER })).id;
const notified = readJson(ORCA_MAP) ?? {};
function remember(ids, agent) {
  for (const id of ids) notified[id] = agent;
  const keys = Object.keys(notified);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_MSGS))) delete notified[k];
  writeFileSync(ORCA_MAP, JSON.stringify(notified));
}
async function notifyDone(a) {
  const ch = await dmChannel();
  const head = `✅ **${a.projectName ?? '?'}**${a.branch && a.branch !== 'main' ? ` · ${a.branch}` : ''} · ${a.title ?? ''}`;
  const parts = split(`${head}\n${(await fullAnswer(a))?.trim() || '-# (마지막 답을 못 읽었습니다)'}`);
  const tail = '-# 이 메시지에 답장하면 그 Orca 채팅으로 보냅니다';
  if (parts.at(-1).length + tail.length + 1 <= 2000) parts[parts.length - 1] += `\n${tail}`; else parts.push(tail);
  const ids = [];
  for (const content of parts.slice(0, 5)) ids.push((await rest('POST', `/channels/${ch}/messages`, { content, flags: 4, allowed_mentions: { parse: [] } })).id);
  remember(ids, a.id);
}
// 답에는 코드와 작업 내용이 들어 있어서 기본은 꺼짐이다. 사용자가 !알림 켜기를 쓴 경우에만 Discord로 보낸다. notify.json = { on: true }
const NOTIFY = join(HOME_DIR, 'notify.json');
const WAIT = Number(process.env.DUGOUT_NOTIFY_WAIT ?? 10 * 60_000); // 대화 중인 채팅의 답까지 다 보내지 않게 기다리는 시간
function notifyCommand(args, msg) {
  const on = ['켜기', 'on'].includes(args.toLowerCase());
  if (on || ['끄기', '없음', 'off'].includes(args.toLowerCase())) writeFileSync(NOTIFY, JSON.stringify({ on }));
  return say(msg.channel_id, !readJson(NOTIFY)?.on ? '채팅 알림이 꺼져 있습니다. 열린 채팅의 답을 Discord로 보내지 않습니다.\n-# 켜려면 `!알림 켜기` (모든 Orca 채팅의 마지막 답이 이 DM에 올라옵니다)'
    : `채팅이 끝나고 ${Math.round(WAIT / 60_000)}분 동안 이어서 시키거나 열어 보지 않으면 DM으로 알립니다.\n-# 끄려면 \`!알림 끄기\``);
}
// 5초마다 상태를 보고, 일하는 중 → 끝남으로 바뀐 것만 알린다 (봇을 켤 때 이미 끝나 있던 것은 알리지 않는다)
const lastState = new Map(), pending = new Map(); // pending: 채팅 ID → 끝난 시각. 다시 일하거나 닫히면 지운다
let watching = false;
setInterval(async () => {
  if (watching) return;
  if (readJson(NOTIFY)?.on !== true) { lastState.clear(); pending.clear(); return; } // 꺼져 있으면 채팅을 읽지도 않는다
  watching = true;
  try {
    const list = await orcaAgents();
    if (!list) return;
    for (const a of list) {
      const was = lastState.get(a.id);
      lastState.set(a.id, a.status);
      if (a.status === 'working') { pending.delete(a.id); continue; }
      if (was === 'working') pending.set(a.id, Date.now());
      const done = pending.get(a.id);
      if (done == null || Date.now() - done < WAIT) continue;
      pending.delete(a.id);
      if (readJson(NOTIFY)?.on !== true || sessionSeenAt(a.id) >= done) continue;
      await notifyDone(a).catch(e => log('Orca 알림 실패:', e.message));
    }
    for (const id of pending.keys()) if (!list.some(a => a.id === id)) pending.delete(id);
  } finally { watching = false; }
}, 5000);

// ---------- 브리핑 ----------
// !브리핑: 안 본 답과 남은 일을 정리해 DM으로 보낸다. !브리핑 9시: 매일 그 시각에. !브리핑 끄기
const BRIEF = join(HOME_DIR, 'briefing.json'); // { time: "09:00", last: 마지막으로 보낸 날 }
const saveBrief = v => writeFileSync(BRIEF, JSON.stringify(v));
let briefingNow = null; // 겹쳐 돌지 않게
async function sendBriefing(asked) {
  const b = await briefing({ todo: true });
  if (!b.items.length && !b.todos.length) return asked && say(await dmChannel(), '📋 안 본 답도, 남은 일도 없습니다.');
  const ch = await dmChannel(), ids = [];
  for (const content of split(renderBriefing(b))) ids.push((await say(ch, content)).id);
  remember(ids, { brief: b.items.map(({ kind, id, title }) => ({ kind, id, title })) });
}
const runBriefing = asked => briefingNow ??= sendBriefing(asked).finally(() => { briefingNow = null; });
async function briefingCommand(args, msg) {
  const at = msg.channel_id, cfg = readJson(BRIEF);
  if (['끄기', '없음', 'off'].includes(args.toLowerCase())) { saveBrief({}); return say(at, '매일 보내는 브리핑을 껐습니다. `!브리핑`을 쓰면 그때 한 번 보냅니다.'); }
  if (args) {
    const time = parseTime(args);
    if (!time) return say(at, '시각을 24시간제로 적어 주세요. 예: `!브리핑 9시`, `!브리핑 21:30` · 끄려면 `!브리핑 끄기`');
    // 오늘 그 시각이 이미 지났으면 내일부터
    const now = new Date();
    saveBrief({ time, last: isDue({ time }, now) ? dayOf(now) : undefined });
    return say(at, `매일 ${time}에 브리핑을 DM으로 보냅니다.\n-# 끄려면 \`!브리핑 끄기\` · 그 시각에 컴퓨터가 자고 있으면 깨어났을 때 보냅니다`);
  }
  await seen(msg);
  // 정리에 시간이 걸려서 기다리지 않는다 (그사이 다른 메시지를 받는다)
  runBriefing(true).then(() => msg.guild_id && say(at, `-# 브리핑을 DM으로 보냈습니다.${cfg?.time ? '' : ' 매일 받으려면 `!브리핑 9시`'}`)).catch(async e => { log('브리핑 실패:', e.message); await say(at, `브리핑을 만들지 못했습니다. ${e.message}`).catch(() => {}); });
}
let briefRetry = 0;
setInterval(() => {
  const cfg = readJson(BRIEF), now = new Date();
  if (!isDue(cfg, now) || briefingNow || Date.now() < briefRetry) return;
  briefRetry = Date.now() + 10 * 60_000; // 실패하면 10분 뒤 다시
  runBriefing(false).then(() => { const c = readJson(BRIEF); if (c?.time) saveBrief({ ...c, last: dayOf(now) }); briefRetry = 0; }).catch(e => log('브리핑 실패, 10분 뒤 다시:', e.message));
}, 20_000);
async function replyBriefing(items, msg) {
  const { text } = await textOf(msg);
  const list = parseReplies(text, items.length);
  if (!list.length) return say(msg.channel_id, '-# 몇 번에 보낼지 모르겠습니다. `1/ 응 2/ 커밋해`처럼 번호를 붙여 주세요.');
  const out = [];
  for (const { n, text } of list) {
    const it = items[n - 1];
    try { out.push(`✅ ${n}. ${it.title} · ${await reply(it, text)}`); } catch (e) { out.push(`❌ ${n}. ${it.title} · ${e.message}`); }
  }
  for (const part of split(out.join('\n'))) await say(msg.channel_id, part);
}
// DM에 쓴 글: 알림에 답장한 것만 그 채팅으로 보낸다
async function onDirect(msg) {
  const command = commandOf(msg);
  if (command?.name === '브리핑') return briefingCommand(command.args, msg);
  if (command?.name === '알림') return notifyCommand(command.args, msg);
  const agent = notified[msg.message_reference?.message_id];
  if (!agent) return say(msg.channel_id, '-# 보낼 곳을 모르겠습니다. 받은 알림이나 브리핑에 답장으로 써 주세요. 브리핑은 `!브리핑`으로 받습니다.');
  if (agent.brief) return replyBriefing(agent.brief, msg);
  const { text, skipped } = await textOf(msg);
  if (!text) return;
  try { await sendToAgent(agent, text); await seen(msg); }
  catch (e) { await say(msg.channel_id, `보내지 못했습니다. ${e.message}`); }
  if (skipped.length) await say(msg.channel_id, `-# 글 파일만 전달할 수 있어서 뺐습니다: ${skipped.join(', ')}`);
}

// 온 순서대로 하나씩 처리한다
let queue = Promise.resolve();
const enqueue = msg => queue = queue.then(() => onMessage(msg)).catch(async e => {
  log('메시지 처리 실패:', e.message);
  await say(msg.channel_id, `메시지를 처리하지 못했습니다. ${e.message}`).catch(() => {});
});

// ---------- "/" 메뉴와 버튼 ----------
// 3초 안에 답해야 해서 먼저 "/토론 …"이라고 썼다는 메시지를 남기고, 그 메시지를 "!토론 …"이라고 쓴 글처럼 처리한다
async function onInteraction(i) {
  const user = i.member?.user ?? i.user;
  const answer = (type, data) => rest('POST', `/interactions/${i.id}/${i.token}/callback?with_response=true`, { type, data }, { auth: false });
  if (user?.id !== OWNER) return answer(4, { content: '이 봇은 앱을 만든 사람의 명령만 받습니다.', flags: 64 });
  const as = (id, content) => enqueue({ id, content, channel_id: i.channel_id, guild_id: i.guild_id, type: 0, author: { id: OWNER }, attachments: [] });
  if (i.type === 2) {
    const text = slashText(i.data);
    const r = await answer(4, { content: `/${text.slice(1)}`, flags: 4, allowed_mentions: { parse: [] } });
    return as(r.resource.message.id, text);
  }
  if (i.type === 3 && ['draft:start', 'draft:cancel'].includes(i.data.custom_id)) {
    await answer(7, { components: [] }); // 두 번 누르지 않게 버튼을 뗀다
    return as(i.message.id, i.data.custom_id === 'draft:start' ? '!시작' : '!취소');
  }
}
rest('PUT', `/applications/${app.id}/commands`, SLASH).catch(e => log('"/" 메뉴를 등록하지 못함:', e.message));

// 서버마다 처음 한 번, 무엇을 할 수 있는지 알린다. welcomed.json = [서버 ID]
const WELCOMED = join(HOME_DIR, 'welcomed.json');
async function welcome(g) {
  const done = readJson(WELCOMED) ?? [];
  if (g.unavailable || done.includes(g.id)) return;
  const at = g.system_channel_id ?? g.channels?.find(c => c.type === 0)?.id;
  if (!at) return;
  writeFileSync(WELCOMED, JSON.stringify([...done, g.id]));
  await say(at, '**AI들에게 토론시키기**\n- 프로젝트 이름과 같은 채널에 주제를 쓰면 AI들이 토론을 시작합니다.\n- 어떤 토론이 있는지 보려면 `/토론` 또는 `!토론`\n- 파일을 고치게 하려면 `/작업` 또는 `!작업`\n-# 입력칸에 `/`를 치면 모든 명령과 설명이 나옵니다');
}

let gateway;
for (let i = 0; !gateway; i++) {
  try { gateway = (await rest('GET', '/gateway/bot')).url; }
  catch (e) { if (i >= 5) die(`Discord에 접속하지 못했습니다. ${e.message}`); await sleep(1000 * 2 ** i); }
}
connectGateway({
  token: config.token, url: gateway, log, onFatal: die,
  onEvent(type, d) {
    if (type === 'READY') log(`연결됨: ${d.user.username}${d.guilds.length ? '' : `\n아직 들어간 서버가 없습니다. 초대 주소:\n${inviteUrl(app.id)}`}`);
    if (type === 'RESUMED') log('다시 연결됨');
    if (type === 'MESSAGE_CREATE') enqueue(d);
    if (type === 'INTERACTION_CREATE') onInteraction(d).catch(e => log('"/" 명령 처리 실패:', e.message));
    if (type === 'GUILD_CREATE') welcome(d).catch(e => log('안내를 올리지 못함:', e.message));
  },
});
