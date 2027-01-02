// 채팅의 AI가 다른 채팅의 AI에게 묻고 답을 받는다. AI가 답 끝에 [[ask: 대화 | 물음]]을 적으면(lib/marks.mjs) debate.mjs가 여기 적고(newAsk) lib/relay.mjs가 부른다
//   답할 채팅에는 끼어들지 않는다. 그 대화를 분기(fork)해서 묻고 끈다. 일하는 중이어도 되고, 그 AI의 기억·새 답 표시·알림·감독 점검에 남지 않는다. 읽기 전용이라 파일을 고치지 못한다
//   분기하지 않을 때: 캐시가 사라져 대화 전체를 제값으로 다시 읽어야 하거나, 분기가 없는 AI(Antigravity 등). 같은 AI를 새로 띄워 최근 대화를 건네고, 더 필요하면 그 채팅의 기록 파일에서 찾게 한다
//   (2026-12-28에 실제 claude로 확인: 분기해도 앞 대화 8만 토큰을 모두 캐시에서 읽었고, 읽기 전용으로 켜도 그대로였다)
// <방>/asks.json [{ id, out, peer: { id, title, cli, label }, me: { cli, label }, text, at, state: 'wait' | 'done' | 'fail' | 'cancel', answer?, error?, wake?, doneAt?, usage? }]
//   out = 물은 쪽. 답한 쪽에도 같은 것을 out 없이 적는다. 기록(history.jsonl)에 넣지 않는 까닭: 그 채팅의 AI가 읽거나 새 말로 세지 않게
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT, cliOf, isRoom, loadHistory, loadState, markOwn } from './room.mjs';
import { getAdapter } from '../adapters/index.mjs';
import { isolation } from './sandbox.mjs';
import { readyVisuals } from './visuals.mjs';
import { cacheOf } from './transcript.mjs';
import { fileOf } from './context.mjs';
import { loadTitles } from './titles.mjs';
import { recentTalk } from './recent.mjs';
import { takeMarks, RELAY } from './marks.mjs';
import { prompt } from './prompts.mjs';
import { tt } from './i18n.mjs';

const LIMIT = 600_000, SMALL = 40_000, CODEX_WARM = 600_000, KEEP = 200; // SMALL = 캐시가 없어도 분기하는 대화의 크기. CODEX_WARM = OpenAI가 앞 대화를 캐시에 두는 최소 시간
const dirOf = id => typeof id === 'string' && /^[^/\\]+$/.test(id) && !/^\.+$/.test(id) && isRoom(join(ROOT, id)) ? join(ROOT, id) : null;
const fileIn = dir => join(dir, 'asks.json');
export function asksOf(dir) { try { const l = JSON.parse(readFileSync(fileIn(dir), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
function save(dir, l) { writeFileSync(fileIn(dir) + '.tmp', JSON.stringify(l.slice(-KEEP)), { mode: 0o600 }); renameSync(fileIn(dir) + '.tmp', fileIn(dir)); }
export const isAsking = dir => existsSync(fileIn(dir)) && asksOf(dir).some(a => a.out && a.state === 'wait' && Date.now() - a.at < 3600_000); // 답을 기다리는 중. 목록에서 일하는 중으로 보인다
const put = (dir, id, more) => save(dir, asksOf(dir).map(a => a.id === id ? { ...a, ...more } : a));

// 물은 쪽에 먼저 적는다. 받는 대화는 아직 이름뿐이다
export function newAsk(dir, me, { to, text }) {
  const id = randomBytes(4).toString('hex');
  save(dir, [...asksOf(dir), { id, out: true, peer: { title: to }, me: { cli: cliOf(me), label: me.label }, text, at: Date.now(), state: 'wait' }]);
  return id;
}
const open = (dir, id) => asksOf(dir).some(a => a.id === id && a.state === 'wait');
export const failAsk = (dir, id, error) => { if (!open(dir, id)) return false; put(dir, id, { state: 'fail', error, doneAt: Date.now() }); return true; }; // 그사이 취소했으면 false

// 분기할지. 캐시에 있거나 작으면 분기한다
const canFork = (st, m, ad, h, now = Date.now()) => {
  if (!m.sessionId || m.cloud || m.isolated || !existsSync(st.cwd) || !ad.canFork || !ad.live) return false;
  if (cliOf(m) === 'codex') return now - (h.findLast(e => e.kind === 'ai')?.ts ?? 0) < CODEX_WARM;
  const c = cacheOf(fileOf('claude', m.sessionId, st.cwd)); return !!c && (now < c.at + c.ttl || c.context < SMALL);
};
// 그 채팅의 AI를 채팅 밖에서 켤 자리 { cwd, sandbox }. 격리한 채팅이면 격리한 채로. 그룹 채팅도 쓴다 (lib/group.mjs)
export function standIn(id, st, m) {
  const box = m.isolated ? isolation(`${id}-${m.id}`, st.worktree?.repo ?? st.cwd, cliOf(m)) : {};
  return { cwd: box.cwd ?? [st.cwd, st.worktree?.repo, join(ROOT, id)].find(p => p && existsSync(p)), sandbox: box.sandbox };
}
const running = new Map(); // 묻고 있는 것 { kill }. 취소하면 끈다
async function reply(id, target, text, from) {
  const dir = dirOf(target), st = loadState(dir), m = st.members[0], ad = getAdapter(cliOf(m)), h = loadHistory(dir), fork = canFork(st, m, ad, h);
  const say = more => prompt('ask-talk', { from, text, ...more }), fresh = () => say({ fresh: true, talk: recentTalk(h), file: m.isolated ? '' : join(dir, 'transcript.md') });
  const base = { ...standIn(target, st, m), model: m.model };
  const live = async (o, words) => {
    const s = ad.live({ ...base, perm: 'read', temp: true, onAsk: q => s.answer(q.id, false), ...o }); running.set(id, { kill: () => s.kill() });
    try { return await s.turn(words, LIMIT); } finally { await s.close?.(); }
  };
  if (fork) try { /* 켜는 옵션이 그 채팅과 같아야 캐시를 읽는다 (debate.mjs의 liveFor) */ return { ...await live({ sessionId: m.sessionId, fork: true, visuals: readyVisuals(dir) }, say({ fork: true })), fork: true }; } catch (e) { if (e.timeout || !running.has(id)) throw e; } // 세션 파일이 없어졌을 때 등. 기록으로 묻는다
  if (cliOf(m) === 'claude') return live({ dirs: [dir] }, fresh());
  running.set(id, { kill() {} });
  return ad.turn({ ...base, prompt: fresh(), timeoutMs: LIMIT, write: false });
}

// 묻고 답을 두 채팅에 적은 뒤, 물은 채팅을 깨운다. hit = 받는 대화 { id, title }, back = 물은 채팅에 말 넣기
export async function runAsk(id, fromDir, fromId, hit, back) {
  const a = asksOf(fromDir).find(x => x.id === id); if (!a || a.state !== 'wait') return;
  const to = dirOf(hit.id), m = loadState(to).members[0], peer = { id: hit.id, title: hit.title, cli: cliOf(m), label: m.label }, title = loadTitles()[fromId]?.title ?? loadState(fromDir).title ?? '';
  put(fromDir, id, { peer });
  let r, error = ''; running.set(id, { kill() {} });
  try { r = await reply(id, hit.id, a.text, `${a.me.label}(${title})`); if (r.sessionId) markOwn(r.sessionId); } catch (e) { error = e.timeout ? tt('ask.slow') : String(e.message).split('\n')[0].slice(0, 300); }
  running.delete(id); if (!open(fromDir, id)) return; // 그사이 취소했다
  const answer = r ? takeMarks(r.text).text.trim() : ''; if (r && !answer) error = tt('ask.empty');
  const wake = `${RELAY} ${tt(error ? 'ask.failMsg' : 'ask.doneMsg', { name: `${peer.label}(${peer.title})`, id })}`, done = { peer, state: error ? 'fail' : 'done', ...(error ? { error } : { answer }), doneAt: Date.now(), ...(r?.usage && { usage: r.usage }) };
  put(fromDir, id, { ...done, wake });
  if (!error && isRoom(to)) save(to, [...asksOf(to), { id, peer: { id: fromId, title, cli: a.me.cli, label: a.me.label }, me: { cli: peer.cli, label: peer.label }, text: a.text, at: a.at, state: 'done', answer, doneAt: done.doneAt }]);
  await back(fromId, `${wake}\n${error || answer}`);
}
export function cancelAsk(dir, id) {
  if (!open(dir, id)) return false;
  put(dir, id, { state: 'cancel', doneAt: Date.now() }); const r = running.get(id); running.delete(id); r?.kill(); return true;
}
