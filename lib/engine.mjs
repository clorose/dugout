// 엔진: 화면(Discord, 웹)과 상관없는 명령 처리. 화면은 글을 받아 여기로 넘기고, 돌려받은 결과를 자기 방식으로 보여 준다.
//   프로젝트 = 참가자 설정을 묶는 단위. 키는 작업 폴더(~/…)이고, 폴더 없이 토론하는 곳은 화면이 키를 정한다
//   방 = 토론·작업 하나 (lib/room.mjs)
// 결과: { text } 보여 줄 글 | { ack: true } 받았다는 표시만 | { send } 방의 AI에게 보낼 말 (받았다는 표시 포함) | { closed: true } 방이 끝남
// 안내 문구는 지금 Discord 기준(채널 = 프로젝트, 스레드 = 방)이다. 웹을 붙일 때 화면별 문구로 나눈다
import { readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import {
  ROOT, newRoomId, createRoom, loadState, saveState, loadHistory, appendHistory, makeMember, relabel, cliOf,
  postToInbox, postControl, applyControlIfIdle, lockHolder, isBusy, releaseIdle, answerAsk, acquireLock, releaseLock,
} from './room.mjs';
import { ensureRunner, stopAndGo } from './runner.mjs';
import { tilde } from './folders.mjs';
import { adapters, BASE } from '../adapters/index.mjs';
import { choices, parseSeats, findMembers, showSeat, cliFor } from './members.mjs';
import { DUTIES, STYLES, roleFrom, template, planRoles, assign, styleText, dutyName, dutyText, showRoleText, shortRoleText } from './roles.mjs';
import { t, currentLocale, tt } from './i18n.mjs';
import { canIsolate } from './sandbox.mjs';
import { checkFiles, skippedText, openWorkspace, openOf, wsPicked, takeFiles, dropFiles } from './workspace.mjs';
import { commitList, headOf, makeWorktree, workDir, mergeWorktree, discardWorktree, uncommitted, changes, diffOf } from './worktree.mjs';
import { homeOf } from './branch.mjs';
import { titleOf, keptFiles } from './merge.mjs';
import { animalName } from './animal-name.mjs';
import { oneLine } from './marks.mjs';
import { canCommit } from './perm.mjs';
import { dropMerge } from './conflict.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const words = text => text.split(/[\s,]+/).filter(Boolean);

// ---------- 명령 ----------
// "!초대 이름"처럼 느낌표에 글자가 바로 붙은 글. 영어 명령은 한국어 명령으로 바꿔 처리한다
const ENGLISH = { participants: '참가자', members: '참가자', invite: '초대', kick: '내보내기', remove: '내보내기', isolate: '격리', unisolate: '격리해제', stop: '중단', folder: '폴더', help: '명령어', task: '작업', order: '순서', chair: '의장', allow: '허락', deny: '거절', merge: '머지', take: '가져오기', discard: '버리기', debate: '토론', review: '토론', briefing: '브리핑', notify: '알림', role: '역할', roles: '역할', start: '시작', cancel: '취소', redteam: '레드팀', codereview: '코드리뷰', ideas: '아이디어' };
export function parseCommand(text) {
  // "!클로드2 역할 크리틱"도 "!역할 클로드2 크리틱"으로 받는다
  const r = text.trim().match(/^!(\S+)\s+(?:역할|role)(?:\s+([\s\S]*))?$/iu);
  if (r && cliFor(r[1].replace(/\d+$/, ''))) return { name: '역할', args: `${r[1]} ${r[2]?.trim() ?? ''}`.trim() };
  const m = text.trim().match(/^!([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  const name = m[1].normalize('NFC').toLowerCase();
  return { name: ENGLISH[name] ?? name, args: m[2]?.trim() ?? '' };
}

// 명령 이름은 한국어가 기준이다. 다른 언어의 안내에는 같은 명령의 영어 이름을 보여 준다 (ENGLISH에 먼저 적은 이름)
const EN_NAME = Object.fromEntries(Object.entries(ENGLISH).reverse().map(([en, ko]) => [ko, en]));
export const englishName = name => EN_NAME[name] ?? name;
export const cmd = name => currentLocale() === 'ko' ? name : englishName(name);
const commands = (thread = false) => tt('eng.commands', thread ? { orderNote: tt('eng.orderNote'), folder: '' } : { orderNote: '', folder: tt('eng.cmdFolder') });
// 아래 넷은 기준 언어(한국어)의 안내다. 사용자에게 보낼 때는 tt()로 그 언어의 것을 쓴다
export const HELP_ISOLATE = t('ko', 'eng.helpIsolate');
export const COMMANDS = t('ko', 'eng.commands', { orderNote: '', folder: t('ko', 'eng.cmdFolder') });
export const TASK_HELP = t('ko', 'eng.taskHelp');
export const ENGLISH_HELP = t('ko', 'eng.englishHelp');

// ---------- 프로젝트별 기본 참가자 ----------
const SEATS = join(ROOT, 'seats.json'); // { 프로젝트 키: [{ cli, model, isolated }] }
export const hasSeats = key => !!readJson(SEATS)?.[key];
export const seatsOf = key => readJson(SEATS)?.[key] ?? BASE.map(cli => ({ cli, model: null }));
export const saveSeats = (key, seats) => writeFileSync(SEATS, JSON.stringify({ ...readJson(SEATS), [key]: seats }, null, 2));
// 프로젝트별 의장 (토론만). 없으면 Claude. null = 의장 없이 찬반 투표
const CHAIRS = join(ROOT, 'chairs.json'); // { 프로젝트 키: 'claude' | 'claude:opus' | null }
export const chairOf = key => { const c = readJson(CHAIRS) ?? {}; return key in c ? c[key] : 'claude'; };
const saveChair = (key, chair) => writeFileSync(CHAIRS, JSON.stringify({ ...readJson(CHAIRS), [key]: chair }, null, 2));
const chairName = spec => { if (!spec) return null; const [cli, model] = spec.split(/:(.*)/s); return adapters[cli].label + (model ? `(${model})` : ''); };
const showChair = key => chairName(chairOf(key)) ? tt('eng.chairIs', { name: chairName(chairOf(key)) }) : tt('eng.chairNone');
// 기본 참가자를 방 참가자처럼 다룬다 (같은 CLI가 여럿이면 claude, claude-2 … 번호로 고른다)
const asMembers = seats => seats.map((s, i) => {
  const n = seats.slice(0, i + 1).filter(x => x.cli === s.cli).length, many = seats.filter(x => x.cli === s.cli).length > 1;
  return { ...s, id: n === 1 ? s.cli : `${s.cli}-${n}`, label: adapters[s.cli].label + (many ? ` ${n}` : ''), seat: s };
});
const showSeats = key => tt('eng.seats', { list: asMembers(seatsOf(key)).map((m, i) => showSeat(m, m.label) + (i ? '' : ' ⭐')).join(', '), chair: showChair(key) });
// 이름을 적은 순서대로 앞에 세운다. 적지 않은 참가자는 원래 순서대로 뒤에 붙는다
function reorder(seats, args) {
  const front = words(args).map(w => findMembers(w, asMembers(seats), 'err.memberNotInChannel')[0].seat);
  return [...new Set([...front, ...seats])];
}

// ---------- 토론 방식과 역할 ----------
export const isStyle = name => Object.hasOwn(STYLES, name);
const styleLine = n => tt('eng.styleLine', { cmd: cmd(n), when: styleText(n, 'when') ? tt('eng.quoted', { text: styleText(n, 'when') }) : '', what: styleText(n, 'what') });
export const styleMenu = () => tt('eng.styleMenu', { styles: Object.keys(STYLES).map(styleLine).join('\n') });
const roleHelp = () => tt('eng.roleHelp');
const dutyList = () => Object.keys(DUTIES).map(n => `- **${dutyName(n)}**: ${dutyText(n)}`).join('\n');
export const roleLines = members => members.map(m => `- **${m.label}** · ${showRoleText(m.role)}`).join('\n');
// "!역할 …"을 읽어 누구에게 무엇을 줄지 → { set: [[참가자, 역할|null]] } | { text }
function readRoles(args, members) {
  if (!args) return { text: `${roleLines(members)}\n\n${tt('eng.dutyHead')}\n${dutyList()}\n${roleHelp()}` };
  const [first, ...more] = args.split(/\s+/), duty = args.slice(first.length).trim();
  let who; try { who = findMembers(first, members)[0]; } catch (e) { return { text: `${e.message}\n${roleHelp()}` }; }
  if (!more.length) return { text: `**${who.label}** · ${showRoleText(who.role)}\n${roleHelp()}` };
  return { set: [[who, ['없음', 'none', '빼기'].includes(duty.toLowerCase()) ? null : roleFrom(duty)]] };
}

// 시작 전 토론: 역할을 정해 보여 주고, 사용자가 고치거나 확인하면 방을 만든다. 화면이 저장한다
//   { key, cwd, text, title, seats, style, roles, fallback? }
const draftMembers = d => asMembers(d.seats).map((m, i) => ({ ...m, role: d.roles?.[i] ?? null }));
export async function makeDraft({ key, cwd, text, title, seats, style }, opts = {}) {
  const base = { key, cwd: cwd ?? null, text, title, seats };
  return { ...base, ...await planRoles({ style, text, seats: draftMembers(base), cwd: base.cwd, ...opts }) };
}
export async function reviseDraft(d, ask, opts = {}) {
  const { fallback, ...prev } = d;
  return { ...prev, ...await planRoles({ text: d.text, seats: draftMembers(d), cwd: d.cwd, prev: { style: d.style, roles: d.roles, files: d.files }, ask, ...opts }) };
}
export const draftText = d => {
  const any = d.roles.some(Boolean), chair = chairName(chairOf(d.key));
  return `**${styleText(d.style, 'title')}** · ${d.title}\n${roleLines(draftMembers(d))}\n${chair ? tt('eng.draftChair', { name: chair }) : tt('eng.draftNoChair')}\n`
    + (d.files?.length ? `${tt('eng.draftFiles', { n: d.files.length, list: d.files.slice(0, 15).map(f => `\`${f}\``).join(', ') + (d.files.length > 15 ? tt('eng.andMore', { n: d.files.length - 15 }) : '') })}\n` : '')
    + (d.skipped?.length ? `-# ${skippedText(d.skipped)}\n` : '')
    + (d.fallback ? `-# ⚠️ ${tt(any ? 'eng.draftKept' : 'eng.draftNoRoles')}. (${d.fallback})\n` : '')
    + tt('eng.draftHint');
};
// 시작 전 스레드의 !역할 → { draft } | { text }
export function draftRole(d, args) {
  const members = draftMembers(d), r = readRoles(args, members);
  if (!r.set) return r;
  const roles = members.map(m => m.role);
  for (const [m, role] of r.set) for (const [x, v] of assign(members, m, role)) roles[members.indexOf(x)] = v;
  return { draft: { ...d, roles, fallback: undefined } };
}

// 프로젝트에서 쓰는 명령 (다음 토론·작업부터 적용). !폴더는 화면이 프로젝트를 폴더에 잇는 방식이 달라서 화면이 처리한다
export async function projectCommand(key, { name, args }) {
  if (name === '토론') return { text: styleMenu() };
  if (isStyle(name)) return { text: tt('eng.needTopic', { cmd: cmd(name), example: tt({ 레드팀: 'eng.exRedteam', 코드리뷰: 'eng.exReview' }[name] ?? 'eng.exOther'), what: styleText(name, 'what') }) };
  if (name === '역할') return { text: tt('eng.roleInChannel', { duties: dutyList() }) };
  if (name === '참가자') return { text: tt('eng.seatsHelp', { seats: showSeats(key), choices: choices() }) };
  if (name === '의장') {
    if (!args) return { text: `${showChair(key)}\n${tt('eng.chairHelp')}` };
    let chair = null;
    if (!['없음', '끄기', 'none', 'off'].includes(args.toLowerCase())) {
      try { const [s] = await parseSeats(words(args)[0]); chair = s.model ? `${s.cli}:${s.model}` : s.cli; } catch (e) { return { text: e.message }; }
    }
    saveChair(key, chair);
    return { text: `${showChair(key)}\n${tt('eng.fromNext')}` };
  }
  if (!args || !['초대', '내보내기', '순서', '격리', '격리해제'].includes(name)) return { text: tt('eng.channelHelp', { commands: commands(), task: tt('eng.taskHelp'), english: tt('eng.englishHelp') }) };
  if (name === '격리' && !canIsolate()) return { text: tt('eng.noIsolate') };
  let seats = seatsOf(key);
  try {
    if (name === '초대') seats = [...seats, ...await parseSeats(args)];
    else if (name === '순서') seats = reorder(seats, args);
    else {
      const picked = new Set(findMembers(args, asMembers(seats), 'err.memberNotInChannel').map(m => m.seat));
      if (name === '내보내기') {
        if (seats.length - picked.size < 2) return { text: tt('eng.needTwo') };
        seats = seats.filter(s => !picked.has(s));
      } else for (const s of picked) s.isolated = name === '격리' || undefined;
    }
  } catch (e) { return { text: e.message }; }
  saveSeats(key, seats);
  return { text: `${showSeats(key)}\n${tt('eng.fromNext')}${name.startsWith('격리') ? `\n${tt('eng.helpIsolate')}` : ''}` };
}

// ---------- 방 만들기 ----------
// "!작업 짚쨩 테스트 추가해" → 짚쨩이 맡는다. 첫 단어가 참가자 이름이 아니면 기본 참가자의 맨 앞이 맡는다
// 기본 참가자에 있는 AI를 부르면 그 설정(모델·격리)을 따른다. 없는 AI는 기본 모델로, 같은 AI가 기본 참가자에서 격리돼 있으면 격리한다
async function taskSeat(text, seats) {
  const [first = '', ...more] = text.split(/[ \t]+/);
  const rest = more.join(' ').trim();
  const [name] = first.split(':');
  if (!cliFor(name.replace(/\d+$/, ''))) return { seat: seats[0], rest: text };
  if (!first.includes(':')) { try { return { seat: findMembers(first, asMembers(seats))[0].seat, rest }; } catch {} }
  const [seat] = await parseSeats(first);
  return { seat: { ...seat, isolated: seats.some(s => s.cli === seat.cli && s.isolated) || undefined }, rest };
}
// 시작할 수 있는지 보고, 맡을 참가자와 보낼 글을 정한다 → { seats, text, title } | { error }
export async function prepareRoom({ key, text, task }) {
  let seats = seatsOf(key);
  if (task) {
    try { const r = await taskSeat(text, seats); seats = [r.seat]; text = r.rest; } catch (e) { return { error: e.message }; }
  }
  if (!text) return { error: task ? tt('eng.needTask', { help: tt('eng.taskHelp') }) : tt('eng.needText') };
  return { seats, text, title: [...text.split('\n')[0]].slice(0, 30).join('') };
}
export const carriedNote = wt => { const n = Object.keys(wt?.carried ?? {}).length; return n ? tt('eng.carried', { n }) : ''; };
// 고른 파일을 시작 직전에 다시 확인한다 (역할을 정한 뒤 지웠거나 사용자가 직접 적었을 수 있다). 빠지는 것이 있으면 시작하지 않는다
export function pickedFiles(cwd, list) {
  const { files, skipped } = checkFiles(cwd, list);
  if (skipped.length) throw new Error(tt('eng.badFiles', { list: skippedText(skipped) }));
  return files;
}
// 방을 만든다 → { dir, state, header }  header = 방 첫머리에 보여 줄 한 줄 (누가, 어디서)
// files = 복사해 놓고 토론할 파일. 없으면 작업 폴더를 읽기만 하며 토론한다
export function openRoom({ key, cwd, task, seats, title, roles = [], files = [] }) {
  if (task && !cwd) throw new Error(tt('eng.taskNeedsFolder'));
  const picked = !task && cwd && files.length ? pickedFiles(cwd, files) : [];
  const autoTitle = task && !title; if (autoTitle) title = animalName(); // 임시 제목은 브랜치와 같은 이름
  const id = newRoomId(title), dir = join(ROOT, id);
  const wt = task ? makeWorktree(cwd, id, { name: autoTitle ? title : null }) : null;
  let st;
  try { st = createRoom(dir, { title, autoTitle, cwd: wt ? workDir(wt) : cwd ?? dir, mode: task ? 'solo' : 'debate', chair: task ? null : chairOf(key), roles, with: seats.map(s => s.model ? `${s.cli}:${s.model}` : s.cli).join(',') }); }
  catch (e) { if (wt) discardWorktree(wt); throw e; }
  if (wt) st.worktree = wt;
  st.project = key;
  if (seats.some(s => s.isolated) && canIsolate()) st.members.forEach((m, i) => { if (seats[i].isolated) m.isolated = true; });
  saveState(dir, st);
  if (picked.length) openWorkspace(dir, st, cwd, picked);
  const where = picked.length ? tt('eng.whereCopy', { path: tilde(cwd), n: picked.length }) : wt ? tt('eng.whereBranch', { path: tilde(cwd), branch: wt.branch }) + carriedNote(wt)
    : task ? tt('eng.whereDirect', { path: tilde(cwd) }) : cwd ? tt('eng.whereFolder', { path: tilde(cwd) }) : tt('eng.whereNone');
  const head = task ? tt('eng.headTask', { name: st.members[0].label, lock: st.members[0].isolated ? ' 🔒' : '' }) : st.members.map(m => m.label + (m.role ? `(${shortRoleText(m.role)})` : '') + (m.isolated ? ' 🔒' : '')).join(', ') + (st.chair ? tt('eng.headChair', { name: chairName(st.chair.model ? `${st.chair.cli}:${st.chair.model}` : st.chair.cli) }) : '');
  // summary = 누가, 어디서. header = 거기에 멈추는 법을 붙인 방 첫머리
  const summary = `${head} · ${where}`;
  return { dir, state: st, summary, header: tt('eng.header', { summary }) };
}
// 방의 AI에게 말을 보낸다 (토론 프로세스가 없으면 띄운다)
export function sendToRoom(dir, text) {
  postToInbox(dir, text);
  ensureRunner(dir);
}

// ---------- 방 안 명령 ----------
// project = 방의 프로젝트 키 (예전 방은 state에 없어서 화면이 알려 준다). 처음부터 작업이었던 방을 토론으로 바꿀 때 기본 참가자를 쓴다
// title, skip = 머지 화면에서 고친 커밋 제목과 뺀 파일
// one = 커밋하지 않은 파일을 title로 커밋 하나에 묶어 머지한다. 사용자가 머지 화면에서 골랐을 때만. 아니면 묶지 않고 uncommitted를 돌려준다 (커밋 단위·시간·승인은 프로젝트와 사용자의 규칙이다)
export async function roomCommand(dir, { name, args, title, skip, one }, { project } = {}) {
  const st = loadState(dir);
  if (st.mode === 'solo') return taskRoomCommand(dir, { name, args, title, skip, one }, st.project ?? project);
  if (openOf(st) && ['가져오기', '머지', '버리기', '폴더', '작업'].includes(name)) return filesCommand(dir, name);
  if (name === '가져오기') return { text: tt('eng.nothingToTake') };
  if (name === '작업') return switchMode(dir, 'solo', args, st.project ?? project);
  if (['머지', '버리기', '폴더'].includes(name) && st.worktree) return taskRoomCommand(dir, { name, args, title, skip, one }, st.project ?? project);
  const { members, first } = st;
  if (name === '중단') {
    const r = stopAndGo(dir); if (r) return r.next ? { text: tt('eng.stopNext', { n: r.next }) } : {};
    return { text: tt('eng.noDebateRunning') };
  }
  if (name === '참가자') return { text: tt('eng.membersNow', { list: members.map(m => showSeat({ cli: cliOf(m), model: m.model, isolated: m.isolated }, m.label) + (m.role ? ` · ${shortRoleText(m.role)}` : '') + (m.id === first ? ' ⭐' : '')).join(', '), choices: choices() }) };
  if (name === '순서' && args) {
    let who; try { who = findMembers(words(args)[0], members)[0]; } catch (e) { return { text: e.message }; }
    postControl(dir, 'first', who.id);
    applyControlIfIdle(dir);
    return { ack: true };
  }
  if (name === '역할') {
    const r = readRoles(args, members);
    if (!r.set) return r;
    for (const [m, role] of r.set) postControl(dir, 'role', m.id, null, { role });
    applyControlIfIdle(dir); // 바뀐 역할은 방 기록에 남는다. 토론 중이면 다음 차례부터
    return { ack: true };
  }
  if (isStyle(name)) return { text: tt('eng.alreadyDebating', { cmd: cmd(name) }) };
  if ((name === '격리' || name === '격리해제') && args) {
    if (name === '격리' && !canIsolate()) return { text: tt('eng.noIsolate') };
    let who; try { who = findMembers(args, members); } catch (e) { return { text: e.message }; }
    for (const m of who) postControl(dir, 'isolate', m.id, null, { on: name === '격리' });
    applyControlIfIdle(dir);
    return { ack: true };
  }
  if ((name === '초대' || name === '내보내기') && args) {
    try {
      if (name === '초대') for (const s of await parseSeats(args)) postControl(dir, 'join', s.cli, s.model);
      else {
        const out = new Set(findMembers(args, members));
        if (members.length - out.size < 2) return { text: tt('eng.needTwo') };
        for (const m of out) postControl(dir, 'leave', m.id);
      }
    } catch (e) { return { text: e.message }; }
    applyControlIfIdle(dir); // 들어오고 나간 알림은 방 기록에 남는다
    return { ack: true };
  }
  if (name === '폴더') return { text: tt('eng.debateFolder', { path: st.cwd === dir || st.cwd.startsWith(ROOT + '/') ? tt('eng.none') : tilde(st.cwd) }) };
  return { text: tt('eng.threadHelp', { commands: commands(true), english: tt('eng.englishHelp') }) };
}

// 고른 파일만 복사해 놓고 하는 토론 (lib/workspace.mjs). done = 폴더를 치웠다. 스레드는 닫지 않는다 (이어서 토론할 수 있다)
function filesCommand(dir, name) {
  if (name === '폴더') { const ws = loadState(dir).workspace; return { text: tt('eng.wsFolder', { n: ws.files.length, path: tilde(ws.path), src: tilde(ws.src) }) }; }
  if (name === '작업') return { text: tt('eng.takeFirst') };
  if (!acquireLock(dir)) return { text: tt('eng.stillDebating') };
  try {
    const st = loadState(dir), ws = openOf(st);
    if (!ws) return { text: tt('eng.alreadyCleared') };
    if (name === '버리기') { dropFiles(dir, st); return { text: tt('eng.filesDropped', { src: tilde(ws.src) }), done: true }; }
    if (!wsPicked(ws).length) return { text: tt('eng.nothingToTakeHint') };
    const list = takeFiles(dir, st);
    return { text: tt('eng.filesTaken', { n: list.length, src: tilde(ws.src), list: list.map(c => `${c.file}${{ A: tt('eng.newFile'), D: tt('eng.deletedFile') }[c.status] ?? ''}`).join(', ') }), done: true };
  } catch (e) { return { text: e.message }; }
  finally { releaseLock(dir); }
}

// 작업 방: AI 하나가 워크트리(또는 작업 폴더)에서 일한다
async function taskRoomCommand(dir, { name, args, title, skip, one }, project) {
  const st = loadState(dir), wt = st.worktree, me = st.members[0];
  if (name === '중단') {
    dropMerge(dir); // 이어서 머지하기로 한 것도 거둔다
    const r = stopAndGo(dir); if (r) return r.next ? { text: tt('eng.stopNext', { n: r.next }) } : {};
    return { text: tt('eng.noTaskRunning') };
  }
  if (name === '허락' || name === '거절') {
    const list = st.asking ?? [], one = list.length === 1 ? list[0] : list[Number(args) - 1];
    if (!list.length) return { text: tt('eng.noAsk') };
    if (!one) return { text: tt('eng.whichAsk', { cmd: cmd(name), list: list.map((a, i) => `${i + 1}. ${a.tool}: \`${a.what.split('\n')[0].slice(0, 200)}\``).join('\n') }) };
    if (one.kind === 'choice') return { text: tt('eng.askPick') };
    try { answerAsk(dir, one.id, name === '허락'); return { ack: true }; } catch (e) { return { text: e.message }; }
  }
  if (name === '참가자') return { text: tt('eng.taskOwner', { name: showSeat({ cli: cliOf(me), model: me.model, isolated: me.isolated }, me.label) }) };
  if (name === '폴더') return { text: wt ? tt('eng.taskFolderBranch', { path: tilde(st.cwd), branch: wt.branch, repo: tilde(wt.repo) }) : tt(homeOf(st.cwd) ? 'eng.taskFolderHere' : 'eng.taskFolderDirect', { path: tilde(st.cwd) }) };
  if (name === '머지' || name === '버리기') {
    if (!wt) return { text: homeOf(st.cwd) ? tt('eng.noBranchHere', { path: tilde(st.cwd) }) : tt('eng.noBranch') };
    if (wt.done) return { text: tt('eng.taskDone') };
    if (isBusy(dir)) return { text: tt('eng.aiStillWorking'), busy: true };
    const loose = name === '머지' && !one && !me.cloud ? uncommitted(wt, skip) : []; if (loose.length) return { text: tt('merge.uncommitted', { n: loose.length }), ...(canCommit(me) && { uncommitted: { files: loose, title: oneLine(title), skip } }) };
    const message = name === '머지' ? oneLine(title) || await titleOf(dir, st, wt) || tt('merge.titleNone') : ''; // 짓는 동안 새 일을 시작했으면 바로 아래에서 멈춘다
    // 뒤에서 도는 명령이 있으면 켜 둔 AI를 끄지 않고 머지한다. 끄면 그 명령도 꺼진다
    const tasks = name === '머지' && lockHolder(dir) && loadState(dir).tasks?.length;
    if (tasks ? isBusy(dir) : !await releaseIdle(dir)) return { text: tt('eng.aiStillWorking'), busy: true };
    let text, git, next = null; // git = { into, n, list } 화면이 커밋 그림으로 보여 준다. 합친 것이 없으면 없다. next = 이어서 쓸 워크트리. 있으면 채널을 닫지 않는다 (합쳤거나, 옮겨 온 대화에서 버렸을 때)
    try {
      if (name === '버리기') { next = discardWorktree(wt) ?? null; text = tt('eng.taskDiscarded', { repo: tilde(wt.repo) }); }
      else {
        const was = headOf(wt.repo), r = mergeWorktree(wt, message, skip ?? keptFiles(wt)); // 가져온 그대로인 파일은 사용자가 하던 것이라 커밋하지 않는다
        next = r.next;
        text = r.nothing ? tt('eng.nothingNew') : tt('eng.merged', { repo: tilde(wt.repo), into: r.into, n: r.merged });
        if (r.nested?.length) text += ` ${tt('git.nested', { dirs: r.nested.join(', ') })}`; // 첫 줄에 붙인다. 기록에는 첫 줄만 남는다 (relay.mergeAsked)
        if (!r.nothing) git = { into: r.into, n: r.merged, list: commitList(wt.repo, `${was}..HEAD`, '--no-merges'), ...(r.nested?.length && { nested: r.nested }) };
      }
    } catch (e) { return { text: e.message, ...(e.conflict && me.perm !== 'read' && { conflict: { ...e.conflict, title: message, skip } }) }; } // 사용자가 누른 머지면 부른 쪽이 이 채팅의 AI에게 맡긴다 (lib/conflict.mjs)
    if (next && tasks && await liveTree(dir, next)) return { text, git, done: true };
    const fresh = loadState(dir); if (next) { fresh.worktree = next; saveState(dir, fresh); return { text, git, done: true }; }
    fresh.worktree = { ...wt, done: 'discarded' }; saveState(dir, fresh);
    return { text: `${text}\n${tt('eng.threadClosed')}`, git, closed: true };
  }
  if (name === '토론' || name === '코드리뷰') return switchMode(dir, 'debate', args, project, name === '코드리뷰' ? name : null);
  if (name === '역할') return { text: tt('eng.roleInTask') };
  return { text: tt('eng.taskHelpThread', { english: tt('eng.englishHelp') }) };
}

// 켜 둔 채 머지했다. 그 프로세스가 새 워크트리 정보를 받을 때까지 기다린다 → 그사이 꺼졌거나 모르는 옛 프로세스면 끄고 false (부른 쪽이 직접 적는다)
async function liveTree(dir, next) {
  const same = () => JSON.stringify(loadState(dir).worktree) === JSON.stringify(next); if (same()) return true;
  postControl(dir, 'tree', loadState(dir).members[0].id, null, { worktree: next, from: loadState(dir).worktree.base });
  for (let i = 0; i < 50 && lockHolder(dir); i++) { if (same()) return true; await new Promise(r => setTimeout(r, 100)); }
  if (same() || !await releaseIdle(dir)) return true; // 그사이 일을 시작했으면 적어 둔 것을 그 프로세스가 가져간다
  applyControlIfIdle(dir); return false; // 적어 둔 것이 남아 나중에 옛 정보로 되돌리지 않게 여기서 쓴다
}

// 같은 방에서 토론 ↔ 작업을 바꾼다. 워크트리는 처음 작업으로 바꿀 때 만들어 !머지·!버리기까지 유지한다
// 바꿀 때마다 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 규칙도 바뀐다). 앞 기록은 새 세션이 다시 받는다
const lastProposer = (st, history) => st.proposal?.by ?? history.findLast(e => e.kind === 'ai' && e.proposal)?.id;
export const workerOf = (st, history) => st.members.find(m => m.id === lastProposer(st, history)) ?? st.members[0]; // 작업으로 전환하면 맡는 AI: 결론을 제안한 AI
async function switchMode(dir, to, args, project, style = null) {
  if (loadState(dir).worktree?.done) return { text: tt('eng.taskDoneNew') };
  if (!await releaseIdle(dir) || !acquireLock(dir)) return { text: tt(loadState(dir).mode === 'solo' ? 'eng.busyTask' : 'eng.busyDebate') };
  let send;
  try {
    const st = loadState(dir), history = loadHistory(dir);
    const taken = new Set([...st.members, ...(st.debaters ?? [])].map(m => m.id).concat(history.filter(e => e.id).map(e => e.id)));
    if (to === 'solo') {
      if (!st.worktree && (st.cwd === dir || st.cwd.startsWith(ROOT + '/'))) return { text: tt('eng.noFolderNoTask') };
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
      } else worker = workerOf(st, history);
      if (!st.worktree) {
        const wt = makeWorktree(st.cwd, basename(dir));
        if (wt) { st.worktree = wt; st.cwd = workDir(wt); }
      }
      st.debaters = st.members.map(m => ({ ...m, sessionId: null }));
      st.members = [{ ...worker, sessionId: null }]; relabel(st.members);
      st.mode = 'solo';
      const wt = st.worktree;
      appendHistory(dir, history, { kind: 'system', event: 'mode', text: tt('eng.toTask', { name: `${st.members[0].label}${st.members[0].isolated ? ' 🔒' : ''}`, how: wt ? tt('eng.toTaskBranch', { branch: wt.branch }) + carriedNote(wt) : tt('eng.toTaskDirect') }) });
      send = rest || '위 토론의 결론대로 작업해 줘.';
    } else {
      // 토론할 참가자: 작업으로 바꾸기 전 참가자, 처음부터 작업이었으면 프로젝트의 기본 참가자
      const worker = st.members[0];
      const members = st.debaters ?? seatsOf(project).map(s => Object.assign(makeMember(s.model ? `${s.cli}:${s.model}` : s.cli, true, taken), s.isolated ? { isolated: true } : {}));
      if (members.length < 2) return { text: tt('eng.needTwoInvite') };
      st.members = members.map(m => ({ ...m, sessionId: null })); relabel(st.members);
      // !코드리뷰: 작업한 AI가 변호하고 나머지가 검사한다. 작업한 AI가 토론에 없으면 맨 앞 참가자가 변호한다
      if (style) {
        let def = st.members.findIndex(m => m.id === worker.id);
        if (def < 0) def = st.members.findIndex(m => cliOf(m) === cliOf(worker));
        const roles = template(style, st.members.length, Math.max(0, def));
        st.members.forEach((m, i) => { m.role = roles[i]; });
      }
      st.debaters = null; st.mode = 'debate'; st.first = st.members[0].id;
      st.proposal = null; st.proposalCount = 0; st.votes = {};
      const files = st.worktree ? changes(st.worktree) : [];
      const diff = st.worktree ? diffOf(st.worktree) : '';
      appendHistory(dir, history, { kind: 'system', event: 'mode', diff: diff || undefined,
        text: tt('eng.toDebate', { reviewers: st.members.map(m => m.label).join(', '), worker: worker.label }) + (style ? ` (${st.members.map(m => `${m.label} ${shortRoleText(m.role)}`).join(', ')})` : '') + (st.worktree ? tt('eng.changedFiles', { n: files.length }) : '') });
      send = args || tt(diff ? 'dbt.reviewDiff' : 'dbt.review', { note: tt('tag.notice') });
    }
    saveState(dir, st);
  } catch (e) { return { text: e.message }; }
  finally { releaseLock(dir); }
  return { send };
}
