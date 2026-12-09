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
import { join, basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ROOT, newRoomId, isRoom, createRoom, loadState, saveState, loadHistory, appendHistory, makeMember, relabel, cliOf, postToInbox, postControl, applyControlIfIdle, hasInbox, lockHolder, acquireLock, releaseLock } from '../lib/room.mjs';
import { ensureRunner } from '../lib/runner.mjs';
import { projectFolders, tilde, checkCwd } from '../lib/folders.mjs';
import { adapters, BASE } from '../adapters/index.mjs';
import { makeRest, connectGateway } from './api.mjs';
import { render } from './format.mjs';
import { CHOICES, parseSeats, findMembers, showSeat, cliFor } from './members.mjs';
import { canIsolate } from '../lib/sandbox.mjs';
import { makeWorktree, workDir, mergeWorktree, discardWorktree, changes, diffOf } from '../lib/worktree.mjs';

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
const inviteUrl = id => `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot&permissions=${PERMS}`;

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
const NOT_FOUND = '`!폴더 경로`(예: `!폴더 ~/20_Dev/wizord`)나 `!폴더 폴더이름`으로 지정해 주세요. 폴더 없이 토론하려면 `!폴더 없음`.';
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

// ---------- 채널별 기본 참가자 ----------
const SEATS = join(HOME_DIR, 'seats.json'); // { 채널 ID: [{ cli, model, isolated }] }
const seatsOf = channel => readJson(SEATS)?.[channel] ?? BASE.map(cli => ({ cli, model: null }));
const saveSeats = (channel, seats) => writeFileSync(SEATS, JSON.stringify({ ...readJson(SEATS), [channel]: seats }, null, 2));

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
  const list = hooks.get(channel), name = adapters[cli]?.label ?? cli;
  let h = list.find(h => h.application_id === app.id && h.token && h.name === name);
  if (!h) {
    const png = new URL(`./avatars/${cli}.png`, import.meta.url);
    const avatar = existsSync(png) ? `data:image/png;base64,${readFileSync(png, 'base64')}` : undefined;
    list.push(h = await rest('POST', `/channels/${channel}/webhooks`, { name, avatar }));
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
  postToInbox(room.dir, text);
  ensureRunner(room.dir);
}

// ---------- 명령 ----------
// "!초대 이름"처럼 느낌표에 글자가 바로 붙은 메시지. 모르는 명령도 토론으로 넘기지 않는다 (오타로 토론이 시작되지 않게)
// 영어 명령은 한국어 명령으로 바꿔 처리한다
const ENGLISH = { participants: '참가자', members: '참가자', invite: '초대', kick: '내보내기', remove: '내보내기', isolate: '격리', unisolate: '격리해제', stop: '중단', folder: '폴더', help: '명령어', task: '작업', order: '순서', merge: '머지', discard: '버리기', debate: '토론', review: '토론' };
const commandOf = msg => {
  const m = msg.content.trim().match(/^!([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  const name = m[1].normalize('NFC').toLowerCase();
  return { name: ENGLISH[name] ?? name, args: m[2]?.trim() ?? '' };
};
const seen = msg => rest('PUT', `/channels/${msg.channel_id}/messages/${msg.id}/reactions/${encodeURIComponent('👀')}/@me`).catch(() => {});

const HELP_ISOLATE = '-# 격리된 참가자는 파일을 못 읽고 대화만 보고 말합니다. 다른 참가자가 인용한 내용은 전달됩니다.';
const COMMANDS = '`!참가자`, `!초대 이름`, `!내보내기 이름`, `!순서 이름`, `!격리 이름`, `!격리해제 이름`, `!폴더`';
const TASK_HELP = '`!작업 [이름] 할 일`: 토론 없이 AI 하나가 작업 폴더의 파일을 고칩니다. git 저장소면 작업마다 브랜치(워크트리)를 따로 만들어 원래 폴더는 그대로 둡니다. 이름을 빼면 참가자 목록의 맨 앞(⭐)이 맡습니다.';
const ENGLISH_HELP = '-# 영어로도 됩니다: !participants, !invite, !kick, !order, !isolate, !unisolate, !folder, !task, !debate(!review), !stop, !merge, !discard';
// 채널의 기본 참가자를 방 참가자처럼 다룬다 (같은 CLI가 여럿이면 claude, claude-2 … 번호로 고른다)
const asMembers = seats => seats.map((s, i) => {
  const n = seats.slice(0, i + 1).filter(x => x.cli === s.cli).length, many = seats.filter(x => x.cli === s.cli).length > 1;
  return { ...s, id: n === 1 ? s.cli : `${s.cli}-${n}`, label: adapters[s.cli].label + (many ? ` ${n}` : ''), seat: s };
});
const showSeats = channel => `이 채널의 참가자 (말하는 순서): **${asMembers(seatsOf(channel)).map((m, i) => showSeat(m, m.label) + (i ? '' : ' ⭐')).join(', ')}**\n-# ⭐ 토론에서 먼저 말하고, 이름 없이 \`!작업\`을 쓰면 맡습니다. 바꾸려면 \`!순서 이름\``;
// 이름을 적은 순서대로 앞에 세운다. 적지 않은 참가자는 원래 순서대로 뒤에 붙는다
function reorder(seats, args) {
  const front = words(args).map(w => findMembers(w, asMembers(seats))[0].seat);
  return [...new Set([...front, ...seats])];
}
const words = text => text.split(/[\s,]+/).filter(Boolean);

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

async function channelCommand({ name, args }, ch) {
  const channel = ch.id;
  if (name === '폴더') return folderCommand(args, ch);
  if (name === '참가자') return say(channel, `${showSeats(channel)}\n-# 다음 토론부터 이 참가자들이 말합니다 · 부를 수 있는 참가자: ${CHOICES} · 모델은 클로드:opus처럼`);
  if (!args || !['초대', '내보내기', '순서', '격리', '격리해제'].includes(name)) return say(channel, `채널에서 쓸 수 있는 명령: ${COMMANDS}, \`!작업 [이름] 할 일\`\n-# 채널에 쓰면 다음 토론부터 적용됩니다. \`!중단\`은 스레드에서 씁니다.\n${TASK_HELP}\n${ENGLISH_HELP}`);
  if (name === '격리' && !canIsolate()) return say(channel, '격리는 macOS나 bubblewrap(bwrap)이 설치된 Linux에서만 됩니다.');
  let seats = seatsOf(channel);
  try {
    if (name === '초대') seats = [...seats, ...await parseSeats(args)];
    else if (name === '순서') seats = reorder(seats, args);
    else {
      const picked = new Set(findMembers(args, asMembers(seats)).map(m => m.seat));
      if (name === '내보내기') {
        if (seats.length - picked.size < 2) return say(channel, '토론은 둘 이상이 있어야 합니다. 먼저 다른 참가자를 초대해 주세요.');
        seats = seats.filter(s => !picked.has(s));
      } else for (const s of picked) s.isolated = name === '격리' || undefined;
    }
  } catch (e) { return say(channel, e.message.replace('이 토론에 없는', '이 채널에 없는')); }
  saveSeats(channel, seats);
  return say(channel, `${showSeats(channel)}\n-# 다음 토론부터 적용${name.startsWith('격리') ? `\n${HELP_ISOLATE}` : ''}`);
}

// 작업 스레드: AI 하나가 워크트리(또는 작업 폴더)에서 일한다
async function taskCommand({ name, args }, msg, room) {
  const reply = text => say(msg.channel_id, text);
  const { dir } = room, st = loadState(dir), wt = st.worktree, me = st.members[0];
  if (name === '중단') {
    const pid = lockHolder(dir);
    if (pid) process.kill(pid, 'SIGINT'); else await reply('진행 중인 작업이 없습니다.');
  } else if (name === '참가자') await reply(`이 작업은 **${showSeat({ cli: me.cli ?? me.id, model: me.model, isolated: me.isolated }, me.label)}**가 맡고 있습니다.\n-# 다른 AI에게 시키려면 채널에서 \`!작업 이름 할 일\`로 새 작업을 여세요.`);
  else if (name === '폴더') await reply(wt ? `작업 폴더: **${tilde(st.cwd)}** (브랜치 \`${wt.branch}\`)\n-# 원래 폴더 ${tilde(wt.repo)}는 \`!머지\` 전까지 그대로입니다.` : `작업 폴더: **${tilde(st.cwd)}**\n-# git 저장소가 아니라서 이 폴더를 바로 고칩니다.`);
  else if (name === '머지' || name === '버리기') {
    if (!wt) return reply('git 저장소가 아니라서 작업 폴더를 바로 고쳤습니다. 합치거나 버릴 브랜치가 없습니다.');
    if (wt.done) return reply('이미 끝난 작업입니다.');
    if (lockHolder(dir)) return reply('AI가 아직 일하는 중입니다. 끝나길 기다리거나 `!중단`한 뒤 다시 해 주세요.');
    let text;
    try {
      if (name === '버리기') { discardWorktree(wt); text = `🗑️ 작업을 버렸습니다. 원래 폴더 ${tilde(wt.repo)}는 그대로입니다.`; }
      else {
        const r = mergeWorktree(wt, `chore: ${st.title}`.slice(0, 50));
        text = r.nothing ? '바뀐 게 없어서 합칠 것이 없습니다. 작업을 닫았습니다.' : `✅ ${tilde(wt.repo)}의 \`${r.into}\` 브랜치에 합쳤습니다 (커밋 ${r.merged}개).`;
      }
    } catch (e) { return reply(e.message); }
    // 열려 있는 방 기록에 끝났다고 남기고 스레드는 닫는다
    const fresh = loadState(dir); fresh.worktree = { ...wt, done: name === '머지' ? 'merged' : 'discarded' }; saveState(dir, fresh);
    room.link.closed = true; saveLink(room); links.delete(msg.channel_id);
    await reply(`${text}\n-# 이 스레드는 끝났습니다. 새 작업은 채널에서 \`!작업\`으로 여세요.`);
    await rest('PATCH', `/channels/${msg.channel_id}`, { archived: true }).catch(() => {});
  } else if (name === '토론') await switchMode(room, msg, 'debate', args);
  else await reply(`작업 스레드에서 쓸 수 있는 명령: \`!토론 [할 말]\`(다른 AI들이 리뷰), \`!머지\`, \`!버리기\`, \`!중단\`, \`!참가자\`, \`!폴더\`\n-# 더 시킬 일은 명령 없이 그냥 쓰세요.\n${ENGLISH_HELP}`);
}

// 같은 스레드에서 토론 ↔ 작업을 바꾼다. 워크트리는 처음 작업으로 바꿀 때 만들어 !머지·!버리기까지 유지한다
// 바꿀 때마다 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 규칙도 바뀐다). 앞 기록은 새 세션이 다시 받는다
const carriedNote = wt => { const n = Object.keys(wt?.carried ?? {}).length; return n ? ` · 원래 폴더의 커밋 안 된 변경 ${n}개도 가져감` : ''; };
const lastProposer = (st, history) => st.proposal?.by ?? history.findLast(e => e.kind === 'ai' && e.proposal)?.id;
async function switchMode(room, msg, to, args) {
  const reply = text => say(msg.channel_id, text);
  const { dir } = room;
  if (loadState(dir).worktree?.done) return reply('이미 끝난 작업입니다. 새 작업은 채널에서 `!작업`으로 여세요.');
  if (!acquireLock(dir)) return reply(`${loadState(dir).mode === 'solo' ? 'AI가 일하는' : '토론하는'} 중입니다. 끝나길 기다리거나 \`!중단\`한 뒤 다시 해 주세요.`);
  let text;
  try {
    const st = loadState(dir), history = loadHistory(dir);
    const taken = new Set([...st.members, ...(st.debaters ?? [])].map(m => m.id).concat(history.filter(e => e.id).map(e => e.id)));
    if (to === 'solo') {
      if (!st.worktree && (st.cwd === dir || st.cwd.startsWith(ROOT + '/'))) return reply('작업 폴더 없이 토론한 스레드라서 작업으로 바꿀 수 없습니다. 작업 폴더가 있는 채널에서 `!작업`으로 여세요.');
      // 첫 단어가 이름이면 그 AI, 아니면 결론을 제안한 AI가 맡는다
      const [first = '', ...more] = args.split(/[ \t]+/);
      let worker, rest = args;
      if (first && cliFor(first.split(':')[0].replace(/\d+$/, ''))) {
        rest = more.join(' ').trim();
        try { if (first.includes(':')) throw 0; worker = findMembers(first, st.members)[0]; }
        catch {
          const [seat] = await parseSeats(first);
          worker = makeMember(seat.model ? `${seat.cli}:${seat.model}` : seat.cli, true, taken);
          if (st.members.some(m => cliOf(m) === seat.cli && m.isolated)) worker.isolated = true;
        }
      } else worker = st.members.find(m => m.id === lastProposer(st, history)) ?? st.members[0];
      if (!st.worktree) {
        const wt = makeWorktree(st.cwd, basename(dir));
        if (wt) { st.worktree = wt; st.cwd = workDir(wt); }
      }
      st.debaters = st.members.map(m => ({ ...m, sessionId: null }));
      st.members = [{ ...worker, sessionId: null }]; relabel(st.members);
      st.mode = 'solo';
      const wt = st.worktree;
      appendHistory(dir, history, { kind: 'system', event: 'mode', text: `작업 모드로 바꿨습니다. ${st.members[0].label}${st.members[0].isolated ? ' 🔒' : ''}가 맡습니다 · ${wt ? `브랜치 ${wt.branch}에서 고칩니다${carriedNote(wt)}` : 'git 저장소가 아니라서 작업 폴더를 바로 고칩니다'}` });
      text = rest || '위 토론의 결론대로 작업해 줘.';
    } else {
      // 토론할 참가자: 작업으로 바꾸기 전 참가자, 처음부터 작업이었으면 채널 참가자
      const worker = st.members[0];
      const members = st.debaters ?? seatsOf(room.link.channel).map(s => Object.assign(makeMember(s.model ? `${s.cli}:${s.model}` : s.cli, true, taken), s.isolated ? { isolated: true } : {}));
      if (members.length < 2) return reply('토론은 둘 이상이 있어야 합니다. 채널에서 `!초대`로 참가자를 늘려 주세요.');
      st.members = members.map(m => ({ ...m, sessionId: null })); relabel(st.members);
      st.debaters = null; st.mode = 'debate'; st.first = st.members[0].id;
      st.proposal = null; st.proposalCount = 0; st.votes = {};
      const files = st.worktree ? changes(st.worktree) : [];
      const diff = st.worktree ? diffOf(st.worktree) : '';
      appendHistory(dir, history, { kind: 'system', event: 'mode', diff: diff || undefined,
        text: `토론 모드로 바꿨습니다. ${st.members.map(m => m.label).join(', ')}가 ${worker.label}의 작업을 리뷰합니다${st.worktree ? ` · 바뀐 파일 ${files.length}개` : ''}` });
      text = args || (diff ? '작업한 내용을 리뷰해 줘. 바뀐 내용은 바로 위 [알림]의 diff야.' : '작업한 내용을 리뷰해 줘.');
    }
    saveState(dir, st);
  } catch (e) { return reply(e.message); }
  finally { releaseLock(dir); }
  deliver(room, text);
  await seen(msg);
}

async function threadCommand({ name, args }, msg, room) {
  const { dir } = room;
  if (loadState(dir).mode === 'solo') return taskCommand({ name, args }, msg, room);
  if (name === '작업') return switchMode(room, msg, 'solo', args);
  if (['머지', '버리기', '폴더'].includes(name) && loadState(dir).worktree) return taskCommand({ name, args }, msg, room);
  const reply = text => say(msg.channel_id, text);
  const { members, first } = loadState(dir);
  if (name === '중단' || name === 'stop') {
    const pid = lockHolder(dir);
    if (pid) process.kill(pid, 'SIGINT'); else await reply('진행 중인 토론이 없습니다.');
  } else if (name === '참가자') {
    await reply(`지금 참가자: **${members.map(m => showSeat({ cli: m.cli ?? m.id, model: m.model, isolated: m.isolated }, m.label) + (m.id === first ? ' ⭐' : '')).join(', ')}**\n-# ⭐ 먼저 말하는 참가자 · 초대할 수 있는 참가자: ${CHOICES}`);
  } else if (name === '순서' && args) {
    let who; try { who = findMembers(words(args)[0], members)[0]; } catch (e) { return reply(e.message); }
    postControl(dir, 'first', who.id);
    applyControlIfIdle(dir);
    await seen(msg);
  } else if ((name === '격리' || name === '격리해제') && args) {
    if (name === '격리' && !canIsolate()) return reply('격리는 macOS나 bubblewrap(bwrap)이 설치된 Linux에서만 됩니다.');
    let who; try { who = findMembers(args, members); } catch (e) { return reply(e.message); }
    for (const m of who) postControl(dir, 'isolate', m.id, null, { on: name === '격리' });
    applyControlIfIdle(dir);
    await seen(msg);
  } else if ((name === '초대' || name === '내보내기') && args) {
    try {
      if (name === '초대') for (const s of await parseSeats(args)) postControl(dir, 'join', s.cli, s.model);
      else {
        const out = new Set(findMembers(args, members));
        if (members.length - out.size < 2) return reply('토론은 둘 이상이 있어야 합니다. 먼저 다른 참가자를 초대해 주세요.');
        for (const m of out) postControl(dir, 'leave', m.id);
      }
    } catch (e) { return reply(e.message); }
    applyControlIfIdle(dir); // 들어오고 나간 알림은 방 기록에서 올라온다
    await seen(msg);
  } else if (name === '폴더') {
    const { cwd } = loadState(dir);
    await reply(`이 토론의 작업 폴더: **${cwd === dir || cwd.startsWith(ROOT + '/') ? '없음' : tilde(cwd)}**\n-# 작업 폴더는 토론 중에 바꿀 수 없습니다. 채널에서 \`!폴더\`로 바꾸면 다음 토론부터 적용됩니다.`);
  } else await reply(`스레드에서 쓸 수 있는 명령: ${COMMANDS.replace(', `!폴더`', '').replace('!순서 이름', '!순서 이름` (먼저 말할 참가자)')}, \`!중단\`, \`!작업 [이름] [할 말]\`(이 스레드에서 작업으로 바꾸기)\n-# 스레드에 쓰면 이 토론에만 적용됩니다.\n${ENGLISH_HELP}`);
}

async function onMessage(msg) {
  if (msg.author?.id !== OWNER || msg.webhook_id || !msg.guild_id || ![0, 19].includes(msg.type)) return;
  const room = links.get(msg.channel_id);
  if (room && !isRoom(room.dir)) { links.delete(msg.channel_id); return say(msg.channel_id, '이 토론방은 지워졌습니다. 채널에서 새로 시작해 주세요.'); }

  const command = commandOf(msg);

  // 스레드에 쓴 글: 진행 중이면 끼어들기, 끝났으면 이어서 토론
  if (room) {
    if (command) return threadCommand(command, msg, room);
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
  const task = command?.name === '작업';
  if (command && !task) return channelCommand(command, ch);
  const folder = folderFor(ch.name, ch.id);
  const what = task ? '작업' : '토론';
  if (!folder) return say(ch.id, `이 채널(#${ch.name})에 맞는 작업 폴더를 못 찾아서 ${what}을 시작하지 않았습니다.\n${NOT_FOUND}`);
  if (folder.error) return say(ch.id, folder.error);
  if (task && !folder.cwd) return say(ch.id, `작업은 작업 폴더가 있어야 합니다. 이 채널은 폴더 없이 토론하는 채널입니다.\n${NOT_FOUND}`);
  let { text, skipped } = await textOf(task ? { ...msg, content: command.args } : msg);
  let seats = seatsOf(ch.id);
  if (task) {
    try { const r = await taskSeat(text, seats); seats = [r.seat]; text = r.rest; } catch (e) { return say(ch.id, e.message); }
  }
  if (!text) return say(ch.id, task ? `할 일을 적어 주세요. 예: \`!작업 로그인 버그 고쳐\`, \`!작업 짚쨩 테스트 추가해\`\n-# ${TASK_HELP}` : '글이 있어야 토론을 시작할 수 있습니다.');

  const title = [...text.split('\n')[0]].slice(0, 30).join('');
  const thread = await rest('POST', `/channels/${ch.id}/messages/${msg.id}/threads`, { name: task ? `🛠️ ${title}` : title, auto_archive_duration: 10080 });
  try {
    const id = newRoomId(title), dir = join(ROOT, id);
    const wt = task ? makeWorktree(folder.cwd, id) : null;
    const cwd = wt ? workDir(wt) : folder.cwd ?? dir;
    let st;
    try { st = createRoom(dir, { title, cwd, mode: task ? 'solo' : 'debate', with: seats.map(s => s.model ? `${s.cli}:${s.model}` : s.cli).join(',') }); }
    catch (e) { if (wt) discardWorktree(wt); throw e; }
    if (wt) st.worktree = wt;
    if (seats.some(s => s.isolated) && canIsolate()) st.members.forEach((m, i) => { if (seats[i].isolated) m.isolated = true; });
    saveState(dir, st);
    const fresh = { dir, link: { channel: ch.id, thread: thread.id, sent: 0, part: 0, pending: [] } };
    saveLink(fresh);
    const where = wt ? `작업 폴더 ${tilde(folder.cwd)}의 새 브랜치 \`${wt.branch}\`에서 고칩니다 (원래 폴더는 \`!머지\` 전까지 그대로)${carriedNote(wt)}`
      : task ? `git 저장소가 아니라서 ${tilde(folder.cwd)}를 바로 고칩니다` : folder.cwd ? `작업 폴더 ${tilde(folder.cwd)}` : '작업 폴더 없음';
    const head = task ? `**${st.members[0].label}**${st.members[0].isolated ? ' 🔒' : ''}가 맡았습니다` : st.members.map(m => m.label + (m.isolated ? ' 🔒' : '')).join(', ');
    await say(thread.id, `-# ${head} · ${where} · 멈추려면 !중단${skipped.length ? ` · 전달 안 된 파일: ${skipped.join(', ')}` : ''}`).catch(e => log(e.message));
    links.set(thread.id, fresh);
    deliver(fresh, text);
    log(`새 ${what}:`, dir);
  } catch (e) { await say(thread.id, `${what}을 시작하지 못했습니다. ${e.message}`); }
}

// "!작업 짚쨩 테스트 추가해" → 짚쨩이 맡는다. 첫 단어가 참가자 이름이 아니면 채널 참가자의 맨 앞이 맡는다
// 채널에 있는 참가자를 부르면 그 설정(모델·격리)을 따른다. 채널에 없는 AI는 기본 모델로, 같은 AI가 채널에서 격리돼 있으면 격리한다
async function taskSeat(text, seats) {
  const [first = '', ...more] = text.split(/[ \t]+/);
  const rest = more.join(' ').trim();
  const [name] = first.split(':');
  if (!cliFor(name.replace(/\d+$/, ''))) return { seat: seats[0], rest: text };
  if (!first.includes(':')) { try { return { seat: findMembers(first, asMembers(seats))[0].seat, rest }; } catch {} }
  const [seat] = await parseSeats(first);
  return { seat: { ...seat, isolated: seats.some(s => s.cli === seat.cli && s.isolated) || undefined }, rest };
}

// 온 순서대로 하나씩 처리한다
let queue = Promise.resolve();
const enqueue = msg => queue = queue.then(() => onMessage(msg)).catch(async e => {
  log('메시지 처리 실패:', e.message);
  await say(msg.channel_id, `메시지를 처리하지 못했습니다. ${e.message}`).catch(() => {});
});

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
  },
});
