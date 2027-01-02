#!/usr/bin/env node
// lycao: 대화방에서 코딩 CLI들이 사용자 메시지를 두고 합의할 때까지 토론한다.
//
//   lycao "메시지" [--with claude,codex] [--first codex] [--max-rounds 6]
//                   [--cwd DIR] [--timeout 600] [--title 방이름]
//       새 방을 만들고 메시지를 첫 메시지로 보낸 뒤 토론을 진행한다.
//   lycao "메시지" --solo [--with claude]
//       1:1 작업 방. AI 하나가 작업 폴더의 파일을 고치며 사용자와 대화한다 (토론·투표 없음).
//   lycao --room <방 ID 또는 폴더> ["메시지"]
//       기존 방에 메시지를 보내고 토론을 진행한다. 메시지가 없으면 쌓인 메시지만 처리한다.
//
// 방 = ~/.dugout/<ID>/ 폴더 (lib/room.mjs 참고). 토론이 끝나도 방은 남고,
// 다음 메시지가 오면 참가자들이 이전 대화를 기억한 채 이어간다.
// 진행 중 참여/퇴장: <방>/control/ 에 {"op":"join","who":"glm"} (CLI 이름) / {"op":"leave","who":"glm-2"} (참가자 ID) JSON. 다음 턴 전에 반영.
// 진행 중 사용자 메시지: <방>/inbox/ 에 .txt. 다음 턴 전에 반영. (웹 UI가 이 파일들을 쓴다)
// 의장이 있으면: 토론자가 말할 때마다 의장이 다음 발언자·논점 경고·끝낼지를 정하고, 끝낼 때 결론을 쓴다 (투표 없음).
//       --max-rounds는 의장이 끝내지 않을 때의 안전장치다. 닿으면 의장에게 결론을 쓰게 한다.
// 종료(의장 없음): 참가자가 [제안]으로 결론 문안을 내면 번호가 붙고, 현재 참가자 전원이 최신 제안에 [찬성 N]하면 합의.
//       아니면 --max-rounds 에서 멈추고 마지막 제안과 찬반 상태를 남긴다.
// 결론 정리: <방>/task.json 에 {"op":"doc"} 이 있으면 사용자 메시지를 다 처리한 뒤 한 명이 결론을 문서로 쓴다.
//       문서는 작업 폴더의 docs/debate/ 에 저장하고 기록에 kind:'doc' 으로 남긴다.
// 용어: 턴 = 한 명이 한 번 말하기, 라운드 = 모두가 한 번씩 말하기, 토론 = 메시지 하나를 두고 끝날 때까지.

import './lib/watch-env.mjs';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { getAdapter, adapters } from './adapters/index.mjs';
import { run } from './adapters/_spawn.mjs';
import { isolation } from './lib/sandbox.mjs';
import { autoPull, pulledText, stuckText } from './lib/pull.mjs';
import { changes, commitsOf, gitDirOf, intoOf, makeWorktree, pullBase, reopenWorktree, repoOf, unfinished, unstageCarried, workDir } from './lib/worktree.mjs';
import { gitGate } from './lib/own-git.mjs';
import { testGuide } from './lib/test-run.mjs';
import { commitFormat } from './lib/commit-format.mjs';
import { timesOf } from './lib/tags.mjs';
import { topOf } from './lib/branch.mjs';
import { takeMoved } from './lib/home-folder.mjs';
import { openOf, openWorkspace, wsChanges, wsDiff, wsPicked, skippedText } from './lib/workspace.mjs';
import { handoff, isSummed } from './lib/handoff.mjs';
import { roleBlock, chairRoles, hideBlind, missedBlind, roleFrom, turnRule, planRoles, STYLES, styleText } from './lib/roles.mjs';
import { carriedNote, isStyle, pickedFiles, roomCommand, parseCommand, cmd } from './lib/engine.mjs';
import { proposalLabel, sinceClear, packedEvent } from './lib/room.mjs';
import {
  ROOT, newRoomId, isRoom, markOwn, loadState, saveState, createRoom, loadHistory, appendHistory, fmtEntry, cutNote,
  applyControl, drainInbox, nextInbox, listInbox, takeInbox, backInbox, whenOf, hasInbox, isHeld, postToInbox, acquireLock, releaseLock, cliOf, makeMember, relabel, takeTask, docTarget,
} from './lib/room.mjs';
import { nextOut } from './lib/queue-order.mjs';
import { isClear } from './lib/commands.mjs';
import { startsWithAny, tt } from './lib/i18n.mjs';
import { prompt } from './lib/prompts.mjs';
import { permOf, askWhy, askRiskKinds, canCommit } from './lib/perm.mjs';
import { openTree, hasWork } from './lib/merge.mjs';
import { commitFirst } from './lib/conflict.mjs';
import { ours, takeMarks } from './lib/marks.mjs';
import { loadTitles, setTitle } from './lib/titles.mjs';
import { keepPast } from './lib/past.mjs';
import { postRelay, tooMany } from './lib/relay.mjs';
import { newAsk } from './lib/ask.mjs';
import { runGroup } from './lib/group.mjs';
import { coachLook, coachNow } from './lib/coach.mjs';
import { openCloud } from './lib/cloud.mjs';
import { gaveBack } from './lib/cloud-give.mjs';
import { keepVisuals, moreVisuals, readyVisuals } from './lib/visuals.mjs';
import { withEffort } from './lib/effort.mjs';
import { ensureRunner } from './lib/runner.mjs';
import { fileOf, ringOf } from './lib/context.mjs';
import { restMin } from './lib/idle-compact.mjs';
import { stepLog } from './lib/steps.mjs';
import { initRoots } from './lib/folders.mjs';

initRoots();

// ---------- 인자 ----------
function parseArgs(argv) {
  const o = { with: null, first: null, maxRounds: 6, cwd: process.cwd(), timeout: 600, title: null, room: null, text: null, lang: null, solo: false, chair: null, style: null, files: null, end: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { const v = argv[++i]; if (v == null || v.startsWith('--')) fail(tt('cli.needValue', { opt: a })); return v; };
    if (a === '--with') o.with = next();
    else if (a === '--first') o.first = next();
    else if (a === '--max-rounds') o.maxRounds = posInt(a, next());
    else if (a === '--cwd') o.cwd = resolve(next());
    else if (a === '--timeout') o.timeout = posInt(a, next());
    else if (a === '--title') o.title = next();
    else if (a === '--lang') o.lang = next();
    else if (a === '--room') o.room = next();
    else if (a === '--solo') o.solo = true;
    else if (a === '--chair') o.chair = next();
    else if (a === '--style') { const v = next(); o.style = parseCommand(`!${v}`)?.name; if (!isStyle(o.style)) fail(tt('cli.badStyle', { v, list: Object.keys(STYLES).map(cmd).join(', ') })); }
    else if (a === '--files') (o.files ??= []).push(...next().split(',').map(f => f.trim()).filter(Boolean));
    else if (a === '--take') o.end = '가져오기';
    else if (a === '--discard') o.end = '버리기';
    else if (a === '--role') { const m = next().match(/^([\w-]+)\s*=\s*([\s\S]+)$/); if (!m) fail(tt('cli.badRole')); (o.roles ??= []).push({ id: m[1], role: roleFrom(m[2]) }); }
    else if (a === '-h' || a === '--help') { usage(); process.exit(0); }
    else if (a.startsWith('--')) { console.error(tt('cli.unknownOpt', { opt: a })); usage(); process.exit(2); }
    else o.text = o.text == null ? a : `${o.text} ${a}`;
  }
  if (!o.room && !o.text) { usage(); process.exit(2); }
  if (o.end && (!o.room || o.text)) fail(tt('cli.endNeedsRoom'));
  if ((o.style || o.files) && (o.room || o.solo)) fail(tt('cli.styleNewOnly'));
  if (o.style || o.files) o.chair ??= 'claude'; // 웹·Discord와 같이 의장이 진행하고 가져갈 파일을 고른다. 빼려면 --chair none
  o.with ??= o.solo ? 'claude' : 'claude,codex';
  return o;
}
function fail(msg) { console.error(msg); process.exit(2); }
function posInt(opt, v) { return /^[1-9]\d*$/.test(v) ? Number(v) : fail(tt('cli.needInt', { opt, v })); }
function usage() {
  console.error(tt('cli.usage', { styles: Object.keys(STYLES).map(n => tt('cli.styleItem', { name: cmd(n), what: styleText(n, 'what') })).join(', '), adapters: Object.keys(adapters).join(', '), root: ROOT }));
}

// ---------- 프롬프트 ----------
// 글은 locales/prompts/<언어>/debate*.md에, 짧은 줄은 locales/<언어>.json의 dbt.*에 있다. 기록의 표시([사용자]·[알림]·[의장])도 고른 언어로 쓴다 (tag.*, lib/room.mjs fmtEntry)
// 의장 없는 토론(vote): 참가자가 결론을 제안하고 찬반으로 끝낸다. 의장이 있는 토론(chair): 의장이 진행하고 끝내며 결론을 쓴다. 토론자는 JSON 블록을 붙이지 않는다
// 압축 모드(compact): 토론 본문은 사람이 아니라 다른 AI가 읽으므로 문장 대신 메모로 쓰게 해서 출력 토큰을 줄인다
function briefing(me, others, late, lang) {
  const chair = !!state.chair, picked = !me.isolated && ws(), compact = lang === 'compact', en = lang === 'en';
  return prompt('debate', { name: me.label, others: others.map(o => `"${o.label}"`).join(', '), late, here: !late, full: !compact, isolated: me.isolated, picked, files: picked && ws().files.join(', '), folder: !me.isolated && !picked, noedit: !picked,
    chair, vote: !chair, compact, compactVote: compact && !chair, enChair: en && chair, enVote: en && !chair, follow: !compact && !en }).trimEnd();
}
const COACH_RULES = 7; // 코치 지침(locales/prompts/*/coach.md)이 크게 바뀌면 올린다. 그 전에 시작한 코치에게 다음 말에 새 지침을 한 번 알린다
// 1:1 작업 방: 토론 규칙과 JSON 블록 없이, 사용자 요청대로 작업 폴더에서 일한다
function soloBriefing(me) {
  if (state.coach) { delete me.coachSaw; me.coachRules = COACH_RULES; delete me.formatTold; return prompt('coach', { project: state.coach, cwd: state.cwd }) + tellFormat(me); }
  if (me.cloud) { Object.assign(me, { visuals: true, commitFree: true, testTold: true }); for (const k of ['mergeTold', 'titleTold', 'relayTold', 'formatTold']) delete me[k]; return prompt('cloud', { name: me.label }) + tellTitle(me) + tellMerge(me) + tellRelay(me) + tellFormat(me); } // 이 기기의 폴더와 그림 폴더는 거기에 없다
  const wt = state.worktree, read = me.perm === 'read'; if (!read) me.visuals = true; me.commitFree = true; delete me.mergeTold; delete me.titleTold; delete me.relayTold; delete me.testTold; delete me.formatTold;
  return prompt('solo', { name: me.label, cwd: state.cwd, read, write: !read, branch: wt && !wt.from ? wt.branch : '', moved: wt?.from ?? '', tree: wt?.branch, repo: wt?.repo, visuals: read ? '' : visualGuide() }) + tellTitle(me) + tellMerge(me) + tellRelay(me) + tellTest(me) + tellFormat(me);
}
// 2027-01-01 전의 안내는 커밋하지 말라고 했다(lycao가 하나로 묶었다). 그때 시작한 대화에 거둔다고 한 번 알린다. 커밋하는 법은 말하지 않는다. 사용자와 프로젝트가 정한다
const tellCommit = me => { if (state.coach || me.commitFree || me.perm === 'read' || !openTree(state)) return ''; me.commitFree = true; unstageCarried(state.worktree); return `\n\n${tt('sys.commitFree')}`; };
// 한 단위의 일이 끝나면 합치자고 묻는 법 (lib/merge.mjs). 새 대화의 규칙에도, 이 기능이 생기기 전에 시작한 대화에도 한 번 알린다
//   안내가 크게 바뀌면 MERGE_RULES를 올려 하던 대화에도 다시 알린다. 클라우드의 AI는 커밋하지 않는다 (locales/prompts/*/cloud.md)
const MERGE_RULES = 2;
const tellMerge = me => { if (state.coach || me.mergeTold === MERGE_RULES || me.perm === 'read' || !openTree(state)) return ''; me.mergeTold = MERGE_RULES; return `\n\n${prompt('merge-ask', { commit: !me.cloud })}`; };
// 다른 대화를 기다리거나 일을 넘기는 법과 푸시를 맡기는 법 (lib/relay.mjs). 한 번만 알린다. 안내가 크게 바뀌면 RELAY_RULES를 올려 다시 알린다
const RELAY_RULES = 5;
const tellRelay = me => { if (state.coach || me.relayTold === RELAY_RULES) return ''; me.relayTold = RELAY_RULES; return `\n\n${prompt('relay')}`; };
// 테스트를 lycao에 맡기는 법 (lib/test-run.mjs). 설정에서 켰을 때 한 번 알리고, 끄면 그만하라고 알린다. 격리한 AI는 lycao의 파일을 못 읽어서 뺀다
function tellTest(me) {
  const on = !state.coach && !me.isolated && me.perm !== 'read' && !!timesOf().test; if (on === !!me.testTold) return '';
  if (on) { me.testTold = true; return `\n\n${testGuide(dir)}`; }
  delete me.testTold; return me.perm === 'read' ? '' : `\n\n${tt('test.off')}`;
}
// 사용자가 정한 커밋 형식 (lib/commit-format.mjs). 처음과 내용이 바뀐 뒤에 한 번 알리고, 없음으로 바꾸면 그만 따르라고 알린다. 코치는 읽기 전용이어도 커밋 제목을 지으므로 알린다
function tellFormat(me) {
  if (me.perm === 'read' && !state.coach) return '';
  const format = commitFormat(), sum = format && createHash('sha256').update(format).digest('hex').slice(0, 16); if (sum === (me.formatTold ?? '')) return '';
  if (format) { me.formatTold = sum; return `\n\n${prompt('commit-format', { format })}`; }
  delete me.formatTold; return `\n\n${tt('format.off')}`;
}
// 지금 대화 제목. 바꾼 이름은 state.json이 아니라 titles.json에 있다 (lib/titles.mjs)
const roomId = () => dir.split('/').pop();
const titleNow = () => loadTitles()[roomId()]?.title || state.title || history.find(e => e.kind === 'user')?.text.split('\n')[0].slice(0, 30) || '';
// 제목과 바꾸는 법을 알린다. 처음 한 번과, 사용자가 제목을 바꾼 뒤의 첫 말에만. 임시 제목(state.autoTitle)이면 AI가 지을 때까지 말마다 부탁한다
const tellTitle = me => { const title = titleNow(), first = !!state.autoTitle && !loadTitles()[roomId()]?.title; if (state.coach || !title || (me.titleTold === title && !first)) return ''; me.titleTold = title; return `\n\n${prompt('title', { title, first, asked: !first })}`; };
// 답 끝에 적은 줄(lib/marks.mjs)을 뗀다 → { said: 기록에 넣을 것, title: 새 제목, relays: 다른 대화에 할 것 }. 합칠 것이 없으면 합치자고 묻지 않는다
function saidBy(raw) {
  const { text, merge, title, relays } = takeMarks(raw, { coach: !!state.coach }), wt = merge && openTree(state);
  return { title, relays, said: { text: text || (relays ? tt(relays.every(r => r.op === 'push') ? 'push.only' : relays.every(r => r.op === 'ask') ? 'ask.only' : relays.every(r => r.op === 'done') ? 'relay.doneOnly' : 'relay.only') : merge ? tt('merge.ready') : title ? tt('sys.titled', { title }) : text), ...(wt && hasWork(wt) && { merge: { title: merge } }) } };
}
// 커밋하지 않고 머지하자고 했으면 버튼을 띄우지 않고 그 AI에게 먼저 커밋하게 한다. 눌러야 실패를 알게 되지 않게. 안내(merge-ask.md)를 놓쳤을 때만 걸린다
//   한 번만 돌려보낸다. 또 그러면 버튼 대신 까닭을 적는다 (돌려준 함수를 답을 기록한 뒤에 부른다). 일을 넘기거나 푸시하는 답은 lib/relay.mjs가 알린다
function holdMerge(me, said, relays = []) {
  const sent = state.commitFirst; delete state.commitFirst;
  if (!said.merge || relays.some(r => ['tell', 'push'].includes(r.op)) || !canCommit(me)) return () => {};
  const wt = openTree(state), text = commitFirst(dir, wt); if (!text) return () => {};
  const why = tt('merge.uncommitted', { n: unfinished(wt).length }); delete said.merge; if (said.text === tt('merge.ready')) said.text = why;
  if (sent && loadHistory(dir).findLast(e => e.kind === 'user')?.text === sent) return () => add({ kind: 'system', event: 'merge-failed', text: tt('relay.mergeFailed', { msg: why }), git: { why } });
  state.commitFirst = text; postToInbox(dir, text); return () => {};
}
function relay(list = []) {
  for (const x of list.filter(x => x.op === 'done')) postRelay(roomId(), x); list = list.filter(x => x.op !== 'done'); // 그만 기다리는 것은 많이 주고받았어도 받는다
  if (!list.length) return;
  if (tooMany(history)) return void add({ kind: 'system', event: 'relay-stopped', text: tt('relay.tooMany') });
  for (const x of list) postRelay(roomId(), x.op === 'ask' ? { ...x, ask: newAsk(dir, members[0], x) } : x);
}
function retitle(me, title) {
  if (!title || title === titleNow()) return;
  me.titleTold = setTitle(roomId(), title); add({ kind: 'system', event: 'titled', text: tt('sys.titled', { title: me.titleTold }) });
}
// 코치에게는 말마다 그 프로젝트의 지금 상황을 붙인다 (lib/coach.mjs). 지난번과 같고 그사이 대화를 압축하지 않았으면 다시 넣지 않는다
async function tellNow(me) {
  const rules = me.coachRules === COACH_RULES ? '' : `\n\n${tt('tag.notice')} ${tt('dbt.newRules')}\n${soloBriefing(me)}`;
  const now = await coachNow(dir).catch(() => ''), saw = `${history.filter(e => e.event === 'compacted').length} ${now}`; if (!now || me.coachSaw === saw) return rules;
  me.coachSaw = saw; return `${rules}\n\n${now}`;
}
const visualGuide = () => prompt('visuals', { dir: readyVisuals(dir) });
// 이 기능이 생기기 전에 시작했거나 읽기만으로 시작한 대화에는 한 번 따로 알린다
const tellVisuals = me => { if (me.visuals || me.perm === 'read') return ''; me.visuals = true; return `\n\n${tt('tag.notice')} ${tt('dbt.visuals')}\n${visualGuide()}`; };

// ---------- lycao run / attach / ls: lycao가 연 터미널 (lib/pty-cli.mjs) ----------
if (['run', 'attach', 'ls'].includes(process.argv[2])) process.exit(await (await import('./lib/pty-cli.mjs')).ptyCli(process.argv.slice(2)));
// lycao claude [인자…] = lycao run claude [인자…] (AI 이름을 바로 쓴다)
if (['claude', 'codex', 'agy', 'opencode'].includes(process.argv[2])) process.exit(await (await import('./lib/pty-cli.mjs')).ptyCli(['run', ...process.argv.slice(2)]));
// lycao (인자 없이) = 웹 화면 열기. 서버가 없으면 뒤에서 띄운다 (lib/open-ui.mjs)
if (process.argv.length === 2) process.exit(await (await import('./lib/open-ui.mjs')).openUi());
if (['pair', 'join', 'peers', 'unpair'].includes(process.argv[2])) process.exit(await (await import('./lib/peer-cli.mjs')).peerCli(process.argv.slice(2)));
if (process.argv[2] === 'doctor') process.exit(await (await import('./lib/setup.mjs')).doctorCli(process.argv.slice(3)));

// ---------- 방 준비 ----------
const o = parseArgs(process.argv.slice(2));
let dir;
if (o.room) {
  dir = existsSync(o.room) ? resolve(o.room) : join(ROOT, o.room);
  if (!isRoom(dir)) { console.error(tt('cli.noRoom', { room: o.room })); process.exit(2); }
} else {
  const title = o.title ?? o.text.split('\n')[0].slice(0, 30);
  dir = join(ROOT, newRoomId(title));
  let files = [];
  try {
    if (o.files) files = pickedFiles(o.cwd, o.files);
    if (o.style) {
      // 웹과 달리 확인을 받지 않는다: 터미널로 토론을 여는 쪽(주로 다른 AI)은 이미 시킬 일을 알고 있다
      const taken = new Set(), seats = o.with.split(',').map(s => s.trim()).filter(Boolean).map(s => makeMember(s, true, taken)); relabel(seats);
      const mine = new Map((o.roles ?? []).map(r => [r.id, r.role]));
      for (const id of mine.keys()) if (!seats.some(m => m.id === id)) fail(tt('err.roleNoMember', { id }));
      if (!o.files || seats.some(m => !mine.has(m.id))) {
        console.log(tt('cli.planning'));
        const p = await planRoles({ style: o.style, text: o.text, seats, cwd: o.cwd });
        if (p.fallback) console.log(tt('cli.planFallback', { reason: p.fallback }));
        if (!o.files) { files = p.files ?? []; if (p.skipped?.length) console.log(skippedText(p.skipped)); }
        o.roles = seats.map((m, i) => mine.get(m.id) ?? p.roles[i]);
      }
    }
  } catch (e) { fail(e.message); }
  let made;
  try { made = createRoom(dir, { title, cwd: o.cwd, maxRounds: o.maxRounds, first: o.first, timeout: o.timeout, with: o.with, lang: o.lang, mode: o.solo ? 'solo' : 'debate', chair: o.chair && o.chair !== 'none' ? o.chair : null, roles: o.roles }); }
  catch (e) { console.error(e.message); process.exit(2); }
  if (files.length) openWorkspace(dir, made, o.cwd, files);
  console.log(tt('cli.room', { dir }));
  for (const m of made.members) if (m.role) console.log(`- ${m.label}: ${[m.role.name, m.role.duty].filter(Boolean).join(': ')}`);
  if (files.length) console.log(tt('cli.files', { list: files.join(', ') }));
}
if (o.end) {
  const r = await roomCommand(dir, { name: o.end, args: '' });
  console.log(r.text);
  if (!r.done && !r.closed) process.exit(1);
  appendHistory(dir, loadHistory(dir), { kind: 'system', event: o.end === '버리기' ? 'discard' : 'merge', text: r.text.split('\n')[0].replace(/^(✅|↩️)\s*/u, ''), git: r.git });
  process.exit(0);
}
if (o.text) postToInbox(dir, o.text);

if (!acquireLock(dir)) {
  console.log(tt('cli.alreadyRunning'));
  process.exit(0);
}

const state = loadState(dir);
if (state.mode === 'group') { await runGroup(dir, state); process.exit(); } // 그룹 채팅은 토론·1:1과 진행이 다르다 (lib/group.mjs)
const members = state.members;
const solo = state.mode === 'solo';
const ws = () => solo ? null : openOf(state); // 고른 파일만 복사해 놓고 하는 토론이면 그 폴더
for (const m of members) m.adapter = getAdapter(cliOf(m));
const history = loadHistory(dir);
// /clear로 비운 앞 대화를 채널 기록에서 뺀다. 켤 때 한 번 더 보아, 기록에 남겨 두던 때(0.7까지)의 것도 옮긴다. 못 옮기면 그대로 두고 화면만 그 뒤를 보여 준다
const putAway = () => { try { history.splice(0, Infinity, ...keepPast(dir)); } catch (e) { console.error(e.message); } };
if (solo && history.some((e, i) => i && e.event === 'cleared')) putAway();
const echo = true;
// 답에 적힌 그림·HTML은 그때의 것을 복사해 둔다. 격리한 참가자는 자기가 볼 수 있는 폴더의 것만
const visFrom = m => ({ cwd: state.cwd, only: m.isolated ? (solo ? [state.cwd] : []) : null });
const add = entry => {
  const m = entry.kind === 'ai' && members.find(x => x.id === entry.id), vis = m && keepVisuals(dir, entry.text, visFrom(m));
  return appendHistory(dir, history, vis ? { ...entry, vis } : entry, { echo });
};
const save = () => { if (solo) for (const m of members) if (m.sessionId && !m.fork) markOwn(m.sessionId); saveState(dir, state); };

let aborted = false;
process.on('SIGINT', () => { aborted = true; run.current?.kill('SIGTERM'); live?.s.kill(); });
process.on('SIGTERM', () => { aborted = true; run.current?.kill('SIGTERM'); live?.s.kill(); });

// ---------- 제안/투표 (state에 저장돼 방이 이어져도 유지) ----------
// 토론의 첫 제안은 "제안", 그다음부터는 앞 제안을 고친 것으로 보고 "수정안 N"
const label = id => members.find(m => m.id === id)?.label ?? id;
const proposalName = n => n === 1 ? '제안' : `수정안 ${n - 1}`;
function resetVotes(key, params = {}) {
  if (!state.proposal || Object.keys(state.votes).length === 0) return;
  state.votes = {};
  add({ kind: 'system', event: 'reset', text: tt(key, { ...params, name: proposalLabel(state.proposal.name) }) });
}
function tallyLine() {
  const names = want => members.filter(m => (state.votes[m.id] ?? null) === want).map(m => m.label).join(', ') || tt('eng.none');
  return tt('vote.tally', { agree: names('agree'), object: names('object'), pending: names(null) });
}
// 매 차례 붙이는 현황. 대화가 길어져 처음 안내를 잊어도 형식은 지키도록 끝에 한 줄 다시 알린다
function statusBlock() {
  if (state.chair) return tt('dbt.chairHint');
  const p = state.proposal, hint = tt(state.lang === 'compact' ? 'dbt.hintCompact' : 'dbt.hint');
  return p ? `${tt('dbt.proposal', { name: proposalLabel(p.name), by: label(p.by), text: p.text })}\n\n${tallyLine()}\n${hint}` : `${tt('dbt.noProposal')}\n${hint}`;
}
// 발언 끝의 JSON 블록을 떼어 본문과 판단 정보로 나눈다. 블록이 깨졌으면 bad
function parseReply(raw) {
  const m = [...raw.matchAll(/```json\s*\n([\s\S]*?)```/g)].pop();
  if (!m) return { text: raw.trim(), meta: null, bad: false };
  const text = (raw.slice(0, m.index) + raw.slice(m.index + m[0].length)).trim();
  try { return { text, meta: JSON.parse(escapeNewlinesInStrings(m[1])), bad: false }; } catch { return { text, meta: null, bad: true }; }
}
// 모델이 문자열 안에 줄바꿈을 그대로 넣는 경우가 많아서, 따옴표 안의 줄바꿈만 \n 으로 바꾼다
function escapeNewlinesInStrings(src) {
  let out = '', inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr && c === '\\') { out += c + (src[++i] ?? ''); continue; }
    if (c === '"') inStr = !inStr;
    out += inStr && c === '\n' ? '\\n' : inStr && c === '\r' ? '' : c;
  }
  return out;
}
// AI가 적은 표. 규칙은 언어마다 다른 낱말로 알려 주지만 어느 언어로 적어도 센다. 기록에는 한국어로 남기고 보일 때 바꾼다 (lib/room.mjs voteLabel)
const VOTES = { 찬성: ['찬성', 'agree', '賛成', '同意', '赞成'], 반대: ['반대', 'object', 'disagree', '反対', '反对'] };
const voteOf = v => { const w = typeof v === 'string' ? v.trim().toLowerCase() : ''; return Object.keys(VOTES).find(k => VOTES[k].includes(w)) ?? null; };
// 판단 정보를 반영하고, 기록용 메모를 돌려준다
function tally(me, meta, bad) {
  if (state.chair) return null; // 의장이 있으면 투표하지 않는다
  if (bad) return '형식 오류 · 집계 안 됨';
  if (!meta) return null;
  const text = typeof meta.proposal === 'string' ? meta.proposal.trim() : '';
  if (text) {
    const id = ++state.proposalCount;
    state.proposal = { id, name: proposalName(id), by: me.id, text };
    state.votes = {}; // 제안자도 다른 사람들의 찬성 이유를 들은 뒤 직접 찬성해야 한다
    return `${state.proposal.name} 등록`;
  }
  const kind = voteOf(meta.vote);
  if (!kind || !state.proposal) return null;
  state.votes[me.id] = kind === '찬성' ? 'agree' : 'object';
  return kind;
}
const allAgree = () => state.proposal && members.every(m => state.votes[m.id] === 'agree');

// ---------- 늦게 들어온 참가자용 요약 ----------
// 전체 기록 대신 요약을 준다. 요약은 가장 최근에 말한 참가자가 자기 세션으로 만든다 (앞 대화를 이미 알고 있어 캐시로 싸다).
// 기록이 짧으면 그냥 전체를 준다. 요약에 실패해도 전체 기록으로 진행한다.
const SUMMARY_MIN_CHARS = 6000;
async function summarizeFor(me) {
  const by = history.findLast(e => e.kind === 'ai' && e.id !== me.id && members.some(m => m.id === e.id && m.sessionId));
  const writer = by && members.find(m => m.id === by.id);
  if (!writer) return null;
  const since = history.slice(history.findLastIndex(e => e.kind === 'ai' && e.id === writer.id) + 1);
  const ask = prompt('debate-summary', { name: me.label, compact: state.lang === 'compact', en: state.lang === 'en', follow: !['compact', 'en'].includes(state.lang) }).trimEnd();
  state.speaking = writer.id; save();
  try {
    const res = await writer.adapter.turn({ prompt: [...since.map(fmtEntry), ask].join('\n\n'), sessionId: writer.sessionId, cwd: state.cwd, model: writer.model, timeoutMs: state.timeout * 1000, ...where(writer) });
    writer.sessionId = res.sessionId;
    const summary = parseReply(res.text ?? '').text;
    if (!summary) return null;
    add({ kind: 'system', event: 'summary', id: writer.id, label: writer.label, usage: res.usage ?? null, summary, text: tt('sys.summarized', { writer: writer.label, name: me.label }) });
    return { by: writer, summary };
  } catch {
    return null;
  }
}

// ---------- 발언 요청 ----------
// 처음 말하는 참가자(세션 없음)는 브리핑과 대화(길면 요약)를, 이어 말하는 참가자는 자기 마지막 발언 이후 기록만 받는다
// 1:1 작업의 새 세션에는 앞 대화를 요약해서 준다 (lib/handoff.mjs). 요약하는 동안 화면에는 압축하는 중으로 보인다
async function handOver(me) {
  const file = me.isolated ? null : state.from?.fresh && state.from.file && !history.some(e => e.event === 'cleared') ? state.from.file : join(dir, 'history.jsonl');
  state.speaking = me.id; state.packing = Date.now(); save();
  try { const r = await handoff(talk(), { name: me.label, file }); if (r.event && !aborted) add(r.event); return r.text; }
  finally { state.packing = null; save(); }
}
const talk = () => sinceClear(history).filter(e => !['did', 'pull-stuck'].includes(e.event)); // did = 자기가 한 일이라 다시 알릴 것이 없다. pull-stuck = 새 커밋을 못 받은 것은 사용자만 본다 (freshen)
// /compact 같은 명령은 앞에 아무것도 붙이지 않아야 CLI가 명령으로 읽는다. /Users/… 같은 경로는 명령이 아니다. 대기열이 명령을 하나씩 따로 보낸다 (nextOut)
const slashOf = me => { const e = history.at(-1); return solo && me.adapter.slash && !me.fork && e?.kind === 'user' && /^\/[a-z][\w:-]*(\s|$)/i.test(e.text) ? e.text : null; };
const talkAll = () => sinceClear(history);
async function buildPrompt(me, others) {
  if (!state.coach) return promptFor(me, others);
  const slash = slashOf(me), text = await promptFor(me, others); return text === slash ? text : text + await tellNow(me);
}
async function promptFor(me, others) {
  if (solo) {
    const history = talk();
    // 다른 앱에서 하던 대화를 가져온 채널 (lib/adopt.mjs). 원래 세션은 앞 대화를 이미 안다
    const moved = history.findLastIndex(e => e.event === 'adopted');
    if (me.sessionId && me.fork && moved >= 0)
      return `${tt('dbt.adopted')}\n\n${soloBriefing(me)}\n\n${history.slice(moved + 1).map(fmtEntry).join('\n\n')}`;
    // 토론 세션을 이어받아 처음 말하는 경우: 토론 규칙 대신 1:1 작업 규칙을 알린다
    if (me.sessionId && me.fork)
      return `${tt('dbt.toSolo')}\n\n${soloBriefing(me)}\n\n${history.map(fmtEntry).join('\n\n')}`;
    if (slashOf(me) && (me.sessionId || !history.some(e => e.kind === 'ai'))) { if (!me.sessionId) me.unbriefed = true; return slashOf(me); }
    const brief = me.unbriefed ? `${soloBriefing(me)}\n\n` : ''; delete me.unbriefed; // 새 대화를 명령으로 시작했으면 규칙은 그다음 말에 알린다
    if (me.sessionId) {
      // 지난 답을 하는 도중에 바뀐 권한은 그 답보다 앞에 적혀 있어서 따로 알린다
      const last = history.findLastIndex(e => e.kind === 'ai' && e.id === me.id); if (last < 0) return brief + history.slice(history.findLastIndex(isSummed) + 1).map(fmtEntry).join('\n\n') + cutNote(me, history.slice(last + 1)) + tellVisuals(me) + tellCommit(me) + tellTitle(me) + tellMerge(me) + tellRelay(me) + tellTest(me) + tellFormat(me); // 첫 답을 하다가 끊겼다
      const from = history.findLastIndex((e, i) => i < last && e.kind === 'user');
      return brief + [...history.slice(from + 1, last).filter(e => e.event === 'perm'), ...history.slice(last + 1).filter(e => !isSummed(e))].map(fmtEntry).join('\n\n') + cutNote(me, history.slice(last + 1)) + tellVisuals(me) + tellCommit(me) + tellTitle(me) + tellMerge(me) + tellRelay(me) + tellTest(me) + tellFormat(me);
    }
    return `${soloBriefing(me)}\n\n${await handOver(me)}`;
  }
  const history = talkAll();
  let text;
  if (!me.sessionId) {
    const joinedLate = history.some(e => e.kind === 'ai');
    const { shown, hidden } = hideBlind(me, members, history, history);
    const full = shown.map(fmtEntry).join('\n\n') + (hidden.length ? `\n\n${tt('tag.notice')} ${tt('dbt.hidden', { names: [...new Set(hidden.map(e => e.label))].join(', ') })}` : '');
    const sum = !hidden.length && joinedLate && full.length > SUMMARY_MIN_CHARS ? await summarizeFor(me) : null;
    if (sum) {
      // 요약 + 답해야 할 최근 사용자 메시지와 마지막 발언은 원문으로
      const lastUser = history.findLast(e => e.kind === 'user');
      const lastAi = history.findLast(e => e.kind === 'ai');
      const recent = [lastUser, lastAi && history.indexOf(lastAi) > history.indexOf(lastUser) ? lastAi : null].filter(Boolean);
      text = `${briefing(me, others, joinedLate, state.lang)}\n\n${tt('dbt.summary', { by: sum.by.label })}\n\n${sum.summary}\n\n${tt('dbt.recent')}\n\n${recent.map(fmtEntry).join('\n\n')}\n\n${tt('dbt.yourTurn')}`;
    } else {
      text = `${briefing(me, others, joinedLate, state.lang)}\n\n${tt('dbt.soFar')}\n\n${full}\n\n${tt('dbt.yourTurn')}`;
    }
  } else {
    const since = history.slice(history.findLastIndex(e => e.kind === 'ai' && e.id === me.id) + 1);
    text = [...missedBlind(me, members, history), ...since].map(fmtEntry).join('\n\n') + cutNote(me, since) + `\n\n${tt('dbt.now', { names: members.map(m => m.label).join(', ') })}`;
  }
  return [text, roleBlock(me, others, !me.sessionId), statusBlock()].filter(Boolean).join('\n\n');
}
// 격리된 참가자는 샌드박스 안, 빈 폴더에서 실행한다. 작업 모드(워크트리)면 워크트리만 열고 거기서 실행한다
const where = me => {
  if (!me.isolated) return {};
  const key = `${dir.split('/').pop()}-${me.id}`;
  const wt = state.worktree;
  // 토론으로 돌아와 리뷰할 때도 격리된 참가자는 파일을 못 읽는다 (바뀐 내용은 리뷰 요청에 담겨 온다)
  if (wt && solo) return isolation(key, wt.repo, cliOf(me), { work: state.cwd, open: [wt.path, gitDirOf(wt), readyVisuals(dir)] });
  if (wt) return isolation(key, wt.repo, cliOf(me));
  if (ws()) return isolation(key, ws().src, cliOf(me));
  return isolation(key, state.cwd, cliOf(me), solo ? { open: [readyVisuals(dir)] } : {});
};
// ---------- 켜 둔 AI (1:1 작업) ----------
// 어댑터가 live를 주면 차례마다 새로 띄우지 않고 켜 둔 채 말을 넣는다. 다음 말을 기다리는 동안에도 LIVE_IDLE까지 켜 두고,
// 뒤에서 도는 것(명령, 하위 에이전트)이 있으면 끝날 때까지 켜 둔다. 모델·노력 수준·권한은 켜 둔 AI에 신호로 바꾼다 (답하는 중이어도 바로). AI가 허락을 물으면 방 기록에 남기고 사용자의 답을 기다린다
const LIVE_IDLE = Number(process.env.LYCAO_LIVE_IDLE) || 0; // 웹·Discord가 띄우면 30분 (lib/runner.mjs). 터미널에서 바로 부르면 답하고 끝난다
// 토론은 한 차례가 길어지면 끊는다. 1:1 작업은 몇 시간짜리 일도 시키므로 끊지 않는다 (멈추는 것은 사용자가). 직접 다른 시간을 준 방은 그대로 따른다
const LIMIT = (solo && state.timeout === 600 ? 86_400 : state.timeout) * 1000;
let live = null; // { s: 켜 둔 AI, member, model, perm: 그 AI에 적용된 것, setting: 바꾸는 중인가 }
let lastActive = Date.now();
if (state.asking) state.asking = []; // 지난 프로세스가 물어 놓고 끝난 것
if (state.sent?.length) { backInbox(dir, state.sent); state.sent = []; } // 지난 프로세스가 넣었는데 읽기 전에 꺼진 것
// 직접 하는 머지·푸시는 거절하고, 되풀이하면 AI를 끈다 (lib/own-git.mjs). 끈 뒤에는 대화에 경고를 남기고 사용자의 말을 기다린다. 다시 부르지 않는다
let defied = null; // { n, cmds } 이번 차례를 그렇게 끝냈다
const gitGuard = gitGate({ get repo() { return state.worktree?.repo ?? state.cwd; }, get tree() { return state.worktree?.path ?? null; }, into: () => intoOf({ repo: state.worktree?.repo ?? state.cwd }) }, d => { if (!live) return; defied = d; live.s.kill(); });
const freshGate = () => { defied = null; gitGuard.reset(); };
function warnDefied(me) { const d = defied; freshGate(); add({ kind: 'end', status: 'error', event: 'defied', cmds: d.cmds, text: tt('end.defied', { name: me.label, n: d.n }), ...takeSteps() }); }
async function liveFor(me) {
  if (!solo || !me.adapter.live) return null;
  if (live?.member === me && live.s.alive && live.cloud === (me.cloud ?? null)) return live.s; // 로컬과 클라우드를 바꾸면 cloud가 새것이 된다 (lib/room.mjs)
  await closeLive();
  if (me.cloud) {
    const s = openCloud({ bin: me.adapter.bin, cwd: state.cwd, sessionId: me.sessionId, model: me.model, perm: me.perm, cloud: me.cloud, keep: dir, onStep: watched, onCloud: (_, id) => { if (id) me.sessionId = id; save(); } });
    live = { s, member: me, model: me.model ?? null, perm: permOf(me.adapter, me.perm), cloud: me.cloud }; return s;
  }
  const perm = permOf(me.adapter, me.perm), { sandbox, cwd } = where(me);
  const s = me.adapter.live({ cwd: cwd ?? state.cwd, sessionId: me.sessionId, fork: me.fork, model: me.model, perm, sandbox, visuals: readyVisuals(dir), guard: { where: { repo: state.worktree?.repo ?? state.cwd, tree: state.worktree?.path ?? null }, check: (command, cwd) => timesOf().git ? gitGuard.check(command, cwd) : null, denied: gitGuard.denied }, onAsk: q => asked(me, q), onAskGone: noAsk, onTurn: r => spoke(me, r), onHook: why => hooked(me, why), onSelf: on => selfTurn(me, on), onTasks: () => { state.tasks = live?.s.tasks ?? []; save(); }, onSession: id => { state.session = id; save(); }, // session = 지금 켜 둔 대화. 답하는 동안에도 서브에이전트의 기록을 찾는다 (lib/subagents.mjs)
    onStep: watched, onCompact: packed, onPacking: on => { if (on === !!state.packing) return; state.packing = on ? Date.now() : null; save(); } });
  live = { s, member: me, model: me.model ?? null, perm, cloud: null };
  return s;
}
// 대화를 압축했다. 압축하려고 연 차례면 차례가 끝난 뒤 쓴 토큰과 함께 적고(asked = 사용자가 시켰다), 일하다가 Claude가 스스로 한 것이면 바로 적는다
let packing = null;
function packed(x) { if (packing) packing.done = { ...x, from: x.from ?? packing.from }; else { add(packedEvent({ ...x, auto: true })); save(); } }
async function packTurn(run, more = {}) {
  const me = members[0], mine = packing = { done: null, from: ringOf(fileOf(cliOf(me), me.sessionId, state.cwd))?.input ?? null }; // from = 압축하기 전의 양. 켜자마자 압축하면 AI가 모른다
  try { const res = await run(); await live?.s.packed; if (mine.done) add({ ...packedEvent({ ...mine.done, auto: !!more.idle }), ...more, ...(res.usage?.input && { usage: res.usage }) }); return { res, done: !!mine.done }; }
  finally { packing = null; }
}
// 쉬는 대화 압축 (lib/idle-compact.mjs). 못 줄여도 대화는 그대로라서 알리지 않고, 같은 답에 두 번 하지 않는다. 끝나면 AI를 바로 끈다
async function idleCompact({ at }) {
  const me = members[0]; if (state.idleTried === at || me.cloud) return;
  Object.assign(state, { idleTried: at, compacting: true, status: 'running', speaking: me.id }); save();
  try { const s = await liveFor(me); if (s) await packTurn(async () => { const r = await s.turn('/compact', 300_000); if (r.sessionId) me.sessionId = r.sessionId; return r; }, { idle: restMin(cliOf(me)) }); } catch {}
  Object.assign(state, { compacting: false, speaking: null }); lastActive = 0; save();
}
async function closeLive() { const l = live; await settleSent(); live = null; await l?.s.close(); }
// 참가자의 모델·권한이 켜 둔 AI와 다르면 신호를 보낸다. AI가 받아 주지 않으면 바꾸기 전 값으로 되돌리고 알린다
async function syncLive() {
  const l = live; if (!l?.s.alive || l.setting) return;
  const m = l.member, perm = permOf(m.adapter, m.perm), want = { ...((m.model ?? null) !== l.model && { model: m.model ?? null }), ...(perm !== l.perm && { perm }) };
  if (!Object.keys(want).length) return;
  l.setting = true;
  try { await l.s.set(want); Object.assign(l, want); }
  catch (e) {
    if (l !== live || !l.s.alive) return; // 꺼졌으면 다음 차례에 새로 띄우며 적용된다
    l.model = m.model = withEffort(l.s.now.model, l.s.now.effort) || null; l.perm = m.perm = l.s.now.perm;
    add({ kind: 'system', event: 'live-fail', text: tt('sys.liveSetFailed', { name: m.label, msg: e.message.slice(0, 200) }) }); save();
  } finally { l.setting = false; }
}
// 진행 상황 (lib/steps.mjs): 답하는 동안 progress.json에 적고, 끝나면(실패·중단도) 비우며 기록에 넣을 것을 꺼낸다
const PROGRESS = join(dir, 'progress.json');
const doing = stepLog(t => short(t), (text, had) => moreVisuals(dir, text, had, visFrom(members[0]))); // 1:1 작업에서만 쓴다
let progress = null, progressTimer = null; // progress = { turn, who, at } 지금 답하는 차례
const saveProgress = () => {
  progressTimer = null; if (!progress) return;
  try { writeFileSync(`${PROGRESS}.tmp`, JSON.stringify({ ...progress, steps: doing.list() })); renameSync(`${PROGRESS}.tmp`, PROGRESS); } catch {} // 화면에 보여 줄 것뿐이라 못 적어도 답은 계속 받는다
};
function watched(s) { doing.put(s); if (s.done) stepAt = Date.now(); if (progress) progressTimer ??= setTimeout(saveProgress, 200); }
// 1:1 작업에서 일하는 중에 온 말을 넣는다: 지금 보내기를 누른 것은 바로, 나머지는 '작업 중간에'일 때 도구 하나를 마치면. 열린 세션(lib/queue.mjs)과 같은 규칙이다
//   held = 앞 묶음을 보내고 뒤 묶음이 남았다. 앞 묶음을 다 끝낼 때까지 뒤 묶음은 넣지 않는다
let stepAt = 0, held = false, feeding = false;
async function feed() {
  const s = live?.s, a = state.asking?.[0]; if (feeding || !s || (!a && !(s.push && s.sessionId))) return;
  const l = isHeld(dir) ? [] : listInbox(dir); if (!l.length) return;
  if (a) return byWords(a, l);
  const now = l.find(x => x.now), out = now ? [now] : nextOut(l); if (isClear(out[0].text)) return; // 하던 일을 마친 뒤에 비운다. 지금 보내기를 누르면 lib/runner.mjs의 sendNow가 멈추고 비운다
  if (!now && (held || out.some(x => x.end) || whenOf() !== 'gap' || out[0].text.startsWith('/') || stepAt <= Math.min(...out.map(x => x.at)))) return;
  feeding = true;
  const got = out.filter(x => { try { takeInbox(dir, x.id); return true; } catch { return false; } });
  try {
    if (!got.length) return;
    state.sent = [...state.sent ?? [], ...got.map(({ id, text }) => ({ id, text }))]; save();
    await s.push(got.map(fmtInbox).join('\n\n'), () => wasRead(got)); if (!now) held = hasInbox(dir);
  } catch { unsend(got); } // 그사이 차례가 끝났다. 다음 차례에 보낸다
  finally { feeding = false; }
}
// 넣은 말(state.sent)은 AI가 읽은 때에 기록한다. 넣자마자 적으면 읽기 전에 나온 답이 그 말의 답처럼 아래에 놓인다. 읽기 전까지는 화면이 대기열에 '보냄'으로 보여 준다
//   읽기 전까지 한 일과 말은 did로 그 위에 남긴다. 다른 AI와 Discord에는 넘기지 않는다
const notSent = l => { const ids = new Set(l.map(x => x.id)), had = (state.sent ?? []).filter(x => ids.has(x.id)); if (had.length) state.sent = state.sent.filter(x => !ids.has(x.id)); return had; };
function wasRead(l) {
  const got = notSent(l), me = live?.member; if (!got.length) return;
  const did = doing.split(); if (did.steps && me) add({ kind: 'system', event: 'did', id: me.id, label: me.label, text: '', ...did });
  for (const x of got) add({ kind: 'user', text: x.text.trim() });
  if (progress) saveProgress(); save();
}
// 읽지 않은 말은 대기열로 되돌린다
function unsend(l = state.sent ?? []) { const got = notSent(l); if (got.length) { backInbox(dir, got); save(); } }
// 차례가 끝났는데 아직 안 읽었다. 사용자가 멈췄어도 대기열로 되돌려 다음에 보낸다
async function settleSent() { while (feeding) await new Promise(r => setTimeout(r, 50)); unsend(); }
// 선택지나 계획을 내밀고 기다리는 동안 온 말은 그 답이다. 도구를 써도 되는지 묻는 것은 말로 답하지 않는다
function byWords(a, l) {
  if (!a.kind || l[0].text.trim().startsWith('/')) return;
  const got = nextOut(l).filter(x => { try { takeInbox(dir, x.id); return true; } catch { return false; } }); if (!got.length) return;
  noAsk(a.id); for (const x of got) add({ kind: 'user', text: x.text.trim() });
  live?.s.answer(a.id, false, { text: got.map(x => x.text.trim()).join('\n\n') }); save();
}
const fmtInbox = x => fmtEntry({ kind: 'user', text: x.text.trim() });
// 이 답에 걸린 초. 한 차례에 답이 여러 번 나오면 앞 답을 남긴 뒤부터 센다. 언제 시작했는지 모르면 적지 않는다
let saidAt = 0;
const tookFrom = at => at ? Math.round((Date.now() - Math.max(at, saidAt)) / 1000) : undefined;
function startProgress(me) { doing.clear(); state.packing = null; progress = { turn: state.turn, who: me.id, at: Date.now() }; saveProgress(); }
function takeSteps(reply) { progress = null; clearTimeout(progressTimer); progressTimer = null; rmSync(PROGRESS, { force: true }); return doing.take(reply); }
rmSync(PROGRESS, { force: true }); // 지난 프로세스가 갑자기 꺼지며 남긴 것
// 시키지 않았는데 스스로 한 말 (뒤에서 돌리던 명령이 끝났을 때 등)
function spoke(me, { text, usage = null }) {
  const { said, title, relays } = saidBy(text), held = holdMerge(me, said, relays);
  lastActive = Date.now(); if (!progress) state.turn++;
  add({ kind: 'ai', id: me.id, cli: me.cli, label: me.label, turn: state.turn, ...said, took: tookFrom(progress?.at), usage, ...doing.take(text) }); held(); retitle(me, title); relay(relays); saidAt = Date.now();
  if (progress) { progress.turn = ++state.turn; saveProgress(); } // 차례가 아직 안 끝났다. 남은 답은 다음 번호로 이어진다
  save();
}
// AI가 스스로 깨어 일하는 동안도 시킨 일처럼 보인다: 일하는 중 표시, 진행 상황, 멈추기, 말 끼워 넣기
function selfTurn(me, on) {
  if (aborted || (on && progress)) return;
  if (on) { freshGate(); state.turn++; startProgress(me); state.status = 'running'; state.speaking = me.id; }
  else { if (defied) warnDefied(me); else if (progress) state.turn--; takeSteps(); state.status = 'idle'; state.speaking = null; }
  lastActive = Date.now(); save();
}
// Stop Hook이 답을 돌려보냈다: 거기까지의 답을 답으로 남기고(마지막 말만 답으로 치면 가려진다), Hook이 보낸 글을 붙인다
function hooked(me, why) {
  const text = doing.list().findLast(x => x.text)?.text.trim();
  if (text) spoke(me, { text });
  add({ kind: 'system', event: 'hook', text: 'Stop hook feedback', why });
}
// 허락 요청: 방 기록에 남기고 state.asking에 둔다. 사용자가 답하면 control의 answer로 온다
const TOOL_WORD = { SandboxNetworkAccess: 'ask.net', Bash: 'ask.run', Edit: 'ask.edit', Write: 'ask.edit', NotebookEdit: 'ask.edit', WebFetch: 'ask.web', WebSearch: 'ask.web', Permission: 'ask.more' };
const short = t => [`/private${state.cwd}`, state.cwd].reduce((s, d) => s.replaceAll(`${d}/`, ''), t); // 작업 폴더 안의 경로는 짧게
const cut = (t, n) => t.length > n ? `${t.slice(0, n)}\n${tt('ask.cut', { n: t.length - n })}` : t; // 보이지 않는 뒷부분이 있으면 알린다 (모르고 허락하지 않게)
const askWhat = ({ diff, ...i } = {}) => cut(short(String(i.command ?? i.file_path ?? i.notebook_path ?? i.url ?? i.host ?? i.query ?? i.pattern ?? i.path ?? (Object.keys(i).length ? JSON.stringify(i) : ''))), 4000);
const marked = (t, m) => String(t ?? '').replace(/\n$/, '').split('\n').map(l => m + l).join('\n');
const askDiff = (i = {}) => cut(i.diff ? i.diff : i.new_string != null ? `${marked(i.old_string, '-')}\n${marked(i.new_string, '+')}` : i.content != null ? marked(i.content, '+') : i.new_source != null ? marked(i.new_source, '+') : '', 20000);
// 선택지로 묻는 것 → [{ q, multi, opts: [{ t, d }] }]
const choices = i => (Array.isArray(i?.questions) ? i.questions : []).map(q => ({ q: String(q.question ?? ''), multi: !!q.multiSelect, opts: (q.options ?? []).map(o => ({ t: String(o.label ?? ''), d: String(o.description ?? '') })) }));
function asked(me, q) {
  const kind = { AskUserQuestion: 'choice', ExitPlanMode: 'plan' }[q.tool];
  if (kind) {
    const qs = kind === 'choice' ? choices(q.input) : null, tool = tt(`ask.${kind}`), what = qs ? qs.map(x => [x.q, ...x.opts.map((o, i) => `${i + 1}. ${o.t}${o.d ? ` - ${o.d}` : ''}`)].join('\n')).join('\n\n') : cut(String(q.input?.plan ?? ''), 20000);
    (state.asking ??= []).push({ id: q.id, who: me.id, tool, what, kind, ...(qs && { qs: qs.map(x => x.q) }) });
    add({ kind: 'system', event: 'ask', who: me.id, ask: q.id, tool, what, form: kind, ...(qs && { qs }), ping: true, text: tt(`sys.${kind}`, { name: me.label }) });
    return save();
  }
  const what = askWhat(q.input), diff = askDiff(q.input), tool = TOOL_WORD[q.tool] ? tt(TOOL_WORD[q.tool]) : q.tool;
  const said = cut(String(q.said ?? '').trim(), 1000), perm = permOf(me.adapter, me.perm);
  const k = askWhy({ why: q.why, perm, tool: q.tool, cmdAsks: me.adapter.cmdAsks, said });
  const kinds = k === 'ask.why.risk' || k === 'ask.why.said' ? askRiskKinds({ said, what, cwd: where(me).cwd ?? state.cwd }) : [];
  const why = kinds.length ? tt('ask.why.kinds', { list: kinds.map(x => tt(`ask.risk.${x}`)).join(' · ') }) : k ? tt(k, { text: said }) : '';
  const whyRaw = kinds.length && said ? said : '';
  const note = q.note && String(q.note).trim() !== what ? short(String(q.note)).slice(0, 300) : '';
  (state.asking ??= []).push({ id: q.id, who: me.id, tool, what, why, ...(kinds.length && { whyKinds: kinds }), ...(whyRaw && { whyRaw }) });
  add({ kind: 'system', event: 'ask', who: me.id, ask: q.id, tool, what, why, ...(kinds.length && { whyKinds: kinds }), ...(whyRaw && { whyRaw }), ...(note && { note }), ...(diff && { patch: diff }), ping: true, text: tt('sys.ask', { name: me.label, tool }) });
  save();
}
function noAsk(id) { if (state.asking?.some(x => x.id === id)) { state.asking = state.asking.filter(x => x.id !== id); save(); } }
// 뒤에서 도는 것 하나를 끈다. 꺼지면 AI가 새 목록을 알려 준다(onTasks). 그사이 스스로 끝났으면 할 일이 없다
async function stopTask(ev) {
  const t = state.tasks?.find(t => t.id === ev.task); if (!t || !live?.s.stopTask) return;
  try { await live.s.stopTask(t.id); } catch (e) { if (state.tasks?.some(x => x.id === t.id)) add({ kind: 'system', event: 'task-failed', text: tt('sys.stopTaskFailed', { what: t.what, msg: e.message }) }); }
}
function answered(ev) {
  const a = state.asking?.find(x => x.id === ev.ask); if (!a) return;
  const me = ev.member, picks = a.kind === 'choice' && ev.allow ? a.qs.map(q => [q, String(ev.answers?.[q] ?? '').trim()]) : null;
  if (picks && (!picks.length || picks.some(p => !p[1]))) return; // 고르지 않은 질문이 있다
  const from = me.perm, to = a.kind === 'plan' && ev.allow && from === 'plan' ? permOf(me.adapter, me.permWas) : null; // 계획을 승인하면 바꾸기 전 권한으로 시작한다
  noAsk(a.id);
  if (!live?.s.answer(ev.ask, ev.allow, { ...(picks && { answers: Object.fromEntries(picks) }), ...(to && { perm: to }) })) return;
  if (to) { me.perm = live.perm = to; delete me.permWas; }
  add({ kind: 'system', event: 'answer', who: me.id, ask: ev.ask, allow: ev.allow, ...(picks && { picks }), text: picks ? tt('sys.picked', { list: picks.map(p => p.join(' → ')).join(' / ') }) : tt(a.kind === 'plan' ? ev.allow ? 'sys.planOk' : 'sys.planNo' : ev.allow ? 'sys.askAllowed' : 'sys.askDenied', { tool: a.tool }) });
  if (to) add({ kind: 'system', event: 'perm', who: me.id, text: tt('sys.permChanged', { name: me.label, from: tt(`perm.${from}`), to: tt(`perm.${to}`) }) });
  save();
}

// 실패하면 기다렸다 다시 부르고, 그래도 안 되면 세션을 버리고 새로 시작한다
// (CLI가 오래된 세션을 정리하면 이어가기가 계속 실패해서 방이 고장 난다). 시간 초과는 이미 오래 기다렸으니 다시 부르지 않는다.
const RETRY_WAIT = [10, 30]; // 초
const sleep = async ms => { for (const end = Date.now() + ms; Date.now() < end && !aborted;) await new Promise(r => setTimeout(r, 300)); };
// again = 같은 세션에 다시 물을 글 (빈 답을 다시 받을 때). 없으면 평소처럼 대화를 모아 묻는다
async function speak(me, others, again = null) {
  let prompt = again ?? await buildPrompt(me, others); freshGate();
  for (let attempt = 0; ; attempt++) {
    if (aborted) throw new Error(tt('end.aborted'));
    state.speaking = me.id; save();
    try {
      const s = await liveFor(me);
      if (s) {
        // 답하는 동안에도 모델·권한 바꾸기와 허락 요청의 답을 받는다
        startProgress(me);
        const tick = setInterval(() => { control(null, ['model', 'perm', 'answer', 'stoptask']); syncLive(); feed(); }, 500);
        try { const res = await s.turn(prompt, LIMIT); if (aborted) throw new Error(tt('end.aborted')); delete me.fork; return res; } // 중단하라는 신호를 받고 빈 답으로 차례를 끝내는 CLI가 있다 (Antigravity)
        finally { clearInterval(tick); await settleSent(); lastActive = Date.now(); }
      }
      // fork = 토론 방에서 넘겨받은 세션. 첫 차례에 갈라서 원래 방의 세션은 그대로 둔다
      if (solo) startProgress(me); // 켜 두지 않는 AI도 한 일을 알려 주면 답하는 동안 보인다 (OpenCode, GLM)
      const res = await me.adapter.turn({ prompt, onStep: solo ? watched : undefined, sessionId: me.sessionId, cwd: state.cwd, model: me.model, timeoutMs: LIMIT, write: solo ? !['read', 'plan'].includes(me.perm) : !!ws() && !me.isolated, ...(solo && me.perm && { perm: me.perm }), fork: me.fork, ...where(me) });
      delete me.fork;
      return res;
    } catch (e) {
      // 답하기 전에 끊겨도 그 대화는 남아 있다. 다음 말은 거기에 이어서 한다
      const begun = live?.member === me ? live.s.sessionId : null, keep = () => { if (begun) { me.sessionId = begun; delete me.fork; save(); } };
      if (live?.member === me) await closeLive(); // 다시 부를 때는 새로 띄운다
      if (aborted || e.timeout || defied || me.cloud) { keep(); throw e; } // 클라우드에는 이미 보낸 말이라 다시 보내면 두 번 한다
      if (!existsSync(state.cwd)) { keep(); throw noFolder(); } // 폴더가 없으면 AI 실행 파일이 없다는 오류(ENOENT)로 나온다. 다시 불러도 되지 않고, 앞 대화와의 연결은 멀쩡하다
      if (attempt < RETRY_WAIT.length) {
        add({ kind: 'system', event: 'retry', text: tt('sys.retry', { name: me.label, sec: RETRY_WAIT[attempt], msg: e.message.slice(0, 200) }), ...takeSteps() });
        await sleep(RETRY_WAIT[attempt] * 1000);
        continue;
      }
      if (!me.sessionId) { keep(); throw e; }
      add({ kind: 'system', event: 'session-reset', text: tt('sys.sessionReset', { name: me.label }), ...takeSteps() });
      me.sessionId = null; save();
      prompt = await buildPrompt(me, others);
    }
  }
}

// ---------- 의장 ----------
// 토론자가 말할 때마다 한 번 부른다. 의장은 의견 없이 진행만 하고 JSON 블록 하나로 답한다.
// 의장 세션은 토론자와 따로라서, 처음엔 브리핑과 전체 대화, 그다음부터는 지난번 이후 기록만 받는다
const chairAdapter = state.chair && getAdapter(state.chair.cli);
const chairBriefing = () => prompt('debate-chair', { members: members.map(m => `"${m.label}"`).join(', '), picked: !!ws() }).trimEnd();
// → { warn, next(참가자), end, conclusion, worker(참가자) } | null(실패: 이번엔 의장 없이 순서대로)
const addUsage = (a, b) => !a ? b ?? null : !b ? a : { model: b.model ?? a.model, input: (a.input ?? 0) + (b.input ?? 0), cached: (a.cached ?? 0) + (b.cached ?? 0), output: (a.output ?? 0) + (b.output ?? 0) };
// 빈 답의 원래 출력을 방 폴더에 남긴다 (왜 비었는지 나중에 보려고). 어댑터가 raw를 주는 것만
function keepEmpty(me, raws) {
  const out = raws.filter(Boolean); if (!out.length) return;
  try { writeFileSync(join(dir, `empty-${state.turn}-${me.id}.txt`), out.join('\n\n----\n\n'), { mode: 0o600 }); } catch {}
}

async function chairTurn(force = false) {
  const c = state.chair;
  const since = c.sessionId ? history.slice(c.seen ?? 0) : history;
  const ask = force ? tt('dbt.chairLast') : tt('dbt.chairAsk', { names: members.map(m => m.label).join(', ') });
  const rule = turnRule(members, history);
  const order = rule.canEnd || force ? '' : `${tt('dbt.chairWait', { names: rule.next.map(m => m.label).join(', ') })}\n`;
  const changed = ws() ? wsChanges(ws()) : [];
  const now = changed.length ? `${tt('dbt.changed', { files: changed.map(fileMark).join(', ') })}\n` : '';
  const asking = `${c.sessionId ? '' : `${chairBriefing()}\n\n${tt('dbt.soFar')}\n\n`}${since.map(fmtEntry).join('\n\n')}\n\n${c.sessionId ? '' : chairRoles(members)}${now}${order}${ask}`;
  state.speaking = 'chair'; save();
  const t0 = Date.now();
  try {
    const res = await chairAdapter.turn({ prompt: asking, sessionId: c.sessionId, cwd: state.cwd, model: c.model, timeoutMs: state.timeout * 1000 });
    c.sessionId = res.sessionId; c.seen = history.length;
    const { meta } = parseReply(res.text ?? '');
    const find = name => typeof name === 'string' && members.find(m => m.label === name.trim() || m.id === name.trim());
    // 모두 한 번 이상 말했고 쌓인 사용자 메시지가 없을 때만 끝낼 수 있다 (최대 라운드에서는 무조건 끝낸다)
    const spoke = new Set(history.slice(history.findLastIndex(e => e.kind === 'user')).filter(e => e.kind === 'ai').map(e => e.id));
    const canEnd = force || (!hasInbox(dir) && members.every(m => spoke.has(m.id)) && rule.canEnd);
    const r = {
      warn: typeof meta?.warn === 'string' && meta.warn.trim() ? meta.warn.trim() : null,
      next: (n => n && (!rule.next || rule.next.includes(n)) ? n : null)(find(meta?.next)),
      end: canEnd && meta?.end === true && typeof meta.conclusion === 'string' && !!meta.conclusion.trim(),
      conclusion: typeof meta?.conclusion === 'string' ? meta.conclusion.trim() : null,
      worker: find(meta?.worker) || null,
      take: Array.isArray(meta?.take) ? meta.take.map(f => String(f).trim().replace(/^\.\//, '')) : null,
    };
    // 의장의 판단도 기록에 남긴다 (토론자가 경고·지목을 읽고, 화면에는 작게 보인다). 쓴 토큰도 여기에 붙는다
    const text = r.end ? tt('chair.ending') : [r.warn && `⚠️ ${r.warn}`, r.next && tt('chair.nextIs', { name: r.next.label })].filter(Boolean).join(' ') || tt('chair.continue');
    add({ kind: 'chair', id: 'chair', label: '의장', warn: r.warn, next: r.next?.id ?? null, nextLabel: r.next?.label ?? undefined, ended: r.end || undefined, text, took: Math.round((Date.now() - t0) / 1000), usage: res.usage ?? null });
    return r;
  } catch (e) {
    if (aborted) throw e;
    add({ kind: 'system', event: 'chair-fail', text: tt('sys.chairFail', { msg: e.message.slice(0, 200) }) });
    return null;
  } finally { state.speaking = null; save(); }
}
const fileMark = c => `${{ A: '+', D: '-' }[c.status] ?? '~'} ${c.file}`;
// 토론이 끝났을 때 바뀐 파일이 있으면, 의장이 고른 것을 사용자에게 보여 준다. 옮기는 것은 사용자가 가져오기를 눌러야 한다
function offerFiles(take) {
  const all = ws() ? wsChanges(ws()) : [];
  if (!all.length) return;
  const pick = take ? all.filter(c => take.includes(c.file)) : all, left = all.filter(c => !pick.includes(c));
  ws().pick = pick.map(c => c.file); save();
  const head = !pick.length ? tt('pick.none') : take ? tt('pick.chairPicked', { n: pick.length }) : tt('pick.changed', { n: pick.length });
  add({ kind: 'system', event: 'pick', files: pick, patch: wsDiff(ws(), pick), text: [head, ...pick.map(fileMark), ...(left.length ? [tt('pick.left', { list: left.map(c => c.file).join(', ') })] : [])].join('\n') });
}
// 의장이 끝내면: 결론을 제안 자리에 넣어 둔다 (결론 표시·정리 문서·작업 담당이 그대로 쓴다)
function chairConclude(r) {
  state.proposal = { id: 1, name: '의장 결론', by: (r.worker ?? members[0]).id, text: r.conclusion, chair: true };
  endRound('consensus', '', r.take);
}

// ---------- 루프 ----------
// 받은 메시지마다 토론 하나: 합의하거나 최대 라운드에 닿을 때까지 이어가고 대기 상태로 돌아간다.
function control(onLeave, only) {
  const before = history.length;
  for (const ev of applyControl(dir, state, history, { echo, only })) {
    if (ev.op === 'answer') { answered(ev); continue; }
    if (ev.op === 'stoptask') { stopTask(ev); continue; }
    if (ev.op !== 'leave') ev.member.adapter = getAdapter(ev.member.cli);
    if (ev.op === 'swap') continue; // 1:1 작업에는 찬반이 없다
    else { delete state.votes[ev.member.id]; onLeave?.(ev.index); }
    resetVotes(ev.op === 'join' ? 'sys.resetJoin' : 'sys.resetLeave', { who: ev.member.label });
  }
  // 반영했으면 바로 저장한다 (기록에는 들어왔다고 나오는데 참가자 목록에는 없는 틈이 생기지 않게)
  if (history.length !== before) save();
}
// 코치가 더 볼 것이 있다고 적었으면(lib/coach.mjs의 coachLook) 모아서 바로 이어 묻는다. 사용자에게는 마지막 답만 보인다
async function lookUp(me, res) {
  for (let i = 0; i < 3; i++) {
    const { looks } = takeMarks(res.text, { coach: true }); if (!looks) return;
    const next = await speak(me, [], await coachLook(dir, looks)); me.sessionId = next.sessionId;
    Object.assign(res, next, { usage: addUsage(res.usage, next.usage) });
  }
}
// 1:1 작업: 쌓인 사용자 메시지에 한 번 답한다. 그사이 온 메시지는 다음 차례에 받는다
async function soloTurn() {
  const me = members[0];
  state.turn++; const t0 = Date.now(), cmd = slashOf(me);
  const { res, done } = /^\/compact(\s|$)/.test(cmd ?? '') ? await packTurn(() => speak(me, []), { asked: true }) : { res: await speak(me, []) };
  me.sessionId = res.sessionId; if (state.coach) await lookUp(me, res);
  const { said, title, relays } = saidBy(res.text?.trim() || (cmd ? tt('sys.ranCommand', { cmd: cmd.split(/\s/)[0] }) : tt('sys.emptyReply')));
  const held = done ? null : holdMerge(me, said, relays);
  if (done) takeSteps(); else add({ kind: 'ai', id: me.id, cli: me.cli, label: me.label, turn: state.turn, ...said, took: tookFrom(t0), usage: res.usage?.input ? res.usage : null, ...takeSteps(res.text) });
  held?.();
  if (res.note) add({ kind: 'system', event: 'cloud-note', text: res.note });
  if (state.given) gaveBack(state.given, roomId(), { title: state.title, text: said.text, files: res.got, note: res.note });
  if (!done) { retitle(me, title); relay(relays); }
  state.speaking = null; save();
  if (state.worktree) reportChanges();
}
// 작업 폴더가 없어졌거나 끝낸 작업이라 지웠으면 다시 만들고 이 방에서 이어 간다. 다른 채널이 이어받은 것(moved)은 만들지 않는다. 폴더는 lycao가 만든 것이라 사용자가 방을 새로 열게 하지 않는다. 만들 수 없으면 멈춘다
const noFolder = () => new Error(tt('err.cwdMissing', { path: tilde(state.cwd) }));
async function reopenFolder() {
  if (existsSync(state.cwd)) return;
  if (state.review?.home && existsSync(state.review.home)) { state.cwd = state.review.home; for (const m of members) m.sessionId = null; if (state.chair) state.chair.sessionId = null; return save(); } // 리뷰하던 채팅을 머지해 폴더가 없어졌다. 세션은 폴더에 묶여 있어 기록을 다시 읽고 이어 간다
  if (live) await closeLive(); // 없어진 폴더에서 켜져 있던 AI
  const old = state.worktree, r = old && old.done !== 'moved' && reopenWorktree(old, roomId()); if (!r) throw noFolder();
  state.worktree = r.wt; save();
  add({ kind: 'system', event: 'reopened', text: [tt(old.done ? 'sys.reopenedDone' : r.kept ? 'sys.reopenedKept' : 'sys.reopened', { path: tilde(state.cwd), branch: r.wt.branch }), old.from && existsSync(old.from) ? tt('sys.reopenedFrom', { path: tilde(old.from) }) : ''].filter(Boolean).join(' ') });
}
// 다른 앱에서 옮겨 온 채널인데 아직 하던 폴더에서 일하면(2026-12-23 전에 옮긴 것) 자기 작업 폴더로 옮긴다. 지금 옮겨 오는 것(lib/adopt.mjs)과 같다
//   뒤에서 도는 명령이 있으면 그것이 끝난 다음 말에 옮긴다. 채널끼리 넘긴 것(renew)은 사용자가 고른 폴더라서 그대로 둔다. 저장소가 아니거나 못 옮기면 하던 폴더에서 계속한다
//   저장소의 원래 폴더에서 바로 일하던 채널도 같다 (커밋이 없던 새 저장소에서 연 것 등). 원래 폴더에는 늘 main을 둔다
//   코치 줄에서 main으로 돌렸으면(lib/home-folder.mjs) 하던 작업이 옮겨 간 폴더에서 이어 간다. 원래 폴더의 코드가 바뀌었으므로 뒤에서 돌던 명령도 끈다
async function ownFolder(slash = false) {
  const from = state.from, me = members[0], old = state.cwd, moved = takeMoved(dir), ran = live?.s.tasks?.length;
  if (state.worktree || state.coach || !moved && (slash || ran || from?.stay || state.stay || (from ? !from.chat || from.file?.endsWith('history.jsonl') : topOf(old)?.tree !== false))) return;
  let wt = moved?.wt ?? null; if (!wt) try { wt = makeWorktree(moved?.at ?? old, roomId(), { move: true }); } catch (e) { add({ kind: 'system', event: 'stayed', text: tt('adopt.stay', { path: tilde(old), msg: e.message.split('\n')[0] }) }); }
  if (!wt) { if (from) from.stay = true; else if (repoOf(old)) state.stay = true; return save(); } // 커밋이 아직 없는 저장소면 생긴 뒤에 옮긴다
  if (live) await closeLive();
  state.worktree = wt; state.cwd = workDir(wt); const kept = !!me.sessionId && !!me.adapter.canFork; if (kept) me.fork = true; else me.sessionId = null; // 세션은 폴더에 묶여 있어서 새 폴더에서 갈라 이어 간다
  save(); add({ kind: 'system', event: 'adopted', text: [tt(moved ? 'home.moved' : 'adopt.tree', { path: tilde(state.cwd), branch: wt.branch }) + carriedNote(wt), moved && ran ? tt('home.killed') : '', kept ? '' : tt('adopt.read', { name: me.label })].filter(Boolean).join(' ') });
}
// 자동으로 받게 설정한 채팅만(lib/pull.mjs의 autoPull), 사용자가 직접 한 말일 때만 AI가 일을 시작하기 전에 기본 브랜치의 새 커밋을 받는다. lycao가 넣은 말(다른 채팅·코치가 시킨 것)에는 받지 않는다
//   겹쳐서 못 받으면 건드리지 않고 기록에만 남긴다. AI에게 풀라고 하지 않는다(talk이 뺀다). 같은 커밋으로 두 번 알리지 않는다. 뒤에서 도는 명령이 있으면 쓰는 코드가 도중에 바뀌므로 다음 말에 받는다
function freshen(msgs) {
  const wt = openTree(state); if (!wt || !autoPull(dir) || msgs.every(ours) || msgs[0].startsWith('/') || live?.s.tasks?.length) return;
  let r = null; try { r = pullBase(wt); } catch {} if (!r) return;
  if (r.next) { state.worktree = r.next; delete state.pullTold; add({ kind: 'system', event: 'pulled', text: pulledText(r) }); return save(); }
  if (state.pullTold === r.tip) return;
  state.pullTold = r.tip; add({ kind: 'system', event: 'pull-stuck', text: stuckText(r) }); save();
}
// /clear: AI가 앞 대화를 잊고 새 대화로 시작한다. 모든 AI가 이 길로 온다. 채팅은 비우고 앞 대화는 따로 새 파일로 남긴다 (lib/past.mjs의 keepPast). 비운 자리의 표시(cleared)만 남는다
//   켜 둔 AI가 스스로 비울 수 있으면(s.clear) 켜 둔 채 비운다: 뒤에서 도는 명령이 꺼지지 않는다. 아니면 끄고, 다음 말에 새로 켠다
//   새 대화로 바뀐 것을 확인한 뒤에만 표시를 남긴다. 세션을 이어 가지 않으므로 다음 말에는 작업 규칙부터 다시 알린다
async function clearTalk() {
  const me = members[0]; state.speaking = me.id; save();
  try {
    if (live?.s.alive && live.member === me && live.s.clear) await live.s.clear(); else await closeLive();
    me.sessionId = null; delete me.fork; delete me.unbriefed;
    add({ kind: 'system', event: 'cleared', text: tt('sys.cleared') });
    putAway();
  } catch (e) { add({ kind: 'system', event: 'clear-failed', text: tt('sys.clearFailed', { msg: e.message.slice(0, 200) }) }); }
  state.speaking = null; lastActive = Date.now(); save();
}
// 작업 모드: 차례가 끝날 때마다 지금까지 바뀐 파일을 알린다 (Discord에서는 주인을 멘션한다)
function reportChanges() {
  const list = changes(state.worktree), n = commitsOf(state.worktree);
  const mark = { A: '+', D: '-', R: '→' };
  const text = list.length
    ? `${tt('sys.turnEnd', { n: list.length })}${n ? tt('sys.turnCommits', { n }) : ''}\n${list.slice(0, 20).map(c => `${mark[c.status] ?? '~'} ${c.file}`).join('\n')}${list.length > 20 ? `\n${tt('sys.andMore', { n: list.length - 20 })}` : ''}`
    : tt('sys.turnEndNone');
  add({ kind: 'system', event: 'changes', ping: true, files: list, commits: n, text });
}

// ---------- 결론 정리 ----------
// 정리하는 사람이 자기 세션으로 문서를 쓴다. 결론 문안은 이미 다 같이 찬성한 것이라 따로 검토하지 않는다.
// 파일은 이 스크립트가 쓴다 (토론 중인 CLI는 읽기 전용이라 직접 못 쓴다).
const tilde = p => p.startsWith(homedir() + '/') ? '~' + p.slice(homedir().length) : p;
const sinceOwn = me => history.slice(history.findLastIndex(e => e.kind === 'ai' && e.id === me.id) + 1).map(fmtEntry).join('\n\n');
// 답에서 문서만 꺼낸다: ```markdown 블록이 있으면 그 안, 없으면 JSON 블록을 뗀 본문
// 문서 안에 코드 블록이 있을 수 있어서 마지막 ``` 까지를 블록으로 본다
function docOf(raw) {
  const m = raw.match(/```(?:markdown|md)\s*\n([\s\S]*)```/);
  if (m) return { doc: m[1].trim(), note: (raw.slice(0, m.index) + raw.slice(m.index + m[0].length)).trim() };
  const text = parseReply(raw).text;
  const i = text.search(/^# /m);
  return { doc: (i > 0 ? text.slice(i) : text).trim(), note: '' };
}
const todosOf = doc => {
  const sec = doc.split(/^## /m).find(x => startsWithAny(x, 'dbt.todoHead'));
  return sec ? sec.split('\n').slice(1).map(l => l.match(/^\s*[-*] (?:\[[ x]\] )?(.+)/)?.[1]?.trim()).filter(t => t && !/^(없음|None|なし|无)$/.test(t)) : [];
};
async function writeDoc(task) {
  const end = docTarget(history);
  if (!end) return;
  const writer = members.find(m => m.id === task.writer) ?? members.find(m => m.id === state.proposal?.by) ?? members[0];
  const dest = task.dest || ws()?.src || state.cwd;
  const ask = prompt('debate-doc', { name: proposalLabel(end.proposal.name), text: end.proposal.text });
  const call = async (me, prompt) => {
    state.speaking = me.id; state.task = { op: 'doc', writer: writer.id, step: 'write' }; save();
    const res = await me.adapter.turn({ prompt, sessionId: me.sessionId, cwd: state.cwd, model: me.model, timeoutMs: state.timeout * 1000, ...where(me) });
    me.sessionId = res.sessionId;
    return res;
  };
  state.status = 'running'; save();
  try {
    const w = await call(writer, `${sinceOwn(writer)}\n\n${ask}`);
    let { doc } = docOf(w.text ?? '');
    if (!doc) throw new Error(tt('doc.empty'));
    // 저장: <작업 폴더>/docs/debate/<날짜>-<제목>.md. 제목 줄 아래에 어느 토론에서 나왔는지 한 줄
    const title = doc.match(/^# (.+)/m)?.[1].trim() || state.title || tt('doc.defaultTitle');
    const date = new Date().toLocaleDateString('sv');
    const slug = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'debate';
    const folder = join(dest, 'docs', 'debate');
    mkdirSync(folder, { recursive: true });
    let name = `${date}-${slug}.md`;
    for (let i = 2; existsSync(join(folder, name)); i++) name = `${date}-${slug}-${i}.md`;
    const by = tt('doc.byline', { title: state.title || tt('doc.room'), name: proposalLabel(end.proposal.name), writer: writer.label });
    const body = /^# .+\n/.test(doc) ? doc.replace(/^(# .+\n)/, `$1\n${by}\n`) : `${by}\n\n${doc}`;
    writeFileSync(join(folder, name), body.trimEnd() + '\n');
    const path = join(folder, name);
    add({ kind: 'doc', id: writer.id, cli: writer.cli, label: writer.label, title, name, path, where: tilde(folder), cwd: dest, todos: todosOf(doc), usage: w.usage ?? null, text: tt('doc.written', { name: writer.label, path: tilde(path) }) });
  } catch (e) {
    add({ kind: 'system', event: 'doc-error', text: tt('doc.failed', { msg: e.message.slice(0, 300) }) });
  } finally {
    state.task = null; state.speaking = null; state.status = 'idle'; save();
  }
}

function endRound(status, extra = '', take = null) {
  const text = status === 'consensus' ? (state.proposal.chair ? tt('end.chair') : tt('end.consensus', { name: proposalLabel(state.proposal.name) }))
    : status === 'max-rounds' ? tt('end.maxRounds')
    : status === 'aborted' ? tt('end.aborted')
    : tt('end.error', { msg: extra });
  const withProposal = state.proposal && (status === 'consensus' || status === 'max-rounds');
  add({ kind: 'end', status, text, proposal: withProposal ? { id: state.proposal.id, name: state.proposal.name, text: state.proposal.text } : null, tally: withProposal && status !== 'consensus' ? tallyLine() : null, ...(solo && takeSteps()) }); // 중단하거나 실패해도 그때까지 한 일은 남긴다
  if (status === 'consensus' || status === 'max-rounds') offerFiles(take);
}

state.pid = process.pid; state.tasks = []; state.session = null; state.compacting = false; state.packing = null; state.feed = true; // feed = 번호와 지금 보내기를 아는 프로세스. lycao를 올리기 전에 켜진 것은 몰라서 화면이 그 버튼을 감춘다
try {
  rounds: while (!aborted) {
    control();
    if (live && live.member !== members[0]) await closeLive(); // 다른 AI로 바뀌었다
    if (solo && hasInbox(dir)) { state.status = 'running'; save(); } // 말을 꺼내기 전에 일하는 중으로 (lib/room.mjs isBusy)
    await syncLive();
    if (live?.s.self) { await feed(); await sleep(500); continue; } // 스스로 일하는 중. 온 말은 대기열의 규칙대로 넣는다
    const msgs = solo ? nextInbox(dir) : drainInbox(dir);
    held = hasInbox(dir);
    if (!msgs.length) {
      // 사용자 메시지를 다 처리했으면 쌓인 작업 (결론 정리)
      const task = takeTask(dir);
      if (task?.op === 'compact' && solo) { await idleCompact(task); continue; }
      if (task?.op === 'doc' && !solo) { if (state.review) try { await reopenFolder(); } catch {} await writeDoc(task); continue; }
      // 켜 둔 AI가 있으면 다음 말을 기다린다
      if (live?.s.alive && (live.s.tasks?.length || Date.now() - lastActive < LIVE_IDLE)) { if (live.s.tasks?.length) lastActive = Date.now(); if (state.status !== 'idle') { state.status = 'idle'; save(); } await sleep(500); continue; }
      break;
    }
    lastActive = Date.now();
    let lost = null; if (state.review) try { await reopenFolder(); } catch (e) { lost = e; }
    if (solo) try { await reopenFolder(); if (!isClear(msgs[0])) { await ownFolder(msgs[0].startsWith('/')); freshen(msgs); } } catch (e) { lost = e; }
    if (solo && isClear(msgs[0])) { await clearTalk(); if (lost) endRound('error', lost.message); continue; } // /명령은 대기열이 하나씩 준다 (nextOut)
    for (const t of msgs) add({ kind: 'user', text: t });
    if (lost) { endRound('error', lost.message); continue; }
    if (solo) {
      state.status = 'running'; save();
      try { await soloTurn(); }
      catch (e) { state.speaking = null; if (aborted) { endRound('aborted'); break; } if (defied) warnDefied(members[0]); else { endRound('error', tt('end.replyFailed', { name: members[0].label, msg: e.message.slice(0, 300) })); if (state.given) gaveBack(state.given, roomId(), { title: state.title, text: e.message.slice(0, 300) }); } }
      continue;
    }
    // 새 토론은 제안 없이 시작 (이전 결론은 기록에 남아 있다)
    state.proposal = null; state.proposalCount = 0; state.votes = {};
    if (ws()) ws().pick = null; // 이어서 토론하면 가져갈 파일도 다시 고른다
    state.status = 'running'; save();

    const maxRounds = state.maxRounds ?? 6;
    let rounds = 0, lapTurns = 0; // lapTurns = 이번 라운드에서 말한 횟수. 현재 인원만큼 말하면 한 라운드
    let extraTurn = false; // 최대 라운드에서 제안자 표만 남았을 때 준 추가 차례 (토론마다 한 번)
    let nextIdx = Math.max(0, members.findIndex(m => m.id === state.first));
    while (!aborted) {
      control(i => { if (i < nextIdx) nextIdx--; });
      const more = drainInbox(dir);
      if (more.length) {
        for (const t of more) add({ kind: 'user', text: t });
        resetVotes('sys.resetUser');
        rounds = 0; lapTurns = 0; extraTurn = false; // 사용자가 더 말하면 라운드를 새로 센다
      }
      if (lapTurns >= members.length) { rounds++; lapTurns = 0; }
      // 최대 라운드에 닿았어도 나머지 전원이 찬성하고 제안자 표만 남았으면 제안자에게 한 번 더 차례를 준다
      // (제안한 차례의 찬성은 세지 않아서, 다들 동의했는데 표 하나 때문에 합의 못 함으로 끝나지 않게)
      if (rounds >= maxRounds && state.chair) {
        // 의장이 끝내지 않았으면 결론을 쓰게 한다. 그것도 안 되면 합의 없이 멈춘다
        const r = await chairTurn(true);
        if (r?.end) chairConclude(r); else endRound('max-rounds');
        break;
      }
      if (rounds >= maxRounds) {
        const p = state.proposal && members.find(m => m.id === state.proposal.by);
        const onlyProposer = p && !state.votes[p.id] && members.every(m => m === p || state.votes[m.id] === 'agree');
        if (!onlyProposer || extraTurn) { endRound('max-rounds'); break; }
        extraTurn = true; nextIdx = members.indexOf(p);
        add({ kind: 'system', event: 'extra', text: tt('sys.extraTurn', { name: p.label }) });
      }
      if (nextIdx >= members.length) nextIdx = 0;
      // 맡은 일에 따라 순서가 정해져 있으면 지금 말할 수 있는 참가자까지 건너뛴다
      const { next } = extraTurn ? {} : turnRule(members, history);
      while (next && !next.includes(members[nextIdx])) nextIdx = (nextIdx + 1) % members.length;
      const me = members[nextIdx++];
      const others = members.filter(p => p !== me);
      state.turn++; lapTurns++;

      const t0 = Date.now();
      let res;
      try {
        res = await speak(me, others);
      } catch (e) {
        state.speaking = null;
        if (aborted) break;
        // 손님이 실패하면 퇴장 처리하고 계속, 고정 멤버가 실패하면 이번 토론 중단
        if (!me.base) {
          members.splice(members.indexOf(me), 1); nextIdx--; relabel(members);
          delete state.votes[me.id];
          add({ kind: 'system', event: 'leave', who: me.id, text: tt('sys.leftByError', { name: me.label, msg: e.message.slice(0, 200) }) });
          save();
          continue;
        }
        endRound('error', tt('end.replyFailed', { name: me.label, msg: e.message.slice(0, 300) }));
        break;
      }
      me.sessionId = res.sessionId;
      // 빈 응답(도구만 쓰다 끝난 경우, 명령 실행이 거절된 경우 등)은 같은 세션에 한 번 더 묻는다
      if (!res.text?.trim() && me.sessionId) {
        const first = res;
        try { res = await speak(me, others, tt('dbt.emptyAgain')); me.sessionId = res.sessionId ?? me.sessionId; } catch { res = { text: '' }; }
        res.usage = addUsage(first.usage, res.usage);
        if (!res.text?.trim()) keepEmpty(me, [first.raw, res.raw]);
      }
      // 그래도 비면 발언으로 남기지 않고 차례만 넘긴다
      if (!res.text?.trim()) {
        state.speaking = null;
        add({ kind: 'system', id: me.id, label: me.label, usage: res.usage ?? null, text: tt('sys.emptySkip', { name: me.label }) }); // 쓴 토큰은 집계에 넣는다
        save();
        continue;
      }
      const { text, meta, bad } = parseReply(res.text);
      const vote = tally(me, meta, bad);
      const proposed = /등록$/.test(vote ?? '') ? { name: state.proposal.name, text: state.proposal.text } : null;
      add({ kind: 'ai', id: me.id, cli: me.cli, label: me.label, turn: state.turn, role: me.role ? { name: me.role.name, duty: me.role.duty } : undefined, text, proposal: proposed, vote, took: Math.round((Date.now() - t0) / 1000), usage: res.usage ?? null });
      state.speaking = null; save();

      if (state.chair) {
        // 의장 차례: 끝낼지, 다음은 누구인지. 사용자 메시지가 쌓였으면 끝내지 않고 반영하러 계속한다
        const r = await chairTurn();
        if (aborted) break;
        if (r?.end) { chairConclude(r); break; }
        if (r?.next && r.next !== me) nextIdx = members.indexOf(r.next);
        continue;
      }
      // 현재 참가자 전원이 최신 제안에 찬성하면 합의. 그사이 사용자 메시지가 왔으면 반영하러 계속한다
      if (allAgree() && !hasInbox(dir) && turnRule(members, history).canEnd) { endRound('consensus'); break; }
    }
    if (aborted) { endRound('aborted'); break rounds; }
  }
} catch (e) {
  add({ kind: 'end', status: 'error', text: tt('end.error', { msg: e.message }) });
  process.exitCode = 1;
} finally {
  await closeLive();
  if (aborted && progress) endRound('aborted'); // 스스로 일하던 중에 멈췄다
  state.status = 'idle'; state.speaking = null; state.packing = null; state.pid = null; state.tasks = []; save();
  releaseLock(dir);
  if (LIVE_IDLE && !aborted && hasInbox(dir)) ensureRunner(dir); // 켜 둔 AI를 끄는 사이에 온 말
  if (ws() && wsPicked(ws()).length) {
    const self = `node ${process.argv[1]} --room ${dir.split('/').pop()}`;
    console.log(tt('cli.takeHint', { files: wsPicked(ws()).map(fileMark).join(', '), path: ws().path, base: ws().base, self }));
  }
  console.log(tt('cli.waiting', { room: dir.split('/').pop() }));
}
