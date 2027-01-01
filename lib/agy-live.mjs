// Antigravity를 켜 둔 채 쓰는 1:1 작업 (debate.mjs): `agy acp`에 ACP(JSON-RPC)로 말을 넣는다. 세션 하나를 계속 쓰고, `agy -p`로 하던 대화도 이어 연다.
//   모델(session/set_config_option)과 권한(session/set_mode)은 켜 둔 채 신호로 바꾼다
// 권한 (lib/perm.mjs) → 모드. 묻는 것(session/request_permission)은 여기서 가른다
//   read = plan, 묻는 것은 모두 거절    ask = default, 사용자에게    edit = accept-edits (작업 폴더의 파일 수정은 묻지 않는다), 명령은 사용자에게
//   auto = auto (안전한 명령까지 묻지 않는다), 나머지는 사용자에게    full = auto, 묻는 것은 모두 허락
//   권한은 다음 말부터 먹는다. 일하는 중에 대신 승인으로 바꾸면, 물을 것이 생겼을 때 그 말을 거두고 이어서 하라고 다시 말한다 (rejudge. 2026-12-26에 agy 1.6.4로 확인)
//   격리한 참가자는 이미 lycao 샌드박스 안이라, 편집 허용이면 명령도 묻지 않고 허락한다
// 거절하면 Antigravity는 그 자리에서 답 없이 차례를 끝낸다
// 계속 켜 두는 명령(IsDaemon)을 뒤에서 돌리면 답을 먼저 끝내고, 명령이 끝났을 때 스스로 깨어 이어서 말한다. 차례 밖이라 끝을 알려 주는 답이 없고,
//   AI가 한 번 말할 때마다 usage_update가 온다. 도구를 더 쓰면 곧바로 tool_call이 뒤따르고, 다 말했으면 아무것도 오지 않는다 (2026-12-28에 agy 1.6.4로 확인)
import { secretOut } from './secret-out.mjs';
import { markOwn } from './own.mjs';
import { randomUUID } from 'node:crypto';
import { turnClock, rpcProcess } from './live-core.mjs';
import { ownVisuals } from './visuals.mjs';
import { agyWhyOf } from './agy-sessions.mjs';
import { tt } from './i18n.mjs';
import { wideSearch } from './wide-search.mjs';
import { hookFor } from './agy-hook.mjs';

const MODE = { read: 'plan', ask: 'default', edit: 'accept-edits', auto: 'auto', full: 'auto' };
const REST = Number(process.env.LYCAO_AGY_REST) || 1500, STUCK = 120_000; // 스스로 한 말이 끝났다고 보기까지. STUCK = usage_update 없이 멎었을 때
const TOOL = { execute: 'Bash', edit: 'Edit', delete: 'Edit', move: 'Edit', fetch: 'WebFetch', search: 'WebSearch' };

// 선택지로 묻기(elicitation/create)의 양식 ↔ 우리 모양. q1 = 질문, q1_other = 고르는 대신 쓴 말 (2026-12-24에 agy 1.6.3으로 확인)
//   → [{ key, question, multiSelect, options: [{ label, value }] }] | null(선택지가 아닌 양식)
function formOf(q) {
  const all = Object.entries(q.mode === 'form' && q.requestedSchema?.properties || {}).filter(([k]) => !k.endsWith('_other'));
  const l = all.map(([key, f]) => ({ key, question: String(f.title ?? key), multiSelect: f.type === 'array', options: ((f.type === 'array' ? f.items?.anyOf : f.oneOf) ?? []).map(o => ({ label: String(o.title ?? o.const), value: o.const })) }));
  return l.length && l.every(f => f.options.length) ? l : null;
}
const filled = (form, { answers = {}, text }) => Object.fromEntries(form.map(f => {
  const said = text ?? answers[f.question] ?? '', on = text != null ? [] : f.multiSelect ? f.options.filter(o => `, ${said}, `.includes(`, ${o.label}, `)) : f.options.filter(o => o.label === said);
  return on.length ? [f.key, f.multiSelect ? on.map(o => o.value) : on[0].value] : [`${f.key}_other`, said];
}));

//   onTurn·onSelf·onTasks·s.self·s.tasks = 스스로 한 말, 스스로 일하는 중인지, 뒤에서 도는 명령 (lib/claude-live.mjs와 같다). 하나만 끄는 방법은 없어서 tasks에 id가 없다
//   onPacking·onCompact = 시킨 /compact를 하는 중인지, 압축했는지. 압축하면 아무 말 없이 차례가 끝난다 (2026-12-31에 agy 1.6.6으로 확인). 스스로 압축한 것은 알려 주지 않아서 모른다
//   onStep = 답하는 동안 한 말과 한 일 (lib/steps.mjs의 put에 그대로 넣는 모양)
export function openAgy({ bin = 'agy', cwd, sessionId, model = null, perm = 'edit', sandbox, env, visuals, guard, onAsk = () => {}, onAskGone = () => {}, onStep = () => {}, onTurn = () => {}, onSelf = () => {}, onTasks = () => {}, onPacking = () => {}, onCompact = () => {} }) {
  const now = { model, effort: null, perm };
  let begun = false, id = null, base = null, said = [], started = null, thought = null, thoughts = 0; // base = 고르지 않았을 때 쓰는 모델과 생각 수준, said = 도구를 쓸 때마다 나눈 말, thought = 지금 하는 생각
  let size = null, packs = false; // size = 대화에 든 양, packs = 시킨 압축을 하는 중
  let last = null, lastMode = null, again = false; // 마지막에 보낸 말이 끝나는 Promise와 그때의 모드, again = 거두고 다시 말하는 중
  const nextAskId = rid => `${randomUUID().slice(0, 8)}-${rid}`; // 프로세스가 재시작돼도 JSON-RPC rid(0, 1…)가 이전 기록과 겹치지 않게 고유화
  let asked = 0, used = null, spent = null; const reads = new Map(); // asked = 이번 차례에 보낸 말의 번호, spent = 이번 차례에 쓴 양, reads = 일하는 중에 넣은 말의 번호 → 읽으면 부를 함수
  let self = false, rest = null, tasks = []; const daemons = new Map(); // daemons = 아직 안 끝난 명령 (IsDaemon만), tasks = 그중 차례가 끝난 뒤에도 도는 것
  const setTasks = l => { if (l.length || tasks.length) { tasks = l; onTasks(); } };
  const left = () => setTasks([...daemons.values()]);
  const wake = () => { self = true; busyTool.clear(); said = ['']; thought = null; spent = { input: 0, cached: 0, output: 0 }; onSelf(true); };
  const finished = id => { const t = daemons.get(id); if (!daemons.delete(id) || !tasks.includes(t)) return; if (!clock.busy && !self) wake(); setTasks(tasks.filter(x => x !== t)); }; // 뒤에서 돌던 것이 끝나면 곧 깨어난다. 생각하는 몇 초도 일하는 중으로 보인다
  const answerOf = () => said.findLast(t => t.trim())?.trim() ?? '';
  function sleep(gone = false) { // gone = 꺼졌다. 하다 만 말은 답이 아니다
    clearTimeout(rest); rest = null; if (!self) return;
    const text = answerOf(), usage = spent.input ? { model: used || null, ...spent } : null; self = false;
    if (text && !gone) onTurn({ text, usage }); onSelf(false); left();
  }
  // 말할 때마다 다시 잰다. 묻고 기다리는 중이거나 그사이 넣은 말의 답을 기다리는 중이면 끝난 것이 아니다
  const restIn = ms => { clearTimeout(rest); rest = setTimeout(() => clock.asks.size || prompts || ms === STUCK && busyTool.size ? restIn(STUCK) : sleep(), ms); rest.unref?.(); };
  let prompts = 0; const busyTool = new Set(); // prompts = 끝나기를 기다리는 말의 수, busyTool = 스스로 일하며 쓰는 중인 도구
  const doing = c => c.name === 'ask_question' ? { tool: 'AskUserQuestion', input: c.rawInput } : c.kind === 'execute' ? { tool: 'Bash', input: { command: c.rawInput?.CommandLine ?? c.title } }
    : c.kind === 'search' && !/web/.test(c.name) ? { tool: 'Grep', input: { path: c.title } }
    : { tool: c.kind === 'read' ? 'Read' : TOOL[c.kind] ?? c.name ?? c.kind, input: { path: c.locations?.map(l => l.path).join(' ') || c.title } };
  const clock = turnClock({ name: bin, onAskGone, kill: () => p.kill(), interrupt: () => p.note('session/cancel', { sessionId: id }) });
  const hook = hookFor(guard?.where ?? null); // 묻지 않고 실행하는 명령도 머지·푸시이거나 비밀값이 나가면 묻게 한다
  const p = rpcProcess({
    bin, args: ['acp', ...hook.args], cwd, sandbox, env: { ...env, ...hook.env }, version: '2.0',
    onGone: e => { daemons.clear(); setTasks([]); sleep(true); clock.end(e); for (const askId of [...clock.asks.keys()]) clock.drop(askId); },
    onCall(method, q, answer, fail, rid) {
      if (method === 'elicitation/create') {
        const form = formOf(q); if (!form) return answer({ action: 'cancel' });
        const askId = nextAskId(rid);
        clock.ask(askId, (yes, o) => answer(yes || o.text != null ? { action: 'accept', content: filled(form, o) } : { action: 'decline' }), true);
        return onAsk({ id: askId, tool: 'AskUserQuestion', input: { questions: form } });
      }
      if (method !== 'session/request_permission') return fail('unsupported');
      const say = yes => { if (!yes) { finished(q.toolCall?.toolCallId); if (self) { busyTool.delete(q.toolCall?.toolCallId); restIn(REST * 4); } } const o = q.options?.find(x => x.kind === (yes ? 'allow_once' : 'reject_once')); answer({ outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } }); };
      const c = q.toolCall ?? {}, tool = TOOL[c.kind] ?? c.name ?? c.title;
      if (now.perm === 'read') return say(false);
      if (tool === 'Bash' && wideSearch(c.rawInput?.CommandLine ?? c.title, c.rawInput?.Cwd ?? cwd)) return say(false); // 컴퓨터 전체 검색
      if (again) return say(false);
      const leak = tool === 'Bash' ? secretOut('Bash', { command: c.rawInput?.CommandLine ?? c.title }, c.rawInput?.Cwd ?? cwd) : tool === 'Read' && [c.rawInput?.AbsolutePath, ...(c.locations ?? []).map(l => l.path)].filter(Boolean).map(f => secretOut('Read', { file_path: f }, cwd)).find(Boolean); // 비밀값이 나가는 것 (lib/secret-out.mjs)
      if (leak) { say(false); return rejudge(`sys.secretAi.${leak}`); }
      const direct = tool === 'Bash' && guard?.check(c.rawInput?.CommandLine ?? c.title, c.rawInput?.Cwd ?? cwd); // 직접 하는 머지·푸시 (lib/own-git.mjs)
      if (direct) { say(false); if (!direct.end) rejudge('sys.ownGitAi'); return; } // 거절하면 답 없이 끝나므로 까닭을 말하고 이어서 하게 한다
      if (now.perm === 'full' || (now.perm === 'edit' && sandbox && tool === 'Bash')) return say(true);
      const d = c.content?.find(x => x.type === 'diff');
      if (visuals && d && tool === 'Edit' && ownVisuals(visuals, [d.path])) return say(true); // 답에 띄울 그림·HTML을 만드는 것 (lib/visuals.mjs)
      const askId = nextAskId(rid);
      clock.ask(askId, say);
      if (now.perm === 'auto' && lastMode !== 'auto') return rejudge();
      const ask = said => onAsk({ id: askId, tool, said, input: d ? { file_path: d.path, ...(d.oldText != null ? { old_string: d.oldText, new_string: d.newText } : { content: d.newText }) } : tool === 'Bash' ? { command: c.rawInput?.CommandLine ?? c.title } : { path: c.title } });
      if (now.perm !== 'auto') return ask();
      agyWhyOf(id, c.toolCallId).then(said => { if (clock.asks.has(askId)) ask(said); }); // 까닭을 찾는 사이에 물을 필요가 없어질 수 있다
    },
    onNote(method, { sessionId: at, update: u }) {
      if (method !== 'session/update' || at !== id) return;
      if (u.sessionUpdate === 'usage_update' && u.used && !packs) size = u.used;
      const works = /^(agent_|tool_call$)/.test(u.sessionUpdate); if (works || u.sessionUpdate === 'tool_call_update') begun = true;
      if (works && started && !clock.busy && !self) wake();
      if (works && self) for (const [k, read] of [...reads]) { reads.delete(k); read(); } // 스스로 일하는 중에 넣은 말은 읽었다는 신호가 없다. 그 뒤에 처음 하는 말이나 일부터 그 말의 답으로 본다
      if (u.sessionUpdate === 'tool_call' && u.rawInput?.IsDaemon === true) daemons.set(u.toolCallId, { what: u.rawInput.toolSummary || u.rawInput.CommandLine || u.title, at: Date.now() });
      const over = /^(completed|failed)$/.test(u.status); if (over) finished(u.toolCallId);
      if (self) { if (over) busyTool.delete(u.toolCallId); else if (u.sessionUpdate === 'tool_call' && !daemons.has(u.toolCallId)) busyTool.add(u.toolCallId); restIn(u.sessionUpdate === 'usage_update' ? REST : STUCK); }
      if (u.sessionUpdate === 'agent_thought_chunk') { thought ??= { id: `k${++thoughts}`, think: '' }; thought.think += u.content?.text ?? ''; return onStep({ ...thought }); }
      if (/^(agent_message_chunk|tool_call)$/.test(u.sessionUpdate)) thought = null;
      if (u.sessionUpdate === 'agent_message_chunk') { said[said.length - 1] += u.content?.text ?? ''; onStep({ id: `t${said.length}`, text: said.at(-1) }); }
      else if (u.sessionUpdate === 'tool_call') said.push('');
      if (/^tool_call/.test(u.sessionUpdate)) onStep({ id: u.toolCallId, ...(u.kind && doing(u)), ...(/^(completed|failed)$/.test(u.status) && { done: true, failed: u.status === 'failed' }) });
    },
  });
  const conf = list => Object.fromEntries((list ?? []).map(x => [x.id, x.currentValue]));
  const option = (configId, value) => p.call('session/set_config_option', { sessionId: id, configId, value });
  const setModel = async m => { if (m) return option('model', m); if (base?.model) await option('model', base.model); if (base?.thought_level) await option('thought_level', base.thought_level); };
  const open = async () => {
    await p.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } }, clientInfo: { name: 'lycao', version: '0' } });
    const r = await (sessionId ? p.call('session/resume', { sessionId, cwd, mcpServers: [] }) : p.call('session/new', { cwd, mcpServers: [] }));
    id = r.sessionId ?? sessionId; markOwn(id); base = conf(r.configOptions);
    if (now.model) await setModel(now.model);
    await p.call('session/set_mode', { sessionId: id, modeId: MODE[now.perm] });
  };
  // 말 하나를 보낸다. 일하는 중에 하나 더 보내면 앞의 것이 거기서 끝나고 뒤의 것이 이어받는다 (2026-12-24에 agy 1.6.3으로 확인). 차례는 마지막에 보낸 것이 끝나야 끝난다
  const say = text => {
    const n = ++asked; lastMode = MODE[now.perm];
    prompts++;
    return last = p.call('session/prompt', { sessionId: id, prompt: [{ type: 'text', text }] }).finally(() => prompts--).then(r => {
      const u = r.usage ?? {}, cached = u.cachedReadTokens ?? 0;
      spent.input += (u.inputTokens ?? 0) + (u.cachedWriteTokens ?? 0) + cached; spent.cached += cached; spent.output += u.outputTokens ?? 0;
      for (const [k, read] of [...reads]) if (k <= n + 1) { reads.delete(k); read(); }
      if (n !== asked) return;
      if (packs) { packs = false; onPacking(false); if (clock.busy && r.stopReason === 'end_turn' && !answerOf()) onCompact({ from: size, to: null }); }
      if (!clock.busy) return sleep(); // 스스로 일하는 중에 넣은 말까지 답했다
      clock.end(null, { text: answerOf(), sessionId: id, usage: { model: used || null, ...spent } }); left();
    });
  };
  // 물은 것을 거두고, 까닭(새 권한 등)을 알리며 이어서 하게 한다
  const rejudge = async (why = 'sys.askAgainAi') => {
    const was = last; again = true; asked++; // 앞의 말이 끝나도 차례는 끝나지 않는다
    clock.settle(false); p.note('session/cancel', { sessionId: id });
    await was?.catch(() => {}); again = false; if (!clock.busy && !self) return;
    said.push(''); say(`${tt('tag.notice')} ${tt(why)}`).catch(failed);
  };
  const failed = e => { if (packs) { packs = false; onPacking(false); } sleep(); clock.end(new Error(tt('err.agyError', { status: '', msg: e.message }))); };
  return {
    now, get alive() { return p.alive; }, get self() { return self; }, get tasks() { return tasks; }, get sessionId() { return begun ? id : null; }, kill: p.kill, close: p.close, answer: clock.answer,
    async turn(prompt, timeoutMs) {
      if (!p.alive) throw new Error(tt('err.liveGone'));
      if (clock.busy) throw new Error(tt('err.liveBusy'));
      sleep(); const done = clock.begin(timeoutMs);
      (started ??= open()).then(() => {
        said = ['']; thought = null; reads.clear(); spent = { input: 0, cached: 0, output: 0 }; used = now.model ?? [base?.model, base?.thought_level].filter(Boolean).join('-');
        if (packs = /^\/compact(\s|$)/.test(prompt)) onPacking(true);
        return say(prompt);
      }).catch(failed);
      return done;
    },
    // 일하는 중에 말을 넣는다.   onRead = 대화에 들어갔다
    async push(text, onRead = () => {}) {
      if (!p.alive || !clock.busy && !self || !begun) throw new Error(tt('err.liveGone'));
      reads.set(asked + 1, onRead); said.push(''); say(text).catch(failed);
    },
    async set({ model: m, perm: mode } = {}) {
      await started?.catch(() => {});
      if (m !== undefined && m !== now.model) { if (id) await setModel(m); now.model = m; }
      if (mode && mode !== now.perm) {
        const was = now.perm; if (mode === 'read') now.perm = mode; // 좁히는 것은 먼저 막는다
        if (id && MODE[mode] !== MODE[was]) await p.call('session/set_mode', { sessionId: id, modeId: MODE[mode] });
        now.perm = mode;
        if (mode === 'read' || mode === 'full') clock.settle(mode === 'full');
        if (mode === 'auto' && lastMode !== 'auto' && clock.asking) rejudge();
      }
    },
  };
}
