// 감독(Manager): 입력칸에서 모델을 고르고 지시하면, 그 AI가 대화를 읽고 사용자의 말을 어떻게 전할지 정한다(how). 글자로 나누지 않는다
//   write = 판단을 맡긴 말("알아서 해줘") → 답을 지어서 보낸다
//   polish = 사용자의 생각 → 뜻은 그대로 두고 말만 정리해서 보낸다
//   asis = 그대로 보내면 되는 말("커밋해") → duggle이 사용자가 쓴 글을 그대로 보낸다 (AI가 옮겨 적은 글을 쓰지 않는다)
//   감독은 읽기만 한다. 글은 duggle이 보낸다. 한 번 맡기면 답장 하나다 (이어서 혼자 대화하지 않는다)
//   되돌리기 어려운 일(커밋, 머지, 푸시, 삭제, 배포, 결제 …)이 걸리면 보내지 않고 사용자에게 묻는다. AI의 판단만 믿지 않고 글에서도 찾는다(risky)
//   지은 답은 그 AI가 일하는 중이거나 읽는 사이에 대화가 바뀌었으면 보내지 않는다. 사용자의 말(asis, polish)은 대기열로 보낸다
// <ROOT>/commander.json [{ id, project, target, ask, by, status: working|sent|held|failed, reply, report, at, mark }]
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT, isRoom, loadState, loadHistory, lockHolder, hasInbox } from './room.mjs';
import { collectSessions, sessionDetail, markSessionSeen } from './live.mjs';
import { sendToRoom, roomCommand } from './engine.mjs';
import { say } from './queue.mjs';
import { adapters } from '../adapters/index.mjs';
import { untilde, isDir } from './folders.mjs';
import { tt } from './i18n.mjs';
import { prompt, talkText, words } from './prompts.mjs';

// 고를 수 있는 감독. codex는 Codex 설정의 기본 모델을 쓴다
export const COMMANDERS = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', haiku: 'Haiku', codex: 'Codex' };

// 되돌리기 어려운 일. 사용자가 맡길 때 직접 시킨 것만 통과한다 ("머지해도 되면 머지하라고 답장해줘")
// 감독은 대화의 언어로 답하므로 화면이 지원하는 언어(ko·en·ja·zh-CN)를 모두 찾는다
const RISKS = {
  커밋: /커밋|commit|コミット|提交/i,
  머지: /머지|병합|합치|합쳐|merge|マージ|合并|合併/i,
  푸시: /푸시|푸쉬|push|올려|올릴|プッシュ|推送/i,
  삭제: /삭제|지우|지워|지울|없애|delete|remove|drop|\brm\b|reset|revert|되돌리|git\s+branch\s+-[dD]|erase|wipe|discard|削除|消して|消す|消し|破棄|リセット|元に戻|删除|删掉|删了|删|清空|清除|重置|回滚|还原|丢弃/i,
  배포: /배포|deploy|publish|release|릴리스|출시|공개|roll\s*out|デプロイ|リリース|公開|部署|发布|发版|上线|公开/i,
  결제: /결제|구매|구독|송금|환불|payment|purchase|\bpay\b|\bbuy\b|subscri|refund|決済|支払|購入|課金|返金|送金|支付|付款|购买|订阅|退款|转账/i,
  비밀값: /비밀번호|토큰|api\s*키|password|secret|credential|api[\s_-]*key|\btokens?\b|パスワード|トークン|シークレット|api\s*キー|密码|令牌|密钥|凭证|凭据/i,
  허락: /권한|허락|허용|permission|sudo|権限|許可|权限|许可|授权|允许/i,
};
const NOT = /하지\s*(마|말)|말고|빼고|금지|안\s*돼|don'?t|don’t|do not|never|without|except|しないで|するな|せずに|ないで|禁止|除いて|以外|ダメ|だめ|不要|别|不准|不许|不能|除了|勿/i;
const tailText = t => String(t ?? '').split('\n').map(l => l.trim()).filter(Boolean).slice(-12).join('\n');
export function risky(ask, answer, reply) {
  const free = NOT.test(ask) ? () => false : re => re.test(ask), text = `${tailText(answer)}\n${reply ?? ''}`;
  return Object.keys(RISKS).filter(k => RISKS[k].test(text) && !free(RISKS[k]));
}

const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? `${s.slice(0, n / 4)}\n${words().cut}\n${s.slice(-n * 3 / 4)}` : s; };
// busy는 안에서만 쓰는 한국어 값이다. 사용자나 AI에게 보일 때 번역한다
export const busyWord = b => b === '일하는 중' ? tt('cmd.busyWorking') : b === '허락을 기다리는 중' ? tt('cmd.busyWaiting') : b;
// 맡은 대화 읽기 → { turns: [{ role, text }], answer, cwd, busy, mark }
export async function readTalk({ kind, id }) {
  let turns, cwd, busy = null;
  if (kind === 'room') {
    const dir = join(ROOT, id); if (!/^[\p{L}\p{N}._-]+$/u.test(id) || id.includes('..') || !isRoom(dir)) throw new Error(tt('err.noWorkRoom'));
    const st = loadState(dir); cwd = st.cwd; busy = lockHolder(dir) || hasInbox(dir) ? '일하는 중' : null;
    turns = loadHistory(dir).filter(e => e.kind === 'user' || e.kind === 'ai').map(e => ({ role: e.kind, text: e.text }));
  } else {
    const s = (await collectSessions()).find(x => x.id === id), d = s && await sessionDetail(id);
    if (!d) throw new Error(tt('err.talkGone'));
    if (!s.canReply) throw new Error(tt('err.viewOnlySession'));
    cwd = s.project && untilde(s.project); busy = ['blocked', 'waiting'].includes(s.state) ? '허락을 기다리는 중' : s.status === 'working' ? '일하는 중' : null;
    turns = (d.turns?.items ?? []).filter(t => t.role !== 'think' && t.text?.trim()).map(t => ({ role: t.role === 'user' ? 'user' : 'ai', text: t.text }));
    if (!turns.length && d.screen) turns = [{ role: 'ai', text: d.screen }];
  }
  const answer = turns.findLast(t => t.role === 'ai')?.text ?? '';
  return { turns, answer, cwd: cwd && isDir(cwd) ? cwd : ROOT, busy, mark: createHash('sha256').update(JSON.stringify(turns.slice(-2))).digest('hex').slice(0, 16) };
}

// 글은 locales/prompts/<언어>/commander.md
const PROMPT = ({ project, ask, turns, busy }) => prompt('commander', { project, ask, busy: busy && busyWord(busy), talk: talkText(turns, clip) });

// → { text, usage: { model, input, cached, output } }
export async function think(by, prompt, cwd) {
  return by === 'codex' ? adapters.codex.turn({ prompt, cwd, timeoutMs: 420_000 }) : adapters.claude.turn({ prompt, cwd, model: by, timeoutMs: 420_000 });
}
export const sendTo = ({ kind, id }, text) => kind === 'room' ? sendToRoom(join(ROOT, id), text) : say(id, text, { hold: true }).then(r => { markSessionSeen(id); return r; });

// ---------- 맡은 일 목록 ----------
const FILE = () => join(ROOT, 'commander.json'), KEEP = 3 * 864e5;
const load = () => { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
function save(l) { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(l.filter(j => j.status === 'working' || Date.now() - j.at < KEEP)), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); }
export const putJob = (id, x) => save(load().map(j => j.id === id ? { ...j, ...x } : j));
export const addJob = job => { save([...load().filter(j => j.target.id !== job.target.id), job]); return job; };
const put = putJob;
const running = new Map(); // 지금 이 서버가 하고 있는 일
export const trackJob = (id, promise) => { running.set(id, promise); return promise; };
export const untrackJob = id => running.delete(id);
export const acquireSlot = () => slot();
export const releaseSlot = () => free();
export const jobs = () => load().map(({ mark, ...j }) => j.status === 'working' && !running.has(j.id) ? { ...j, status: 'failed', report: tt('cmd.stoppedByRestart') } : j);
export const settled = id => running.get(id); // 테스트가 끝나기를 기다린다
let busy = 0; const line = [];
const slot = async () => { if (busy >= 3) await new Promise(r => line.push(r)); else busy++; };
const free = () => { const next = line.shift(); if (next) next(); else busy--; };

// 맡긴다. 바로 돌아오고 일은 뒤에서 한다 → 맡은 일
export function assign({ project, target, ask, by }, { ai = think, read = readTalk, send = sendTo } = {}) {
  if (!COMMANDERS[by]) throw new Error(tt('err.unknownManager'));
  if (!target?.id || !['session', 'room'].includes(target.kind)) throw new Error(tt('err.noTalkToAssign'));
  if (jobs().some(j => j.target.id === target.id && j.status === 'working')) throw new Error(tt('err.managerBusy'));
  const job = { id: randomBytes(6).toString('hex'), project, target: { kind: target.kind, id: target.id, title: target.title ?? '' }, ask, by, status: 'working', at: Date.now() };
  save([...load().filter(j => j.target.id !== target.id), job]); // 같은 대화의 지난 보고는 새 일로 바꾼다
  running.set(job.id, (async () => {
    await slot();
    try {
      const talk = await read(job.target);
      const t0 = Date.now(), out = await ai(by, PROMPT({ project, ask, turns: talk.turns, busy: talk.busy }), talk.cwd);
      // 걸린 시간과 쓴 토큰을 보고에 남긴다. 실패해도 남긴다
      const cost = { took: Math.round((Date.now() - t0) / 1000), usage: out?.usage ?? null };
      put(job.id, cost);
      const m = String(out?.text ?? out).match(/\{[\s\S]*\}/);
      let o; try { o = JSON.parse(m[0]); } catch { throw new Error(tt('cmd.unreadableAnswer')); }
      // 모르는 how는 가장 조심하는 write로 본다
      const how = ['asis', 'polish'].includes(o.how) ? o.how : 'write', reply = how === 'asis' ? ask : String(o.reply ?? '').trim();
      const done = { how, reply, report: String(o.report ?? '').trim() || tt('cmd.noReason'), mark: talk.mark, at: Date.now(), ...cost }, { report } = done;
      const deliver = async text => { const r = await send(job.target, text); put(job.id, { ...done, status: 'sent', queued: !!r?.queued }); };
      if (how === 'asis') return await deliver(ask);
      if (how === 'polish') {
        if (!reply) throw new Error(tt('cmd.emptyPolish'));
        const extra = risky(ask, '', reply); // 사용자가 말하지 않은 어려운 일을 보탰으면 보내지 않는다
        return extra.length ? put(job.id, { ...done, status: 'held', risk: extra }) : await deliver(signed(by, reply, how));
      }
      if (!reply) return put(job.id, { ...done, status: 'sent' });
      const risk = risky(ask, talk.answer, reply);
      if (o.hold !== false || risk.length) return put(job.id, { ...done, status: 'held', risk });
      const now = await read(job.target);
      if (now.busy || now.mark !== talk.mark) return put(job.id, { ...done, status: 'held', risk: [], report: `${report} ${now.busy ? tt('cmd.notSentBusy', { state: busyWord(now.busy) }) : tt('cmd.notSentChanged')}` });
      await deliver(signed(by, reply, how));
    } catch (e) { put(job.id, { status: 'failed', report: e.message, at: Date.now() }); }
    finally { free(); running.delete(job.id); }
  })());
  return job;
}
// 받는 AI와 나중에 대화를 읽을 사용자가 누가 쓴 말인지 알게 한다
const signed = (by, text, how) => `${tt(how === 'polish' ? 'cmd.signPolish' : 'cmd.signWrite', { by: COMMANDERS[by] })}\n${text}`;

// 보류한 답장·머지를 사용자가 승인해 실행한다. 사용자가 보고 고른 것이라 표시를 붙이지 않는다
export async function approve(id, { read = readTalk, send = sendTo, merge = null } = {}) {
  const j = load().find(x => x.id === id && x.status === 'held'); if (!j) throw new Error(tt('err.noHeldReply'));
  const now = await read(j.target);
  if (now.busy || now.mark !== j.mark) throw new Error(tt('err.talkChanged'));
  if (load().find(x => x.id === id)?.status !== 'held') throw new Error(tt('err.replyGone'));
  put(id, { status: 'sent' }); // 두 번 누르거나 폰과 PC에서 같이 눌러도 한 번만 보낸다
  try {
    if (j.action === 'merge' && j.target.kind === 'room') {
      const doMerge = merge || (dir => roomCommand(dir, { name: '머지', args: '' }));
      const r = await doMerge(join(ROOT, j.target.id));
      if (!r?.closed && !r?.done) throw new Error(r?.text ?? tt('err.cannotMerge'));
      put(id, { mine: true, merged: true });
    } else {
      const r = await send(j.target, j.reply);
      put(id, { queued: !!r?.queued, mine: true });
    }
  } catch (e) { put(id, { status: 'held' }); throw e; }
  return { ok: true };
}
export function dismiss(id) { if (running.has(id)) throw new Error(tt('err.managerStillReading')); save(load().filter(j => j.id !== id)); return { ok: true }; }
