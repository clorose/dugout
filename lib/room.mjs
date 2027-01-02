// 대화방 저장소. 방 = 폴더 하나.
//   state.json     방 설정, 참가자와 세션 ID, 진행 상태, 현재 제안
//   history.jsonl  대화 기록 (사용자/AI/알림/종료), UI와 프롬프트의 원본
//   transcript.md  사람이 읽는 기록 (tail -f 용)
//   control/       참여/퇴장/모델 변경/격리/먼저 말할 참가자/맡은 일/허락 요청 ({"op":"join"|"leave"|"model"|"isolate"|"first"|"role"|"swap"|"perm"|"answer","who":"glm","model"?,"on"?,"role"?,"ask"?,"allow"?})
//                  join의 who는 CLI 이름, 나머지의 who는 참가자 ID
//   inbox/         아직 처리 안 된 사용자 메시지
//   room.lock      토론을 진행 중인 프로세스 pid (한 방에 하나만)
//   task.json      토론 말고 할 일 (결론을 문서로 정리)
//   seen           사용자가 마지막으로 이 방을 본 시각 (웹에서 열어 둔 동안 갱신)
// <ROOT>/.index/<방 ID>  최근에 바뀐 방 표시 (빈 파일, 수정 시각 = 마지막 변화). 방에 무언가 쓸 때마다 남긴다.
//                대시보드·목록은 전체 방을 훑지 않고 이것만 읽는다 (lib/dashboard.mjs가 오래되고 손댈 것 없는 표시를 지운다)
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, readdirSync, unlinkSync, lstatSync, linkSync, statSync, symlinkSync, rmSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { getAdapter } from '../adapters/index.mjs';
import { cleanRole, showRole, assign } from './roles.mjs';

// 데이터 폴더의 위치는 lib/root.mjs가 정한다
import { ROOT, withRoot } from './root.mjs';
import { tt } from './i18n.mjs';
import { regroup, moved, grouped, placed, slotOf, nextOut } from './queue-order.mjs';
import { modelText } from './effort.mjs';
import { permOf } from './perm.mjs';
export { ROOT };
export const INDEX = join(ROOT, '.index');
export function touchRoom(dir) {
  if (resolve(dirname(dir)) !== resolve(ROOT)) return; // 방 폴더가 아니면 (테스트용 임시 방 등) 건너뛴다
  try { mkdirSync(INDEX, { recursive: true }); writeFileSync(join(INDEX, basename(dir)), ''); } catch {}
}
export function markSeen(dir, at = Date.now()) { try { writeFileSync(join(dir, 'seen'), String(at)); } catch {} touchRoom(dir); }
export const seenAt = dir => { try { return Number(readFileSync(join(dir, 'seen'), 'utf8')) || 0; } catch { return 0; } };
export const readTime = dir => { try { return statSync(join(dir, 'seen')).mtimeMs; } catch { return null; } }; // 본 것으로 적은 때. seen에 적힌 값은 읽은 답의 시각이다
export const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

// 새 방의 폴더 이름: 날짜-제목 (이 컴퓨터의 날짜). 겹치면 뒤에 -2를 붙인다
//   지운 방도 피한다. 휴지통에서 되살릴 때 부딪히고, 남은 작업 폴더나 적어 둔 것(제목·태그·번호 …)을 새 방이 물려받는다
export function newRoomId(name) {
  const d = new Date(), two = n => String(n).padStart(2, '0'), slug = (name ?? '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'room';
  const first = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${slug}`;
  let kept = ''; try { for (const f of readdirSync(ROOT)) if (f.endsWith('.json')) kept += readFileSync(join(ROOT, f), 'utf8'); } catch {}
  const taken = id => ['', '.trash', '.worktrees'].some(p => existsSync(join(ROOT, p, id))) || kept.includes(JSON.stringify(id));
  let id = first; for (let i = 2; taken(id); i++) id = `${first}-${i}`;
  return id;
}
export { markOwn, isOwn } from './own.mjs'; // lycao가 켠 AI 대화의 표시
export const isRoom = dir => existsSync(join(dir, 'history.jsonl'));

// ---------- state ----------
export function loadState(dir) {
  try { return JSON.parse(withRoot(readFileSync(join(dir, 'state.json'), 'utf8'))); } catch { return null; }
}
export function saveState(dir, state) {
  const plain = { ...state, members: state.members.map(({ adapter, ...m }) => m) };
  const tmp = join(dir, `.state.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(plain, null, 2));
  renameSync(tmp, join(dir, 'state.json')); // 원자적 교체 (읽는 쪽이 반쯤 쓴 파일을 보지 않게)
  touchRoom(dir);
}

// 참가자 = 자리. 같은 CLI가 여러 번 들어올 수 있어서 ID(claude, claude-2…)와 CLI 이름(cli)을 따로 둔다.
// 예전 방은 cli가 없고 ID가 곧 CLI 이름이다.
export const cliOf = m => m.cli ?? m.id;
// taken = 이미 쓴 ID (나간 참가자 포함. 기록의 ID가 겹치지 않게)
export function makeMember(spec, base, taken = new Set()) {
  const [cli, model] = spec.split(/:(.*)/s);
  const ad = getAdapter(cli);
  let n = 1; while (taken.has(n === 1 ? cli : `${cli}-${n}`)) n++;
  const id = n === 1 ? cli : `${cli}-${n}`;
  taken.add(id);
  return { id, cli, label: n === 1 ? ad.label : `${ad.label} ${n}`, model: model || null, base, sessionId: null };
}
export function makeChair(spec) {
  const [cli, model] = String(spec).split(/:(.*)/s);
  getAdapter(cli); // 없는 CLI면 여기서 오류
  return { id: 'chair', cli, label: '의장', model: model || null, sessionId: null };
}
// 같은 CLI가 여럿이면 번호로 부르고(Claude 1, Claude 2), 한 명만 남으면 번호를 뗀다. 번호는 ID에서 (claude → 1, claude-2 → 2)
export function relabel(members) {
  for (const m of members) {
    const label = getAdapter(cliOf(m)).label;
    m.label = members.filter(x => cliOf(x) === cliOf(m)).length > 1 ? `${label} ${m.id.match(/-(\d+)$/)?.[1] ?? 1}` : label;
  }
}
const takenIds = (members, history = []) => new Set([...members.map(m => m.id), ...history.filter(e => e.id).map(e => e.id)]);

// mode: group = AI 여럿을 초대해 함께 이야기한다 (lib/group.mjs) | debate = 둘 이상이 합의할 때까지 토론 (파일은 읽기만) | solo = AI 하나와 1:1 작업 (작업 폴더의 파일을 고친다)
export function createRoom(dir, { title = null, cwd, maxRounds = 6, first = null, timeout = 600, with: withSpec = 'claude,codex', lang = null, mode = 'debate', chair = null, roles = [], autoTitle = false } = {}) {
  if (!['debate', 'solo', 'group'].includes(mode)) throw new Error(tt('err.unknownMode', { mode }));
  const taken = new Set();
  const members = withSpec.split(',').map(s => s.trim()).filter(Boolean).map(s => makeMember(s, true, taken));
  if (mode === 'debate' && members.length < 2) throw new Error(tt('err.debateNeedsTwo'));
  if (mode === 'solo' && members.length !== 1) throw new Error(tt('err.soloNeedsOne'));
  if (cwd !== dir && !existsSync(cwd)) throw new Error(tt('err.cwdMissing', { path: cwd }));
  relabel(members);
  // 맡은 일: 참가자 ID로 [{ id, role }], 또는 자리 순서대로 [role, …]
  (roles ?? []).forEach((r, i) => {
    const m = r && 'id' in r ? members.find(m => m.id === r.id) : members[i], role = cleanRole(r && 'id' in r ? r.role : r);
    if (!m) throw new Error(tt('err.roleNoMember', { id: r?.id ?? i + 1 }));
    if (role) m.role = role;
  });
  mkdirSync(join(dir, 'control'), { recursive: true });
  mkdirSync(join(dir, 'inbox'), { recursive: true });
  // 웹 UI에서는 빈 값이 올 수 있다 → 기본값
  maxRounds = maxRounds === '' || maxRounds == null ? 6 : Number(maxRounds);
  timeout = timeout === '' || timeout == null ? 600 : Number(timeout);
  if (!Number.isInteger(maxRounds) || maxRounds < 1) throw new Error(tt('err.maxRoundsInt'));
  if (!Number.isInteger(timeout) || timeout < 1) throw new Error(tt('err.timeoutInt'));
  if (lang && !['en', 'compact'].includes(lang)) throw new Error(tt('err.debateLang', { lang }));
  if (first && !members.some(m => m.id === first)) throw new Error(tt('err.firstNotMember', { first }));
  const state = {
    version: 2, mode, title, cwd, maxRounds, first: first ?? members[0].id, timeout, lang: lang || null,
    // 의장: 토론하지 않고 진행만 한다 (다음 발언자, 논점 경고, 끝낼 때와 결론). 토론자와 같은 CLI여도 세션이 따로다
    chair: mode === 'debate' && chair ? makeChair(chair) : null,
    status: 'idle', pid: null, speaking: null, turn: 0, created: Date.now(), members,
    proposal: null, proposalCount: 0, votes: {},
    ...(autoTitle && { autoTitle: true }), // 사용자가 짓지 않은 임시 제목. AI가 한 번 지어 준다 (debate.mjs의 tellTitle)
  };
  saveState(dir, state);
  writeFileSync(join(dir, 'transcript.md'), tt('md.head', { title: title ? `: ${title}` : '', members: members.map(m => m.label).join(', '), cwd, at: new Date().toLocaleString() }));
  writeFileSync(join(dir, 'history.jsonl'), '');
  return state;
}

// ---------- 잠금: 한 방에서 토론을 진행하는 프로세스는 하나 ----------
const lockFile = dir => join(dir, 'room.lock');
export function lockHolder(dir) {
  try { const pid = Number(readFileSync(lockFile(dir), 'utf8')); return alive(pid) ? pid : null; } catch { return null; }
}
// 1:1 작업은 답한 뒤에도 AI를 켜 둔 채 잠금을 쥐고 다음 말을 기다린다 (debate.mjs). 그래서 일하는 중인지는 잠금만으로 알 수 없다. 토론은 잠금을 쥐고 있으면 일하는 중이다
export function isBusy(dir) {
  if (hasInbox(dir)) return true;
  if (!lockHolder(dir)) return false;
  const st = loadState(dir); return st?.mode !== 'solo' || st.status === 'running';
}
// 쉬고 있는 프로세스를 끝낸다. 방의 state를 고치기 전에 부른다 (그 프로세스가 들고 있던 옛 state로 덮어쓰지 않게). 일하는 중이면 그대로 두고 false
export async function releaseIdle(dir) {
  const pid = lockHolder(dir); if (!pid) return true;
  if (pid === process.pid || isBusy(dir)) return false;
  try { process.kill(pid, 'SIGTERM'); } catch {}
  for (let i = 0; i < 80 && lockHolder(dir); i++) await new Promise(r => setTimeout(r, 100));
  return !lockHolder(dir);
}
// 두 프로세스가 같은 순간에 켜져도 하나만 잡는다. pid를 다 적은 파일을 잠금 이름으로 이어 붙여서(linkSync), 만들었지만 아직 빈 잠금을 남이 죽은 것으로 볼 틈이 없다
// 죽은 프로세스의 잠금을 치우는 것도 한 번에 하나만 한다(room.lock.clear). 늦게 온 쪽이 방금 새로 잡은 잠금을 지우지 않게.
// 치울 때 잠금이 이미 없으면 건드리지 않는다: 없는 것을 본 뒤 지우기 전에 남이 새로 잡을 수 있다
export function acquireLock(dir) {
  const f = lockFile(dir), mine = `${f}.${process.pid}`, clear = `${f}.clear`;
  const put = to => { try { linkSync(mine, to); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; return false; } };
  writeFileSync(mine, String(process.pid));
  try {
    for (let i = 0; i < 100; i++) {
      if (put(f)) return true;
      const pid = lockHolder(dir); if (pid && pid !== process.pid) return false;
      if (put(clear)) {
        try { const now = Number(readFileSync(f, 'utf8')); if (!alive(now) || now === process.pid) unlinkSync(f); } catch {} finally { try { unlinkSync(clear); } catch {} }
      } else {
        try { if (!alive(Number(readFileSync(clear, 'utf8')))) unlinkSync(clear); } catch {} // 치우다 죽었다
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    return false;
  } finally { try { unlinkSync(mine); } catch {} }
}
export function releaseLock(dir) {
  try { if (Number(readFileSync(lockFile(dir), 'utf8')) === process.pid) unlinkSync(lockFile(dir)); } catch {}
}

// ---------- history ----------
export function loadHistory(dir) {
  const f = join(dir, 'history.jsonl');
  if (!existsSync(f)) return [];
  const all = readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  // 0.7까지는 시각 없이 옮겨 온 말에 0(1970년)을 적었다. 바로 뒤의 시각으로 본다
  for (let i = all.length - 2; i >= 0; i--) if (all[i].ts === 0) all[i].ts = all[i + 1].ts;
  return all;
}
// /clear로 비운 뒤의 기록. AI에게 넘기거나 지금 상태를 볼 때는 이것만 쓴다 (화면과 사용량 합계는 전체를 쓴다)
// 압축한 자리. from·to = 앞뒤로 대화에 든 양(모르면 null), auto = 사용자가 시키지 않았다 (쉬는 동안 lycao나 Orca가, 또는 일하다가 Claude가 스스로)
const k = n => `${Math.round(n / 1000)}k`;
export const packedEvent = ({ from = null, to = null, auto = false }) => ({ kind: 'system', event: 'compacted', from, to, ...(auto && { auto }), text: tt(auto ? 'sys.packAuto' : 'sys.packDone') + (from && to ? ` ${k(from)} → ${k(to)}` : '') });
export const sinceClear = history => history.slice(history.findLastIndex(e => e.event === 'cleared') + 1);
const md = e =>
  e.kind === 'user' ? `\n---\n## ${tt('md.user')}\n\n${e.text}\n`
  : e.kind === 'ai' ? `\n---\n## ${tt('md.turn', { turn: e.turn, label: e.label })}\n\n${e.text}\n${e.proposal ? `\n📌 ${proposalLabel(e.proposal.name)}\n${e.proposal.text}\n` : ''}${e.vote && !e.proposal ? `\n_[${voteLabel(e.vote)}]_\n` : ''}\n_(${e.took}s)_\n`
  : e.kind === 'end' ? `\n---\n**${e.text}**\n${e.proposal ? `\n## ${tt(e.status === 'consensus' ? 'md.conclusion' : 'md.lastProposal')} · ${e.proposal.name ? proposalLabel(e.proposal.name) : tt('room.proposalN', { n: e.proposal.id })}\n\n${e.proposal.text}\n${e.tally ? `\n${e.tally}\n` : ''}` : ''}`
  : `\n---\n> ${e.text}\n`;
// 기록을 통째로 바꾼다 (/clear). 쓰다가 꺼져도 반만 남지 않게 다른 파일에 쓴 뒤 이름을 바꾼다
export function replaceHistory(dir, entries) {
  for (const [f, t] of [['history.jsonl', entries.map(e => JSON.stringify(e) + '\n').join('')], ['transcript.md', entries.map(md).join('')]]) { const tmp = join(dir, `.${f}.tmp`); writeFileSync(tmp, t); renameSync(tmp, join(dir, f)); }
  touchRoom(dir);
}
export function appendHistory(dir, history, entry, { echo = false } = {}) {
  entry = { ts: Date.now(), ...entry };
  history.push(entry);
  appendFileSync(join(dir, 'history.jsonl'), JSON.stringify(entry) + '\n');
  touchRoom(dir);
  const m = md(entry);
  appendFileSync(join(dir, 'transcript.md'), m);
  if (echo) process.stdout.write(m);
  return entry;
}

// 켜져 있는 프로세스 밖에서 적는다. 그 프로세스도 알게 해서 AI가 다음 말에 전해 듣는다
export function addAside(dir, entry) {
  const e = appendHistory(dir, loadHistory(dir), entry), who = lockHolder(dir) && loadState(dir)?.members?.[0]?.id; if (who) postControl(dir, 'heard', who, null, { entry: e }); return e;
}

// ---------- 프롬프트용 ----------
// 제안 이름과 표는 기록에 한국어로 남는다. 사용자나 AI에게 보일 때 고른 언어로 바꾼다. 누가 한 말인지 적는 표시([사용자]·[의장]·[알림])도 고른 언어로 쓴다 (locales의 tag.*. 프롬프트도 같은 값을 끼운다)
export const proposalLabel = n => n === '의장 결론' ? tt('room.chairConclusion') : n === '제안' ? tt('prop.first') : String(n ?? '').replace(/^수정안 (\d+)$/, (_, i) => tt('prop.revision', { n: i }));
export const voteLabel = v => v === '찬성' ? tt('vote.yes') : v === '반대' ? tt('vote.no') : /^형식 오류/.test(v ?? '') ? tt('vote.bad') : String(v ?? '').replace(/^(.+) 등록$/, (_, n) => tt('vote.registered', { name: proposalLabel(n) }));
// 마지막 답의 글. Stop Hook이 답을 돌려보내면 AI가 "이상 없습니다." 같은 한 줄을 더 적는다. 진짜 답은 그 앞에 있으므로 Hook으로 이어진 답은 함께 준다
export function lastAnswer(history) {
  const l = sinceClear(history), i = l.findLastIndex(e => e.kind === 'ai' || e.kind === 'end'), out = [l[i]?.text ?? '']; let hook = false;
  if (l[i]?.kind === 'end') return l[i].text ?? ''; // 오류나 중단으로 끝났으면 그 글만
  for (let j = i - 1; j >= 0 && l[j].kind !== 'user'; j--) { if (l[j].event === 'hook') hook = true; else if (l[j].kind === 'ai') { if (!hook) break; out.unshift(l[j].text); hook = false; } }
  return out.filter(Boolean).join('\n\n');
}
export const fmtEntry = e =>
  e.kind === 'user' ? `${tt('tag.user')}\n${e.text}`
  : e.kind === 'ai' ? `[${e.label}]\n${e.text}${e.proposal ? `\n(${proposalLabel(e.proposal.name)}: ${e.proposal.text})` : e.vote ? `\n(${voteLabel(e.vote)})` : ''}`
  : e.kind === 'chair' ? `${tt('tag.chair')} ${e.text}`
  : e.kind === 'end' ? `${tt('tag.notice')} ${tt('dbt.ended', { text: e.text })}${e.proposal ? `\n${tt(e.status === 'consensus' ? 'md.conclusion' : 'md.lastProposal')}: ${e.proposal.text}` : ''}`
  : `${tt('tag.notice')} ${e.text}${e.recent ? `\n<chat>\n${e.recent}\n</chat>` : ''}${e.diff ? `\n\`\`\`diff\n${e.diff}\n\`\`\`` : ''}`; // diff·recent = 작업을 리뷰할 때 넘기는 바뀐 내용과 그 채팅의 최근 대화

// 이어지는 세션에 줄 새 기록. 답이 끊겼으면 그 자리에 끊긴 까닭을 한 줄로 적는다. 알리지 않으면 AI가 끊긴 것을 제 잘못으로 알고 사과한다
//   끊긴 뒤의 사용자 말이 바로 아래에 온다. 여러 번 끊겼으면 마지막 것만 적는다. since = 그 AI의 마지막 답 뒤의 기록
export const isCut = e => e.kind === 'end' && ['aborted', 'error'].includes(e.status);
export const fmtSince = (since, fmt = fmtEntry) => { const at = since.findLastIndex(isCut); return since.filter((e, i) => !isCut(e) || i === at).map(e => isCut(e) ? `${tt('tag.notice')} ${tt(e.status === 'error' ? 'dbt.cutError' : 'dbt.cut')}` : fmt(e)); };

// ---------- 참여/퇴장 ----------
// control/ 의 요청을 반영하고, 일어난 일 목록을 돌려준다: [{ op, member, index }]
//   answer(AI가 물은 것에 답)는 켜 둔 AI에게 전해야 해서 이벤트로만 돌려준다: { op: 'answer', member, ask, allow, answers }
//   stoptask(뒤에서 도는 것 끄기)도 같다: { op: 'stoptask', member, task }
//   only = 이 요청들만 처리하고 나머지는 남겨 둔다 (답하는 도중에 바꿔도 되는 것)
export function applyControl(dir, state, history, { echo, only } = {}) {
  const cdir = join(dir, 'control');
  if (!existsSync(cdir)) return [];
  const events = [];
  for (const f of readdirSync(cdir).filter(f => f.endsWith('.json')).sort()) {
    const p = join(cdir, f);
    let c; try { c = JSON.parse(readFileSync(p, 'utf8')); } catch { c = null; }
    if (only && c && !only.includes(c.op)) continue;
    try { unlinkSync(p); } catch {}
    if (!c?.who && c?.op !== 'cloud') continue;
    if (c.op === 'join') {
      if (state.mode === 'solo') continue;
      let m; try { m = makeMember(c.model ? `${c.who}:${c.model}` : c.who, false, takenIds(state.members, history)); }
      catch (e) { appendHistory(dir, history, { kind: 'system', text: tt('sys.joinFailed', { msg: e.message }) }, { echo }); continue; }
      state.members.push(m); relabel(state.members);
      appendHistory(dir, history, { kind: 'system', event: 'join', who: m.id, text: tt('sys.joined', { name: m.label }) }, { echo });
      events.push({ op: 'join', member: m, index: state.members.length - 1 });
    } else if (c.op === 'model') {
      // 다음 차례부터 이 모델로 말한다. 세션은 그대로 이어 가므로 앞 대화를 기억한다. 답하는 중에 바꿨는데 그 답에는 안 먹는 AI면 그렇다고 적는다
      const m = state.members.find(m => m.id === c.who);
      if (!m || (m.model ?? null) === (c.model ?? null)) continue;
      appendHistory(dir, history, { kind: 'system', event: 'model', who: m.id, text: tt(state.speaking === m.id && !getAdapter(cliOf(m)).modelMidTurn ? 'sys.modelChangedNext' : 'sys.modelChanged', { name: m.label, from: modelText(m.model), to: modelText(c.model) }) }, { echo });
      m.model = c.model || null;
      if (m.cloud && state.speaking !== m.id) { m.sessionId = null; m.cloud = { skip: m.cloud.skip ?? [] }; } // 클라우드 채팅은 만든 뒤에 모델을 바꿀 수 없어 새로 만들어 이어 간다
    } else if (c.op === 'tree') {
      // 켜 둔 채 머지했다 (lib/engine.mjs). 이 프로세스가 든 옛 워크트리 정보로 덮어쓰지 않게 바꾼다
      if (!state.worktree || state.worktree.done || state.worktree.path !== c.worktree?.path || state.worktree.base !== c.from) continue; // 늦게 읽었는데 그사이 또 머지했으면 옛 정보다
      state.worktree = c.worktree; events.push({ op: 'tree' });
    } else if (c.op === 'heard') {
      // 다른 프로세스가 기록 파일에 적은 것 (addAside). 이미 읽었으면 넘긴다
      if (c.entry && !history.some(e => e.ts === c.entry.ts && e.event === c.entry.event)) history.push(c.entry);
    } else if (c.op === 'cloud') {
      // 로컬과 클라우드를 바꾼다 (lib/cloud.mjs). 새 세션이라 다음 말에 앞 대화를 요약해 넘긴다. skip = 보내지 않을 새 파일
      const m = state.members[0]; if (!m || state.mode !== 'solo' || state.coach || !!m.cloud === !!c.on) continue;
      m.sessionId = null; delete m.fork; if (c.on) m.cloud = { skip: Array.isArray(c.skip) ? c.skip.map(String) : [] }; else delete m.cloud;
      appendHistory(dir, history, { kind: 'system', event: 'cloud', who: m.id, on: !!c.on, text: tt(c.on ? 'cloud.moved' : 'cloud.back') }, { echo });
    } else if (c.op === 'swap') {
      // 1:1 작업을 다른 AI가 이어받는다. 새 세션이라서 다음 차례에 앞 대화를 처음부터 다시 받는다 (debate.mjs buildPrompt)
      const i = state.members.findIndex(m => m.id === c.who);
      if (i < 0 || state.mode !== 'solo') continue;
      const old = state.members[i];
      let m; try { m = makeMember(c.model ? `${c.cli}:${c.model}` : c.cli, old.base, takenIds(state.members, history)); }
      catch (e) { appendHistory(dir, history, { kind: 'system', text: tt('sys.joinFailed', { msg: e.message }) }, { echo }); continue; }
      if (old.isolated) m.isolated = true;
      if (state.coach) m.perm = 'read'; // 코치는 누가 맡든 읽기만 한다
      state.members[i] = m; relabel(state.members);
      appendHistory(dir, history, { kind: 'system', event: 'swap', who: m.id, text: tt('sys.swapped', { from: old.label, to: `${m.label} (${modelText(m.model)})` }) }, { echo });
      events.push({ op: 'swap', member: m, index: i });
    } else if (c.op === 'perm') {
      // 1:1 작업의 권한. 다음 차례부터 적용한다. 다른 AI로 바꾸면(swap) 새 참가자라서 기본값으로 돌아간다
      const m = state.members.find(m => m.id === c.who), ad = m && getAdapter(cliOf(m)), from = m && permOf(ad, m.perm);
      if (!m || state.mode !== 'solo' || state.coach || !ad.perms?.includes(c.perm) || from === c.perm) continue;
      m.permWas = c.perm === 'plan' ? from : undefined; // 계획을 승인하면 돌아갈 권한
      m.perm = c.perm;
      appendHistory(dir, history, { kind: 'system', event: 'perm', who: m.id, text: tt('sys.permChanged', { name: m.label, from: tt(`perm.${from}`), to: tt(`perm.${c.perm}`) }) }, { echo });
    } else if (c.op === 'answer') {
      const m = state.members.find(m => m.id === c.who);
      if (m && typeof c.ask === 'string') events.push({ op: 'answer', member: m, ask: c.ask, allow: c.allow === true, answers: c.answers });
    } else if (c.op === 'stoptask') {
      const m = state.members.find(m => m.id === c.who);
      if (m && typeof c.task === 'string') events.push({ op: 'stoptask', member: m, task: c.task });
    } else if (c.op === 'isolate') {
      // 격리하거나 풀면 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 브리핑의 파일 규칙도 바뀐다)
      const m = state.members.find(m => m.id === c.who);
      if (!m || state.mode === 'solo' || !!m.isolated === !!c.on) continue;
      m.isolated = !!c.on; m.sessionId = null;
      appendHistory(dir, history, { kind: 'system', event: 'isolate', who: m.id, text: c.on ? tt('sys.isolated', { name: m.label }) : tt('sys.unisolated', { name: m.label }) }, { echo });
    } else if (c.op === 'role') {
      // 다음 차례부터 이 일을 맡는다. 다른 참가자와 의장도 바뀐 것을 기록으로 안다
      const m = state.members.find(m => m.id === c.who), role = cleanRole(c.role);
      if (!m || state.mode === 'solo' || showRole(m.role) === showRole(role)) continue;
      for (const [x, r] of assign(state.members, m, role)) {
        if (r) x.role = r; else delete x.role;
        appendHistory(dir, history, { kind: 'system', event: 'role', who: x.id, text: r ? tt('sys.roleSet', { name: x.label, role: showRole(r) }) : tt('sys.roleCleared', { name: x.label }) }, { echo });
      }
    } else if (c.op === 'first') {
      // 다음 토론부터 이 참가자가 먼저 말한다 (진행 중인 토론의 차례는 그대로)
      const m = state.members.find(m => m.id === c.who);
      if (!m || state.first === m.id) continue;
      state.first = m.id;
      appendHistory(dir, history, { kind: 'system', event: 'first', who: m.id, text: tt('sys.firstSet', { name: m.label }) }, { echo });
    } else if (c.op === 'leave') {
      const i = state.members.findIndex(m => m.id === c.who);
      if (i < 0) continue;
      if (state.members.length <= 2) { appendHistory(dir, history, { kind: 'system', text: state.mode === 'group' ? tt('err.groupTwo') : tt('sys.cannotLeave', { name: state.members[i].label }) }, { echo }); continue; }
      const [m] = state.members.splice(i, 1); relabel(state.members);
      if (state.first === m.id) state.first = state.members[0]?.id ?? null;
      appendHistory(dir, history, { kind: 'system', event: 'leave', who: m.id, text: tt('sys.left', { name: m.label }) }, { echo });
      events.push({ op: 'leave', member: m, index: i });
    }
  }
  return events;
}

// 토론 중이 아니면 요청을 바로 반영한다 (토론 중이면 다음 차례 전에 토론 프로세스가 반영)
export function applyControlIfIdle(dir) {
  if (!acquireLock(dir)) return;
  try {
    const st = loadState(dir);
    for (const ev of applyControl(dir, st, loadHistory(dir))) if (ev.op === 'leave') delete st.votes?.[ev.member.id];
    saveState(dir, st);
  } finally { releaseLock(dir); }
}

// ---------- 사용자 메시지 대기열 ----------
// 말 하나 = inbox/<이름>.txt. 이름에 보낸 시각이 있다. 순서와 번호를 바꾸면 inbox/order.json [{ id, g, now?, end? }]에 적는다 (now = 지금 보내기, end = 작업 중간에 넣지 않는다)
const ORDER = dir => join(dir, 'inbox', 'order.json');
const loadOrder = dir => { try { const o = JSON.parse(readFileSync(ORDER(dir), 'utf8')); return Array.isArray(o) ? o : []; } catch { return []; } };
function saveOrder(dir, items) { writeFileSync(`${ORDER(dir)}.tmp`, JSON.stringify(items.map(({ id, g, now, end }) => ({ id, g, ...(now && { now }), ...(end && { end }) })))); renameSync(`${ORDER(dir)}.tmp`, ORDER(dir)); }
// 보낼 말이 있는가. 사용자가 멈춰서 붙잡아 둔 말은 세지 않는다 (세면 멈추자마자 그 말로 다시 시작한다)
export const hasInbox = dir => { try { const l = readdirSync(join(dir, 'inbox')); return !l.includes(HELD) && l.some(f => f.endsWith('.txt')); } catch { return false; } };
// 예전에는 멈추면 기다리던 말을 붙잡아 두었다(inbox/held). 이제 붙잡지 않는다. 그때 붙잡힌 말이 저절로 나가지 않게, 남아 있는 표시만 새 말을 보내거나 지금 보내기를 누를 때까지 지킨다
const HELD = 'held', heldFile = dir => join(dir, 'inbox', HELD);
export const isHeld = dir => existsSync(heldFile(dir));
const freeInbox = dir => rmSync(heldFile(dir), { force: true });
// 하던 일을 멈춘다 → null(일하는 중이 아니다) | { next: 이어서 보낼 말의 수 }. 이어서 보내는 것은 lib/runner.mjs의 stopAndGo
export function stopRoom(dir) {
  const pid = isBusy(dir) && lockHolder(dir); if (!pid) return null;
  process.kill(pid, 'SIGINT'); return { next: isHeld(dir) ? 0 : listInbox(dir).length };
}
// 아직 AI가 읽지 않은 말 [{ id, text, g, at, now? }]. 고치거나 빼려면 꺼낸다 (그사이 읽었으면 실패한다)
export function listInbox(dir) {
  const idir = join(dir, 'inbox'); let fs = []; try { fs = readdirSync(idir).filter(f => f.endsWith('.txt')).sort(); } catch {}
  if (!fs.length) return [];
  const order = new Map(loadOrder(dir).map((o, i) => [o.id, { ...o, i }])), at = f => order.get(f)?.i ?? Infinity;
  return regroup(fs.sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1)).flatMap(f => { try { return [{ id: f, text: readFileSync(join(idir, f), 'utf8'), g: order.get(f)?.g ?? 1, at: parseInt(f, 10) || 0, ...(order.get(f)?.now && { now: true }), ...(order.get(f)?.end && { end: true }) }]; } catch { return []; } }));
}
export const moveInbox = (dir, id, before = null) => saveOrder(dir, moved(listInbox(dir), id, before));
export const slotInbox = (dir, id) => slotOf(listInbox(dir), id); // 고치려고 꺼내기 전에 자리를 적어 둔다
export const groupInbox = (dir, id, g) => saveOrder(dir, grouped(listInbox(dir), id, g));
// 지금 보내기: 표시만 한다. AI를 켜 둔 프로세스가 보고 일하는 중에 넣는다 (debate.mjs의 feed)
export function nowInbox(dir, id) { const l = listInbox(dir), x = l.find(x => x.id === id); if (!x) throw new Error(tt('err.alreadySent')); x.now = true; saveOrder(dir, l); freeInbox(dir); }
export function takeInbox(dir, id) {
  const x = listInbox(dir).find(x => x.id === id);
  try { if (!x) throw 0; unlinkSync(join(dir, 'inbox', id)); } catch { throw new Error(tt('err.alreadySent')); }
  if (isHeld(dir) && !listInbox(dir).length) freeInbox(dir);
  return x.text;
}
// 읽는 쪽: 꺼내면서 지운다. drainInbox = 전부 (토론), nextInbox = 이번에 보낼 묶음만 (1:1)
const pull = (dir, items) => items.flatMap(x => { try { return [takeInbox(dir, x.id).trim()].filter(Boolean); } catch { return []; } });
export const drainInbox = dir => isHeld(dir) ? [] : pull(dir, listInbox(dir));
export function nextInbox(dir) { const l = isHeld(dir) ? [] : listInbox(dir), now = l.find(x => x.now); return l.length ? pull(dir, now ? [now] : nextOut(l)) : []; }
// 못 넣은 말을 제자리로 되돌린다
export const backInbox = (dir, items) => { for (const { id, text } of items) writeFileSync(join(dir, 'inbox', id), text); };
// 1번 묶음을 언제 보낼지: gap = 작업 중간에(도구 하나를 마치면), end = 작업이 끝나면. 열린 세션과 채널이 같이 쓴다 (<ROOT>/queue.json의 '*', 바꾸기는 lib/queue.mjs)
export const WHENS = ['gap', 'end'];
export const whenOf = () => { try { const w = JSON.parse(readFileSync(join(ROOT, 'queue.json'), 'utf8'))?.['*']?.when; return WHENS.includes(w) ? w : 'gap'; } catch { return 'gap'; } };
let inboxSeq = 0;
//   slot = 고치려고 꺼냈던 자리 (slotInbox). keep = 사용자가 보낸 말이 아니다. 멈춰 둔 대기열을 풀지 않는다 (lib/watch.mjs)
export function postToInbox(dir, text, slot = null, { keep = false } = {}) {
  const idir = join(dir, 'inbox'), id = `${Date.now()}-${String(inboxSeq++ % 1e6).padStart(6, '0')}-${process.pid}-${Math.random().toString(36).slice(2, 6)}.txt`; mkdirSync(idir, { recursive: true });
  if (slot) saveOrder(dir, placed(listInbox(dir), { id }, slot)); // 자리를 먼저 적는다. 글을 먼저 쓰면 그사이 1번으로 읽어 갈 수 있다
  writeFileSync(join(idir, id), text); if (!keep) freeInbox(dir);
  touchRoom(dir);
}
// 파일 이름 순서 = 처리 순서. 같은 밀리초에 여러 개를 쓰면 시각이 같아서, 요청한 순서를 지키도록 번호를 붙인다
let controlSeq = 0;
export function postControl(dir, op, who, model, extra = {}) {
  const cdir = join(dir, 'control'); mkdirSync(cdir, { recursive: true });
  writeFileSync(join(cdir, `${Date.now()}-${String(controlSeq++ % 1e6).padStart(6, '0')}-${op}-${who}.json`), JSON.stringify({ op, who, model: model || undefined, ...extra }));
}

// AI가 물은 것(state.asking)에 답한다. 묻고 기다리는 프로세스가 가져간다 (debate.mjs)
// answers = { 질문: 고른 것 } 선택지로 물은 것일 때
export function answerAsk(dir, ask, allow, answers = null) {
  const a = lockHolder(dir) && loadState(dir)?.asking?.find(x => x.id === ask);
  if (!a) throw new Error(tt('err.askGone'));
  if (a.kind === 'choice') {
    if (!allow || !a.qs.every(q => typeof answers?.[q] === 'string' && answers[q].trim())) throw new Error(tt('err.askPick'));
    answers = Object.fromEntries(a.qs.map(q => [q, answers[q].trim().slice(0, 2000)]));
  } else answers = null;
  postControl(dir, 'answer', a.who, null, { ask, allow: allow === true, ...(answers && { answers }) });
}

// 뒤에서 도는 것(state.tasks) 하나만 끈다. 켜 둔 AI를 가진 프로세스가 가져간다 (debate.mjs)
export function stopTask(dir, task) {
  const st = lockHolder(dir) && loadState(dir);
  if (!st?.tasks?.some?.(t => t.id && t.id === task)) throw new Error(tt('err.taskGone'));
  postControl(dir, 'stoptask', st.members[0].id, null, { task });
}

// ---------- 작업 요청 (토론 말고 토론 프로세스가 할 일) ----------
// task.json = {"op":"doc","writer":"claude","reviewer":"codex","dest":"/abs/path"} 결론을 문서로 정리. 사용자 메시지를 다 처리한 뒤에 한다
const taskFile = dir => join(dir, 'task.json');
export const hasTask = dir => existsSync(taskFile(dir));
export const isPacking = dir => { try { return JSON.parse(readFileSync(taskFile(dir), 'utf8')).op === 'compact'; } catch { return false; } }; // 쉬는 대화 압축 (lib/idle-compact.mjs). 사용자가 시킨 일이 아니라서 일하는 중으로 치지 않는다
export function postTask(dir, task) { writeFileSync(taskFile(dir), JSON.stringify(task)); touchRoom(dir); }
export function takeTask(dir) {
  try { const t = JSON.parse(readFileSync(taskFile(dir), 'utf8')); unlinkSync(taskFile(dir)); return t; }
  catch { try { unlinkSync(taskFile(dir)); } catch {} return null; }
}

// 정리할 수 있는 결론: 마지막 토론 종료에 제안이 있고, 그 뒤로 새 사용자 메시지도 정리한 문서도 없을 때
export function docTarget(history) {
  const i = history.findLastIndex(e => e.kind === 'end');
  if (i < 0 || !history[i].proposal) return null;
  if (history.slice(i + 1).some(e => e.kind === 'user' || e.kind === 'doc')) return null;
  return history[i];
}
