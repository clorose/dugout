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
import { canIsolate } from './sandbox.mjs';
import { makeWorktree, workDir, mergeWorktree, discardWorktree, changes, diffOf } from './worktree.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const words = text => text.split(/[\s,]+/).filter(Boolean);

// ---------- 명령 ----------
// "!초대 이름"처럼 느낌표에 글자가 바로 붙은 글. 영어 명령은 한국어 명령으로 바꿔 처리한다
const ENGLISH = { participants: '참가자', members: '참가자', invite: '초대', kick: '내보내기', remove: '내보내기', isolate: '격리', unisolate: '격리해제', stop: '중단', folder: '폴더', help: '명령어', task: '작업', order: '순서', chair: '의장', merge: '머지', discard: '버리기', debate: '토론', review: '토론', briefing: '브리핑', notify: '알림' };
export function parseCommand(text) {
  const m = text.trim().match(/^!([\p{L}]+)(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  const name = m[1].normalize('NFC').toLowerCase();
  return { name: ENGLISH[name] ?? name, args: m[2]?.trim() ?? '' };
}

export const HELP_ISOLATE = '-# 격리된 참가자는 파일을 못 읽고 대화만 보고 말합니다. 다른 참가자가 인용한 내용은 전달됩니다.';
export const COMMANDS = '`!참가자`, `!초대 이름`, `!내보내기 이름`, `!순서 이름`, `!의장 이름|없음`, `!격리 이름`, `!격리해제 이름`, `!폴더`, `!브리핑`, `!알림`';
export const TASK_HELP = '`!작업 [이름] 할 일`: 토론 없이 AI 하나가 작업 폴더의 파일을 고칩니다. git 저장소면 작업마다 브랜치(워크트리)를 따로 만들어 원래 폴더는 그대로 둡니다. 이름을 빼면 참가자 목록의 맨 앞(⭐)이 맡습니다.';
export const ENGLISH_HELP = '-# 영어로도 됩니다: !participants, !invite, !kick, !order, !chair, !isolate, !unisolate, !folder, !task, !debate(!review), !briefing, !notify, !stop, !merge, !discard';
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

// 프로젝트에서 쓰는 명령 (다음 토론·작업부터 적용). !폴더는 화면이 프로젝트를 폴더에 잇는 방식이 달라서 화면이 처리한다
export async function projectCommand(key, { name, args }) {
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
// 방을 만든다 → { dir, state, header }  header = 방 첫머리에 보여 줄 한 줄 (누가, 어디서)
export function openRoom({ key, cwd, task, seats, title }) {
  const id = newRoomId(title), dir = join(ROOT, id);
  const wt = task ? makeWorktree(cwd, id) : null;
  let st;
  try { st = createRoom(dir, { title, cwd: wt ? workDir(wt) : cwd ?? dir, mode: task ? 'solo' : 'debate', chair: task ? null : chairOf(key), with: seats.map(s => s.model ? `${s.cli}:${s.model}` : s.cli).join(',') }); }
  catch (e) { if (wt) discardWorktree(wt); throw e; }
  if (wt) st.worktree = wt;
  st.project = key;
  if (seats.some(s => s.isolated) && canIsolate()) st.members.forEach((m, i) => { if (seats[i].isolated) m.isolated = true; });
  saveState(dir, st);
  const where = wt ? `작업 폴더 ${tilde(cwd)}의 새 브랜치 \`${wt.branch}\`에서 고칩니다 (원래 폴더는 \`!머지\` 전까지 그대로)${carriedNote(wt)}`
    : task ? `git 저장소가 아니라서 ${tilde(cwd)}를 바로 고칩니다` : cwd ? `작업 폴더 ${tilde(cwd)}` : '작업 폴더 없음';
  const head = task ? `**${st.members[0].label}**${st.members[0].isolated ? ' 🔒' : ''}가 맡았습니다` : st.members.map(m => m.label + (m.isolated ? ' 🔒' : '')).join(', ') + (st.chair ? ` · 의장 ${chairName(st.chair.model ? `${st.chair.cli}:${st.chair.model}` : st.chair.cli)}` : '');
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
  if (name === '작업') return switchMode(dir, 'solo', args, st.project ?? project);
  if (['머지', '버리기', '폴더'].includes(name) && st.worktree) return taskRoomCommand(dir, { name, args }, st.project ?? project);
  const { members, first } = st;
  if (name === '중단') {
    const pid = lockHolder(dir);
    if (pid) { process.kill(pid, 'SIGINT'); return {}; }
    return { text: '진행 중인 토론이 없습니다.' };
  }
  if (name === '참가자') return { text: `지금 참가자: **${members.map(m => showSeat({ cli: cliOf(m), model: m.model, isolated: m.isolated }, m.label) + (m.id === first ? ' ⭐' : '')).join(', ')}**\n-# ⭐ 먼저 말하는 참가자 · 초대할 수 있는 참가자: ${CHOICES}` };
  if (name === '순서' && args) {
    let who; try { who = findMembers(words(args)[0], members)[0]; } catch (e) { return { text: e.message }; }
    postControl(dir, 'first', who.id);
    applyControlIfIdle(dir);
    return { ack: true };
  }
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
  if (name === '토론') return switchMode(dir, 'debate', args, project);
  return { text: `작업 스레드에서 쓸 수 있는 명령: \`!토론 [할 말]\`(다른 AI들이 리뷰), \`!머지\`, \`!버리기\`, \`!중단\`, \`!참가자\`, \`!폴더\`\n-# 더 시킬 일은 명령 없이 그냥 쓰세요.\n${ENGLISH_HELP}` };
}

// 같은 방에서 토론 ↔ 작업을 바꾼다. 워크트리는 처음 작업으로 바꿀 때 만들어 !머지·!버리기까지 유지한다
// 바꿀 때마다 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 규칙도 바뀐다). 앞 기록은 새 세션이 다시 받는다
const lastProposer = (st, history) => st.proposal?.by ?? history.findLast(e => e.kind === 'ai' && e.proposal)?.id;
async function switchMode(dir, to, args, project) {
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
      st.debaters = null; st.mode = 'debate'; st.first = st.members[0].id;
      st.proposal = null; st.proposalCount = 0; st.votes = {};
      const files = st.worktree ? changes(st.worktree) : [];
      const diff = st.worktree ? diffOf(st.worktree) : '';
      appendHistory(dir, history, { kind: 'system', event: 'mode', diff: diff || undefined,
        text: `토론 모드로 바꿨습니다. ${st.members.map(m => m.label).join(', ')}가 ${worker.label}의 작업을 리뷰합니다${st.worktree ? ` · 바뀐 파일 ${files.length}개` : ''}` });
      send = args || (diff ? '작업한 내용을 리뷰해 줘. 바뀐 내용은 바로 위 [알림]의 diff야.' : '작업한 내용을 리뷰해 줘.');
    }
    saveState(dir, st);
  } catch (e) { return { text: e.message }; }
  finally { releaseLock(dir); }
  return { send };
}
