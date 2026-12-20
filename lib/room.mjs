// 대화방 저장소. 방 = 폴더 하나.
//   state.json     방 설정, 참가자와 세션 ID, 진행 상태, 현재 제안
//   history.jsonl  대화 기록 (사용자/AI/알림/종료), UI와 프롬프트의 원본
//   transcript.md  사람이 읽는 기록 (tail -f 용)
//   control/       참여/퇴장/모델 변경/격리/먼저 말할 참가자/맡은 일 요청 ({"op":"join"|"leave"|"model"|"isolate"|"first"|"role","who":"glm","model"?,"on"?,"role"?})
//                  join의 who는 CLI 이름, 나머지의 who는 참가자 ID
//   inbox/         아직 처리 안 된 사용자 메시지
//   room.lock      토론을 진행 중인 프로세스 pid (한 방에 하나만)
//   task.json      토론 말고 할 일 (결론을 문서로 정리)
//   seen           사용자가 마지막으로 이 방을 본 시각 (웹에서 열어 둔 동안 갱신)
// <ROOT>/.index/<방 ID>  최근에 바뀐 방 표시 (빈 파일, 수정 시각 = 마지막 변화). 방에 무언가 쓸 때마다 남긴다.
//                대시보드·목록은 전체 방을 훑지 않고 이것만 읽는다 (lib/dashboard.mjs가 오래되고 손댈 것 없는 표시를 지운다)
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, readdirSync, unlinkSync, lstatSync, symlinkSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { getAdapter } from '../adapters/index.mjs';
import { cleanRole, showRole, assign } from './roles.mjs';

// 데이터 폴더. 예전 이름(~/.ai-debate)으로 쓰던 폴더가 있으면 처음 한 번 옮기고, 옛 경로는 새 폴더를 가리키는 링크로 남긴다
// (방 기록·워크트리에 옛 절대 경로가 남아 있어도, 옮기는 순간 돌고 있던 토론도 그대로 동작하게)
// 이름을 duggle로 바꾸기 전부터 쓰던 ~/.dugout이 있으면 그대로 쓴다 (돌고 있는 터미널 데몬·짝 설정이 그 안에 있어서 옮기지 않는다)
const legacy = () => { const old = moveOldRoot(join(homedir(), '.dugout'), join(homedir(), '.ai-debate')); return existsSync(old) && !existsSync(join(homedir(), '.duggle')) ? old : join(homedir(), '.duggle'); };
export const ROOT = process.env.DUGGLE_ROOT || process.env.DUGOUT_ROOT || process.env.AI_DEBATE_ROOT || legacy();
function moveOldRoot(root, old) {
  try {
    if (!existsSync(root) && existsSync(old) && !lstatSync(old).isSymbolicLink()) { renameSync(old, root); symlinkSync(root, old); }
  } catch {} // 옮기지 못하면 새 폴더로 시작한다 (옛 방은 그대로 남는다)
  return root;
}
export const INDEX = join(ROOT, '.index');
export function touchRoom(dir) {
  if (resolve(dirname(dir)) !== resolve(ROOT)) return; // 방 폴더가 아니면 (테스트용 임시 방 등) 건너뛴다
  try { mkdirSync(INDEX, { recursive: true }); writeFileSync(join(INDEX, basename(dir)), ''); } catch {}
}
export function markSeen(dir, at = Date.now()) { try { writeFileSync(join(dir, 'seen'), String(at)); } catch {} touchRoom(dir); }
export const seenAt = dir => { try { return Number(readFileSync(join(dir, 'seen'), 'utf8')) || 0; } catch { return 0; } };
export const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

export function newRoomId(name) {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const slug = (name ?? '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);
  let id = slug ? `${stamp}-${slug}` : `${stamp}-room`;
  for (let i = 2; existsSync(join(ROOT, id)); i++) id = `${stamp}-${slug || 'room'}-${i}`;
  return id;
}
export const isRoom = dir => existsSync(join(dir, 'history.jsonl'));

// ---------- state ----------
export function loadState(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')); } catch { return null; }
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

// mode: debate = 둘 이상이 합의할 때까지 토론 (파일은 읽기만) | solo = AI 하나와 1:1 작업 (작업 폴더의 파일을 고친다)
export function createRoom(dir, { title = null, cwd, maxRounds = 6, first = null, timeout = 600, with: withSpec = 'claude,codex', lang = null, mode = 'debate', chair = null, roles = [] } = {}) {
  if (!['debate', 'solo'].includes(mode)) throw new Error(`알 수 없는 방식: ${mode}`);
  const taken = new Set();
  const members = withSpec.split(',').map(s => s.trim()).filter(Boolean).map(s => makeMember(s, true, taken));
  if (mode === 'debate' && members.length < 2) throw new Error('토론은 참가자가 둘 이상이어야 합니다.');
  if (mode === 'solo' && members.length !== 1) throw new Error('1:1 작업은 참가자가 하나여야 합니다.');
  if (cwd !== dir && !existsSync(cwd)) throw new Error(`작업 폴더가 없습니다: ${cwd}`);
  relabel(members);
  // 맡은 일: 참가자 ID로 [{ id, role }], 또는 자리 순서대로 [role, …]
  (roles ?? []).forEach((r, i) => {
    const m = r && 'id' in r ? members.find(m => m.id === r.id) : members[i], role = cleanRole(r && 'id' in r ? r.role : r);
    if (!m) throw new Error(`역할을 줄 참가자가 없습니다: ${r?.id ?? i + 1}`);
    if (role) m.role = role;
  });
  mkdirSync(join(dir, 'control'), { recursive: true });
  mkdirSync(join(dir, 'inbox'), { recursive: true });
  // 웹 UI에서는 빈 값이 올 수 있다 → 기본값
  maxRounds = maxRounds === '' || maxRounds == null ? 6 : Number(maxRounds);
  timeout = timeout === '' || timeout == null ? 600 : Number(timeout);
  if (!Number.isInteger(maxRounds) || maxRounds < 1) throw new Error('최대 라운드는 1 이상의 정수여야 합니다.');
  if (!Number.isInteger(timeout) || timeout < 1) throw new Error('제한 시간은 1초 이상의 정수여야 합니다.');
  if (lang && !['en', 'compact'].includes(lang)) throw new Error(`지원하지 않는 토론 언어: ${lang} (en, compact만 가능)`);
  if (first && !members.some(m => m.id === first)) throw new Error(`먼저 말할 쪽(${first})이 참가자 목록에 없습니다.`);
  const state = {
    version: 2, mode, title, cwd, maxRounds, first: first ?? members[0].id, timeout, lang: lang || null,
    // 의장: 토론하지 않고 진행만 한다 (다음 발언자, 논점 경고, 끝낼 때와 결론). 토론자와 같은 CLI여도 세션이 따로다
    chair: mode === 'debate' && chair ? makeChair(chair) : null,
    status: 'idle', pid: null, speaking: null, turn: 0, created: Date.now(), members,
    proposal: null, proposalCount: 0, votes: {},
  };
  saveState(dir, state);
  writeFileSync(join(dir, 'transcript.md'), `# 대화방${title ? `: ${title}` : ''}\n\n- 참가자: ${members.map(m => m.label).join(', ')}\n- 작업 폴더: ${cwd}\n- 만든 시각: ${new Date().toLocaleString()}\n`);
  writeFileSync(join(dir, 'history.jsonl'), '');
  return state;
}

// ---------- 잠금: 한 방에서 토론을 진행하는 프로세스는 하나 ----------
const lockFile = dir => join(dir, 'room.lock');
export function lockHolder(dir) {
  try { const pid = Number(readFileSync(lockFile(dir), 'utf8')); return alive(pid) ? pid : null; } catch { return null; }
}
export function acquireLock(dir) {
  for (let i = 0; i < 2; i++) {
    try { writeFileSync(lockFile(dir), String(process.pid), { flag: 'wx' }); return true; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = lockHolder(dir);
      if (pid && pid !== process.pid) return false;
      try { unlinkSync(lockFile(dir)); } catch {} // 죽은 프로세스의 잠금
    }
  }
  return false;
}
export function releaseLock(dir) {
  try { if (Number(readFileSync(lockFile(dir), 'utf8')) === process.pid) unlinkSync(lockFile(dir)); } catch {}
}

// ---------- history ----------
export function loadHistory(dir) {
  const f = join(dir, 'history.jsonl');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
const md = e =>
  e.kind === 'user' ? `\n---\n## 사용자\n\n${e.text}\n`
  : e.kind === 'ai' ? `\n---\n## 턴 ${e.turn} · ${e.label}\n\n${e.text}\n${e.proposal ? `\n📌 ${e.proposal.name}\n${e.proposal.text}\n` : ''}${e.vote && !e.proposal ? `\n_[${e.vote}]_\n` : ''}\n_(${e.took}s)_\n`
  : e.kind === 'end' ? `\n---\n**${e.text}**\n${e.proposal ? `\n## ${e.status === 'consensus' ? '결론' : '마지막 제안'} · ${e.proposal.name ?? `제안 ${e.proposal.id}`}\n\n${e.proposal.text}\n${e.tally ? `\n${e.tally}\n` : ''}` : ''}`
  : `\n---\n> ${e.text}\n`;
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

// ---------- 프롬프트용 ----------
export const fmtEntry = e =>
  e.kind === 'user' ? `[사용자]\n${e.text}`
  : e.kind === 'ai' ? `[${e.label}]\n${e.text}${e.proposal ? `\n(${e.proposal.name}: ${e.proposal.text})` : e.vote ? `\n(${e.vote})` : ''}`
  : e.kind === 'chair' ? `[의장] ${e.text}`
  : e.kind === 'end' ? `[알림] 이전 논의 종료: ${e.text}${e.proposal ? `\n${e.status === 'consensus' ? '결론' : '마지막 제안'}: ${e.proposal.text}` : ''}`
  : `[알림] ${e.text}${e.diff ? `\n\`\`\`diff\n${e.diff}\n\`\`\`` : ''}`; // diff = 작업을 리뷰할 때 넘기는 바뀐 내용

// ---------- 참여/퇴장 ----------
// control/ 의 요청을 반영하고, 일어난 일 목록을 돌려준다: [{ op, member, index }]
export function applyControl(dir, state, history, { echo } = {}) {
  const cdir = join(dir, 'control');
  if (!existsSync(cdir)) return [];
  const events = [];
  for (const f of readdirSync(cdir).filter(f => f.endsWith('.json')).sort()) {
    const p = join(cdir, f);
    let c; try { c = JSON.parse(readFileSync(p, 'utf8')); } catch { c = null; }
    try { unlinkSync(p); } catch {}
    if (!c?.who) continue;
    if (c.op === 'join') {
      if (state.mode === 'solo') continue;
      let m; try { m = makeMember(c.model ? `${c.who}:${c.model}` : c.who, false, takenIds(state.members, history)); }
      catch (e) { appendHistory(dir, history, { kind: 'system', text: `참여 실패: ${e.message}` }, { echo }); continue; }
      state.members.push(m); relabel(state.members);
      appendHistory(dir, history, { kind: 'system', event: 'join', who: m.id, text: `${m.label} 님이 들어왔습니다.` }, { echo });
      events.push({ op: 'join', member: m, index: state.members.length - 1 });
    } else if (c.op === 'model') {
      // 다음 차례부터 이 모델로 말한다. 세션은 그대로 이어 가므로 앞 대화를 기억한다
      const m = state.members.find(m => m.id === c.who);
      if (!m || (m.model ?? null) === (c.model ?? null)) continue;
      const show = v => v ? v.split('/').pop() : '기본 모델';
      appendHistory(dir, history, { kind: 'system', event: 'model', who: m.id, text: `${m.label} 모델 변경: ${show(m.model)} → ${show(c.model)}` }, { echo });
      m.model = c.model || null;
    } else if (c.op === 'isolate') {
      // 격리하거나 풀면 세션을 새로 시작한다 (실행 폴더가 바뀌어 이어 갈 수 없는 CLI가 있고, 브리핑의 파일 규칙도 바뀐다)
      const m = state.members.find(m => m.id === c.who);
      if (!m || state.mode === 'solo' || !!m.isolated === !!c.on) continue;
      m.isolated = !!c.on; m.sessionId = null;
      appendHistory(dir, history, { kind: 'system', event: 'isolate', who: m.id, text: c.on ? `${m.label} 님을 격리했습니다. 이제 파일을 못 읽고 대화만 보고 말합니다.` : `${m.label} 님의 격리를 풀었습니다. 다시 작업 폴더의 파일을 읽을 수 있습니다.` }, { echo });
    } else if (c.op === 'role') {
      // 다음 차례부터 이 일을 맡는다. 다른 참가자와 의장도 바뀐 것을 기록으로 안다
      const m = state.members.find(m => m.id === c.who), role = cleanRole(c.role);
      if (!m || state.mode === 'solo' || showRole(m.role) === showRole(role)) continue;
      for (const [x, r] of assign(state.members, m, role)) {
        if (r) x.role = r; else delete x.role;
        appendHistory(dir, history, { kind: 'system', event: 'role', who: x.id, text: r ? `${x.label} 님이 맡은 일: ${showRole(r)}` : `${x.label} 님이 맡은 일을 없앴습니다.` }, { echo });
      }
    } else if (c.op === 'first') {
      // 다음 토론부터 이 참가자가 먼저 말한다 (진행 중인 토론의 차례는 그대로)
      const m = state.members.find(m => m.id === c.who);
      if (!m || state.first === m.id) continue;
      state.first = m.id;
      appendHistory(dir, history, { kind: 'system', event: 'first', who: m.id, text: `다음 토론부터 ${m.label} 님이 먼저 말합니다.` }, { echo });
    } else if (c.op === 'leave') {
      const i = state.members.findIndex(m => m.id === c.who);
      if (i < 0) continue;
      if (state.members.length <= 2) { appendHistory(dir, history, { kind: 'system', text: `토론은 둘 이상이 있어야 해서 ${state.members[i].label} 님은 나갈 수 없습니다.` }, { echo }); continue; }
      const [m] = state.members.splice(i, 1); relabel(state.members);
      if (state.first === m.id) state.first = state.members[0]?.id ?? null;
      appendHistory(dir, history, { kind: 'system', event: 'leave', who: m.id, text: `${m.label} 님이 나갔습니다.` }, { echo });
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
export function drainInbox(dir) {
  const idir = join(dir, 'inbox');
  if (!existsSync(idir)) return [];
  const out = [];
  for (const f of readdirSync(idir).filter(f => f.endsWith('.txt')).sort()) {
    const p = join(idir, f);
    try { const t = readFileSync(p, 'utf8').trim(); unlinkSync(p); if (t) out.push(t); } catch {}
  }
  return out;
}
export const hasInbox = dir => { try { return readdirSync(join(dir, 'inbox')).some(f => f.endsWith('.txt')); } catch { return false; } };
// 아직 AI가 읽지 않은 말. 고치거나 빼려면 꺼낸다 (그사이 읽었으면 실패한다)
export function listInbox(dir) {
  const idir = join(dir, 'inbox'); let fs = []; try { fs = readdirSync(idir).filter(f => f.endsWith('.txt')).sort(); } catch {}
  return fs.flatMap(f => { try { return [{ id: f, text: readFileSync(join(idir, f), 'utf8') }]; } catch { return []; } });
}
// 순서 바꾸기: 파일 이름 순서가 처리 순서라서, 같은 이름들을 새 순서대로 다시 붙인다. 그사이 읽힌 것은 건너뛴다
export function moveInbox(dir, id, before = null) {
  const idir = join(dir, 'inbox'), names = listInbox(dir).map(x => x.id); if (!names.includes(id)) throw new Error('이미 AI에게 보냈습니다.');
  const rest = names.filter(n => n !== id), at = rest.indexOf(before); rest.splice(at < 0 ? rest.length : at, 0, id);
  const held = rest.filter(n => { try { renameSync(join(idir, n), join(idir, `${n}.mv`)); return true; } catch { return false; } });
  held.forEach((n, i) => renameSync(join(idir, `${n}.mv`), join(idir, names[i])));
}
export function takeInbox(dir, id) {
  const x = listInbox(dir).find(x => x.id === id);
  try { if (!x) throw 0; unlinkSync(join(dir, 'inbox', id)); } catch { throw new Error('이미 AI에게 보냈습니다.'); }
  return x.text;
}
let inboxSeq = 0;
export function postToInbox(dir, text) {
  const idir = join(dir, 'inbox'); mkdirSync(idir, { recursive: true });
  writeFileSync(join(idir, `${Date.now()}-${String(inboxSeq++ % 1e6).padStart(6, '0')}-${process.pid}-${Math.random().toString(36).slice(2, 6)}.txt`), text);
  touchRoom(dir);
}
// 파일 이름 순서 = 처리 순서. 같은 밀리초에 여러 개를 쓰면 시각이 같아서, 요청한 순서를 지키도록 번호를 붙인다
let controlSeq = 0;
export function postControl(dir, op, who, model, extra = {}) {
  const cdir = join(dir, 'control'); mkdirSync(cdir, { recursive: true });
  writeFileSync(join(cdir, `${Date.now()}-${String(controlSeq++ % 1e6).padStart(6, '0')}-${op}-${who}.json`), JSON.stringify({ op, who, model: model || undefined, ...extra }));
}

// ---------- 작업 요청 (토론 말고 토론 프로세스가 할 일) ----------
// task.json = {"op":"doc","writer":"claude","reviewer":"codex","dest":"/abs/path"} 결론을 문서로 정리. 사용자 메시지를 다 처리한 뒤에 한다
const taskFile = dir => join(dir, 'task.json');
export const hasTask = dir => existsSync(taskFile(dir));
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
