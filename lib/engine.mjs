// 엔진: 화면(Discord, 웹)과 상관없는 명령 처리. 화면은 글을 받아 여기로 넘기고, 돌려받은 결과를 자기 방식으로 보여 준다.
//   프로젝트 = 참가자 설정을 묶는 단위. 키는 작업 폴더(~/…)이고, 폴더 없이 토론하는 곳은 화면이 키를 정한다
//   방 = 토론·작업 하나 (lib/room.mjs)
// 결과: { text } 보여 줄 글 | { ack: true } 받았다는 표시만 | { send } 방의 AI에게 보낼 말 (받았다는 표시 포함) | { closed: true } 방이 끝남
// 안내 문구는 지금 Discord 기준(채널 = 프로젝트, 스레드 = 방)이다. 웹을 붙일 때 화면별 문구로 나눈다
import { readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import {
  ROOT, newRoomId, createRoom, loadState, saveState, loadHistory, appendHistory, makeMember, relabel, cliOf,
  postToInbox, postControl, applyControlIfIdle, lockHolder, acquireLock, releaseLock,
} from './room.mjs';
import { ensureRunner } from './runner.mjs';
import { tilde } from './folders.mjs';
import { adapters, BASE } from '../adapters/index.mjs';
import { CHOICES, parseSeats, findMembers, showSeat, cliFor } from './members.mjs';
import { DUTIES, STYLES, roleFrom, template, planRoles, assign, showRole, shortRole } from './roles.mjs';
import { canIsolate } from './sandbox.mjs';
import { checkFiles, skippedText, openWorkspace, openOf, wsPicked, takeFiles, dropFiles } from './workspace.mjs';
import { makeWorktree, workDir, mergeWorktree, discardWorktree, changes, diffOf } from './worktree.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const words = text => text.split(/[\s,]+/).filter(Boolean);

// ---------- 명령 ----------
// "!초대 이름"처럼 느낌표에 글자가 바로 붙은 글. 영어 명령은 한국어 명령으로 바꿔 처리한다
const ENGLISH = { participants: '참가자', members: '참가자', invite: '초대', kick: '내보내기', remove: '내보내기', isolate: '격리', unisolate: '격리해제', stop: '중단', folder: '폴더', help: '명령어', task: '작업', order: '순서', chair: '의장', merge: '머지', take: '가져오기', discard: '버리기', debate: '토론', review: '토론', briefing: '브리핑', notify: '알림', role: '역할', roles: '역할', start: '시작', cancel: '취소', redteam: '레드팀', codereview: '코드리뷰', ideas: '아이디어' };
export function parseCommand(text) {
  // "!클로드2 역할 크리틱"도 "!역할 클로드2 크리틱"으로 받는다
  const r = text.trim().match(/^!(\S+)\s+(?:역할|role)(?:\s+([\s\S]*))?$/iu);
  if (r && cliFor(r[1].replace(/\d+$/, ''))) return { name: '역할', args: `${r[1]} ${r[2]?.trim() ?? ''}`.trim() };
  const m = text.trim().match(/^!([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  const name = m[1].normalize('NFC').toLowerCase();
  return { name: ENGLISH[name] ?? name, args: m[2]?.trim() ?? '' };
}

export const HELP_ISOLATE = '-# 격리된 참가자는 파일을 못 읽고 대화만 보고 말합니다. 다른 참가자가 인용한 내용은 전달됩니다.';
export const COMMANDS = '`!토론 주제`, `!레드팀 주제`, `!코드리뷰 주제`, `!아이디어 주제`, `!역할`, `!참가자`, `!초대 이름`, `!내보내기 이름`, `!순서 이름`, `!의장 이름|없음`, `!격리 이름`, `!격리해제 이름`, `!폴더`, `!브리핑`, `!알림`';
export const TASK_HELP = '`!작업 [이름] 할 일`: 토론 없이 AI 하나가 작업 폴더의 파일을 고칩니다. git 저장소면 작업마다 브랜치(워크트리)를 따로 만들어 원래 폴더는 그대로 둡니다. 이름을 빼면 참가자 목록의 맨 앞(⭐)이 맡습니다.';
export const ENGLISH_HELP = '-# 영어로도 됩니다: !participants, !invite, !kick, !order, !chair, !isolate, !unisolate, !folder, !task, !debate(!review), !redteam, !codereview, !ideas, !role, !start, !cancel, !briefing, !notify, !stop, !merge, !take, !discard';
const NO_ISOLATE = '격리는 macOS나 bubblewrap(bwrap)이 설치된 Linux에서만 됩니다.';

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
const showChair = key => chairName(chairOf(key)) ? `의장: **${chairName(chairOf(key))}** (토론하지 않고 진행만: 다음 발언자, 논점 경고, 끝낼 때와 결론)` : '의장: 없음 (참가자 찬반으로 끝냅니다)';
// 기본 참가자를 방 참가자처럼 다룬다 (같은 CLI가 여럿이면 claude, claude-2 … 번호로 고른다)
const asMembers = seats => seats.map((s, i) => {
  const n = seats.slice(0, i + 1).filter(x => x.cli === s.cli).length, many = seats.filter(x => x.cli === s.cli).length > 1;
  return { ...s, id: n === 1 ? s.cli : `${s.cli}-${n}`, label: adapters[s.cli].label + (many ? ` ${n}` : ''), seat: s };
});
const showSeats = key => `이 채널의 참가자 (말하는 순서): **${asMembers(seatsOf(key)).map((m, i) => showSeat(m, m.label) + (i ? '' : ' ⭐')).join(', ')}**\n${showChair(key)}\n-# ⭐ 토론에서 먼저 말하고, 이름 없이 \`!작업\`을 쓰면 맡습니다. 바꾸려면 \`!순서 이름\` · 의장은 \`!의장 이름\`, 끄려면 \`!의장 없음\``;
// 이름을 적은 순서대로 앞에 세운다. 적지 않은 참가자는 원래 순서대로 뒤에 붙는다
function reorder(seats, args) {
  const front = words(args).map(w => findMembers(w, asMembers(seats))[0].seat);
  return [...new Set([...front, ...seats])];
}

// ---------- 토론 방식과 역할 ----------
export const isStyle = name => Object.hasOwn(STYLES, name);
const styleLine = (n, s) => `- \`!${n} 주제\`: ${s.when ? `"${s.when}" ` : ''}${s.what}`;
export const styleMenu = () => `**어떤 토론을 할까요?**\n- 채널에 주제만 쓰기: 역할 없이 바로 토론합니다\n${Object.entries(STYLES).map(([n, s]) => styleLine(n, s)).join('\n')}\n\n예: \`!레드팀 결제 모듈을 새로 짜려는 계획\`\n-# 각자 할 일은 주제에 맞춰 정해서 먼저 보여 드립니다. [시작]을 눌러야 시작합니다 · \`/\`를 쳐도 같은 명령이 나옵니다`;
const ROLE_HELP = '`!역할 클로드2 크리틱`처럼 이름을 쓰거나, `!역할 클로드2 비용이 얼마나 드는지 따진다`처럼 할 일을 직접 씁니다(쓴 그대로 전달). 빼려면 `!역할 클로드2 없음`';
const dutyList = () => Object.entries(DUTIES).map(([n, d]) => `- **${n}**: ${d}`).join('\n');
export const roleLines = members => members.map(m => `- **${m.label}** · ${showRole(m.role)}`).join('\n');
// "!역할 …"을 읽어 누구에게 무엇을 줄지 → { set: [[참가자, 역할|null]] } | { text }
function readRoles(args, members) {
  if (!args) return { text: `${roleLines(members)}\n\n**이름만 써도 되는 역할**\n${dutyList()}\n${ROLE_HELP}` };
  const [first, ...more] = args.split(/\s+/), duty = args.slice(first.length).trim();
  let who; try { who = findMembers(first, members)[0]; } catch (e) { return { text: `${e.message}\n${ROLE_HELP}` }; }
  if (!more.length) return { text: `**${who.label}** · ${showRole(who.role)}\n${ROLE_HELP}` };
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
  return `**${STYLES[d.style].title}** · ${d.title}\n${roleLines(draftMembers(d))}\n- **의장${chair ? ` ${chair}` : ''}** · ${chair ? '의견은 안 내고 진행과 결론만 맡습니다' : '없음. 찬반으로 끝냅니다'}\n`
    + (d.files?.length ? `- **쓸 파일 ${d.files.length}개** · ${d.files.slice(0, 15).map(f => `\`${f}\``).join(', ')}${d.files.length > 15 ? ` 외 ${d.files.length - 15}개` : ''}\n-# 이 파일만 새 폴더에 복사해서 토론합니다. 끝나면 의장이 가져갈 것을 고르고, 원래 폴더는 \`!가져오기\` 전까지 그대로입니다\n` : '')
    + (d.skipped?.length ? `-# ${skippedText(d.skipped)}\n` : '')
    + (d.fallback ? `-# ⚠️ ${any ? '역할을 주제에 맞춰 쓰지 못해 기본 역할이나 앞의 안을 그대로 뒀습니다' : '역할을 정하지 못했습니다. 시킬 일을 말하면 다시 정합니다'}. (${d.fallback})\n` : '')
    + '-# 고치려면 그냥 말하세요. 예: 2번은 비용도 보게 해, pay.ts도 넣어 · 버튼 대신 `!시작`, `!취소`도 됩니다';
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
  if (isStyle(name)) return { text: `주제를 같이 적어 주세요. 예: \`!${name} ${{ 레드팀: '결제 모듈을 새로 짜려는 계획', 코드리뷰: 'src/pay.ts의 환불 처리' }[name] ?? '다음에 만들 기능'}\`\n-# ${STYLES[name].what}` };
  if (name === '역할') return { text: `역할은 토론마다 정합니다. 채널에서 \`!토론 주제\`를 쓰면 역할을 정해 먼저 보여 드리고, 진행 중인 토론은 그 스레드에서 \`!역할\`로 바꿉니다.\n\n**이름만 써도 되는 역할**\n${dutyList()}` };
  if (name === '참가자') return { text: `${showSeats(key)}\n-# 다음 토론부터 이 참가자들이 말합니다 · 부를 수 있는 참가자: ${CHOICES} · 모델은 클로드:opus처럼` };
  if (name === '의장') {
    if (!args) return { text: `${showChair(key)}\n-# 바꾸려면 \`!의장 이름\` (예: \`!의장 클로드:opus\`), 끄려면 \`!의장 없음\`` };
    let chair = null;
    if (!['없음', '끄기', 'none', 'off'].includes(args.toLowerCase())) {
      try { const [s] = await parseSeats(words(args)[0]); chair = s.model ? `${s.cli}:${s.model}` : s.cli; } catch (e) { return { text: e.message }; }
    }
    saveChair(key, chair);
    return { text: `${showChair(key)}\n-# 다음 토론부터 적용` };
  }
  if (!args || !['초대', '내보내기', '순서', '격리', '격리해제'].includes(name)) return { text: `채널에서 쓸 수 있는 명령: ${COMMANDS}, \`!작업 [이름] 할 일\`\n-# 채널에 쓰면 다음 토론부터 적용됩니다. \`!중단\`은 스레드에서 씁니다.\n${TASK_HELP}\n${ENGLISH_HELP}` };
  if (name === '격리' && !canIsolate()) return { text: NO_ISOLATE };
  let seats = seatsOf(key);
  try {
    if (name === '초대') seats = [...seats, ...await parseSeats(args)];
    else if (name === '순서') seats = reorder(seats, args);
    else {
      const picked = new Set(findMembers(args, asMembers(seats)).map(m => m.seat));
      if (name === '내보내기') {
        if (seats.length - picked.size < 2) return { text: '토론은 둘 이상이 있어야 합니다. 먼저 다른 참가자를 초대해 주세요.' };
        seats = seats.filter(s => !picked.has(s));
      } else for (const s of picked) s.isolated = name === '격리' || undefined;
    }
  } catch (e) { return { text: e.message.replace('이 토론에 없는', '이 채널에 없는') }; }
  saveSeats(key, seats);
  return { text: `${showSeats(key)}\n-# 다음 토론부터 적용${name.startsWith('격리') ? `\n${HELP_ISOLATE}` : ''}` };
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
  if (!text) return { error: task ? `할 일을 적어 주세요. 예: \`!작업 로그인 버그 고쳐\`, \`!작업 짚쨩 테스트 추가해\`\n-# ${TASK_HELP}` : '글이 있어야 토론을 시작할 수 있습니다.' };
  return { seats, text, title: [...text.split('\n')[0]].slice(0, 30).join('') };
}
export const carriedNote = wt => { const n = Object.keys(wt?.carried ?? {}).length; return n ? ` · 원래 폴더의 커밋 안 된 변경 ${n}개도 가져감` : ''; };
// 고른 파일을 시작 직전에 다시 확인한다 (역할을 정한 뒤 지웠거나 사용자가 직접 적었을 수 있다). 빠지는 것이 있으면 시작하지 않는다
export function pickedFiles(cwd, list) {
  const { files, skipped } = checkFiles(cwd, list);
  if (skipped.length) throw new Error(`토론에 쓸 수 없는 파일이 있습니다. ${skippedText(skipped)}`);
  return files;
}
// 방을 만든다 → { dir, state, header }  header = 방 첫머리에 보여 줄 한 줄 (누가, 어디서)
// files = 복사해 놓고 토론할 파일. 없으면 작업 폴더를 읽기만 하며 토론한다
export function openRoom({ key, cwd, task, seats, title, roles = [], files = [] }) {
  if (task && !cwd) throw new Error('작업 방은 작업 폴더가 필요합니다. 먼저 작업 폴더를 정해 주세요.');
  const picked = !task && cwd && files.length ? pickedFiles(cwd, files) : [];
  const id = newRoomId(title), dir = join(ROOT, id);
  const wt = task ? makeWorktree(cwd, id) : null;
  let st;
  try { st = createRoom(dir, { title, cwd: wt ? workDir(wt) : cwd ?? dir, mode: task ? 'solo' : 'debate', chair: task ? null : chairOf(key), roles, with: seats.map(s => s.model ? `${s.cli}:${s.model}` : s.cli).join(',') }); }
  catch (e) { if (wt) discardWorktree(wt); throw e; }
  if (wt) st.worktree = wt;
  st.project = key;
  if (seats.some(s => s.isolated) && canIsolate()) st.members.forEach((m, i) => { if (seats[i].isolated) m.isolated = true; });
  saveState(dir, st);
  if (picked.length) openWorkspace(dir, st, cwd, picked);
  const where = picked.length ? `${tilde(cwd)}에서 파일 ${picked.length}개를 복사한 새 폴더에서 토론합니다 (원래 폴더는 \`!가져오기\` 전까지 그대로)` : wt ? `작업 폴더 ${tilde(cwd)}의 새 브랜치 \`${wt.branch}\`에서 고칩니다 (원래 폴더는 \`!머지\` 전까지 그대로)${carriedNote(wt)}`
    : task ? `git 저장소가 아니라서 ${tilde(cwd)}를 바로 고칩니다` : cwd ? `작업 폴더 ${tilde(cwd)}` : '작업 폴더 없음';
  const head = task ? `**${st.members[0].label}**${st.members[0].isolated ? ' 🔒' : ''}가 맡았습니다` : st.members.map(m => m.label + (m.role ? `(${shortRole(m.role)})` : '') + (m.isolated ? ' 🔒' : '')).join(', ') + (st.chair ? ` · 의장 ${chairName(st.chair.model ? `${st.chair.cli}:${st.chair.model}` : st.chair.cli)}` : '');
  return { dir, state: st, header: `${head} · ${where} · 멈추려면 !중단` };
}
// 방의 AI에게 말을 보낸다 (토론 프로세스가 없으면 띄운다)
export function sendToRoom(dir, text) {
  postToInbox(dir, text);
  ensureRunner(dir);
}

// ---------- 방 안 명령 ----------
// project = 방의 프로젝트 키 (예전 방은 state에 없어서 화면이 알려 준다). 처음부터 작업이었던 방을 토론으로 바꿀 때 기본 참가자를 쓴다
export async function roomCommand(dir, { name, args }, { project } = {}) {
  const st = loadState(dir);
  if (st.mode === 'solo') return taskRoomCommand(dir, { name, args }, st.project ?? project);
  if (openOf(st) && ['가져오기', '머지', '버리기', '폴더', '작업'].includes(name)) return filesCommand(dir, name);
  if (name === '가져오기') return { text: '가져올 파일이 없습니다.' };
  if (name === '작업') return switchMode(dir, 'solo', args, st.project ?? project);
  if (['머지', '버리기', '폴더'].includes(name) && st.worktree) return taskRoomCommand(dir, { name, args }, st.project ?? project);
  const { members, first } = st;
  if (name === '중단') {
    const pid = lockHolder(dir);
    if (pid) { process.kill(pid, 'SIGINT'); return {}; }
    return { text: '진행 중인 토론이 없습니다.' };
  }
  if (name === '참가자') return { text: `지금 참가자: **${members.map(m => showSeat({ cli: cliOf(m), model: m.model, isolated: m.isolated }, m.label) + (m.role ? ` · ${shortRole(m.role)}` : '') + (m.id === first ? ' ⭐' : '')).join(', ')}**\n-# ⭐ 먼저 말하는 참가자 · 초대할 수 있는 참가자: ${CHOICES}` };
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
  if (isStyle(name)) return { text: `이미 토론 중인 스레드입니다. 새 토론은 채널에서 \`!${name} 주제\`로 여세요. 여기서 역할만 바꾸려면 \`!역할\`을 쓰세요.` };
  if ((name === '격리' || name === '격리해제') && args) {
    if (name === '격리' && !canIsolate()) return { text: NO_ISOLATE };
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
        if (members.length - out.size < 2) return { text: '토론은 둘 이상이 있어야 합니다. 먼저 다른 참가자를 초대해 주세요.' };
        for (const m of out) postControl(dir, 'leave', m.id);
      }
    } catch (e) { return { text: e.message }; }
    applyControlIfIdle(dir); // 들어오고 나간 알림은 방 기록에 남는다
    return { ack: true };
  }
  if (name === '폴더') return { text: `이 토론의 작업 폴더: **${st.cwd === dir || st.cwd.startsWith(ROOT + '/') ? '없음' : tilde(st.cwd)}**\n-# 작업 폴더는 토론 중에 바꿀 수 없습니다. 채널에서 \`!폴더\`로 바꾸면 다음 토론부터 적용됩니다.` };
  return { text: `스레드에서 쓸 수 있는 명령: ${COMMANDS.replace(', `!폴더`', '').replace('!순서 이름', '!순서 이름` (먼저 말할 참가자)')}, \`!중단\`, \`!작업 [이름] [할 말]\`(이 스레드에서 작업으로 바꾸기)\n-# 스레드에 쓰면 이 토론에만 적용됩니다.\n${ENGLISH_HELP}` };
}

// 고른 파일만 복사해 놓고 하는 토론 (lib/workspace.mjs). done = 폴더를 치웠다. 스레드는 닫지 않는다 (이어서 토론할 수 있다)
function filesCommand(dir, name) {
  if (name === '폴더') { const ws = loadState(dir).workspace; return { text: `파일 ${ws.files.length}개를 복사한 폴더에서 토론합니다: **${tilde(ws.path)}**\n-# 원래 폴더 ${tilde(ws.src)}는 \`!가져오기\` 전까지 그대로입니다.` }; }
  if (name === '작업') return { text: '먼저 토론에서 나온 파일을 `!가져오기`로 옮기거나 `!버리기`로 치운 뒤 작업으로 바꿔 주세요.' };
  if (!acquireLock(dir)) return { text: '아직 토론하는 중입니다. 끝나길 기다리거나 `!중단`한 뒤 다시 해 주세요.' };
  try {
    const st = loadState(dir), ws = openOf(st);
    if (!ws) return { text: '이미 치운 폴더입니다.' };
    if (name === '버리기') { dropFiles(dir, st); return { text: `🗑️ 토론에서 바꾼 파일을 버렸습니다. 원래 폴더 ${tilde(ws.src)}는 그대로입니다.`, done: true }; }
    if (!wsPicked(ws).length) return { text: '가져올 파일이 없습니다. 바꿀 것이 있으면 이 토론에 이어서 말하고, 폴더만 치우려면 `!버리기`를 쓰세요.' };
    const list = takeFiles(dir, st);
    return { text: `✅ 파일 ${list.length}개를 ${tilde(ws.src)}로 가져왔습니다: ${list.map(c => `${c.file}${{ A: ' (새 파일)', D: ' (지움)' }[c.status] ?? ''}`).join(', ')}`, done: true };
  } catch (e) { return { text: e.message }; }
  finally { releaseLock(dir); }
}

// 작업 방: AI 하나가 워크트리(또는 작업 폴더)에서 일한다
async function taskRoomCommand(dir, { name, args }, project) {
  const st = loadState(dir), wt = st.worktree, me = st.members[0];
  if (name === '중단') {
    const pid = lockHolder(dir);
    if (pid) { process.kill(pid, 'SIGINT'); return {}; }
    return { text: '진행 중인 작업이 없습니다.' };
  }
  if (name === '참가자') return { text: `이 작업은 **${showSeat({ cli: cliOf(me), model: me.model, isolated: me.isolated }, me.label)}**가 맡고 있습니다.\n-# 다른 AI에게 시키려면 채널에서 \`!작업 이름 할 일\`로 새 작업을 여세요.` };
  if (name === '폴더') return { text: wt ? `작업 폴더: **${tilde(st.cwd)}** (브랜치 \`${wt.branch}\`)\n-# 원래 폴더 ${tilde(wt.repo)}는 \`!머지\` 전까지 그대로입니다.` : `작업 폴더: **${tilde(st.cwd)}**\n-# git 저장소가 아니라서 이 폴더를 바로 고칩니다.` };
  if (name === '머지' || name === '버리기') {
    if (!wt) return { text: 'git 저장소가 아니라서 작업 폴더를 바로 고쳤습니다. 합치거나 버릴 브랜치가 없습니다.' };
    if (wt.done) return { text: '이미 끝난 작업입니다.' };
    if (lockHolder(dir)) return { text: 'AI가 아직 일하는 중입니다. 끝나길 기다리거나 `!중단`한 뒤 다시 해 주세요.' };
    let text;
    try {
      if (name === '버리기') { discardWorktree(wt); text = `🗑️ 작업을 버렸습니다. 원래 폴더 ${tilde(wt.repo)}는 그대로입니다.`; }
      else {
        const r = mergeWorktree(wt, `chore: ${st.title}`.slice(0, 50));
        text = r.nothing ? '바뀐 게 없어서 합칠 것이 없습니다. 작업을 닫았습니다.' : `✅ ${tilde(wt.repo)}의 \`${r.into}\` 브랜치에 합쳤습니다 (커밋 ${r.merged}개).`;
      }
    } catch (e) { return { text: e.message }; }
    const fresh = loadState(dir); fresh.worktree = { ...wt, done: name === '머지' ? 'merged' : 'discarded' }; saveState(dir, fresh);
    return { text: `${text}\n-# 이 스레드는 끝났습니다. 새 작업은 채널에서 \`!작업\`으로 여세요.`, closed: true };
  }
  if (name === '토론' || name === '코드리뷰') return switchMode(dir, 'debate', args, project, name === '코드리뷰' ? name : null);
  if (name === '역할') return { text: '역할은 토론에서 정합니다. `!토론`으로 리뷰를 시작한 뒤 `!역할`을 쓰거나, `!코드리뷰`로 검사와 변호를 나눠 시작하세요.' };
  return { text: `작업 스레드에서 쓸 수 있는 명령: \`!토론 [할 말]\`(다른 AI들이 리뷰. \`!코드리뷰\`면 검사와 변호로 나눔), \`!머지\`, \`!버리기\`, \`!중단\`, \`!참가자\`, \`!폴더\`\n-# 더 시킬 일은 명령 없이 그냥 쓰세요.\n${ENGLISH_HELP}` };
}

// 같은 방에서 토론 ↔ 작업을 바꾼다. 워크트리는 처음 작업으로 바꿀 때 만들어 !머지·!버리기까지 유지한다
// 바꿀 때마다 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 규칙도 바뀐다). 앞 기록은 새 세션이 다시 받는다
const lastProposer = (st, history) => st.proposal?.by ?? history.findLast(e => e.kind === 'ai' && e.proposal)?.id;
async function switchMode(dir, to, args, project, style = null) {
  if (loadState(dir).worktree?.done) return { text: '이미 끝난 작업입니다. 새 작업은 채널에서 `!작업`으로 여세요.' };
  if (!acquireLock(dir)) return { text: `${loadState(dir).mode === 'solo' ? 'AI가 일하는' : '토론하는'} 중입니다. 끝나길 기다리거나 \`!중단\`한 뒤 다시 해 주세요.` };
  let send;
  try {
    const st = loadState(dir), history = loadHistory(dir);
    const taken = new Set([...st.members, ...(st.debaters ?? [])].map(m => m.id).concat(history.filter(e => e.id).map(e => e.id)));
    if (to === 'solo') {
      if (!st.worktree && (st.cwd === dir || st.cwd.startsWith(ROOT + '/'))) return { text: '작업 폴더 없이 토론한 스레드라서 작업으로 바꿀 수 없습니다. 작업 폴더가 있는 채널에서 `!작업`으로 여세요.' };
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
      send = rest || '위 토론의 결론대로 작업해 줘.';
    } else {
      // 토론할 참가자: 작업으로 바꾸기 전 참가자, 처음부터 작업이었으면 프로젝트의 기본 참가자
      const worker = st.members[0];
      const members = st.debaters ?? seatsOf(project).map(s => Object.assign(makeMember(s.model ? `${s.cli}:${s.model}` : s.cli, true, taken), s.isolated ? { isolated: true } : {}));
      if (members.length < 2) return { text: '토론은 둘 이상이 있어야 합니다. 채널에서 `!초대`로 참가자를 늘려 주세요.' };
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
        text: `토론 모드로 바꿨습니다. ${st.members.map(m => m.label).join(', ')}가 ${worker.label}의 작업을 리뷰합니다${style ? ` (${st.members.map(m => `${m.label} ${shortRole(m.role)}`).join(', ')})` : ''}${st.worktree ? ` · 바뀐 파일 ${files.length}개` : ''}` });
      send = args || (diff ? '작업한 내용을 리뷰해 줘. 바뀐 내용은 바로 위 [알림]의 diff야.' : '작업한 내용을 리뷰해 줘.');
    }
    saveState(dir, st);
  } catch (e) { return { text: e.message }; }
  finally { releaseLock(dir); }
  return { send };
}
